import type {
  AngularDiagnosticMessage,
  AngularDiagnostics,
} from './angular-diagnostics.js';
import type { LynxElementAttributes } from './lynx-element-attributes.js';

/**
 * How the build reports Angular's unknown-element and unknown-property
 * errors (NG8001, NG8002), such as a component used but left out of
 * `imports`, or a mistyped input:
 *
 * - `'warning'`, the default: as warnings, which leave the build passing.
 * - `'error'`: as errors, which fail it, as `ng test` and the editor do.
 * - `'off'`: not at all.
 *
 * A component needn't import LYNX_ELEMENTS for Lynx's elements and the
 * attributes their directives declare: with `'warning'` and `'error'`, what
 * the build leaves out is only what Angular would accept if it did.
 */
export type ElementChecks = 'warning' | 'error' | 'off';

/** The values `elementChecks` takes, for checking angular.json's. */
const LEVELS: readonly ElementChecks[] = ['warning', 'error', 'off'];

/**
 * The level a build uses: the plugin's own option wins, as `multiTouch`'s
 * does, since a plain rspeedy app has no Angular CLI build options to set it
 * in. Otherwise angular.json's `elementChecks` build option, and `'warning'`
 * without either.
 *
 * @param option - The plugin's `elementChecks` option.
 * @param buildOptions - The Angular CLI's build options, under `ng build` or
 *   `ng serve`.
 * @returns The level to report at.
 */
export const resolveElementChecks = (
  option: ElementChecks | undefined,
  buildOptions: Readonly<Record<string, unknown>> | undefined,
): ElementChecks => {
  const value = option ?? buildOptions?.['elementChecks'] ?? 'warning';
  if (!LEVELS.includes(value as ElementChecks)) {
    // A plain rspeedy app's lynx.config.ts may be JavaScript, which nothing
    // type-checks.
    throw new Error(
      `pluginAngularLynx(): elementChecks must be 'warning', 'error' or 'off', not ${JSON.stringify(value)}.`,
    );
  }
  return value as ElementChecks;
};

/**
 * What an unknown-element or unknown-property diagnostic names: the tag,
 * and for NG8002 the property bound on it. Undefined for any other
 * diagnostic. Its tag is undefined when the text has the phrase but not the
 * form this reads, which is then reported as it is.
 */
type UnknownElement = {
  readonly tag: string | undefined;
  readonly property?: string;
};

const UNKNOWN_ELEMENT = /'([^']+)' is not a known element/;
const UNKNOWN_PROPERTY =
  /Can't bind to '([^']+)' since it isn't a known property of '([^']+)'/;

const unknownElementIn = (
  text: string | undefined,
): UnknownElement | undefined => {
  if (text?.includes("isn't a known property of")) {
    const match = UNKNOWN_PROPERTY.exec(text);
    return match ? { tag: match[2], property: match[1] } : { tag: undefined };
  }
  if (text?.includes('is not a known element')) {
    return { tag: UNKNOWN_ELEMENT.exec(text)?.[1] };
  }
  return undefined;
};

/**
 * Whether Angular would have accepted the element or binding had the
 * component imported LYNX_ELEMENTS: a Lynx element's tag, or an attribute
 * the element's directive declares. On any other element, such as a
 * component's host, an attribute every Lynx element takes, which the
 * renderer sets on it as on a Lynx element. An unknown tag itself, such as a
 * component left out of `imports`, is never accepted.
 */
const coveredByLynxElements = (
  { tag, property }: UnknownElement,
  { elements, common }: LynxElementAttributes,
): boolean => {
  if (tag === undefined) return false;
  const known = elements.get(tag);
  if (known) return property === undefined || known.has(property);
  return property !== undefined && common.has(property);
};

/**
 * Says why a Lynx element's attribute was reported, which Angular's own
 * hints (an Angular component's input, CUSTOM_ELEMENTS_SCHEMA) don't fit.
 */
const withLynxNote = (
  message: AngularDiagnosticMessage,
  { tag, property }: UnknownElement,
  attributes: LynxElementAttributes,
): AngularDiagnosticMessage =>
  tag !== undefined && property !== undefined && attributes.elements.has(tag)
    ? {
        ...message,
        notes: [
          ...(message.notes ?? []),
          {
            text: `LYNX_ELEMENTS declares no '${property}' attribute for <${tag}>. If it's a directive's input, add the directive to the component's imports. If Lynx reads an attribute by that name, bind it with [attr.${property}].`,
          },
        ],
      }
    : message;

/**
 * Sorts one compile's Angular diagnostics by `elementChecks`. Angular
 * reports Lynx's elements, in a component that doesn't import
 * LYNX_ELEMENTS, as unknown elements with unknown properties: those it would
 * accept with the import are left out. The other unknown-element and
 * unknown-property diagnostics, such as a component left out of `imports` or
 * a mistyped input, which on the phone are a blank space or a binding that
 * goes nowhere, are reported at the level asked for, with their code frames.
 * Every other diagnostic keeps its own severity.
 *
 * @param diagnostics - What `compilation.diagnoseFiles()` returned.
 * @param level - The build's `elementChecks`.
 * @param attributes - LYNX_ELEMENTS' tags and attributes, or undefined when
 *   they couldn't be read, which reports no unknown elements, as `'off'`.
 * @returns The diagnostics to report, as errors and as warnings.
 */
export const sortAngularDiagnostics = (
  diagnostics: {
    errors?: readonly AngularDiagnosticMessage[];
    warnings?: readonly AngularDiagnosticMessage[];
  },
  level: ElementChecks,
  attributes: LynxElementAttributes | undefined,
): AngularDiagnostics => {
  const errors: AngularDiagnosticMessage[] = [];
  const warnings: AngularDiagnosticMessage[] = [];
  const sort = (
    message: AngularDiagnosticMessage,
    own: AngularDiagnosticMessage[],
  ): void => {
    const unknown = unknownElementIn(message.text);
    if (!unknown) {
      own.push(message);
      return;
    }
    if (
      level === 'off' ||
      !attributes ||
      coveredByLynxElements(unknown, attributes)
    ) {
      return;
    }
    (level === 'error' ? errors : warnings).push(
      withLynxNote(message, unknown, attributes),
    );
  };
  for (const message of diagnostics.errors ?? []) sort(message, errors);
  for (const message of diagnostics.warnings ?? []) sort(message, warnings);
  return { errors, warnings };
};
