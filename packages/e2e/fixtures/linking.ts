import {
  Component,
  effect,
  inject,
  signal,
  untracked,
  type OnInit,
} from '@angular/core';
import {
  LYNX_ELEMENTS,
  LynxAppState,
  LynxGeolocation,
  LynxLinking,
  LynxTracking,
  LynxWifi,
  WifiError,
  type GeolocationError,
  type LinkingError,
} from '@blotch/angular-lynx';

/** A scheme no app declares or handles, for canOpenURL's "no". */
const UNDECLARED_URL = 'angularlynx-e2e-undeclared://x';

/**
 * E2E fixture for LynxLinking (issue #304), loaded through `loadComponent`
 * like lazy-route.ts and opened from the canvas page, which has room for a
 * link.
 *
 * "Can open" shows canOpenURL() for an https URL, then for a scheme nobody
 * declares: "yes/no" in the app's own builds means the shell's module
 * answered, and that the https query the generator writes into Info.plist's
 * LSApplicationQueriesSchemes and the manifest's <queries> reached the build
 * (without it, iOS and Android 11+ answer no). The web preview says
 * "yes/yes", since a browser can't tell, and Lynx Explorer "no/no".
 *
 * "Open sheet" opens a page with openInApp(): "Sheet: open" while it's open,
 * "Sheet: closed" once the person is back, or why it failed.
 *
 * "Returns" counts the times LynxAppState saw the app come back to the front
 * from the background (issue #577): the shells send its state in the global
 * props as the scene or activity moves. Only from the background: a tap
 * near the bottom of a small Android screen can start the system's app-switcher
 * gesture, which makes the app inactive for a moment without leaving it. It's
 * on this page because only the app's own builds open it: Lynx Explorer sends
 * no state, so it would stay at 0. *
 * "Tracking" asks whether the app may track the person with LynxTracking
 * (issue #935), which the app has because the harness asks for
 * `permissions.tracking`, and shows the answer. On iOS it's App Tracking
 * Transparency's prompt; Android has none, and answers from Google Play
 * services: `authorized`, or `denied` once the person opted out. Lynx
 * Explorer has no module: `unsupported`. It's on this page because the
 * storage page fills the Android emulator's screen: a line more there pushed
 * its Biometrics row off it.
 *
 * "Wi-Fi" reads the phone's network with LynxWifi (issue #923), which the
 * app has because the harness turns on angular.json's `wifi`: the network's
 * name, `none` off Wi-Fi, or the error's code. A host without the module
 * answers `unavailable`.
 *
 * "Settings", beside "Tracking", opens the app's own page in the phone's
 * Settings with openAppSettings() (issue #1054): "opened" once the shell's
 * module has handed it over, or the error's code. app-settings.yaml checks
 * the page shows and the app comes back. Lynx Explorer has no module:
 * `unavailable`.
 *
 * "Location", beside "Returns" on a row of its own, since the page's lines
 * fill the Android emulator's screen, finds the phone once with
 * LynxGeolocation (issue #916), which
 * the app has because the harness asks for `permissions.location`, and shows
 * where it is to two decimals, or why it couldn't. geolocation.yaml puts the
 * simulator or the emulator at a known place first, and answers the prompt.
 * Lynx Explorer has no module: `unavailable`.
 */
@Component({
  selector: 'app-linking',
  imports: [LYNX_ELEMENTS],
  template: `
    <view
      style="display: flex; flex-direction: row; align-items: center; margin-top: 16px;"
    >
      <text flatten="false">Can open: {{ canOpen() }}</text>
      <view
        [flatten]="false"
        [accessibility-element]="true"
        accessibility-label="Open sheet"
        accessibility-traits="button"
        style="margin-left: 16px; padding: 12px; background-color: #e0e0e0;"
        (bindtap)="openSheet()"
      >
        <text>Open sheet</text>
      </view>
    </view>
    <text flatten="false" style="margin-top: 8px;">Sheet: {{ sheet() }}</text>
    <view style="display: flex; flex-direction: row; margin-top: 8px;">
      <text flatten="false">Returns: {{ returns() }}</text>
      <text
        flatten="false"
        style="margin-left: 16px; flex: 1;"
        (bindtap)="findPhone()"
        >Location: {{ location() }}</text
      >
    </view>
    <view style="display: flex; flex-direction: row; margin-top: 8px;">
      <text flatten="false" (bindtap)="requestTracking()"
        >Tracking: {{ tracking() }}</text
      >
      <text
        flatten="false"
        style="margin-left: 16px; flex: 1;"
        (bindtap)="openSettings()"
        >Settings: {{ settings() }}</text
      >
    </view>
    <text flatten="false" style="margin-top: 8px;" (bindtap)="readWifi()"
      >Wi-Fi: {{ wifi() }}</text
    >
  `,
})
export class LinkingRoute implements OnInit {
  readonly #linking = inject(LynxLinking);
  readonly canOpen = signal('…');
  readonly sheet = signal('none');
  readonly returns = signal(0);
  readonly #tracking = inject(LynxTracking);
  readonly tracking = signal('tap');
  readonly #wifi = inject(LynxWifi);
  readonly wifi = signal('tap');
  readonly #geolocation = inject(LynxGeolocation);
  readonly location = signal('tap');
  readonly settings = signal('tap');

  constructor() {
    const appState = inject(LynxAppState);
    let wentAway = false;
    effect(() => {
      const state = appState.state();
      if (state === 'background') wentAway = true;
      if (state === 'active' && wentAway) {
        wentAway = false;
        untracked(() => this.returns.update((n) => n + 1));
      }
    });
  }

  ngOnInit(): void {
    Promise.all([
      this.#linking.canOpenURL('https://example.com'),
      this.#linking.canOpenURL(UNDECLARED_URL),
    ]).then(
      (answers) =>
        this.canOpen.set(answers.map((can) => (can ? 'yes' : 'no')).join('/')),
      (error: Error) => this.canOpen.set(error.message),
    );
  }

  requestTracking(): void {
    this.tracking.set('…');
    void this.#tracking
      .requestPermission()
      .then((status) => this.tracking.set(status));
  }

  readWifi(): void {
    this.wifi.set('…');
    this.#wifi.currentNetwork().then(
      (network) => this.wifi.set(network?.ssid ?? 'none'),
      (error: unknown) =>
        this.wifi.set(error instanceof WifiError ? error.code : 'error'),
    );
  }

  findPhone(): void {
    this.location.set('…');
    // Longer than the default: a simulator's first fix after its location
    // is set can take several seconds. A simulator or an emulator given a
    // location hands over one fix, stamped when the location was set, and
    // no newer one while it stays put, so the default maximumAge of 0 would
    // wait for a fix that never comes. The flow sets it moments before.
    this.#geolocation
      .getCurrentPosition({ timeout: 30_000, maximumAge: 120_000 })
      .then(
        ({ latitude, longitude }) =>
          this.location.set(`${latitude.toFixed(2)}, ${longitude.toFixed(2)}`),
        (error: GeolocationError) => this.location.set(error.code),
      );
  }

  openSettings(): void {
    this.settings.set('…');
    this.#linking.openAppSettings().then(
      () => this.settings.set('opened'),
      (error: LinkingError) => this.settings.set(error.code),
    );
  }

  openSheet(): void {
    this.sheet.set('open');
    this.#linking.openInApp('https://example.com').then(
      () => this.sheet.set('closed'),
      (error: Error) => this.sheet.set(error.message),
    );
  }
}
