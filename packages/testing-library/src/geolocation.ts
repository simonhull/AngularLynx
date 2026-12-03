/** What `LynxGeolocation` calls and hears, named as the shells name them. */
const MODULE = 'AngularLynxGeolocation';
const EVENT = 'angularLynxGeolocation';

/**
 * Where {@link setLocation} puts the phone. Only the coordinates are needed;
 * the rest is what the platform would know, null when left out.
 */
export type FakeLocation = {
  readonly latitude: number;
  readonly longitude: number;
  /** In meters. 5 by default, a good GPS fix. */
  readonly accuracy?: number;
  readonly altitude?: number | null;
  readonly altitudeAccuracy?: number | null;
  readonly heading?: number | null;
  readonly speed?: number | null;
  /** When it was found, in milliseconds since 1970. Now, by default. */
  readonly timestamp?: number;
};

/**
 * What the app is allowed, as `LynxGeolocation.state()` reports it (with
 * `off` coming from {@link setLocationEnabled} instead).
 */
export type FakeLocationPermission =
  | 'unknown'
  | 'denied'
  | 'approximate'
  | 'precise';

type Done = (result: object) => void;

type Watch = { readonly distanceFilter: number; last?: FakeLocation };

/** An area being watched, and whether the phone was last in it. */
type Region = {
  readonly latitude: number;
  readonly longitude: number;
  readonly radius: number;
  inside?: boolean;
};

/** What the fake module remembers, in one test. */
type FakeGeolocationState = {
  permission: FakeLocationPermission;
  /** What the person answers in the prompt. */
  answer: Exclude<FakeLocationPermission, 'unknown'>;
  /** Whether the app may find the phone all the time. */
  always: boolean;
  /** Whether the person has been asked for that. */
  alwaysAsked: boolean;
  /** What the person answers when they are. */
  alwaysAnswer: boolean;
  /** Whether Location is on for the whole phone. */
  enabled: boolean;
  location: FakeLocation | null;
  /** How many times a prompt has shown. */
  prompts: number;
  readonly watches: Map<number, Watch>;
  readonly regions: Map<number, Region>;
};

type FakeGeolocationModule = {
  readonly state: FakeGeolocationState;
  getState(done: Done): void;
  requestPermission(done: Done): void;
  requestAlwaysPermission(done: Done): void;
  getCurrentPosition(options: unknown, done: Done): void;
  startWatch(
    options: { watch: number; distanceFilter: number; background?: boolean },
    done: Done,
  ): void;
  stopWatch(id: number, done: Done): void;
  startRegionWatch(
    options: {
      watch: number;
      latitude: number;
      longitude: number;
      radius: number;
    },
    done: Done,
  ): void;
  stopRegionWatch(id: number, done: Done): void;
};

type Emitter = { emit(name: string, args: unknown[]): void };

type BackgroundGlobals = {
  NativeModules?: Record<string, unknown>;
  lynx?: { getJSModule(name: string): Emitter | undefined };
};

/** The part of `@lynx-js/testing-environment`'s environment this uses. */
type TestingEnvironment = {
  readonly backgroundThread: { readonly globalThis: BackgroundGlobals };
  switchToBackgroundThread(): void;
  switchToMainThread(): void;
};

const environment = (): TestingEnvironment | undefined =>
  (globalThis as any).lynxTestingEnv;

/**
 * Sends one of the shells' global events. They arrive on the background
 * thread, whose listener calls the app's on the main thread, so the event is
 * sent from it. A fake method the runtime called is on that thread already;
 * a spec is on the main thread, which comes back afterwards.
 */
const emit = (payload: object): void => {
  const env = environment()!;
  const background = env.backgroundThread.globalThis;
  const onMainThread =
    (globalThis as BackgroundGlobals).lynx !== background.lynx;
  if (onMainThread) env.switchToBackgroundThread();
  try {
    background.lynx!.getJSModule('GlobalEventEmitter')!.emit(EVENT, [payload]);
  } finally {
    if (onMainThread) env.switchToMainThread();
  }
};

const failure = (error: string, message: string) => ({ error, message });

/**
 * The state the shells report: Location being off comes first.
 */
const stateOf = (state: FakeGeolocationState): string =>
  state.enabled ? state.permission : 'off';

/**
 * Whether the app may find the phone now: allowed, with Location on.
 */
const allowed = (state: FakeGeolocationState): boolean =>
  state.enabled &&
  (state.permission === 'precise' || state.permission === 'approximate');

/**
 * Whether the shells report the location all the time: only while the
 * location is allowed.
 */
const alwaysOf = (state: FakeGeolocationState): boolean =>
  state.always && allowed(state);

/**
 * `{ state, always }`, as the shells answer and send it.
 */
const statusOf = (state: FakeGeolocationState) => ({
  state: stateOf(state),
  always: alwaysOf(state),
});

const DENIED_MESSAGE = "The app isn't allowed to find the phone.";
const OFF_MESSAGE = 'Location is turned off for the phone.';
const REGION_DENIED_MESSAGE =
  "Watching an area needs the location all the time and the precise location, which the app isn't allowed.";

/**
 * A location as the shells send it.
 */
const positionOf = (location: FakeLocation) => ({
  latitude: location.latitude,
  longitude: location.longitude,
  accuracy: location.accuracy ?? 5,
  altitude: location.altitude ?? null,
  altitudeAccuracy: location.altitudeAccuracy ?? null,
  heading: location.heading ?? null,
  speed: location.speed ?? null,
  timestamp: location.timestamp ?? Date.now(),
});

/**
 * The distance between two locations in meters, on a spherical Earth.
 */
const metersBetween = (a: FakeLocation, b: FakeLocation): number => {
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
 * Sends `location` to a watch, unless it's nearer the last one it got than
 * its distance filter, as the shells filter.
 */
const deliver = (id: number, watch: Watch, location: FakeLocation): void => {
  if (
    watch.last &&
    metersBetween(watch.last, location) < watch.distanceFilter
  ) {
    return;
  }
  watch.last = location;
  emit({ type: 'position', watch: id, position: positionOf(location) });
};

/**
 * Sends an area's event when `location` takes the phone into it or out of
 * it, as the shells do: `enter` the first time it's found inside, and
 * `exit` once it's left.
 */
const crossRegion = (
  id: number,
  region: Region,
  location: FakeLocation,
): void => {
  const inside = metersBetween(region, location) <= region.radius;
  const wasInside = region.inside === true;
  region.inside = inside;
  if (inside && !wasInside) emit({ type: 'region', watch: id, event: 'enter' });
  if (!inside && wasInside) emit({ type: 'region', watch: id, event: 'exit' });
};

/**
 * Ends every watch and area, as the shells do when the app may no longer
 * find the phone.
 */
const endWatches = (state: FakeGeolocationState, error: object): void => {
  for (const id of [...state.watches.keys(), ...state.regions.keys()]) {
    emit({ type: 'watchStopped', watch: id, ...error });
  }
  state.watches.clear();
  state.regions.clear();
};

/**
 * Ends every area, as the shells do once the app may no longer watch them:
 * without the location all the time, or the precise location.
 */
const endRegions = (state: FakeGeolocationState): void => {
  for (const id of state.regions.keys()) {
    emit({
      type: 'watchStopped',
      watch: id,
      ...failure('denied', REGION_DENIED_MESSAGE),
    });
  }
  state.regions.clear();
};

/**
 * Gives the environment's background thread an `AngularLynxGeolocation`
 * module, as the apps `ng build --platform` makes have when angular.json's
 * `permissions` list `location`. It starts where a fresh install does: the
 * person hasn't been asked, allows precise location when the app asks, and
 * the phone has no position until {@link setLocation} gives it one.
 * `LynxGeolocation` reaches it through the background thread, as it reaches
 * the shells' module, so specs see the runtime's own behavior.
 *
 * It runs each time the environment injects the background thread's
 * globals: when it's created, and on the reset after each test, so each test
 * starts from a fresh install.
 */
export const installGeolocationModule = (threadGlobals: {
  NativeModules?: Record<string, unknown>;
}): void => {
  const state: FakeGeolocationState = {
    permission: 'unknown',
    answer: 'precise',
    always: false,
    alwaysAsked: false,
    alwaysAnswer: true,
    enabled: true,
    location: null,
    prompts: 0,
    watches: new Map(),
    regions: new Map(),
  };
  /**
   * Shows the prompt when the person hasn't been asked, as the shells do
   * before the first position, and answers what the spec said to.
   */
  const ask = () => {
    if (state.permission !== 'unknown') return;
    state.prompts++;
    state.permission = state.answer;
    emit({ type: 'state', ...statusOf(state) });
  };
  /**
   * Asks for the location all the time once the location is allowed, if
   * the person hasn't been asked for it: once, as iOS asks.
   */
  const askAlways = () => {
    ask();
    if (state.always || state.alwaysAsked || !allowed(state)) return;
    state.alwaysAsked = true;
    state.prompts++;
    state.always = state.alwaysAnswer;
    emit({ type: 'state', ...statusOf(state) });
  };
  /**
   * Why the app can't find the phone now, or undefined when it can.
   */
  const refusal = () => {
    if (!state.enabled) return failure('off', OFF_MESSAGE);
    ask();
    return state.permission === 'denied'
      ? failure('denied', DENIED_MESSAGE)
      : undefined;
  };
  const module: FakeGeolocationModule = {
    state,
    getState(done) {
      done(statusOf(state));
    },
    requestPermission(done) {
      ask();
      done(statusOf(state));
    },
    requestAlwaysPermission(done) {
      if (state.enabled) askAlways();
      done(statusOf(state));
    },
    getCurrentPosition(_options, done) {
      const refused = refusal();
      if (refused) return done(refused);
      // A phone that can't find itself answers once the time is up.
      if (!state.location) {
        return done(
          failure(
            'timeout',
            'No position came in time: setLocation() gives the fake one.',
          ),
        );
      }
      done({ position: positionOf(state.location) });
    },
    startWatch({ watch: id, distanceFilter }, done) {
      const refused = refusal();
      if (refused) return done(refused);
      // A background watch runs as any other: the fake is an app with
      // angular.json's backgroundLocation, and a spec has no background.
      const watch: Watch = { distanceFilter };
      state.watches.set(id, watch);
      done({});
      // A phone that knows where it is reports it soon after the start.
      if (state.location) deliver(id, watch, state.location);
    },
    stopWatch(id, done) {
      state.watches.delete(id);
      done({});
    },
    startRegionWatch({ watch: id, latitude, longitude, radius }, done) {
      const refused = refusal();
      if (refused) return done(refused);
      askAlways();
      if (!alwaysOf(state) || state.permission !== 'precise') {
        return done(failure('denied', REGION_DENIED_MESSAGE));
      }
      const region: Region = { latitude, longitude, radius };
      state.regions.set(id, region);
      done({});
      // A phone already in the area enters it as the watch starts.
      if (state.location) crossRegion(id, region, state.location);
    },
    stopRegionWatch(id, done) {
      state.regions.delete(id);
      done({});
    },
  };
  threadGlobals.NativeModules = {
    ...threadGlobals.NativeModules,
    [MODULE]: module,
  };
};

/**
 * The fake module's state in this test's environment. Read through the
 * environment rather than kept here: under `ng test`, the setup file and the
 * specs can load different copies of this module.
 */
const fakeState = (caller: string): FakeGeolocationState => {
  const module = environment()?.backgroundThread.globalThis.NativeModules?.[
    MODULE
  ] as FakeGeolocationModule | undefined;
  if (!module) {
    throw new Error(
      `${caller}() needs the testing library's environment, which its setup file installs.`,
    );
  }
  return module.state;
};

/**
 * Puts the phone at `location`, or nowhere it can find with `null`: what
 * `LynxGeolocation.getCurrentPosition()` resolves with, and the next
 * position each running watch gets, unless it's nearer the last one than
 * the watch's `distanceFilter`. Each area `watchRegion()` watches hears
 * `enter` as the phone comes into it, and `exit` as it leaves. Until a spec
 * sets one, the phone can't find itself, and `getCurrentPosition()`
 * rejects with `timeout`.
 *
 * @example
 * ```ts
 * setLocationPermission('precise');
 * setLocation({ latitude: 51.5007, longitude: -0.1246 });
 * await render(NearbyShops);
 * expect(await screen.findByText('2 shops near you')).toBeInTheDocument();
 * ```
 */
export const setLocation = (location: FakeLocation | null): void => {
  const state = fakeState('setLocation');
  // A copy, so a spec that moves one object and sets it again still moves
  // the phone: each watch compares the new position with the one it kept.
  const stored = location && { ...location };
  state.location = stored;
  if (!stored) return;
  for (const [id, watch] of state.watches) deliver(id, watch, stored);
  for (const [id, region] of state.regions) crossRegion(id, region, stored);
};

/**
 * Sets what the app is allowed, as if the person had answered the prompt or
 * changed it in Settings: what `LynxGeolocation.state()` reports, without a
 * prompt unless it's `unknown` (each test starts there). `denied` ends every
 * running watch, as it does on a phone, and anything but `precise` every
 * area.
 *
 * @example
 * ```ts
 * setLocationPermission('denied');
 * await render(NearbyShops);
 * expect(screen.getByText('Allow location in Settings')).toBeInTheDocument();
 * ```
 */
export const setLocationPermission = (
  permission: FakeLocationPermission,
): void => {
  const state = fakeState('setLocationPermission');
  state.permission = permission;
  emit({ type: 'state', ...statusOf(state) });
  // With Location off, every watch and area has ended already.
  if (permission === 'denied') {
    endWatches(state, failure('denied', DENIED_MESSAGE));
  } else if (permission !== 'precise') {
    endRegions(state);
  }
};

/**
 * Sets whether the app may find the phone all the time, as if the person
 * had chosen in Settings: what `LynxGeolocation.always()` reports while the
 * location is allowed, without a prompt. Each test starts without it, and
 * the person not yet asked. `false` ends every area `watchRegion()`
 * watches, as it does on a phone.
 *
 * @example
 * ```ts
 * setLocationPermission('precise');
 * setLocationAlways(true);
 * setLocation({ latitude: 51.5007, longitude: -0.1246 });
 * await render(ShopArrival);
 * expect(await screen.findByText("You're at the shop")).toBeInTheDocument();
 * ```
 */
export const setLocationAlways = (allowed: boolean): void => {
  const state = fakeState('setLocationAlways');
  state.always = allowed;
  // Chosen in Settings: the app's request shows no prompt after it.
  state.alwaysAsked = true;
  emit({ type: 'state', ...statusOf(state) });
  if (!allowed) endRegions(state);
};

/**
 * Sets what the person answers when `LynxGeolocation` asks for the location
 * all the time, with `requestPermission({ always: true })` or
 * `watchRegion()`: `true` (the default) allows it, `false` keeps it to
 * while the app is in use. It asks once, after the location prompt if
 * that shows too, as iOS does.
 */
export const setLocationAlwaysAnswer = (allowed: boolean): void => {
  fakeState('setLocationAlwaysAnswer').alwaysAnswer = allowed;
};

/**
 * Sets what the person answers when `LynxGeolocation` shows the prompt:
 * `precise` (the default), `approximate` (Android 12's and iOS's choice of
 * an approximate location), or `denied`. The prompt shows only while the
 * permission is `unknown`.
 *
 * @example
 * ```ts
 * setLocationAnswer('approximate');
 * fireEvent.tap(screen.getByText('Find shops near me'));
 * await waitForUpdate();
 * expect(locationPrompts()).toBe(1);
 * ```
 */
export const setLocationAnswer = (
  answer: Exclude<FakeLocationPermission, 'unknown'>,
): void => {
  fakeState('setLocationAnswer').answer = answer;
};

/**
 * Turns Location on or off for the whole phone. Off, the state is `off`,
 * whatever the app is allowed, every call rejects with `off`, and every
 * running watch and area ends with it.
 */
export const setLocationEnabled = (enabled: boolean): void => {
  const state = fakeState('setLocationEnabled');
  state.enabled = enabled;
  emit({ type: 'state', ...statusOf(state) });
  if (!enabled) endWatches(state, failure('off', OFF_MESSAGE));
};

/**
 * How many times a location prompt has shown in this test, the one for the
 * location all the time included, so a spec can check the app asks at the
 * right moment, and only once.
 */
export const locationPrompts = (): number =>
  fakeState('locationPrompts').prompts;
