import type { ElementRef } from '../types/lynx';

/**
 * Tells an element's LynxElement an attribute a main-thread script wrote to
 * it (MainThreadElement's setAttribute), so that the element keeps it when
 * it's rebuilt.
 *
 * A script writes straight to native, which is what it asked for and stays
 * as it is. But an element removed in one flush and put back in a later one
 * is rebuilt from what its LynxElement kept (its #recreateSubtree), and
 * unnoted, a script's attribute wasn't among them: a `text-maxline` a tap
 * set came back as the template had it.
 *
 * A hook rather than an import, as for script-styles.ts: the main-thread
 * module has no need of the element module, which installs it with its first
 * element. Before then no element has a LynxElement.
 */
type ScriptAttributeNoter = (
  element: ElementRef,
  name: string,
  value: unknown,
) => void;

let noter: ScriptAttributeNoter = () => {};

/**
 * Sets what noteScriptAttribute calls (see LynxElement's constructor).
 */
export const setScriptAttributeNoter = (note: ScriptAttributeNoter): void => {
  noter = note;
};

/**
 * Notes that a script wrote `value` to `element`'s attribute `name` (null or
 * undefined to take it away), for its LynxElement, if it has one.
 */
export const noteScriptAttribute = (
  element: ElementRef,
  name: string,
  value: unknown,
): void => noter(element, name, value);
