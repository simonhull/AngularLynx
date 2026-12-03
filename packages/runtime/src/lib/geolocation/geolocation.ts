import {
  DestroyRef,
  effect,
  ErrorHandler,
  inject,
  Injectable,
  type Injector,
  type Signal,
  signal,
  untracked,
} from '@angular/core';
import { LynxAppState } from '../app-state/app-state';
import { callOnBackground } from '../background-call';
import { LynxNativeModule } from '../native-module/native-module';
import { pageWindow } from '../share/share';

/**
 * The native module of the apps `ng build --platform` makes
 * (`GeolocationModule.swift` and `GeolocationModule.kt` in
 * `packages/native/templates`), present only when angular.json's
 * `permissions` list `location`.
 */
const GEOLOCATION_MODULE = 'AngularLynxGeolocation';

/**
 * The global event those apps send for what happens on its own: the
 * permission or Location being turned on or off, a watch's positions, an
 * area's events, and a watch ending. Its one parameter is an object whose
 * `type` says which.
 */
const GEOLOCATION_EVENT = 'angularLynxGeolocation';

/**
 * How long {@link LynxGeolocation.getCurrentPosition} waits by default. A
 * phone outdoors finds itself within seconds; indoors, GPS may never answer,
 * and neither platform gives up on its own soon (Android waits 30 seconds,
 * iOS about 10, and the web forever).
 */
const DEFAULT_TIMEOUT = 10_000;

const UNAVAILABLE_MESSAGE =
  "This host has no location. Only the apps `ng build --platform` makes and the web preview have it, and the apps only when angular.json's `permissions` list `location`.";

/**
 * What asking for the location all the time and watching areas reject with
 * in an app built without `permissions.locationAlways`, whose shells leave
 * that code out.
 */
const ALWAYS_UNAVAILABLE_MESSAGE =
  "This host can't find the phone while the app isn't in use. Only the apps `ng build --platform` makes have it, and only when angular.json's `permissions` list both `location` and `locationAlways`.";

/**
 * Whether the app may find out where the phone is, and how closely:
 * - `unknown`: the person hasn't been asked yet (or the answer isn't known
 *   yet, a moment after the service is created).
 *   {@link LynxGeolocation.requestPermission} asks.
 * - `denied`: the person refused, or a policy such as parental controls
 *   forbids it. iOS doesn't ask again. Android 11 and later ask again after
 *   a first refusal and stop after a second; earlier versions stop once the
 *   person ticks "Don't ask again". The person then has to allow it in
 *   Settings.
 * - `approximate`: allowed, but only to within a few kilometers (iOS's
 *   Precise Location turned off, or Android 12's "Approximate" choice).
 * - `precise`: allowed, as closely as the phone can tell.
 * - `off`: Location is turned off for the whole phone, so nothing can find
 *   it, whatever the app was allowed.
 * - `unsupported`: this host has no location at all, such as Lynx Explorer
 *   or an app built without `permissions.location`.
 */
export type GeolocationState =
  | 'unknown'
  | 'denied'
  | 'approximate'
  | 'precise'
  | 'off'
  | 'unsupported';

const STATES: ReadonlySet<string> = new Set<GeolocationState>([
  'unknown',
  'denied',
  'approximate',
  'precise',
  'off',
  'unsupported',
]);

/**
 * Why a location call failed:
 * - `unavailable`: the host has no location module (see
 *   {@link LynxGeolocation}), or the app's angular.json doesn't turn on
 *   what the call needs: `backgroundLocation` for a background watch, and
 *   `permissions.locationAlways` for the location all the time and areas.
 * - `denied`: the app isn't allowed to find the phone.
 * - `off`: Location is turned off for the whole phone.
 * - `timeout`: no position came in time.
 * - `busy`: another permission prompt is open (Android shows one at a
 *   time).
 * - `failed`: anything else, such as no fix at all; the message has the
 *   platform's reason.
 */
export type GeolocationErrorCode =
  | 'unavailable'
  | 'denied'
  | 'off'
  | 'timeout'
  | 'busy'
  | 'failed';

/**
 * The codes the shells send. A code a newer shell sends that this runtime
 * doesn't know reads as `failed`, so an app's `switch` on the code stays
 * complete. A shell says `unavailable` for what the app's angular.json
 * didn't turn on, such as a background watch without `backgroundLocation`.
 */
const NATIVE_ERROR_CODES: ReadonlySet<string> = new Set<GeolocationErrorCode>([
  'unavailable',
  'denied',
  'off',
  'timeout',
  'busy',
  'failed',
]);

/** The error {@link LynxGeolocation} and its watches reject or end with. */
export class GeolocationError extends Error {
  constructor(
    readonly code: GeolocationErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'GeolocationError';
  }
}

/**
 * Where the phone was, as the web's `GeolocationPosition` gives it, flattened
 * into one object.
 */
export type GeolocationPosition = {
  /** Degrees north of the equator (WGS 84). */
  readonly latitude: number;
  /** Degrees east of Greenwich (WGS 84). */
  readonly longitude: number;
  /**
   * How far off `latitude` and `longitude` may be, in meters (a radius of
   * 68% confidence). An `approximate` position is off by kilometers.
   */
  readonly accuracy: number;
  /**
   * Meters above the WGS 84 ellipsoid, as the web gives it (not above sea
   * level, which can differ by tens of meters), or null when the platform
   * doesn't know it.
   */
  readonly altitude: number | null;
  /** How far off `altitude` may be, in meters, or null. */
  readonly altitudeAccuracy: number | null;
  /**
   * The direction the phone is moving in, in degrees clockwise from true
   * north, or null when it isn't moving or the platform doesn't know.
   */
  readonly heading: number | null;
  /** How fast it's moving, in meters a second, or null. */
  readonly speed: number | null;
  /** When the position was found, in milliseconds since 1970. */
  readonly timestamp: number;
};

/**
 * How closely to find the phone. `precise` (the default) uses GPS where it
 * can, which takes longer and more battery; `approximate` is enough for a
 * city or a weather forecast, and is all an app allowed only `approximate`
 * gets either way.
 */
export type GeolocationAccuracy = 'precise' | 'approximate';

/** What {@link LynxGeolocation.getCurrentPosition} takes. */
export type GeolocationOptions = {
  readonly accuracy?: GeolocationAccuracy;
  /**
   * How long to wait for a position, in milliseconds: a positive number, or
   * the call rejects with a `RangeError`. 10 seconds by default.
   */
  readonly timeout?: number;
  /**
   * How old a position the phone already has may be, in milliseconds, for
   * it to answer at once. 0 (the default) always finds the phone afresh.
   * In the iOS Simulator or an Android emulator, a location set there is
   * one fix that isn't renewed while it stays put, so give one: with 0 the
   * call waits for a newer fix and rejects with `timeout`.
   */
  readonly maximumAge?: number;
};

/** What {@link LynxGeolocation.watchPosition} takes. */
export type GeolocationWatchOptions = {
  readonly accuracy?: GeolocationAccuracy;
  /**
   * How far the phone has to move, in meters, before the next position is
   * reported. 0 (the default) reports every one the platform finds, about
   * once a second while it moves.
   */
  readonly distanceFilter?: number;
  /**
   * Whether the watch goes on with the app in the background and the phone
   * locked, as a run or a delivery is followed: `true`, or the text of the
   * notification Android shows meanwhile. False by default, which leaves the
   * watch to the platform there: iOS stops it, and Android slows it to a
   * few positions an hour.
   *
   * It needs angular.json's `backgroundLocation`, or the watch rejects with
   * `unavailable`, and only the usual "while using the app" permission, as
   * long as the watch starts while the app is on the screen (Android
   * rejects one started from the background with `failed`, and ends it with
   * `failed` should it refuse its service later). Meanwhile iOS shows its
   * location indicator in the status bar, and Android a notification, which
   * tapping brings the app back from: the newest background watch's, and
   * the newest left's once that one stops. The web preview watches as it
   * would without it.
   */
  readonly background?: boolean | GeolocationBackgroundOptions;
};

/**
 * The notification Android shows while a background watch runs (see
 * {@link GeolocationWatchOptions.background}). iOS shows none: its status
 * bar shows the location indicator instead. With several background
 * watches, the newest one's shows. Android 13 and later show it only to an
 * app allowed notifications, but the watch goes on either way.
 */
export type GeolocationBackgroundOptions = {
  /** Its title. The app's name by default. */
  readonly title?: string;
  /** Its text, under the title. None by default. */
  readonly text?: string;
};

/**
 * An area {@link LynxGeolocation.watchRegion} watches: a circle around a
 * point.
 */
export type GeolocationRegion = {
  /** Degrees north of the equator, from -90 to 90. */
  readonly latitude: number;
  /** Degrees east of Greenwich, from -180 to 180. */
  readonly longitude: number;
  /**
   * How far the area reaches from the point, in meters: a positive number.
   * The phones find their way in and out of an area from Wi-Fi and cell
   * towers to spare the battery, so one under about 150 meters across is
   * found late, or not at all. iOS caps it at Core Location's
   * `maximumRegionMonitoringDistance`, a few hundred kilometers.
   */
  readonly radius: number;
};

/**
 * What {@link LynxGeolocation.watchRegion} hears: the phone came into the
 * area (or was in it as the watch started), or left it.
 */
export type GeolocationRegionEvent = 'enter' | 'exit';

/** What {@link LynxGeolocation.requestPermission} takes. */
export type GeolocationPermissionOptions = {
  /**
   * Whether to ask for the location all the time too, which
   * {@link LynxGeolocation.always} reports. False by default.
   */
  readonly always?: boolean;
};

/** A watch {@link LynxGeolocation.watchPosition} started. */
export type GeolocationWatch = {
  /** Whether it's still running. */
  readonly watching: Signal<boolean>;
  /**
   * Why it ended on its own, such as the person turning Location off, or
   * undefined while it runs or once {@link stop} ended it.
   */
  readonly error: Signal<GeolocationError | undefined>;
  /** Ends it. Ending one that has ended does nothing. */
  stop(): Promise<void>;
};

type NativeError = { readonly error?: string; readonly message?: string };

type NativePosition = {
  readonly latitude: number;
  readonly longitude: number;
  readonly accuracy: number;
  readonly altitude?: number | null;
  readonly altitudeAccuracy?: number | null;
  readonly heading?: number | null;
  readonly speed?: number | null;
  readonly timestamp: number;
};

/**
 * The state the shells give, with whether the app may find the phone all the
 * time. A shell from before `always` leaves it out, which reads as false.
 */
type NativeStatus = { readonly state: string; readonly always?: boolean };

type NativeEvent =
  | ({ readonly type: 'state' } & NativeStatus)
  | {
      readonly type: 'position';
      readonly watch: number;
      readonly position: NativePosition;
    }
  | {
      readonly type: 'region';
      readonly watch: number;
      readonly event: string;
    }
  | ({ readonly type: 'watchStopped'; readonly watch: number } & NativeError);

type GlobalEventEmitter = {
  addListener(name: string, listener: (event: NativeEvent) => void): unknown;
  removeListener(name: string, listener: (event: NativeEvent) => void): unknown;
};

/** The part of the browser's Geolocation API the web preview uses. */
type BrowserGeolocation = {
  getCurrentPosition(
    success: (position: BrowserPosition) => void,
    failure: (error: { code: number; message: string }) => void,
    options: object,
  ): void;
  watchPosition(
    success: (position: BrowserPosition) => void,
    failure: (error: { code: number; message: string }) => void,
    options: object,
  ): number;
  clearWatch(id: number): void;
};

type BrowserPosition = {
  readonly coords: {
    readonly latitude: number;
    readonly longitude: number;
    readonly accuracy: number;
    readonly altitude: number | null;
    readonly altitudeAccuracy: number | null;
    readonly heading: number | null;
    readonly speed: number | null;
  };
  readonly timestamp: number;
};

type BrowserPermissionStatus = {
  readonly state: string;
  addEventListener?(type: 'change', listener: () => void): void;
  removeEventListener?(type: 'change', listener: () => void): void;
};

type BrowserNavigator = {
  readonly geolocation?: BrowserGeolocation;
  readonly permissions?: {
    query(descriptor: { name: string }): Promise<BrowserPermissionStatus>;
  };
};

const toError = (code: string, message: string | undefined): GeolocationError =>
  new GeolocationError(
    NATIVE_ERROR_CODES.has(code) ? (code as GeolocationErrorCode) : 'failed',
    message ?? 'Finding the location failed.',
  );

const toState = (state: string): GeolocationState =>
  STATES.has(state) ? (state as GeolocationState) : 'unknown';

/**
 * A number the platform may leave out or give as NaN, as null.
 */
const orNull = (value: number | null | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const toPosition = (native: NativePosition): GeolocationPosition => ({
  latitude: native.latitude,
  longitude: native.longitude,
  accuracy: native.accuracy,
  altitude: orNull(native.altitude),
  altitudeAccuracy: orNull(native.altitudeAccuracy),
  // iOS and Android say a heading they don't know is negative, and Android
  // that of a phone standing still is 0 with no bearing.
  heading:
    orNull(native.heading) !== null && native.heading! >= 0
      ? native.heading!
      : null,
  speed:
    orNull(native.speed) !== null && native.speed! >= 0 ? native.speed! : null,
  timestamp: native.timestamp,
});

/**
 * The browser's position, in the shells' shape.
 */
const fromBrowser = ({
  coords,
  timestamp,
}: BrowserPosition): NativePosition => ({
  latitude: coords.latitude,
  longitude: coords.longitude,
  accuracy: coords.accuracy,
  altitude: coords.altitude,
  altitudeAccuracy: coords.altitudeAccuracy,
  heading: coords.heading,
  speed: coords.speed,
  timestamp,
});

/**
 * The browser's `GeolocationPositionError`, as this runtime's error.
 */
const browserError = (error: { code: number; message: string }) =>
  // 1 PERMISSION_DENIED, 2 POSITION_UNAVAILABLE, 3 TIMEOUT.
  new GeolocationError(
    error.code === 1 ? 'denied' : error.code === 3 ? 'timeout' : 'failed',
    error.message || 'The browser found no location.',
  );

/**
 * The distance between two positions in meters, on a spherical Earth.
 */
const metersBetween = (
  a: { readonly latitude: number; readonly longitude: number },
  b: { readonly latitude: number; readonly longitude: number },
): number => {
  const radians = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * radians;
  const dLon = (b.longitude - a.longitude) * radians;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.latitude * radians) *
      Math.cos(b.latitude * radians) *
      Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
};

/**
 * The page's geolocation in the web preview, or undefined elsewhere. It's
 * the page's rather than the iframe web-core runs the main thread in, since
 * a browser only lets a frame its permissions policy allows find the
 * location (see pageWindow).
 */
const browserNavigator = (): BrowserNavigator | undefined =>
  (pageWindow() as { navigator?: BrowserNavigator } | undefined)?.navigator;

/**
 * Calls the shells' geolocation module, which answers through a callback on
 * the background thread, where `NativeModules` lives (see
 * callNativeModuleAsync in background-call.ts).
 *
 * @param unavailable - What to say when the host has no such method: no
 *   module at all, or a shell built without the part of it that has the
 *   method.
 */
const callModule = async <T extends object>(
  method: string,
  args: readonly unknown[],
  unavailable = UNAVAILABLE_MESSAGE,
): Promise<T> => {
  let result: (T & NativeError) | undefined;
  try {
    result = (await callOnBackground(
      'callNativeModuleAsync',
      GEOLOCATION_MODULE,
      method,
      [...args],
    )) as (T & NativeError) | undefined;
  } catch {
    throw new GeolocationError('unavailable', unavailable);
  }
  if (result?.error !== undefined) throw toError(result.error, result.message);
  return result as T;
};

/**
 * The DestroyRef of whatever is being constructed, or null outside an
 * injection context. Angular has no public check for one, and `inject()`
 * throws outside it.
 */
const currentDestroyRef = (): DestroyRef | null => {
  try {
    return inject(DestroyRef);
  } catch {
    return null;
  }
};

/**
 * Checks a number of milliseconds or meters an option gives, since each
 * shell would read a negative or NaN one differently.
 */
const checkOption = (
  name: string,
  value: number,
  { positive }: { positive: boolean },
): void => {
  if (Number.isFinite(value) && (positive ? value > 0 : value >= 0)) return;
  throw new RangeError(
    `The ${name} is ${value}: give a ${positive ? 'positive' : 'non-negative'} number.`,
  );
};

/**
 * Checks a latitude, a longitude or a radius an area gives, since a shell
 * would read one out of range differently (Core Location as an invalid
 * area, Android as an error).
 */
const checkRange = (
  name: string,
  value: number,
  min: number,
  max: number,
): void => {
  if (Number.isFinite(value) && value >= min && value <= max) return;
  throw new RangeError(
    `The ${name} is ${value}: give a number from ${min} to ${max}.`,
  );
};

/**
 * Who hears a watch: a position watch's listener, with its distance filter,
 * or an area's.
 */
type WatchListener =
  | {
      readonly kind: 'position';
      readonly distanceFilter: number;
      readonly onPosition: (position: GeolocationPosition) => void;
    }
  | {
      readonly kind: 'region';
      readonly region: GeolocationRegion;
      readonly onChange: (event: GeolocationRegionEvent) => void;
    };

class Watch implements GeolocationWatch {
  readonly #watching = signal(true);
  readonly watching = this.#watching.asReadonly();
  readonly #error = signal<GeolocationError | undefined>(undefined);
  readonly error = this.#error.asReadonly();
  readonly #stopNative: () => Promise<void>;
  readonly #ended: () => void;
  #unregister?: () => void;
  /** The last position reported, which the web preview filters by distance. */
  last?: NativePosition;
  /**
   * Whether the phone was last in the area, which the web preview tells
   * from its positions: undefined until the first.
   */
  inside?: boolean;

  /**
   * @param id - What the shell tags the watch's positions or events and its
   *   end with.
   */
  constructor(
    readonly id: number,
    readonly listener: WatchListener,
    stopNative: () => Promise<void>,
    ended: () => void,
  ) {
    this.#stopNative = stopNative;
    this.#ended = ended;
  }

  /**
   * Ties it to a DestroyRef, which stops it.
   */
  stopOnDestroy(destroyRef: DestroyRef | null): void {
    this.#unregister = destroyRef?.onDestroy(() => void this.stop());
  }

  async stop(): Promise<void> {
    if (!this.end()) return;
    await this.#stopNative();
  }

  /**
   * Marks it ended, with the reason when it ended on its own.
   *
   * @returns Whether it was running.
   */
  end(error?: GeolocationError): boolean {
    if (!this.watching()) return false;
    this.#watching.set(false);
    this.#error.set(error);
    // Stopped by hand, the watch also leaves the DestroyRef, which would
    // otherwise keep it, and what its listener holds, until a long-lived
    // injector goes.
    this.#unregister?.();
    this.#ended();
    return true;
  }
}

/**
 * Finds where the phone is: once, or as it moves. Lynx has no
 * `navigator.geolocation`, so this is its stand-in, shaped like it.
 *
 * - **iOS:** Core Location. iOS asks the person the first time, with
 *   angular.json's `permissions.location` reason, and lets them turn off
 *   Precise Location, which {@link state} reports as `approximate`.
 * - **Android:** `LocationManager`, without Google Play services. Android
 *   12 and later let the person choose approximate or precise in the
 *   prompt.
 * - **Web preview:** the browser's `navigator.geolocation`, which asks with
 *   the browser's own prompt. A browser doesn't say how precise it's
 *   allowed to be, so an allowed location reads as `precise`.
 * - **Testing library:** the location and permission a spec sets with
 *   `setLocation()` and `setLocationPermission()`.
 *
 * Only the apps `ng build --platform` makes have it, and only when
 * angular.json's `permissions` list `location`:
 *
 * ```jsonc
 * "permissions": { "location": "Shows the shops near you" }
 * ```
 *
 * Without it the app ships no location code, since App Store Connect flags
 * an app whose code uses Core Location without saying why. Elsewhere, such
 * as Lynx Explorer, the {@link state} is `unsupported` and every call
 * rejects with a {@link GeolocationError} whose code is `unavailable`.
 *
 * A watch finds the phone only while the app is in use, unless it's started
 * with `background`, which angular.json's `backgroundLocation` allows:
 * otherwise iOS stops it while the app is in the background, and Android
 * slows it to a few positions an hour. Stop a watch the app doesn't need
 * there (`LynxAppState` says when). Areas ({@link watchRegion}) and asking
 * for the location all the time need `permissions.locationAlways`:
 *
 * ```jsonc
 * "backgroundLocation": true,
 * "permissions": {
 *   "location": "Follows your run on the map",
 *   "locationAlways": "Tells you when you reach the shop"
 * }
 * ```
 *
 * @usageNotes
 * ```typescript
 * readonly #geolocation = inject(LynxGeolocation);
 *
 * async findShops() {
 *   // Asks the person first, if they haven't been asked.
 *   const here = await this.#geolocation.getCurrentPosition({
 *     accuracy: 'approximate',
 *   });
 *   this.shops.set(await this.#api.shopsNear(here.latitude, here.longitude));
 * }
 *
 * // In a constructor: the watch stops when the component is destroyed.
 * constructor() {
 *   this.#geolocation
 *     .watchPosition({ distanceFilter: 20 }, (position) =>
 *       this.route.update((route) => [...route, position]),
 *     )
 *     .catch((error: GeolocationError) => this.problem.set(error.code));
 * }
 * ```
 */
@Injectable({ providedIn: 'root' })
export class LynxGeolocation {
  readonly #errorHandler = inject(ErrorHandler);
  readonly #state = signal<GeolocationState>('unknown');
  /**
   * Whether the app may find the phone, and how closely, kept up to date as
   * the person answers the prompt or changes it in Settings. Reading it
   * never asks for permission.
   */
  readonly state: Signal<GeolocationState> = this.#state.asReadonly();
  readonly #always = signal(false);
  /**
   * Whether the app may find the phone while it isn't in use too, which
   * {@link watchRegion} needs: iOS's Always, and Android's "Allow all the
   * time" (any location permission before Android 10). False while
   * {@link state} doesn't allow the location, and always in the web
   * preview, where a page finds the phone only while it's open.
   * `requestPermission({ always: true })` asks.
   *
   * iOS reports Always as soon as the person allows the location in a
   * prompt the app asked for Always with, for now: it asks them whether to
   * keep it the first time it would tell the app about an area in the
   * background, and an answer of no turns this false.
   */
  readonly always: Signal<boolean> = this.#always.asReadonly();
  readonly #watches = new Map<number, Watch>();
  #watchIds = 0;

  /**
   * Settles once the shells' events are being heard. A watch starts after
   * it: a shell that knows where the phone is can send the first position
   * as soon as the start answers, before a listener added at the same time
   * would hear it.
   */
  #listening: Promise<void> = Promise.resolve();

  /** Counts the state reads, so only the newest one is kept. */
  #reads = 0;

  readonly #destroyRef = inject(DestroyRef);

  /**
   * Set once the injector that made the service is destroyed, such as when
   * the testing library renders another app, or a host starts the app again
   * in the same LynxView. An event after that is the next app's: this
   * service's state and watches are gone with the app.
   */
  #destroyed = false;

  /**
   * What the browser last answered the page's reading of the location, for
   * a browser whose Permissions API can't say: a position (`precise`), a
   * refusal (`denied`), or nothing yet (`unknown`). A missing fix says
   * nothing about the permission, and leaves it as it was.
   */
  #browserAnswer: GeolocationState = 'unknown';

  /** The browser's permission status the service listens to for changes. */
  #permissionStatus?: BrowserPermissionStatus;

  constructor() {
    const browser = browserNavigator();
    if (browser) {
      void this.#readBrowserState(browser);
    } else {
      // On the main thread, where Angular runs, the emitter is a proxy whose
      // calls go through the background thread and return promises.
      // Listening first means a change between the two calls isn't missed.
      const emitter =
        inject(LynxNativeModule).getJSModule<GlobalEventEmitter>(
          'GlobalEventEmitter',
        );
      const listener = (event: NativeEvent) => this.#receive(event);
      const added = Promise.resolve().then(() =>
        emitter?.addListener(GEOLOCATION_EVENT, listener),
      );
      this.#listening = added.then(
        () => undefined,
        () => {
          // Without a background thread there are no global events to
          // hear.
        },
      );
      void this.#listening.then(() => this.#read());
      this.#destroyRef.onDestroy(() => {
        this.#destroyed = true;
        /**
         * Takes the listener off, after an addition that failed too: the main
         * thread's relay counts the listener before it sends the addition, and
         * keeps it until it's taken off.
         */
        const remove = () =>
          emitter?.removeListener(GEOLOCATION_EVENT, listener);
        // Taken off too, so the emitter, and the relay that keeps the
        // listener for it, let go of this service. The same function reaches
        // the one that was added. An event sent before it's gone finds the
        // service destroyed, and does nothing.
        void added.then(remove, remove).catch(() => {
          // Without a background thread nothing was added.
        });
      });
    }
    // The person can change the permission in Settings while the app is
    // away, and Android doesn't say so, so it's read again when the app comes
    // back.
    const appState = inject(LynxAppState);
    let wasActive = untracked(appState.active);
    effect(() => {
      const active = appState.active();
      if (active && !wasActive) {
        untracked(() =>
          browser ? void this.#readBrowserState(browser) : void this.#read(),
        );
      }
      wasActive = active;
    });
  }

  /**
   * Asks the person whether the app may find the phone, if they haven't been
   * asked, and resolves with the {@link state} after they answer. iOS asks
   * once. Android 11 and later ask again after a first refusal and stop
   * after a second; earlier versions stop once the person ticks "Don't ask
   * again". It then stays `denied` until the person allows it in Settings.
   * In the web preview it reads the location, since a browser asks only
   * then: it can take up to 10 seconds even once the browser has its
   * answer, so show the app as busy meanwhile.
   *
   * With `always`, it then asks for the location all the time, which
   * {@link always} reports once the person has answered. iOS asks for it
   * once: in the first prompt, if that's this one, or in a second prompt
   * after "while using the app". Android 10 asks in a prompt, and Android
   * 11 and later open the app's location settings, where the person picks
   * "Allow all the time", and resolve as they come back. iOS doesn't say
   * when the person keeps "While Using" in its second prompt, nor that it
   * showed none (it shows none after "Allow Once"): it resolves as the
   * prompt closes, or after 20 seconds without a sign of one, and
   * {@link always} follows a later answer. It rejects with `unavailable` in
   * an app built without angular.json's `permissions.locationAlways`. The
   * web preview asks only for the location.
   *
   * {@link getCurrentPosition}, {@link watchPosition} and
   * {@link watchRegion} ask by themselves. Call this first to ask at a
   * moment of the app's choosing, such as after a screen that says what
   * the location is for, which Google Play requires before an app asks for
   * the location all the time.
   */
  async requestPermission(
    options?: GeolocationPermissionOptions,
  ): Promise<GeolocationState> {
    const browser = browserNavigator();
    if (browser) {
      // A browser asks only as the page reads the location. A refusal or a
      // missing fix is an answer the state then holds; a browser without
      // geolocation can't ask at all.
      await this.#browserPosition(browser, {}).catch(
        (error: GeolocationError) => {
          if (error.code === 'unavailable') throw error;
        },
      );
      return this.#readBrowserState(browser);
    }
    const status = await (options?.always
      ? callModule<NativeStatus>(
          'requestAlwaysPermission',
          [],
          ALWAYS_UNAVAILABLE_MESSAGE,
        )
      : callModule<NativeStatus>('requestPermission', []));
    this.#reads++;
    this.#setStatus(status);
    return this.state();
  }

  /**
   * Finds where the phone is now, asking the person first if they haven't
   * been asked.
   *
   * @throws GeolocationError - When the app isn't allowed (`denied`),
   *   Location is off (`off`), or no position came in time (`timeout`).
   * @throws RangeError - When `timeout` isn't a positive number or
   *   `maximumAge` is negative.
   */
  async getCurrentPosition(
    options?: GeolocationOptions,
  ): Promise<GeolocationPosition> {
    const request = {
      accuracy: options?.accuracy ?? 'precise',
      timeout: options?.timeout ?? DEFAULT_TIMEOUT,
      maximumAge: options?.maximumAge ?? 0,
    };
    checkOption('timeout', request.timeout, { positive: true });
    checkOption('maximumAge', request.maximumAge, { positive: false });
    const browser = browserNavigator();
    if (browser) {
      try {
        return toPosition(await this.#browserPosition(browser, request));
      } finally {
        void this.#readBrowserState(browser);
      }
    }
    try {
      const { position } = await callModule<{ position: NativePosition }>(
        'getCurrentPosition',
        [request],
      );
      return toPosition(position);
    } finally {
      // It may have asked for permission, or found Location off.
      void this.#read();
    }
  }

  /**
   * Calls `onPosition` with where the phone is, and again each time it
   * moves. Resolves once the watch has started, after asking the person
   * for permission if they haven't been asked.
   *
   * Called from an injection context, such as a constructor, the watch
   * stops when the component or service is destroyed; pass an `injector` to
   * tie it to another one. Several watches can run at once.
   *
   * Watching drains the battery, `precise` most: stop the watch once the
   * app has what it needs. With `background`, it goes on with the app in the
   * background and the phone locked (see
   * {@link GeolocationWatchOptions.background}).
   *
   * @throws GeolocationError - When the app isn't allowed (`denied`),
   *   Location is off (`off`), or `background` asks for what the app's
   *   angular.json doesn't turn on (`unavailable`).
   * @throws RangeError - When `distanceFilter` is negative.
   */
  async watchPosition(
    options: GeolocationWatchOptions,
    onPosition: (position: GeolocationPosition) => void,
    config?: { readonly injector?: Injector },
  ): Promise<GeolocationWatch> {
    const distanceFilter = options.distanceFilter ?? 0;
    checkOption('distanceFilter', distanceFilter, { positive: false });
    const accuracy = options.accuracy ?? 'precise';
    const background = options.background ?? false;
    const notification = typeof background === 'object' ? background : {};
    return this.#startWatch(
      { kind: 'position', distanceFilter, onPosition },
      // Read before anything waits: the injection context ends at the first
      // await.
      config?.injector?.get(DestroyRef) ?? currentDestroyRef(),
      accuracy,
      {
        start: (id) =>
          callModule('startWatch', [
            {
              watch: id,
              accuracy,
              distanceFilter,
              background: background !== false,
              // Only what's given: a missing title is the app's name.
              ...(notification.title === undefined
                ? {}
                : { title: notification.title }),
              ...(notification.text === undefined
                ? {}
                : { text: notification.text }),
            },
          ]),
        stop: (id) => callModule('stopWatch', [id]),
      },
    );
  }

  /**
   * Calls `onChange` with `enter` when the phone comes into `region`, and
   * with `exit` when it leaves, including while the app is in the
   * background: `enter` straight away when the phone is in it as the watch
   * starts, and nothing then for a phone outside it. Resolves once the
   * watch has started, after asking the person for the location all the
   * time if they haven't been asked (see `requestPermission({ always: true
   * })`).
   *
   * It needs angular.json's `permissions.locationAlways`, or rejects with
   * `unavailable`, and the precise location all the time: it rejects with
   * `denied` without either. The phones watch areas themselves, sparing the
   * battery (Core Location's region monitoring, Android's proximity
   * alerts), so the app hears about one a little after the phone crosses
   * it, and areas smaller than about 150 meters across late or not at all.
   * iOS watches up to 20 areas for an app at once and ends the watches past
   * that with `failed`. The iOS Simulator can't watch areas at all, and
   * rejects with `failed`: try them on a phone, or on an Android emulator.
   *
   * The app hears about the areas while it runs, in the foreground or the
   * background. An app the person or the phone has closed isn't started
   * again for one, and its areas stop with it. The web preview watches the
   * page's location instead, which needs only the browser's permission.
   *
   * Called from an injection context, such as a constructor, the watch
   * stops when the component or service is destroyed (so an app-wide one
   * belongs in a root service); pass an `injector` to tie it to another.
   *
   * @throws GeolocationError - When the app isn't allowed the precise
   *   location all the time (`denied`), Location is off (`off`), or the app
   *   is built without `permissions.locationAlways` (`unavailable`).
   * @throws RangeError - When the latitude, the longitude or the radius is
   *   out of range.
   *
   * @usageNotes
   * ```typescript
   * // In a root service's constructor: watched as long as the app runs.
   * this.#geolocation
   *   .watchRegion(
   *     { latitude: 51.5007, longitude: -0.1246, radius: 200 },
   *     (event) => this.atShop.set(event === 'enter'),
   *   )
   *   .catch((error: GeolocationError) => this.problem.set(error.code));
   * ```
   */
  async watchRegion(
    region: GeolocationRegion,
    onChange: (event: GeolocationRegionEvent) => void,
    config?: { readonly injector?: Injector },
  ): Promise<GeolocationWatch> {
    checkRange('latitude', region.latitude, -90, 90);
    checkRange('longitude', region.longitude, -180, 180);
    checkOption('radius', region.radius, { positive: true });
    // A copy, so an app changing its object later doesn't move the area the
    // web preview measures from.
    const area: GeolocationRegion = {
      latitude: region.latitude,
      longitude: region.longitude,
      radius: region.radius,
    };
    return this.#startWatch(
      { kind: 'region', region: area, onChange },
      config?.injector?.get(DestroyRef) ?? currentDestroyRef(),
      'precise',
      {
        start: (id) =>
          callModule(
            'startRegionWatch',
            [{ watch: id, ...area }],
            ALWAYS_UNAVAILABLE_MESSAGE,
          ),
        stop: (id) => callModule('stopRegionWatch', [id]),
      },
    );
  }

  /**
   * Starts a watch of either kind: the shell's with `native`, or the
   * browser's, which reports to `listener` as the shells' events do.
   */
  async #startWatch(
    listener: WatchListener,
    destroyRef: DestroyRef | null,
    accuracy: GeolocationAccuracy,
    native: {
      readonly start: (id: number) => Promise<unknown>;
      readonly stop: (id: number) => Promise<unknown>;
    },
  ): Promise<GeolocationWatch> {
    const id = ++this.#watchIds;
    const browser = browserNavigator();
    // The browser's watch, which has its id as soon as it's asked for, and
    // settles the start early when the owner goes.
    let browserWatch: { readonly id: number; abort(): void } | undefined;
    const watch = new Watch(
      id,
      listener,
      async () => {
        // Only a watch that started is stopped (one that failed to start
        // just ends), so a browser watch has its id and its geolocation.
        if (browser) {
          browser.geolocation!.clearWatch(browserWatch!.id);
        } else {
          await native.stop(id);
        }
      },
      () => this.#watches.delete(id),
    );
    // The owner can go while the watch starts, such as while the permission
    // prompt is open. Angular then refuses a destroy hook, so the watch ends
    // at once instead: nothing reaches an owner that's gone. The browser's
    // watch is cleared at once too, since its start may never answer; a
    // shell's is stopped once its start answers, so the stop can't overtake
    // the start it undoes.
    let ownerGone = false;
    const leave = destroyRef?.onDestroy(() => {
      ownerGone = true;
      watch.end();
      if (browserWatch) {
        browser!.geolocation!.clearWatch(browserWatch.id);
        browserWatch.abort();
      }
    });
    // Before the call, so what arrives before it answers is kept.
    this.#watches.set(id, watch);
    try {
      if (browser) {
        await this.#browserWatch(
          browser,
          watch,
          accuracy,
          (started) => (browserWatch = started),
        );
      } else {
        await this.#listening;
        // An owner that went meanwhile has had its watch ended, so the shell
        // isn't asked to start one, which could show the permission prompt
        // for a screen the person has left.
        if (ownerGone) return watch;
        await native.start(id);
      }
    } catch (error) {
      watch.end();
      throw error;
    } finally {
      leave?.();
      if (browser) void this.#readBrowserState(browser);
      else void this.#read();
    }
    if (!ownerGone) watch.stopOnDestroy(destroyRef);
    else if (!browser) await native.stop(id);
    return watch;
  }

  /**
   * Reads the state from the shell, without asking for anything.
   */
  async #read(): Promise<void> {
    const read = ++this.#reads;
    let status: NativeStatus;
    try {
      status = await callModule<NativeStatus>('getState', []);
    } catch {
      status = { state: 'unsupported' };
    }
    // A read that started before a newer one, or before the person answered
    // the prompt, says what was true then.
    if (read === this.#reads) this.#setStatus(status);
  }

  /**
   * Takes in what a shell says the app may do.
   */
  #setStatus(status: NativeStatus): void {
    this.#state.set(toState(status.state));
    this.#always.set(status.always === true);
  }

  /**
   * Reads the browser's permission, which says only granted, denied or
   * prompt.
   */
  async #readBrowserState(
    browser: BrowserNavigator,
  ): Promise<GeolocationState> {
    const read = ++this.#reads;
    let state: GeolocationState = 'unknown';
    if (!browser.geolocation) {
      state = 'unsupported';
    } else {
      // A browser without the Permissions API's geolocation says nothing,
      // so what the page last heard reading the location stands in.
      state = this.#browserAnswer;
      try {
        const answer = await browser.permissions?.query({
          name: 'geolocation',
        });
        this.#followBrowserPermission(browser, answer);
        if (answer?.state === 'granted') state = 'precise';
        else if (answer?.state === 'denied') state = 'denied';
        else if (answer) state = 'unknown';
      } catch {
        // As without the API.
      }
    }
    if (read === this.#reads) this.#state.set(state);
    return this.state();
  }

  /**
   * Reads the state again each time the browser's permission changes, such
   * as the person revoking it in the site's settings while a watch runs,
   * which the app would otherwise only see on its next return to the
   * foreground. Once: each query hands back a status of its own.
   */
  #followBrowserPermission(
    browser: BrowserNavigator,
    status: BrowserPermissionStatus | undefined,
  ): void {
    if (this.#permissionStatus || !status?.addEventListener) return;
    const changed = () => void this.#readBrowserState(browser);
    // The cleanup first: a query that answers after the service is destroyed
    // throws here, before a listener that would keep the service alive.
    this.#destroyRef.onDestroy(() =>
      status.removeEventListener?.('change', changed),
    );
    this.#permissionStatus = status;
    status.addEventListener('change', changed);
  }

  #browserPosition(
    browser: BrowserNavigator,
    request: Partial<GeolocationOptions>,
  ): Promise<NativePosition> {
    const geolocation = browser.geolocation;
    if (!geolocation) {
      return Promise.reject(
        new GeolocationError('unavailable', UNAVAILABLE_MESSAGE),
      );
    }
    return new Promise((resolve, reject) =>
      geolocation.getCurrentPosition(
        (position) => {
          this.#browserAnswer = 'precise';
          resolve(fromBrowser(position));
        },
        (error) => {
          if (error.code === 1) this.#browserAnswer = 'denied';
          reject(browserError(error));
        },
        {
          enableHighAccuracy: request.accuracy !== 'approximate',
          timeout: request.timeout ?? DEFAULT_TIMEOUT,
          maximumAge: request.maximumAge ?? 0,
        },
      ),
    );
  }

  /**
   * Starts a browser watch, hands its id to `started` at once, and resolves
   * once its first position says it runs, as the shells' start does. An
   * error before then rejects and clears it, since the caller would
   * otherwise have no watch to stop; after it, only a refusal ends the
   * watch, and a missing fix is for now.
   */
  #browserWatch(
    browser: BrowserNavigator,
    watch: Watch,
    accuracy: GeolocationAccuracy,
    started: (browserWatch: { readonly id: number; abort(): void }) => void,
  ): Promise<void> {
    const geolocation = browser.geolocation;
    if (!geolocation) {
      return Promise.reject(
        new GeolocationError('unavailable', UNAVAILABLE_MESSAGE),
      );
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      const id = geolocation.watchPosition(
        (position) => {
          this.#browserAnswer = 'precise';
          settled = true;
          resolve();
          const { listener } = watch;
          if (listener.kind === 'region') {
            this.#browserRegion(watch, listener.region, fromBrowser(position));
          } else {
            this.#delivered(watch, fromBrowser(position), { filter: true });
          }
        },
        (error) => {
          if (settled && error.code !== 1) return;
          if (error.code === 1) this.#browserAnswer = 'denied';
          geolocation.clearWatch(id);
          if (settled) {
            watch.end(browserError(error));
            // The state too: nothing else reads it until the app's next
            // call or return to the foreground.
            void this.#readBrowserState(browser);
            return;
          }
          settled = true;
          reject(browserError(error));
        },
        { enableHighAccuracy: accuracy === 'precise', maximumAge: 0 },
      );
      started({
        id,
        abort: () => {
          settled = true;
          resolve();
        },
      });
    });
  }

  #receive(event: NativeEvent): void {
    if (this.#destroyed) return;
    switch (event.type) {
      case 'state':
        this.#reads++;
        this.#setStatus(event);
        break;
      case 'position': {
        const watch = this.#watches.get(event.watch);
        if (watch) this.#delivered(watch, event.position, { filter: false });
        break;
      }
      case 'region': {
        const watch = this.#watches.get(event.watch);
        if (watch && (event.event === 'enter' || event.event === 'exit')) {
          this.#crossed(watch, event.event);
        }
        break;
      }
      case 'watchStopped':
        this.#watches
          .get(event.watch)
          ?.end(
            event.error === undefined
              ? undefined
              : toError(event.error, event.message),
          );
        break;
    }
  }

  /**
   * Hands a position to a watch's listener.
   *
   * @param filter - Whether to drop a position nearer the last than the
   *   watch's distance filter. The shells filter by distance themselves;
   *   the browser has no such option, so the web preview's are filtered
   *   here.
   */
  #delivered(
    watch: Watch,
    position: NativePosition,
    { filter }: { readonly filter: boolean },
  ): void {
    // An ended watch hears nothing more. The shells' events find no watch by
    // its id; a browser can still call a watch cleared from another
    // watch's callback, from the batch it's calling.
    const { listener } = watch;
    if (!watch.watching() || listener.kind !== 'position') return;
    if (
      filter &&
      watch.last &&
      listener.distanceFilter > 0 &&
      metersBetween(watch.last, position) < listener.distanceFilter
    ) {
      return;
    }
    watch.last = position;
    try {
      listener.onPosition(toPosition(position));
    } catch (error) {
      this.#errorHandler.handleError(error);
    }
  }

  /**
   * Tells from a position of the web preview's whether the phone has gone
   * into an area or out of it, as the shells' events say: `enter` the first
   * time it's found inside, and `exit` once it's left.
   */
  #browserRegion(
    watch: Watch,
    region: GeolocationRegion,
    position: NativePosition,
  ): void {
    const inside = metersBetween(region, position) <= region.radius;
    const wasInside = watch.inside === true;
    watch.inside = inside;
    if (inside && !wasInside) this.#crossed(watch, 'enter');
    else if (!inside && wasInside) this.#crossed(watch, 'exit');
  }

  /**
   * Hands an area's event to its listener.
   */
  #crossed(watch: Watch, event: GeolocationRegionEvent): void {
    if (!watch.watching() || watch.listener.kind !== 'region') return;
    try {
      watch.listener.onChange(event);
    } catch (error) {
      this.#errorHandler.handleError(error);
    }
  }
}
