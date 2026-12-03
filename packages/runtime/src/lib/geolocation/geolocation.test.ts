// @vitest-environment jsdom
import '@angular/compiler';
import {
  createEnvironmentInjector,
  DestroyRef,
  EnvironmentInjector,
  ErrorHandler,
  provideZonelessChangeDetection,
  runInInjectionContext,
  signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  BrowserTestingModule,
  platformBrowserTesting,
} from '@angular/platform-browser/testing';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { LynxAppState } from '../app-state/app-state';
import { GeolocationError, LynxGeolocation } from './geolocation';

type Done = (result?: object) => void;
type Listener = (event: object) => void;

const NATIVE_POSITION = {
  latitude: 51.5,
  longitude: -0.12,
  accuracy: 8,
  altitude: 20,
  altitudeAccuracy: 3,
  heading: 90,
  speed: 1.5,
  timestamp: 1_700_000_000_000,
};

let listener: Listener | undefined;
let errors: unknown[];

/**
 * Stands in for the shells' AngularLynxGeolocation module, as the background
 * thread sees it: each method calls back with what `answers` holds for it,
 * or a default. Unit tests run as the background thread, so the service
 * calls it directly. A method whose answer is `'hold'` keeps its callback,
 * for `release` to answer.
 */
const stubModule = (
  answers: Record<string, object | 'hold'> = {},
  { always = true }: { readonly always?: boolean } = {},
) => {
  const held: Record<string, Done[]> = {};
  const defaults: Record<string, object> = {
    getState: { state: 'precise' },
    requestPermission: { state: 'precise' },
    getCurrentPosition: { position: NATIVE_POSITION },
    startWatch: {},
    stopWatch: {},
    // The methods only a shell built with `permissions.locationAlways` has.
    ...(always
      ? {
          requestAlwaysPermission: { state: 'precise', always: true },
          startRegionWatch: {},
          stopRegionWatch: {},
        }
      : {}),
  };
  const answer =
    (method: string) =>
    (...args: unknown[]) => {
      const done = args.at(-1) as Done;
      const result = answers[method] ?? defaults[method];
      if (result === 'hold') (held[method] ??= []).push(done);
      else done(result);
    };
  const module = Object.fromEntries(
    Object.keys(defaults).map((method) => [method, vi.fn(answer(method))]),
  );
  vi.stubGlobal('NativeModules', { AngularLynxGeolocation: module });
  return {
    module,
    release: (method: string, result: object) =>
      held[method]?.shift()?.(result),
  };
};

const stubEmitter = (emitter?: object) =>
  vi.stubGlobal('lynx', {
    getJSModule: (name: string) =>
      name === 'GlobalEventEmitter'
        ? (emitter ?? {
            addListener: (event: string, fn: Listener) => {
              if (event === 'angularLynxGeolocation') listener = fn;
            },
            removeListener: (event: string, fn: Listener) => {
              if (event === 'angularLynxGeolocation' && listener === fn) {
                listener = undefined;
              }
            },
          })
        : undefined,
  });

const send = (event: object) => listener?.(event);

/**
 * Lets the module's answers reach the service through its promises.
 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const create = async () => {
  const active = signal(true);
  TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      { provide: LynxAppState, useValue: { active } },
      {
        provide: ErrorHandler,
        useValue: { handleError: (error: unknown) => errors.push(error) },
      },
    ],
  });
  const geolocation = TestBed.inject(LynxGeolocation);
  await settle();
  return { geolocation, active };
};

/**
 * The latest watch id the runtime gave the shell.
 */
const lastWatchId = (
  module: Record<string, ReturnType<typeof vi.fn>>,
  method = 'startWatch',
) => (module[method]!.mock.lastCall![0] as { watch: number }).watch;

/** An area around Westminster, 200 meters across. */
const AREA = { latitude: 51.5007, longitude: -0.1246, radius: 200 };

describe('LynxGeolocation', () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
    listener = undefined;
    errors = [];
  });

  errors = [];

  describe('state', () => {
    it('reads the state when it is created, without asking', async () => {
      const { module } = stubModule({ getState: { state: 'approximate' } });
      stubEmitter();
      const { geolocation } = await create();
      expect(geolocation.state()).toBe('approximate');
      expect(module['requestPermission']).not.toHaveBeenCalled();
    });

    it('is unknown until the shell answers', async () => {
      const { release } = stubModule({ getState: 'hold' });
      stubEmitter();
      const { geolocation } = await create();
      expect(geolocation.state()).toBe('unknown');
      release('getState', { state: 'denied' });
      await settle();
      expect(geolocation.state()).toBe('denied');
    });

    it('reads a state it does not know as unknown', async () => {
      stubModule({ getState: { state: 'somethingNew' } });
      stubEmitter();
      const { geolocation } = await create();
      expect(geolocation.state()).toBe('unknown');
    });

    it('is unsupported without the module', async () => {
      stubEmitter();
      const { geolocation } = await create();
      expect(geolocation.state()).toBe('unsupported');
    });

    it('still reads the state without a background thread to hear events from', async () => {
      stubModule({ getState: { state: 'off' } });
      vi.stubGlobal('lynx', {
        getJSModule: () => ({
          addListener: () => {
            throw new Error('no background thread');
          },
        }),
      });
      const { geolocation } = await create();
      expect(geolocation.state()).toBe('off');
    });

    it('follows the state events the shell sends', async () => {
      stubModule();
      stubEmitter();
      const { geolocation } = await create();
      send({ type: 'state', state: 'off' });
      expect(geolocation.state()).toBe('off');
    });

    it('does nothing on an event that reaches its listener once its injector is destroyed', async () => {
      stubModule({ getState: { state: 'precise' } });
      stubEmitter();
      const { geolocation } = await create();
      // An event that reaches the old listener before it's taken off.
      const stale = listener!;
      TestBed.resetTestingModule();

      stale({ type: 'state', state: 'off' });

      expect(geolocation.state()).toBe('precise');
    });

    it('still takes off a listener whose addition failed once its injector is destroyed', async () => {
      // On the main thread the relay counts a listener before it sends the
      // addition, so one whose addition fails is still held there until it's
      // taken off.
      stubModule();
      stubEmitter({
        addListener: async (event: string, fn: Listener) => {
          if (event === 'angularLynxGeolocation') listener = fn;
          throw new Error('no background thread');
        },
        removeListener: (event: string, fn: Listener) => {
          if (event === 'angularLynxGeolocation' && listener === fn)
            listener = undefined;
        },
      });
      await create();
      expect(listener).toBeDefined();

      TestBed.resetTestingModule();
      await settle();

      expect(listener).toBeUndefined();
    });

    it("takes its listener off the shell's event once its injector is destroyed", async () => {
      stubModule();
      stubEmitter();
      await create();
      expect(listener).toBeDefined();

      TestBed.resetTestingModule();
      await settle();

      // The emitter, and the relay to it, no longer keep the old service.
      expect(listener).toBeUndefined();
    });

    it('reads always with the state, as false from a shell that leaves it out', async () => {
      stubModule({ getState: { state: 'precise', always: true } });
      stubEmitter();
      const { geolocation } = await create();
      expect(geolocation.always()).toBe(true);
      send({ type: 'state', state: 'precise', always: false });
      expect(geolocation.always()).toBe(false);
      send({ type: 'state', state: 'precise', always: true });
      expect(geolocation.always()).toBe(true);
      send({ type: 'state', state: 'precise' });
      expect(geolocation.always()).toBe(false);
    });

    it('is not always without the module', async () => {
      stubEmitter();
      const { geolocation } = await create();
      expect(geolocation.state()).toBe('unsupported');
      expect(geolocation.always()).toBe(false);
    });

    it('reads the state again when the app comes back to the foreground', async () => {
      const { module } = stubModule();
      stubEmitter();
      const { geolocation, active } = await create();
      expect(module['getState']).toHaveBeenCalledTimes(1);
      active.set(false);
      TestBed.tick();
      expect(module['getState']).toHaveBeenCalledTimes(1);
      module['getState']!.mockImplementation((done: Done) =>
        done({ state: 'denied' }),
      );
      active.set(true);
      TestBed.tick();
      await settle();
      expect(module['getState']).toHaveBeenCalledTimes(2);
      expect(geolocation.state()).toBe('denied');
    });

    it('keeps the newest of two reads', async () => {
      const { release } = stubModule({ getState: 'hold' });
      stubEmitter();
      const { geolocation, active } = await create();
      active.set(false);
      TestBed.tick();
      active.set(true);
      TestBed.tick();
      // The first read answers after the second started: it's stale.
      release('getState', { state: 'precise' });
      await settle();
      expect(geolocation.state()).toBe('unknown');
      release('getState', { state: 'denied' });
      await settle();
      expect(geolocation.state()).toBe('denied');
    });
  });

  describe('requestPermission', () => {
    it('asks the shell, and resolves with the state it then holds', async () => {
      const { module } = stubModule({
        getState: { state: 'unknown' },
        requestPermission: { state: 'approximate' },
      });
      stubEmitter();
      const { geolocation } = await create();
      await expect(geolocation.requestPermission()).resolves.toBe(
        'approximate',
      );
      expect(module['requestPermission']).toHaveBeenCalledOnce();
      expect(geolocation.state()).toBe('approximate');
    });

    it('rejects with the shell error', async () => {
      stubModule({
        requestPermission: { error: 'busy', message: 'Another prompt.' },
      });
      stubEmitter();
      const { geolocation } = await create();
      await expect(geolocation.requestPermission()).rejects.toMatchObject({
        code: 'busy',
        message: 'Another prompt.',
      });
    });

    it('rejects with unavailable without the module', async () => {
      stubEmitter();
      const { geolocation } = await create();
      const error = await geolocation.requestPermission().catch((e) => e);
      expect(error).toBeInstanceOf(GeolocationError);
      expect(error.code).toBe('unavailable');
      expect(error.name).toBe('GeolocationError');
    });

    it('asks for the location all the time with always, and follows what the person chose', async () => {
      const { module } = stubModule({
        getState: { state: 'unknown', always: false },
        requestAlwaysPermission: { state: 'precise', always: true },
      });
      stubEmitter();
      const { geolocation } = await create();
      expect(geolocation.always()).toBe(false);
      await expect(
        geolocation.requestPermission({ always: true }),
      ).resolves.toBe('precise');
      expect(module['requestAlwaysPermission']).toHaveBeenCalledOnce();
      expect(module['requestPermission']).not.toHaveBeenCalled();
      expect(geolocation.always()).toBe(true);
    });

    it('resolves with the state when the person keeps the location while the app is in use', async () => {
      stubModule({
        requestAlwaysPermission: { state: 'approximate', always: false },
      });
      stubEmitter();
      const { geolocation } = await create();
      await expect(
        geolocation.requestPermission({ always: true }),
      ).resolves.toBe('approximate');
      expect(geolocation.always()).toBe(false);
    });

    it('rejects always with unavailable, naming permissions.locationAlways, in a shell built without it', async () => {
      stubModule({}, { always: false });
      stubEmitter();
      const { geolocation } = await create();
      const error = await geolocation
        .requestPermission({ always: true })
        .catch((e) => e);
      expect(error).toMatchObject({ code: 'unavailable' });
      expect(error.message).toContain('locationAlways');
      // Without always, it asks as before.
      await expect(geolocation.requestPermission()).resolves.toBe('precise');
    });
  });

  describe('getCurrentPosition', () => {
    it('resolves with the position the shell found', async () => {
      const { module } = stubModule();
      stubEmitter();
      const { geolocation } = await create();
      await expect(geolocation.getCurrentPosition()).resolves.toEqual(
        NATIVE_POSITION,
      );
      expect(module['getCurrentPosition']!.mock.calls[0]![0]).toEqual({
        accuracy: 'precise',
        timeout: 10_000,
        maximumAge: 0,
      });
    });

    it('passes the options on', async () => {
      const { module } = stubModule();
      stubEmitter();
      const { geolocation } = await create();
      await geolocation.getCurrentPosition({
        accuracy: 'approximate',
        timeout: 500,
        maximumAge: 60_000,
      });
      expect(module['getCurrentPosition']!.mock.calls[0]![0]).toEqual({
        accuracy: 'approximate',
        timeout: 500,
        maximumAge: 60_000,
      });
    });

    it('gives what the platform does not know as null', async () => {
      stubModule({
        getCurrentPosition: {
          position: {
            latitude: 1,
            longitude: 2,
            accuracy: 3000,
            heading: -1,
            speed: -1,
            altitudeAccuracy: Number.NaN,
            timestamp: 5,
          },
        },
      });
      stubEmitter();
      const { geolocation } = await create();
      await expect(geolocation.getCurrentPosition()).resolves.toEqual({
        latitude: 1,
        longitude: 2,
        accuracy: 3000,
        altitude: null,
        altitudeAccuracy: null,
        heading: null,
        speed: null,
        timestamp: 5,
      });
    });

    it('rejects with the shell error, as its code, and reads the state again', async () => {
      const { module } = stubModule({
        getCurrentPosition: { error: 'denied', message: 'Not allowed.' },
      });
      stubEmitter();
      const { geolocation } = await create();
      module['getState']!.mockImplementation((done: Done) =>
        done({ state: 'denied' }),
      );
      await expect(geolocation.getCurrentPosition()).rejects.toMatchObject({
        code: 'denied',
      });
      await settle();
      expect(geolocation.state()).toBe('denied');
    });

    it('reads a code it does not know as failed', async () => {
      stubModule({ getCurrentPosition: { error: 'weird' } });
      stubEmitter();
      const { geolocation } = await create();
      await expect(geolocation.getCurrentPosition()).rejects.toMatchObject({
        code: 'failed',
        message: 'Finding the location failed.',
      });
    });

    it('rejects a timeout that is not a positive number, and a negative maximumAge', async () => {
      const { module } = stubModule();
      stubEmitter();
      const { geolocation } = await create();
      await expect(
        geolocation.getCurrentPosition({ timeout: 0 }),
      ).rejects.toThrow(RangeError);
      await expect(
        geolocation.getCurrentPosition({ timeout: Number.NaN }),
      ).rejects.toThrow('give a positive number');
      await expect(
        geolocation.getCurrentPosition({ maximumAge: -1 }),
      ).rejects.toThrow('give a non-negative number');
      expect(module['getCurrentPosition']).not.toHaveBeenCalled();
    });
  });

  describe('watchPosition', () => {
    it('starts a watch and hands it the positions with its id', async () => {
      const { module } = stubModule();
      stubEmitter();
      const { geolocation } = await create();
      const positions: unknown[] = [];
      const watch = await geolocation.watchPosition(
        { distanceFilter: 20, accuracy: 'approximate' },
        (position) => positions.push(position),
      );
      const id = lastWatchId(module);
      expect(module['startWatch']!.mock.calls[0]![0]).toEqual({
        watch: id,
        accuracy: 'approximate',
        distanceFilter: 20,
        background: false,
      });
      send({ type: 'position', watch: id, position: NATIVE_POSITION });
      // Another watch's, and an unknown one's, aren't this one's.
      send({ type: 'position', watch: id + 1, position: NATIVE_POSITION });
      expect(positions).toEqual([NATIVE_POSITION]);
      // The shell filters by distance itself, so a near one still arrives.
      send({ type: 'position', watch: id, position: NATIVE_POSITION });
      expect(positions).toHaveLength(2);
      expect(watch.watching()).toBe(true);
    });

    it('starts a watch only once it hears the events, so the first position made at once is kept', async () => {
      const positions: unknown[] = [];
      const { module } = stubModule();
      module['startWatch']!.mockImplementation(
        (options: { watch: number }, done: Done) => {
          done({});
          send({
            type: 'position',
            watch: options.watch,
            position: NATIVE_POSITION,
          });
        },
      );
      stubEmitter();
      const active = signal(true);
      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          { provide: LynxAppState, useValue: { active } },
        ],
      });
      // Watching as the service is made, before its listener is added.
      await TestBed.inject(LynxGeolocation).watchPosition({}, (p) =>
        positions.push(p),
      );
      expect(positions).toEqual([NATIVE_POSITION]);
    });

    it('defaults to precise, every position', async () => {
      const { module } = stubModule();
      stubEmitter();
      const { geolocation } = await create();
      await geolocation.watchPosition({}, () => undefined);
      expect(module['startWatch']!.mock.calls[0]![0]).toMatchObject({
        accuracy: 'precise',
        distanceFilter: 0,
      });
    });

    it('runs several watches at once, with ids of their own', async () => {
      const { module } = stubModule();
      stubEmitter();
      const { geolocation } = await create();
      const first: unknown[] = [];
      const second: unknown[] = [];
      await geolocation.watchPosition({}, (p) => first.push(p));
      const firstId = lastWatchId(module);
      await geolocation.watchPosition({}, (p) => second.push(p));
      const secondId = lastWatchId(module);
      expect(secondId).not.toBe(firstId);
      send({ type: 'position', watch: secondId, position: NATIVE_POSITION });
      expect(first).toEqual([]);
      expect(second).toHaveLength(1);
    });

    it('stops, once, and hears no more positions', async () => {
      const { module } = stubModule();
      stubEmitter();
      const { geolocation } = await create();
      const positions: unknown[] = [];
      const watch = await geolocation.watchPosition({}, (p) =>
        positions.push(p),
      );
      const id = lastWatchId(module);
      await watch.stop();
      await watch.stop();
      expect(module['stopWatch']).toHaveBeenCalledOnce();
      expect(module['stopWatch']!.mock.calls[0]![0]).toBe(id);
      expect(watch.watching()).toBe(false);
      expect(watch.error()).toBeUndefined();
      send({ type: 'position', watch: id, position: NATIVE_POSITION });
      expect(positions).toEqual([]);
    });

    it('ends with the reason the shell gives when it stops on its own', async () => {
      const { module } = stubModule();
      stubEmitter();
      const { geolocation } = await create();
      const watch = await geolocation.watchPosition({}, () => undefined);
      const id = lastWatchId(module);
      send({
        type: 'watchStopped',
        watch: id,
        error: 'off',
        message: 'Location was turned off.',
      });
      expect(watch.watching()).toBe(false);
      expect(watch.error()).toMatchObject({ code: 'off' });
      // It has ended already, so stop() leaves the shell alone.
      await watch.stop();
      expect(module['stopWatch']).not.toHaveBeenCalled();
    });

    it('ends without an error when the shell stops it without one', async () => {
      const { module } = stubModule();
      stubEmitter();
      const { geolocation } = await create();
      const watch = await geolocation.watchPosition({}, () => undefined);
      send({ type: 'watchStopped', watch: lastWatchId(module) });
      expect(watch.watching()).toBe(false);
      expect(watch.error()).toBeUndefined();
    });

    it('rejects, and keeps nothing, when the shell refuses to start it', async () => {
      const { module } = stubModule({
        startWatch: { error: 'denied', message: 'Not allowed.' },
      });
      stubEmitter();
      const { geolocation } = await create();
      const positions: unknown[] = [];
      await expect(
        geolocation.watchPosition({}, (p) => positions.push(p)),
      ).rejects.toMatchObject({ code: 'denied' });
      send({
        type: 'position',
        watch: lastWatchId(module),
        position: NATIVE_POSITION,
      });
      expect(positions).toEqual([]);
    });

    it('rejects a negative distance filter', async () => {
      const { module } = stubModule();
      stubEmitter();
      const { geolocation } = await create();
      await expect(
        geolocation.watchPosition({ distanceFilter: -5 }, () => undefined),
      ).rejects.toThrow(RangeError);
      expect(module['startWatch']).not.toHaveBeenCalled();
    });

    it('hands a listener error to the ErrorHandler and carries on', async () => {
      const { module } = stubModule();
      stubEmitter();
      const { geolocation } = await create();
      const failure = new Error('listener');
      const watch = await geolocation.watchPosition({}, () => {
        throw failure;
      });
      send({
        type: 'position',
        watch: lastWatchId(module),
        position: NATIVE_POSITION,
      });
      expect(errors).toEqual([failure]);
      expect(watch.watching()).toBe(true);
    });

    it('stops with the injection context it started in', async () => {
      const { module } = stubModule();
      stubEmitter();
      const { geolocation } = await create();
      const parent = TestBed.inject(EnvironmentInjector);
      const injector = createEnvironmentInjector([], parent);
      const watch = await runInInjectionContext(injector, () =>
        geolocation.watchPosition({}, () => undefined),
      );
      injector.destroy();
      expect(watch.watching()).toBe(false);
      await settle();
      expect(module['stopWatch']).toHaveBeenCalledOnce();
    });

    it('stops with the injector it is given', async () => {
      const { module } = stubModule();
      stubEmitter();
      const { geolocation } = await create();
      const parent = TestBed.inject(EnvironmentInjector);
      const injector = createEnvironmentInjector([], parent);
      const watch = await geolocation.watchPosition({}, () => undefined, {
        injector,
      });
      injector.destroy();
      expect(watch.watching()).toBe(false);
      await settle();
      expect(module['stopWatch']).toHaveBeenCalledOnce();
    });

    it('stops a watch whose owner went while it started, once it has', async () => {
      const { module, release } = stubModule({ startWatch: 'hold' });
      stubEmitter();
      const { geolocation } = await create();
      const parent = TestBed.inject(EnvironmentInjector);
      const injector = createEnvironmentInjector([], parent);
      const positions: unknown[] = [];
      const started = runInInjectionContext(injector, () =>
        geolocation.watchPosition({}, (p) => positions.push(p)),
      );
      // The start has reached the shell, which is still answering it.
      await settle();
      expect(module['startWatch']).toHaveBeenCalledOnce();
      injector.destroy();
      await settle();
      expect(module['stopWatch']).not.toHaveBeenCalled();
      // A position sent before the start answers no longer reaches it.
      send({
        type: 'position',
        watch: lastWatchId(module),
        position: NATIVE_POSITION,
      });
      expect(positions).toEqual([]);
      release('startWatch', {});
      const watch = await started;
      expect(watch.watching()).toBe(false);
      expect(module['stopWatch']).toHaveBeenCalledOnce();
    });

    it('asks the shell for nothing when the owner goes before the start is sent', async () => {
      const { module } = stubModule();
      stubEmitter();
      const { geolocation } = await create();
      const parent = TestBed.inject(EnvironmentInjector);
      const injector = createEnvironmentInjector([], parent);
      const started = runInInjectionContext(injector, () =>
        geolocation.watchPosition({}, () => undefined),
      );
      // Before the start waits for the service's listener.
      injector.destroy();
      const watch = await started;
      expect(watch.watching()).toBe(false);
      expect(module['startWatch']).not.toHaveBeenCalled();
      expect(module['stopWatch']).not.toHaveBeenCalled();
    });

    it('leaves the DestroyRef once it is stopped by hand', async () => {
      stubModule();
      stubEmitter();
      const { geolocation } = await create();
      const parent = TestBed.inject(EnvironmentInjector);
      const injector = createEnvironmentInjector([], parent);
      const destroyRef = injector.get(DestroyRef);
      const onDestroy = vi.spyOn(destroyRef, 'onDestroy');
      const watch = await geolocation.watchPosition({}, () => undefined, {
        injector,
      });
      const unregister = onDestroy.mock.results.at(-1)!.value as () => void;
      expect(typeof unregister).toBe('function');
      await watch.stop();
      // Destroying it afterwards doesn't stop the watch twice.
      injector.destroy();
      expect(watch.watching()).toBe(false);
    });

    it('asks the shell to go on in the background', async () => {
      const { module } = stubModule();
      stubEmitter();
      const { geolocation } = await create();
      await geolocation.watchPosition({ background: true }, () => undefined);
      expect(module['startWatch']!.mock.calls[0]![0]).toEqual({
        watch: lastWatchId(module),
        accuracy: 'precise',
        distanceFilter: 0,
        background: true,
      });
    });

    it("passes on the background notification's title and text, and only those given", async () => {
      const { module } = stubModule();
      stubEmitter();
      const { geolocation } = await create();
      await geolocation.watchPosition(
        {
          background: {
            title: 'Run in progress',
            text: 'Following your route',
          },
        },
        () => undefined,
      );
      await geolocation.watchPosition(
        { background: { text: 'Following your route' } },
        () => undefined,
      );
      expect(module['startWatch']!.mock.calls[0]![0]).toMatchObject({
        background: true,
        title: 'Run in progress',
        text: 'Following your route',
      });
      expect(module['startWatch']!.mock.calls[1]![0]).toMatchObject({
        background: true,
        text: 'Following your route',
      });
      expect(module['startWatch']!.mock.calls[1]![0]).not.toHaveProperty(
        'title',
      );
    });

    it('rejects with unavailable when the shell has no background location', async () => {
      stubModule({
        startWatch: {
          error: 'unavailable',
          message: "It needs angular.json's backgroundLocation.",
        },
      });
      stubEmitter();
      const { geolocation } = await create();
      await expect(
        geolocation.watchPosition({ background: true }, () => undefined),
      ).rejects.toMatchObject({
        code: 'unavailable',
        message: "It needs angular.json's backgroundLocation.",
      });
    });
  });

  describe('watchRegion', () => {
    it('starts watching the area and hands its events to the listener', async () => {
      const { module } = stubModule();
      stubEmitter();
      const { geolocation } = await create();
      const events: string[] = [];
      const watch = await geolocation.watchRegion(AREA, (event) =>
        events.push(event),
      );
      const id = lastWatchId(module, 'startRegionWatch');
      expect(module['startRegionWatch']!.mock.calls[0]![0]).toEqual({
        watch: id,
        ...AREA,
      });
      send({ type: 'region', watch: id, event: 'enter' });
      // Another watch's, and an event it doesn't know, aren't heard.
      send({ type: 'region', watch: id + 1, event: 'exit' });
      send({ type: 'region', watch: id, event: 'dwell' });
      send({ type: 'region', watch: id, event: 'exit' });
      expect(events).toEqual(['enter', 'exit']);
      expect(watch.watching()).toBe(true);
    });

    it('hands a position watch no area events, and an area no positions', async () => {
      const { module } = stubModule();
      stubEmitter();
      const { geolocation } = await create();
      const positions: unknown[] = [];
      const events: string[] = [];
      await geolocation.watchPosition({}, (p) => positions.push(p));
      await geolocation.watchRegion(AREA, (event) => events.push(event));
      send({
        type: 'region',
        watch: lastWatchId(module),
        event: 'enter',
      });
      send({
        type: 'position',
        watch: lastWatchId(module, 'startRegionWatch'),
        position: NATIVE_POSITION,
      });
      expect(positions).toEqual([]);
      expect(events).toEqual([]);
    });

    it('stops, once, and hears no more events', async () => {
      const { module } = stubModule();
      stubEmitter();
      const { geolocation } = await create();
      const events: string[] = [];
      const watch = await geolocation.watchRegion(AREA, (event) =>
        events.push(event),
      );
      const id = lastWatchId(module, 'startRegionWatch');
      await watch.stop();
      await watch.stop();
      expect(module['stopRegionWatch']).toHaveBeenCalledOnce();
      expect(module['stopRegionWatch']!.mock.calls[0]![0]).toBe(id);
      expect(module['stopWatch']).not.toHaveBeenCalled();
      send({ type: 'region', watch: id, event: 'enter' });
      expect(events).toEqual([]);
    });

    it('ends with the reason the shell gives when it stops on its own', async () => {
      const { module } = stubModule();
      stubEmitter();
      const { geolocation } = await create();
      const watch = await geolocation.watchRegion(AREA, () => undefined);
      send({
        type: 'watchStopped',
        watch: lastWatchId(module, 'startRegionWatch'),
        error: 'denied',
        message: 'Always was taken back.',
      });
      expect(watch.watching()).toBe(false);
      expect(watch.error()).toMatchObject({ code: 'denied' });
    });

    it('rejects with the shell error', async () => {
      stubModule({
        startRegionWatch: { error: 'denied', message: 'Needs Always.' },
      });
      stubEmitter();
      const { geolocation } = await create();
      await expect(
        geolocation.watchRegion(AREA, () => undefined),
      ).rejects.toMatchObject({ code: 'denied', message: 'Needs Always.' });
    });

    it('rejects with unavailable, naming permissions.locationAlways, in a shell built without it', async () => {
      stubModule({}, { always: false });
      stubEmitter();
      const { geolocation } = await create();
      const error = await geolocation
        .watchRegion(AREA, () => undefined)
        .catch((e) => e);
      expect(error).toMatchObject({ code: 'unavailable' });
      expect(error.message).toContain('locationAlways');
    });

    it.each([
      [{ ...AREA, latitude: 90.5 }, /latitude is 90.5/],
      [{ ...AREA, latitude: Number.NaN }, /latitude is NaN/],
      [{ ...AREA, longitude: -180.5 }, /longitude is -180.5/],
      [{ ...AREA, radius: 0 }, /radius is 0/],
      [{ ...AREA, radius: Infinity }, /radius is Infinity/],
    ])('rejects the area %j', async (area, message) => {
      const { module } = stubModule();
      stubEmitter();
      const { geolocation } = await create();
      const error = await geolocation
        .watchRegion(area, () => undefined)
        .catch((e) => e);
      expect(error).toBeInstanceOf(RangeError);
      expect(error.message).toMatch(message);
      expect(module['startRegionWatch']).not.toHaveBeenCalled();
    });

    it('hands a listener error to the ErrorHandler and carries on', async () => {
      const { module } = stubModule();
      stubEmitter();
      const { geolocation } = await create();
      const failure = new Error('listener');
      const watch = await geolocation.watchRegion(AREA, () => {
        throw failure;
      });
      send({
        type: 'region',
        watch: lastWatchId(module, 'startRegionWatch'),
        event: 'enter',
      });
      expect(errors).toEqual([failure]);
      expect(watch.watching()).toBe(true);
    });

    it('stops with the injection context it started in', async () => {
      const { module } = stubModule();
      stubEmitter();
      const { geolocation } = await create();
      const parent = TestBed.inject(EnvironmentInjector);
      const injector = createEnvironmentInjector([], parent);
      const watch = await runInInjectionContext(injector, () =>
        geolocation.watchRegion(AREA, () => undefined),
      );
      injector.destroy();
      expect(watch.watching()).toBe(false);
      await settle();
      expect(module['stopRegionWatch']).toHaveBeenCalledOnce();
    });

    it('stops an area whose owner went while it started, once it has', async () => {
      const { module, release } = stubModule({ startRegionWatch: 'hold' });
      stubEmitter();
      const { geolocation } = await create();
      const parent = TestBed.inject(EnvironmentInjector);
      const injector = createEnvironmentInjector([], parent);
      const events: string[] = [];
      const started = geolocation.watchRegion(
        AREA,
        (event) => events.push(event),
        { injector },
      );
      await settle();
      injector.destroy();
      send({
        type: 'region',
        watch: lastWatchId(module, 'startRegionWatch'),
        event: 'enter',
      });
      expect(events).toEqual([]);
      release('startRegionWatch', {});
      const watch = await started;
      expect(watch.watching()).toBe(false);
      expect(module['stopRegionWatch']).toHaveBeenCalledOnce();
    });
  });

  describe('in the web preview', () => {
    type Success = (position: object) => void;
    type Failure = (error: { code: number; message: string }) => void;

    const browserPosition = {
      coords: {
        latitude: 48.85,
        longitude: 2.35,
        accuracy: 30,
        altitude: null,
        altitudeAccuracy: null,
        heading: null,
        speed: null,
      },
      timestamp: 42,
    };

    /**
     * A web-core host whose page has `geolocation` (or none), and the
     * Permissions API's answer for it.
     */
    const stubBrowser = (
      permission: string | null = 'granted',
      withGeolocation = true,
    ) => {
      vi.stubGlobal('SystemInfo', { platform: 'web' });
      const watchers = new Map<number, { ok: Success; fail: Failure }>();
      let ids = 0;
      const geolocation = {
        getCurrentPosition: vi.fn(
          (ok: Success, _fail: Failure, _options: object) =>
            ok(browserPosition),
        ),
        watchPosition: vi.fn((ok: Success, fail: Failure, _options: object) => {
          watchers.set(++ids, { ok, fail });
          return ids;
        }),
        clearWatch: vi.fn((id: number) => watchers.delete(id)),
      };
      // One status, as a test's browser keeps, whose change listeners
      // `changePermission` calls.
      const listeners = new Set<() => void>();
      const status = {
        get state() {
          return permission;
        },
        addEventListener: vi.fn((_type: string, fn: () => void) =>
          listeners.add(fn),
        ),
        removeEventListener: vi.fn((_type: string, fn: () => void) =>
          listeners.delete(fn),
        ),
      };
      const permissions =
        permission === null
          ? undefined
          : {
              query: vi.fn(async () => {
                if (permission === 'throws') throw new TypeError('no');
                return status;
              }),
            };
      vi.stubGlobal('parent', {
        document: {},
        navigator: {
          geolocation: withGeolocation ? geolocation : undefined,
          permissions,
        },
      });
      return {
        geolocation,
        watchers,
        /** Changes what the Permissions API answers from now on. */
        setPermission: (state: string) => (permission = state),
        /** Changes it as the person does, which the browser announces. */
        changePermission: (state: string) => {
          permission = state;
          for (const listener of listeners) listener();
        },
        listeners,
      };
    };

    it('reads the browser permission as the state', async () => {
      stubBrowser('granted');
      expect((await create()).geolocation.state()).toBe('precise');
      TestBed.resetTestingModule();
      stubBrowser('denied');
      expect((await create()).geolocation.state()).toBe('denied');
      TestBed.resetTestingModule();
      stubBrowser('prompt');
      expect((await create()).geolocation.state()).toBe('unknown');
      TestBed.resetTestingModule();
      stubBrowser('throws');
      expect((await create()).geolocation.state()).toBe('unknown');
      TestBed.resetTestingModule();
      stubBrowser(null);
      expect((await create()).geolocation.state()).toBe('unknown');
    });

    it('reads a browser without the Permissions API by its last answer: allowed, refused, or as it was after a missing fix', async () => {
      const { geolocation: browser } = stubBrowser(null);
      const { geolocation } = await create();
      expect(geolocation.state()).toBe('unknown');
      await expect(geolocation.requestPermission()).resolves.toBe('precise');
      // A watch's refusal takes it back.
      browser.watchPosition.mockImplementationOnce(
        (_ok: Success, fail: Failure) => {
          // A browser answers after watchPosition() returns.
          queueMicrotask(() => fail({ code: 1, message: 'No' }));
          return 1;
        },
      );
      await expect(
        geolocation.watchPosition({}, () => undefined),
      ).rejects.toMatchObject({ code: 'denied' });
      await settle();
      expect(geolocation.state()).toBe('denied');
      // So does a refused read, and a missing fix leaves it as it was.
      await geolocation.requestPermission();
      browser.getCurrentPosition.mockImplementationOnce(
        (_ok: Success, fail: Failure) => fail({ code: 2, message: 'No fix' }),
      );
      await expect(geolocation.requestPermission()).resolves.toBe('precise');
      browser.getCurrentPosition.mockImplementationOnce(
        (_ok: Success, fail: Failure) => fail({ code: 1, message: 'No' }),
      );
      await expect(geolocation.requestPermission()).resolves.toBe('denied');
    });

    it('reads the state again when a running browser watch is refused', async () => {
      // No Permissions API, so no change event: only the refusal says so.
      const { watchers } = stubBrowser(null);
      const { geolocation } = await create();
      const started = geolocation.watchPosition({}, () => undefined);
      const [, watcher] = [...watchers][0]!;
      watcher.ok(browserPosition);
      await started;
      await settle();
      expect(geolocation.state()).toBe('precise');
      watcher.fail({ code: 1, message: 'Revoked' });
      await settle();
      expect(geolocation.state()).toBe('denied');
    });

    it('is unsupported in a browser without geolocation, and rejects with unavailable', async () => {
      stubBrowser('granted', false);
      const { geolocation } = await create();
      expect(geolocation.state()).toBe('unsupported');
      await expect(geolocation.getCurrentPosition()).rejects.toMatchObject({
        code: 'unavailable',
      });
      await expect(
        geolocation.watchPosition({}, () => undefined),
      ).rejects.toMatchObject({ code: 'unavailable' });
      await expect(geolocation.requestPermission()).rejects.toMatchObject({
        code: 'unavailable',
      });
    });

    it('follows the browser permission as it changes, until the service goes', async () => {
      const { changePermission, listeners } = stubBrowser('granted');
      const { geolocation } = await create();
      // Read again on a foreground return: still one listener.
      await geolocation.getCurrentPosition();
      await settle();
      expect(listeners.size).toBe(1);
      changePermission('denied');
      await settle();
      expect(geolocation.state()).toBe('denied');
      TestBed.resetTestingModule();
      expect(listeners.size).toBe(0);
    });

    it('attaches no listener for a permission answer that comes after the service is gone', async () => {
      const { listeners } = stubBrowser('granted');
      const parent = (
        globalThis as unknown as {
          parent: { navigator: { permissions: { query: any } } };
        }
      ).parent;
      const status = await parent.navigator.permissions.query();
      let answer!: (value: unknown) => void;
      parent.navigator.permissions.query.mockImplementationOnce(
        () => new Promise((resolve) => (answer = resolve)),
      );
      await create();
      TestBed.resetTestingModule();
      answer(status);
      await settle();
      expect(listeners.size).toBe(0);
    });

    it('hands no position the browser had queued to a watch whose owner went', async () => {
      const { watchers } = stubBrowser();
      const { geolocation } = await create();
      const parent = TestBed.inject(EnvironmentInjector);
      const injector = createEnvironmentInjector([], parent);
      const positions: unknown[] = [];
      const started = runInInjectionContext(injector, () =>
        geolocation.watchPosition({}, (p) => positions.push(p)),
      );
      // The browser's callback, saved before the watch is cleared.
      const [, watcher] = [...watchers][0]!;
      injector.destroy();
      await started;
      watcher.ok(browserPosition);
      expect(positions).toEqual([]);
    });

    it('hands a stopped watch no position the browser still calls it with', async () => {
      const { watchers } = stubBrowser();
      const { geolocation } = await create();
      const positions: unknown[] = [];
      const started = geolocation.watchPosition({}, (p) => positions.push(p));
      const [, watcher] = [...watchers][0]!;
      watcher.ok(browserPosition);
      const watch = await started;
      await watch.stop();
      watcher.ok(browserPosition);
      expect(positions).toHaveLength(1);
    });

    it('listens for no changes in a browser whose status has no events', async () => {
      stubBrowser('granted');
      const parent = (
        globalThis as unknown as {
          parent: { navigator: { permissions: { query: any } } };
        }
      ).parent;
      parent.navigator.permissions.query.mockResolvedValue({
        state: 'granted',
      });
      const { geolocation } = await create();
      expect(geolocation.state()).toBe('precise');
    });

    it('rejects and clears a watch whose first answer is an error', async () => {
      const { geolocation: browser, watchers } = stubBrowser();
      const { geolocation } = await create();
      const started = geolocation.watchPosition({}, () => undefined);
      const [id, watcher] = [...watchers][0]!;
      watcher.fail({ code: 2, message: 'No fix' });
      await expect(started).rejects.toMatchObject({ code: 'failed' });
      expect(browser.clearWatch).toHaveBeenCalledWith(id);
    });

    it('clears the browser watch at once when its owner goes while it starts', async () => {
      const { geolocation: browser, watchers } = stubBrowser();
      const { geolocation } = await create();
      const parent = TestBed.inject(EnvironmentInjector);
      const injector = createEnvironmentInjector([], parent);
      const positions: unknown[] = [];
      const started = runInInjectionContext(injector, () =>
        geolocation.watchPosition({}, (p) => positions.push(p)),
      );
      const [id] = [...watchers][0]!;
      injector.destroy();
      expect(browser.clearWatch).toHaveBeenCalledWith(id);
      // It settles without a first position.
      const watch = await started;
      expect(watch.watching()).toBe(false);
      expect(positions).toEqual([]);
    });

    it('keeps the newest of two browser reads', async () => {
      const { setPermission } = stubBrowser('prompt');
      const { geolocation, active } = await create();
      let answerFirst!: (value: { state: string }) => void;
      const permissions = (
        globalThis as unknown as {
          parent: { navigator: { permissions: { query: any } } };
        }
      ).parent.navigator.permissions;
      permissions.query.mockImplementationOnce(
        () => new Promise((resolve) => (answerFirst = resolve)),
      );
      // The first read waits; the second answers granted.
      active.set(false);
      TestBed.tick();
      active.set(true);
      TestBed.tick();
      setPermission('granted');
      await geolocation.getCurrentPosition();
      await settle();
      expect(geolocation.state()).toBe('precise');
      answerFirst({ state: 'denied' });
      await settle();
      expect(geolocation.state()).toBe('precise');
    });

    it('does nothing on an event that reaches its listener once its injector is destroyed', async () => {
      stubModule({ getState: { state: 'precise' } });
      stubEmitter();
      const { geolocation } = await create();
      // An event that reaches the old listener before it's taken off.
      const stale = listener!;
      TestBed.resetTestingModule();

      stale({ type: 'state', state: 'off' });

      expect(geolocation.state()).toBe('precise');
    });

    it("takes its listener off the shell's event once its injector is destroyed", async () => {
      stubModule();
      stubEmitter();
      await create();
      expect(listener).toBeDefined();

      TestBed.resetTestingModule();
      await settle();

      // The emitter, and the relay to it, no longer keep the old service.
      expect(listener).toBeUndefined();
    });

    it('reads the state again when the app comes back to the foreground', async () => {
      const { setPermission } = stubBrowser('prompt');
      const { geolocation, active } = await create();
      setPermission('granted');
      active.set(false);
      TestBed.tick();
      active.set(true);
      TestBed.tick();
      await settle();
      expect(geolocation.state()).toBe('precise');
    });

    it('gets the position from the browser, with its options', async () => {
      const { geolocation: browser } = stubBrowser();
      const { geolocation } = await create();
      await expect(
        geolocation.getCurrentPosition({
          accuracy: 'approximate',
          timeout: 300,
          maximumAge: 9,
        }),
      ).resolves.toEqual({ ...browserPosition.coords, timestamp: 42 });
      expect(browser.getCurrentPosition.mock.calls[0]![2]).toEqual({
        enableHighAccuracy: false,
        timeout: 300,
        maximumAge: 9,
      });
    });

    it('turns the browser errors into its own', async () => {
      const { geolocation: browser } = stubBrowser();
      const { geolocation } = await create();
      for (const [code, expected] of [
        [1, 'denied'],
        [2, 'failed'],
        [3, 'timeout'],
      ] as const) {
        browser.getCurrentPosition.mockImplementationOnce(
          (_ok: Success, fail: Failure) => fail({ code, message: '' }),
        );
        await expect(geolocation.getCurrentPosition()).rejects.toMatchObject({
          code: expected,
          message: 'The browser found no location.',
        });
      }
    });

    it('asks for permission by reading the location, which the browser asks for', async () => {
      const { geolocation: browser, setPermission } = stubBrowser('granted');
      const { geolocation } = await create();
      await expect(geolocation.requestPermission()).resolves.toBe('precise');
      expect(browser.getCurrentPosition).toHaveBeenCalledOnce();
      expect(browser.getCurrentPosition.mock.calls[0]![2]).toMatchObject({
        enableHighAccuracy: true,
        timeout: 10_000,
        maximumAge: 0,
      });
      // A refusal resolves with the state too.
      browser.getCurrentPosition.mockImplementationOnce(
        (_ok: Success, fail: Failure) => fail({ code: 1, message: 'No' }),
      );
      setPermission('denied');
      await expect(geolocation.requestPermission()).resolves.toBe('denied');
    });

    it('watches the browser, filtering by distance, until stopped', async () => {
      const { geolocation: browser, watchers } = stubBrowser();
      const { geolocation } = await create();
      const positions: { latitude: number }[] = [];
      const started = geolocation.watchPosition({ distanceFilter: 100 }, (p) =>
        positions.push(p),
      );
      const [id, watcher] = [...watchers][0]!;
      expect(browser.watchPosition.mock.calls[0]![2]).toEqual({
        enableHighAccuracy: true,
        maximumAge: 0,
      });
      watcher.ok(browserPosition);
      const watch = await started;
      // About 11 meters north: within the filter.
      watcher.ok({
        ...browserPosition,
        coords: { ...browserPosition.coords, latitude: 48.8501 },
      });
      // About 1.1 kilometers north.
      watcher.ok({
        ...browserPosition,
        coords: { ...browserPosition.coords, latitude: 48.86 },
      });
      expect(positions.map((p) => p.latitude)).toEqual([48.85, 48.86]);
      // A timeout is for now.
      watcher.fail({ code: 3, message: 'slow' });
      expect(watch.watching()).toBe(true);
      await watch.stop();
      expect(browser.clearWatch).toHaveBeenCalledWith(id);
    });

    it('rejects a watch the browser refuses before its first position', async () => {
      const { geolocation: browser, watchers } = stubBrowser();
      const { geolocation } = await create();
      const started = geolocation.watchPosition(
        { accuracy: 'approximate' },
        () => undefined,
      );
      expect(browser.watchPosition.mock.calls[0]![2]).toMatchObject({
        enableHighAccuracy: false,
      });
      const [id, watcher] = [...watchers][0]!;
      watcher.fail({ code: 1, message: 'Denied' });
      await expect(started).rejects.toMatchObject({ code: 'denied' });
      expect(browser.clearWatch).toHaveBeenCalledWith(id);
    });

    it('is never always, and asks for the location alone with always', async () => {
      const { geolocation: browser } = stubBrowser();
      const { geolocation } = await create();
      await expect(
        geolocation.requestPermission({ always: true }),
      ).resolves.toBe('precise');
      expect(browser.getCurrentPosition).toHaveBeenCalledOnce();
      expect(geolocation.always()).toBe(false);
    });

    it('watches as usual with background', async () => {
      const { watchers } = stubBrowser();
      const { geolocation } = await create();
      const positions: unknown[] = [];
      const started = geolocation.watchPosition(
        { background: { title: 'Run' } },
        (p) => positions.push(p),
      );
      const [, watcher] = [...watchers][0]!;
      watcher.ok(browserPosition);
      const watch = await started;
      expect(positions).toHaveLength(1);
      expect(watch.watching()).toBe(true);
    });

    it("watches an area from the browser's positions: enter when it's found inside, exit once it's left", async () => {
      const { geolocation: browser, watchers } = stubBrowser();
      const { geolocation } = await create();
      const events: string[] = [];
      const at = (latitude: number) => ({
        ...browserPosition,
        coords: { ...browserPosition.coords, latitude },
      });
      const started = geolocation.watchRegion(
        { latitude: 48.85, longitude: 2.35, radius: 500 },
        (event) => events.push(event),
      );
      const [id, watcher] = [...watchers][0]!;
      expect(browser.watchPosition.mock.calls[0]![2]).toEqual({
        enableHighAccuracy: true,
        maximumAge: 0,
      });
      // About 1.1 kilometers north: outside, which says nothing at first.
      watcher.ok(at(48.86));
      const watch = await started;
      expect(events).toEqual([]);
      // At the center, then about 220 meters north, both inside.
      watcher.ok(at(48.85));
      watcher.ok(at(48.852));
      expect(events).toEqual(['enter']);
      watcher.ok(at(48.86));
      watcher.ok(at(48.87));
      expect(events).toEqual(['enter', 'exit']);
      await watch.stop();
      expect(browser.clearWatch).toHaveBeenCalledWith(id);
      watcher.ok(at(48.85));
      expect(events).toEqual(['enter', 'exit']);
    });

    it("enters an area at once when the browser's first position is inside it", async () => {
      const { watchers } = stubBrowser();
      const { geolocation } = await create();
      const events: string[] = [];
      const started = geolocation.watchRegion(
        { latitude: 48.85, longitude: 2.35, radius: 100 },
        (event) => events.push(event),
      );
      const [, watcher] = [...watchers][0]!;
      watcher.ok(browserPosition);
      await started;
      expect(events).toEqual(['enter']);
    });

    it('ends a watch the browser refuses after it started', async () => {
      const { watchers } = stubBrowser();
      const { geolocation } = await create();
      const started = geolocation.watchPosition({}, () => undefined);
      const [, watcher] = [...watchers][0]!;
      watcher.ok(browserPosition);
      const watch = await started;
      watcher.fail({ code: 1, message: 'Revoked' });
      expect(watch.watching()).toBe(false);
      expect(watch.error()).toMatchObject({ code: 'denied' });
    });
  });
});
