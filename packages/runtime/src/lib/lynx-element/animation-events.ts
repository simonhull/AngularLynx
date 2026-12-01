import { LynxEvent } from '../global-events/event';

/**
 * The start and end of a CSS animation or transition as the DOM tells them,
 * for Angular's `animate.enter` and `animate.leave` (see the website's
 * guide/animations and renderer/animate-enter-leave.test.ts). Angular
 * listens for `animationstart`, `animationend`, `transitionstart` and
 * `transitionend` on the element, and reads three things of each event
 * that Lynx's don't have:
 *
 * - `event instanceof AnimationEvent`, to tell an animation's start from a
 *   transition's and so which end to wait for. Lynx's main thread has no
 *   `AnimationEvent` or `TransitionEvent`, so the check threw.
 * - `animationName` or `propertyName`, to tell the end of the longest
 *   animation from a shorter one's. Lynx puts the name in
 *   `animation_name` of the event's `params` (`detail` on Lynx for Web),
 *   for a transition the property's.
 * - The element the animation ran on, from `composedPath()[0]` or `target`,
 *   so a child's animation that bubbles doesn't end its parent's. Lynx's
 *   `target` is a plain object with the element's `uid`, which apps read
 *   (`$event.target.dataset`), so it stays, and `composedPath()` names the
 *   element instead.
 *
 * Lynx's event objects are given these in place, since every listener for
 * the event gets the same object; nothing they have is changed.
 */

/** The DOM names of Lynx's CSS animation events. */
export const ANIMATION_EVENT_NAMES: ReadonlySet<string> = new Set([
  'animationstart',
  'animationend',
  'animationiteration',
  'animationcancel',
]);

/** The DOM names of Lynx's CSS transition events. */
export const TRANSITION_EVENT_NAMES: ReadonlySet<string> = new Set([
  'transitionstart',
  'transitionend',
  'transitioncancel',
]);

/** The Lynx events given the DOM's fields (see animationEventOf). */
const animationEvents = new WeakSet<object>();
const transitionEvents = new WeakSet<object>();

type AnimationEventInitLike = {
  bubbles?: boolean;
  cancelable?: boolean;
  composed?: boolean;
  animationName?: string;
  elapsedTime?: number;
  pseudoElement?: string;
};

type TransitionEventInitLike = Omit<AnimationEventInitLike, 'animationName'> & {
  propertyName?: string;
};

/**
 * `AnimationEvent` for Lynx's main thread, which has none. A Lynx animation
 * event given the DOM's fields is an instance too (see animationEventOf).
 */
export class LynxAnimationEvent extends LynxEvent {
  readonly animationName: string;
  readonly elapsedTime: number;
  readonly pseudoElement: string;

  constructor(type: string, init: AnimationEventInitLike = {}) {
    super(type, init);
    this.animationName = init.animationName ?? '';
    this.elapsedTime = init.elapsedTime ?? 0;
    this.pseudoElement = init.pseudoElement ?? '';
  }

  static override [Symbol.hasInstance](value: unknown): boolean {
    return (
      (typeof value === 'object' &&
        value !== null &&
        animationEvents.has(value)) ||
      Function.prototype[Symbol.hasInstance].call(this, value)
    );
  }
}

/**
 * `TransitionEvent` for Lynx's main thread, which has none. A Lynx
 * transition event given the DOM's fields is an instance too.
 */
export class LynxTransitionEvent extends LynxEvent {
  readonly propertyName: string;
  readonly elapsedTime: number;
  readonly pseudoElement: string;

  constructor(type: string, init: TransitionEventInitLike = {}) {
    super(type, init);
    this.propertyName = init.propertyName ?? '';
    this.elapsedTime = init.elapsedTime ?? 0;
    this.pseudoElement = init.pseudoElement ?? '';
  }

  static override [Symbol.hasInstance](value: unknown): boolean {
    return (
      (typeof value === 'object' &&
        value !== null &&
        transitionEvents.has(value)) ||
      Function.prototype[Symbol.hasInstance].call(this, value)
    );
  }
}

/** Marks a global whose event classes are installed, so it's done once. */
const INSTALLED = Symbol.for('@blotch/angular-lynx/animation-event-classes');

/**
 * Installs `AnimationEvent` and `TransitionEvent` on `target`: the classes
 * above where it has none, as on iOS and Android. In the web preview, whose
 * main thread is a browser frame with its own, each becomes a subclass of
 * the browser's that a Lynx event given the DOM's fields is an instance of
 * as well: Lynx for Web hands the main thread plain objects, not the
 * browser's events. Anything else is an instance of the subclass exactly
 * when it's one of the browser's class, and `new AnimationEvent(…)` still
 * makes the browser's event.
 */
export const installAnimationEventClasses = (
  target: Record<string | symbol, unknown>,
): void => {
  if (target[INSTALLED]) return;
  target[INSTALLED] = true;
  install(target, 'AnimationEvent', LynxAnimationEvent, animationEvents);
  install(target, 'TransitionEvent', LynxTransitionEvent, transitionEvents);
};

type EventClass = abstract new (...args: any[]) => object;

const install = (
  target: Record<string | symbol, unknown>,
  name: string,
  ours: EventClass,
  branded: WeakSet<object>,
): void => {
  const existing = target[name];
  if (typeof existing !== 'function') {
    target[name] = ours;
    return;
  }
  const Base = existing as new (...args: any[]) => object;
  const subclass = class extends Base {
    static override [Symbol.hasInstance](value: unknown): boolean {
      return (
        (typeof value === 'object' && value !== null && branded.has(value)) ||
        value instanceof Base
      );
    }
  };
  Object.defineProperty(subclass, 'name', { value: name });
  target[name] = subclass;
};

/**
 * Gives a Lynx animation or transition event the DOM's fields (see the top
 * of this file), once, and returns it. `origin` is the element it ran on.
 * Fields the event has already are kept.
 */
export const animationEventOf = (
  eventName: string,
  event: Record<string, unknown>,
  origin: object,
): Record<string, unknown> => {
  const isAnimation = ANIMATION_EVENT_NAMES.has(eventName);
  const branded = isAnimation ? animationEvents : transitionEvents;
  if (branded.has(event)) return event;
  branded.add(event);
  const info = (event['params'] ?? event['detail']) as
    | { animation_name?: unknown }
    | null
    | undefined;
  const name =
    typeof info?.animation_name === 'string' ? info.animation_name : '';
  const field = isAnimation ? 'animationName' : 'propertyName';
  if (event[field] === undefined) event[field] = name;
  if (event['elapsedTime'] === undefined) event['elapsedTime'] = 0;
  if (event['pseudoElement'] === undefined) event['pseudoElement'] = '';
  if (typeof event['composedPath'] !== 'function') {
    event['composedPath'] = () => [origin];
  }
  return event;
};
