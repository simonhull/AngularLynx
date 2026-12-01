// cspell:ignoreRegExp /_ngattr_[A-Za-z0-9_-]+/g
/**
 * A condition of an attribute selector the build plugin turned into a class
 * (its attribute-selectors.ts): the class, and for a selector with a value
 * its operator and value, and 1 with the `i` flag. The build plugin lists
 * them in the style index by attribute name (its style-index.ts).
 */
export type AttributeSelectorEntry =
  | readonly [className: string]
  | readonly [
      className: string,
      operator: '=' | '~=' | '|=' | '^=' | '$=' | '*=',
      value: string,
      insensitive?: 1,
    ];

type IndexWithAttributes = {
  readonly attributes?: Readonly<
    Record<string, readonly AttributeSelectorEntry[]>
  >;
};

/**
 * The style index's conditions by attribute name, read the first time they're
 * asked for: null when it has none, as in an app with no attribute selectors
 * or with the build's rewrite turned off. The build plugin prepends the index
 * to the main-thread script, so it's there before the app makes an element.
 */
let byName:
  | ReadonlyMap<string, readonly AttributeSelectorEntry[]>
  | null
  | undefined;

/**
 * The conditions the app's CSS has for attribute `name`, or undefined when it
 * has none, as for nearly every attribute an app sets.
 *
 * Lynx matches no attribute selector, so the build turns `.btn[disabled]`
 * into `.btn._ngattr_disabled`, and the element gets the class while its
 * attribute matches (see LynxElement.setAttribute).
 */
export const attributeSelectorsOf = (
  name: string,
): readonly AttributeSelectorEntry[] | undefined => {
  if (byName === undefined) {
    const attributes = (
      globalThis as { __angularLynxStyleIndex?: IndexWithAttributes }
    ).__angularLynxStyleIndex?.attributes;
    // A Map, so an attribute named `constructor` finds nothing, and a look-up
    // on each write of a `data-*` or ARIA attribute stays one call.
    byName = attributes ? new Map(Object.entries(attributes)) : null;
  }
  return byName === null ? undefined : byName.get(name);
};

/** Forgets the conditions read, for tests that change the style index. */
export const resetAttributeSelectors = (): void => {
  byName = undefined;
};

/** The ASCII capitals, the only letters the `i` flag folds. */
const ASCII_CAPITALS = /[A-Z]/g;

/**
 * `text` with its ASCII letters in lower case and every other character as
 * it is: CSS's `i` flag compares in ASCII case only, so `É` and `é` differ,
 * where toLowerCase() would fold them (and the Kelvin sign into `k`).
 */
const asciiLowerCase = (text: string): string =>
  text.replace(ASCII_CAPITALS, (letter) => letter.toLowerCase());

/** Whitespace, as CSS splits a `~=` selector's list of words by it. */
const WHITESPACE = /[ \t\n\r\f]+/;

/**
 * Whether an attribute with `value` meets `entry`'s condition, as a
 * browser's matching of the selector decides. A null or undefined value is
 * no attribute, as Angular removes it, and so is `false`, which a property
 * binding (`[disabled]="false"`) passes, as a browser's boolean properties
 * take the attribute away. Any other value is compared as the string the
 * attribute would hold.
 */
export const matchesAttributeSelector = (
  entry: AttributeSelectorEntry,
  value: unknown,
): boolean => {
  if (value == null || value === false) return false;
  if (entry.length === 1) return true;
  const [, operator, expected, insensitive] = entry;
  let actual = String(value);
  let wanted = expected;
  if (insensitive) {
    actual = asciiLowerCase(actual);
    wanted = asciiLowerCase(wanted);
  }
  switch (operator) {
    case '=':
      return actual === wanted;
    case '~=':
      return (
        wanted !== '' &&
        !WHITESPACE.test(wanted) &&
        actual.split(WHITESPACE).includes(wanted)
      );
    case '|=':
      return actual === wanted || actual.startsWith(`${wanted}-`);
    case '^=':
      return wanted !== '' && actual.startsWith(wanted);
    case '$=':
      return wanted !== '' && actual.endsWith(wanted);
    case '*=':
      return wanted !== '' && actual.includes(wanted);
  }
};

/**
 * The classes of the conditions an attribute with `value` meets, of
 * `entries`, for an element built without a LynxElement (a static block, see
 * static-block.ts).
 */
export const attributeSelectorClasses = (
  entries: readonly AttributeSelectorEntry[],
  value: unknown,
): string[] =>
  entries
    .filter((entry) => matchesAttributeSelector(entry, value))
    .map(([className]) => className);
