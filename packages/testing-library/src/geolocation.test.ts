/**
 * LynxGeolocation under the testing library: the setup gives the
 * environment's background thread an AngularLynxGeolocation module, which
 * starts as a fresh install (not asked, no position yet), so a spec can put
 * the phone somewhere and check what the app does with each answer.
 */

import { Component, computed, inject, signal } from '@angular/core';
import {
  type GeolocationError,
  type GeolocationPosition,
  type GeolocationWatch,
  LYNX_ELEMENTS,
  LynxGeolocation,
} from '@blotch/angular-lynx';
import { describe, expect, it } from 'vitest';
import { installGeolocationModule } from './geolocation.js';
import {
  fireEvent,
  locationPrompts,
  render,
  screen,
  setLocation,
  setLocationAlways,
  setLocationAlwaysAnswer,
  setLocationAnswer,
  setLocationEnabled,
  setLocationPermission,
  waitForUpdate,
} from './index.js';

/**
 * Waits until the relay's promises have settled and the view has caught up.
 */
const settle = async () => {
  for (let i = 0; i < 5; i++) await waitForUpdate();
};

/** Each app's service, in the order the apps were rendered in. */
const services: LynxGeolocation[] = [];

const WESTMINSTER = { latitude: 51.5007, longitude: -0.1246 };

@Component({
  selector: 'nearby-shops',
  imports: [LYNX_ELEMENTS],
  template: `
    <view (bindtap)="find()"><text>Find me</text></view>
    <view (bindtap)="ask()"><text>Ask</text></view>
    <text>State: {{ geolocation.state() }}</text>
    <text>Here: {{ here() }}</text>
  `,
})
class NearbyShops {
  readonly geolocation = inject(LynxGeolocation);

  constructor() {
    services.push(this.geolocation);
  }
  readonly here = signal('nowhere');

  async find() {
    try {
      const { latitude, longitude } =
        await this.geolocation.getCurrentPosition();
      this.here.set(`${latitude}, ${longitude}`);
    } catch (error) {
      this.here.set((error as GeolocationError).code);
    }
  }

  async ask() {
    await this.geolocation.requestPermission();
  }
}

@Component({
  selector: 'run-tracker',
  imports: [LYNX_ELEMENTS],
  template: `
    <text>Points: {{ route().length }}</text>
    <text>Ended: {{ ended() }}</text>
  `,
})
class RunTracker {
  readonly route = signal<GeolocationPosition[]>([]);
  readonly #watch = signal<GeolocationWatch | undefined>(undefined);
  readonly #refused = signal<string | undefined>(undefined);
  /** Why the watch ended, or didn't start: `no` while it runs. */
  readonly ended = computed(() => {
    const watch = this.#watch();
    if (this.#refused()) return this.#refused();
    if (!watch || watch.watching()) return 'no';
    return watch.error()?.code ?? 'yes';
  });

  constructor() {
    inject(LynxGeolocation)
      .watchPosition({ distanceFilter: 50 }, (position) =>
        this.route.update((route) => [...route, position]),
      )
      .then(
        (watch) => this.#watch.set(watch),
        (error: GeolocationError) => this.#refused.set(error.code),
      );
  }
}

/** About 200 meters around Westminster. */
const SHOP = { ...WESTMINSTER, radius: 200 };

/** About 1.1 kilometers north of it. */
const AWAY = { latitude: 51.5107, longitude: -0.1246 };

@Component({
  selector: 'shop-arrival',
  imports: [LYNX_ELEMENTS],
  template: `
    <view (bindtap)="askAlways()"><text>Ask always</text></view>
    <text>Always: {{ geolocation.always() }}</text>
    <text>Events: {{ events().join(' ') || 'none' }}</text>
    <text>Ended: {{ ended() }}</text>
  `,
})
class ShopArrival {
  readonly geolocation = inject(LynxGeolocation);
  readonly events = signal<string[]>([]);
  readonly #watch = signal<GeolocationWatch | undefined>(undefined);
  readonly #refused = signal<string | undefined>(undefined);
  /** Why the watch ended, or didn't start: `no` while it runs. */
  readonly ended = computed(() => {
    const watch = this.#watch();
    if (this.#refused()) return this.#refused();
    if (!watch || watch.watching()) return 'no';
    return watch.error()?.code ?? 'yes';
  });

  constructor() {
    this.geolocation
      .watchRegion(SHOP, (event) =>
        this.events.update((events) => [...events, event]),
      )
      .then(
        (watch) => this.#watch.set(watch),
        (error: GeolocationError) => this.#refused.set(error.code),
      );
  }

  async askAlways() {
    await this.geolocation.requestPermission({ always: true });
  }
}

@Component({
  selector: 'always-ask',
  imports: [LYNX_ELEMENTS],
  template: `
    <view (bindtap)="ask()"><text>Ask always</text></view>
    <text>State: {{ geolocation.state() }}</text>
    <text>Always: {{ geolocation.always() }}</text>
  `,
})
class AlwaysAsk {
  readonly geolocation = inject(LynxGeolocation);

  async ask() {
    await this.geolocation.requestPermission({ always: true });
  }
}

@Component({
  selector: 'background-run',
  imports: [LYNX_ELEMENTS],
  template: `<text>Points: {{ route().length }}</text>`,
})
class BackgroundRun {
  readonly route = signal<GeolocationPosition[]>([]);

  constructor() {
    void inject(LynxGeolocation).watchPosition(
      { background: { title: 'Run in progress' } },
      (position) => this.route.update((route) => [...route, position]),
    );
  }
}

const tap = (text: string) =>
  fireEvent.tap(screen.getByText(text).parentElement!);

describe('LynxGeolocation under the testing library', () => {
  it('starts unasked, and the prompt allows precise location by default', async () => {
    setLocation(WESTMINSTER);
    await render(NearbyShops);
    await settle();
    expect(screen.getByText('State: unknown')).toBeInTheDocument();

    tap('Find me');
    await settle();
    expect(screen.getByText('Here: 51.5007, -0.1246')).toBeInTheDocument();
    expect(screen.getByText('State: precise')).toBeInTheDocument();
    expect(locationPrompts()).toBe(1);

    // Answered: it doesn't ask again.
    tap('Find me');
    await settle();
    expect(locationPrompts()).toBe(1);
  });

  it('answers the prompt as setLocationAnswer() says', async () => {
    setLocationAnswer('approximate');
    await render(NearbyShops);
    tap('Ask');
    await settle();
    expect(screen.getByText('State: approximate')).toBeInTheDocument();
  });

  it('rejects with denied once the person refuses', async () => {
    setLocationAnswer('denied');
    setLocation(WESTMINSTER);
    await render(NearbyShops);
    tap('Find me');
    await settle();
    expect(screen.getByText('Here: denied')).toBeInTheDocument();
    expect(screen.getByText('State: denied')).toBeInTheDocument();
  });

  it('times out while the phone has no position', async () => {
    setLocationPermission('precise');
    await render(NearbyShops);
    tap('Find me');
    await settle();
    expect(screen.getByText('Here: timeout')).toBeInTheDocument();
    expect(locationPrompts()).toBe(0);
  });

  it('reports Location turned off, whatever the app is allowed', async () => {
    setLocationPermission('precise');
    setLocationEnabled(false);
    setLocation(WESTMINSTER);
    await render(NearbyShops);
    await settle();
    expect(screen.getByText('State: off')).toBeInTheDocument();
    tap('Find me');
    await settle();
    expect(screen.getByText('Here: off')).toBeInTheDocument();
    setLocationEnabled(true);
    tap('Find me');
    await settle();
    expect(screen.getByText('State: precise')).toBeInTheDocument();
    expect(screen.getByText('Here: 51.5007, -0.1246')).toBeInTheDocument();
  });

  it('follows a permission changed while the app runs', async () => {
    await render(NearbyShops);
    await settle();
    setLocationPermission('approximate');
    await settle();
    expect(screen.getByText('State: approximate')).toBeInTheDocument();
  });

  it('sends a watch each move further than its distance filter', async () => {
    setLocationPermission('precise');
    setLocation(WESTMINSTER);
    await render(RunTracker);
    await settle();
    // The first position comes soon after the start.
    expect(screen.getByText('Points: 1')).toBeInTheDocument();
    // About 11 meters: within the filter.
    setLocation({ latitude: 51.5008, longitude: -0.1246 });
    await settle();
    expect(screen.getByText('Points: 1')).toBeInTheDocument();
    // About 110 meters.
    setLocation({ latitude: 51.5017, longitude: -0.1246 });
    // Nowhere doesn't count.
    setLocation(null);
    await settle();
    expect(screen.getByText('Points: 2')).toBeInTheDocument();
  });

  it('moves the phone when a spec changes the object it set and sets it again', async () => {
    setLocationPermission('precise');
    const here = { ...WESTMINSTER };
    setLocation(here);
    await render(RunTracker);
    await settle();
    expect(screen.getByText('Points: 1')).toBeInTheDocument();
    // About 110 meters north, on the same object.
    here.latitude = 51.5017;
    setLocation(here);
    await settle();
    expect(screen.getByText('Points: 2')).toBeInTheDocument();
  });

  it('ends a watch when the permission is taken away or Location turns off', async () => {
    setLocationPermission('precise');
    await render(RunTracker);
    await settle();
    setLocationPermission('denied');
    await settle();
    expect(screen.getByText('Ended: denied')).toBeInTheDocument();
  });

  it('ends a watch when Location turns off', async () => {
    setLocationPermission('approximate');
    await render(RunTracker);
    await settle();
    setLocationEnabled(false);
    await settle();
    expect(screen.getByText('Ended: off')).toBeInTheDocument();
  });

  it('refuses to start a watch the person refuses', async () => {
    setLocationPermission('denied');
    await render(RunTracker);
    await settle();
    expect(screen.getByText('Ended: denied')).toBeInTheDocument();
  });

  it('stops a watch with its component', async () => {
    setLocationPermission('precise');
    setLocation(WESTMINSTER);
    const { unmount } = await render(RunTracker);
    await settle();
    unmount();
    await settle();
    // Nothing's left listening, and the fake has no watch to send to.
    expect(() => setLocation({ latitude: 0, longitude: 0 })).not.toThrow();
  });

  it('starts each test from a fresh install', () => {
    expect(locationPrompts()).toBe(0);
  });

  it('asks for the location all the time after the location, once, and allows it by default', async () => {
    await render(AlwaysAsk);
    await settle();
    expect(screen.getByText('Always: false')).toBeInTheDocument();
    tap('Ask always');
    await settle();
    expect(screen.getByText('State: precise')).toBeInTheDocument();
    expect(screen.getByText('Always: true')).toBeInTheDocument();
    expect(locationPrompts()).toBe(2);
    tap('Ask always');
    await settle();
    expect(locationPrompts()).toBe(2);
  });

  it('keeps the location to while the app is in use as setLocationAlwaysAnswer() says, and asks for it once', async () => {
    setLocationAlwaysAnswer(false);
    setLocationPermission('approximate');
    await render(AlwaysAsk);
    tap('Ask always');
    await settle();
    expect(screen.getByText('Always: false')).toBeInTheDocument();
    expect(locationPrompts()).toBe(1);
    tap('Ask always');
    await settle();
    expect(locationPrompts()).toBe(1);
  });

  it('asks for nothing all the time once the location is refused, or Location is off', async () => {
    setLocationAnswer('denied');
    await render(AlwaysAsk);
    tap('Ask always');
    await settle();
    expect(screen.getByText('State: denied')).toBeInTheDocument();
    expect(screen.getByText('Always: false')).toBeInTheDocument();
    expect(locationPrompts()).toBe(1);
    setLocationPermission('precise');
    setLocationEnabled(false);
    tap('Ask always');
    await settle();
    expect(screen.getByText('State: off')).toBeInTheDocument();
    expect(locationPrompts()).toBe(1);
  });

  it('reports the location all the time as setLocationAlways() sets it, while the location is allowed', async () => {
    setLocationAlways(true);
    await render(AlwaysAsk);
    await settle();
    // Not yet asked for the location at all.
    expect(screen.getByText('Always: false')).toBeInTheDocument();
    setLocationPermission('approximate');
    await settle();
    expect(screen.getByText('Always: true')).toBeInTheDocument();
    setLocationAlways(false);
    await settle();
    expect(screen.getByText('Always: false')).toBeInTheDocument();
    // Chosen in Settings, so asking shows no prompt.
    tap('Ask always');
    await settle();
    expect(locationPrompts()).toBe(0);
  });

  it('enters an area the phone is in as the watch starts, after asking, and leaves it as the phone does', async () => {
    setLocation(WESTMINSTER);
    await render(ShopArrival);
    await settle();
    expect(locationPrompts()).toBe(2);
    expect(screen.getByText('Always: true')).toBeInTheDocument();
    expect(screen.getByText('Events: enter')).toBeInTheDocument();
    // Still inside, about 110 meters north: nothing new.
    setLocation({ latitude: 51.5017, longitude: -0.1246 });
    setLocation(AWAY);
    await settle();
    expect(screen.getByText('Events: enter exit')).toBeInTheDocument();
    expect(screen.getByText('Ended: no')).toBeInTheDocument();
  });

  it('says nothing for a phone outside the area at the start, and enters as it comes in', async () => {
    setLocationPermission('precise');
    setLocationAlways(true);
    setLocation(AWAY);
    await render(ShopArrival);
    await settle();
    expect(screen.getByText('Events: none')).toBeInTheDocument();
    setLocation(AWAY);
    setLocation(WESTMINSTER);
    await settle();
    expect(screen.getByText('Events: enter')).toBeInTheDocument();
  });

  it('refuses an area without the location all the time', async () => {
    setLocationAlwaysAnswer(false);
    await render(ShopArrival);
    await settle();
    expect(screen.getByText('Ended: denied')).toBeInTheDocument();
  });

  it('refuses an area without the precise location', async () => {
    setLocationPermission('approximate');
    setLocationAlways(true);
    await render(ShopArrival);
    await settle();
    expect(screen.getByText('Ended: denied')).toBeInTheDocument();
  });

  it('refuses an area while Location is off, or the location is refused', async () => {
    setLocationEnabled(false);
    const { unmount } = await render(ShopArrival);
    await settle();
    expect(screen.getByText('Ended: off')).toBeInTheDocument();
    unmount();
    setLocationEnabled(true);
    setLocationAnswer('denied');
    await render(ShopArrival);
    await settle();
    expect(screen.getByText('Ended: denied')).toBeInTheDocument();
  });

  it.each([
    ['the location all the time is taken back', () => setLocationAlways(false)],
    [
      'only the approximate location is left',
      () => setLocationPermission('approximate'),
    ],
    ['the location is refused', () => setLocationPermission('denied')],
  ])('ends an area when %s', async (_, change) => {
    setLocationPermission('precise');
    setLocationAlways(true);
    await render(ShopArrival);
    await settle();
    expect(screen.getByText('Ended: no')).toBeInTheDocument();
    change();
    await settle();
    expect(screen.getByText('Ended: denied')).toBeInTheDocument();
  });

  it('ends an area when Location turns off', async () => {
    setLocationPermission('precise');
    setLocationAlways(true);
    await render(ShopArrival);
    await settle();
    setLocationEnabled(false);
    await settle();
    expect(screen.getByText('Ended: off')).toBeInTheDocument();
  });

  it('stops an area with its component', async () => {
    setLocationPermission('precise');
    setLocationAlways(true);
    const { unmount } = await render(ShopArrival);
    await settle();
    unmount();
    await settle();
    expect(() => setLocation(WESTMINSTER)).not.toThrow();
  });

  it('runs a background watch as any other', async () => {
    setLocationPermission('precise');
    setLocation(WESTMINSTER);
    await render(BackgroundRun);
    await settle();
    expect(screen.getByText('Points: 1')).toBeInTheDocument();
    setLocation(AWAY);
    await settle();
    expect(screen.getByText('Points: 2')).toBeInTheDocument();
  });

  it('needs the environment the setup file installs', () => {
    const env = (globalThis as any).lynxTestingEnv;
    (globalThis as any).lynxTestingEnv = undefined;
    try {
      expect(() => setLocation(null)).toThrow(
        "setLocation() needs the testing library's environment",
      );
    } finally {
      (globalThis as any).lynxTestingEnv = env;
    }
  });

  it('keeps the modules already on the background thread', () => {
    const globals: { NativeModules?: Record<string, unknown> } = {
      NativeModules: { Other: {} },
    };
    installGeolocationModule(globals);
    expect(Object.keys(globals.NativeModules!)).toEqual([
      'Other',
      'AngularLynxGeolocation',
    ]);
  });

  it('leaves the state of an app it replaced as it was', async () => {
    setLocationPermission('precise');
    await render(NearbyShops);
    await settle();
    const replaced = services.at(-1)!;
    await render(NearbyShops);
    await settle();

    setLocationPermission('approximate');
    await settle();

    expect(replaced.state()).toBe('precise');
    expect(services.at(-1)!.state()).toBe('approximate');
  });
});
