import CoreLocation
import Foundation
import Lynx
import UIKit

/// The native module behind the runtime's `LynxGeolocation`, which calls it
/// as `NativeModules.AngularLynxGeolocation` (from the background thread,
/// where NativeModules lives): where the phone is, once or as it moves, with
/// Core Location, and whether it's in an area.
///
/// Only an app whose angular.json sets `permissions.location` has this file.
/// App Store Connect flags an app whose code uses Core Location without
/// `NSLocationWhenInUseUsageDescription` (ITMS-90683), which the generator
/// writes only then, so it leaves the file out otherwise, and the shell
/// registers the class by its Objective-C name instead of naming it. Asking
/// for Always and watching areas are only in an app that also sets
/// `permissions.locationAlways`, which writes
/// `NSLocationAlwaysAndWhenInUseUsageDescription`, for the same reason: the
/// generator takes out the lines between `angular-lynx:location-always`
/// markers otherwise, and the runtime answers them `unavailable`.
///
/// A watch goes on in the background only when the runtime asks for it
/// (`background`), and only in an app whose angular.json sets
/// `backgroundLocation`, which gives it the `location` background mode.
///
/// Every method calls back once, with its result or `{ error, message }`.
/// What the app didn't ask for at that moment arrives as the
/// `angularLynxGeolocation` global event, an object with a `type`: the
/// `state` changing (with `always`), a watch's `position`s, an area's
/// `region` events (`enter` or `exit`) and a `watchStopped`, each with the
/// `watch` id its `startWatch` or `startRegionWatch` was given.
///
/// A CLLocationManager calls its delegate on the run loop of the thread it
/// was made on, so every manager is made on the main thread, and everything
/// here (the methods Lynx calls on its JavaScript thread and the delegate's
/// callbacks alike) runs there, and the state needs no lock. Only
/// `locationServicesEnabled()`, which iOS warns may block the main thread,
/// is read on another queue (see `withServices`).
@objc(AngularLynxGeolocationModule)
final class GeolocationModule: NSObject, LynxContextModule, CLLocationManagerDelegate {
  static var name: String { "AngularLynxGeolocation" }

  static var methodLookup: [String: String] {
    var methods = [
      "getState": NSStringFromSelector(#selector(getState(_:))),
      "requestPermission": NSStringFromSelector(#selector(requestPermission(_:))),
      "getCurrentPosition": NSStringFromSelector(#selector(getCurrentPosition(_:callback:))),
      "startWatch": NSStringFromSelector(#selector(startWatch(_:callback:))),
      "stopWatch": NSStringFromSelector(#selector(stopWatch(_:callback:))),
    ]
    // angular-lynx:location-always
    methods["requestAlwaysPermission"] = NSStringFromSelector(#selector(requestAlwaysPermission(_:)))
    methods["startRegionWatch"] = NSStringFromSelector(#selector(startRegionWatch(_:callback:)))
    methods["stopRegionWatch"] = NSStringFromSelector(#selector(stopRegionWatch(_:callback:)))
    // /angular-lynx:location-always
    return methods
  }

  private static let eventName = "angularLynxGeolocation"

  /// Whether the app has the `location` background mode, which angular.json's
  /// `backgroundLocation` writes. A watch goes on in the background only
  /// with it: iOS ends an app that sets `allowsBackgroundLocationUpdates`
  /// without it.
  private static let hasBackgroundMode =
    (Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String])?.contains(
      "location") ?? false

  /// A one-off request for the position: its own manager, so its accuracy
  /// doesn't change a watch's, the oldest fix that answers it, and the
  /// deadline that answers `timeout`.
  private final class Request {
    let manager: CLLocationManager
    let callback: LynxCallbackBlock
    let oldest: Date
    var deadline: DispatchWorkItem?

    init(manager: CLLocationManager, callback: @escaping LynxCallbackBlock, oldest: Date) {
      self.manager = manager
      self.callback = callback
      self.oldest = oldest
    }
  }

  /// A watch's manager, its distance filter, and the last fix it sent.
  private final class Watch {
    let manager: CLLocationManager
    let distance: CLLocationDistance
    var last: CLLocation?

    init(manager: CLLocationManager, distance: CLLocationDistance) {
      self.manager = manager
      self.distance = distance
    }
  }

  private weak var context: LynxContext?

  /// Where `withServices` reads whether Location is on (see there).
  private let servicesQueue = DispatchQueue(
    label: "dev.angularlynx.geolocation.services", qos: .userInitiated)

  /// Reads and asks for the app's authorization. Making it shows nothing:
  /// only `requestWhenInUseAuthorization()` shows iOS's prompt. Made on the
  /// main thread on first use, since it calls its delegate there.
  private var authorization: CLLocationManager?
  private var destroyed = false

  /// Calls that wait for the person to answer the prompt.
  private var permissionWaiters: [() -> Void] = []

  /// The one-off requests running, by their manager.
  private var requests: [ObjectIdentifier: Request] = [:]

  /// The watches running, by the id the runtime gave them, and each one's
  /// manager's id back to it.
  private var watches: [Int: Watch] = [:]
  private var watchIDs: [ObjectIdentifier: Int] = [:]

  /// The state the app last heard, with whether it may find the phone
  /// always, so a `state` event goes out only when either changes.
  private var reportedState: String?

  // angular-lynx:location-always
  /// What a region's identifier starts with: the app's, then this module's
  /// own part. Core Location keeps the regions an app monitors across its
  /// launches, and shares them between its managers, so a page tells its
  /// own from those a page that's gone left behind (see `makeAuthorization`).
  private static let regionPrefix = "dev.angularlynx.geolocation."

  /// The modules alive, by `instance`. Read and written on the main thread.
  private static var liveInstances = Set<String>()

  /// This module's part of its regions' identifiers.
  private let instance = UUID().uuidString

  /// Whether the app has asked for Always, which iOS shows its prompt for
  /// once per install: kept across launches, as iOS keeps its answer.
  private static let askedAlwaysKey = "AngularLynxGeolocationAskedAlways"

  /// An area being watched: its region, and whether the phone was last in
  /// it (nil until Core Location says).
  private final class RegionWatch {
    let region: CLCircularRegion
    var inside: Bool?

    init(region: CLCircularRegion) {
      self.region = region
    }
  }

  /// The areas being watched, by the id the runtime gave them.
  private var regions: [Int: RegionWatch] = [:]

  /// Calls that wait for the person to answer iOS's prompt to change to
  /// Always, and what hears the prompt come and go (see `promptForAlways`).
  private var alwaysWaiters: [() -> Void] = []
  private var alwaysObservers: [NSObjectProtocol] = []

  /// Counts the prompts to change to Always, so a prompt's time limit
  /// answers only its own calls.
  private var alwaysPrompts = 0

  /// How long the calls wait for the prompt to change to Always when the app
  /// hasn't left the active state: long enough to read it and answer in the
  /// iOS 27 Simulator, where it doesn't leave until the prompt closes, and
  /// short enough for an app whose prompt never comes (see
  /// `promptForAlways`).
  private static let alwaysPromptLimit: TimeInterval = 20
  // /angular-lynx:location-always

  override init() {
    super.init()
  }

  // Swift can't import an optional initializer as optional, so Lynx's
  // initWithParam: and initWithLynxContext:WithParam: are required here.
  init(param: Any) {
    super.init()
  }

  init(lynxContext context: LynxContext) {
    self.context = context
    super.init()
  }

  init(lynxContext context: LynxContext, withParam param: Any) {
    self.context = context
    super.init()
  }

  /// Stops every request and watch, since Core Location would otherwise keep
  /// finding the phone for a page that's gone. The calls still waiting
  /// aren't answered: there's no page left to answer.
  func destroy() {
    DispatchQueue.main.async {
      self.destroyed = true
      self.permissionWaiters.removeAll()
      for request in self.requests.values {
        request.deadline?.cancel()
        request.manager.stopUpdatingLocation()
        request.manager.delegate = nil
      }
      self.requests.removeAll()
      for watch in self.watches.values {
        watch.manager.stopUpdatingLocation()
        watch.manager.delegate = nil
      }
      self.watches.removeAll()
      self.watchIDs.removeAll()
      // angular-lynx:location-always
      // The areas too: Core Location would otherwise keep watching them
      // after the app quits, and launch it in the background for them.
      for watch in self.regions.values {
        self.authorization?.stopMonitoring(for: watch.region)
      }
      self.regions.removeAll()
      self.alwaysWaiters.removeAll()
      self.alwaysObservers.forEach(NotificationCenter.default.removeObserver)
      self.alwaysObservers.removeAll()
      Self.liveInstances.remove(self.instance)
      // /angular-lynx:location-always
      self.authorization?.delegate = nil
      self.authorization = nil
    }
  }

  // MARK: - Methods

  /// `{ state, always }`, without asking the person.
  @objc func getState(_ callback: @escaping LynxCallbackBlock) {
    withServices { on in
      callback(self.status(servicesOn: on))
    }
  }

  /// `{ state, always }` once the person has answered iOS's prompt, which
  /// this shows if they haven't been asked. With Location off for the whole
  /// phone it answers `off` at once: iOS shows no prompt then, and the
  /// authorization would never change.
  @objc func requestPermission(_ callback: @escaping LynxCallbackBlock) {
    withServices { on in
      guard on else {
        callback(self.status(servicesOn: false))
        return
      }
      self.whenAnswered {
        callback(self.status(servicesOn: true))
      }
    }
  }

  // angular-lynx:location-always
  /// `{ state, always }` once the person has answered for Always, asking if
  /// they haven't been asked (see `askAlways`).
  @objc func requestAlwaysPermission(_ callback: @escaping LynxCallbackBlock) {
    withServices { on in
      guard on else {
        callback(self.status(servicesOn: false))
        return
      }
      self.askAlways {
        callback(self.status(servicesOn: true))
      }
    }
  }

  /// Starts watching area `options.watch`, a circle `options.radius` meters
  /// across from `options.latitude` and `options.longitude`. Calls back `{}`
  /// once it's started; the phone entering and leaving it arrive as
  /// `region` events, the first as soon as Core Location finds it inside.
  /// Needs Always and the precise location, which it asks for first.
  @objc func startRegionWatch(_ options: [String: Any]?, callback: @escaping LynxCallbackBlock) {
    let id = (options?["watch"] as? NSNumber)?.intValue ?? 0
    let latitude = (options?["latitude"] as? NSNumber)?.doubleValue ?? 0
    let longitude = (options?["longitude"] as? NSNumber)?.doubleValue ?? 0
    let radius = (options?["radius"] as? NSNumber)?.doubleValue ?? 0
    whenAlways(callback) {
      // The iOS Simulator can't: isMonitoringAvailable is false there with
      // Always and the precise location, and CLMonitor reports the same area
      // `unmonitored`, its condition unsupported (iOS 27 Simulator).
      guard let manager = self.authorization,
        CLLocationManager.isMonitoringAvailable(for: CLCircularRegion.self)
      else {
        callback([
          "error": "failed",
          "message": "This device can't watch areas, as the iOS Simulator can't.",
        ])
        return
      }
      // Core Location watches no larger area than this, and refuses one
      // that is.
      let region = CLCircularRegion(
        center: CLLocationCoordinate2D(latitude: latitude, longitude: longitude),
        radius: min(radius, manager.maximumRegionMonitoringDistance),
        identifier: "\(Self.regionPrefix)\(self.instance).\(id)")
      region.notifyOnEntry = true
      region.notifyOnExit = true
      if let old = self.regions[id] { manager.stopMonitoring(for: old.region) }
      self.regions[id] = RegionWatch(region: region)
      // didStartMonitoringFor asks whether the phone is in it already.
      manager.startMonitoring(for: region)
      callback([:])
    }
  }

  @objc func stopRegionWatch(_ id: Double, callback: @escaping LynxCallbackBlock) {
    DispatchQueue.main.async {
      self.endRegionWatch(Int(id))
      callback([:])
    }
  }
  // /angular-lynx:location-always

  /// Finds the phone once: `options.accuracy` (`precise` or `approximate`),
  /// `options.timeout` in milliseconds, and `options.maximumAge`, the oldest
  /// position already known that answers at once. Calls back `{ position }`.
  @objc func getCurrentPosition(_ options: [String: Any]?, callback: @escaping LynxCallbackBlock)
  {
    let precise = (options?["accuracy"] as? String) != "approximate"
    let timeout = (options?["timeout"] as? NSNumber)?.doubleValue ?? 10_000
    let maximumAge = (options?["maximumAge"] as? NSNumber)?.doubleValue ?? 0
    whenPermitted(callback) {
      if maximumAge > 0, let known = self.authorization?.location,
        known.horizontalAccuracy >= 0,
        -known.timestamp.timeIntervalSinceNow * 1000 <= maximumAge
      {
        callback(["position": Self.position(known)])
        return
      }
      let manager = self.makeManager(precise: precise)
      // A fix from before the request, which Core Location hands over first
      // when it has one, answers only within maximumAge: 0, as the web's
      // default, asks for a fix found afresh.
      let request = Request(
        manager: manager, callback: callback,
        oldest: Date(timeIntervalSinceNow: -maximumAge / 1000))
      let key = ObjectIdentifier(manager)
      self.requests[key] = request
      // finish() does nothing for a request that has answered already.
      let deadline = DispatchWorkItem {
        self.finish(key, ["error": "timeout", "message": "No position came in time."])
      }
      request.deadline = deadline
      DispatchQueue.main.asyncAfter(deadline: .now() + timeout / 1000, execute: deadline)
      // Updates rather than requestLocation(), which answers once, possibly
      // with a fix older than maximumAge allows: finish() stops them at the
      // first fresh one.
      manager.startUpdatingLocation()
    }
  }

  /// Starts watch `options.watch`: a position each time the phone moves
  /// `options.distanceFilter` meters, at `options.accuracy`. Calls back `{}`
  /// once it's started; the positions arrive as `position` events.
  ///
  /// With `options.background`, the watch goes on with the app in the
  /// background and the phone locked, which needs the `location` background
  /// mode (angular.json's `backgroundLocation`): it answers `unavailable`
  /// without it.
  @objc func startWatch(_ options: [String: Any]?, callback: @escaping LynxCallbackBlock) {
    let id = (options?["watch"] as? NSNumber)?.intValue ?? 0
    let precise = (options?["accuracy"] as? String) != "approximate"
    let distance = (options?["distanceFilter"] as? NSNumber)?.doubleValue ?? 0
    let background = (options?["background"] as? NSNumber)?.boolValue ?? false
    if background && !Self.hasBackgroundMode {
      callback([
        "error": "unavailable",
        "message":
          "A watch that goes on in the background needs angular.json's backgroundLocation, which gives the app iOS's location background mode.",
      ])
      return
    }
    whenPermitted(callback) {
      let manager = self.makeManager(precise: precise)
      // Every fix, filtered by distance from the last one sent in
      // didUpdateLocations: Core Location's own filter measures from the
      // last fix it delivered, which includes the ones the module dropped,
      // so the two together could withhold a move past the filter.
      manager.distanceFilter = kCLDistanceFilterNone
      // Core Location would otherwise stop the watch by itself when it
      // decides the phone has stopped moving, and not say so.
      manager.pausesLocationUpdatesAutomatically = false
      if background {
        // On in the background too, which the background mode allows. A
        // watch the app starts on the screen with "while using the app"
        // carries on there, with iOS's location indicator in the status bar
        // meanwhile; shown with Always too, so the person sees why their
        // battery goes. Without this, iOS stops the watch's updates once it
        // suspends the app.
        manager.allowsBackgroundLocationUpdates = true
        manager.showsBackgroundLocationIndicator = true
      }
      self.watches[id] = Watch(manager: manager, distance: distance)
      self.watchIDs[ObjectIdentifier(manager)] = id
      manager.startUpdatingLocation()
      callback([:])
    }
  }

  @objc func stopWatch(_ id: Double, callback: @escaping LynxCallbackBlock) {
    DispatchQueue.main.async {
      self.endWatch(Int(id))
      callback([:])
    }
  }

  // MARK: - CLLocationManagerDelegate

  func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
    guard manager === authorization, !destroyed else { return }
    // It's called once as the manager is made, too, before anyone answered.
    if manager.authorizationStatus != .notDetermined {
      let waiting = permissionWaiters
      permissionWaiters.removeAll()
      waiting.forEach { $0() }
    }
    // angular-lynx:location-always
    // The person chose Always in the prompt to change to it.
    if manager.authorizationStatus == .authorizedAlways { answerAlways() }
    let watchedRegions = Array(regions.keys)
    // /angular-lynx:location-always
    // The watches running now: one started after the services read below
    // began started with the newer answer, so this one mustn't end it.
    let running = Array(watches.keys)
    withServices { on in
      let state = self.state(servicesOn: on)
      // The watches can't go on once the app may not find the phone,
      // including when an Allow Once grant expires and iOS goes back to
      // not determined. The runtime asks again if the app starts another.
      if state == "denied" || state == "off" || state == "unknown" {
        for id in running where self.watches[id] != nil {
          self.endWatch(id)
          self.send([
            "type": "watchStopped", "watch": id, "error": state == "off" ? "off" : "denied",
            "message": Self.message(for: state),
          ])
        }
      }
      // angular-lynx:location-always
      // An area needs Always and the precise location, which the person can
      // take back in Settings while the app is away.
      if !self.mayWatchRegions(servicesOn: on) {
        for id in watchedRegions where self.regions[id] != nil {
          self.endRegionWatch(id)
          self.send([
            "type": "watchStopped", "watch": id, "error": on ? "denied" : "off",
            "message": on ? Self.regionDeniedMessage : Self.message(for: "off"),
          ])
        }
      }
      // /angular-lynx:location-always
      var status = self.status(servicesOn: on)
      let reported = "\(state) \(status["always"] as? Bool ?? false)"
      guard reported != self.reportedState else { return }
      self.reportedState = reported
      status["type"] = "state"
      self.send(status)
    }
  }

  // angular-lynx:location-always
  /// Asks whether the phone is in a region as soon as Core Location watches
  /// it: it says nothing for a phone already inside until it leaves.
  func locationManager(_ manager: CLLocationManager, didStartMonitoringFor region: CLRegion) {
    guard regionID(region) != nil else { return }
    manager.requestState(for: region)
  }

  /// Every boundary crossing, and each answer to `requestState(for:)`. Core
  /// Location tells every manager's delegate (each one here is this
  /// module), and asking again repeats what it said, so an event goes out
  /// only when the phone has gone in or out: `enter` the first time it's
  /// found inside, `exit` once it's left. Found outside at the start sends
  /// nothing, as Android's proximity alerts send nothing then.
  func locationManager(
    _ manager: CLLocationManager, didDetermineState state: CLRegionState, for region: CLRegion
  ) {
    guard let id = regionID(region), let watch = regions[id] else { return }
    switch state {
    case .inside:
      guard watch.inside != true else { return }
      watch.inside = true
      send(["type": "region", "watch": id, "event": "enter"])
    case .outside:
      let wasInside = watch.inside == true
      watch.inside = false
      if wasInside { send(["type": "region", "watch": id, "event": "exit"]) }
    default:
      break
    }
  }

  func locationManager(
    _ manager: CLLocationManager, monitoringDidFailFor region: CLRegion?, withError error: Error
  ) {
    guard let region, let id = regionID(region), regions[id] != nil else { return }
    endRegionWatch(id)
    let denied = (error as? CLError)?.code == .regionMonitoringDenied
    send([
      "type": "watchStopped", "watch": id, "error": denied ? "denied" : "failed",
      "message": denied
        ? Self.regionDeniedMessage
        : "Watching the area failed: \(error.localizedDescription)",
    ])
  }
  // /angular-lynx:location-always

  func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
    let key = ObjectIdentifier(manager)
    // A location without a horizontal accuracy isn't valid.
    let valid = locations.filter { $0.horizontalAccuracy >= 0 }
    if let request = requests[key] {
      guard let fresh = valid.last(where: { $0.timestamp >= request.oldest }) else { return }
      finish(key, ["position": Self.position(fresh)])
    } else if let id = watchIDs[key], let watch = watches[id] {
      for location in valid {
        // The watch's distance filter, from the last fix sent, as on Android
        // and the web (Core Location's own is off: see startWatch).
        if watch.distance > 0, let last = watch.last,
          location.distance(from: last) < watch.distance
        {
          continue
        }
        watch.last = location
        send(["type": "position", "watch": id, "position": Self.position(location)])
      }
    }
  }

  func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
    let key = ObjectIdentifier(manager)
    let code = (error as? CLError)?.code
    if requests[key] != nil {
      // locationUnknown is for now: Core Location keeps trying until the
      // deadline.
      if code == .locationUnknown { return }
      if code == .denied {
        finish(key, ["error": "denied", "message": Self.message(for: "denied")])
      } else {
        finish(key, ["error": "failed", "message": "No position: \(error.localizedDescription)"])
      }
    } else if let id = watchIDs[key] {
      // locationUnknown is for now: Core Location keeps trying. A refusal
      // also changes the authorization, which ends every watch, so only
      // what's left ends this one.
      guard code != .locationUnknown, code != .denied else { return }
      endWatch(id)
      send([
        "type": "watchStopped", "watch": id, "error": "failed",
        "message": "The location failed: \(error.localizedDescription)",
      ])
    }
  }

  // MARK: - Helpers

  /// `{ state, always }`: the runtime's state, and whether the app may find
  /// the phone while it isn't in use (Always, which iOS also reports while
  /// it's provisional: see `askAlways`).
  private func status(servicesOn: Bool) -> [String: Any] {
    [
      "state": state(servicesOn: servicesOn),
      "always": servicesOn && authorization?.authorizationStatus == .authorizedAlways,
    ]
  }

  /// The runtime's name for the app's authorization, with Location turned
  /// off for the whole phone first: iOS then reports every app as denied.
  private func state(servicesOn: Bool) -> String {
    guard let manager = authorization else { return "unknown" }
    switch manager.authorizationStatus {
    case .notDetermined: return servicesOn ? "unknown" : "off"
    case .denied: return servicesOn ? "denied" : "off"
    case .restricted: return "denied"
    case .authorizedWhenInUse, .authorizedAlways:
      if !servicesOn { return "off" }
      return manager.accuracyAuthorization == .fullAccuracy ? "precise" : "approximate"
    @unknown default: return "denied"
    }
  }

  /// Runs `body` on the main thread with whether Location is on for the
  /// phone, read on `servicesQueue`: iOS warns that reading it on the main
  /// thread can block the UI. Makes the authorization manager first.
  ///
  /// The queue is serial, so the reads happen in the order they're asked
  /// for, and each hands its answer to the main queue after the one before:
  /// a body never runs with an answer older than one a body already used,
  /// which could send `off`, and end the watches, after Location came back
  /// on.
  private func withServices(_ body: @escaping (Bool) -> Void) {
    DispatchQueue.main.async {
      self.makeAuthorization()
      self.servicesQueue.async {
        let on = CLLocationManager.locationServicesEnabled()
        DispatchQueue.main.async {
          guard !self.destroyed else { return }
          body(on)
        }
      }
    }
  }

  private func makeAuthorization() {
    guard authorization == nil, !destroyed else { return }
    let manager = CLLocationManager()
    manager.delegate = self
    authorization = manager
    // angular-lynx:location-always
    // A page that's gone without destroy(), such as one the app quit under,
    // left its regions watched, and Core Location would go on launching the
    // app for them: they're no live page's, so they stop.
    Self.liveInstances.insert(instance)
    for region in manager.monitoredRegions where region.identifier.hasPrefix(Self.regionPrefix) {
      let owner = region.identifier.dropFirst(Self.regionPrefix.count).split(separator: ".").first
      if let owner, !Self.liveInstances.contains(String(owner)) {
        manager.stopMonitoring(for: region)
      }
    }
    // /angular-lynx:location-always
  }

  /// Runs `body` once the person has answered the prompt, showing it if
  /// they haven't been asked. Must be called on the main thread.
  private func whenAnswered(_ body: @escaping () -> Void) {
    makeAuthorization()
    guard let manager = authorization else { return }
    guard manager.authorizationStatus == .notDetermined else {
      body()
      return
    }
    permissionWaiters.append(body)
    if permissionWaiters.count == 1 {
      manager.requestWhenInUseAuthorization()
    }
  }

  // angular-lynx:location-always
  /// Runs `body` once the person has answered for Always, asking if they
  /// haven't been asked. Must be called on the main thread.
  ///
  /// - Not asked at all: `requestAlwaysAuthorization()` shows the usual
  ///   prompt, whose "Allow While Using App" grants Always for now, until
  ///   the app first hears about an area in the background, when iOS asks
  ///   the person whether to keep it. Its answer is the authorization
  ///   changing.
  /// - "While using the app", never asked for Always: iOS's prompt to change
  ///   to Always, which it shows once per install (`promptForAlways`). A
  ///   call while it's open waits for the same answer.
  /// - Anything else answers at once: iOS wouldn't ask again.
  private func askAlways(_ body: @escaping () -> Void) {
    makeAuthorization()
    guard let manager = authorization else { return }
    switch manager.authorizationStatus {
    case .notDetermined:
      // After the answer, again: one to a "while using" request already
      // open still leaves the prompt to change to Always.
      permissionWaiters.append { self.askAlways(body) }
      if permissionWaiters.count == 1 {
        UserDefaults.standard.set(true, forKey: Self.askedAlwaysKey)
        manager.requestAlwaysAuthorization()
      }
    case .authorizedWhenInUse
    where !alwaysWaiters.isEmpty || !UserDefaults.standard.bool(forKey: Self.askedAlwaysKey):
      // A prompt still open answers this call too: the key is set as it
      // opens, so reading it alone would answer before the person has.
      alwaysWaiters.append(body)
      if alwaysWaiters.count == 1 { promptForAlways(manager) }
    default:
      body()
    }
  }

  /// Shows iOS's prompt to change "while using the app" to Always, and
  /// answers the calls waiting for it. Choosing Always changes the
  /// authorization, which answers them, but keeping "While Using" changes
  /// nothing, and iOS doesn't say so. The app leaves the active state for a
  /// moment around the prompt (while it shows, as system alerts have; in the
  /// iOS 27 Simulator, only as it closes, for either answer), so the answer
  /// is the app becoming active again after it left.
  ///
  /// iOS shows the prompt only to an active app, so an app that isn't
  /// active answers at once without using up the one ask. iOS shows none
  /// after "Allow Once", nor to an app it asked before its data was
  /// cleared, and nothing says so: the calls are answered after
  /// `alwaysPromptLimit` without the app leaving the active state. A person
  /// who answers later still reaches the runtime, through the authorization
  /// change's `state` event.
  private func promptForAlways(_ manager: CLLocationManager) {
    guard UIApplication.shared.applicationState == .active else {
      answerAlways()
      return
    }
    UserDefaults.standard.set(true, forKey: Self.askedAlwaysKey)
    alwaysPrompts += 1
    let prompt = alwaysPrompts
    var left = false
    let center = NotificationCenter.default
    alwaysObservers = [
      center.addObserver(
        forName: UIApplication.willResignActiveNotification, object: nil, queue: .main
      ) { _ in left = true },
      center.addObserver(
        forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
      ) { [weak self] _ in
        if left { self?.answerAlways() }
      },
    ]
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.alwaysPromptLimit) { [weak self] in
      // Not once the app has left the active state: the prompt is showing,
      // and its close answers.
      guard let self, !left, self.alwaysPrompts == prompt else { return }
      self.answerAlways()
    }
    manager.requestAlwaysAuthorization()
  }

  /// Answers the calls waiting for the prompt to change to Always, once.
  private func answerAlways() {
    alwaysObservers.forEach(NotificationCenter.default.removeObserver)
    alwaysObservers.removeAll()
    let waiting = alwaysWaiters
    alwaysWaiters.removeAll()
    waiting.forEach { $0() }
  }

  /// Runs `action` on the main thread once the app may watch areas: with
  /// Location on, Always (asked for first, see `askAlways`) and the precise
  /// location, which iOS watches areas with only. Otherwise `callback`
  /// answers why not.
  private func whenAlways(
    _ callback: @escaping LynxCallbackBlock, _ action: @escaping () -> Void
  ) {
    withServices { on in
      guard on else {
        callback(["error": "off", "message": Self.message(for: "off")])
        return
      }
      self.askAlways {
        if self.mayWatchRegions(servicesOn: true) {
          action()
        } else {
          callback(["error": "denied", "message": Self.regionDeniedMessage])
        }
      }
    }
  }

  private func mayWatchRegions(servicesOn: Bool) -> Bool {
    guard servicesOn, let manager = authorization else { return false }
    return manager.authorizationStatus == .authorizedAlways
      && manager.accuracyAuthorization == .fullAccuracy
  }

  /// The id the runtime gave one of this module's regions, or nil for
  /// another page's or another library's.
  private func regionID(_ region: CLRegion) -> Int? {
    let prefix = "\(Self.regionPrefix)\(instance)."
    guard region.identifier.hasPrefix(prefix) else { return nil }
    return Int(region.identifier.dropFirst(prefix.count))
  }

  private func endRegionWatch(_ id: Int) {
    guard let watch = regions.removeValue(forKey: id) else { return }
    authorization?.stopMonitoring(for: watch.region)
  }

  private static let regionDeniedMessage =
    "Watching an area needs the location all the time (Always) and the precise location, which the app isn't allowed."
  // /angular-lynx:location-always

  /// Runs `action` on the main thread once the app may find the phone,
  /// asking first if the person hasn't been asked. Otherwise `callback`
  /// answers why not.
  private func whenPermitted(
    _ callback: @escaping LynxCallbackBlock, _ action: @escaping () -> Void
  ) {
    withServices { on in
      guard on else {
        callback(["error": "off", "message": Self.message(for: "off")])
        return
      }
      self.whenAnswered {
        switch self.state(servicesOn: true) {
        case "precise", "approximate": action()
        default: callback(["error": "denied", "message": Self.message(for: "denied")])
        }
      }
    }
  }

  private func makeManager(precise: Bool) -> CLLocationManager {
    let manager = CLLocationManager()
    manager.delegate = self
    // Reduced accuracy is a few kilometers, from Wi-Fi and cell towers,
    // which is quicker and cheaper than GPS.
    manager.desiredAccuracy = precise ? kCLLocationAccuracyBest : kCLLocationAccuracyReduced
    return manager
  }

  /// Answers a one-off request, once, and lets its manager go.
  private func finish(_ key: ObjectIdentifier, _ result: [String: Any]) {
    guard let request = requests.removeValue(forKey: key) else { return }
    request.deadline?.cancel()
    request.manager.stopUpdatingLocation()
    request.manager.delegate = nil
    request.callback(result)
  }

  private func endWatch(_ id: Int) {
    guard let manager = watches.removeValue(forKey: id)?.manager else { return }
    watchIDs.removeValue(forKey: ObjectIdentifier(manager))
    manager.stopUpdatingLocation()
    manager.delegate = nil
  }

  private func send(_ payload: [String: Any]) {
    guard !destroyed else { return }
    context?.sendGlobalEvent(Self.eventName, withParams: [payload])
  }

  private static func message(for code: String) -> String {
    code == "off"
      ? "Location is turned off for the phone."
      : "The app isn't allowed to find the phone."
  }

  /// A location as the runtime reads it. What iOS doesn't know (a negative
  /// accuracy, course or speed) is left out, and the runtime reads it as
  /// null.
  private static func position(_ location: CLLocation) -> [String: Any] {
    var position: [String: Any] = [
      "latitude": location.coordinate.latitude,
      "longitude": location.coordinate.longitude,
      "accuracy": location.horizontalAccuracy,
      "timestamp": (location.timestamp.timeIntervalSince1970 * 1000).rounded(),
    ]
    // Above the WGS 84 ellipsoid, as the web and Android give it:
    // `altitude` is above sea level.
    // Core Location's altitude is invalid when its accuracy isn't positive.
    if location.verticalAccuracy > 0 {
      position["altitude"] = location.ellipsoidalAltitude
      position["altitudeAccuracy"] = location.verticalAccuracy
    }
    if location.course >= 0 { position["heading"] = location.course }
    if location.speed >= 0 { position["speed"] = location.speed }
    return position
  }
}
