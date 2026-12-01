import { isMainThread } from '../background-call';
import { LynxEventTarget } from '../global-events/lynx-event-target';
import { lynxStructuredClone } from './structured-clone';

/**
 * Gives Lynx's main thread `structuredClone()` (structured-clone.ts).
 *
 * Apps don't call this: the build plugin calls it at the top of every
 * main-thread module that names `structuredClone`, so it's in the bundle
 * only when something can call it (see network/enable.ts's ɵenableFetch()).
 * A module that reaches it by a name built at runtime can call this first.
 * Calling it again changes nothing.
 *
 * On Lynx for Web the main thread is a browser frame, which has its own, so
 * there it does nothing and the build drops the runtime's. Where the engine
 * has one, it keeps it.
 */
export const ɵenableStructuredClone = (): void => {
  if (__WEB__ || !isMainThread()) return;
  const target = globalThis as unknown as Record<string, unknown>;
  if (typeof target['structuredClone'] === 'undefined') {
    target['structuredClone'] = lynxStructuredClone;
  }
};

/**
 * Gives Lynx's main thread `EventTarget`, which can be made and extended
 * (global-events/lynx-event-target.ts).
 *
 * Apps don't call this: the build plugin calls it at the top of every
 * main-thread module that names `EventTarget` (see ɵenableStructuredClone()).
 * The `document` and `window` stand-ins keep their own listeners
 * (global-events), which this doesn't change.
 */
export const ɵenableEventTarget = (): void => {
  if (__WEB__ || !isMainThread()) return;
  const target = globalThis as unknown as Record<string, unknown>;
  if (typeof target['EventTarget'] !== 'undefined') return;
  // `Object.prototype.toString` and a console name it as the DOM's. Set
  // here rather than beside the class: a statement at the class's module
  // level would keep the class in every app's bundle.
  if (
    !Object.prototype.hasOwnProperty.call(
      LynxEventTarget.prototype,
      Symbol.toStringTag,
    )
  ) {
    Object.defineProperty(LynxEventTarget.prototype, Symbol.toStringTag, {
      value: 'EventTarget',
      configurable: true,
    });
  }
  target['EventTarget'] = LynxEventTarget;
};
