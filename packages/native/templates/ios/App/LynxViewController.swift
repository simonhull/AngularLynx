import Lynx
import UIKit

/// Hosts the app's single LynxView. Angular Router does all navigation inside
/// it, so the shell never pushes another view controller.
final class LynxViewController: UIViewController, LynxViewLifecycle {
  private var lynxView: LynxView?
  /// The font scale the LynxView was built with, which Lynx gives each engine
  /// it sets up (see lynxView(_:didLoadFinishedWithUrl:)).
  private var builtFontScale: CGFloat = 1
  /// The color scheme Lynx answers `prefers-color-scheme` with, in the media
  /// queries it evaluates itself: the phone's, unless the app chose light or
  /// dark (ShellModule's setColorScheme). The one the LynxView was built
  /// with, which Lynx gives each engine it sets up, as it does the font
  /// scale, and the one last given to it.
  private var colorSchemeOverride: LynxColorScheme?
  private var builtColorScheme: LynxColorScheme = .light
  private var appliedColorScheme: LynxColorScheme = .light
  private var lastViewport: CGRect = .zero
  /// The window's size, as Lynx last heard it: the screen's, which the
  /// LynxView is built with, until layoutLynxView finds the view in its window.
  private var lastScreen: CGSize = .zero

  /// Where the app is, for LynxAppState: "active", "inactive" or
  /// "background". Sent in the global props, and again as the scene's
  /// activation changes (appStateDidChange). It starts from the app's state
  /// when the view loads, which is "inactive" while the app launches: the
  /// scene becomes active just after.
  private var appState = LynxViewController.appState(of: UIApplication.shared.applicationState)

  /// The block observers observeAppState() adds. NotificationCenter keeps a
  /// block observer until it's removed, and iOS can disconnect the scene and
  /// build a new controller, so deinit removes them.
  private var appStateObservers: [NSObjectProtocol] = []

  /// Whether the phone is online, for LynxNetwork: sent in the global props,
  /// and again each time it changes. Released with the controller, which
  /// stops its monitor.
  private var networkStatus: NetworkStatus?

  deinit {
    for observer in appStateObservers {
      NotificationCenter.default.removeObserver(observer)
    }
  }

  /// Whether the page fills the screen, under the status bar and the home
  /// indicator: angular.json's `edgeToEdge`, which the generator writes into
  /// Info.plist. A project generated before the option existed has no key,
  /// and gets the default.
  private let edgeToEdge =
    Bundle.main.object(forInfoDictionaryKey: "AngularLynxEdgeToEdge") as? Bool ?? true

  /// Whether the app's text follows Dynamic Type, and the largest scale it
  /// takes: angular.json's `textScaling`, which the generator writes into
  /// Info.plist. A project generated before the option existed follows it,
  /// without a cap.
  private let textScaling =
    Bundle.main.object(forInfoDictionaryKey: "AngularLynxTextScaling") as? Bool ?? true
  private let maxTextScale =
    (Bundle.main.object(forInfoDictionaryKey: "AngularLynxMaxTextScale") as? NSNumber)?.doubleValue

  override func viewDidLoad() {
    super.viewDidLoad()
    // The launch screen's color (angular.json's splash.backgroundColor),
    // behind the LynxView, so no other color shows between the two.
    view.backgroundColor = UIColor(named: "LaunchBackground") ?? .systemBackground

    let fetcher = BundleResourceFetcher.shared
    lastScreen = UIScreen.main.bounds.size
    // The shell's native modules, which the runtime's services call.
    let config = LynxConfig(provider: LynxEnv.sharedInstance().config.templateProvider)
    config.register(WebAuthModule.self)
    config.register(LocalStorageModule.self)
    config.register(SecureStorageModule.self)
    // LynxClipboard's text (ClipboardModule).
    config.register(ClipboardModule.self)
    // LynxHaptics' taps (HapticsModule).
    config.register(HapticsModule.self)
    config.register(LinkingModule.self)
    // The photo picker behind LynxImagePicker (ImagePickerModule).
    config.register(ImagePickerModule.self)
    // The share sheet behind LynxShare (ShareModule).
    config.register(ShareModule.self)
    // The contact picker behind LynxContacts.pick() (ContactPickerModule),
    // which needs no permission, so every app has it.
    config.register(ContactPickerModule.self)
    // Face ID and Touch ID behind LynxBiometrics (BiometricsModule), which
    // only an app with permissions.biometrics keeps: by name, so the shell
    // builds without it.
    if let biometrics = NSClassFromString("AngularLynxBiometricsModule") as? LynxModule.Type {
      config.register(biometrics)
    }
    // The document picker behind LynxFilePicker (FilePickerModule), which
    // only an app with angular.json's filePicker keeps: by name too.
    if let filePicker = NSClassFromString("AngularLynxFilePickerModule") as? LynxModule.Type {
      config.register(filePicker)
    }
    // Saving to the photo library behind LynxPhotoLibrary
    // (PhotoLibraryModule), which only an app with permissions.savePhotos
    // keeps: by name, so the shell builds without it.
    if let photoLibrary = NSClassFromString("AngularLynxPhotoLibraryModule")
      as? LynxModule.Type
    {
      config.register(photoLibrary)
    }
    // The camera's code scanner behind LynxBarcodeScanner
    // (BarcodeScannerModule), by name: the generator leaves its source out
    // of an app whose angular.json doesn't set permissions.camera, since App
    // Store Connect flags an app whose code uses the camera without a camera
    // usage description.
    if let barcodeScanner = NSClassFromString("AngularLynxBarcodeScannerModule")
      as? LynxModule.Type
    {
      config.register(barcodeScanner)
    }
    // The motion sensors, the compass and shakes behind LynxMotion
    // (MotionModule), by name too: the generator leaves its source out of an
    // app whose angular.json doesn't set motion.
    if let motion = NSClassFromString("AngularLynxMotionModule") as? LynxModule.Type {
      config.register(motion)
    }
    // <canvas>'s WebGL (AngularLynxWebGL.h), which the runtime calls from
    // the main thread. It's Objective-C, which Swift reaches without a
    // bridging header by name.
    if let webGL = NSClassFromString("AngularLynxWebGLModule") as? LynxModule.Type {
      config.register(webGL)
    }
    // Bluetooth LE behind LynxBluetooth (BluetoothModule), by name too: the
    // generator leaves its source out of an app whose angular.json doesn't
    // set permissions.bluetooth, since App Store Connect flags an app whose
    // code uses CoreBluetooth without a Bluetooth usage description.
    if let bluetooth = NSClassFromString("AngularLynxBluetoothModule") as? LynxModule.Type {
      config.register(bluetooth)
    }
    // StoreKit's rating prompt behind LynxStoreReview (StoreReviewModule), by
    // name too: the generator leaves its source out of an app whose
    // angular.json doesn't set storeReview.
    if let storeReview = NSClassFromString("AngularLynxStoreReviewModule") as? LynxModule.Type {
      config.register(storeReview)
    }
    // The event editor behind LynxCalendar (CalendarModule), by name too:
    // the generator leaves its source out of an app whose angular.json
    // doesn't set calendar.
    if let calendar = NSClassFromString("AngularLynxCalendarModule") as? LynxModule.Type {
      config.register(calendar)
    }
    // Sign in with Apple's sheet behind LynxAppleSignIn (AppleSignInModule),
    // by name too: the generator leaves its source out of an app whose
    // angular.json doesn't set signInWithApple, with the entitlement it needs.
    if let appleSignIn = NSClassFromString("AngularLynxAppleSignInModule") as? LynxModule.Type {
      config.register(appleSignIn)
    }
    // What other apps share to this one, behind LynxShareTarget
    // (ShareTargetModule), by name too: the generator leaves its source, and
    // the Share Extension that leaves the shares, out of an app whose
    // angular.json has no shareTarget.
    if let shareTarget = NSClassFromString("AngularLynxShareTargetModule") as? LynxModule.Type {
      config.register(shareTarget)
    }
    // App Tracking Transparency's prompt behind LynxTracking (TrackingModule),
    // by name too: the generator leaves its source out of an app whose
    // angular.json doesn't set permissions.tracking, since iOS ends an app
    // that asks without NSUserTrackingUsageDescription.
    if let tracking = NSClassFromString("AngularLynxTrackingModule") as? LynxModule.Type {
      config.register(tracking)
    }
    // The microphone's recorder behind LynxAudioRecorder
    // (AudioRecorderModule), by name too: the generator leaves its source out
    // of an app whose angular.json doesn't set permissions.microphone, since
    // App Store Connect flags an app whose code uses the microphone without
    // a microphone usage description.
    if let audioRecorder = NSClassFromString("AngularLynxAudioRecorderModule")
      as? LynxModule.Type
    {
      config.register(audioRecorder)
    }
    // Core NFC's reader behind LynxNfc (NfcModule), by name too: the
    // generator leaves its source out of an app whose angular.json doesn't
    // set permissions.nfc, with the usage description and entitlement it
    // needs.
    if let nfc = NSClassFromString("AngularLynxNfcModule") as? LynxModule.Type {
      config.register(nfc)
    }
    // The Wi-Fi network reads and joins behind LynxWifi (WifiModule), by
    // name too: the generator leaves its source out of an app whose
    // angular.json doesn't set wifi, with the entitlements it needs.
    if let wifi = NSClassFromString("AngularLynxWifiModule") as? LynxModule.Type {
      config.register(wifi)
    }
    // Core Location behind LynxGeolocation (GeolocationModule), by name
    // too: the generator leaves its source out of an app whose angular.json
    // doesn't set permissions.location, since App Store Connect flags Core
    // Location code without NSLocationWhenInUseUsageDescription.
    if let geolocation = NSClassFromString("AngularLynxGeolocationModule") as? LynxModule.Type {
      config.register(geolocation)
    }
    // The address book behind LynxContacts.getAll() (ContactsModule), by
    // name too: the generator leaves its source out of an app whose
    // angular.json doesn't set permissions.contacts, since App Store Connect
    // flags CNContactStore code without NSContactsUsageDescription.
    if let contacts = NSClassFromString("AngularLynxContactsModule") as? LynxModule.Type {
      config.register(contacts)
    }
    // Bundled files for the main thread's fetch and Image (AssetsModule).
    config.register(AssetsModule.self)
    // The secure random bytes behind the main thread's
    // crypto.getRandomValues() (CryptoModule), by name: the generator leaves
    // its source out of an app whose code never calls it.
    if let crypto = NSClassFromString("AngularLynxCryptoModule") as? LynxModule.Type {
      config.register(crypto)
    }
    // The full collections the runtime asks for after screens go
    // (ShellModule).
    // Its param reaches this controller, for the app's color scheme.
    config.register(ShellModule.self, param: AngularLynxPluginHost(self))
    // The shortcuts the person runs from Siri, Spotlight or the Shortcuts
    // app, which LynxShortcuts takes (ShortcutsModule).
    config.register(ShortcutsModule.self)
    // `ng serve --platform ios`'s live reload, in the development build.
    DevServer.shared.register(in: config)
    // The app's native plugins' modules and elements (angular.json's
    // `nativePlugins`), after the shell's own and the dev server's, as on
    // Android. A module gets this controller, held weakly, in its param, to
    // present a screen from.
    AngularLynxPlugins.register(in: config, host: self)
    builtFontScale = textScale()
    builtColorScheme = colorScheme()
    appliedColorScheme = builtColorScheme
    let lynxView = LynxView { builder in
      builder.config = config
      // Lynx's engine thread, which runs the main thread's JavaScript (the
      // whole Angular app), layout and Lynx's animator, gets a thread of its
      // own. Lynx's default, AllOnUI, runs it on the UI thread, where change
      // detection, a screen being built or a long event handler took frames
      // from what UIKit runs itself: a scroll view's momentum, typing, a web
      // view. Off it, the element tree reaches the screen a step later, once
      // the flush crosses to the UI thread: the build plugin turns on Lynx's
      // pending invokes so UI methods follow it, and the runtime sets
      // enable-async-list on every <list>, which this strategy requires.
      builder.setThreadStrategyForRender(.mostOnTASM)
      // Lets main-thread code, where Angular runs, call the config's modules
      // with lynx.module(name): WebGL needs answers synchronously. Lynx calls
      // them on its engine thread, not the UI thread (see AngularLynxWebGL.h).
      builder.enableMTSModule = true
      builder.screenSize = self.lastScreen
      // The user's text size (see textScale()). The build tells Lynx to
      // scale only `sp` lengths by it, which the page's root font size is
      // written in, so every rem grows with it and a px size doesn't.
      builder.fontScale = self.builtFontScale
      // The phone's light or dark, from the first frame, for the media
      // queries Lynx evaluates itself (see colorScheme()).
      builder.colorScheme = self.builtColorScheme
      builder.enableGenericResourceFetcher = .true
      builder.genericResourceFetcher = fetcher
      builder.templateResourceFetcher = fetcher
      builder.mediaResourceFetcher = fetcher
    }
    lynxView.layoutWidthMode = .exact
    lynxView.layoutHeightMode = .exact
    view.addSubview(lynxView)
    self.lynxView = lynxView
    lynxView.addLifecycleClient(self)
    // Who hears that a shortcut ran, or a link arrived, while the app is open.
    ShortcutCenter.shared.lynxView = lynxView
    LinkCenter.shared.lynxView = lynxView

    layoutLynxView()
    lynxView.updateGlobalProps(with: globalProps())
    // The bundle inside the app, or in the development build, the dev
    // server's, which it loads again on every edit.
    let templateURL = DevServer.shared.templateURL
    lynxView.loadTemplate(fromURL: templateURL, initData: nil)
    // The launch screen, over the LynxView until the app's first screen is
    // drawn: iOS takes its own down at the first frame, which is the empty
    // LynxView (SplashScreen.swift). The development build's messages go
    // over it.
    SplashScreen.shared.show(over: view)
    DevServer.shared.attach(to: view) { [weak self] in
      // A new app starts from the phone's color scheme, as the runtime does,
      // until it chooses one itself.
      self?.colorSchemeOverride = nil
      self?.lynxView?.loadTemplate(fromURL: templateURL, initData: nil)
    }

    // Send the new theme when the phone switches between light and dark
    // while the app is open. Before iOS 17, traitCollectionDidChange does.
    if #available(iOS 17.0, *) {
      registerForTraitChanges([UITraitUserInterfaceStyle.self]) {
        (controller: LynxViewController, _: UITraitCollection) in
        controller.applyColorScheme()
        controller.lynxView?.updateGlobalProps(with: controller.globalProps())
      }
    }

    // Send the accessibility settings again when the user changes one while
    // the app is open, so the components adapt at once.
    for name in [
      UIAccessibility.reduceMotionStatusDidChangeNotification,
      UIAccessibility.reduceTransparencyStatusDidChangeNotification,
      UIAccessibility.darkerSystemColorsStatusDidChangeNotification,
    ] {
      NotificationCenter.default.addObserver(
        self, selector: #selector(accessibilitySettingsDidChange), name: name, object: nil)
    }
    NotificationCenter.default.addObserver(
      self, selector: #selector(contentSizeCategoryDidChange),
      name: UIContentSizeCategory.didChangeNotification, object: nil)

    // Send the app's state again each time the scene's activation changes.
    observeAppState()

    // Send whether the phone is online again each time it changes.
    networkStatus = NetworkStatus { [weak self] _ in
      guard let self else { return }
      self.lynxView?.updateGlobalProps(with: self.globalProps())
    }
  }

  @objc private func accessibilitySettingsDidChange() {
    lynxView?.updateGlobalProps(with: globalProps())
  }

  /// The scene's activation changes, as the state each one leads to. Lynx
  /// tells the app's code nothing when it leaves the screen or comes back,
  /// so the shell sends the state itself (LynxAppState). Resigning active,
  /// for Control Center, Notification Center, the app switcher or a call,
  /// is "inactive", and leaving the screen is "background".
  private static let appStateNotifications: [(Notification.Name, String)] = [
    (UIScene.didActivateNotification, "active"),
    (UIScene.willDeactivateNotification, "inactive"),
    (UIScene.didEnterBackgroundNotification, "background"),
    (UIScene.willEnterForegroundNotification, "inactive"),
  ]

  private static func appState(of state: UIApplication.State) -> String {
    switch state {
    case .active: return "active"
    case .background: return "background"
    default: return "inactive"
    }
  }

  private func observeAppState() {
    appStateObservers = Self.appStateNotifications.map { name, state in
      NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) {
        [weak self] _ in
        guard let self, self.appState != state else { return }
        self.appState = state
        self.lynxView?.updateGlobalProps(with: self.globalProps())
      }
    }
  }

  /// The user chose another text size while the app was open: the page's
  /// root font size, and with it every rem, takes the new scale at once, as
  /// UIKit's own text does, and LynxAccessibilitySettings.textScale() hears it.
  @objc private func contentSizeCategoryDidChange() {
    lynxView?.updateFontScale(textScale())
    lynxView?.updateGlobalProps(with: globalProps())
  }

  /// A load sets up a new engine, as the development build's reload does, and
  /// Lynx gives it the font scale the LynxView was built with: updateFontScale
  /// doesn't change that. So a size chosen since then would be lost on reload
  /// while `textScale` kept it; give the new page the current scale. The
  /// same goes for the color scheme.
  func lynxView(_ view: LynxView!, didLoadFinishedWithUrl url: String!) {
    let scale = textScale()
    if scale != builtFontScale {
      view.updateFontScale(scale)
    }
    appliedColorScheme = builtColorScheme
    applyColorScheme()
  }

  /// The app's own choice, from ShellModule: `light` or `dark` whatever the
  /// phone says, or `system` to follow it again. On the main thread.
  func setColorScheme(_ scheme: String) {
    switch scheme {
    case "light": colorSchemeOverride = .light
    case "dark": colorSchemeOverride = .dark
    default: colorSchemeOverride = nil
    }
    applyColorScheme()
  }

  /// Lynx has no `prefers-color-scheme` of its own to read: it answers the
  /// media queries it evaluates itself, those that combine the color scheme
  /// with another condition (the build turns one on the color scheme alone
  /// into `page.dark` rules), from the scheme the host gives it, which is
  /// light unless the host says otherwise. The app's own choice wins over
  /// the phone's, as it does for the `dark` class.
  private func colorScheme() -> LynxColorScheme {
    if let colorSchemeOverride { return colorSchemeOverride }
    return traitCollection.userInterfaceStyle == .dark ? .dark : .light
  }

  /// Gives Lynx the color scheme, only when it changes: Lynx resolves the
  /// page's styles again for each.
  private func applyColorScheme() {
    let scheme = colorScheme()
    guard scheme != appliedColorScheme else { return }
    appliedColorScheme = scheme
    // Lynx's updateColorScheme:, which Swift imports as update(_:).
    lynxView?.update(scheme)
  }

  /// How much larger than the default the user's Dynamic Type size draws body
  /// text: 1 at the default (Large), about 1.24 at the largest of the
  /// standard sizes and 3.1 at the largest accessibility size, and below 1 at
  /// the smaller sizes. Capped at angular.json's `textScaling.max`, and 1
  /// with `"textScaling": false`.
  ///
  /// Read from the app's content size category rather than the view's
  /// traits, which may not have changed yet when the notification arrives.
  private func textScale() -> CGFloat {
    guard textScaling else { return 1 }
    let traits = UITraitCollection(
      preferredContentSizeCategory: UIApplication.shared.preferredContentSizeCategory)
    let body: CGFloat = 17
    let scale = UIFontMetrics(forTextStyle: .body).scaledValue(for: body, compatibleWith: traits) / body
    guard let maxTextScale else { return scale }
    return min(scale, CGFloat(maxTextScale))
  }

  @available(iOS, deprecated: 17.0, message: "registerForTraitChanges in viewDidLoad replaces it")
  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    if #unavailable(iOS 17.0),
      traitCollection.hasDifferentColorAppearance(comparedTo: previousTraitCollection)
    {
      applyColorScheme()
      lynxView?.updateGlobalProps(with: globalProps())
    }
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    layoutLynxView()
  }

  /// The insets change once the view is in its window (they're 0 in
  /// viewDidLoad, when the first global props go), and again on rotation.
  /// An edge-to-edge LynxView keeps its frame when only they change, so
  /// layoutLynxView wouldn't send them.
  override func viewSafeAreaInsetsDidChange() {
    super.viewSafeAreaInsetsDidChange()
    lynxView?.updateGlobalProps(with: globalProps())
  }

  /// Lays the LynxView out over the whole screen, so the page draws under
  /// the status bar and the home indicator, as Safari does for a page with
  /// `viewport-fit=cover`, and pads itself with CSS env(safe-area-inset-*).
  /// With `"edgeToEdge": false` in angular.json, it sits inside the safe area
  /// instead, and nothing draws under the notch or the home indicator.
  ///
  /// Lynx's own env(safe-area-inset-*) stays 0 here: Lynx reads it from the
  /// key window when a LynxView is created, and viewDidLoad runs before
  /// SceneDelegate makes the window key. It couldn't follow a rotation
  /// anyway, as an element reads env() once. The runtime gives every
  /// env(safe-area-inset-*) the safeArea* global props below instead, as CSS
  /// variables on the page that restyle what reads them when they change, and
  /// 0 when the LynxView is inside the safe area (see `edgeToEdge` there).
  ///
  /// It runs again whenever the window changes size: a rotation, and on an
  /// iPad, split view and Stage Manager. Lynx 4 lays the page out again at
  /// the new size by itself, once it's told, in its foldable guide's order:
  /// the window's size, which rpx lengths are a 750th of, then the
  /// LynxView's, which %, vw, vh and @media measure against, then the global
  /// props LynxViewport reads, all in points. A new window size alone
  /// doesn't lay the page out again, which the viewport and triggerLayout do.
  private func layoutLynxView() {
    guard let lynxView else { return }
    let frame = edgeToEdge ? view.bounds : view.bounds.inset(by: view.safeAreaInsets)
    // The window's bounds, once the view is in it; before, the screen's,
    // which the LynxView was built with.
    let screen = view.window?.bounds.size ?? lastScreen
    guard frame != lastViewport || screen != lastScreen else { return }
    if screen != lastScreen {
      lastScreen = screen
      lynxView.updateScreenMetrics(withWidth: screen.width, height: screen.height)
    }
    lastViewport = frame
    lynxView.frame = frame
    lynxView.preferredLayoutWidth = frame.width
    lynxView.preferredLayoutHeight = frame.height
    lynxView.updateViewport(
      withPreferredLayoutWidth: frame.width, preferredLayoutHeight: frame.height)
    lynxView.updateGlobalProps(with: globalProps())
    lynxView.triggerLayout()
  }

  /// The global props the runtime reads: `theme` (LynxTheme), `isNotchScreen`
  /// (LynxSafeArea), `appLocale` (LynxLocale), `appTimeZone` (the `intl`
  /// build option's Intl.DateTimeFormat), the accessibility settings
  /// and text scale (LynxAccessibilitySettings), `appState` (LynxAppState),
  /// `online` (LynxNetwork), `osVersion` (LynxSystemInfo), `initialURL` (LynxLinking and the
  /// router) and the window's and the LynxView's sizes (LynxViewport), plus
  /// the safe-area insets and `edgeToEdge`, which
  /// env(safe-area-inset-*) reads. The Android shell sends the same keys, and
  /// Lynx Explorer sends theme and isNotchScreen too.
  private func globalProps() -> LynxTemplateData {
    let insets = view.safeAreaInsets
    var props: [String: Any] = [
      "platform": "ios",
      // Whether the page fills the screen. The runtime gives env() the insets
      // below only then; otherwise the page is already inside them.
      "edgeToEdge": edgeToEdge,
      "safeAreaTop": insets.top,
      "safeAreaBottom": insets.bottom,
      "safeAreaLeft": insets.left,
      "safeAreaRight": insets.right,
      // Lynx Explorer's test: anything beyond a plain 20pt status bar, as on
      // iPhones with a notch or Dynamic Island.
      "isNotchScreen": insets.top > 20 || insets.bottom > 0 || insets.left > 0
        || insets.right > 0,
      "theme": traitCollection.userInterfaceStyle == .dark ? "Dark" : "Light",
      // Lynx has no API for these. The glass components adapt what they draw
      // to them, and follow Reduce Motion in their own animations.
      "reduceMotion": UIAccessibility.isReduceMotionEnabled,
      "reduceTransparency": UIAccessibility.isReduceTransparencyEnabled,
      // Increase Contrast.
      "increaseContrast": UIAccessibility.isDarkerSystemColorsEnabled,
      // The text size, as the LynxView's font scale has it
      // (LynxAccessibilitySettings.textScale).
      "textScale": textScale(),
      // Whether the app is in the foreground, taking touches.
      "appState": appState,
      // Whether the phone has a connection to the internet. Online until the
      // monitor first answers, which comes after the first props go out.
      "online": networkStatus?.online ?? true,
      // Lynx builds the main thread's SystemInfo, where Angular runs, without
      // the OS version, so LynxSystemInfo reads it from here. The glass
      // components need it: blur-view draws Liquid Glass only from iOS 26.
      "osVersion": UIDevice.current.systemVersion,
      // The sizes Lynx's foldable guide names, in points: the window's, and
      // the LynxView's, which is smaller with "edgeToEdge": false.
      "screenWidth": lastScreen.width,
      "screenHeight": lastScreen.height,
      "viewportWidth": lastViewport.width,
      "viewportHeight": lastViewport.height,
    ]
    // The user's first language as a BCP 47 tag, such as "fr-FR". iOS
    // restarts the app when the language changes, so there's no update to send.
    if let language = Locale.preferredLanguages.first {
      props["appLocale"] = language
    }
    // The time zone's IANA name, such as "Europe/London". The `intl` build
    // option's Intl.DateTimeFormat formats in the device's zone by default,
    // which it reads from the engine's local time, and names it with this.
    props["appTimeZone"] = TimeZone.current.identifier
    // The link that started the app, which the router starts at. In every
    // update, since each sends the whole set.
    if let url = LinkCenter.shared.initialURL {
      props["initialURL"] = url
    }
    // Without useBoolLiterals, Lynx turns a Bool into 1 or 0.
    return LynxTemplateData(dictionary: props, useBoolLiterals: true)
  }
}
