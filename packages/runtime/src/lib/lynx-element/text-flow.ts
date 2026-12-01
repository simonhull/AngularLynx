/**
 * What text written for the browser needs from its surroundings on Lynx:
 * which text styles an element takes from its ancestors (inheritance), and
 * whether text and inline tags beside each other share a line (inline flow).
 *
 * Lynx inherits neither. A `<text>` doesn't take its parent's `color` (only
 * `font-size`, which the build plugin has Lynx inherit), and only a `<text>`
 * lays text out in lines, so `<div>Hi
 * <b>there</b></div>` has no line to share. The runtime puts such text and
 * tags in an anonymous `<text>` (see LynxElement's #regroup), and gives the
 * elements that stand for HTML's text the inherited styles through CSS
 * variables, which Lynx does pass down to descendants: the build plugin copies
 * each inheritable declaration in the app's CSS to a variable of its own
 * (`color: red` also sets `--angular-lynx-color: red`, see its
 * text-inheritance.ts), and those elements read the variables.
 *
 * Elements written as Lynx elements (`<view>`, `<text>`) never read them,
 * so they look as they always have, apart from the inherited `font-size`.
 */

/**
 * The text properties an element takes from its parent, as on the web: the
 * list Lynx inherits with `enableCSSInheritance` turned on. The build
 * plugin keeps its own copy (`packages/rsbuild-plugin-angular-lynx/src/
 * text-inheritance.ts`), and a test there keeps the two the same: the bit
 * each one has in the style index is its position here.
 */
export const INHERITED_TEXT_PROPERTIES: readonly string[] = [
  'color',
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'letter-spacing',
  'line-height',
  'text-align',
  'text-decoration',
  'text-shadow',
  'direction',
];

/** The CSS variable the build copies an inheritable property to. */
export const inheritanceVariable = (property: string): string =>
  `--angular-lynx-${property}`;

/**
 * The class of every element with an HTML text tag or an anonymous `<text>`
 * inside it (see LynxElement's #passTextStyles). The build puts its copies of
 * text styles to variables in rules narrowed to it, so the elements with
 * nothing inside to read them, such as a screen of `<text>`s, don't pay for
 * them: an element that sets custom properties has its whole set copied and
 * resolved by Lynx, where one that sets none shares its parent's. The build
 * plugin keeps its own copy, kept the same by a test.
 */
export const INHERITANCE_CLASS = '_nginherit';

/**
 * The class of every Lynx `<text>` (one written as `<text>`) with
 * INHERITANCE_CLASS. The build narrows the copies of a rule whose selector
 * names `text`, such as the theme's `view > text`, to it instead (see the
 * build plugin's text-inheritance.ts). An HTML text tag is a `<text>` too, so
 * such a rule matches it natively, but on the web no `text` selector matches
 * a `<p>`: with INHERITANCE_CLASS alone, the theme's copy on a `<p>` set
 * `--foreground` for the inline tags in it, hiding the color around the `<p>`
 * (issue #610). It's one class, as INHERITANCE_CLASS is, so the copies keep
 * the specificity they had against each other.
 */
export const LYNX_TEXT_INHERITANCE_CLASS = '_nginherit-text';

/** Every inheritable property, as a bitmask (see INHERITED_TEXT_PROPERTIES). */
export const ALL_TEXT_PROPERTIES = (1 << INHERITED_TEXT_PROPERTIES.length) - 1;

/**
 * The bit in a style index entry for a rule that can change how an element
 * lays out its children: `display` other than block (`flex`, `grid`), or a
 * horizontal `linear-orientation`. Above the text properties' bits.
 */
export const LAYOUT_FLAG = 1 << INHERITED_TEXT_PROPERTIES.length;

/**
 * The bit in a style index entry for a rule whose `font-size` makes the size
 * around the element smaller, reading it from the parent's variable: the
 * build's `<small>`, `<sub>` and `<sup>` rule, `calc(var(--angular-lynx-
 * font-size, 14px) / 1.2)`. Such a rule has no copy to pass its size to the
 * text inside (a copy would refer to itself), so the index gives it this bit
 * instead of the `font-size` one, which says a copy passes the size on, and
 * the runtime gives the text inside a class that divides it again (see
 * smallerClassFor). Above LAYOUT_FLAG, as in the build plugin's
 * style-index.ts.
 */
export const SMALLER_FLAG = LAYOUT_FLAG << 1;

/**
 * The bit in a style index entry for a rule that sets a `vertical-align`.
 * The index's `verticalAligns` holds each such rule's distance, which
 * LynxElement gives the HTML text tags inside the tag it moves (see
 * baselineShiftFor). Above SMALLER_FLAG, as in the build plugin's
 * style-index.ts.
 */
export const VERTICAL_ALIGN_FLAG = SMALLER_FLAG << 1;

/**
 * The bit in a style index entry for a rule whose `font-size` is relative
 * to the parent's (see isRelativeFontSize), which it has with the
 * `font-size` bit. Its copy is `1em` (see relativeSizeCopy), so the text
 * inside reads the size of its own parent, not that of the tag the rule
 * styles: the runtime gives none of it a class for its level of `<small>`s
 * (see smallerClassFor), whose division counts from that tag. Above
 * VERTICAL_ALIGN_FLAG, as in the build plugin's style-index.ts.
 */
export const RELATIVE_SIZE_FLAG = VERTICAL_ALIGN_FLAG << 1;

/**
 * Whether a `font-size` is relative to the parent's size: a length in `em`
 * or a percentage, alone or in a `calc()`, but not `rem`, which is the
 * root's. The build plugin reads the stylesheet's values the same way (its
 * isRelativeFontSize), and a test keeps the two the same.
 */
export const isRelativeFontSize = (value: string): boolean =>
  /(?:^|[^\w.-])[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:em|%)(?![\w-])/i.test(value);

/**
 * What a declaration's value is copied to its inheritance variable as (see
 * inheritanceCopiesFor): as written, but `1em` for a relative `font-size`.
 *
 * A custom property keeps its value as written, so a copy of `2em` made each
 * HTML text tag that reads it twice its parent's size: in `<p style=
 * "font-size: 2em">Total: <b>12</b></p>` the `<b>` drew at four times the
 * size around the `<p>`, and a tag inside it at eight (issue #701). The copy
 * can't be the size it makes either: it would have to read the variable from
 * above, which on the element that sets it is its own, a cycle that leaves it
 * unset on iOS, Android and the web alike. `1em` is the size of the parent of
 * the tag that reads it, which is the size the tag would inherit: the `<p>`'s
 * for the `<b>`, the `<b>`'s for a tag inside it, each the `<p>`'s size. A
 * `<view>` between them passes the size down too, as the build has Lynx
 * inherit `font-size` (`customCSSInheritanceList`, issue #685).
 */
export const relativeSizeCopy = (property: string, value: string): string =>
  property === 'font-size' && isRelativeFontSize(value) ? '1em' : value;

/**
 * How far a `vertical-align` moves the text off the baseline: the `em` of
 * the element's own size, plus pixels (see the build plugin's
 * style-index.ts).
 */
export type BaselineDistance = readonly [em: number, px: number];

/**
 * The distance a `vertical-align` value moves the text by, or null for one
 * with no fixed length: a keyword such as `super` or `middle`, which Lynx
 * places by the line, a percentage of the line height, a `calc()` or a
 * `var()`, or any other unit. `baseline` and `0` don't move it. The build
 * plugin reads the stylesheet's values the same way (its
 * parseVerticalAlign), and a test keeps the two the same.
 */
export const parseVerticalAlign = (value: string): BaselineDistance | null => {
  const length = value.trim().toLowerCase();
  if (length === 'baseline' || length === '0') return [0, 0];
  const match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(em|px)$/.exec(length);
  if (!match) return null;
  const amount = Number(match[1]) + 0;
  return match[2] === 'em' ? [amount, 0] : [0, amount];
};

/**
 * One of the HTML text tags in baselineShiftFor's chain: the style index
 * flags of its rules and of its inline size, and its `vertical-align`'s
 * distance (undefined where it sets none, null where the runtime can't tell
 * it, see matchedVerticalAlignFor).
 */
export type ShiftLink = readonly [
  flags: number,
  distance: BaselineDistance | null | undefined,
];

/**
 * How far a browser moves the text of an HTML text tag off the line's
 * baseline, from its own `vertical-align` and those of the HTML text tags
 * above it, nearest first (`chain[0]` is the tag's own): in the tag's own
 * `em`, plus pixels. Null when it can't tell, or no tag above it moves it.
 *
 * A browser moves an inline box relative to its parent's baseline, so the
 * text inside a `<sup>` rises with it, and a `<sup>` in a `<sup>` rises by
 * both. Lynx doesn't: on iOS a `vertical-align` moves only the text of the
 * `<text>` that has it, so in `x<sup>n<b>2</b></sup>` the "2" stayed on the
 * line, and on iOS and Android an inner `<text>`'s offset replaces the one
 * around it (issue #682). An app's own rule, such as `.exp {
 * vertical-align: 0.5em }`, does the same (issue #715).
 *
 * A pixel distance moves the tag as far whatever its size. One in `em` is
 * in the size of the tag that has it, so it counts for more in a tag that's
 * smaller: 1.2 times for each `<small>`, `<sub>` or `<sup>` between them
 * (see smallerClassFor), past which MAX_SMALLER_LEVELS keeps the text the
 * same size. A tag whose rules or inline style set its size
 * (FONT_SIZE_FLAG) passes the size to the tags inside it, through its copy,
 * so they're measured from it, but the runtime doesn't know its size against
 * the tags above it: an `em` distance from above it can't be measured.
 *
 * It can't tell when one of them sets a `vertical-align` it can't copy (a
 * null distance), such as `super`.
 */
export const baselineShiftFor = (
  chain: readonly ShiftLink[],
): BaselineDistance | null => {
  // Each tag's level of smaller tags below the nearest one above it that
  // sets its size, itself included, and that tag's place in the chain (the
  // chain's length where none does): two tags with the same one have sizes
  // the runtime knows against each other.
  const levels: number[] = [];
  const sizedBy: number[] = [];
  let sizer = chain.length;
  let count = 0;
  for (let index = chain.length - 1; index >= 0; index--) {
    const flags = chain[index]![0];
    if (flags & FONT_SIZE_FLAG) {
      sizer = index;
      count = 0;
    } else if (flags & SMALLER_FLAG) count++;
    levels[index] = Math.min(count, MAX_SMALLER_LEVELS);
    sizedBy[index] = sizer;
  }
  let em = 0;
  let px = 0;
  // Whether a tag above moves it: a tag that moves alone has its own rule,
  // which draws it where a browser does.
  let moved = false;
  for (const [index, [, distance]] of chain.entries()) {
    if (distance === null) return null;
    if (distance) {
      const [ownEm, ownPx] = distance;
      if (index > 0 && (ownEm || ownPx)) moved = true;
      if (ownEm && index > 0) {
        if (sizedBy[index] !== sizedBy[0]) return null;
        em += ownEm * 1.2 ** (levels[0]! - levels[index]!);
      } else em += ownEm;
      px += ownPx;
    }
  }
  const round = (n: number): number =>
    // Rounded, so the same distance always writes the same style, and
    // without a -0.
    Math.round(n * 10000) / 10000 + 0;
  return moved ? [round(em), round(px)] : null;
};

/**
 * The distance to write inline on the first tag of `chain` (see
 * baselineShiftFor): that of the whole chain, or where the runtime can't
 * tell it or Lynx can't take it, that of the longest part of the chain from
 * the tag up that it can. Lynx drops an inline `vertical-align:
 * calc(0.4em + 10px)`, which drew the tag on the line (iOS 27 Simulator,
 * Lynx Explorer, November 2026), and the tag's size in pixels isn't known
 * here to add the two up, so a distance in both units is one it can't take.
 *
 * A `<b>` in a `<sup>` inside a tag the runtime can't follow (one raised by
 * `super`, or by `0.5em` above a tag with a size of its own, or by `10px`)
 * still rises with the `<sup>`'s own text, which its rule moves: a tag that
 * shared none of the distance would sit on the line on iOS (review of
 * #735). The `<sup>` itself, which nothing between moves, keeps its rule's.
 */
export const inlineBaselineShift = (
  chain: readonly ShiftLink[],
): BaselineDistance | null => {
  for (let length = chain.length; length > 1; length--) {
    const shift = baselineShiftFor(chain.slice(0, length));
    if (shift && !(shift[0] && shift[1])) return shift;
  }
  return null;
};

/** The `font-size` bit in the style index. */
export const FONT_SIZE_FLAG =
  1 << INHERITED_TEXT_PROPERTIES.indexOf('font-size');

/**
 * The most levels of `<small>`, `<sub>` and `<sup>` the build has a class
 * for (see smallerClassFor). Text deeper than that draws at this level's
 * size, already under half the size around the first tag.
 */
export const MAX_SMALLER_LEVELS = 5;

/** The prefix of the classes smallerClassFor names. */
export const SMALLER_CLASS_PREFIX = '_ngsmaller-';

/**
 * The class that draws text inside `levels` `<small>`, `<sub>` or `<sup>`
 * tags below the nearest ancestor that passes its size on: the build's
 * `._ngsmaller-2 { font-size: calc(var(--angular-lynx-font-size, 14px) /
 * 1.44) }` and the like (styles/html-text-tags.css in the build plugin),
 * which divides the size from that ancestor's variable by 1.2 for each, as
 * Chrome draws nested `smaller` text.
 *
 * A class, not an inline `font-size`: Lynx resolves a `var()` inside a
 * `calc()` in a stylesheet, but not in an inline style, where the text drew
 * at a few pixels (iOS 27 Simulator, Lynx Explorer, November 2026), though an
 * inline `var()` alone, or a `calc()` of lengths, works.
 */
export const smallerClassFor = (levels: number): string =>
  `${SMALLER_CLASS_PREFIX}${Math.min(levels, MAX_SMALLER_LEVELS)}`;

/**
 * The inline declarations that give an element the inherited value of each
 * text property not in `ownProperties`, the ones its own rules may set. They
 * go ahead of the app's own inline style, which wins over them. A variable no
 * ancestor sets leaves its property as it would be without the declaration,
 * on iOS, Android and the web alike.
 */
export const inheritanceStyleFor = (ownProperties: number): string =>
  INHERITED_TEXT_PROPERTIES.filter((_, bit) => !(ownProperties & (1 << bit)))
    .map((property) => `${property}: var(${inheritanceVariable(property)})`)
    .join('; ');

/** Each inheritable property's bit (see INHERITED_TEXT_PROPERTIES). */
const TEXT_PROPERTY_BITS: ReadonlyMap<string, number> = new Map(
  INHERITED_TEXT_PROPERTIES.map((property, bit) => [property, 1 << bit]),
);

/**
 * The bit of an inheritable text property (see INHERITED_TEXT_PROPERTIES),
 * or 0 for any other.
 */
export const textPropertyBit = (property: string): number =>
  TEXT_PROPERTY_BITS.get(property) ?? 0;

/**
 * The declarations of an inline style string, split at each `;` outside a
 * quoted string and outside parentheses: a `;` inside `content: "a;b"` or
 * `url(data:image/png;base64,…)` is part of the value. Splitting there cut
 * a declaration in two, which the runtime wrote back when it took another
 * declaration out of the string (see LynxElement's removeStyle).
 */
export const splitDeclarations = (style: string): string[] => {
  const declarations: string[] = [];
  let start = 0;
  let quote = '';
  let depth = 0;
  for (let index = 0; index < style.length; index++) {
    const char = style[index];
    if (quote) {
      // A backslash keeps the next character in the string, quote or not.
      if (char === '\\') index++;
      else if (char === quote) quote = '';
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '(') {
      depth++;
    } else if (char === ')') {
      depth = Math.max(0, depth - 1);
    } else if (char === ';' && depth === 0) {
      declarations.push(style.slice(start, index));
      start = index + 1;
    }
  }
  declarations.push(style.slice(start));
  return declarations;
};

/**
 * The inheritable text properties an element's inline style sets, with their
 * values: its style="..." string's, then its `[style.x]` styles', which win
 * over the string's as Lynx draws them (see LynxElement's #setsVariables).
 * Null when it sets none.
 */
export const inlineTextStyles = (
  inlineStyle: string | null,
  styleKeys: ReadonlyMap<string, unknown> | null,
): Map<string, string> | null => {
  let styles: Map<string, string> | null = null;
  if (inlineStyle) {
    for (const declaration of splitDeclarations(inlineStyle)) {
      const colon = declaration.indexOf(':');
      if (colon <= 0) continue;
      const property = declaration.slice(0, colon).trim().toLowerCase();
      const value = declaration.slice(colon + 1).trim();
      if (value && TEXT_PROPERTY_BITS.has(property)) {
        (styles ??= new Map()).set(property, value);
      }
    }
  }
  if (styleKeys) {
    for (const [property, value] of styleKeys) {
      if (value != null && value !== '' && TEXT_PROPERTY_BITS.has(property)) {
        (styles ??= new Map()).set(property, String(value));
      }
    }
  }
  return styles;
};

/**
 * The properties in `styles` (see inlineTextStyles), as a bitmask, with
 * RELATIVE_SIZE_FLAG for a relative `font-size`.
 */
export const textPropertyFlags = (
  styles: ReadonlyMap<string, string> | null,
): number => {
  let flags = 0;
  if (!styles) return flags;
  for (const property of styles.keys()) flags |= textPropertyBit(property);
  // A relative size passes `1em` down, as a rule's does (see
  // RELATIVE_SIZE_FLAG). With the bit, a change from `2em` to `20px` changes
  // the flags, so the tags inside work out their level of `<small>`s again.
  const size = styles.get('font-size');
  if (size !== undefined && isRelativeFontSize(size)) {
    flags |= RELATIVE_SIZE_FLAG;
  }
  return flags;
};

/**
 * The declarations that copy an element's inline text styles (see
 * inlineTextStyles) to the variables HTML text tags inside it read, as the
 * build copies its rules' (see the build plugin's text-inheritance.ts). The
 * build sees only the stylesheets, so without these a `<text style="font-size:
 * 18px">` passed nothing down to the `<b>` inside (issue #690). As there, a
 * copy drops `!important`, which a variable can't have, and a value that
 * reads its own variable has none: it would refer to itself, which is
 * invalid, and hide the value from above too. A relative `font-size` is
 * copied as `1em` (see relativeSizeCopy).
 */
export const inheritanceCopiesFor = (
  styles: ReadonlyMap<string, string> | null,
): string => {
  if (!styles) return '';
  const copies: string[] = [];
  for (const [property, value] of styles) {
    const variable = inheritanceVariable(property);
    if (new RegExp(`var\\(\\s*${variable}\\s*[,)]`, 'i').test(value)) continue;
    const copy = relativeSizeCopy(
      property,
      value.replace(/\s*!important\s*$/i, ''),
    );
    copies.push(`${variable}: ${copy}`);
  }
  return copies.join('; ');
};

/**
 * One step up from a selector's subject, nearest first: the combinator
 * between it and the compound below it (`>` for a child, ` ` for a
 * descendant), and the tokens the ancestor's compound requires.
 */
type AncestorStep = readonly [combinator: '>' | ' ', tokens: readonly string[]];

/**
 * What the build tells the runtime about the app's CSS: for each rule that
 * sets an inheritable text property or changes layout, the classes (and id,
 * as `#id`, or Lynx tag, as `<tag>`) its selector's last part requires,
 * which of those it sets, what the rest of its selector requires of the
 * element's ancestors (left out when nothing), and 1 if it applies only in a
 * state the runtime can't see, such as `:active`. The build plugin prepends
 * it to the main-thread script as `globalThis.__angularLynxStyleIndex` (see
 * its style-index.ts).
 */
type StyleIndex = {
  readonly rules: readonly (readonly [
    tokens: readonly string[],
    flags: number,
    ancestors?: readonly AncestorStep[],
    inState?: 1,
  ])[];
  /**
   * Each rule that sets a `vertical-align`, with its distance (null when the
   * runtime can't copy it) and its place in the cascade: its specificity,
   * the stylesheet it's in and its place there (see the build plugin's
   * VerticalAlignRule).
   */
  readonly verticalAligns?: readonly (readonly [
    tokens: readonly string[],
    ancestors: readonly AncestorStep[],
    distance: BaselineDistance | null,
    specificity: number,
    sheet: number,
    order: number,
  ])[];
  /**
   * Each rule that sets `quotes`, with its value as written (null when the
   * runtime can't tell where it applies) and its place in the cascade, as
   * in `verticalAligns`, an `!important` one ranked above the others (see
   * the build plugin's QuotesRule). Left out when there are none.
   */
  readonly quotes?: readonly (readonly [
    tokens: readonly string[],
    ancestors: readonly AncestorStep[],
    value: string | null,
    rank: number,
    sheet: number,
    order: number,
  ])[];
  /**
   * Each rule's value of a property Angular's `animate.enter` and
   * `animate.leave` read with `getComputedStyle()`, by the property's place
   * in ANIMATION_TIMING_PROPERTIES (null when the runtime can't tell it),
   * and its place in the cascade, as in `quotes` (see the build plugin's
   * AnimationTimingRule). Left out when there are none.
   */
  readonly animations?: readonly (readonly [
    tokens: readonly string[],
    ancestors: readonly AncestorStep[],
    property: number,
    value: string | null,
    rank: number,
    sheet: number,
    order: number,
  ])[];
};

/**
 * The CSS properties Angular's `animate.enter` and `animate.leave` read with
 * `getComputedStyle()`, in the order the style index names them by (see
 * animation-timing.ts). The build plugin's list, kept the same by a test.
 */
export const ANIMATION_TIMING_PROPERTIES = [
  'animation-name',
  'animation-duration',
  'animation-delay',
  'animation-iteration-count',
  'transition-property',
  'transition-duration',
  'transition-delay',
] as const;

/**
 * The rank the build gives an `!important` declaration of `quotes`, added
 * to its selector's specificity, which is never as high: it beats any rule
 * without one, as in a browser. The build plugin's IMPORTANT_RANK, kept the
 * same by a test.
 */
export const IMPORTANT_RANK = 1e9;

/**
 * A rule the cascade ranks, by the first token it requires: what else it
 * requires, its specificity (or rank), and its stylesheet and place there.
 */
type CascadeRule = {
  readonly rest: readonly string[];
  readonly ancestors: readonly AncestorStep[];
  readonly specificity: number;
  readonly sheet: number;
  readonly order: number;
};

/** A `vertical-align` rule, by the first token it requires. */
type IndexedVerticalAlign = CascadeRule & {
  readonly distance: BaselineDistance | null;
};

/** A `quotes` rule, by the first token it requires. */
type IndexedQuotes = CascadeRule & { readonly value: string | null };

/** A rule's value of an animation timing property, by its first token. */
type IndexedAnimationTiming = CascadeRule & { readonly value: string | null };

/** Rules the cascade ranks, by the first token each requires. */
type CascadeRules<R extends CascadeRule> = {
  /** Those whose selector's last part requires nothing. */
  readonly any: readonly R[];
  readonly byToken: ReadonlyMap<string, readonly R[]>;
};

/**
 * Sorts a list of ranked rules by the first token each requires.
 */
const cascadeRulesOf = <R extends CascadeRule>(
  rules: readonly (readonly [tokens: readonly string[], rule: R])[],
): CascadeRules<R> => {
  const any: R[] = [];
  const byToken = new Map<string, R[]>();
  for (const [[first], rule] of rules) {
    if (first === undefined) any.push(rule);
    else {
      const list = byToken.get(first) ?? [];
      list.push(rule);
      byToken.set(first, list);
    }
  }
  return { any, byToken };
};

/** A rule, by the first token it requires: what else it requires. */
type IndexedRule = {
  readonly rest: readonly string[];
  readonly flags: number;
  readonly ancestors: readonly AncestorStep[];
  readonly inState: boolean;
};

/** The index, by the first token each rule requires. */
type IndexedRules = {
  /** What the rules whose selector's last part requires nothing set. */
  readonly any: number;
  /** Those rules, for matchedStyleFlagsFor. */
  readonly anyRules: readonly IndexedRule[];
  readonly byToken: ReadonlyMap<string, readonly IndexedRule[]>;
  /**
   * Whether a text property's rule requires an ancestor, so an element's
   * text styles can change when its ancestors' classes do.
   */
  readonly hasAncestorRules: boolean;
  /**
   * The tokens those rules require of an ancestor: a class change can change
   * which of them apply below the element only if it adds or removes one.
   */
  readonly ancestorTokens: ReadonlySet<string>;
  /** The `vertical-align` rules. */
  readonly verticalAligns: CascadeRules<IndexedVerticalAlign>;
  /** The `quotes` rules. */
  readonly quotes: CascadeRules<IndexedQuotes>;
  /**
   * The tokens the `quotes` rules require, of the element or an ancestor: a
   * class change can change the marks of a `<q>` only if it adds or removes
   * one.
   */
  readonly quotesTokens: ReadonlySet<string>;
  /**
   * The animation timing rules, by the property's place in
   * ANIMATION_TIMING_PROPERTIES.
   */
  readonly animations: readonly CascadeRules<IndexedAnimationTiming>[];
};

let indexed: IndexedRules | null | undefined;

const readIndex = (): IndexedRules | null => {
  if (indexed !== undefined) return indexed;
  const index = (globalThis as { __angularLynxStyleIndex?: StyleIndex })
    .__angularLynxStyleIndex;
  if (!index) return (indexed = null);
  let any = 0;
  let hasAncestorRules = false;
  const ancestorTokens = new Set<string>();
  const anyRules: IndexedRule[] = [];
  const byToken = new Map<string, IndexedRule[]>();
  for (const [tokens, flags, ancestors = [], inState] of index.rules) {
    const [first, ...rest] = tokens;
    const rule = { rest, flags, ancestors, inState: inState === 1 };
    // A smaller size's rule counts too: where it applies decides the levels
    // of <small> an HTML text tag is in (see LynxElement's #sizeChain),
    // and so does a vertical-align's, which decides how far the tags inside
    // it move (see baselineShiftFor).
    if (
      ancestors.length &&
      flags & (ALL_TEXT_PROPERTIES | SMALLER_FLAG | VERTICAL_ALIGN_FLAG)
    ) {
      hasAncestorRules = true;
      for (const [, required] of ancestors) {
        for (const token of required) ancestorTokens.add(token);
      }
    }
    if (first === undefined) {
      any |= flags;
      anyRules.push(rule);
    } else {
      const list = byToken.get(first) ?? [];
      list.push(rule);
      byToken.set(first, list);
    }
  }
  const verticalAligns = cascadeRulesOf(
    (index.verticalAligns ?? []).map(
      ([tokens, ancestors, distance, specificity, sheet, order]) =>
        [
          tokens,
          {
            rest: tokens.slice(1),
            ancestors,
            distance,
            specificity,
            sheet,
            order,
          },
        ] as const,
    ),
  );
  const quotes = cascadeRulesOf(
    (index.quotes ?? []).map(
      ([tokens, ancestors, value, specificity, sheet, order]) =>
        [
          tokens,
          {
            rest: tokens.slice(1),
            ancestors,
            value,
            specificity,
            sheet,
            order,
          },
        ] as const,
    ),
  );
  const quotesTokens = new Set<string>();
  for (const [tokens, ancestors] of index.quotes ?? []) {
    for (const token of tokens) quotesTokens.add(token);
    for (const [, required] of ancestors) {
      for (const token of required) quotesTokens.add(token);
    }
  }
  const animations = ANIMATION_TIMING_PROPERTIES.map((_, property) =>
    cascadeRulesOf(
      (index.animations ?? [])
        .filter((rule) => rule[2] === property)
        .map(
          ([tokens, ancestors, , value, specificity, sheet, order]) =>
            [
              tokens,
              {
                rest: tokens.slice(1),
                ancestors,
                value,
                specificity,
                sheet,
                order,
              },
            ] as const,
        ),
    ),
  );
  return (indexed = {
    animations,
    any,
    anyRules,
    byToken,
    hasAncestorRules,
    ancestorTokens,
    verticalAligns,
    quotes,
    quotesTokens,
  });
};

/**
 * @internal Forgets the index read, for tests that set another.
 */
export const resetStyleIndex = (): void => {
  indexed = undefined;
};

/**
 * Display utilities a stylesheet may set, for when there's no style index
 * (a unit test, or a build without the plugin): Tailwind's names, with any
 * variant prefix (`md:flex`).
 */
const LAYOUT_UTILITIES = new Set([
  'flex',
  'inline-flex',
  'grid',
  'inline-grid',
  'contents',
]);

/**
 * The classes the renderer adds, which no app rule sets a style with.
 */
const isRendererClass = (name: string): boolean =>
  name.startsWith('_ngcontent-') ||
  name.startsWith('_nghost-') ||
  name.startsWith('_ngtag-') ||
  name.startsWith('_ngattr-') ||
  name.startsWith(SMALLER_CLASS_PREFIX) ||
  name === ANONYMOUS_TEXT_CLASS ||
  name === INHERITANCE_CLASS ||
  name === LYNX_TEXT_INHERITANCE_CLASS;

/**
 * The flags of every rule in the app's CSS that may apply to an element with
 * these tokens (classes, `#id`, `<tag>`). It can say a rule applies when its
 * selector needs an ancestor or a state the element hasn't. LynxElement reads
 * it for layout, where counting such a rule only keeps an element's children
 * as they are rather than regrouping them into lines. For text styles, where
 * it would keep an element from inheriting, matchedStyleFlagsFor checks the
 * rest of the selector.
 */
export const styleFlagsFor = (tokens: ReadonlySet<string>): number => {
  const index = readIndex();
  if (!index) return fallbackFlags(tokens);
  let flags = index.any;
  for (const token of tokens) {
    for (const rule of index.byToken.get(token) ?? []) {
      if (rule.rest.every((other) => tokens.has(other))) flags |= rule.flags;
    }
  }
  return flags;
};

/**
 * The flags of the rules in the app's CSS that apply to an element with
 * these tokens, whose ancestors, nearest first, have the tokens
 * `ancestorAt` gives (undefined past the root). Unlike styleFlagsFor, a rule
 * whose selector needs an ancestor the element hasn't doesn't count. What it
 * can't check (a sibling, an attribute, a structural pseudo-class such as
 * `:first-child`) it still counts.
 *
 * A rule that applies only in a state such as `:active`, which the runtime
 * can't see, counts when `inState` is true. LynxElement's #applyInheritance
 * asks so for an HTML text tag's own rules: one it doesn't count gets the
 * inherited value inline, which would win over the rule while the state
 * holds. #drawnAtDefault doesn't, for a Lynx `<text>` around an inline tag:
 * one it counts lets the tag take its ancestors' text style while the
 * `<text>` draws at the default (issue #652).
 *
 * Both are worked out again when an ancestor's classes change (see
 * LynxElement's #ancestorsChanged). Counting a rule whose ancestor isn't
 * there left an HTML text tag at Lynx's default rather than inheriting
 * (issue #667).
 */
export const matchedStyleFlagsFor = (
  tokens: ReadonlySet<string>,
  ancestorAt: (index: number) => ReadonlySet<string> | undefined,
  inState = false,
): number => {
  const index = readIndex();
  if (!index) return fallbackFlags(tokens);
  const matches = (rule: IndexedRule): boolean =>
    (inState || !rule.inState) &&
    rule.rest.every((other) => tokens.has(other)) &&
    ancestorsMatch(rule.ancestors, 0, 0, ancestorAt);
  let flags = 0;
  for (const rule of index.anyRules) {
    if (matches(rule)) flags |= rule.flags;
  }
  for (const token of tokens) {
    for (const rule of index.byToken.get(token) ?? []) {
      if (matches(rule)) flags |= rule.flags;
    }
  }
  return flags;
};

/**
 * The distance of the `vertical-align` that applies to an element with these
 * tokens, whose ancestors are as `ancestorAt` gives (see
 * matchedStyleFlagsFor): undefined where no rule sets one, and null where
 * the runtime can't tell it. Of the rules that match, the one with the
 * highest specificity wins, as in Lynx, and of those, the last in the
 * stylesheet; in two stylesheets whose order the runtime can't know, they
 * must agree. So an app's `.note sup { vertical-align: 0.3em }` wins over
 * the build's `sup` rule, and a `sup` rule later in the app's stylesheet
 * does too. A rule for a state, such as `:active`, isn't in the index's
 * list (see #sizeChain).
 */
export const matchedVerticalAlignFor = (
  tokens: ReadonlySet<string>,
  ancestorAt: (index: number) => ReadonlySet<string> | undefined,
): BaselineDistance | null | undefined => {
  const index = readIndex();
  if (!index) return undefined;
  let distance: BaselineDistance | null | undefined;
  for (const winner of cascadeWinners(
    index.verticalAligns,
    tokens,
    ancestorAt,
  )) {
    if (!winner.distance) return null;
    if (
      distance &&
      (distance[0] !== winner.distance[0] || distance[1] !== winner.distance[1])
    ) {
      return null;
    }
    distance = winner.distance;
  }
  return distance;
};

/**
 * The rules that win the cascade for an element with these tokens, whose
 * ancestors are as `ancestorAt` gives (see matchedStyleFlagsFor): of those
 * that match, the ones with the highest specificity, and of those, the last
 * in each stylesheet, whose order is the bundle's. Several stylesheets'
 * winners are all returned, as the runtime can't know which comes later in
 * Lynx's: a caller takes their value only where they agree.
 */
const cascadeWinners = <R extends CascadeRule>(
  rules: CascadeRules<R>,
  tokens: ReadonlySet<string>,
  ancestorAt: (index: number) => ReadonlySet<string> | undefined,
): Iterable<R> => {
  // The winner so far in each stylesheet, at the highest specificity seen.
  let specificity = -1;
  const winners = new Map<number, R>();
  const consider = (rule: R): void => {
    if (
      rule.specificity < specificity ||
      !rule.rest.every((other) => tokens.has(other)) ||
      !ancestorsMatch(rule.ancestors, 0, 0, ancestorAt)
    ) {
      return;
    }
    if (rule.specificity > specificity) {
      specificity = rule.specificity;
      winners.clear();
    }
    const winner = winners.get(rule.sheet);
    if (!winner || rule.order > winner.order) winners.set(rule.sheet, rule);
  };
  for (const rule of rules.any) consider(rule);
  for (const token of tokens) {
    for (const rule of rules.byToken.get(token) ?? []) consider(rule);
  }
  return winners.values();
};

/**
 * Whether any rule in the app's CSS sets `quotes`: without one, a `<q>`
 * draws its language's marks, unless an inline style says otherwise, and
 * the runtime matches nothing for it.
 */
export const hasQuotesRules = (): boolean => {
  const quotes = readIndex()?.quotes;
  return (
    quotes !== undefined && (quotes.any.length > 0 || quotes.byToken.size > 0)
  );
};

/**
 * Whether adding or removing tokens on an element can change the `quotes`
 * of a `<q>` it is or is in: a `quotes` rule requires one of the tokens
 * `changed` gives, or, with `changed` undefined (the tokens aren't known),
 * there's any `quotes` rule. `changed` is called only if a rule requires a
 * token: working the tokens out costs a class change more than the rest of
 * its checks.
 */
export const quotesRulesRead = (changed?: () => Iterable<string>): boolean => {
  const index = readIndex();
  if (!index) return false;
  if (changed === undefined) return hasQuotesRules();
  if (index.quotesTokens.size === 0) return false;
  const tokens = changed();
  for (const token of tokens) {
    if (index.quotesTokens.has(token)) return true;
  }
  // Every rule requires the same of the element and its ancestors as it
  // did, so the same ones apply.
  return false;
};

/**
 * The `quotes` the app's rules give an element with these tokens, whose
 * ancestors are as `ancestorAt` gives (see cascadeWinners): undefined where
 * no rule sets it, and otherwise the value as written, null where the
 * runtime can't tell it (a rule whose selector or condition it can't check,
 * or stylesheets that disagree), with whether it's `!important`, which wins
 * over an inline style without it.
 */
export const matchedQuotesFor = (
  tokens: ReadonlySet<string>,
  ancestorAt: (index: number) => ReadonlySet<string> | undefined,
): { value: string | null; important: boolean } | undefined => {
  const index = readIndex();
  if (!index) return undefined;
  let matched: { value: string | null; important: boolean } | undefined;
  for (const winner of cascadeWinners(index.quotes, tokens, ancestorAt)) {
    const important = winner.specificity >= IMPORTANT_RANK;
    if (matched && matched.value !== winner.value) {
      return { value: null, important };
    }
    matched = { value: winner.value, important };
  }
  return matched;
};

/**
 * The value the app's rules give an element with these tokens, whose
 * ancestors are as `ancestorAt` gives (see cascadeWinners), of a property
 * Angular's `animate.enter` and `animate.leave` read (see
 * ANIMATION_TIMING_PROPERTIES): undefined where no rule sets it, null where
 * the runtime can't tell it (a rule whose value, selector or condition it
 * can't read, or stylesheets that disagree), and otherwise the value.
 */
export const matchedAnimationTimingFor = (
  property: (typeof ANIMATION_TIMING_PROPERTIES)[number],
  tokens: ReadonlySet<string>,
  ancestorAt: (index: number) => ReadonlySet<string> | undefined,
): string | null | undefined => {
  const index = readIndex();
  if (!index) return undefined;
  const rules =
    index.animations[ANIMATION_TIMING_PROPERTIES.indexOf(property)]!;
  let value: string | null | undefined;
  for (const winner of cascadeWinners(rules, tokens, ancestorAt)) {
    if (winner.value === null) return null;
    if (value !== undefined && value !== winner.value) return null;
    value = winner.value;
  }
  return value;
};

/**
 * Whether the ancestors from the `from`th up match a selector's steps from
 * the `step`th, as a browser matches a selector right to left. A descendant
 * step tries each ancestor in turn, so `.a > .b .c` finds the `.b` whose
 * parent is `.a` even past a nearer `.b`.
 */
const ancestorsMatch = (
  steps: readonly AncestorStep[],
  step: number,
  from: number,
  ancestorAt: (index: number) => ReadonlySet<string> | undefined,
): boolean => {
  if (step === steps.length) return true;
  const [combinator, required] = steps[step]!;
  for (let at = from; ; at++) {
    const ancestor = ancestorAt(at);
    if (!ancestor) return false;
    if (
      required.every((token) => ancestor.has(token)) &&
      ancestorsMatch(steps, step + 1, at + 1, ancestorAt)
    ) {
      return true;
    }
    if (combinator === '>') return false;
  }
};

/**
 * Whether a rule that sets a text property requires an ancestor: then an
 * element's text styles can change when the classes of an element above it
 * do (see matchedStyleFlagsFor).
 */
export const hasAncestorTextRules = (): boolean =>
  readIndex()?.hasAncestorRules ?? false;

/**
 * Whether a rule that sets a text property requires one of these tokens of
 * an ancestor: only then can adding or removing them on an element change
 * which rules apply to the elements below it (see matchedStyleFlagsFor). The
 * page's `dark` class, which most apps' rules require of no ancestor, then
 * sends nothing down the tree.
 */
export const ancestorTextRulesRead = (tokens: Iterable<string>): boolean => {
  const required = readIndex()?.ancestorTokens;
  if (!required?.size) return false;
  for (const token of tokens) {
    if (required.has(token)) return true;
  }
  return false;
};

const fallbackFlags = (tokens: ReadonlySet<string>): number => {
  let flags = 0;
  for (const token of tokens) {
    if (token.startsWith('<') || isRendererClass(token)) continue;
    // Any class of the app's own may set a text style.
    flags |= ALL_TEXT_PROPERTIES;
    if (LAYOUT_UTILITIES.has(token.slice(token.lastIndexOf(':') + 1))) {
      flags |= LAYOUT_FLAG;
    }
  }
  return flags;
};

/**
 * Whether an inline `display` lays children out as a block does: in a column,
 * where text and inline tags share lines. `block` and the like are Lynx's
 * `linear` by the time they reach here (see display.ts).
 */
export const isBlockDisplay = (display: unknown): boolean =>
  display == null ||
  display === '' ||
  ['linear', 'block', 'flow-root', 'none'].includes(
    String(display).trim().toLowerCase(),
  );

/** Whether a `linear-orientation` or `linear-direction` lays out a row. */
export const isRowOrientation = (orientation: unknown): boolean =>
  orientation != null && /^(horizontal|row)/i.test(String(orientation).trim());

/**
 * The class an anonymous `<text>` carries, so the snapshot of a server render
 * tells it from an app's `<text>` (see LynxHydrateDocument), and an app's
 * global stylesheet can style loose text if it wants to.
 */
export const ANONYMOUS_TEXT_CLASS = '_ngtext';

/**
 * Whether a raw-text's text draws nothing: empty, or a space, which is what
 * the renderer collapses whitespace to (see collapseWhitespace in
 * renderer.ts). A browser gives such text no box; Lynx gives a `<text>` that
 * holds it a line of height, so an anonymous `<text>` holding only blank
 * text is hidden. A non-breaking space is text.
 */
export const isBlankText = (text: string | undefined): boolean =>
  !text || /^[ \t\n\r\f\v]*$/.test(text);

/**
 * The elements a raw-text goes into as it is: a `<text>` (or an
 * `<inline-truncation>` in one), which draws it; elements that draw no
 * children's text, such as an `<input>` or an `<image>`, where the web shows
 * none either; and the flattened wrappers (`<block>`, `<if>`, `<for>`), which
 * may well be inside a `<text>`. A `<list>` handles its own children. Every
 * other element, a `<view>`, a `<div>`'s view or a component's host, draws
 * text in an anonymous `<text>` (see LynxElement's #regroup).
 */
export const TAKES_RAW_TEXT: ReadonlySet<string> = new Set([
  'text',
  'raw-text',
  'inline-truncation',
  'block',
  'if',
  'for',
  'input',
  'textarea',
  'image',
  'svg',
  'video',
  'canvas',
  'webview',
  'frame',
  'list',
  'comment',
]);

/**
 * The elements whose children lay out in a column, as a block's do, unless
 * their CSS says otherwise: views, the page, and component hosts (any tag
 * that isn't one of these Lynx elements renders as a view). Text and inline
 * tags share lines only in these. The others, such as a `<scroll-view>`,
 * which may scroll sideways, or an `<overlay>`, keep each run of text in a
 * `<text>` of its own.
 */
export const NOT_BLOCK_CONTAINERS: ReadonlySet<string> = new Set([
  'scroll-view',
  'list-item',
  'overlay',
  'viewpager',
  'viewpager-item',
  'refresh',
  'refresh-header',
  'title-bar-view',
  'scroll-coordinator',
  'scroll-coordinator-header',
  'scroll-coordinator-toolbar',
  'scroll-coordinator-slot',
  'scroll-coordinator-slot-drag',
  'blur-view',
  'cover-view',
]);
