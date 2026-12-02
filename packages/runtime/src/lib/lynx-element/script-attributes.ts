import type { ElementRef } from '../types/lynx';

/**
 * Gives an element's LynxElement the attributes a main-thread script sets
 * (MainThreadElement's setAttribute), so that they go through the same path
 * as the element's template attributes.
 *
 * A removed element that's put back gets a new native element, with the
 * attributes its LynxElement kept (its #recreateSubtree). One a script wrote
 * straight to native with `__SetAttribute` wasn't kept, so the element lost
 * it when projected content in an `@if` was toggled off and on (issue #1133).
 * A whole `style` sits under the styles set one at a time, as Renderer2's
 * does (see setInlineStyles): a script's setStyleProperty() keys are kept,
 * as `[style.x]` bindings' are. A static block's elements have no
 * LynxElement, so a script's attributes on them go straight to native.
 *
 * Through the LynxElement, a script's `class`, `style`, `id` and `data-*`
 * also reach native through the calls Lynx takes them with (`__SetClasses`,
 * `__SetInlineStyles`, `__SetID`, `__SetDataset`), as a template's do, and its
 * ARIA attributes give the Lynx ones VoiceOver and TalkBack read.
 *
 * A hook rather than an import, as for script-styles.ts: the main-thread
 * module has no need of the element module, which installs it with its first
 * element. Before then no element has a LynxElement.
 */
type ScriptAttributeWriter = (
  element: ElementRef,
  name: string,
  value: unknown,
) => boolean;

let writer: ScriptAttributeWriter = () => false;

/**
 * Sets what writeScriptAttribute calls (see LynxElement's constructor).
 */
export const setScriptAttributeWriter = (
  write: ScriptAttributeWriter,
): void => {
  writer = write;
};

/**
 * Has the element's LynxElement set the attribute as a script's: true if it
 * has one and it was set, false if the caller has to write it to native
 * itself. A null or undefined value removes it, as it does from native.
 */
export const writeScriptAttribute = (
  element: ElementRef,
  name: string,
  value: unknown,
): boolean => writer(element, name, value);
