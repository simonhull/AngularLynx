/**
 * Vitest setup file for AngularLynx testing library.
 *
 * Runs in the jsdom environment and:
 *   1. Creates LynxTestingEnv wrapping the existing jsdom window.
 *   2. Polyfills PAPI functions that the testing-environment doesn't implement
 *      but the AngularLynx runtime requires.
 *   3. Switches to main thread so PAPI globals are active before Angular bootstraps.
 *
 * AngularLynx runs on the main thread (__MAIN_THREAD__ = true):
 *   - LynxDocument uses PAPI functions (__CreatePage, __CreateView, …)
 *   - LynxRendererFactory2.end() calls __FlushElementTree (no-op in tests)
 *
 * Why we polyfill: the @lynx-js/testing-environment's ElementPAPI covers the
 * core PAPI surface used by React/Vue Lynx, but AngularLynx calls additional
 * PAPI functions (__GetParent, __NextElement, __QuerySelector*, etc.) that the
 * testing environment does not implement. Since testing-environment elements ARE
 * real JSDOM HTMLElements, we can implement these with native DOM methods.
 */

// Must come before @angular/platform-browser to enable JIT compilation
// in tests (TypeScript source is not pre-compiled with the Angular compiler).
import '@angular/compiler';
import '@testing-library/jest-dom/vitest';
import { LynxTestingEnv } from '@lynx-js/testing-environment';
import { installShellModule } from './back-button.js';
import { installBiometricsModule } from './biometrics.js';
import { installFilePickerModule } from './file-picker.js';
import { installImagePickerModule } from './image-picker.js';
import { installAudioRecorderModule } from './audio-recorder.js';
import { installBarcodeScannerModule } from './barcode-scanner.js';
import { installBluetoothModule } from './bluetooth.js';
import { installCalendarModule } from './calendar.js';
import { installContactsModule } from './contacts.js';
import { installNfcModule } from './nfc.js';
import { installPhotoLibraryModule } from './photo-library.js';
import { installLinkingModule } from './linking.js';
import { installShortcutsModule } from './shortcuts.js';
import { installShareTargetModule } from './share-target.js';
import { installStoreReviewModule } from './store-review.js';
import {
  answerAppleSignInButtonOnMainThread,
  installAppleSignInModule,
} from './apple-sign-in.js';
import { installTrackingModule } from './tracking.js';
import { installWifiModule } from './wifi.js';
import { installGeolocationModule } from './geolocation.js';
import { installMotionModule } from './motion.js';

// ─── CSS fetch intercept ─────────────────────────────────────────────────────

/**
 * Angular JIT calls fetch('./component.css') to load external styleUrls.
 * jsdom has no base URL, so relative URLs fail. Return empty 200 for .css fetches.
 */
const _originalFetch = globalThis.fetch;
globalThis.fetch = (
  url: RequestInfo | URL,
  ...args: Parameters<typeof fetch>[1][]
) => {
  if (typeof url === 'string' && url.endsWith('.css')) {
    return Promise.resolve(new Response('', { status: 200 }));
  }
  return _originalFetch(url, ...(args as any));
};

// ─── Element.prototype.animate stub ──────────────────────────────────────────

// jsdom does not implement the Web Animations API. Define a no-op stub so
// vi.spyOn(Element.prototype, 'animate') can mock it in individual tests.
if (typeof Element.prototype.animate !== 'function') {
  (Element.prototype as any).animate = (): Animation =>
    ({ cancel: () => {}, finished: Promise.resolve() }) as any;
}

// ─── lynx.reportError warnings ───────────────────────────────────────────────

/**
 * Makes `lynx.reportError` return for a warning, as Lynx does, instead of
 * throwing it.
 *
 * The testing environment's `lynx.reportError` throws whatever it's given, so
 * a reported error fails the test the way it would stop the app on a device.
 * On a device, though, a `warning`-level report doesn't interrupt anything,
 * and that's the level `LynxErrorHandler.onViewError()` reports an error that
 * an `@boundary` caught at. Angular calls onViewError() before it swaps in the
 * `@error` block, so the throw stopped the swap, and a test using the default
 * error handler saw neither the content nor its fallback. Other reports still
 * throw.
 *
 * The environment gives each thread a new `lynx` whenever it injects its
 * globals: once when it's created, and again on every reset(), which runs
 * after each test (see index.ts). So this runs from its inject hooks, which
 * must be set before the environment is created below.
 */
const returnOnWarnings = (threadGlobals: any): void => {
  const { lynx } = threadGlobals;
  const reportError = lynx.reportError;
  lynx.reportError = (
    error: string | Error,
    options?: { level?: 'error' | 'warning' },
  ): void => {
    if (options?.level === 'warning') return;
    reportError(error, options);
  };
};
/**
 * Makes each thread's `requestAnimationFrame` wait on whichever `setTimeout`
 * is installed when it's called, so `vi.useFakeTimers()` controls it too.
 *
 * The testing environment sets each thread's `requestAnimationFrame` to
 * `setTimeout` itself, captured when the environment is created, before any
 * test fakes the timers, and puts it back on the global at every thread
 * switch. Angular schedules change detection with a race between a timer and
 * an animation frame, so under fake timers a change detection still ran on
 * the real clock whenever real time passed, wherever the fake clock was: a
 * spec that moved the clock itself saw an update at an unpredictable moment.
 * Like the environment's, a frame here waits for the next turn of the timers.
 */
const frameOnInstalledTimers = (threadGlobals: any): void => {
  threadGlobals.requestAnimationFrame = (callback: () => void) =>
    setTimeout(callback);
  threadGlobals.cancelAnimationFrame = (id: ReturnType<typeof setTimeout>) =>
    clearTimeout(id);
};

(globalThis as any).onInjectMainThreadGlobals = (threadGlobals: any) => {
  returnOnWarnings(threadGlobals);
  frameOnInstalledTimers(threadGlobals);
  // <apple-sign-in-button> is iOS's while the fake Sign in with Apple module
  // is there (see apple-sign-in.ts).
  answerAppleSignInButtonOnMainThread(threadGlobals);
};
(globalThis as any).onInjectBackgroundThreadGlobals = (threadGlobals: any) => {
  returnOnWarnings(threadGlobals);
  frameOnInstalledTimers(threadGlobals);
  // LynxLinking records the URLs it opens (see linking.ts).
  installLinkingModule(threadGlobals);
  // LynxShortcuts takes the shortcuts runShortcut() runs (see shortcuts.ts).
  installShortcutsModule(threadGlobals);
  // LynxShareTarget takes the shares receiveShare() sends (see
  // share-target.ts).
  installShareTargetModule(threadGlobals);
  // LynxBarcodeScanner reads the codes queueBarcodeScan() queues (see
  // barcode-scanner.ts).
  installBarcodeScannerModule(threadGlobals);
  // LynxStoreReview's requests, which reviewRequests() counts (see
  // store-review.ts).
  installStoreReviewModule(threadGlobals);
  // LynxTracking's status and prompt, which setTrackingStatus() and
  // setTrackingAnswer() steer and trackingPrompts() counts (see tracking.ts).
  installTrackingModule(threadGlobals);
  // LynxCalendar's events, which calendarEvents() lists and
  // answerCalendarSheet() closes the editor for (see calendar.ts).
  installCalendarModule(threadGlobals);
  // LynxNfc's sessions, which tapNfcTag() brings tags to and nfcWrites()
  // lists the writes of (see nfc.ts).
  installNfcModule(threadGlobals);
  // LynxAudioRecorder's recordings, which setMicrophonePermission() and
  // setRecordedAudio() steer and emitAudioLevel() meters (see
  // audio-recorder.ts).
  installAudioRecorderModule(threadGlobals);
  // LynxContacts' picker and address book, which answerContactPicker()
  // closes and addContact() and setContactsPermission() fill (see
  // contacts.ts).
  installContactsModule(threadGlobals);
  // LynxWifi's network and joins, which setWifiNetwork() and
  // queueWifiJoinResult() steer and wifiJoins() lists (see wifi.ts).
  installWifiModule(threadGlobals);
  // LynxAppleSignIn's sign-ins, which setAppleSignInResult() and the other
  // setters in apple-sign-in.ts steer.
  installAppleSignInModule(threadGlobals);
  // LynxPhotoLibrary saves into the library savedPhotos() lists, with the
  // permission setPhotoLibraryPermission() sets (see photo-library.ts).
  installPhotoLibraryModule(threadGlobals);
  // LynxMotion's sensors, which emitMotion(), setHeading() and
  // shakeDevice() sample (see motion.ts).
  installMotionModule(threadGlobals);
  // LynxBackButton enables the back handler pressBackButton() checks (see
  // back-button.ts).
  installShellModule(threadGlobals);
  // LynxBiometrics' prompts and LynxSecureStorage's guarded values, which
  // setBiometrics() and queueBiometricResult() steer (see biometrics.ts).
  installBiometricsModule(threadGlobals);
  // LynxBluetooth finds the devices addBluetoothDevice() adds (see
  // bluetooth.ts).
  installBluetoothModule(threadGlobals);
  // LynxGeolocation finds the phone where setLocation() puts it, with the
  // permission setLocationPermission() sets (see geolocation.ts).
  installGeolocationModule(threadGlobals);
  // LynxFilePicker's picks and saves, which setPickedFiles(),
  // setFilePickerCanceled() and savedFiles() steer (see file-picker.ts).
  installFilePickerModule(threadGlobals);
  // LynxImagePicker's library and camera, which setPickedImage(),
  // setTakenPhoto() and failImagePicker() steer (see image-picker.ts).
  installImagePickerModule(threadGlobals);
};

// ─── Install LynxTestingEnv ──────────────────────────────────────────────────

/**
 * Turns the globals the testing environment is about to write into plain data
 * properties, so the writes stay on the global object.
 *
 * Vitest's jsdom environment defines each jsdom window property on the global
 * as an accessor. Since Vitest 5 its setter also writes the value through to
 * the jsdom window. A thread switch copies every thread global onto the
 * global, and two of those writes break the window: jsdom 30's
 * `window.document` has no setter, so assigning it threw "Cannot set property
 * document of [object Window] which has only a getter", and `_globalProxy` is
 * the object jsdom returns as `dom.window`, so overwriting it made Vitest's
 * teardown fail with "dom.window.close is not a function". The thread
 * globals' values are the window's own (`document`, `Event`) or replace them
 * only for the test (`requestAnimationFrame`), so keeping them on the global
 * matches what Vitest 4 did.
 */
const keepWritesOffWindow = (keys: readonly string[]): void => {
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    if (!descriptor?.set) continue;
    Object.defineProperty(globalThis, key, {
      value: (globalThis as any)[key],
      writable: true,
      configurable: true,
      enumerable: descriptor.enumerable,
    });
  }
};

/**
 * The testing environment, with each thread switch keeping its writes off the
 * jsdom window, and each trip from the main thread to the background thread
 * leaving the main thread's globals as it found them.
 *
 * A switch copies the thread's globals onto the global object, and the main
 * thread has none of some of the background thread's, such as `SystemInfo`.
 * So a switch back to the main thread left the background thread's there, in
 * place of a test's `vi.stubGlobal()`. The main thread switches over whenever
 * it sends the background thread something, such as a relayed module call, so
 * a test's platform changed under it whenever that happened between its stub
 * and the moment the app read it. Now the switch back puts those globals back
 * as they were. A reset() still leaves the new background thread's on the
 * main thread, as it always has.
 */
/**
 * The main thread's values of the globals only the background thread has,
 * kept while the background thread runs (see AngularLynxTestingEnv). Kept
 * here rather than on the environment, because its base constructor already
 * switches threads before a field of its own could be set. There's one
 * environment.
 */
let mainThreadOnly: Map<string, unknown> | undefined;
/** Whether reset() is running, which keeps nothing (see AngularLynxTestingEnv). */
let resetting = false;

class AngularLynxTestingEnv extends LynxTestingEnv {
  override switchToMainThread(): void {
    keepWritesOffWindow(Object.getOwnPropertyNames(this.mainThread.globalThis));
    // Put back before the switch, which the main thread's own globals can't
    // undo since it has none of these: the switch calls
    // onSwitchedToMainThread before it returns, and an event that hook sends
    // the background thread makes a trip of its own, which would otherwise
    // keep the background thread's values in place of these.
    const kept = mainThreadOnly;
    mainThreadOnly = undefined;
    kept?.forEach((value, key) => {
      (globalThis as any)[key] = value;
    });
    super.switchToMainThread();
  }

  override switchToBackgroundThread(): void {
    const keys = Object.getOwnPropertyNames(this.backgroundThread.globalThis);
    keepWritesOffWindow(keys);
    if ((globalThis as any).__MAIN_THREAD__ === true && !resetting) {
      const mainThreadKeys = new Set(
        Object.getOwnPropertyNames(this.mainThread.globalThis),
      );
      mainThreadOnly = new Map(
        keys
          .filter((key) => !mainThreadKeys.has(key))
          .map((key) => [key, (globalThis as any)[key]]),
      );
    }
    super.switchToBackgroundThread();
  }

  override reset(): void {
    mainThreadOnly = undefined;
    resetting = true;
    try {
      super.reset();
    } finally {
      resetting = false;
    }
  }
}

const lynxTestingEnv = new AngularLynxTestingEnv({
  window: globalThis.window as any,
});
(globalThis as any).lynxTestingEnv = lynxTestingEnv;
// Expose Node so @testing-library/dom detects element types correctly.
(globalThis as any).Node = globalThis.window.Node;

// ─── Switch to main thread ───────────────────────────────────────────────────

// PAPI globals (__CreatePage, __CreateView, elementTree, …) are active on the
// main thread. AngularLynx must run here because LynxDocument uses these APIs.
lynxTestingEnv.switchToMainThread();

// ─── runWorklet polyfill ─────────────────────────────────────────────────────

// __AddEvent in the testing environment calls runWorklet(handler, [event]) when
// an event handler is registered as type:'worklet'. AngularLynx registers all
// event handlers this way (see LynxElement.addEventListener). runWorklet simply
// invokes the callback and returns its result, as the polyfill in
// global-callbacks.ts does on a device, where Lynx reads the stop bits a
// listener's stopPropagation() sets from it (see fire-event.ts's deliver()).
(globalThis as any).runWorklet = (value: unknown, params: unknown[]) =>
  typeof value === 'function' ? value(...params) : undefined;

// ─── Missing PAPI polyfills ──────────────────────────────────────────────────

// The testing-environment's ElementPAPI uses real JSDOM HTMLElements as the
// native element representation. So DOM traversal methods work natively on them.
// We polyfill the subset of PAPI that AngularLynx uses but testing-environment
// does not implement.

/**
 * Returns the parent of a JSDOM element (equivalent to element.parentNode).
 */
(globalThis as any).__GetParent = (e: Element) =>
  e.parentElement ?? e.parentNode;

/**
 * Returns the next sibling element.
 */
(globalThis as any).__NextElement = (e: Element) =>
  e.nextElementSibling ?? e.nextSibling;

/**
 * querySelector on a JSDOM element.
 */
(globalThis as any).__QuerySelector = (e: Element, selector: string) =>
  e.querySelector(selector);

/**
 * querySelectorAll on a JSDOM element — returns an array.
 */
(globalThis as any).__QuerySelectorAll = (e: Element, selector: string) =>
  Array.from(e.querySelectorAll(selector));

/**
 * Returns the eventMap stored on the element by __AddEvent.
 * LynxElement.addEventListener uses this to identify listeners to remove.
 */
(globalThis as any).__GetEvents = (e: any) => e.eventMap ?? {};

/**
 * Replaces the eventMap on the element. Used by the removeEventListener path.
 */
(globalThis as any).__SetEvents = (e: any, events: any[]) => {
  e.eventMap = Object.fromEntries(
    events.map((ev: any) => [ev.type + ':' + ev.name, ev.jsFunction]),
  );
};

// Element creators that @lynx-js/testing-environment doesn't implement.
// They fall back to __CreateElement (also a JSDOM element with a custom tag).
for (const tag of ['block', 'for', 'frame', 'if']) {
  (globalThis as any)[`__Create${tag.charAt(0).toUpperCase() + tag.slice(1)}`] =
    (parentComponentUniqueId: number) =>
      (globalThis as any).__CreateElement(tag, parentComponentUniqueId);
}

/**
 * __CreateNonElement creates an invisible placeholder (comment anchor).
 */
(globalThis as any).__CreateNonElement = () =>
  (globalThis as any).__CreateElement('non-element', 0);

/**
 * Class manipulation helpers.
 */
(globalThis as any).__AddClass = (e: Element, cls: string) =>
  e.classList.add(cls);
// Must return an array — LynxElement.removeClass() calls .filter() on the result.
(globalThis as any).__GetClasses = (e: Element): string[] =>
  Array.from(e.classList);
(globalThis as any).__SetClasses = (e: Element, classes: string): void => {
  e.className = classes;
};

/**
 * Returns the direct element children of a JSDOM element.
 * __CreateRawText returns a DOM TextNode (not HTMLElement), so text content
 * inside <text> elements is excluded here — matching Lynx PAPI semantics where
 * __GetChildren returns Lynx elements only, not raw-text nodes. This means
 * LynxElement.remove()'s child-parking loop becomes a no-op for <text>
 * elements, letting __RemoveElement proceed and correctly detach the element.
 */
(globalThis as any).__GetChildren = (e: Element): Element[] =>
  Array.from(e.children);

/**
 * __SetConfig is called during bootstrap to pass Lynx config; no-op in tests.
 */
(globalThis as any).__SetConfig = () => {};

/**
 * Whether `element` is a text field: an `<input>` or `<textarea>`, which the
 * testing environment makes a JSDOM input or textarea.
 */
const isTextField = (
  element: unknown,
): element is HTMLInputElement | HTMLTextAreaElement =>
  /^(input|textarea)$/i.test((element as Element | null)?.tagName ?? '');

/**
 * Invokes a native UI method by name. A text field's `setValue` puts the
 * text in the JSDOM field's `value`, where a test reads it (`input.value`,
 * `toHaveValue`), and `getValue` reads it back: the runtime shows a bound
 * value with setValue (see LynxElement's setProperty), so a field shows on
 * screen what it reads here. `focus` and `blur` move JSDOM's focus. Other
 * methods do nothing. Each answers at once
 * that it ran, as a device answers for an element whose UI it has made.
 */
(globalThis as any).__InvokeUIMethod = (
  element: unknown,
  methodName: string,
  params: { value?: unknown } | undefined,
  callback?: (result: { code: number; data?: unknown }) => void,
): void => {
  if (isTextField(element) && methodName === 'setValue') {
    element.value = String(params?.value ?? '');
  }
  // A field's focus and blur move JSDOM's focus, so a test can read which
  // field has it (`document.activeElement`, `toHaveFocus()`), as after a
  // form's focusBoundControl(). They don't fire bindfocus or bindblur, which
  // fireEvent.focus and fireEvent.blur do.
  if (isTextField(element) && methodName === 'focus') element.focus();
  if (isTextField(element) && methodName === 'blur') element.blur();
  if (isTextField(element) && methodName === 'getValue') {
    callback?.({
      code: 0,
      data: {
        value: element.value,
        selectionStart: -1,
        selectionEnd: -1,
        isComposing: false,
      },
    });
    return;
  }
  callback?.({ code: 0 });
};

// ─── After reset ─────────────────────────────────────────────────────────────

// lynxTestingEnv.reset() re-injects globals from scratch. Re-establish main
// thread context and restore our polyfills afterwards.
(globalThis as any).onResetLynxTestingEnv = () => {
  lynxTestingEnv.switchToMainThread();
  // runWorklet is a polyfill on globalThis; it survives reset since we set it
  // on the outer globalThis (not the per-thread globalThis).
};
