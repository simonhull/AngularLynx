import {
  Directive,
  ElementRef,
  inject,
  type SimpleChanges,
} from '@angular/core';
import type { BaseLynxElement } from '../lynx-element/types';
import { LynxElementBase } from './base';

/**
 * The switches of a field that are on while the attribute is there: the web
 * preview's `<x-input>` and `<x-textarea>` read `disabled="false"` as
 * disabled, as the DOM does.
 */
const FIELD_SWITCHES = ['disabled', 'readonly'] as const;

/**
 * The `maxlength` of a field with no limit: the largest `int`, the limit
 * XElement's Android field starts with. iOS's starts with a larger one, and
 * takes this as its `int` prop.
 */
const NO_LENGTH_LIMIT = 2_147_483_647;

/**
 * Whether a `maxlength` means no limit: none bound, or a negative one.
 */
const isNoLengthLimit = (value: unknown): boolean =>
  value == null || Number(value) < 0;

/**
 * Applies a field's `maxlength` when it means no limit, and takes it out of
 * `changes`.
 *
 * Taking the attribute away resets the native prop, which neither platform
 * reads as no limit: iOS's field sets its limit to the reset's 0 and then
 * refuses every character, typed or set as its value, and Android's keeps the
 * limit it had. A field bound to a limit it doesn't have, as `[maxlength]`
 * bound to an optional input is, showed nothing at all on iOS. So a field
 * that never had a limit sends nothing, keeping the platform's own, and one
 * whose limit is taken away gets {@link NO_LENGTH_LIMIT}. A negative limit is
 * no limit too: Android's field refuses everything under one.
 */
const applyNoLengthLimit = (
  field: BaseLynxElement,
  changes: SimpleChanges,
): void => {
  const maxlength = changes['maxlength'];
  if (!maxlength || !isNoLengthLimit(maxlength.currentValue)) return;
  delete changes['maxlength'];
  if (maxlength.firstChange) return;
  field.setAttribute('maxlength', NO_LENGTH_LIMIT);
};

/**
 * Applies the changes of a field's inputs that aren't plain attributes, and
 * returns the rest for LynxElementBase to set. `value` is the field's text,
 * set as a property. `disabled` or `readonly` turned off takes the attribute
 * away rather than setting it to `false`: Signal Forms hands both to every
 * bound field as it's created (its CVA path sets them on each directive input
 * of that name), so a field that's neither would have been disabled and
 * read-only in the web preview. A `maxlength` of no limit isn't taken away
 * either (see applyNoLengthLimit).
 */
const applyFieldChanges = (
  field: BaseLynxElement,
  changes: SimpleChanges,
): SimpleChanges => {
  const { value, ...rest } = changes;
  if (value) field.setProperty('value', value.currentValue);
  for (const name of FIELD_SWITCHES) {
    if (rest[name]?.currentValue === false) {
      field.removeAttribute(name);
      delete rest[name];
    }
  }
  applyNoLengthLimit(field, rest);
  return rest;
};

/**
 * Single-line text input field.
 */
@Directive({
  selector: 'input',
  inputs: [
    'type',
    'placeholder',
    'value',
    'maxlength',
    'readonly',
    'disabled',
    'confirm-type',
    'input-filter',
    'show-soft-input-on-focus',
    'ios-auto-correct',
    'ios-spell-check',
    'android-fullscreen-mode',
    'default-value',
  ],
})
export class LynxInput extends LynxElementBase {
  // Injected separately from LynxElementBase.#el because ES private fields
  // are scoped to the declaring class — the subclass cannot access the parent's
  // #el directly. Both fields resolve to the same LynxElement instance at runtime.
  readonly #el: BaseLynxElement = inject(ElementRef).nativeElement;

  override ngOnChanges(changes: SimpleChanges): void {
    // A field's text isn't an attribute in Lynx: XElement's LynxUIBaseInput
    // registers no prop for "value" on Android or iOS, so __SetAttribute
    // would do nothing. Set as the DOM property, it reaches the field
    // whether native has made its UI yet or not (see LynxElement's
    // setProperty).
    const rest = applyFieldChanges(this.#el, changes);
    if (Object.keys(rest).length) super.ngOnChanges(rest);
  }

  /**
   * Keyboard type shown when this input gains focus.
   */
  declare type?: 'text' | 'number' | 'digit' | 'password' | 'tel' | 'email';
  /**
   * Greyed-out hint text shown when the field is empty.
   */
  declare placeholder?: string;
  /**
   * The text the field shows, from its first render, as the DOM's `value`
   * property. Changing it doesn't move the caret when the field has the
   * text already, such as a model bound back to it.
   */
  declare value?: string;
  /**
   * The most characters the field takes: the keyboard stops there. `null`,
   * `undefined` or a negative number for no limit.
   */
  declare maxlength?: number | null;
  /**
   * Whether the field is read-only.
   */
  declare readonly?: boolean;
  /**
   * Whether the field and keyboard are disabled.
   */
  declare disabled?: boolean;
  /**
   * Label for the soft-keyboard confirm button. @default 'done'
   */
  declare 'confirm-type'?: 'search' | 'send' | 'go' | 'done' | 'next';
  /**
   * Input character whitelist — a regular expression pattern string.
   */
  declare 'input-filter'?: string;
  /**
   * Whether tapping the field shows the soft keyboard. @default true
   */
  declare 'show-soft-input-on-focus'?: boolean;
  /**
   * Enable auto-correction on iOS.
   */
  declare 'ios-auto-correct'?: boolean;
  /**
   * Enable spell-checking on iOS.
   */
  declare 'ios-spell-check'?: boolean;
  /**
   * Enter full-screen editing mode on Android.
   */
  declare 'android-fullscreen-mode'?: boolean;
  /**
   * Initial content. Applied on first render only and doesn't fire `bindinput`.
   * Prefer `value` (or a form control) when the text must stay in sync.
   */
  declare 'default-value'?: string;
}

/**
 * Multi-line text input field.
 */
@Directive({
  selector: 'textarea',
  inputs: [
    'type',
    'placeholder',
    'value',
    'maxlength',
    'maxlines',
    'line-spacing',
    'readonly',
    'disabled',
    'confirm-type',
    'input-filter',
    'show-soft-input-on-focus',
    'bounces',
    'enable-scroll-bar',
    'ios-auto-correct',
    'ios-spell-check',
    'android-fullscreen-mode',
    'default-value',
  ],
})
export class LynxTextarea extends LynxElementBase {
  // Same reason as LynxInput.#el — ES private field scoping requires a
  // separate injection even though both resolve to the same element instance.
  readonly #el: BaseLynxElement = inject(ElementRef).nativeElement;

  override ngOnChanges(changes: SimpleChanges): void {
    // As LynxInput: LynxTextarea shares LynxUIBaseInput as its native base
    // class on both Android and iOS.
    const rest = applyFieldChanges(this.#el, changes);
    if (Object.keys(rest).length) super.ngOnChanges(rest);
  }

  declare type?: 'text' | 'number' | 'digit' | 'tel' | 'email';
  declare placeholder?: string;
  declare value?: string;
  /**
   * The most characters the field takes. `null`, `undefined` or a negative
   * number for no limit.
   */
  declare maxlength?: number | null;
  /**
   * Maximum number of visible lines.
   */
  declare maxlines?: number;
  /**
   * Extra spacing between lines in px.
   */
  declare 'line-spacing'?: number;
  declare readonly?: boolean;
  declare disabled?: boolean;
  declare 'confirm-type'?: 'search' | 'send' | 'go' | 'done' | 'next';
  declare 'input-filter'?: string;
  declare 'show-soft-input-on-focus'?: boolean;
  declare bounces?: boolean;
  declare 'enable-scroll-bar'?: boolean;
  declare 'ios-auto-correct'?: boolean;
  declare 'ios-spell-check'?: boolean;
  declare 'android-fullscreen-mode'?: boolean;
  /**
   * Initial content. Applied on first render only and doesn't fire `bindinput`.
   * Prefer `value` (or a form control) when the text must stay in sync.
   */
  declare 'default-value'?: string;
}
