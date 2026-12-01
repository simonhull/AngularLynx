# Routing

## Setup

Routing is configured via `provideRouter(routes)` in app config:

```typescript
import { provideRouter } from '@blotch/angular-lynx';

export const appConfig: ApplicationConfig = {
  providers: [
    provideRouter(routes),
    // ...
  ],
};
```

This provides:

- `LynxLocationStrategy` — in-memory routing (Lynx has no browser History API or URL bar)
- `withRouterConfig({ resolveNavigationPromiseOnError: true })` — prevents background thread crashes from unhandled navigation errors

## Route Definitions

```typescript
import type { Routes } from '@angular/router';

export const routes: Routes = [
  // Always define a default redirect — empty path causes NavigationError which crashes the background thread
  { path: '', pathMatch: 'full', redirectTo: 'home' },
  { path: 'home', component: HomeComponent },
  // Lazy loading works
  {
    path: 'detail',
    loadComponent: () =>
      import('./detail/detail.component').then((m) => m.DetailComponent),
  },
];
```

## Navigation

Use Angular's own `routerLink` and `routerLinkActive` from `@angular/router`, on any element, `<a>` included (it renders as a `<text>`, which `RouterLink` doesn't take for a browser link):

```typescript
import { Component } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { LYNX_ELEMENTS } from '@blotch/angular-lynx';

@Component({
  imports: [LYNX_ELEMENTS, RouterOutlet, RouterLink, RouterLinkActive],
  template: `
    <view routerLink="/detail" routerLinkActive="bg-accent">
      <text>View Detail</text>
    </view>
    <router-outlet />
  `,
})
export class NavComponent {}
```

- `RouterLink` listens for `click`. The renderer delivers a Lynx tap to `click` listeners (as Lynx for Web maps them), so a tap navigates. A `(bindtap)` on the same element runs too: the renderer registers one native handler per event that runs every listener.
- `routerLinkActive` adds its classes as on the web, and `LYNX_ELEMENTS` (through `LynxRouterLinkActive`) adds `selected` to the element's `accessibility-traits` while the route is active, keeping the element's own traits (`button` becomes `button,selected`). Android reads a single trait and has no selected trait, so its traits are left alone there. Read the state with `#link="routerLinkActive"` and `link.isActive`.
- On a component's host, use `hostDirectives: [RouterLink, RouterLinkActive, LynxRouterLinkActive]`: host directives don't match selectors, so `LYNX_ELEMENTS` can't add `LynxRouterLinkActive` there.
- `LynxRouterLinkActive` finds `RouterLinkActive` through a token that `provideRouter()` from `@blotch/angular-lynx` provides, so `LYNX_ELEMENTS` doesn't pull the router into apps without routes.
- For tabs along the bottom of the screen, don't build them by hand: `npx @blotch/dolan add tab-bar` adds `<ui-tab-bar>` with `<ui-tab-bar-item route="/inbox" icon="inbox" label="Inbox" [badge]="unread()" />` items, built on these directives (`routerLinkActiveOptions` and `RouterLink`'s inputs pass through). Each `icon` names an icon of the copied set, which the app registers with `provideIcons({ inboxIcon })` (each icon's export is its name in camel case plus `Icon`, from `./components/ui/icon`) in its config's providers or a component's: only registered icons go into the app's scripts, and one drawn by a name nobody registered throws, naming the export to add. The same goes for `name` on `<ui-icon>` and `icon` on the dock's, menu's and toolbar's items; `provideAllIcons()` registers the whole set, for names that come from a server. Specs need them registered too: export the same `provideIcons()` from the `test` target's `providersFile` (see [build-configuration.md](build-configuration.md)), and `ng test` gives it to every `render()`. For the app's own mark, such as its logo, give an item `[svg]="markup"` instead of `icon`: `currentColor` in it takes the item's color for its state, so don't edit the copied component. It pads for the bottom safe area and marks the active tab `selected`. A tapped tab shows selected as it's tapped, before its screen is built, and screen readers hear it `selected` with it; if the navigation ends elsewhere (a guard says no or redirects, or it fails), the tab of the route the router shows is selected again. For the Liquid Glass form, `npx @blotch/dolan add dock` adds `<ui-dock>` with `<ui-dock-item>`s (the same inputs, marked from the tap the same way, as the capsule behind them slides to the one tapped), a `<ui-dock-action>` button and a `ui-dock-accessory` slot; `ui-dock-scroll` on a screen's `<scroll-view>` minimizes it as content scrolls down. With a `<ui-search-field>` in the dock too (`npx @blotch/dolan add search-field`), the action opens a search field across the bottom of the screen, as iOS 26 searches: a search tab with a `route`, or a field over the current screen without one (`UiDockState.searching`), rising above the keyboard.
- For a screen's top bar, `npx @blotch/dolan add navigation-bar` adds `<ui-navigation-bar title="Notes" largeTitle>` with `<ui-toolbar-item>`s and `<ui-toolbar-group>`s at its trailing end (or after the Back button with `leading`). Its Back button shows while `LynxLocationStrategy.canGoBack()` is true and calls `Location.back()`, so guards run; `backRoute="/notes"` covers a screen the app opened on, and `backButtonHidden` a tab's first screen. For a title that picks what the screen shows (an account, a calendar's month), `titleMenu` makes it a button with a chevron after it, in the bar and as the large title: open your own menu or sheet on `(titlePressed)`. Put `ui-bar-scroll` on the screen's `<scroll-view>`, or a long feed's `<list>`: the content starts below the bar, the large title scrolls with it, and content fades under glass bars. On a `<list>` the room for the bars and the large title are list items of their own around yours, keyed `ui-bar-scroll-top`, `ui-bar-scroll-large-title` and `ui-bar-scroll-bottom` (don't reuse those keys), and the list sends `scroll` about every frame unless you set `scroll-event-throttle`. An element marked `largeTitleAccessory` in that scroll view or list (an account's picture, a status) sits at the end of the large title's line and scrolls away with it. `npx @blotch/dolan add toolbar` adds `<ui-toolbar>` for actions along the bottom. The bars and `ui-bar-scroll` share a `UiBarState`: the root's, each `<lynx-stack-outlet>` screen's or `<lynx-tab-outlet>` tab's own (see below), or one a component provides (`providers: [UiBarState]`, for a sheet with its own bar). A bar of your own takes it with `injectBarState()`, not `inject(UiBarState)`.

Navigate from code with `Router` directly, also inside an event handler:

```typescript
goToDetail(): void {
  this.#router.navigateByUrl('/detail');
}
```

Angular's router builds the next screen after the handler returns. Changing the element tree inside a handler is safe anyway: measured on Lynx 4.1 (iOS, Android, web), handlers that create, remove and flush elements don't crash. Don't wrap navigation in `setTimeout`.

## Route Reuse

Leaving a route destroys its component, as on the web: `provideRouter` keeps Angular's own `RouteReuseStrategy`. To keep every visited route's component and state alive instead (no `ngOnDestroy`, nothing evicted), opt in:

```typescript
providers: [
  provideRouter(routes),
  { provide: RouteReuseStrategy, useClass: LynxRouteReuseStrategy },
];
```

It doesn't save native elements: a reattached route rebuilds them. Lynx 4.1 has no ~256-slot element pool limit (measured on iOS and Android).

## Router Outlet

`<router-outlet>` works as normal. Place it inside a sized container:

```html
<view style="height: 300px; overflow: hidden;">
  <router-outlet />
</view>
```

## Stack Navigation (slide screens in and out)

`<router-outlet>` swaps screens at once. `<lynx-stack-outlet>` (`LynxStackOutlet`, from `@blotch/angular-lynx`) is a `RouterOutlet` that moves between them as native apps do: a pushed screen slides in over the last one (iOS: from the right with the display's rounded corners, the screen under it sliding a third left and dimming; Android: Android's activity slide and fade), Back slides it away, and a finger dragging it to the right takes it back (from the left edge, or anywhere that doesn't scroll sideways itself). Use it in place of `<router-outlet>`:

```typescript
import { LYNX_ELEMENTS, LynxStackOutlet } from '@blotch/angular-lynx';

@Component({
  imports: [LYNX_ELEMENTS, LynxStackOutlet],
  template: `<view class="bg-background flex h-full flex-col"
    ><lynx-stack-outlet
  /></view>`,
})
export class App {}
```

- Same inputs, outputs and behavior as `<router-outlet>` otherwise (`name`, `routerOutletData`, child routes, guards, `withComponentInputBinding()`). Going back, by a swipe too, navigates through the router, so `canDeactivate` runs; a refused swipe slides the screen back.
- The screens under the top one stay alive (their state and scroll position too). A component on one injects `LynxStackPage` and reads `active()` to pause work while it's covered. A kept screen's `ActivatedRoute` follows the route the router activates when the app comes back to it.
- The stack follows the URL: a deeper URL (`/notes/3` from `/notes`) pushes; a URL already in the stack pops back to it (Back, Android's back button, a swipe, or a `routerLink` to it, which takes `LynxLocationStrategy`'s history back with the stack rather than adding an entry: going back from there goes to the screen under it, and back on the stack's first screen `canGoBack()` is false); a URL the top one's is under slides in from behind; a URL at the same depth (`/settings` from `/home`, a tab bar) swaps at once; `replaceUrl: true` swaps the top screen at once. Override with the navigation's `info`, typed `StackNavigationInfo`: `[info]="{ stack: 'push' }"` on a `routerLink`, or `router.navigate(cmds, { info: { stack: 'root' } })` (`'push'`, `'pop'`, `'root'`).
- `animation="ios" | "material" | "none"` (default: Material on Android, iOS elsewhere, the web preview included); `'none'` swaps at once and turns the swipe off. `[swipeBack]="false"` turns only the swipe off. Reduce Motion makes a push or a pop cross-fade.
- In the Android app `ng build --platform android` makes, Android's predictive back gesture (from either edge, on Android 14 and later; on Android 13 the screen pops once the gesture ends) moves the top screen with the finger, as a drag in the app does, then goes back as the finger lets go or brings the screen back if the gesture is canceled. Only the stack the gesture goes back in follows (the innermost one whose top screen is the history's current entry), and nothing follows while a `LynxBackButton.on()` handler or an `<overlay>` takes back. `[swipeBack]="false"` doesn't turn it off; `animation="none"` does.
- A moving screen rounds only the corners in a corner of the screen (the LynxView): nested under an app bar or over a tab bar, its corners there stay square. Don't round the frames yourself.
- Each screen sits in a frame drawn on `var(--background, #ffffff)`, so the screen under it doesn't show through; `pageClass="bg-card"` styles the frames instead. The outlet fills its parent (`flex: 1`).
- A screen pushed over a stack's first screen takes the app's bottom bar away (`hidesBottomBarWhenPushed`, as Material does with its navigation bar), and it comes back as the screen goes. `@blotch/ui`'s `<ui-tab-bar>` and `<ui-dock>` do this by themselves: put a `<lynx-stack-outlet>` in each tab's component (the tab's route has children: `''` for its first screen, `':id'` for one it pushes), with the bar beside the app's `<lynx-tab-outlet>` (or `<router-outlet>`). On iOS the covered screen carries the bar (it's moved into that screen, as UIKit moves its tab bar), so the pushed screen slides over it with its rounded corner and shadow; on Android it slides down; it follows a swipe-back finger, and is hidden from screen readers and taps while away. A route says otherwise with `data: { bottomBar: 'visible' }` (keep it on a pushed screen) or `'hidden'` (take it from a first screen); `hideBottomBar="never"` on the outlet keeps it on every screen whose route doesn't say.
- A bar of your own gets carried the same way with `hostDirectives: [LynxStackBottomBar]` on its component: inject the directive and move the bar with its `progress()` and `motion()` (as below), which are `0` and still while a screen carries it (`carried()`), and hide it from screen readers and taps while `hidden()`. A screen carries it absolutely along its bottom and across its width, so the stack should reach the screen's bottom (a tab bar under the stack drops out of the layout while it's carried; a comment keeps its place). Only iOS motion carries it, and a popped screen doesn't, so the bar slides away by `progress` there.
- A bar can also read `LynxStackChrome` (root-injectable) directly, and slide away on its own: `bottomBarHidden()` (should be away; flips as a push or pop starts, not mid-drag), `bottomBarProgress()` (0 shown to 1 gone; follows a drag move by move, and jumps to the end value as a push or pop starts) and `bottomBarMotion()` (`{ animation, duration, easing, coveredX }`: use `transform ${duration}ms ${easing}` as the bar's CSS `transition` while `duration > 0`). Only the stack the app shows counts (a tab the router left doesn't), the innermost of nested stacks decides, and injected on a stack's screen it follows only the stacks on that screen. A screen that pads its end for a floating bar can drop it while `inject(LynxStackPage, { optional: true })?.bottomBarHidden()` is true; unlike the chrome's, it doesn't change while the screen is covered.
- Angular still reuses a component when only the params change (`/notes/1` to `/notes/2`): that updates in place, it doesn't push.
- A touch that starts on something that drags sideways itself swipes back only from the left edge: a horizontal `<scroll-view>` or `<list>`, a `<viewpager>` or `<swiper>`, or an element (or its ancestor) whose `consume-slide-event` keeps rightward slides, a range that holds `0` (`[[-180, 180]]`, or `[[-45, 45], …]`). So a rightward drag of your own (a `PanGesture` on a row, a picture panned while it's zoomed in) needs `consume-slide-event`; bind it only while the element drags (`[consume-slide-event]="zoomed() ? [[-180, 180]] : []"`) to keep the swipe from anywhere the rest of the time. `[swipeBack]="false"` turns the swipe off altogether.
- In Lynx Explorer, a drag from the left edge goes to Explorer's own Back, not the app: swipe from inside the screen there. Apps built with `ng build --platform` have no such gesture.

## Tab Navigation (keep each tab alive)

With `<router-outlet>` beside a tab bar or dock, each tab switch destroys the tab left and builds the next from scratch, native views included (a `<canvas>` sets up WebGL again, a `<webview>` reloads). `<lynx-tab-outlet>` (`LynxTabOutlet`, from `@blotch/angular-lynx`) is a `RouterOutlet` that keeps each tab once shown, as `UITabBarController` and Material's navigation bar do. Use it in place of `<router-outlet>`; each route under it is a tab:

```typescript
import { LYNX_ELEMENTS, LynxTabOutlet } from '@blotch/angular-lynx';
import { UiDock, UiDockItem } from './components/ui/dock';

@Component({
  imports: [LYNX_ELEMENTS, LynxTabOutlet, UiDock, UiDockItem],
  template: `<view class="bg-background flex h-full flex-col">
    <lynx-tab-outlet />
    <ui-dock>
      <ui-dock-item route="/home" icon="home" label="Home" />
      <ui-dock-item route="/library" icon="music" label="Library" />
    </ui-dock>
  </view>`,
})
export class App {}
```

- A tab left is hidden (`visibility: hidden` and moved out of the outlet, which clips it; not `display: none`, which resizes everything in it to 0×0 on Lynx), not destroyed: coming back shows it as it was, scroll positions, the screens of its `<lynx-stack-outlet>`, and native views included, building nothing. Its components keep running: inject `LynxTabPage` (`{ optional: true }`) and read `active()` to pause frames or polling while it's hidden. A stack's screens in a hidden tab have `LynxStackPage.active()` false too.
- A navigation to a hidden tab's own URL and nothing more (`/library`, what its tab item links to) goes where the tab was left (`/library/3`), through a guard the outlet adds to the router's copy of each tab's route (it shows in `router.config`; the app's `Routes` objects aren't changed), so `await router.navigateByUrl('/library')` resolves `true` at `/library/3`. From the tab itself, the same link pops its stack to the first screen, as re-tapping the selected tab does. Back and Forward, a deeper URL, a query, other params (`/item/3` for a tab left at `/item/2`) and `info: { stack: 'root' }` go where they say.
- A tab's stack comes back with its screens' entries put back in `LynxLocationStrategy`'s history before the current one, so Back, Android's back button and a swipe pop the stack before going to the tab before.
- A lazy tab can be a route with only `loadChildren` (`{ path: 'library', loadChildren: () => import('./library/routes') }`) whose loaded routes start with the tab's component on `''` (`[{ path: '', component: LibraryStack, children: [...] }]`): the outlet treats that route as the tab, so `keep`, `prebuild` and its `keepAlive`/`prebuild` data name it `library`. The route doesn't need a `loadComponent` of its own.
- Every tab shown is kept. `data: { keepAlive: false }` on a route destroys its tab when it's hidden (`true` keeps it whatever `keep` says); `[keep]="['home', 'library']"` keeps only the tabs whose route paths it lists. Leaving the outlet's route (signing out) destroys every tab.
- The first tap on a tab waits for it to be built. Meanwhile the outlet keeps the tab left on screen, and shows the new one once change detection has drawn it, so the screen goes from one to the other in a frame, and `<ui-tab-bar>` and `<ui-dock>` mark the item tapped at once. A bar of your own does that by showing the item selected from its tap and calling `ApplicationRef.tick()` in the tap handler: `RouterLink` starts the navigation in its own tap listener, the router builds the tab once the tap's listeners have run, and the apps `ng build --platform` makes draw a flush while Angular's thread goes on working. `[prebuild]="['library', 'profile']"` (or `data: { prebuild: true }` on a tab's route, which wins over the list either way) builds those tabs ahead, once the first tab is drawn, one per task between frames: hidden, as a tab left is, with the screens their URL leads to (a stack's first screen) and their guards and resolvers run, `LynxTabPage.active()` false, and the router's URL, history and `routerLinkActive` untouched. The first tap then shows it as a return does; a tap while it's being built builds it once. It builds the routes beside the tab shown that have a path without a parameter and a component, or children starting with one on `''`; tabs the outlet doesn't keep and paths with a parameter (`item/:id`) aren't built ahead, and in development it warns (`console.warn`) of each tab it's asked for and can't build. Its elements get no `binduiappear` until it's shown (they're off screen), so make what the tab shows first without waiting for appear, and expect the routes above the tab to run their guards and resolvers again.
- Only `<lynx-stack-outlet>` and `<lynx-tab-outlet>` inside a tab keep their screens: a plain `<router-outlet>` in a tab rebuilds its screen when the tab comes back, because the router leaves its route as the tab hides. A `<lynx-stack-outlet>` on a screen covered by another stack's pushed screen keeps its screens the same way.
- With a `RouteReuseStrategy` that detaches a tab route, the outlet hands the tab over as `<router-outlet>` does, and its native views go.

## Shortcuts (Siri and the app icon)

A shortcut is something the app does that the person asks for from outside it. List them in the `build` target's options in `angular.json`, and `ng build --platform` builds them into the app: on iOS (16+) as App Shortcuts, which Siri runs on hearing a phrase and Spotlight and the Shortcuts app list; on Android in the menu a long press on the app's icon opens. The phone brings the app to the front, starting it if it has to.

```json
"shortcuts": [
  {
    "id": "refresh",
    "title": "Refresh postcards",
    "phrases": ["Refresh {appName}", "Reload {appName}"],
    "symbol": "arrow.clockwise"
  },
  { "id": "stamps", "title": "Show stamps", "route": "/stamps" }
]
```

- **`id`** (required): what the code knows it by. Letters, digits, `-` and `_`, starting with a letter. **`title`** (required): the name the phone lists it under.
- **`phrases`** (iOS): what the person says to Siri. Each must contain `{appName}` (Siri only listens for phrases that name the app, as `appName` has it). Default: `"<title> in {appName}"`.
- **`route`**: the path the router navigates to when the shortcut runs. `provideRouter()` from `@blotch/angular-lynx` does it, from open or closed, with no code.
- **`symbol`** (iOS): an SF Symbol's name. Android draws the app's icon.
- Up to 10 (iOS's limit). Android launchers show about four, the first ones.

For anything but opening a screen, handle the `id`:

```typescript
import { LYNX_ELEMENTS, LynxShortcuts } from '@blotch/angular-lynx';

export class Postcards {
  readonly postcards = resource({ loader: () => loadPostcards() });

  constructor() {
    inject(LynxShortcuts).on('refresh', () => this.postcards.reload());
  }
}
```

- `on(id, handler)` in a constructor removes the handler when the component is destroyed (or pass `{ injector }`); it returns a function that removes it sooner. The handler gets `{ id, route? }`.
- A shortcut that ran before any handler for its `id` existed (the one that started the app, or one for a screen the person isn't on) waits for the first handler registered for it. To handle one wherever the person is, register it in the root component.
- A shortcut with a `route` and handlers navigates first, then calls them.
- **Only `--platform` apps** (`ng build` or `ng serve`) have shortcuts: in Lynx Explorer and the web preview none ever runs, so keep another way to do the same thing. Rebuild the app after changing `shortcuts`.
- **Not supported:** input from what was said ("show stamps from Japan"), running without opening the app, phrases in more than one language, voice on Android.
- **Specs:** `runShortcut('refresh')` from the testing library runs one (`runShortcut('stamps', { route: '/stamps' })` for one with a route, since a spec doesn't read angular.json); `await waitForUpdate()` before checking.

## Deep links (links that open the app)

`deepLinkSchemes` in the `build` target's options in `angular.json` registers URL schemes with the phone (`ng build --platform` writes them into Info.plist and the Android manifest; rebuild after changing them):

```json
"deepLinkSchemes": ["tickets"]
```

`provideRouter()` from `@blotch/angular-lynx` then navigates to each link's route, with no code, as Expo Router does:

- **The route** is everything after `scheme://`, the first part too, with the query and fragment: `tickets://events/42?seat=B12` and `tickets:///events/42?seat=B12` go to `/events/42?seat=B12`, `tickets://` to `/`. For an `https://` link the route starts after the host. `withComponentInputBinding()` hands the route's params and query to `input()`s.
- **A link that starts the app** is the router's first route (the history starts there, so nothing is under it and back leaves the app). If no route matches it, the app starts at `/` and `console.warn`s; add a `**` route to catch these.
- **A link while the app is open** (front or background) navigates there from the current screen; back returns. One no route matches leaves the app where it is. Guards and redirects run as for any navigation.
- **`provideDeepLinkRoute(({ url, route, initial }) => ...)`** changes where a link leads: return another route, or `null` to stay put (at launch, `/`). Use it for links the app handles itself:

```typescript
providers: [
  provideRouter(routes),
  provideDeepLinkRoute(({ url, route }) =>
    url.startsWith('tickets://invite') ? null : route,
  ),
],
```

- **The URL itself** comes from `LynxLinking` (React Native's `Linking.getInitialURL()` and `url` event): `getInitialURL()` returns the link that started the app or `null`, synchronously, and the same for the whole run; `onURL(url => ...)` hears each later link (not the launching one), returns a remover, and goes with the component or service whose constructor registered it (or pass `{ injector }`). Links that arrived while the app was starting wait for the first handler. Both work without the router.
- **Only `--platform` apps** (`ng build` or `ng serve`) get links: in Lynx Explorer and the web preview `getInitialURL()` is `null` and nothing arrives. Try them with the app both closed and open.
- **Your site's https links** (Universal Links, Android App Links): list its domains in `appLinkDomains` (`["tickets.example.com"]`, or `*.example.com` for the subdomains), and `https://tickets.example.com/events/42` opens the app on `/events/42` the same way. The build writes the file each domain has to serve, `dist/ios/.well-known/apple-app-site-association` (from `ios.teamId`, which must be a paid team: a free Personal Team can't sign Associated Domains) and `dist/android/.well-known/assetlinks.json` (with the fingerprint of the certificate that signed the APK; add Google Play's app signing key for a store install). Serve them at that path on each domain, as `application/json`, with no redirect. Every path opens the app: send ones it shouldn't handle back out with `provideDeepLinkRoute()` returning `null` and `LynxLinking.openURL()`.
- **Specs:** `render(App, { providers: [provideRouter(routes)], initialURL: 'tickets://events/42' })` starts the app from a link, which `getInitialURL()` returns and the router starts at (an unknown route starts at `/`). `openLink('tickets://events/42')` from the testing library sends a link as one arriving while the app is open. `await waitForUpdate()` before checking.

## Key Differences from Web Routing

- **No URL bar** — users can't type URLs. All navigation goes through `routerLink` or the `Router`, or a [deep link](#deep-links-links-that-open-the-app) that opens the app.
- **No browser back button** — use `Location.back()`. In the Android app `ng build --platform android` makes, the system back button goes back a screen through the router (and leaves the app from the first one).
- **Back closes what's open on top first.** An `<overlay>` gets Android's back as `(bindrequestclose)`: close it there (`@blotch/ui`'s sheets, dialogs, drawers and alert dialogs do; an alert dialog runs its `cancel` action, unless `[cancelable]="false"`). Anything else back should close, such as a `position: fixed` panel or a search mode, registers a handler with `LynxBackButton` while it's open; the last registered gets each press, ahead of the router, and back stays the app's while one is registered, even on the first screen. `on()` returns a remover and goes with the injection context that called it (or pass `{ injector }`):

```typescript
const backButton = inject(LynxBackButton);
effect((onCleanup) => {
  if (this.searching())
    onCleanup(backButton.on(() => this.searching.set(false)));
});
```

- **Specs:** `pressBackButton()` from the testing library presses back as Android does and returns whether the app took it (`false`: Android would have left the app); `await waitForUpdate()` before checking. For an overlay, `fireEvent.requestclose(overlay)`.
- **In-memory only** — the URL state exists only in `LynxLocationStrategy`'s internal signal. There's no `window.location` or `history.pushState`.
