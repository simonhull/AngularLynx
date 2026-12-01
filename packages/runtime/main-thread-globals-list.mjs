// The globals Lynx's main thread has, by name: the list behind both
// main-thread-globals.d.ts (which declares the web globals below, and a test
// holds it to exactly those) and the unit-test builder's `strictGlobals`
// mode (which hides every other global from an app's code in `ng test`).
//
// Plain JavaScript, so `ng test` can load it from the installed package
// without compiling it, as it loads the builder's polyfills.
//
// The web globals and the missing ECMAScript ones were checked with `typeof`
// on Lynx 4.1's main thread, on iOS and Android. A name added to a list needs
// the same check first: the lists say what an app can rely on on a phone.

/**
 * The web platform's globals the main thread has, which
 * main-thread-globals.d.ts declares, typed as Lynx has them. Some exist only
 * because AngularLynx adds them before the app starts (`URL`, the timers,
 * `AbortController`, `atob`); `fetch`, `Blob` and the other network classes
 * come into an app's bundle when a file of the app or its libraries names
 * them.
 */
export const WEB_GLOBALS = Object.freeze([
  'console',
  'setTimeout',
  'setInterval',
  'clearTimeout',
  'clearInterval',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'requestIdleCallback',
  'cancelIdleCallback',
  'queueMicrotask',
  'performance',
  'AbortSignal',
  'AbortController',
  'URL',
  'URLSearchParams',
  'atob',
  'btoa',
  'DOMException',
  'TextEncoder',
  'TextDecoder',
  'crypto',
  'Blob',
  'ReadableStream',
  'Headers',
  'Request',
  'Response',
  'fetch',
  'Event',
  'CustomEvent',
  'EventTarget',
  'structuredClone',
]);

/**
 * The members of the web globals above that are objects, where Lynx's have
 * fewer than the web's: `console` has no `trace()`, `assert()` or `dir()`,
 * `performance` no `mark()`, `crypto` no `subtle`.
 * main-thread-globals.d.ts declares the same, and a test holds the two to
 * each other.
 */
export const WEB_GLOBAL_MEMBERS = Object.freeze({
  console: Object.freeze([
    'log',
    'info',
    'warn',
    'error',
    'debug',
    'time',
    'timeEnd',
    'group',
    'groupEnd',
    'table',
    'count',
  ]),
  performance: Object.freeze(['timeOrigin', 'now']),
  crypto: Object.freeze(['getRandomValues', 'randomUUID']),
});

/**
 * Globals the main thread has that main-thread-globals.d.ts leaves out on
 * purpose: the stand-ins for the browser that Angular, its libraries and
 * three.js need. They exist, but they aren't the browser's: `document` and
 * the others are small objects (see STAND_IN_MEMBERS), `window` and `self`
 * are `globalThis`, `getComputedStyle()` answers with empty values. The
 * canvas's (`Image` to `OffscreenCanvas`) come into an app's bundle when a
 * file names them or a template has a `<canvas>`.
 *
 * The E2E harness's globals page checks each of these with `typeof` on iOS
 * and Android, and fails when the phone's list differs from this one and
 * WEB_GLOBALS (packages/e2e/native/globals.yaml).
 */
export const STAND_IN_GLOBALS = Object.freeze([
  // The build plugin's polyfills.js, the first module of the main thread's
  // script, and the runtime's polyfills.ts.
  'window',
  'self',
  'document',
  'navigator',
  'location',
  'history',
  'addEventListener',
  'removeEventListener',
  'dispatchEvent',
  'innerWidth',
  'innerHeight',
  'devicePixelRatio',
  'getComputedStyle',
  'ResizeObserver',
  'IntersectionObserver',
  'XMLHttpRequest',
  // canvas/dom-globals.ts and canvas/enable-canvas.ts.
  'Image',
  'ImageData',
  'createImageBitmap',
  'OffscreenCanvas',
]);

/**
 * The DOM's and the canvas's classes the main thread has as stand-ins, which
 * main-thread-globals.d.ts leaves out too: `Node`, whose constants Angular's
 * i18n reads, `Element`, which Angular's `@defer` checks with `instanceof`,
 * and the element, image and WebGL classes the canvas installs for three.js.
 * The canvas's come into an app's bundle as STAND_IN_GLOBALS' do.
 *
 * Read from the build plugin's polyfills.js and the runtime's polyfills.ts
 * and canvas, not from a phone: the globals page doesn't check these.
 */
export const STAND_IN_CLASSES = Object.freeze([
  'Node',
  'Element',
  'ProgressEvent',
  'HTMLElement',
  'HTMLCanvasElement',
  'HTMLVideoElement',
  'HTMLImageElement',
  'ImageBitmap',
  'ImageBitmapRenderingContext',
  'WebGL2RenderingContext',
  'WebGLRenderingContext',
  'WebGLBuffer',
  'WebGLFramebuffer',
  'WebGLRenderbuffer',
  'WebGLTexture',
  'WebGLProgram',
  'WebGLShader',
  'WebGLUniformLocation',
  'WebGLVertexArrayObject',
  'WebGLQuery',
  'WebGLSampler',
  'WebGLSync',
  'WebGLTransformFeedback',
  'WebGLActiveInfo',
  'WebGLShaderPrecisionFormat',
]);

/**
 * What each object stand-in has. Code that reads anything else of one gets
 * `undefined` on a phone: `navigator.language`, `document.createTextNode`,
 * `location.assign` aside. `window` and `self` are `globalThis`, so they have
 * the main thread's globals and nothing more.
 */
export const STAND_IN_MEMBERS = Object.freeze({
  // The runtime's LynxGlobalDocument (global-events.ts), with the
  // `createElement()` canvas/enable-canvas.ts adds for images and canvases.
  document: Object.freeze([
    'defaultView',
    'body',
    'getElementById',
    'querySelector',
    'querySelectorAll',
    'addEventListener',
    'removeEventListener',
    'dispatchEvent',
    'createElement',
    'createElementNS',
  ]),
  // The build plugin's polyfills.js.
  navigator: Object.freeze(['userAgent']),
  location: Object.freeze([
    'href',
    'protocol',
    'host',
    'hostname',
    'port',
    'pathname',
    'search',
    'hash',
    'origin',
    'assign',
    'reload',
    'replace',
    'toString',
  ]),
  history: Object.freeze([
    'length',
    'state',
    'scrollRestoration',
    'back',
    'forward',
    'go',
    'pushState',
    'replaceState',
  ]),
});

/**
 * The ECMAScript globals the main thread's engine, PrimJS, has: those
 * `tsconfig.shared.json`'s `lib` list declares, but `Intl`, which TypeScript's
 * base library declares regardless. Left out: `Intl`, `Atomics` and
 * `Float16Array`, which the engine lacks, and `SharedArrayBuffer`, which the
 * preset leaves out with `Atomics` (TypeScript's `ES2017.SharedMemory`).
 */
export const ECMASCRIPT_GLOBALS = Object.freeze([
  'globalThis',
  'undefined',
  'NaN',
  'Infinity',
  'eval',
  'isFinite',
  'isNaN',
  'parseFloat',
  'parseInt',
  'decodeURI',
  'decodeURIComponent',
  'encodeURI',
  'encodeURIComponent',
  'escape',
  'unescape',
  'Object',
  'Function',
  'Array',
  'Number',
  'Boolean',
  'String',
  'Symbol',
  'BigInt',
  'Date',
  'RegExp',
  'Promise',
  'Proxy',
  'Reflect',
  'JSON',
  'Math',
  'Map',
  'Set',
  'WeakMap',
  'WeakSet',
  'WeakRef',
  'FinalizationRegistry',
  'Iterator',
  'ArrayBuffer',
  'DataView',
  'Int8Array',
  'Uint8Array',
  'Uint8ClampedArray',
  'Int16Array',
  'Uint16Array',
  'Int32Array',
  'Uint32Array',
  'Float32Array',
  'Float64Array',
  'BigInt64Array',
  'BigUint64Array',
  'Error',
  'AggregateError',
  'EvalError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TypeError',
  'URIError',
]);

/**
 * Lynx's own globals on the main thread, and the functions AngularLynx gives
 * Lynx to call there. Lynx's element functions (`__CreateElement` and the
 * rest) are the names that start with `__`, which isMainThreadGlobal() takes
 * too.
 */
export const LYNX_GLOBALS = Object.freeze([
  'lynx',
  'SystemInfo',
  'runWorklet',
  'renderPage',
  'updatePage',
  'processData',
  'updateGlobalProps',
  'onerror',
  'onunhandledrejection',
  'ssrEncode',
  'ssrHydrate',
]);

/**
 * Angular's own globals, which the build defines for the main thread or
 * Angular sets there itself: the flags its compiled code checks, and
 * `$localize` once `@angular/localize/init` has loaded.
 */
export const ANGULAR_GLOBALS = Object.freeze([
  'ngDevMode',
  'ngJitMode',
  'ngI18nClosureMode',
  'ngServerMode',
  'ngHmrMode',
  '$localize',
]);

const ALL = new Set([
  ...WEB_GLOBALS,
  ...STAND_IN_GLOBALS,
  ...STAND_IN_CLASSES,
  ...ECMASCRIPT_GLOBALS,
  ...LYNX_GLOBALS,
  ...ANGULAR_GLOBALS,
]);

/**
 * Whether Lynx's main thread has a global named `name`.
 */
export const isMainThreadGlobal = (name) =>
  ALL.has(name) || name.startsWith('__');
