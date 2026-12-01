/**
 * The globals that exist on Lynx's main thread, where an AngularLynx app's
 * Angular code runs, typed as Lynx has them.
 *
 * This file is for code that also runs in a web app: a library of stores and
 * services both apps import. `@blotch/angular-lynx/tsconfig.shared.json`
 * puts it in place of TypeScript's `dom` library, so a DOM-only API
 * (`document.querySelector`, `localStorage`, `FormData`, `WebSocket`) is a
 * type error in that library instead of a crash on a phone. Everything
 * declared here exists in a browser too, and is declared no wider than
 * TypeScript's own DOM types declare it, so code that type-checks against it
 * also compiles in the web app and runs on both. Where
 * Lynx takes more than the DOM's types allow (a `Map` for `Headers`,
 * `ReadableStream.from()`), this file allows only what both do.
 *
 * Where Lynx's version does less than the web's, the type here does less
 * too: `setTimeout` passes no extra arguments to its callback, `crypto` has
 * no `subtle`, `TextDecoder` decodes only UTF-8, a request body can't be
 * `FormData` or a stream, and `AbortSignal` has no `timeout()` or `any()`.
 *
 * Some exist only because AngularLynx adds them before the app starts (`URL`,
 * the timers, `queueMicrotask`, `AbortController`, `atob`). `fetch`,
 * `Headers`, `Request`, `Response`, `ReadableStream`, `Blob`, `TextEncoder`,
 * `TextDecoder`, `crypto.getRandomValues()`, `structuredClone` and
 * `EventTarget` come into an app's bundle when a file of the app or its
 * libraries names them, which code typed by this file does.
 *
 * Left out on purpose:
 *
 * - The stand-ins for the browser that Angular and three.js need (`document`,
 *   `window`, `navigator`, `location`, `history`, `self`, `getComputedStyle`,
 *   `ResizeObserver`, `IntersectionObserver`, `devicePixelRatio`). They exist,
 *   but they aren't a DOM: `document.querySelector()` always returns `null`.
 * - `XMLHttpRequest`: use `HttpClient` or `fetch`.
 * - `addEventListener()`, `removeEventListener()` and `dispatchEvent()` as
 *   globals: they're the `window` stand-in's. Make an `EventTarget` of your
 *   own to give an object events.
 *
 * Checked on Lynx 4.1's main thread, on iOS and Android, with `typeof` for
 * each name. main-thread-globals-list.mjs lists the same globals by name, for
 * `ng test`'s `strictGlobals` option, and a test holds the two to each other.
 */

// The globals are interfaces with a `declare var` for each constructor, the
// shape TypeScript's own lib files use: an interface merges with another
// declaration of the same name (a library's augmentation, or Angular's
// references to these types), which a type alias can't.
/* oxlint-disable typescript/consistent-type-definitions */

// --- Buffers -------------------------------------------------------------

/**
 * The type of a `SharedArrayBuffer`, without its constructor or `Atomics`,
 * which the preset's `lib` leaves out. A bare `Uint8Array` is then a view of
 * an `ArrayBuffer` or a `SharedArrayBuffer`, as in a web app's compile, so
 * one the DOM's types refuse as a `Blob` part or a request body is refused
 * here too: type it `Uint8Array<ArrayBuffer>` for those.
 */
interface SharedArrayBuffer {
  readonly byteLength: number;
  slice(begin?: number, end?: number): SharedArrayBuffer;
  readonly [Symbol.toStringTag]: 'SharedArrayBuffer';
}

interface ArrayBufferTypes {
  SharedArrayBuffer: SharedArrayBuffer;
}

// --- console -------------------------------------------------------------

/**
 * Lynx's `console`. Output goes to Lynx's log: Lynx DevTool's console, or
 * `adb logcat` on Android. There's no `trace()`, `assert()` or `dir()`.
 */
interface Console {
  log(...data: any[]): void;
  info(...data: any[]): void;
  warn(...data: any[]): void;
  /** Lynx also reports each call to the host app as an error. */
  error(...data: any[]): void;
  debug(...data: any[]): void;
  time(label?: string): void;
  timeEnd(label?: string): void;
  group(...label: any[]): void;
  groupEnd(): void;
  table(tabularData?: any, properties?: string[]): void;
  count(label?: string): void;
}

declare var console: Console;

// --- Timers and scheduling -----------------------------------------------

/**
 * Lynx's timers return numbers. They don't pass extra arguments on: the
 * callback gets none of them, so it takes no parameters here.
 */
declare function setTimeout(handler: () => void, timeout?: number): number;
declare function setInterval(handler: () => void, timeout?: number): number;
/** Does nothing for `undefined`, as on the web. */
declare function clearTimeout(id: number | undefined): void;
/** Does nothing for `undefined`, as on the web. */
declare function clearInterval(id: number | undefined): void;

/**
 * The frame's time may be missing, as in `@lynx-js/types`, which types
 * Lynx's own.
 */
declare function requestAnimationFrame(
  callback: (timeStamp?: number) => void,
): number;
declare function cancelAnimationFrame(handle: number): void;

interface IdleDeadline {
  readonly didTimeout: boolean;
  timeRemaining(): number;
}

/**
 * AngularLynx's: runs the callback on the next timer, with a deadline that
 * always has time left. It takes no options, since it has no `timeout` to
 * honor.
 */
declare function requestIdleCallback(
  callback: (deadline: IdleDeadline) => void,
): number;
declare function cancelIdleCallback(handle: number): void;

declare function queueMicrotask(callback: () => void): void;

/**
 * The main thread's clock, from the engine's microsecond wall clock. Unlike
 * a browser's, it isn't monotonic: a change to the device's time moves it.
 */
interface Performance {
  readonly timeOrigin: number;
  now(): number;
}

declare var performance: Performance;

// --- Cancellation --------------------------------------------------------

interface AbortSignalEventMap {
  abort: { readonly type: string };
}

/**
 * AngularLynx's minimal signal: no `onabort`, and no static `abort()`,
 * `timeout()` or `any()`. A listener gets a plain `{ type: 'abort' }`.
 */
interface AbortSignal {
  readonly aborted: boolean;
  readonly reason: any;
  throwIfAborted(): void;
  addEventListener(
    type: 'abort',
    listener: (event: AbortSignalEventMap['abort']) => void,
    options?: { readonly once?: boolean },
  ): void;
  removeEventListener(
    type: 'abort',
    listener: (event: AbortSignalEventMap['abort']) => void,
  ): void;
}

declare var AbortSignal: {
  prototype: AbortSignal;
};

interface AbortController {
  readonly signal: AbortSignal;
  abort(reason?: any): void;
}

declare var AbortController: {
  prototype: AbortController;
  new (): AbortController;
};

// --- Events --------------------------------------------------------------

interface EventInit {
  bubbles?: boolean;
  cancelable?: boolean;
  composed?: boolean;
}

/**
 * AngularLynx's, for events code makes and dispatches itself. Its
 * `timeStamp` is milliseconds since the epoch, not since the page opened.
 */
interface Event {
  readonly type: string;
  readonly bubbles: boolean;
  readonly cancelable: boolean;
  readonly composed: boolean;
  readonly defaultPrevented: boolean;
  readonly eventPhase: number;
  readonly isTrusted: boolean;
  readonly target: EventTarget | null;
  readonly currentTarget: EventTarget | null;
  readonly timeStamp: number;
  preventDefault(): void;
  stopPropagation(): void;
  stopImmediatePropagation(): void;
}

declare var Event: {
  prototype: Event;
  new (type: string, eventInitDict?: EventInit): Event;
  readonly NONE: 0;
  readonly CAPTURING_PHASE: 1;
  readonly AT_TARGET: 2;
  readonly BUBBLING_PHASE: 3;
};

interface CustomEventInit<T = any> extends EventInit {
  detail?: T;
}

/** AngularLynx's. `detail` is `null` when the event was made without one. */
interface CustomEvent<T = any> extends Event {
  readonly detail: T;
}

declare var CustomEvent: {
  prototype: CustomEvent;
  new <T>(type: string, eventInitDict?: CustomEventInit<T>): CustomEvent<T>;
};

interface EventListener {
  (evt: Event): void;
}

interface EventListenerObject {
  handleEvent(object: Event): void;
}

type EventListenerOrEventListenerObject = EventListener | EventListenerObject;

interface EventListenerOptions {
  capture?: boolean;
}

interface AddEventListenerOptions extends EventListenerOptions {
  once?: boolean;
  passive?: boolean;
  signal?: AbortSignal;
}

/**
 * AngularLynx's, with the DOM's listener rules: a listener added twice runs
 * once, `capture` is part of its identity, `once` and `signal` remove it, a
 * passive listener can't cancel the event, and one that throws is reported
 * without stopping the others. `new EventTarget()` and
 * `class Store extends EventTarget` both work. A target has no parent, so
 * an event runs the listeners of the target it's dispatched on, and
 * `dispatchEvent()` returns `false` when one of them cancels it.
 */
interface EventTarget {
  addEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject | null,
    options?: AddEventListenerOptions | boolean,
  ): void;
  dispatchEvent(event: Event): boolean;
  removeEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject | null,
    options?: EventListenerOptions | boolean,
  ): void;
}

declare var EventTarget: {
  prototype: EventTarget;
  new (): EventTarget;
};

// --- Structured clone ----------------------------------------------------

interface StructuredSerializeOptions {
  /**
   * Only `ArrayBuffer`s: Lynx has none of the web's other transferable
   * objects.
   */
  transfer?: ArrayBuffer[];
}

/**
 * AngularLynx's, following the HTML standard for the types Lynx's engine
 * has: primitives, the boxed primitives, `Date`, `RegExp`, buffers, typed
 * arrays and `DataView`, `Map`, `Set`, errors, arrays and plain objects,
 * with cycles kept. A function, a symbol, a `WeakMap`, a `Promise` or a
 * `SharedArrayBuffer` throws a `DataCloneError`. A buffer in `transfer` is
 * copied, but the engine can't detach it, so the original keeps its bytes.
 */
declare function structuredClone<T = any>(
  value: T,
  options?: StructuredSerializeOptions,
): T;

// --- URL -----------------------------------------------------------------

/** AngularLynx's, following the URL Standard. */
interface URL {
  hash: string;
  host: string;
  hostname: string;
  href: string;
  readonly origin: string;
  password: string;
  pathname: string;
  port: string;
  protocol: string;
  search: string;
  readonly searchParams: URLSearchParams;
  username: string;
  toString(): string;
  toJSON(): string;
}

declare var URL: {
  prototype: URL;
  new (url: string | URL, base?: string | URL): URL;
  canParse(url: string | URL, base?: string | URL): boolean;
  parse(url: string | URL, base?: string | URL): URL | null;
  /** A `blob:` URL for a Blob, which `fetch` and `<image>` can load. */
  createObjectURL(blob: Blob): string;
  revokeObjectURL(url: string): void;
};

interface URLSearchParams {
  readonly size: number;
  append(name: string, value: string): void;
  delete(name: string, value?: string): void;
  get(name: string): string | null;
  getAll(name: string): string[];
  has(name: string, value?: string): boolean;
  set(name: string, value: string): void;
  sort(): void;
  forEach(
    callbackfn: (value: string, key: string, parent: URLSearchParams) => void,
    thisArg?: any,
  ): void;
  entries(): IterableIterator<[string, string], BuiltinIteratorReturn>;
  keys(): IterableIterator<string, BuiltinIteratorReturn>;
  values(): IterableIterator<string, BuiltinIteratorReturn>;
  [Symbol.iterator](): IterableIterator<
    [string, string],
    BuiltinIteratorReturn
  >;
  toString(): string;
}

declare var URLSearchParams: {
  prototype: URLSearchParams;
  new (
    init?: string | URLSearchParams | Record<string, string> | string[][],
  ): URLSearchParams;
};

// --- Encoding ------------------------------------------------------------

declare function atob(data: string): string;
declare function btoa(data: string): string;

/** What `atob()` and the network APIs throw, with the legacy `code`. */
interface DOMException extends Error {
  readonly code: number;
}

declare var DOMException: {
  prototype: DOMException;
  new (message?: string, name?: string): DOMException;
};

interface TextEncoderEncodeIntoResult {
  read: number;
  written: number;
}

interface TextEncoder {
  readonly encoding: string;
  encode(input?: string): Uint8Array<ArrayBuffer>;
  encodeInto(
    source: string,
    destination: Uint8Array,
  ): TextEncoderEncodeIntoResult;
}

declare var TextEncoder: {
  prototype: TextEncoder;
  new (): TextEncoder;
};

interface TextDecoderOptions {
  fatal?: boolean;
  ignoreBOM?: boolean;
}

interface TextDecoder {
  readonly encoding: string;
  readonly fatal: boolean;
  readonly ignoreBOM: boolean;
  decode(
    input?: ArrayBuffer | ArrayBufferView,
    options?: { stream?: boolean },
  ): string;
}

declare var TextDecoder: {
  prototype: TextDecoder;
  /** Takes UTF-8's labels only: any other throws on Lynx. */
  new (
    label?:
      | 'utf-8'
      | 'UTF-8'
      | 'utf8'
      | 'unicode-1-1-utf-8'
      | 'unicode11utf8'
      | 'unicode20utf8'
      | 'x-unicode20utf8',
    options?: TextDecoderOptions,
  ): TextDecoder;
};

interface Crypto {
  /**
   * Fills the array from the phone's secure random generator, through the
   * `AngularLynxCrypto` module of the apps `ng build --platform` makes. A
   * host without that module (Lynx Explorer) has no `getRandomValues`, and
   * says so on the console. It takes only integer arrays, as the Web Crypto
   * spec does: a float array or a `DataView` is a type error here, where the
   * DOM's types let it through to throw at runtime.
   */
  getRandomValues<
    T extends
      | Int8Array<ArrayBuffer>
      | Uint8Array<ArrayBuffer>
      | Uint8ClampedArray<ArrayBuffer>
      | Int16Array<ArrayBuffer>
      | Uint16Array<ArrayBuffer>
      | Int32Array<ArrayBuffer>
      | Uint32Array<ArrayBuffer>
      | BigInt64Array<ArrayBuffer>
      | BigUint64Array<ArrayBuffer>,
  >(
    array: T,
  ): T;
  /** Not secure on Lynx: it comes from `Math.random()`. Not for secrets. */
  randomUUID(): `${string}-${string}-${string}-${string}-${string}`;
}

declare var crypto: Crypto;

// --- Blob and streams ----------------------------------------------------

type BlobPart = string | Blob | ArrayBuffer | ArrayBufferView<ArrayBuffer>;

interface BlobPropertyBag {
  type?: string;
}

interface Blob {
  readonly size: number;
  readonly type: string;
  arrayBuffer(): Promise<ArrayBuffer>;
  bytes(): Promise<Uint8Array<ArrayBuffer>>;
  text(): Promise<string>;
  slice(start?: number, end?: number, contentType?: string): Blob;
  stream(): ReadableStream<Uint8Array<ArrayBuffer>>;
}

declare var Blob: {
  prototype: Blob;
  new (blobParts?: BlobPart[], options?: BlobPropertyBag): Blob;
};

type ReadableStreamReadResult<T> =
  | { done: false; value: T }
  | { done: true; value: T | undefined };

interface ReadableStreamDefaultController<R = any> {
  readonly desiredSize: number | null;
  close(): void;
  enqueue(chunk: R): void;
  error(e?: any): void;
}

interface UnderlyingDefaultSource<R = any> {
  start?(controller: ReadableStreamDefaultController<R>): any;
  pull?(controller: ReadableStreamDefaultController<R>): any;
  cancel?(reason?: any): any;
}

interface QueuingStrategy<T = any> {
  highWaterMark?: number;
  size?(chunk: T): number;
}

interface ReadableStreamDefaultReader<R = any> {
  readonly closed: Promise<void>;
  cancel(reason?: any): Promise<void>;
  read(): Promise<ReadableStreamReadResult<R>>;
  releaseLock(): void;
}

/**
 * AngularLynx's: default readers only (no BYOB), and no `pipeTo()` or
 * `pipeThrough()`, since there's no `WritableStream` to pipe into.
 */
interface ReadableStream<R = any> {
  readonly locked: boolean;
  cancel(reason?: any): Promise<void>;
  getReader(): ReadableStreamDefaultReader<R>;
  tee(): [ReadableStream<R>, ReadableStream<R>];
  values(options?: {
    preventCancel?: boolean;
  }): AsyncIterableIterator<R, BuiltinIteratorReturn>;
  [Symbol.asyncIterator](options?: {
    preventCancel?: boolean;
  }): AsyncIterableIterator<R, BuiltinIteratorReturn>;
}

declare var ReadableStream: {
  prototype: ReadableStream;
  new <R = any>(
    underlyingSource?: UnderlyingDefaultSource<R>,
    strategy?: QueuingStrategy<R>,
  ): ReadableStream<R>;
};

// --- fetch ---------------------------------------------------------------

type HeadersInit = Headers | Record<string, string> | [string, string][];

interface Headers {
  append(name: string, value: string): void;
  delete(name: string): void;
  get(name: string): string | null;
  getSetCookie(): string[];
  has(name: string): boolean;
  set(name: string, value: string): void;
  forEach(
    callbackfn: (value: string, key: string, parent: Headers) => void,
    thisArg?: any,
  ): void;
  entries(): IterableIterator<[string, string], BuiltinIteratorReturn>;
  keys(): IterableIterator<string, BuiltinIteratorReturn>;
  values(): IterableIterator<string, BuiltinIteratorReturn>;
  [Symbol.iterator](): IterableIterator<
    [string, string],
    BuiltinIteratorReturn
  >;
}

declare var Headers: {
  prototype: Headers;
  new (init?: HeadersInit): Headers;
};

/**
 * What a request can send. Lynx has no `FormData`, and a stream can't cross
 * to the background thread, which makes the request.
 */
type BodyInit =
  | string
  | URLSearchParams
  | ArrayBuffer
  | ArrayBufferView<ArrayBuffer>
  | Blob;

type RequestInfo = Request | string;
type RequestCache =
  | 'default'
  | 'force-cache'
  | 'no-cache'
  | 'no-store'
  | 'only-if-cached'
  | 'reload';
type RequestCredentials = 'include' | 'omit' | 'same-origin';
type RequestMode = 'cors' | 'navigate' | 'no-cors' | 'same-origin';
type RequestPriority = 'auto' | 'high' | 'low';
type RequestRedirect = 'error' | 'follow' | 'manual';
type ReferrerPolicy =
  | ''
  | 'no-referrer'
  | 'no-referrer-when-downgrade'
  | 'origin'
  | 'origin-when-cross-origin'
  | 'same-origin'
  | 'strict-origin'
  | 'strict-origin-when-cross-origin'
  | 'unsafe-url';
type ResponseType =
  | 'basic'
  | 'cors'
  | 'default'
  | 'error'
  | 'opaque'
  | 'opaqueredirect';

interface RequestInit {
  body?: BodyInit | null;
  cache?: RequestCache;
  credentials?: RequestCredentials;
  headers?: HeadersInit;
  integrity?: string;
  keepalive?: boolean;
  method?: string;
  mode?: RequestMode;
  priority?: RequestPriority;
  redirect?: RequestRedirect;
  referrer?: string;
  referrerPolicy?: ReferrerPolicy;
  signal?: AbortSignal | null;
}

interface ResponseInit {
  headers?: HeadersInit;
  status?: number;
  statusText?: string;
}

/**
 * A request's or response's body. The whole body arrives at once, so
 * `body` yields one chunk. There's no `formData()`.
 */
interface Body {
  readonly body: ReadableStream<Uint8Array<ArrayBuffer>> | null;
  readonly bodyUsed: boolean;
  arrayBuffer(): Promise<ArrayBuffer>;
  blob(): Promise<Blob>;
  bytes(): Promise<Uint8Array<ArrayBuffer>>;
  json(): Promise<any>;
  text(): Promise<string>;
}

type RequestDestination =
  | ''
  | 'audio'
  | 'audioworklet'
  | 'document'
  | 'embed'
  | 'font'
  | 'frame'
  | 'iframe'
  | 'image'
  | 'manifest'
  | 'object'
  | 'paintworklet'
  | 'report'
  | 'script'
  | 'sharedworker'
  | 'style'
  | 'track'
  | 'video'
  | 'worker'
  | 'xslt';

interface Request extends Body {
  readonly cache: RequestCache;
  readonly credentials: RequestCredentials;
  /** The DOM's type: on Lynx it's always `''`. */
  readonly destination: RequestDestination;
  readonly headers: Headers;
  readonly integrity: string;
  readonly keepalive: boolean;
  readonly method: string;
  readonly mode: RequestMode;
  readonly redirect: RequestRedirect;
  readonly referrer: string;
  readonly referrerPolicy: ReferrerPolicy;
  readonly signal: AbortSignal;
  /** A relative URL stays as it was written: there's no page to resolve it. */
  readonly url: string;
  clone(): Request;
}

declare var Request: {
  prototype: Request;
  new (input: RequestInfo | URL, init?: RequestInit): Request;
};

interface Response extends Body {
  readonly headers: Headers;
  readonly ok: boolean;
  readonly redirected: boolean;
  readonly status: number;
  readonly statusText: string;
  readonly type: ResponseType;
  readonly url: string;
  clone(): Response;
}

declare var Response: {
  prototype: Response;
  new (
    body?: BodyInit | ReadableStream<Uint8Array> | null,
    init?: ResponseInit,
  ): Response;
  error(): Response;
  json(data: any, init?: ResponseInit): Response;
  redirect(url: string | URL, status?: number): Response;
};

/**
 * AngularLynx's: sends the request from Lynx's background thread and brings
 * the response back. The URL must be absolute (there's no page URL), except
 * a GET of a file the app bundles.
 */
declare function fetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response>;
