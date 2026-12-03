# HTTP Requests

`HttpClient`, `httpResource`, `fetch()` and `XMLHttpRequest` work in components, services and interceptors, as in a browser app.

## Setup

```typescript
// app.config.ts
import { provideHttpClient } from '@angular/common/http';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZonelessChangeDetection(),
    provideRenderer(),
    provideHttpClient(), // or provideHttpClient(withXhr()), withInterceptors([...])
  ],
};
```

```typescript
readonly posts = httpResource<Post[]>(() => `${API}/posts`);
```

## How it works

Lynx has `fetch` only on the background thread, and Angular runs on the main thread. The runtime installs `fetch`, `XMLHttpRequest`, `EventSource`, `Headers`, `Request`, `Response`, `ReadableStream`, `TextEncoder` and `TextDecoder` on the main thread, and `atob`, `btoa` and `DOMException` on both threads (`packages/runtime/src/lib/network/`). The `fetch` relays each request to the background thread's `fetch` through `callOnBackground()`, and XHR is built on it. Angular's `FetchBackend` (the default) and `HttpXhrBackend` (`withXhr()`) both use them unchanged. The web preview's main thread is a browser frame and keeps the browser's own.

`HttpClient`'s requests usually skip the main thread's `fetch`: `provideRenderer()` adds a root interceptor (Angular's `ɵHTTP_ROOT_INTERCEPTOR_FNS`, after the app's interceptors) that sends a request `FetchBackend` would send through the relayed `fetch` straight to the background thread, and builds the `HttpResponse` as `FetchBackend` does (`network/http-relay.ts`). That saves the main thread the `Request`, `Response`, `URL` parse and body stream, about 0.8 ms per request on the iOS Simulator. It hands the request to `FetchBackend` instead, inside a streaming scope so its response streams, with download progress events; and also with upload progress, a `blob` or `ArrayBuffer` response, a body that isn't text, a URL the parser would rewrite, a header `Headers` refuses, another backend (`withXhr()`, `provideHttpClientTesting()`, a subclass), or a `fetch` that isn't the runtime's, so a test or library that replaces `globalThis.fetch` still sees every request.

`fetch` (with `Headers`, `Request`, `Response`) and `XMLHttpRequest` are in the bundle only where a module of the app or its libraries asks for them, since PrimJS loads all of an app's code into memory: the build calls the runtime's `ɵenableFetch()` at the top of a main-thread module that names `fetch`, `Headers`, `Request` or `Response`, or provides `HttpClient` (`provideHttpClient`, `HttpClientModule`, `withFetch`), and `ɵenableXMLHttpRequest()` (which brings `fetch` too) where one names `XMLHttpRequest` or `withXhr`. Comments and other strings don't count; a string of just the name (`globalThis['fetch']`) does. Code that builds the name at runtime finds the global missing unless another module names it: write the name out, or call `ɵenableFetch()` / `ɵenableXMLHttpRequest()` from `@blotch/angular-lynx` first. `EventSource` comes the same way, where a module names it (`ɵenableEventSource()`, which brings `fetch` too). The testing library's `render()` enables all three.

`ReadableStream`, `TextEncoder`, `TextDecoder` and `Blob` come the same way: where a module names one (`ɵenableReadableStream()`, `ɵenableTextEncoder()`, `ɵenableTextDecoder()`, `ɵenableBlob()`), and `fetch` brings all four, for reading a response. `$localize` brings `TextEncoder` (`@angular/localize` names it), a canvas's `toBlob` or `convertToBlob` brings `Blob`, and so does `LynxImagePicker`. `@angular/common`'s own mentions are in its HTTP code and don't count. `URL.createObjectURL()` is in every app. A `toBlob()` reached only by a name built at runtime throws a `TypeError` that names `ɵenableBlob()`. The testing library's `render()` enables all of them.

## Rules

- **Absolute URLs only.** A Lynx app has no page URL, so `http.get('/api/x')` fails with a `TypeError` ("Failed to parse URL"). Prefix the base URL in a constant or an interceptor. The exception: a `GET` of a file the app bundles, by its path in `dist/` (`/static/image/logo.png`, or a `.glb` copied in with `output.copy` in `lynx.config.ts`), loads in an `ng build --platform` app, which reads it from the app, whether it's given as a string or a `Request` (`new Request('/static/model.glb').url` stays the path). `ng serve` makes imported files' URLs absolute anyway. Any other request for a relative URL rejects with a `TypeError`. There's no loader for `import model from './model.glb'` (the build fails), and `new URL('./model.glb', import.meta.url)` throws on Lynx. `data:` and object URLs (`URL.createObjectURL()`) need no request.
- **HTTPS.** `ng build --platform` apps block plain `http://` except to the device itself (`localhost`/`127.0.0.1`). Lynx Explorer allows it.
- **No CORS on device**; it still applies in the web preview.
- **Bodies:** strings, JSON, `URLSearchParams`, `ArrayBuffer`, typed arrays and `Blob` (the runtime adds `Blob` to the main thread; the background thread has none). A `Blob` goes with its type as the `Content-Type` unless the request sets one, so Firebase Storage's `uploadBytes` works. `FormData` and stream request bodies throw. `responseType: 'blob'` works; `new Response(stream)` reads the stream when its body is read.
- **Streaming responses** (`network/streaming.ts`): a response streams, `response.body` yielding chunks as they arrive, only when the request asks when it's sent, since each chunk costs a message from the background thread (about 0.9 ms of the engine thread per chunk on a Pixel 9 Pro Fold's debug shell) and on iOS a URL session of its own: `HttpClient` with `reportProgress`/`reportDownloadProgress` (either backend; `httpResource` with `reportProgress: true`, whose `progress()` follows it), an `XMLHttpRequest` with a `progress` listener at `send()` (its `responseText` grows as it goes, `progress` at most every 50 ms), a request that accepts `text/event-stream`, a `fetch` init with `lynxExtension: { enableFetchAPIStandardStreaming: true }`, or `provideFetchStreaming('always' | (request) => boolean)` from `@blotch/angular-lynx` in the app's providers (it holds while the app's injector does, and puts back what it replaced when that's destroyed, so a `TestBed` spec's setting ends with the spec). Every other response arrives whole, in one message, and yields one chunk. `provideFetchStreaming('never')` restores that for every request, with progress once at the end, `text/event-stream` included, so an `EventSource` gets nothing until the server ends the stream (and has no response deadline then, since the response comes only when the stream ends). These rules are for iOS and Android: in the web preview `provideFetchStreaming()` changes nothing, and the browser's `fetch` and `EventSource` stream as they always do. The background thread calls Lynx's `LynxFetchModule` with the standard streaming flag for that request alone (Lynx's own `fetch` takes it only from the page config) and relays each chunk (`network/background-fetch.ts`).
- **`EventSource`** is the runtime's own on the main thread (`network/event-source.ts`, installed where a module names `EventSource`, `ɵenableEventSource()`), following the HTML standard (fields, CRLF/LF/CR across chunks, `retry`, reconnection with `Last-Event-ID`, failing for good on a non-200 or non-`text/event-stream` response). A `retry` under 500 ms waits 500 ms, and a connection whose response hasn't come in 5 minutes is abandoned and reconnected (both as Firefox does), but only when the request streams through Lynx's fetch module: the background thread says so (`{ live: true }`) before calling it, and the deadline runs from then (`onLiveStream()` in `network/streaming.ts`); a response that comes only once the stream ends (`provideFetchStreaming('never')`, or a background thread with no fetch module, whose fallback buffers) has none. Aborting can't cancel the native request, but with Lynx's own HTTP services it has already ended by then (iOS's `URLSession` ends one with no answer after 60 s; Android's OkHttp fails it after 10 s, before the deadline); a host HTTP service that answers a streamed request with head and body together still counts as live, so a stream ending after 5 minutes is abandoned there unless the app uses `provideFetchStreaming('never')`. A quiet stream after its response never times out (to detect a silent one, the server sends a dispatched event such as `event: ping` / `data: alive`, the app resets a timer in a `ping` listener and, when it runs out, closes the old `EventSource` before opening a new one; `: ping` comments never reach listeners). On a phone `withCredentials` changes nothing (cookies are the platform HTTP stack's), and on iOS and Android a message's `origin` is the requested URL's even after a redirect, since Lynx's `fetch` reports the requested URL, not the final one. The web preview keeps the browser's. Don't use `lynx.EventSource`: it uses Lynx's deprecated in-body chunk framing and fails against ordinary servers.
- **Streaming limits:** iOS's `URLSession` holds back the first 512 bytes of a `text/plain` response to sniff its type, so short lines arrive together until then; the server should send `X-Content-Type-Options: nosniff` or a type like `text/event-stream` / `application/x-ndjson`. Aborting (or `body.cancel()`, or `EventSource.close()`) stops the chunks, but Lynx can't cancel the native request, so the download carries on until the server ends it. A connection that drops mid-body is reported on iOS but not on Android (Lynx's OkHttp service drops the error), and on iOS a streamed request that can't connect never settles (`EventSource` gives up on it after 5 minutes). No backpressure: unread chunks wait in memory.
- **Failures:** a request that never reaches the server is an `HttpErrorResponse` with status 0. (Lynx's HTTP service reports it as status 499 with no headers; the runtime turns that into a network error.)
- **Offline:** Lynx has no `navigator.onLine`; read `LynxNetwork.online()` to say the phone is offline and to load again once it's back (see [lynx-gotchas.md](lynx-gotchas.md)).
- **`statusText` is `OK` for every status on iOS.** Check `status`.
- **`withCredentials` does nothing**: the host app's HTTP stack owns cookies.
- **Tests:** `provideHttpClient()` + `provideHttpClientTesting()` in `render()`'s providers, as in any Angular app.
- **Host app** needs Lynx's HTTP service (Lynx Explorer and `ng build --platform` apps have it).
- **Lynx's own `fetch` in a `backgroundFn()`:** up to Lynx 4.2, its `Headers` matches names by exact spelling. Write `Content-Type` that way: Lynx misses `content-type` and adds a second, `text/plain;charset=UTF-8` one, which iOS may send instead of yours and Android sends as well. Read response headers in both cases, since iOS capitalizes their names and Android lowercases them. The main thread's `fetch`, XHR and `HttpClient` do both for you.

## Sign in through a web page

OAuth and OpenID Connect sign-in runs on a provider's page that redirects back with a code or token. Lynx has no popups or redirects, so `LynxWebAuthSession` opens the page in the platform's sign-in sheet (`ASWebAuthenticationSession` on iOS, a Custom Tab on Android) and resolves with the URL it redirects to on your app's scheme:

```typescript
import { inject } from '@angular/core';
import { LynxWebAuthSession, WebAuthSessionError } from '@blotch/angular-lynx';

readonly #webAuth = inject(LynxWebAuthSession);

async signIn(): Promise<string | null> {
  try {
    const callback = await this.#webAuth.start({
      url: 'https://auth.example.com/authorize?client_id=…&redirect_uri=com.example.notes:/oauth',
      callbackScheme: 'com.example.notes',
    });
    return new URL(callback).searchParams.get('code');
  } catch (error) {
    if (error instanceof WebAuthSessionError && error.code === 'canceled') return null;
    throw error;
  }
}
```

- **Android** opens the app from the redirect like any link: add the scheme to `deepLinkSchemes` in the `build` target's options in `angular.json`. iOS needs nothing.
- **`ephemeral: true`** signs in without the browser's cookies and keeps none (iOS only; Custom Tabs share Chrome's).
- **Rejects with `WebAuthSessionError`**, whose `code` is `canceled` (closed, or declined on iOS), `unavailable` or `failed` (couldn't open the page, or a sign-in is already open).
- **Apple on iOS** has a native sheet: `LynxAppleSignIn`, opt-in with `"signInWithApple": true` (see "Sign in with Apple" in [lynx-gotchas.md](lynx-gotchas.md)). Use this web flow for Apple on Android, where `LynxAppleSignIn.signIn()` rejects with `unsupported`.
- **`unavailable` everywhere but `ng build --platform` apps:** Lynx Explorer, the web preview and tests have no native module for it. Your own native app (or an ejected project from before it) registers an `AngularLynxWebAuth` module itself: see the website's "Embed in a Native App" guide.

## Open links outside the app

Lynx has no `<a href>`, `window.open` or `location`, so a link can't leave the app by itself. `LynxLinking` hands it to the phone (for links into the app, `getInitialURL()` and `onURL()`, see the deep links section of [routing.md](routing.md)):

```typescript
import { inject } from '@angular/core';
import { LinkingError, LynxLinking } from '@blotch/angular-lynx';

readonly #linking = inject(LynxLinking);

async openHelp(): Promise<void> {
  // A browser sheet over the app; resolves once the person is back.
  await this.#linking.openInApp('https://example.com/help', { toolbarColor: '#18181b' });
  // Refresh anything the page may have changed here.
}

async emailSupport(): Promise<void> {
  try {
    await this.#linking.openURL('mailto:support@example.com');
  } catch (error) {
    if (error instanceof LinkingError && error.code === 'failed') {
      // No mail app on this phone.
    }
  }
}
```

- **`openURL(url)`** opens the URL where the phone opens it: `https` in the browser (or the app that claims the link), `mailto:` in the mail app, `tel:` in the phone app, another app's scheme in that app. Resolves once handed over; rejects with `LinkingError` `failed` when nothing opens it.
- **`openInApp(url, { toolbarColor?, controlsColor? })`** shows an `http`/`https` page in `SFSafariViewController` (iOS) or a Custom Tab (Android). It resolves when the sheet closes on iOS, and when the app comes back to the front on Android (Android doesn't report a Custom Tab closing). Any other scheme rejects with a `TypeError`. Colors are hex or comma `rgb()`/`rgba()`; `controlsColor` is iOS only. Not for sign-in: use `LynxWebAuthSession`, which returns the redirect.
- **`canOpenURL(url)`** resolves whether something on the phone opens the URL. iOS and Android 11+ answer only for schemes the app declares: list them in `canOpenURLSchemes` in the `build` target's options (`["whatsapp"]`, scheme alone, at most 50 with the built-in ones), which `ng build --platform` writes into `LSApplicationQueriesSchemes` and the manifest's `<queries>`. `http`, `https`, `mailto`, `tel` and `sms` are always declared. `openURL()` needs no declaration.
- **`openAppSettings()`** opens the app's own page in the phone's Settings (iOS's page for the app, Android's App info), for a permission the system no longer asks for (iOS after one refusal, Android 11+ after two), which only Settings can change: put it behind an "Open Settings" button. A service's `denied` or `unauthorized` doesn't say the system stopped asking: on Android it reads the same after a first refusal, when the system still asks once more, so ask again with the service's `requestPermission()` before offering Settings. Resolves once Settings is opening, not when the person returns; the services re-read their permission as the app comes back to the front, so the screen updates by itself (iOS ends the app when some permissions change, such as the camera's, and it restarts with the new answer). Rejects with `LinkingError` `failed` when Settings doesn't open.
- **Relative URLs throw a `TypeError`**: give the scheme.
- **Web preview:** both open a new tab (call them from a tap handler, before any `await`, or the browser blocks the tab); `openInApp()` resolves when the tab closes or the app's tab is shown again; `canOpenURL()` resolves `true`; `openAppSettings()` rejects with `unavailable` (a browser has no Settings page for the app).
- **Lynx Explorer:** no native module, so `openURL()`/`openInApp()`/`openAppSettings()` reject with `LinkingError` `unavailable`, and `canOpenURL()` resolves `false`. Your own native app registers an `AngularLynxLinking` module itself (website's "Embed in a Native App" guide).
- **Specs:** the testing library records each URL instead of opening it: `openedURLs()` returns `[{ url, inApp }]` for the current test, `openedAppSettings()` counts the `openAppSettings()` calls, and `canOpenURL()` resolves `true`.

## Pick a photo to upload

Lynx has no `<input type="file">`. `LynxImagePicker` opens the phone's picker (`PHPickerViewController` on iOS, the Photo Picker on Android; neither needs a permission or a `photos` entry in `angular.json`) and resolves with `{ blob, name, type }`, or `null` when the person closes it:

```typescript
import { ImagePickerError, LynxImagePicker } from '@blotch/angular-lynx';

readonly #picker = inject(LynxImagePicker);
readonly photo = signal('');

async change(): Promise<void> {
  const picked = await this.#picker.pick({ maxDimension: 1024, quality: 0.85 });
  if (!picked) return;
  this.photo.set(URL.createObjectURL(picked.blob)); // <image [src]="photo()" />
  await uploadBytes(storageRef, picked.blob, { contentType: picked.type });
}
```

- **Take a photo instead** with `pick({ source: 'camera', maxDimension: 2048 })`: `UIImagePickerController` on iOS, the phone's camera app on Android (after Android's camera prompt), `<input capture="environment">` in the web preview. It needs `"permissions": { "camera": "Take a photo of the receipt" }` in angular.json; without it the app has no camera code (ITMS-90683) and it rejects with `unavailable`, as on the iOS Simulator, which has no camera. A camera photo is always an upright JPEG without metadata, named `IMG_<yyyyMMdd_HHmmss>.jpg`.
- **Ask for a size.** `maxDimension` and/or `quality` re-encode it natively as an upright JPEG without metadata (transparency becomes white). Without them a JPEG, PNG, GIF or WebP comes back as picked, and anything else (an iPhone's HEIC) becomes a full-size JPEG. The bytes reach the main thread as base64: a full 12 MP photo is ~4 MB and takes a few hundred ms; 1024 px is a few hundred KB.
- **`<image [src]>` takes the object URL**: the runtime hands `<image>` the `Blob`'s bytes as a `data:` URL, since it can't load `blob:` URLs. That copies the whole photo, so show a scaled-down one.
- **`name`** is the file's name on iOS and the web, and the library's number on Android (`1000000020.jpg`).
- **Android may restart the app while the picker or camera is open** (low memory, often with a camera app; "Don't keep activities"), and the `pick()` that opened it goes with the old app. Call `recover()` as the app starts (from the component that picks photos): it resolves once with that photo, prepared with the lost pick's options, waiting for a result still on its way, or `null` (always `null` on iOS, the web preview, Lynx Explorer and under the testing library), and rejects with `ImagePickerError` (`failed`) when the photo can't be read or decoded, so handle it as `pick()`'s. Android reads the photo only when `recover()` asks, doesn't hand over one nobody asked for within a minute, and drops it when another picker or camera opens, even if the person cancels it, or when the person closes the app. The app restarts on its first screen: save where the person was before `pick()` to go back.
- **Rejects with `ImagePickerError`**, `code` `unavailable` (Lynx Explorer, specs without a fake image; for the camera, no `permissions.camera` or no camera), `denied` (the person refused the camera) or `failed` (couldn't open, already open, couldn't decode); a bad option is a `RangeError`.
- **Web preview:** an `<input type="file" accept="image/*">` in the page, so call `pick()` straight from a tap handler; browsers open file dialogs only right after a tap.
- **Specs:** the testing library's fake picker rejects with `unavailable` until `setPickedImage({ name, type?, content })` (the library) or `setTakenPhoto(...)` (the camera) gives it the image (`null` closes it); `failImagePicker(code, source?)` rejects, and `imagePickerRequests()` lists `{ source, maxDimension, quality }` asked for. It returns the bytes as given, not scaled. Or provide a stand-in: `render(Cmp, { providers: [{ provide: LynxImagePicker, useValue: { pick: async () => picked } }] })` (add `recover: async () => null` when the component calls it).
- **Your own native app** registers an `AngularLynxImagePicker` module with `pick(options, callback)`, and `takePhoto(options, callback)` for the camera, calling back `{ base64, name, type }`, `{ canceled: true }` or `{ error, message }`: see the website's "Embed in a Native App" guide.

## Pick a document, or save a file

`LynxFilePicker` is `<input type="file">` and a download for any file: a PDF to upload, a CSV to export. Turn it on with `"filePicker": true` in the `build` target's options; without it the native module is left out of both apps and both methods reject with `unavailable` (as in Lynx Explorer). Neither platform asks for a permission.

```typescript
import { FilePickerError, LynxFilePicker } from '@blotch/angular-lynx';

readonly #files = inject(LynxFilePicker);

async attach(): Promise<void> {
  const [receipt] = await this.#files.pick({ types: ['application/pdf', 'image/*'] });
  if (!receipt) return; // closed: pick() resolves []
  await uploadBytes(storageRef, receipt.blob, { contentType: receipt.type });
}

async export(csv: string): Promise<void> {
  const saved = await this.#files.save({ blob: new Blob([csv], { type: 'text/csv' }), name: 'report.csv' });
}
```

- **`pick({ types, multiple })`** resolves with `{ blob, name, type, size }[]`. `types` is like `accept`: MIME types, `image/*` families or `.docx` extensions (anything else is a `TypeError`); any file without it. iOS uses `UIDocumentPickerViewController`, Android `ACTION_OPEN_DOCUMENT`.
- **`save({ blob, name })`** lets the person choose where (iOS's export picker, Android's `ACTION_CREATE_DOCUMENT`) and resolves `true` once written, `false` when closed. The web preview downloads it and resolves `true`.
- **20 MiB at most** per pick (all files together) or save (`FILE_PICKER_MAX_BYTES`): the bytes cross as base64, like a photo's. More rejects with `FilePickerError` `too-large`, before reading; other failures are `failed` (couldn't open, already open, couldn't read or write).
- **`"fileSharing": true`** (iOS only) gives the app its own folder in Files, under On My iPhone, where the person can save a file and pick it again.
- **Specs:** the testing library has a fake module. The person closes the picker until `setPickedFiles([{ name, type, content }])` (content a string or `Uint8Array`); `setFilePickerCanceled()` closes both screens; `savedFiles()` lists `{ name, type, bytes, text }` for each save.

## Share files and links

Lynx has no `navigator.share()` and no `File`. `LynxShare.share()` takes what `navigator.share()` takes, with each file a `{ blob, name }` pair (a `PickedImage` from `LynxImagePicker` is one), and opens the phone's share sheet (`UIActivityViewController` on iOS, an `ACTION_SEND` chooser on Android). It resolves `true` once shared, `false` when the person closes the sheet:

```typescript
import { LynxShare, ShareError } from '@blotch/angular-lynx';

readonly #sharing = inject(LynxShare);

export(): void {
  this.draw(); // toBlob() reads the drawing buffer: draw in the same task
  this.canvas().nativeElement.toBlob(async (blob) => {
    if (!blob) return;
    const shared = await this.#sharing.share({
      files: [{ blob, name: 'photo.jpg' }],
      title: 'My photo', // email subject
    });
  }, 'image/jpeg', 0.9);
}
```

- **`text` and `url`** work too, alone or with files; `url` must be absolute. Nothing to share, a file without a name or a relative URL rejects with a `TypeError`.
- **iOS Save Image** adds an image to Photos. iOS asks the person first, with angular.json's `permissions.savePhotos` reason (default "Saves the images you choose to your photo library."); `ng build --platform` always writes one, since iOS ends an app without it. To save without the sheet, see [Save to the photo library](#save-to-the-photo-library).
- **Android can't tell whether sharing finished:** `share()` resolves `true` as soon as the person picks an app, and `false` when they close the sheet, including with its own Copy button.
- **Web preview:** the page's `navigator.share()`; a browser that can't share files downloads them and resolves `true`. Call it from a tap handler with the files ready.
- **Rejects with `ShareError`**, `code` `unavailable` (Lynx Explorer, specs, or a browser that can't share text or links) or `failed` (couldn't open, already open, browser refused).
- **Specs:** provide a stand-in: `{ provide: LynxShare, useValue: { share: async (data) => true } }`.
- **Your own native app** registers an `AngularLynxShare` module with `share(request, callback)`, where `request` is `{ files: [{ base64, name, type }], title?, text?, url? }`, calling back `{ shared }` or `{ error, message }`: see the website's "Embed in a Native App" guide.

## Receive shares from other apps

`LynxShareTarget` puts the app in other apps' share sheets ("Share to …") and hands over what the person shares. It's opt-in: set `"shareTarget": { "mimeTypes": [...] }` in the build target's options (`text/plain`, `text/uri-list`, `image/*`, `video/*`, `application/pdf`, ...). Register the handler somewhere created as the app starts, such as a root service, so the share that starts the app reaches it:

```typescript
import { Injectable, inject, signal } from '@angular/core';
import { LynxShareTarget, type ReceivedShare } from '@blotch/angular-lynx';

@Injectable({ providedIn: 'root' })
export class Inbox {
  readonly items = signal<readonly ReceivedShare[]>([]);

  constructor() {
    inject(LynxShareTarget).onShare((share) =>
      this.items.update((items) => [...items, share]),
    );
  }
}

// providedIn: 'root' makes Inbox only when something injects it: the root
// component does, so the handler is there as the app starts.
export class App {
  readonly #inbox = inject(Inbox);
}
```

- **`ReceivedShare`** is `{ files, title?, text?, url? }`, a `ShareData` with each file `{ blob, name, type, size }`, so `file.blob` goes as a request body (with its `type` as the `Content-Type`; `FormData` bodies throw) or on to `LynxShare` as it is.
- **Every handler registered when a share arrives gets it**, so handlers registered as the service starts all get the share that started the app. A share that arrives while none is registered waits for the first one alone, called after the registering code finishes. `onShare()` returns a remover, a handler registered in an injection context goes with it, and an async handler's rejection goes to `ErrorHandler`.
- **iOS** runs a Share Extension, which can't run Angular: it copies the share to the app's App Group (`group.<appId>`) and opens the app. App Groups need `ios.teamId` with a paid team; the Simulator needs none. iOS lists apps by kind (text, link, image, video, file), so a non-media type such as `application/pdf` offers the app for any file, and the extension drops the files of other types.
- **Android** gets intent filters. It shares a link as text: a share whose text is one link with `://` arrives as `url` when the app takes `text/uri-list` (`mimeTypes` lists it, `text/*` or `*/*`); a `mailto:` or `tel:` link stays text, so it arrives only when the app takes `text/plain`. An app that takes `text/plain` but not `text/uri-list` gets a link as `text`, on iOS too.
- **20 MiB of files per share at most**: the bytes cross as base64, and a file that doesn't fit is left out.
- **Nothing arrives** in the web preview, Lynx Explorer or an app without the option. **Specs:** `await receiveShare({ text, url, title, files: [{ blob, name }] })` from the testing library.

## Save to the photo library

Lynx has no photo library API. `LynxPhotoLibrary.save()` adds an image or a video to it in one tap, without the share sheet, and resolves with the new item's ID. It's opt-in: set `"permissions": { "savePhotos": "Save your edits to Photos" }` in the build target's options in angular.json. Without it the app has no photo library code, and `save()` rejects with `unavailable`.

```typescript
import { LynxPhotoLibrary, PhotoLibraryError } from '@blotch/angular-lynx';

readonly photos = inject(LynxPhotoLibrary);
// Shows an "Open Settings" button (LynxLinking.openAppSettings()). Computed from
// addPermission, so it goes once the person allows the library in Settings.
readonly askForSettings = computed(() => this.photos.addPermission() === 'denied');

async saveEdit(blob: Blob): Promise<void> {
  try {
    await this.photos.save({ blob, name: 'edit.jpg' });
  } catch (error) {
    if (error instanceof PhotoLibraryError && error.code === 'permission-denied') {
      // A 'denied' shows askForSettings' button; on Android 7 to 9 a refusal
      // without "Don't ask again" stays 'undetermined', and the next save asks again.
      return;
    }
    throw error;
  }
}
```

- **What it takes:** `{ blob, name? }`, an image or a video by the Blob's `type`, or the name's extension when the Blob has none. A `PickedImage` and a canvas's `toBlob()` Blob both work. Anything else rejects with `unsupported-type`.
- **iOS** asks for add-only access the first time, with the `savePhotos` reason; the app can't read the library with it. The ID is the `PHAsset`'s local identifier.
- **Android 10 and later** need no permission: it goes into `Pictures/<app name>` or `Movies/<app name>`, and the ID is a `content://` URI. **Android 7 to 9** need `READ_EXTERNAL_STORAGE` and `WRITE_EXTERNAL_STORAGE`, which `savePhotos` declares for them only: the first `save()` asks with Android's prompt, then writes into the same folders. A refusal they can still change their mind on leaves `addPermission` `undetermined`, so the next save asks again; it's `denied` after "Don't ask again".
- **`addPermission`** is a signal of `granted`, `limited`, `denied`, `undetermined` or `unsupported`, read when the service is first injected, after each save, and each time the app comes back to the front. Use it to show an "Open Settings" button (`LynxLinking.openAppSettings()`) after a no; `save()` asks by itself when it's `undetermined`.
- **Rejects with `PhotoLibraryError`**, `code` `permission-denied`, `unsupported-type`, `unavailable` (no `savePhotos`, Lynx Explorer) or `failed` (couldn't write, such as a full phone).
- **Web preview:** downloads the file. Call it from a tap handler.
- **Specs:** the testing library's `savedPhotos()` lists what was saved (`{ id, name, type, bytes }`), and `setPhotoLibraryPermission('denied')`, before `render()`, makes the person say no. Each test starts `undetermined`, and the first save is allowed.
- **`permissions.photos`** (reading the whole library) is iOS only, and neither this nor `LynxImagePicker` needs it. Android declares nothing for it, since Google Play rejects `READ_MEDIA_IMAGES` without a core need.

## Scan a QR code or barcode

Lynx has no camera API and no `BarcodeDetector`. `LynxBarcodeScanner` opens the phone's own scanner over the app (VisionKit's `DataScannerViewController` on iOS, Google's code scanner from Play services on Android) and resolves with the first code it reads. It's opt-in: set `"permissions": { "camera": "Scan your ticket" }` in the build target's options in angular.json. Without it the app has no scanner code at all, and `scan()` rejects with `unavailable`.

```typescript
import { BarcodeScannerError, LynxBarcodeScanner } from '@blotch/angular-lynx';

readonly #scanner = inject(LynxBarcodeScanner);

async scanTicket(): Promise<void> {
  try {
    const { format, value } = await this.#scanner.scan({ formats: ['qr'] });
    this.ticket.set(value); // format: 'qr', value: the code's text
  } catch (error) {
    if (error instanceof BarcodeScannerError && error.code === 'canceled') return;
    throw error;
  }
}
```

- **`formats`**: any of `qr`, `aztec`, `dataMatrix`, `pdf417`, `ean13`, `ean8`, `upcA`, `upcE`, `code39`, `code93`, `code128`, `itf`, `codabar`. Every one (`BARCODE_FORMATS`) when left out or empty; name the ones you expect.
- **Rejects with `BarcodeScannerError`**, `code` `canceled` (closed), `unavailable` (no `permissions.camera`, iOS before 16 or an iPhone before the XS, no Play services, the iOS Simulator, Lynx Explorer, the web preview), `denied` (camera refused or restricted: to the app on iOS, to Play services on Android) or `failed` (couldn't start, or a scan already open).
- **Android needs no camera permission** for it: the scanner runs in Play services and hands back only the code. Play services downloads it on first use, and a scan before that rejects with `unavailable`.
- **Specs:** a scan stays open until the testing library's `queueBarcodeScan({ format, value })`, `cancelBarcodeScan()` or `failBarcodeScan(code)` answers it (each answers the open scan, or the next one); wait with `waitForUpdate()`.
