/**
 * The words a screen reader says for the ARIA states and roles the runtime
 * maps to text (see aria.ts), and for the states, values and actions of
 * `@blotch/ui`'s controls.
 *
 * Lynx has no checked, pressed or expanded state on iOS or Android, no range
 * and few roles, so what isn't a trait is text: `accessibility-value` and
 * Android's `accessibility-role-description`. The system doesn't translate
 * text, as it does TalkBack's own "checked" or VoiceOver's "selected", so an
 * app gives its own words with provideAccessibilityWords() (see
 * accessibility/accessibility-words.ts).
 */
export type AccessibilityWords = {
  /** `aria-checked="true"`, and `@blotch/ui`'s checked checkbox. */
  readonly checked: string;
  /** `aria-checked="false"`, and `@blotch/ui`'s unchecked checkbox. */
  readonly unchecked: string;
  /** `aria-checked="mixed"`. */
  readonly partiallyChecked: string;
  /** `aria-checked="true"` on a switch, and `@blotch/ui`'s switch when on. */
  readonly on: string;
  /** `aria-checked="false"` on a switch, and `@blotch/ui`'s switch when off. */
  readonly off: string;
  /** `aria-pressed="true"`. */
  readonly pressed: string;
  /** `aria-pressed="false"`. */
  readonly notPressed: string;
  /** `aria-pressed="mixed"`. */
  readonly partiallyPressed: string;
  /** `aria-expanded="true"`. */
  readonly expanded: string;
  /** `aria-expanded="false"`. */
  readonly collapsed: string;
  /** `aria-selected="true"`, on Android, which has no selected state. */
  readonly selected: string;
  /** `aria-disabled="true"`, on Android, which has no disabled state. */
  readonly disabled: string;
  /**
   * A value as a percentage of its range: a progress bar's, a meter's and a
   * slider's `aria-valuenow`, and `@blotch/ui`'s slider's.
   */
  readonly percent: (percent: number) => string;
  /** The action that raises `@blotch/ui`'s slider by a step. */
  readonly increase: string;
  /** The action that lowers `@blotch/ui`'s slider by a step. */
  readonly decrease: string;
  /** TalkBack's name for `role="tab"`. */
  readonly tab: string;
  /** TalkBack's name for `role="radio"` and `role="menuitemradio"`. */
  readonly radioButton: string;
  /** TalkBack's name for `role="menuitem"`. */
  readonly menuItem: string;
  /** TalkBack's name for `role="option"`. */
  readonly option: string;
  /** TalkBack's name for `role="slider"`. */
  readonly slider: string;
  /** TalkBack's name for `role="spinbutton"`. */
  readonly spinButton: string;
  /** TalkBack's name for `role="combobox"`. */
  readonly comboBox: string;
  /** TalkBack's name for `role="textbox"`. */
  readonly textField: string;
};

/**
 * The words an app that gives none has. The states are capitalized as
 * `@blotch/ui`'s controls have always said theirs ("Checked", "On"); a
 * screen reader says them the same either way.
 */
export const ENGLISH_ACCESSIBILITY_WORDS: AccessibilityWords = {
  checked: 'Checked',
  unchecked: 'Unchecked',
  partiallyChecked: 'Partially checked',
  on: 'On',
  off: 'Off',
  pressed: 'Pressed',
  notPressed: 'Not pressed',
  partiallyPressed: 'Partially pressed',
  expanded: 'Expanded',
  collapsed: 'Collapsed',
  selected: 'Selected',
  disabled: 'Disabled',
  percent: (percent) => `${percent}%`,
  increase: 'Increase',
  decrease: 'Decrease',
  tab: 'Tab',
  radioButton: 'Radio button',
  menuItem: 'Menu item',
  option: 'Option',
  slider: 'Slider',
  spinButton: 'Spin button',
  comboBox: 'Combo box',
  textField: 'Text field',
};

/**
 * The words the elements' ARIA gives now. A module's, not an injector's:
 * an element has no injector, and an app has one renderer, which sets them
 * as it's made (see LynxRendererFactory2), before the first element.
 */
let current = ENGLISH_ACCESSIBILITY_WORDS;

/** The words the elements' ARIA gives (see {@link current}). */
export const accessibilityWords = (): AccessibilityWords => current;

/**
 * @internal Sets the words the elements' ARIA gives from now on, which the
 * renderer takes from `ACCESSIBILITY_WORDS`.
 */
export const setAccessibilityWords = (words: AccessibilityWords): void => {
  current = words;
};
