import { createDOMException } from '../network/dom-exception';
import {
  dispatchThrough,
  type EventListenerLike,
  GlobalEventTarget,
  type ListenerOptionsLike,
  setEventProperty,
} from './event-target';

/**
 * The events a LynxEventTarget is dispatching, which it refuses to dispatch
 * again until they're done. Each leaves it as its dispatch ends, so it never
 * holds an event after that.
 */
const DISPATCHING = new Set<object>();

/**
 * Options as Web IDL reads them: `null` is an empty options dictionary,
 * which the registry would otherwise read `signal` from.
 */
const withoutNull = (
  options: ListenerOptionsLike | null | undefined,
): ListenerOptionsLike | undefined => options ?? undefined;

/**
 * `EventTarget` for Lynx's main thread, which has none: `new EventTarget()`
 * and `class Store extends EventTarget`, which code written for the web uses
 * to give an object of its own events (a store that announces changes, a
 * library's emitter). Without it, `extends EventTarget` threw "not a
 * function" as the module loaded.
 *
 * Its listeners keep the DOM's rules, being the registry the `document` and
 * `window` stand-ins use (GlobalEventTarget): a listener added twice runs
 * once, `capture` is part of its identity, `once` and `signal` remove it, an
 * object's `handleEvent()` is called, a listener removed by an earlier one
 * doesn't run, one that throws is reported and doesn't stop the others, and
 * `dispatchEvent()` returns false when a listener cancels a cancelable
 * event. A target has no parent, so an event runs its listeners at the
 * target, as `dispatchEvent()` on a DOM EventTarget does.
 *
 * The registry is a private field, so a subclass has only the three methods
 * a DOM EventTarget has and its names are its own.
 */
export class LynxEventTarget {
  readonly #listeners = new GlobalEventTarget(this, { honorsPassive: true });

  addEventListener(
    type: string,
    callback: EventListenerLike | null | undefined,
    options?: ListenerOptionsLike | null,
  ): void {
    this.#listeners.addEventListener(
      String(type),
      callback,
      withoutNull(options),
    );
  }

  removeEventListener(
    type: string,
    callback: EventListenerLike | null | undefined,
    options?: ListenerOptionsLike | null,
  ): void {
    this.#listeners.removeEventListener(
      String(type),
      callback,
      withoutNull(options),
    );
  }

  /**
   * Runs the listeners for `event.type`, with this target as the event's
   * `target`. Returns false if a listener canceled the event.
   */
  dispatchEvent(event: { readonly type: string }): boolean {
    if (typeof event !== 'object' || event === null) {
      throw new TypeError(
        "Failed to execute 'dispatchEvent' on 'EventTarget': parameter 1 is not of type 'Event'.",
      );
    }
    // As the DOM's dispatch flag: an event a listener dispatches again,
    // here or on another target, would have its target changed under the
    // listeners still to run.
    if (DISPATCHING.has(event)) {
      throw createDOMException(
        "Failed to execute 'dispatchEvent' on 'EventTarget': The event is already being dispatched.",
        'InvalidStateError',
      );
    }
    DISPATCHING.add(event);
    try {
      setEventProperty(event, 'target', this);
      return dispatchThrough(event, this, [this.#listeners]);
    } finally {
      DISPATCHING.delete(event);
    }
  }
}
