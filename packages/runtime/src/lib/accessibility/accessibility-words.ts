import {
  type EnvironmentProviders,
  InjectionToken,
  makeEnvironmentProviders,
} from '@angular/core';
import {
  type AccessibilityWords,
  ENGLISH_ACCESSIBILITY_WORDS,
} from '../lynx-element/aria-words';

/**
 * The words VoiceOver and TalkBack say for the ARIA states and roles that
 * Lynx has no state or trait for, which the renderer gives as text: "Checked"
 * for `aria-checked="true"`, "Expanded", "40%" for a progress bar's
 * `aria-valuenow`, TalkBack's name for `role="tab"`, and so on. `@blotch/ui`'s
 * checkbox, switch and slider say theirs in the same words.
 *
 * English unless the app provides its own with provideAccessibilityWords().
 * The renderer reads them once, as the app starts.
 */
export const ACCESSIBILITY_WORDS = new InjectionToken<AccessibilityWords>(
  'ACCESSIBILITY_WORDS',
  { providedIn: 'root', factory: () => ENGLISH_ACCESSIBILITY_WORDS },
);

/**
 * Provides the words screen readers say for ARIA states and roles (see
 * {@link ACCESSIBILITY_WORDS}): the ones given replace the English ones, and
 * the rest stay English.
 *
 * Give a function to translate them with `$localize`: it runs when the app
 * starts, after main.ts has loaded the translations, where an object in
 * app.config.ts would be made as it's imported, before them.
 *
 * @usageNotes
 * ```typescript
 * bootstrapApplication(App, {
 *   providers: [
 *     provideRenderer(),
 *     provideAccessibilityWords(() => ({
 *       checked: $localize`:@@a11y.checked:Checked`,
 *       unchecked: $localize`:@@a11y.unchecked:Unchecked`,
 *       percent: (percent) => $localize`:@@a11y.percent:${percent}:percent:%`,
 *     })),
 *   ],
 * });
 * ```
 */
export const provideAccessibilityWords = (
  words: Partial<AccessibilityWords> | (() => Partial<AccessibilityWords>),
): EnvironmentProviders =>
  makeEnvironmentProviders([
    {
      provide: ACCESSIBILITY_WORDS,
      useFactory: (): AccessibilityWords => ({
        ...ENGLISH_ACCESSIBILITY_WORDS,
        ...(typeof words === 'function' ? words() : words),
      }),
    },
  ]);
