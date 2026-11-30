import type * as AngularCompiler from '@angular/compiler';
import type { Edit } from './source-map-edits.js';

/**
 * What a template's text holds, at least, for {@link recycleTemplate} to
 * have anything to do: a `<list>` and the word `recycle`. Checked before a
 * template is parsed, so the templates without a recycled list, nearly all
 * of them, cost a search.
 */
export const mayRecycle = (text: string): boolean =>
  text.includes('recycle') && /<list[\s>]/.test(text);

/**
 * The `<list-item>` attributes native reads for an item before the item has
 * a view, which `*lynxListFor` takes from `itemAttributes` (see
 * LynxListItemAttributes), and the type of each.
 */
const LAYOUT_ATTRIBUTES: Readonly<
  Record<string, 'number' | 'boolean' | 'string'>
> = {
  'estimated-main-axis-size-px': 'number',
  'full-span': 'boolean',
  'sticky-top': 'boolean',
  'sticky-bottom': 'boolean',
  recyclable: 'boolean',
  'reuse-identifier': 'string',
};

/**
 * The property of LynxListForContext each of `@for`'s variables reads.
 */
const CONTEXT_KEYS: Readonly<Record<string, string>> = {
  $index: 'index',
  $count: 'count',
  $first: 'first',
  $last: 'last',
  $even: 'even',
  $odd: 'odd',
};

/** Why a `@for` in a `<list recycle>` was left as it is, and where. */
export type RecycleWarning = {
  /** The `@for`'s offset in the template. */
  offset: number;
  message: string;
};

/** A template's edits, in its own offsets, and the `@for`s it left. */
export type RecycledTemplate = {
  edits: Edit[];
  warnings: RecycleWarning[];
};

type Compiler = typeof AngularCompiler;
type Element = AngularCompiler.TmplAstElement;
type ForLoopBlock = AngularCompiler.TmplAstForLoopBlock;

/**
 * Thrown inside {@link recycleTemplate} for a `@for` it can't rewrite.
 */
class Refusal extends Error {}

/**
 * Rewrites each `@for` directly inside a `<list recycle>` into the same
 * `<list-item>` under `*lynxListFor`, so its rows are built as the list asks
 * for them and reused, and takes `recycle` off every such `<list>`.
 *
 * ```html
 * <list recycle>
 *   @for (c of contacts(); track c.id; let i = $index) {
 *     <list-item [estimated-main-axis-size-px]="64">…</list-item>
 *   } @empty {
 *     <list-item>…</list-item>
 *   }
 * </list>
 * ```
 * becomes
 * ```html
 * <list>
 *   @let lynxRecycled0 = contacts();
 *     <list-item *lynxListFor="let c of lynxRecycled0;
 *       trackBy: ($index, c) => c.id;
 *       itemAttributes: (c, $index) => ({ 'estimated-main-axis-size-px': (64) });
 *       let $index = index; …; let i = index">…</list-item>
 *   @if (!$any(lynxRecycled0)?.length && !$any(lynxRecycled0)?.size) {
 *     <list-item>…</list-item>
 *   }
 * </list>
 * ```
 *
 * The edits keep the rest of the template where it was: the collection's
 * expression, the row's other attributes and its content aren't moved, so
 * what Angular reports about them points where the app wrote them, once the
 * edits are taken back out (see list-recycle-compilation.ts).
 *
 * `@let` reads the collection once, so a `| async` isn't subscribed twice
 * when `@empty`'s `@if` reads it too. `track` becomes a `trackBy` arrow
 * function, which Angular keeps in a binding slot, so the directive gets the
 * same function on every check; `track c` needs none, as the directive keys
 * an object by identity. Each of `@for`'s variables and their aliases is
 * declared from the directive's context, since a template only reads the
 * variables it declares.
 *
 * A `@for` the rewrite can't keep the meaning of is left as it is, and the
 * warning says why: the row isn't one `<list-item>`, the `@for` isn't
 * directly in the list, it's inside an `i18n` block, or a layout attribute or
 * `track` reads something the directive isn't given.
 *
 * @param compiler - `@angular/compiler`, loaded by the caller.
 * @param template - The template's text.
 * @param templateUrl - The file to name in the parser's spans.
 */
export const recycleTemplate = (
  compiler: Compiler,
  template: string,
  templateUrl: string,
): RecycledTemplate => {
  const edits: Edit[] = [];
  const warnings: RecycleWarning[] = [];
  if (!mayRecycle(template)) return { edits, warnings };
  const { nodes, errors } = compiler.parseTemplate(template, templateUrl, {
    preserveWhitespaces: false,
  });
  // Angular reports the template's own errors when it compiles it as written.
  if (errors?.length) return { edits, warnings };

  let next = 0;
  /**
   * A name for a collection's `@let` that the template doesn't use.
   */
  const collectionName = (): string => {
    let name: string;
    do {
      name = `lynxRecycled${next++}`;
    } while (template.includes(name));
    return name;
  };

  /**
   * Removes an attribute with the space before it.
   */
  const removeAttribute = (span: AngularCompiler.ParseSourceSpan): void => {
    let start = span.start.offset;
    while (start > 0 && /\s/.test(template[start - 1]!)) start--;
    edits.push({ start, end: span.end.offset, text: '' });
  };

  const warn = (block: ForLoopBlock, reason: string): void => {
    warnings.push({
      offset: block.sourceSpan.start.offset,
      message:
        `This @for in a <list recycle> builds every row up front, as a ` +
        `plain @for does: ${reason}. Rewrite it with *lynxListFor to ` +
        `recycle its rows.`,
    });
  };

  const visit = (
    nodes: readonly AngularCompiler.TmplAstNode[],
    i18n: boolean,
  ) => {
    for (const node of nodes) {
      if (node instanceof compiler.TmplAstElement) {
        const inI18n = i18n || node.i18n !== undefined;
        const recycle = node.attributes.find(({ name }) => name === 'recycle');
        if (node.name === 'list' && recycle) {
          removeAttribute(recycle.sourceSpan);
          recycleList(node, inI18n);
        }
        visit(node.children, inI18n);
      } else if (node instanceof compiler.TmplAstForLoopBlock) {
        visit(node.children, i18n);
        if (node.empty) visit(node.empty.children, i18n);
      } else {
        visit(childBlocksOf(compiler, node), i18n);
      }
    }
  };

  /**
   * Rewrites the `@for`s of a `<list recycle>`, or says why not.
   */
  const recycleList = (list: Element, i18n: boolean): void => {
    for (const child of list.children) {
      if (child instanceof compiler.TmplAstForLoopBlock) {
        if (i18n) {
          warn(child, 'it is inside an i18n block');
          continue;
        }
        try {
          edits.push(...recycleFor(compiler, child, collectionName));
          for (const span of removedAttributes(compiler, child)) {
            removeAttribute(span);
          }
        } catch (error) {
          // A Refusal's reason. Anything else would be a fault of the
          // rewrite's own, which leaves the @for to compile as Angular
          // compiles it too, rather than fail the app's build.
          warn(child, (error as Error).message);
        }
      } else if (!(child instanceof compiler.TmplAstElement)) {
        // An @if or @switch in the list: a @for in one of its branches
        // isn't the list's own child, so it stays as it is.
        for (const block of nestedForBlocks(compiler, child)) {
          warn(block, 'it is inside another block, not directly in the list');
        }
      }
    }
  };

  visit(nodes, false);
  return { edits, warnings };
};

/**
 * The nodes a block holds: an `@if`'s or `@switch`'s branches, a `@defer`'s
 * placeholders and the rest, a `@for`'s rows and `@empty`. Not an element's
 * or `<ng-template>`'s children.
 */
const childBlocksOf = (
  compiler: Compiler,
  node: AngularCompiler.TmplAstNode,
): AngularCompiler.TmplAstNode[] => {
  if (node instanceof compiler.TmplAstIfBlock) {
    return node.branches.flatMap(({ children }) => children);
  }
  if (node instanceof compiler.TmplAstSwitchBlock) {
    return node.groups.flatMap(({ children }) => children);
  }
  if (node instanceof compiler.TmplAstDeferredBlock) {
    return [
      ...node.children,
      ...(node.placeholder?.children ?? []),
      ...(node.loading?.children ?? []),
      ...(node.error?.children ?? []),
    ];
  }
  if (node instanceof compiler.TmplAstTemplate) return node.children;
  return [];
};

/**
 * The `@for`s inside a block, through the blocks around them.
 */
const nestedForBlocks = (
  compiler: Compiler,
  node: AngularCompiler.TmplAstNode,
): ForLoopBlock[] =>
  node instanceof compiler.TmplAstForLoopBlock
    ? [node]
    : node instanceof compiler.TmplAstTemplate
      ? []
      : childBlocksOf(compiler, node).flatMap((child) =>
          nestedForBlocks(compiler, child),
        );

/**
 * The one `<list-item>` a `@for`'s rows are, or why there isn't one.
 */
const rowOf = (compiler: Compiler, block: ForLoopBlock): Element => {
  const [row, ...rest] = block.children;
  if (!row) throw new Refusal('its body is empty');
  if (rest.length > 0) {
    throw new Refusal(
      'its body has more than one root, and a recycled row is one <list-item>',
    );
  }
  if (!(row instanceof compiler.TmplAstElement)) {
    throw new Refusal(
      'its <list-item> is inside another block or a structural directive',
    );
  }
  if (row.name !== 'list-item') {
    throw new Refusal(`its row is a <${row.name}>, not a <list-item>`);
  }
  return row;
};

/**
 * The names an expression reads from the template's scope: its variables
 * and the component's members, but not `this.x`.
 */
const readsOf = (compiler: Compiler, ast: AngularCompiler.AST): Set<string> => {
  const names = new Set<string>();
  class Reads extends compiler.RecursiveAstVisitor {
    override visitPropertyRead(
      node: AngularCompiler.PropertyRead,
      context: unknown,
    ): void {
      if (
        node.receiver instanceof compiler.ImplicitReceiver &&
        !(node.receiver instanceof compiler.ThisReceiver)
      ) {
        names.add(node.name);
      }
      super.visitPropertyRead(node, context);
    }
  }
  ast.visit(new Reads());
  return names;
};

/**
 * The binding types that set a `<list-item>`'s attribute.
 */
const setsAttribute = (
  compiler: Compiler,
  input: AngularCompiler.TmplAstBoundAttribute,
): boolean =>
  input.type === compiler.BindingType.Property ||
  input.type === compiler.BindingType.Attribute;

/**
 * The spans of the row's attributes that `itemAttributes` and `trackBy` take
 * the place of: its layout attributes and `item-key`.
 */
const removedAttributes = (
  compiler: Compiler,
  block: ForLoopBlock,
): AngularCompiler.ParseSourceSpan[] => {
  const row = rowOf(compiler, block);
  const taken = (name: string) =>
    name === 'item-key' || name in LAYOUT_ATTRIBUTES;
  return [
    ...row.attributes.filter(({ name }) => taken(name)),
    ...row.inputs.filter(
      (input) => setsAttribute(compiler, input) && taken(input.name),
    ),
  ].map(({ sourceSpan }) => sourceSpan);
};

/**
 * A string as a single-quoted expression literal.
 */
const quote = (value: string): string =>
  `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/**
 * The edits that turn one `@for` into a `*lynxListFor` row, other than
 * removing the row's attributes that `itemAttributes` and `trackBy` take
 * over (see removedAttributes). Throws a {@link Refusal} for one it can't.
 */
const recycleFor = (
  compiler: Compiler,
  block: ForLoopBlock,
  collectionName: () => string,
): Edit[] => {
  const row = rowOf(compiler, block);
  const item = block.item.name;
  // Each variable's name and what it reads: `$index` for `$index`, and
  // `$index` for `i` in `let i = $index`.
  const variables = new Map(
    block.contextVariables.map(({ name, value }) => [name, value]),
  );
  /**
   * The name the item's index goes by in the expressions given, which
   * `trackBy` and `itemAttributes` are given as a parameter. Refuses one that
   * reads another of `@for`'s variables, which they aren't given.
   */
  const indexParameter = (what: string, reads: ReadonlySet<string>): string => {
    const indexNames = new Set<string>();
    for (const name of reads) {
      const value = variables.get(name);
      if (value === '$index') {
        indexNames.add(name);
      } else if (value !== undefined) {
        throw new Refusal(
          `${what} reads ${name}, and the list gives it only the item and its index`,
        );
      }
    }
    if (indexNames.size > 1) {
      throw new Refusal(
        `${what} reads the index as both ${[...indexNames].join(' and ')}`,
      );
    }
    return [...indexNames][0] ?? '$index';
  };

  const parts = [`let ${item} of `];

  // Only a template with errors has a @for without `track`, and the
  // rewrite leaves those.
  const trackBy = block.trackBy!;
  const track = trackBy.ast;
  if (
    !(
      track instanceof compiler.PropertyRead &&
      track.receiver instanceof compiler.ImplicitReceiver &&
      !(track.receiver instanceof compiler.ThisReceiver) &&
      track.name === item
    )
  ) {
    const index = indexParameter('track', readsOf(compiler, track));
    parts.push(`trackBy: (${index}, ${item}) => ${trackBy.source!.trim()}`);
  }

  const attributes: string[] = [];
  const layoutReads = new Set<string>();
  for (const { name, value } of row.attributes) {
    const type = LAYOUT_ATTRIBUTES[name];
    if (!type) continue;
    attributes.push(`${quote(name)}: ${staticValue(name, type, value)}`);
  }
  for (const input of row.inputs) {
    if (!setsAttribute(compiler, input) || !(input.name in LAYOUT_ATTRIBUTES)) {
      continue;
    }
    const bound = input.value as AngularCompiler.ASTWithSource;
    if (bound.ast instanceof compiler.Interpolation) {
      throw new Refusal(
        `its ${input.name} is interpolated; bind it to the item instead`,
      );
    }
    for (const name of readsOf(compiler, bound.ast)) {
      if (name !== item && !variables.has(name)) {
        throw new Refusal(
          `its [${input.name}] reads ${name}, which the list doesn't read ` +
            `again when it changes; give it from the item instead`,
        );
      }
      layoutReads.add(name);
    }
    attributes.push(`${quote(input.name)}: (${bound.source!.trim()})`);
  }
  if (attributes.length > 0) {
    const index = indexParameter('a layout attribute', layoutReads);
    parts.push(
      `itemAttributes: (${item}, ${index}) => ({ ${attributes.join(', ')} })`,
    );
  }
  for (const [name, value] of variables) {
    parts.push(`let ${name} = ${CONTEXT_KEYS[value]}`);
  }

  const items = collectionName();
  parts[0] += items;
  // The value goes in a double-quoted attribute, where Angular reads
  // `&quot;` as a quote.
  const microsyntax = parts.join('; ').replace(/"/g, '&quot;');

  const expression = block.expression.ast.sourceSpan;
  const blockStart = block.startSourceSpan;
  const nameEnd = row.startSourceSpan.start.offset + '<list-item'.length;
  // The `}` that ends the @for's own block.
  const close = block.mainBlockSpan.end.offset - 1;
  const edits: Edit[] = [
    // `@for (c of ` → `@let lynxRecycled0 = `
    {
      start: blockStart.start.offset,
      end: expression.start,
      text: `@let ${items} = `,
    },
    // `; track c.id) {` → `;`
    { start: expression.end, end: blockStart.end.offset, text: ';' },
    { start: nameEnd, end: nameEnd, text: ` *lynxListFor="${microsyntax}"` },
  ];
  const { empty } = block;
  edits.push(
    empty
      ? {
          // `} @empty {` → `@if (…) {`, whose `}` is @empty's.
          start: close,
          end: empty.startSourceSpan.end.offset,
          text: `@if (!$any(${items})?.length && !$any(${items})?.size) {`,
        }
      : { start: close, end: close + 1, text: '' },
  );
  return edits;
};

/**
 * A static layout attribute's value as an expression of its type: `64` for
 * `estimated-main-axis-size-px="64"`, `true` for a bare `full-span`.
 */
const staticValue = (
  name: string,
  type: 'number' | 'boolean' | 'string',
  value: string,
): string => {
  const text = value.trim();
  switch (type) {
    case 'number':
      if (!/^\d+(\.\d+)?$/.test(text)) {
        throw new Refusal(`its ${name}="${value}" isn't a number`);
      }
      return text;
    case 'boolean':
      if (text === '' || text === 'true') return 'true';
      if (text === 'false') return 'false';
      throw new Refusal(`its ${name}="${value}" isn't true or false`);
    case 'string':
      return quote(value);
  }
};
