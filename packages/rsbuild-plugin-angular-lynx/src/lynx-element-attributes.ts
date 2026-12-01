// cspell:words ɵɵDirectiveDeclaration
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import * as ts from 'typescript';

/**
 * What LYNX_ELEMENTS declares, for the template checks of a component that
 * doesn't import it:
 *
 * - `elements`: each Lynx element tag, with the attributes its directive
 *   declares as inputs, what Angular's template checker would accept on the
 *   element with the import. The common HTML tags the runtime renders as
 *   Lynx elements are here too, with their element's attributes (see
 *   WEB_TAG_ELEMENTS).
 * - `common`: the attributes every element's directive declares
 *   (LynxElementBase's: `accessibility-label`, `flatten`,
 *   `consume-slide-event`, …), which Lynx reads on any element, a
 *   component's host and an element LYNX_ELEMENTS has no directive for
 *   (`canvas`) included. The renderer sets them on such an element as on
 *   any other.
 */
export type LynxElementAttributes = {
  readonly elements: ReadonlyMap<string, ReadonlySet<string>>;
  readonly common: ReadonlySet<string>;
};

const RUNTIME = '@blotch/angular-lynx';

/** A tag on its own, with no attribute, class or pseudo-class. */
const PLAIN_TAG = /^[a-z][a-z0-9-]*$/;

/**
 * The HTML tags the runtime renders as a Lynx element: a `<div>` is a
 * `<view>`, a `<span>` a `<text>` and an `<img>` an `<image>`. The runtime's
 * `lynx-document/web-tags.ts` has the lists; a test keeps this copy the same.
 * The runtime sets a Lynx attribute on one as it does on the element it
 * renders as, so `<div [accessibility-label]="label">` works, though no
 * directive declares the attribute for the template checker.
 */
const WEB_TEXT_TAGS = [
  'span',
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'a',
  'button',
  'label',
  'strong',
  'b',
  'em',
  'i',
  'small',
  'code',
  's',
  'u',
  'mark',
  'sub',
  'sup',
  'abbr',
  'cite',
  'q',
  'time',
  'del',
  'ins',
  'kbd',
  'samp',
  'var',
  'dfn',
];
const WEB_VIEW_TAGS = [
  'div',
  'section',
  'article',
  'aside',
  'header',
  'footer',
  'main',
  'nav',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'form',
  'fieldset',
  'figure',
  'figcaption',
  'blockquote',
  'address',
  'hgroup',
  'search',
  'menu',
  'hr',
];
export const WEB_TAG_ELEMENTS: ReadonlyMap<string, 'view' | 'text' | 'image'> =
  new Map([
    ...WEB_TEXT_TAGS.map((tag) => [tag, 'text'] as const),
    ...WEB_VIEW_TAGS.map((tag) => [tag, 'view'] as const),
    ['img', 'image'],
  ]);

/** What a directive's type declaration says about it. */
type DeclaredDirective = {
  readonly parent: string | undefined;
  readonly selector: string | undefined;
  readonly inputs: readonly string[];
};

/**
 * The text of a string literal type, such as `"image"`.
 */
const literalText = (node: ts.TypeNode | undefined): string | undefined =>
  node && ts.isLiteralTypeNode(node) && ts.isStringLiteral(node.literal)
    ? node.literal.text
    : undefined;

/**
 * The public names of the inputs a `ɵɵDirectiveDeclaration` declares: its
 * fourth type argument, `{ "src": { "alias": "src"; … }; … }`, where the
 * alias is the name a template binds.
 */
const inputNames = (node: ts.TypeNode | undefined): string[] =>
  node && ts.isTypeLiteralNode(node)
    ? node.members.flatMap((member) => {
        if (
          !ts.isPropertySignature(member) ||
          !member.type ||
          !ts.isTypeLiteralNode(member.type)
        ) {
          return [];
        }
        const alias = member.type.members.find(
          (option): option is ts.PropertySignature =>
            ts.isPropertySignature(option) &&
            (ts.isIdentifier(option.name) || ts.isStringLiteral(option.name)) &&
            option.name.text === 'alias',
        );
        const name = literalText(alias?.type);
        return name === undefined ? [] : [name];
      })
    : [];

/**
 * The directive a class declaration declares, from its
 * `static ɵdir: i0.ɵɵDirectiveDeclaration<Class, "selector", never, {inputs}, …>`
 * and its `extends` clause, or undefined for a class that isn't one.
 */
const declaredDirective = (
  node: ts.ClassDeclaration,
): DeclaredDirective | undefined => {
  for (const member of node.members) {
    if (
      !ts.isPropertyDeclaration(member) ||
      !member.type ||
      !ts.isTypeReferenceNode(member.type)
    ) {
      continue;
    }
    const typeName = member.type.typeName;
    const kind = ts.isQualifiedName(typeName)
      ? typeName.right.text
      : typeName.text;
    if (kind !== 'ɵɵDirectiveDeclaration') continue;
    const [, selector, , inputs] = member.type.typeArguments ?? [];
    const extended = node.heritageClauses?.find(
      (clause) => clause.token === ts.SyntaxKind.ExtendsKeyword,
    )?.types[0]?.expression;
    return {
      parent: extended && ts.isIdentifier(extended) ? extended.text : undefined,
      selector: literalText(selector),
      inputs: inputNames(inputs),
    };
  }
  return undefined;
};

/**
 * The class names in `LYNX_ELEMENTS`' declared type,
 * `readonly [typeof LynxView, typeof LynxText, …]`.
 */
const lynxElementsMembers = (declaration: ts.VariableDeclaration): string[] => {
  let type = declaration.type;
  if (type && ts.isTypeOperatorNode(type)) type = type.type;
  if (!type || !ts.isTupleTypeNode(type)) return [];
  return type.elements.flatMap((element) =>
    ts.isTypeQueryNode(element) && ts.isIdentifier(element.exprName)
      ? [element.exprName.text]
      : [],
  );
};

/**
 * Reads LYNX_ELEMENTS from the runtime's type declarations: the tags its
 * directives select, each with the attributes the directive declares, its
 * own and those it inherits (every element's common ones are on
 * LynxElementBase). These are the declarations Angular's template checker
 * reads in a component that imports LYNX_ELEMENTS, as `ng test` and the
 * editor do. Directives that select by attribute, such as
 * `[lynxAccessibilityTraits]`, apply only where they're imported, so they
 * aren't here.
 *
 * @param declarations - The text of `@blotch/angular-lynx`'s `.d.ts` file.
 * @returns The attributes of each tag, the HTML tags the runtime renders as
 *   Lynx elements included, and those every element's directive declares.
 *   Both empty when the file declares no LYNX_ELEMENTS.
 */
export const parseLynxElementAttributes = (
  declarations: string,
): LynxElementAttributes => {
  const sourceFile = ts.createSourceFile(
    'runtime.d.ts',
    declarations,
    ts.ScriptTarget.Latest,
  );
  const directives = new Map<string, DeclaredDirective>();
  let members: string[] = [];
  for (const statement of sourceFile.statements) {
    if (ts.isClassDeclaration(statement) && statement.name) {
      const directive = declaredDirective(statement);
      if (directive) directives.set(statement.name.text, directive);
    } else if (ts.isVariableStatement(statement)) {
      const declaration = statement.declarationList.declarations.find(
        ({ name }) => ts.isIdentifier(name) && name.text === 'LYNX_ELEMENTS',
      );
      if (declaration) members = lynxElementsMembers(declaration);
    }
  }

  /**
   * A directive's inputs with those of the directives it extends.
   */
  const inputsOf = (name: string, seen: Set<string>): string[] => {
    const directive = directives.get(name);
    if (!directive || seen.has(name)) return [];
    seen.add(name);
    return [
      ...directive.inputs,
      ...(directive.parent ? inputsOf(directive.parent, seen) : []),
    ];
  };

  const attributes = new Map<string, Set<string>>();
  for (const member of members) {
    const tags = (directives.get(member)?.selector ?? '')
      .split(',')
      .map((part) => part.trim())
      .filter((part) => PLAIN_TAG.test(part));
    for (const tag of tags) {
      const known = attributes.get(tag) ?? new Set<string>();
      for (const input of inputsOf(member, new Set())) known.add(input);
      attributes.set(tag, known);
    }
  }
  const [first, ...rest] = [...attributes.values()];
  const common = new Set(
    [...(first ?? [])].filter((name) => rest.every((known) => known.has(name))),
  );
  for (const [tag, element] of WEB_TAG_ELEMENTS) {
    const known = attributes.get(element);
    if (known) attributes.set(tag, known);
  }
  return { elements: attributes, common };
};

/**
 * Reads LYNX_ELEMENTS' tags and attributes (parseLynxElementAttributes) from
 * the copy of `@blotch/angular-lynx` the app at `root` resolves, so they're
 * the ones of the runtime the app is built with.
 *
 * @param root - The app's directory.
 * @returns The attributes of each tag, or undefined when the runtime or its
 *   type declarations can't be found, or declare no LYNX_ELEMENTS.
 */
export const readLynxElementAttributes = (
  root: string,
): LynxElementAttributes | undefined => {
  try {
    const manifestPath = createRequire(path.join(root, 'package.json')).resolve(
      `${RUNTIME}/package.json`,
    );
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as {
      exports?: { '.'?: { types?: unknown } };
      types?: unknown;
    };
    const types = manifest.exports?.['.']?.types ?? manifest.types;
    if (typeof types !== 'string') return undefined;
    const attributes = parseLynxElementAttributes(
      fs.readFileSync(path.join(path.dirname(manifestPath), types), 'utf-8'),
    );
    return attributes.elements.size > 0 ? attributes : undefined;
  } catch {
    return undefined;
  }
};
