// cspell:ignoreRegExp /_ngattr_[A-Za-z0-9_-]+/g
// cspell:words EWDPSC xlink
import type { RsbuildPluginAPI } from '@lynx-js/rspeedy';
import type { AtRule, Container, PluginCreator } from 'postcss';
import selectorParser from 'postcss-selector-parser';

/**
 * The start of the class that stands for an attribute selector (see
 * attributeClassOf). The runtime reads the classes from the style index (see
 * style-index.ts), so it needs no copy of the encoding.
 */
export const ATTRIBUTE_CLASS_PREFIX = '_ngattr_';

/** The operators of an attribute selector with a value, as CSS writes them. */
export type AttributeOperator = '=' | '~=' | '|=' | '^=' | '$=' | '*=';

/**
 * Each operator's letter in a class name. Upper case, so it can't be read as
 * part of an encoded character, whose escape is `_` and lower-case hex or `u`
 * (see encode).
 */
const OPERATOR_LETTERS: Record<AttributeOperator, string> = {
  '=': 'E',
  '~=': 'W',
  '|=': 'D',
  '^=': 'P',
  '$=': 'S',
  '*=': 'C',
};

const OPERATORS_BY_LETTER = new Map(
  Object.entries(OPERATOR_LETTERS).map(([operator, letter]) => [
    letter,
    operator as AttributeOperator,
  ]),
);

/** The letter after the value of a selector with the `i` flag. */
const INSENSITIVE_LETTER = 'I';

/**
 * What an attribute selector asks of an element: an attribute (`[disabled]`),
 * or an attribute whose value passes an operator (`[data-state='open']`),
 * compared in any case with the `i` flag.
 */
export type AttributeCondition = {
  name: string;
  operator?: AttributeOperator;
  value?: string;
  insensitive?: boolean;
};

/**
 * A name or value as a class name can hold it: letters, digits and `-` stay,
 * and every other character is `_` and its code in two hex digits, or `_u`
 * and six for one above U+00FF. So `_` followed by anything else, such as an
 * operator's letter, never comes out of it.
 */
const encode = (text: string): string => {
  let encoded = '';
  for (const character of text) {
    if (/[A-Za-z0-9-]/.test(character)) {
      encoded += character;
      continue;
    }
    const code = character.codePointAt(0)!;
    encoded +=
      code <= 0xff
        ? `_${code.toString(16).padStart(2, '0')}`
        : `_u${code.toString(16).padStart(6, '0')}`;
  }
  return encoded;
};

/**
 * Reverses encode. Returns null for text encode can't have made.
 */
const decode = (encoded: string): string | null => {
  let text = '';
  for (let index = 0; index < encoded.length;) {
    const character = encoded[index]!;
    if (character !== '_') {
      if (!/[A-Za-z0-9-]/.test(character)) return null;
      text += character;
      index++;
      continue;
    }
    const wide = encoded[index + 1] === 'u';
    const digits = wide
      ? encoded.slice(index + 2, index + 8)
      : encoded.slice(index + 1, index + 3);
    if (!/^[0-9a-f]+$/.test(digits) || digits.length !== (wide ? 6 : 2)) {
      return null;
    }
    const code = Number.parseInt(digits, 16);
    // Six hex digits reach past Unicode, which String.fromCodePoint throws on.
    if (code > 0x10ffff) return null;
    text += String.fromCodePoint(code);
    index += wide ? 8 : 3;
  }
  return text;
};

/**
 * The class that stands for a condition: `_ngattr_disabled` for
 * `[disabled]`, `_ngattr_data-state_Eopen` for `[data-state='open']`, the
 * operator's letter between the name and the value, and `_I` after the value
 * with the `i` flag. Every condition has its own class, and the class gives
 * back its condition (see conditionOfClass), so the build and the runtime
 * agree on it without a list of their own.
 */
export const attributeClassOf = (condition: AttributeCondition): string => {
  const name = `${ATTRIBUTE_CLASS_PREFIX}${encode(condition.name)}`;
  if (condition.operator === undefined) return name;
  return (
    `${name}_${OPERATOR_LETTERS[condition.operator]}` +
    encode(condition.value ?? '') +
    (condition.insensitive ? `_${INSENSITIVE_LETTER}` : '')
  );
};

/**
 * The condition a class made by attributeClassOf stands for, or null for any
 * other class.
 */
export const conditionOfClass = (
  className: string,
): AttributeCondition | null => {
  if (!className.startsWith(ATTRIBUTE_CLASS_PREFIX)) return null;
  const rest = className.slice(ATTRIBUTE_CLASS_PREFIX.length);
  // The first `_` followed by an operator's letter ends the name.
  const operatorAt = /_[EWDPSC]/.exec(rest);
  if (!operatorAt) {
    const name = decode(rest);
    return name ? { name } : null;
  }
  const name = decode(rest.slice(0, operatorAt.index));
  let encodedValue = rest.slice(operatorAt.index + 2);
  const insensitive = encodedValue.endsWith(`_${INSENSITIVE_LETTER}`);
  if (insensitive) encodedValue = encodedValue.slice(0, -2);
  const value = decode(encodedValue);
  if (!name || value === null) return null;
  const condition: AttributeCondition = {
    name,
    operator: OPERATORS_BY_LETTER.get(operatorAt[0][1]!)!,
    value,
  };
  if (insensitive) condition.insensitive = true;
  return condition;
};

/**
 * The attributes whose selectors stay as they are: an element's `class`,
 * `style` and `id` reach Lynx by other calls than an attribute's, so the
 * runtime never sees them as one. A class or id selector says the same.
 */
const UNMATCHED_ATTRIBUTES: ReadonlySet<string> = new Set([
  'class',
  'style',
  'id',
]);

/**
 * Why an attribute selector can't become a class, or null when it can.
 */
const reasonToKeep = (attribute: selectorParser.Attribute): string | null => {
  const name = attribute.attribute.toLowerCase();
  if (attribute.namespace !== undefined && attribute.namespace !== '') {
    return 'it has a namespace';
  }
  if (UNMATCHED_ATTRIBUTES.has(name)) {
    return `\`${name}\` isn't kept as an attribute on Lynx`;
  }
  if (name.startsWith('_ng')) return "it's Angular's own";
  if (
    attribute.operator !== undefined &&
    !(attribute.operator in OPERATOR_LETTERS)
  ) {
    return `the operator \`${attribute.operator}\` isn't known`;
  }
  const container = attribute.parent?.parent;
  if (container?.type === 'root') return null;
  // `:not([x])` and `:not(.a[x], .b)`: Lynx matches `:not()` of compounds.
  // Every argument is checked, not only the attribute's: one with a
  // combinator leaves the whole selector as written.
  if (
    container?.type === 'pseudo' &&
    container.value.toLowerCase() === ':not' &&
    container.parent?.parent?.type === 'root' &&
    // A pseudo-class's arguments are selectors.
    (container.nodes as selectorParser.Selector[]).every(
      (argument) => !argument.nodes.some((node) => node.type === 'combinator'),
    )
  ) {
    return null;
  }
  // A selector's parent is the list, at the top or in a pseudo-class.
  return `it's inside \`${(container as selectorParser.Pseudo).value}()\``;
};

/**
 * A node's namespace prefix, or `undefined` without one. The parser's types
 * leave `namespace` off `Universal`, though its universal nodes carry one
 * (`*|*`, `svg|*`), so it is read by name.
 */
const namespaceOf = (node: selectorParser.Node): unknown =>
  Reflect.get(node, 'namespace');

/**
 * Whether a node of a compound stands for the document's root: `:root`, or
 * the `html` type selector. On Lynx the root is the `page` element.
 */
const isDocumentRoot = (node: selectorParser.Node): boolean =>
  (node.type === 'pseudo' &&
    node.value.toLowerCase() === ':root' &&
    node.nodes.length === 0) ||
  (node.type === 'tag' &&
    node.namespace === undefined &&
    node.value.toLowerCase() === 'html');

/**
 * The compound of a selector's top level that holds `node`: the nodes
 * between the combinators around it.
 */
const compoundOf = (
  selector: selectorParser.Selector,
  node: selectorParser.Node,
): selectorParser.Node[] => {
  const nodes = selector.nodes;
  const at = nodes.indexOf(node as (typeof nodes)[number]);
  let start = at;
  while (start > 0 && nodes[start - 1]!.type !== 'combinator') start--;
  let end = at;
  while (end < nodes.length - 1 && nodes[end + 1]!.type !== 'combinator') {
    end++;
  }
  return nodes.slice(start, end + 1);
};

/**
 * The selectors of the current rewrite that kept an attribute selector, with
 * the reason (see rewriteAttributeSelectors).
 */
let kept: { selector: string; reason: string }[] = [];

/**
 * Rewrites one selector of a list, unless one of its attribute selectors
 * can't be rewritten, which leaves all of it as it was.
 */
const rewriteSelector = (selector: selectorParser.Selector): void => {
  const attributes: selectorParser.Attribute[] = [];
  selector.walkAttributes((attribute) => {
    attributes.push(attribute);
  });
  if (!attributes.length) return;
  for (const attribute of attributes) {
    const reason = reasonToKeep(attribute);
    if (reason) {
      kept.push({ selector: selector.toString().trim(), reason });
      return;
    }
  }
  for (const attribute of attributes) {
    // The root's compound: `:root[data-theme='dark']` and
    // `html[data-theme='dark']` stand for the page, where the root
    // component's host binds its attributes. Both markers at once
    // (`html:root`) are still one page, and `page` takes the place of a
    // universal selector (`*:root`). A compound with a namespaced type or
    // universal selector (`*|*:root`, `*|html:root`) stays as written.
    if (attribute.parent === selector) {
      const compound = compoundOf(selector, attribute);
      const roots = compound.filter(isDocumentRoot);
      const universals = compound.filter((node) => node.type === 'universal');
      const named = compound.filter(
        (node) => node.type === 'universal' || node.type === 'tag',
      );
      if (
        roots.length &&
        named.every((node) => namespaceOf(node) === undefined)
      ) {
        const replaced = [...roots, ...universals];
        const page = selectorParser.tag({ value: 'page' });
        page.spaces.before = compound[0]!.spaces.before;
        for (const node of replaced) node.remove();
        // A type selector can only start a compound.
        const rest = compoundOf(selector, attribute);
        selector.insertBefore(rest[0]!, page);
        rest[0]!.spaces.before = '';
      }
    }
    const condition: AttributeCondition = {
      name: attribute.attribute.toLowerCase(),
    };
    if (attribute.operator !== undefined) {
      condition.operator = attribute.operator as AttributeOperator;
      // An operator always comes with a value, `''` for `[a=""]`.
      condition.value = attribute.value!;
      if (attribute.insensitive) condition.insensitive = true;
    }
    const replacement = selectorParser.className({
      value: attributeClassOf(condition),
    });
    replacement.spaces = { ...attribute.spaces };
    attribute.replaceWith(replacement);
  }
};

const rewriter = selectorParser((selectors) => {
  selectors.each((selector) => {
    rewriteSelector(selector);
  });
});

/**
 * Rewrites the attribute selectors of a selector list to the classes the
 * runtime gives an element while its attributes match them (see
 * attributeClassOf): `.btn[disabled]` becomes `.btn._ngattr_disabled`, and
 * `:root[data-theme='dark'] .card` becomes
 * `page._ngattr_data-theme_Edark .card`. Only a selector whose every
 * attribute selector can be rewritten changes; `onKept` hears of each other
 * one, with the reason. A list that can't be parsed is left as it is.
 */
export const rewriteAttributeSelectors = (
  selector: string,
  onKept?: (selector: string, reason: string) => void,
): string => {
  // Most rules have none, and parsing every selector costs.
  if (!selector.includes('[')) return selector;
  kept = [];
  try {
    return rewriter.processSync(selector);
  } catch {
    return selector;
  } finally {
    for (const one of kept) onKept?.(one.selector, one.reason);
  }
};

/**
 * Whether a rule sits in `@keyframes`, whose `from`/`to` aren't selectors.
 */
const inKeyframes = (container: Container | undefined): boolean => {
  for (let node = container; node; node = node.parent as Container) {
    if (node.type === 'atrule' && /keyframes$/i.test((node as AtRule).name)) {
      return true;
    }
  }
  return false;
};

/**
 * A PostCSS plugin that makes attribute selectors match on Lynx.
 *
 * Lynx's CSS engine parses attribute selectors but matches none of them
 * (`SelectorMatcher::MatchSimple` in Lynx core's css/ng/matcher handles tag,
 * class, id and pseudo-classes only), so `.btn[disabled]`,
 * `[data-state='open']` and Tailwind's `data-*` and `aria-*` variants styled
 * nothing on iOS and Android. Each becomes a class that stands for it, and
 * the runtime gives an element the class while its attribute matches (the
 * runtime's lynx-element/attribute-selectors.ts), from the conditions the
 * style index lists (style-index.ts). A class is as specific as an
 * attribute selector, so the cascade is the browser's.
 *
 * A selector with an attribute selector it can't rewrite, such as one inside
 * `:is()` or `:has()`, stays as it was, and the build warns about it.
 *
 * It runs at OnceExit, after Tailwind 4's lowering and before the type
 * selectors' rewrite, which leaves `page` alone.
 */
export const attributeSelectorsForLynx: PluginCreator<void> = () => ({
  postcssPlugin: 'angular-lynx-attribute-selectors',
  OnceExit(root, { result }) {
    root.walkRules((rule) => {
      if (inKeyframes(rule.parent)) return;
      const selector = rewriteAttributeSelectors(
        rule.selector,
        (one, reason) => {
          rule.warn(
            result,
            `\`${one}\` matches nothing on Lynx: its attribute selector stays as written because ${reason}. Use a class instead.`,
          );
        },
      );
      if (selector !== rule.selector) rule.selector = selector;
    });
  },
});
attributeSelectorsForLynx.postcss = true;

/**
 * Adds `attributeSelectorsForLynx` to every environment's PostCSS plugins.
 * The runtime gives elements the classes on native and on the web alike, so
 * the web preview matches as the phone does.
 */
export const applyAttributeSelectors = (api: RsbuildPluginAPI): void => {
  api.modifyRsbuildConfig((config, { mergeRsbuildConfig }) =>
    mergeRsbuildConfig(config, {
      tools: {
        postcss: (_options, { addPlugins }) => {
          addPlugins(attributeSelectorsForLynx());
        },
      },
    }),
  );
};
