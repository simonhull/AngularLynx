/**
 * `AbortController` and `AbortSignal` for Lynx's main thread, as the WHATWG
 * DOM standard defines them.
 *
 * PrimJS has neither. Angular's Router (v21+) makes an AbortController for
 * each navigation (NavigationTransitions), and without one its switchMap
 * threw a ReferenceError that its own error handler swallowed: no navigation
 * events, and `navigateByUrl()` never settled. `resource()` and
 * `httpResource()` abort each load they supersede through one, and Signal
 * Forms' debounced validators wait on one.
 *
 * Code written for the web also reaches for what the standard adds on top:
 * `AbortSignal.timeout(ms)` for a request's deadline, `AbortSignal.any()` to
 * combine it with a component's own signal (a `resource()` loader's
 * `fetch(url, { signal: AbortSignal.any([abortSignal, AbortSignal.timeout(5000)]) })`),
 * `AbortSignal.abort()`, the `onabort` property, and listeners added with
 * `once`, `signal` or `passive`, or as an object with `handleEvent()`. So all
 * of them are here, with the standard's rules:
 *
 * - A listener added twice (same type, callback and `capture`) runs once, a
 *   listener an earlier one removed doesn't run, and one that throws is
 *   reported and doesn't stop the others or `abort()`.
 * - `abort()` with no reason gives a `DOMException` named `AbortError`, and
 *   `timeout()` aborts with one named `TimeoutError`, which `fetch` and
 *   Angular's HTTP code check for (`error.name === 'TimeoutError'`). The
 *   runtime installs `DOMException` before any of the app's code runs, after
 *   this module, so this looks the class up when it needs one, and falls back
 *   to an `Error` of the same name without it.
 * - A signal from `any()` is aborted with the first reason of its sources,
 *   and is marked aborted before any of their `abort` events run. It follows
 *   their sources rather than them, so a chain of `any()`s stays flat. Its
 *   sources hold it weakly, so `any()` on a signal that lives as long as the
 *   app (a service's) doesn't keep every signal it ever made: one is held
 *   only while it has listeners, which is when its abort can be seen.
 *
 * The event each listener gets is the realm's own `Event` (on the main
 * thread, the runtime's), with `target` and `currentTarget` set to the
 * signal.
 *
 * `new AbortSignal()` still makes a signal that never aborts, where the
 * standard throws: the stand-in this replaced allowed it.
 *
 * Only the main thread on iOS and Android gets them. The web preview's main
 * thread is a browser frame, and Lynx gives the background thread its own
 * (`lynx-core`'s `modules/fetch/AbortController.ts`), so this module is
 * dropped from those scripts.
 */
const installAbortController = () => {
  /**
   * The key of each signal's state, and of each controller's signal: a
   * symbol only this module holds, on a property that isn't enumerable. Not
   * a WeakMap: PrimJS never lets go of a WeakMap entry whose value leads
   * back to its key through a native element (see "PrimJS never lets go of
   * a `WeakMap` entry" in investigations/lynx-vs-web-differences.md), and a
   * signal's listeners often reach the component that owns it, and its
   * elements.
   */
  const STATE = Symbol('AbortSignal');
  const SIGNAL = Symbol('AbortController');

  /**
   * A reference that doesn't keep its object, where the engine has WeakRef.
   */
  const weakRef =
    typeof WeakRef === 'function'
      ? (value) => new WeakRef(value)
      : (value) => ({ deref: () => value });

  /**
   * Takes a collected `any()` signal's references out of its sources, so a
   * source that never aborts doesn't gather dead ones.
   */
  const forgetDependent =
    typeof FinalizationRegistry === 'function'
      ? new FinalizationRegistry((links) => {
          for (const [source, ref] of links) {
            source.deref()?.[STATE].dependents.delete(ref);
          }
        })
      : undefined;

  /**
   * A `DOMException` of the realm's own class, or an `Error` with its name
   * and legacy code where the realm has none yet.
   */
  const domException = (message, name) => {
    if (typeof DOMException === 'function') {
      return new DOMException(message, name);
    }
    const error = new Error(message);
    error.name = name;
    error.code = name === 'TimeoutError' ? 23 : 20;
    return error;
  };

  /**
   * The reason abort() gives when it's given none.
   */
  const abortError = () =>
    domException('This operation was aborted', 'AbortError');

  /**
   * Whether a value is a signal of this module's.
   */
  const isSignal = (value) =>
    value !== null &&
    typeof value === 'object' &&
    Object.prototype.hasOwnProperty.call(value, STATE);

  /**
   * The state of a signal, or a TypeError for anything else.
   */
  const stateOf = (signal) => {
    if (!isSignal(signal)) throw new TypeError('Illegal invocation');
    return signal[STATE];
  };

  /**
   * Sets a property of an event, whatever kind it is: a DOM Event's
   * `target` is a getter on its prototype, which an own property shadows.
   */
  const setProperty = (event, name, value) => {
    try {
      Object.defineProperty(event, name, {
        value,
        writable: true,
        configurable: true,
        enumerable: true,
      });
    } catch {
      // A property the event made non-configurable (Node's `isTrusted`).
    }
  };

  /**
   * Has each of an `any()` signal's sources hold it strongly while its abort
   * can be seen (it has listeners, or removes another signal's) and it hasn't
   * aborted, and only weakly otherwise.
   */
  const updateHold = (signal, state) => {
    if (!state.dependent) return;
    const hold =
      !state.aborted &&
      (state.listeners.length > 0 || state.algorithms.size > 0);
    for (const ref of state.sources) {
      const held = ref.deref()?.[STATE].held;
      if (hold) held?.add(signal);
      else held?.delete(signal);
    }
  };

  /**
   * Removes a listener's entry, and its link to the signal that removes it.
   */
  const removeEntry = (signal, state, entry) => {
    const index = state.listeners.indexOf(entry);
    if (index < 0) return;
    state.listeners.splice(index, 1);
    entry.unlink?.();
    updateHold(signal, state);
  };

  /**
   * Reports an error a listener threw, outside the dispatch, as a browser
   * does: the next listener still runs, and the error reaches Lynx's error
   * reporting as an uncaught one does.
   */
  const report = (error) => {
    queueMicrotask(() => {
      throw error;
    });
  };

  /**
   * Runs a signal's listeners for `event`, as an EventTarget with no parent
   * dispatches it. Returns false if a listener canceled it.
   */
  const dispatch = (signal, state, event) => {
    if (event === null || typeof event !== 'object') {
      throw new TypeError("dispatchEvent's argument is not an Event");
    }
    const type = String(event.type);
    const ownStop = Object.getOwnPropertyDescriptor(
      event,
      'stopImmediatePropagation',
    );
    const stopImmediatePropagation = event.stopImmediatePropagation;
    const preventDefault = event.preventDefault;
    let stopped = false;
    setProperty(event, 'target', signal);
    setProperty(event, 'currentTarget', signal);
    setProperty(event, 'eventPhase', 2);
    setProperty(event, 'stopImmediatePropagation', function () {
      stopped = true;
      stopImmediatePropagation?.call(this);
    });
    try {
      for (const entry of state.listeners.filter((e) => e.type === type)) {
        // A listener an earlier one removed doesn't run.
        if (!state.listeners.includes(entry)) continue;
        if (entry.once) removeEntry(signal, state, entry);
        // A passive listener can't cancel the event.
        setProperty(
          event,
          'preventDefault',
          entry.passive ? () => {} : preventDefault,
        );
        try {
          const { callback } = entry;
          if (typeof callback === 'function') callback.call(signal, event);
          else callback.handleEvent(event);
        } catch (error) {
          report(error);
        }
        if (stopped) break;
      }
    } finally {
      // The event's own methods again, and no current target, as a DOM
      // event has after its dispatch.
      delete event.preventDefault;
      if (event.preventDefault !== preventDefault) {
        setProperty(event, 'preventDefault', preventDefault);
      }
      if (ownStop)
        Object.defineProperty(event, 'stopImmediatePropagation', ownStop);
      else delete event.stopImmediatePropagation;
      setProperty(event, 'currentTarget', null);
      setProperty(event, 'eventPhase', 0);
    }
    return !event.defaultPrevented;
  };

  /**
   * Gives `signal` a fresh state: not aborted, no listeners.
   */
  const createSignal = (signal = Object.create(AbortSignal.prototype)) => {
    Object.defineProperty(signal, STATE, {
      value: {
        aborted: false,
        reason: undefined,
        // `{ type, callback, capture, once, passive, unlink }`, in order added.
        listeners: [],
        // What `onabort` holds, and its entry among the listeners.
        handler: null,
        handlerEntry: null,
        // What runs as it aborts, before its event: removing the listeners
        // added with it as their `signal`.
        algorithms: new Set(),
        // Whether it came from any(), and the sources it follows (weakly).
        dependent: false,
        sources: [],
        // The any() signals following it (weakly), and those of them it
        // holds (see updateHold()).
        dependents: new Set(),
        held: new Set(),
      },
    });
    return signal;
  };

  /**
   * Aborts a signal and the any() signals following it: each is marked
   * aborted with the reason first, then each runs its abort steps.
   */
  const signalAbort = (signal, reason) => {
    const state = signal[STATE];
    if (state.aborted) return;
    state.aborted = true;
    state.reason = reason === undefined ? abortError() : reason;
    const followers = [];
    for (const ref of state.dependents) {
      const dependent = ref.deref();
      const dependentState = dependent?.[STATE];
      if (!dependentState || dependentState.aborted) continue;
      dependentState.aborted = true;
      dependentState.reason = state.reason;
      followers.push(dependent);
    }
    runAbortSteps(signal, state);
    for (const dependent of followers) {
      runAbortSteps(dependent, dependent[STATE]);
    }
  };

  /**
   * Runs an aborted signal's algorithms, fires its event, and lets go of
   * its links: it can't abort again.
   */
  const runAbortSteps = (signal, state) => {
    const algorithms = [...state.algorithms];
    state.algorithms.clear();
    for (const algorithm of algorithms) algorithm();
    const event =
      typeof Event === 'function'
        ? new Event('abort')
        : { type: 'abort', defaultPrevented: false };
    // Fired by the platform, as the DOM's is.
    setProperty(event, 'isTrusted', true);
    dispatch(signal, state, event);
    updateHold(signal, state);
    state.sources = [];
    state.dependents.clear();
    state.held.clear();
  };

  class AbortSignal {
    constructor() {
      createSignal(this);
    }

    /**
     * A signal that has already aborted, with `reason`, or an `AbortError`.
     */
    static abort(reason) {
      const signal = createSignal();
      Object.assign(signal[STATE], {
        aborted: true,
        reason: reason === undefined ? abortError() : reason,
      });
      return signal;
    }

    /**
     * A signal that aborts with a `TimeoutError` after `milliseconds`, read
     * as Web IDL reads an `[EnforceRange] unsigned long long`.
     */
    static timeout(milliseconds) {
      const number = Number(milliseconds);
      let left = Math.trunc(number);
      if (!Number.isFinite(number) || left < 0 || left > 2 ** 53 - 1) {
        throw new TypeError('AbortSignal.timeout: milliseconds out of range');
      }
      const signal = createSignal();
      /**
       * Waits the time left, in steps when it's longer than setTimeout()'s
       * longest delay (a 32-bit signed integer).
       */
      const wait = () => {
        const delay = Math.min(left, 2 ** 31 - 1);
        left -= delay;
        setTimeout(() => {
          if (left > 0) wait();
          else {
            signalAbort(
              signal,
              domException('signal timed out', 'TimeoutError'),
            );
          }
        }, delay);
      };
      wait();
      return signal;
    }

    /**
     * A signal that aborts when the first of `signals` does, with its
     * reason.
     */
    static any(signals) {
      // A sequence, as Web IDL reads one: an object that can be iterated.
      if (
        signals === null ||
        typeof signals !== 'object' ||
        typeof signals[Symbol.iterator] !== 'function'
      ) {
        throw new TypeError('AbortSignal.any: not a sequence');
      }
      const list = Array.from(signals, (signal) => {
        if (!isSignal(signal)) {
          throw new TypeError('AbortSignal.any: not an AbortSignal');
        }
        return signal;
      });
      const result = createSignal();
      const state = result[STATE];
      const aborted = list.find((signal) => signal[STATE].aborted);
      if (aborted) {
        state.aborted = true;
        state.reason = aborted[STATE].reason;
        return result;
      }
      state.dependent = true;
      const links = [];
      /**
       * Makes `result` follow `source`, once.
       */
      const link = (source) => {
        const sourceState = source[STATE];
        if (links.some(([, , linked]) => linked === sourceState)) return;
        const ref = weakRef(result);
        sourceState.dependents.add(ref);
        state.sources.push(weakRef(source));
        links.push([weakRef(source), ref, sourceState]);
      };
      for (const signal of list) {
        const signalState = signal[STATE];
        if (!signalState.dependent) {
          link(signal);
          continue;
        }
        // A signal from any() follows its sources, which this follows too.
        for (const ref of signalState.sources) {
          const source = ref.deref();
          if (source && !source[STATE].aborted) link(source);
        }
      }
      // The registry gets only weak references: a strong one to a source's
      // state would keep its listeners until this signal goes.
      forgetDependent?.register(
        result,
        links.map(([source, ref]) => [source, ref]),
      );
      return result;
    }

    get aborted() {
      return stateOf(this).aborted;
    }

    get reason() {
      return stateOf(this).reason;
    }

    /**
     * Throws the reason, if the signal has aborted.
     */
    throwIfAborted() {
      const state = stateOf(this);
      if (state.aborted) throw state.reason;
    }

    get onabort() {
      return stateOf(this).handler;
    }

    /**
     * An event handler property: the handler runs where it was first set
     * among the listeners, and setting another keeps that place. A value
     * that's neither a function nor an object is `null`.
     */
    set onabort(value) {
      const state = stateOf(this);
      state.handler =
        typeof value === 'function' || (typeof value === 'object' && value)
          ? value
          : null;
      if (state.handler === null) {
        if (state.handlerEntry) removeEntry(this, state, state.handlerEntry);
        state.handlerEntry = null;
      } else if (!state.handlerEntry) {
        state.handlerEntry = {
          type: 'abort',
          callback: (event) =>
            Function.prototype.call.call(state.handler, this, event),
        };
        state.listeners.push(state.handlerEntry);
        updateHold(this, state);
      }
    }

    addEventListener(type, callback, options) {
      const state = stateOf(this);
      const flags =
        options !== null && typeof options === 'object'
          ? options
          : { capture: options };
      const { signal } = flags;
      if (
        signal !== undefined &&
        (signal === null ||
          typeof signal !== 'object' ||
          !('aborted' in signal))
      ) {
        throw new TypeError("addEventListener: 'signal' is not an AbortSignal");
      }
      if (callback === null || callback === undefined || signal?.aborted) {
        return;
      }
      type = String(type);
      const capture = !!flags.capture;
      if (
        state.listeners.some(
          (e) =>
            e.type === type && e.callback === callback && e.capture === capture,
        )
      ) {
        return;
      }
      const entry = {
        type,
        callback,
        capture,
        once: !!flags.once,
        passive: !!flags.passive,
      };
      state.listeners.push(entry);
      updateHold(this, state);
      if (!signal) return;
      const remove = () => removeEntry(this, state, entry);
      if (isSignal(signal)) {
        const signalState = signal[STATE];
        signalState.algorithms.add(remove);
        updateHold(signal, signalState);
        entry.unlink = () => {
          signalState.algorithms.delete(remove);
          updateHold(signal, signalState);
        };
      } else {
        // A signal of another kind.
        signal.addEventListener('abort', remove);
        entry.unlink = () => signal.removeEventListener?.('abort', remove);
      }
    }

    removeEventListener(type, callback, options) {
      const state = stateOf(this);
      const capture = !!(options !== null && typeof options === 'object'
        ? options.capture
        : options);
      type = String(type);
      const entry = state.listeners.find(
        (e) =>
          e.type === type &&
          e.callback === callback &&
          !!e.capture === capture &&
          e !== state.handlerEntry,
      );
      if (entry) removeEntry(this, state, entry);
    }

    dispatchEvent(event) {
      return dispatch(this, stateOf(this), event);
    }
  }

  class AbortController {
    constructor() {
      Object.defineProperty(this, SIGNAL, { value: createSignal() });
    }

    get signal() {
      if (
        this === null ||
        typeof this !== 'object' ||
        !Object.prototype.hasOwnProperty.call(this, SIGNAL)
      ) {
        throw new TypeError('Illegal invocation');
      }
      return this[SIGNAL];
    }

    /**
     * Aborts the signal with `reason`, or an `AbortError`. A second call
     * changes nothing.
     */
    abort(reason) {
      signalAbort(this.signal, reason);
    }
  }

  // Their names, which the minifier would shorten, and what
  // `Object.prototype.toString` says.
  for (const [Class, name] of [
    [AbortSignal, 'AbortSignal'],
    [AbortController, 'AbortController'],
  ]) {
    Object.defineProperty(Class, 'name', { value: name, configurable: true });
    Object.defineProperty(Class.prototype, Symbol.toStringTag, {
      value: name,
      configurable: true,
    });
  }
  globalThis.AbortSignal = AbortSignal;
  globalThis.AbortController = AbortController;
};

// `__WEB__` and `__MAIN_THREAD__` are the build's defines, so the web
// preview's and the background thread's scripts leave the module out. Where
// neither is defined (this module's tests), it installs.
if (
  !(typeof __WEB__ !== 'undefined' && __WEB__) &&
  (typeof __MAIN_THREAD__ === 'undefined' || __MAIN_THREAD__) &&
  typeof globalThis.AbortController === 'undefined'
) {
  installAbortController();
}
