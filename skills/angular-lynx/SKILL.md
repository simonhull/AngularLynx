---
name: angular-lynx
description: >-
  Build Angular applications for the Lynx native runtime. Use when creating Lynx
  components, using Lynx elements (view, text, image, scroll-view, list),
  handling Lynx events (bindtap, catchtap, bindinput), configuring
  bootstrapApplication, provideRenderer, provideRouter, debugging
  on-device errors, working with Lynx CSS differences, or building and testing
  with the Angular CLI (ng build, ng serve, ng test), pluginAngularLynx and
  rspeedy.
license: MIT
metadata:
  author: Blotch Smart Frames
  version: '0.1'
---

# AngularLynx Development

Build Angular apps that render natively on mobile via the Lynx runtime. Uses Angular's Renderer2 to map component templates to Lynx native elements (`view`, `text`, `image`, etc.) instead of browser DOM. Requires zoneless change detection — Zone.js is not available in Lynx.

## Critical Rules

These prevent crashes and silent failures. Violating any will break your app on-device.

1. **Bind `(click)` for a tap, and Lynx names for the rest.** `(click)` runs on a tap and bubbles as on the web (it's what makes Angular's `routerLink` work), and `$event.stopPropagation()` stops it; Lynx's own `(bindtap)` is the same event, and `(catchtap)` stops it with no code. Pointer events (`(pointerdown)`, `(pointermove)`…) and the hover mouse events (`(mouseenter)`, `(mouseover)`…) come from touches. DOM names Lynx also sends (`(input)`, `(focus)`, `(blur)`, `(scroll)`, `(load)`, `(error)`, touch, animation and transition events) listen as `bind` does, and `(keyup.enter)` runs on the return key; any other DOM event name, such as `(mousedown)` or `(keydown)`, is silently ignored. Handlers can do anything they would on the web, navigation included: no `setTimeout` needed.

2. **Put visible text inside `<text>`.** Lynx has no text nodes — only `<text>` elements display characters. Raw text straight in a `<view>` (or a `<div>`, `<li>` or component host) is drawn in an anonymous `<text>`, with the HTML inline tags beside it on one line, and inherits text styles through CSS variables the build adds. HTML text tags (`<p>`, `<span>`, `<h1>`, `<a>`, `<button>`, `<label>`…) render as `<text>` and inherit too. A `<text>` written as a Lynx element inherits only `font-size` (the build has Lynx inherit it), and a nested one also takes the outer `<text>`'s `color` and `font-family`: set its other text styles on it.

3. **`scroll-view` requires an explicit height.** Without `height: 100vh` or a flex constraint, scroll-view expands to fit content and never scrolls.

4. **Use `provideZonelessChangeDetection()`.** Zone.js crashes in the Lynx runtime. Zoneless change detection is mandatory.

5. **Import `LYNX_ELEMENTS` in components.** Without the element directives, `ng build` still accepts Lynx elements and their declared attributes, but types none of them, and `ng test` and the editor reject them. `ng build` warns about a component left out of `imports` or a mistyped input (NG8001, NG8002); the `elementChecks` build option makes those errors.

## Bootstrap & Project Setup

How to create and configure an AngularLynx application. Covers `bootstrapApplication()`, `provideRenderer()`, `provideRouter()`, app config, and the builders `ng add` sets up in `angular.json`.

Read [bootstrap-and-setup.md](references/bootstrap-and-setup.md)

## Lynx Elements

All available native elements: `view`, `text`, `image`, `scroll-view`, `list`, `list-item`, `input`, `textarea`, `overlay`, `blur-view`, `frame`, `svg`, `canvas`, `apple-sign-in-button`, `block`, `raw-text`. Includes attributes, the `LYNX_ELEMENTS` import, setting a field's text with `[value]` and calling UI methods with `invoke()`, which controls bind to Signal Forms, reactive forms and `ngModel` (touched, number fields, `maxLength`, `focusBoundControl()`), the `page` root element, the HTML tags that render as Lynx elements (`<div>` as `<view>`, `<p>` as `<text>`, `<img>` as `<image>`), and drawing in a `<canvas>`: 2D, and 3D with WebGL2, three.js and angular-three.

Read [lynx-elements.md](references/lynx-elements.md)

## Events & Interactions

The `bind`/`catch`/`capture-bind`/`capture-catch` prefix system, and `global-bind` for touches anywhere. Event types: `tap`, `longpress`, `input`, `scroll`, `load`, `animationend`, `layoutchange`, `uiappear`. Elements coming into view with `[lynxExposure]`, `IntersectionObserver` and `LynxGlobalExposure`. `(click)` as an alias for tap, the DOM names Lynx also sends (`(input)`, `(keyup.enter)`…) and `$event.target.value`, pointer events made from touches, `document:`/`window:`/`body:` listeners and `window.innerWidth`, several handlers on one element. Touch coordinates on each platform, drags, and gestures (`[lynxGesture]` with pan, tap, long press and fling) and how they compete. Angular template syntax: `(bindtap)="handler($event)"`, and the typed `$event` (`LynxEvent<Detail>` and each event's detail type) that replaces casting to `Event` or `CustomEvent`.

Read [events-and-interactions.md](references/events-and-interactions.md)

## Styling & CSS

Lynx uses a subset of CSS with different defaults. Default display is `linear` (not `block`), and `display: block` becomes `linear`. No CSS inheritance (except `font-size`, which the build has Lynx inherit, nested `<text>`, CSS variables, and HTML text tags and loose text, which inherit through variables the build adds). `@media` matches the page's size (Tailwind's `md:` works; `dark:` is turned into `page.dark` rules), but a `display` in one is unreliable. No `::before`/`::after`, `:hover`, or `:focus`. The `rpx` responsive unit, and `LynxViewport`, the page's size as signals that follow a fold, a rotation or split screen. Component styles are scoped as in Angular (`ViewEncapsulation.Emulated`), and type selectors match component hosts (`app-card { … }`). CSS variables from `[style.--x]` bindings, and dark mode and Android's wallpaper colors with `LynxTheme`. Safe-area padding with `env(safe-area-inset-*)`, and the edge-to-edge layout of the apps `ng build --platform` makes.

Read [styling-and-css.md](references/styling-and-css.md)

## Routing

In-memory routing (no browser History API). `provideRouter(routes)` sets up `LynxLocationStrategy`. Leaving a route destroys it, as on the web; `LynxRouteReuseStrategy` is an opt-in that keeps route views alive. `<lynx-stack-outlet>` replaces `<router-outlet>` to slide screens in and out as iOS and Android do, with a swipe back that Android's predictive back gesture drives too, keeping the screens under the top one alive, and takes the tab bar or dock away from pushed screens (`LynxStackChrome`; on iOS the covered screen carries the bar, `LynxStackBottomBar`). `<lynx-tab-outlet>` replaces it beside a tab bar or dock to keep each tab, native views and stack included, while another is shown (`LynxTabPage.active()`), builds the tabs `prebuild` names before they're first shown, and takes a tab's item back where the tab was left. Lazy-loaded routes with `loadComponent`. Angular's own `routerLink` and `routerLinkActive` work on any element, and the active link gets the `selected` accessibility trait. Android's back button goes back a screen, after closing what's open on top: an `<overlay>`'s `(bindrequestclose)`, or a handler registered with `LynxBackButton.on()`. `shortcuts` in angular.json puts the app's actions in Siri, Spotlight and the Shortcuts app on iOS and in the app icon's menu on Android: one with a `route` opens that screen, and `LynxShortcuts.on(id, handler)` handles the rest. `deepLinkSchemes` in angular.json makes `tickets://events/42` open the app, and `appLinkDomains` does the same for the site's `https://` links, and the router goes to `/events/42`, at launch and while it's open (`provideDeepLinkRoute()` redirects; `LynxLinking.getInitialURL()`/`onURL()` give the URL).

Read [routing.md](references/routing.md)

## Signals & State

All state via `signal()`, `computed()`, `linkedSignal()`. No RxJS required for state management. Zoneless change detection propagates signal changes automatically. `effect()` for side effects.

Read [signals-and-state.md](references/signals-and-state.md)

## Animations

Four approaches: CSS `transition`, CSS `@keyframes`, JS `element.animate()`, and Angular's `animate.enter`/`animate.leave` (class form needs its timing in a plain CSS rule; function form with `animationComplete()`; `provideAnimateEnterLeaveDisabled()` opts out). The animate API is main-thread only. Supported easing functions and the property whitelist. Animation events: `bindanimationend`, `bindtransitionend`. Frame rate: Lynx works out every frame on the main thread, beside Angular, so animate `transform` and `opacity`, drive drags from code rather than signals, and judge smoothness on a phone; iPhone apps animate at up to 120 fps (`preferredFps`), Core Animation's transitions and touch-driven drags too. `enable-new-animator="false"` hands an element's transitions to Core Animation (and Android's animators), which keeps them moving while Angular works, as `<lynx-stack-outlet>` and `ui-bottom-sheet` do; `animate()` then does nothing on it, and `afterFrame()` starts one after a busy turn without losing its first frames.

Read [animations.md](references/animations.md)

## List Virtualization

`<list>` and `<list-item>` for virtualized lists. Requires `item-key` attribute. `@for` builds every item up front; in a `<list recycle>`, or with `*lynxListFor`, an item is built only when the list asks for it and reuses the views of items scrolled away (keys from `trackBy`, layout from `itemAttributes`, what a reused view keeps, and what makes a row cheap to check). Use `list-type="flow"` for waterfall/masonry layouts. Scrolling from code (`scrollToPosition` takes `position`), and a chat's list: loading older items above while keeping the person's place, and opening at the end.

Read [list-virtualization.md](references/list-virtualization.md)

## Debugging

No console panel on the phone: `console.*` works but goes to Lynx's log (Lynx DevTool, `adb logcat`). `LynxLogger` sends logs to the dev server. `globalThis.__lynxLastError` captures uncaught errors. Render errors on screen with `<text>` elements.

Read [debugging.md](references/debugging.md)

## Threading Model

Lynx runs on two threads: main thread (native UI rendering, PrimJS ES2019) and background thread (background-only APIs). The Angular app runs on the main thread only; the background thread loads only the files that define `backgroundFn()`s or `MainThreadRef`s at top level. `__MAIN_THREAD__` global flag for branching. `NativeModules` only available on background thread: use `LynxNativeModule`, which relays, or a `backgroundFn()`. In the apps `ng build --platform` makes, the main thread isn't the phone's UI thread, so a busy app doesn't freeze native scrolling; Lynx Explorer runs it on the UI thread.

A library shared with a web app extends `@blotch/angular-lynx/tsconfig.shared.json`, which types it against the main thread's globals instead of the DOM.

Read [threading-model.md](references/threading-model.md)

## HTTP Requests

`provideHttpClient()`, `HttpClient`, `httpResource` and `fetch()` work on the main thread: the runtime relays each request to the background thread's `fetch`. URLs must be absolute, except a file the app bundles in an `ng build --platform` app; no `FormData` bodies; `Blob` bodies go with their type. A response streams (`response.body` chunks, `reportProgress` / `httpResource` progress as it arrives, `EventSource`) only when the request asks for it when sent, or with `provideFetchStreaming('always')`, or a predicate such as `provideFetchStreaming((request) => request.url.startsWith('https://llm.example.com/'))` for the requests it returns `true` for, in the app's providers. OAuth sign-in through a web page with `LynxWebAuthSession`; photos from the phone's picker, or its camera with `source: 'camera'` (opt-in with `permissions.camera`), as a `Blob` with `LynxImagePicker`; documents picked, and files saved where the person chooses, with `LynxFilePicker` (needs `"filePicker": true` in angular.json); the share sheet (files, text, links, Save Image) with `LynxShare`; recording audio from the microphone with `LynxAudioRecorder` (needs `permissions.microphone` in angular.json; see [lynx-gotchas.md](references/lynx-gotchas.md)); playing audio, shown on the lock screen, with `LynxAudioPlayer` (every app; `"backgroundAudio": true` plays on in the background); picking a contact, or one of its numbers or addresses, with `LynxContacts.pick()`, and reading the address book with `getAll()`, opt-in with `permissions.contacts`; saving an image or a video straight to the photo library with `LynxPhotoLibrary`, opt-in with `permissions.savePhotos`; what other apps share to the app with `LynxShareTarget`, opt-in with `"shareTarget": { "mimeTypes": [...] }`; a QR code or a barcode from the camera with `LynxBarcodeScanner`, opt-in with `permissions.camera` too. The App Store or Google Play rating prompt with `LynxStoreReview`, opt-in with `"storeReview": true`. Where the phone is, once or as it moves, with `LynxGeolocation`, opt-in with `permissions.location`; `"backgroundLocation": true` keeps a `watchPosition({ background: true })` going in the background, and `permissions.locationAlways` adds `requestPermission({ always: true })` and `watchRegion()`, which hears the phone enter and leave an area (see [lynx-gotchas.md](references/lynx-gotchas.md)). Whether the app may track the person for ads or attribution (App Tracking Transparency on iOS, Android's `AD_ID`) with `LynxTracking`, opt-in with `permissions.tracking`. An event added to the person's calendar through the system's editor with `LynxCalendar`, opt-in with `"calendar": true`. Sign in with Apple's native sheet on iOS with `LynxAppleSignIn`, opt-in with `"signInWithApple": true` (a paid team signs its entitlement; on Android, Apple's web flow through `LynxWebAuthSession`). The phone's Wi-Fi network read, and another joined, as a device's setup does, with `LynxWifi`, opt-in with `"wifi": { "join": true, "readCurrentNetwork": true }`, where `readCurrentNetwork` also needs `permissions.location` (the build stops without it); see "Read and join Wi-Fi" in [lynx-gotchas.md](references/lynx-gotchas.md). NFC tags read and written with `LynxNfc`, opt-in with `permissions.nfc` (a paid team signs its iOS entitlement; see "Read and write NFC tags" in [lynx-gotchas.md](references/lynx-gotchas.md)). Links out of the app (browser, browser sheet, mail, other apps), and the app's own page in Settings for a refused permission (`openAppSettings()`), with `LynxLinking`, which also hears the links that open the app (see routing).

Read [http-requests.md](references/http-requests.md)

## Build Configuration

`ng build` / `ng serve` / `ng test` run the `@blotch/angular-lynx-build` builders, configured in `angular.json`; `optimization` picks a production or development build, and `budgets` are enforced. `lynx.config.ts` is optional (import `defineConfig` from `@blotch/angular-lynx-build`). `pluginAngularLynx()` handles Angular compilation, entry splitting (main + background bundles), and CSS scoping. Dev server with QR code for Lynx Explorer; `ng serve --platform ios|android` opens the app's own development build loading from it. Native options (`appId`, `icon`, `splash`, ...) live in the build target; `provideSplashScreen()` keeps the splash up until the first screen is ready. `reportFullyDrawn()` marks the first screen complete for Android's and Instruments' startup timing.

Read [build-configuration.md](references/build-configuration.md)

## Lynx Platform Gotchas

Curated list of 50+ differences between Lynx and the web platform. Organized by severity: critical (crashes), layout, text, missing APIs, and surprising defaults.

Read [lynx-gotchas.md](references/lynx-gotchas.md)
