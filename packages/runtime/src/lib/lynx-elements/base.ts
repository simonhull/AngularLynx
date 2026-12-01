import {
  Directive,
  ElementRef,
  inject,
  type OnChanges,
  type SimpleChanges,
} from '@angular/core';
import type { AccessibilityTrait } from '../accessibility/accessibility-traits';
import type { BaseLynxElement } from '../lynx-element/types';

/**
 * A length Lynx's exposure detection parses, such as `'20px'` or `'-10rpx'`.
 * Lynx reads the margins as strings, so a bare number has no effect.
 */
export type ExposureMargin = `${number}px` | `${number}rpx`;

/**
 * Lets a true/false input also be written as a static attribute, as Lynx's
 * guides and ours do: `flatten="false"`, or a bare `ignore-focus` for true.
 * Angular type-checks a static attribute's string against the input, so
 * without this `<text flatten="false">` stops compiling once `flatten` is an
 * input. Unlike Angular's `booleanAttribute`, `undefined` stays `undefined`,
 * so a binding can still remove the attribute and restore Lynx's default.
 */
// oxlint-disable-next-line func-style, @blotch/no-function-declaration -- Angular's compiler takes a named input transform only as a function declaration (NG1010)
function booleanInput(
  value: boolean | '' | 'true' | 'false' | undefined,
): boolean | undefined {
  return typeof value === 'string' ? value !== 'false' : value;
}

/**
 * Lets `pan-intercept-direction` also be written as a static attribute,
 * `pan-intercept-direction="1"`, and hands Lynx a number either way.
 */
// oxlint-disable-next-line func-style, @blotch/no-function-declaration -- Angular's compiler takes a named input transform only as a function declaration (NG1010)
function panInterceptDirectionInput(
  value: 0 | 1 | '0' | '1' | undefined,
): 0 | 1 | undefined {
  return typeof value === 'string' ? (Number(value) as 0 | 1) : value;
}

/**
 * Lets `pan-intercept-scope` also be written as a static attribute,
 * `pan-intercept-scope="5"`, and hands Lynx a number either way.
 */
// oxlint-disable-next-line func-style, @blotch/no-function-declaration -- Angular's compiler takes a named input transform only as a function declaration (NG1010)
function panInterceptScopeInput(
  value: 0 | 1 | 2 | 3 | 4 | 5 | '0' | '1' | '2' | '3' | '4' | '5' | undefined,
): 0 | 1 | 2 | 3 | 4 | 5 | undefined {
  return typeof value === 'string'
    ? (Number(value) as 0 | 1 | 2 | 3 | 4 | 5)
    : value;
}

/**
 * Hands Lynx a list's threshold item count (`lower-threshold-item-count`,
 * `upper-threshold-item-count`) as a number when a template gives it as a
 * string, as a static attribute and an attribute binding
 * (`[attr.lower-threshold-item-count]`) do. Android's list ignores a string
 * there, and then sends scrolltolower only once its very end is on screen,
 * which an infinite list loading its next page from that event reaches with
 * nothing more to show. A string that isn't a number is dropped, which
 * leaves Lynx's default.
 */
// oxlint-disable-next-line func-style, @blotch/no-function-declaration -- Angular's compiler takes a named input transform only as a function declaration (NG1010)
export function itemCountInput(
  value: number | string | undefined,
): number | undefined {
  if (typeof value !== 'string') return value;
  const count = Number(value);
  return value.trim() !== '' && Number.isFinite(count) ? count : undefined;
}

/**
 * Lets a number attribute also be written as a static attribute,
 * `scroll-event-throttle="50"`, and hands Lynx a number either way. Angular
 * type-checks a static attribute's string against the input, so a `number`
 * input without this would reject it in a strict template. A string that
 * isn't a number is dropped, which leaves Lynx's default.
 */
// oxlint-disable-next-line func-style, @blotch/no-function-declaration -- Angular's compiler takes a named input transform only as a function declaration (NG1010)
export function numberInput(
  value: number | string | undefined,
): number | undefined {
  if (typeof value !== 'string') return value;
  const number = Number(value);
  return value.trim() !== '' && Number.isFinite(number) ? number : undefined;
}

/**
 * Hands Lynx a `<list-item>`'s `item-key` as a string when a template binds
 * a number, as `[item-key]="contact.id"` does. Native reads the key from the
 * list's insert actions as a string (see LynxListElement's #insertAction),
 * and an attribute binding (`[attr.item-key]`) stringified it already.
 */
// oxlint-disable-next-line func-style, @blotch/no-function-declaration -- Angular's compiler takes a named input transform only as a function declaration (NG1010)
export function itemKeyInput(
  value: number | string | undefined,
): string | undefined {
  return typeof value === 'number' ? String(value) : value;
}

/**
 * The inputs below that transform what a template gives them, by name, with
 * the transform each declares. A test checks it against the declarations.
 */
const INPUT_TRANSFORMS: ReadonlyMap<string, (value: never) => unknown> =
  new Map<string, (value: never) => unknown>([
    ['accessibility-element', booleanInput],
    ['accessibility-elements-hidden', booleanInput],
    ['accessibility-exclusive-focus', booleanInput],
    ['accessibility-heading', booleanInput],
    ['accessibility-enable-tap', booleanInput],
    ['accessibility-auto-scroll-if-focused', booleanInput],
    ['android-accessibility-keep-focused', booleanInput],
    ['user-interaction-enabled', booleanInput],
    ['native-interaction-enabled', booleanInput],
    ['event-through', booleanInput],
    ['block-native-event', booleanInput],
    ['ignore-focus', booleanInput],
    ['ios-enable-simultaneous-touch', booleanInput],
    ['flatten', booleanInput],
    ['pan-intercept-direction', panInterceptDirectionInput],
    ['pan-intercept-scope', panInterceptScopeInput],
    ['enable-touch-pseudo-propagation', booleanInput],
    ['enable-exposure-ui-margin', booleanInput],
    ['upper-threshold-item-count', itemCountInput],
    ['lower-threshold-item-count', itemCountInput],
    ['item-key', itemKeyInput],
    ['scroll-event-throttle', numberInput],
  ]);

/**
 * A template's value for an attribute, as the element directive's input
 * reads it: `flatten="false"` is `false`, a bare `ignore-focus` is `true`,
 * and `pan-intercept-scope="5"` is `5`. Under the Lynx renderer no
 * declaration-only directive takes the value (see declaration-only.ts), so
 * the renderer reads it with this as it sets the attribute. Without it, Lynx
 * would get the string as it's written: `""` for a bare `ignore-focus`,
 * which the directive read as true.
 */
export const templateAttributeValue = (
  name: string,
  value: unknown,
): unknown => {
  const transform = INPUT_TRANSFORMS.get(name);
  return transform ? transform(value as never) : value;
};

/**
 * @Directive() is required so that ng-packagr's Angular partial compiler
 * recognizes this base class as an Angular artifact. The selector is left
 * empty — the class is never used directly as a directive.
 *
 * DESIGN NOTES — why these are directives, not components:
 *
 * 1. No @Component: Components have their own template (<ng-content/>). When a
 *    component wraps content, Angular treats that content as "projected" — the
 *    native parent is not yet established while Angular initializes projected
 *    nodes. Any directive inside the projected content that injects
 *    ViewContainerRef (e.g. RouterOutlet) will crash because insertAnchorNode
 *    calls renderer.insertBefore(null, anchor) — null being the not-yet-resolved
 *    native parent. Using @Directive avoids projection entirely; children are
 *    rendered as direct element children just like without LYNX_ELEMENTS.
 *
 * 2. Properties are declared as inputs so that Angular's template checker
 *    accepts property bindings like [src]="url" without errors. Angular
 *    intercepts these bindings and sets them on the directive instance. The
 *    ngOnChanges hook forwards every input change to the native Lynx element
 *    via BaseLynxElement.setAttribute(), which calls __SetAttribute — the same
 *    endpoint that renderer.setProperty() would reach. So under the Lynx
 *    renderer, most of them match no element, and the renderer takes their
 *    bindings itself (see declaration-only.ts): this hook runs for the ones
 *    that do more, LynxInput and LynxTextarea, and for every one in a test
 *    that renders on the DOM before anything renders on Lynx.
 *
 * 3. Events (bindtap, catchtap, bindinput, bindscroll, …) are NOT declared as
 *    outputs. Angular would still add the native listener with
 *    renderer.listen(), but it would also subscribe the handler to the output,
 *    so DebugElement.triggerEventHandler() would run it twice, and every
 *    binding would hold a subscription to an output that never emits. Their
 *    `$event` types come from each tag's element type instead (see
 *    types/element-events.ts), which Angular's template checker reads.
 */
@Directive({
  inputs: [
    'id',
    'name',
    { name: 'accessibility-element', transform: booleanInput },
    'accessibility-label',
    // The current value a screen reader reads after the label (a slider's
    // position, a chart's focused point), and custom actions it offers
    // (string[]; the chosen one arrives as the accessibility action event's detail.name).
    'accessibility-value',
    'accessibility-actions',
    'accessibility-traits',
    'accessibility-elements',
    { name: 'accessibility-elements-hidden', transform: booleanInput },
    { name: 'accessibility-exclusive-focus', transform: booleanInput },
    'accessibility-status',
    { name: 'accessibility-heading', transform: booleanInput },
    'accessibility-role-description',
    { name: 'accessibility-enable-tap', transform: booleanInput },
    { name: 'accessibility-auto-scroll-if-focused', transform: booleanInput },
    { name: 'android-accessibility-keep-focused', transform: booleanInput },
    'a11y-id',
    { name: 'user-interaction-enabled', transform: booleanInput },
    { name: 'native-interaction-enabled', transform: booleanInput },
    { name: 'event-through', transform: booleanInput },
    'hit-slop',
    { name: 'block-native-event', transform: booleanInput },
    { name: 'ignore-focus', transform: booleanInput },
    { name: 'ios-enable-simultaneous-touch', transform: booleanInput },
    { name: 'flatten', transform: booleanInput },
    { name: 'pan-intercept-direction', transform: panInterceptDirectionInput },
    { name: 'pan-intercept-scope', transform: panInterceptScopeInput },
    'consume-slide-event',
    { name: 'enable-touch-pseudo-propagation', transform: booleanInput },
    'exposure-id',
    'exposure-scene',
    'exposure-area',
    'exposure-screen-margin-top',
    'exposure-screen-margin-bottom',
    'exposure-screen-margin-left',
    'exposure-screen-margin-right',
    'exposure-ui-margin-top',
    'exposure-ui-margin-bottom',
    'exposure-ui-margin-left',
    'exposure-ui-margin-right',
    { name: 'enable-exposure-ui-margin', transform: booleanInput },
  ],
})
export class LynxElementBase implements OnChanges {
  readonly #el: BaseLynxElement = inject(ElementRef).nativeElement;

  ngOnChanges(changes: SimpleChanges): void {
    for (const name of Object.keys(changes)) {
      const value = changes[name].currentValue;
      if (value != null) {
        this.#el.setAttribute(name, value);
      } else {
        this.#el.removeAttribute(name);
      }
    }
  }

  // The inputs' types. `declare`d, so the class defines no field for them,
  // as in every directive here (see index.ts).

  // ---- Identity ----------------------------------------------------------
  declare id?: string;
  /**
   * Named reference accessible via lynx.getElementById / findViewByName.
   */
  declare name?: string;

  // ---- Accessibility -----------------------------------------------------
  /**
   * Whether this element is an accessibility node.
   */
  declare 'accessibility-element'?: boolean;
  /**
   * Text read aloud by screen readers.
   */
  declare 'accessibility-label'?: string;
  /**
   * The kind of element a screen reader announces. Plural, as Lynx reads it:
   * iOS, Android and Harmony ignore `accessibility-trait`. iOS also reads a
   * comma-separated list with no spaces, such as `button,selected`, which
   * is what LynxRouterLinkActive and LynxAccessibilityTraits write; Android
   * and Harmony read a single trait. @default 'none'
   */
  declare 'accessibility-traits'?:
    | AccessibilityTrait
    | `${AccessibilityTrait},${string}`;
  /**
   * Comma-separated `id`s of the child elements a screen reader visits, in
   * order. iOS and Android look each one up as an `id` selector.
   */
  declare 'accessibility-elements'?: string;
  declare 'accessibility-elements-hidden'?: boolean;
  /**
   * Whether this element exclusively captures accessibility focus.
   */
  declare 'accessibility-exclusive-focus'?: boolean;
  /**
   * A state a screen reader reads before the label, such as `'Unread'`:
   * iOS and Android read `'Unread, Inbox'`.
   */
  declare 'accessibility-status'?: string;
  /**
   * Whether a screen reader treats the element as a heading, one of the
   * places it jumps between when skimming a screen. Android only (9 and
   * later); on iOS, use the `header` trait.
   */
  declare 'accessibility-heading'?: boolean;
  /**
   * What TalkBack calls the element instead of its kind. `'button'`,
   * `'switch'`, `'checkbox'`, `'image'` and `'progressbar'` make it that
   * kind of control; any other text is read as it is. Android only.
   */
  declare 'accessibility-role-description'?:
    | 'button'
    | 'switch'
    | 'checkbox'
    | 'image'
    | 'progressbar'
    | (string & {});
  /**
   * Whether TalkBack's double tap sends the element a tap. Android only.
   */
  declare 'accessibility-enable-tap'?: boolean;
  /**
   * Whether the page scrolls the element into view when code moves
   * VoiceOver's focus to it. iOS only.
   */
  declare 'accessibility-auto-scroll-if-focused'?: boolean;
  /**
   * Whether TalkBack keeps its focus on the element when the screen's
   * elements change around it, rather than losing it to whatever took the
   * element's place. Android only.
   */
  declare 'android-accessibility-keep-focused'?: boolean;
  /**
   * Accessibility identifier (separate from name).
   */
  declare 'a11y-id'?: string;

  // ---- Interaction -------------------------------------------------------
  /**
   * Whether the element receives touch events (default: true).
   */
  declare 'user-interaction-enabled'?: boolean;
  /**
   * Whether the element receives platform-native gestures.
   */
  declare 'native-interaction-enabled'?: boolean;
  /**
   * Whether touch events pass through to elements below.
   */
  declare 'event-through'?: boolean;
  /**
   * Extends the touch target area. Object or CSS-shorthand string.
   */
  declare 'hit-slop'?: string | object;
  /**
   * Whether the element consumes native iOS/Android gestures.
   */
  declare 'block-native-event'?: boolean;
  /**
   * Whether focus events are suppressed.
   */
  declare 'ignore-focus'?: boolean;
  /**
   * Allow simultaneous touch recognition (iOS).
   */
  declare 'ios-enable-simultaneous-touch'?: boolean;
  /**
   * Lets Lynx draw the element into its parent's native view instead of
   * creating its own (Android). `false` gives it its own view, which sticky
   * positioning, text selection and reliable clipping need. @default true
   */
  declare flatten?: boolean;
  /**
   * Direction in which the element takes pan gestures from native views
   * outside Lynx: 0 = horizontal, 1 = vertical.
   */
  declare 'pan-intercept-direction'?: 0 | 1;
  /**
   * Which views `pan-intercept-direction` takes pans from: 0 = self,
   * 1 = ancestors, 2 = descendants, 3 = self and ancestors, 4 = self and
   * descendants, 5 = all.
   */
  declare 'pan-intercept-scope'?: 0 | 1 | 2 | 3 | 4 | 5;
  /**
   * Swipe angle ranges, `[start, end]` in degrees, that the element keeps
   * from platform gestures.
   */
  declare 'consume-slide-event'?: [number, number][];
  /**
   * Whether `:active` also applies to the ancestors on the touch's event path.
   */
  declare 'enable-touch-pseudo-propagation'?: boolean;

  // ---- Exposure tracking -------------------------------------------------
  /**
   * Unique ID used for impression/exposure analytics.
   */
  declare 'exposure-id'?: string;
  /**
   * Scene identifier grouping exposure events.
   */
  declare 'exposure-scene'?: string;
  /**
   * How much of the element must be visible to count as exposed, as a
   * percentage string such as `'50%'`. @default '0%'
   */
  declare 'exposure-area'?: `${number}%`;
  /**
   * Extends/shrinks the viewport detection zone (top edge).
   */
  declare 'exposure-screen-margin-top'?: ExposureMargin;
  /**
   * Extends/shrinks the viewport detection zone (bottom edge).
   */
  declare 'exposure-screen-margin-bottom'?: ExposureMargin;
  /**
   * Extends/shrinks the viewport detection zone (left edge).
   */
  declare 'exposure-screen-margin-left'?: ExposureMargin;
  /**
   * Extends/shrinks the viewport detection zone (right edge).
   */
  declare 'exposure-screen-margin-right'?: ExposureMargin;
  /**
   * Adjusts the element's own bounding rect for exposure detection (top).
   * iOS and Android apply it only with `enable-exposure-ui-margin`.
   */
  declare 'exposure-ui-margin-top'?: ExposureMargin;
  /**
   * Adjusts the element's own bounding rect for exposure detection (bottom).
   * iOS and Android apply it only with `enable-exposure-ui-margin`.
   */
  declare 'exposure-ui-margin-bottom'?: ExposureMargin;
  /**
   * Adjusts the element's own bounding rect for exposure detection (left).
   * iOS and Android apply it only with `enable-exposure-ui-margin`.
   */
  declare 'exposure-ui-margin-left'?: ExposureMargin;
  /**
   * Adjusts the element's own bounding rect for exposure detection (right).
   * iOS and Android apply it only with `enable-exposure-ui-margin`.
   */
  declare 'exposure-ui-margin-right'?: ExposureMargin;
  /**
   * Turns on `exposure-ui-margin-*` on iOS and Android (always on for Harmony
   * and the web). It also changes how they apply `exposure-screen-margin-*`.
   * @default false
   */
  declare 'enable-exposure-ui-margin'?: boolean;
}
