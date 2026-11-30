import path from 'node:path';
import type * as AngularCompiler from '@angular/compiler';
import type * as ts from 'typescript';
import { mayRecycle, recycleTemplate } from './list-recycle.js';
import { applyEdits, type Edit } from './source-map-edits.js';

/**
 * The name the rewrite imports `LynxListFor` under, which no app's own code
 * would use, so it can't clash with the file's own names.
 */
const DIRECTIVE = 'ɵLynxListFor';

/** A `@for` in a `<list recycle>` the rewrite left, where the app wrote it. */
export type RecycleSourceWarning = {
  /** The component or template file, as given. */
  file: string;
  /** 1-based. */
  line: number;
  /** 1-based. */
  column: number;
  message: string;
};

/** A component file with its recycled lists rewritten. */
export type RecycledSource = {
  code: string;
  /** The edits that turned the file's text into `code`. */
  edits: Edit[];
  warnings: RecycleSourceWarning[];
  /**
   * The external templates the rewrite read, and put in the file in place of
   * their `templateUrl`: Angular no longer reads them, so the build watches
   * them for it.
   */
  templateFiles: string[];
};

/** Reads a file, or `undefined` when there's none. */
export type ReadFile = (file: string) => string | undefined;

/**
 * The templates a component file's `templateUrl`s name that might have a
 * recycled list, checked on their text alone.
 */
const TEMPLATE_URL = /templateUrl\s*:\s*(['"`])([^'"`]+)\1/g;

/**
 * Whether a component file, or a template it names, might have a
 * `<list recycle>`, checked on the text alone, so the files without one,
 * nearly all of them, aren't parsed.
 */
export const mayRecycleSource = (
  filePath: string,
  source: string,
  readFile: ReadFile,
): boolean =>
  // `@Component(` or `@ng.Component(`.
  source.includes('Component') &&
  (mayRecycle(source) ||
    [...source.matchAll(TEMPLATE_URL)].some(([, , url]) =>
      mayRecycle(readFile(path.resolve(path.dirname(filePath), url!)) ?? ''),
    ));

/**
 * The 1-based line and column of an offset in a text.
 */
const lineAndColumn = (
  text: string,
  offset: number,
): { line: number; column: number } => {
  const before = text.slice(0, offset);
  const line = before.split('\n').length;
  return { line, column: offset - before.lastIndexOf('\n') };
};

/**
 * A template's text as the body of a template literal: the backslashes,
 * backticks and `${` that would end or change it, escaped.
 */
const asTemplateLiteral = (text: string): string =>
  text.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');

/**
 * Text going into a string literal of `quote`, escaped for it.
 */
const escapeFor = (text: string, quote: string): string =>
  quote === '`'
    ? asTemplateLiteral(text)
    : text
        .replace(/\\/g, '\\\\')
        .replace(new RegExp(quote, 'g'), `\\${quote}`)
        .replace(/\n/g, '\\n');

/**
 * Rewrites the recycled lists in a component file's templates (see
 * recycleTemplate), inline or external, and adds `LynxListFor` to each such
 * component's `imports`, which the rewritten template's `*lynxListFor`
 * needs: without it the binding matches nothing, and the build's filter for
 * Lynx's unknown attributes would hide that.
 *
 * An inline template is edited in place, so the rest of the file keeps its
 * lines. One whose literal has escapes (`\n` in a quoted string) is put back
 * whole, as a template literal: its offsets aren't the text's. An external
 * template's rewritten text takes the place of its `templateUrl`, since the
 * compiler host reads templates from disk (`@angular/build`'s
 * `readResource`), which the rewrite can't reach.
 *
 * A component without `imports` gets them, unless it's declared in an
 * NgModule (`standalone: false`), whose module's imports the rewrite can't
 * see: its lists are left as they are, and the build says so.
 *
 * @param compiler - `@angular/compiler`, loaded by the caller.
 * @param typescript - The TypeScript the file is parsed with.
 * @param filePath - The component file.
 * @param source - Its text.
 * @param readFile - How to read an external template.
 * @returns The rewritten file, or `undefined` when it has no recycled list.
 */
export const recycleSource = (
  compiler: typeof AngularCompiler,
  typescript: typeof ts,
  filePath: string,
  source: string,
  readFile: ReadFile,
): RecycledSource | undefined => {
  if (!mayRecycleSource(filePath, source, readFile)) return undefined;
  const sourceFile = typescript.createSourceFile(
    filePath,
    source,
    typescript.ScriptTarget.Latest,
    true,
  );
  const edits: Edit[] = [];
  const warnings: RecycleSourceWarning[] = [];
  const templateFiles: string[] = [];

  /**
   * The edits for one component's template, in the file's offsets, and
   * the warnings for it, or none when it has no recycled list.
   */
  const recycleComponent = (
    metadata: ts.ObjectLiteralExpression,
  ):
    | {
        edits: Edit[];
        warnings: RecycleSourceWarning[];
        templateFile?: string;
      }
    | undefined => {
    const property = (name: string) =>
      metadata.properties.find(
        (p): p is ts.PropertyAssignment =>
          typescript.isPropertyAssignment(p) &&
          (typescript.isIdentifier(p.name) ||
            typescript.isStringLiteral(p.name)) &&
          p.name.text === name,
      );
    const isText = (
      node: ts.Expression,
    ): node is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral =>
      typescript.isStringLiteral(node) ||
      typescript.isNoSubstitutionTemplateLiteral(node);

    const componentEdits: Edit[] = [];
    const componentWarnings: RecycleSourceWarning[] = [];
    let templateFile: string | undefined;
    const inline = property('template');
    const external = property('templateUrl');
    if (inline && isText(inline.initializer)) {
      const literal = inline.initializer;
      const template = literal.text;
      const result = recycleTemplate(compiler, template, filePath);
      if (result.edits.length === 0 && result.warnings.length === 0) {
        return undefined;
      }
      const start = literal.getStart(sourceFile) + 1;
      const raw = source.slice(start, literal.getEnd() - 1);
      const quote = source[start - 1]!;
      if (raw === template) {
        for (const edit of result.edits) {
          componentEdits.push({
            start: edit.start + start,
            end: edit.end + start,
            text: escapeFor(edit.text, quote),
          });
        }
        for (const { offset, message } of result.warnings) {
          componentWarnings.push({
            file: filePath,
            ...lineAndColumn(source, offset + start),
            message,
          });
        }
      } else {
        componentEdits.push({
          start: start - 1,
          end: literal.getEnd(),
          text: `\`${asTemplateLiteral(applyEdits(template, result.edits))}\``,
        });
        for (const { message } of result.warnings) {
          componentWarnings.push({
            file: filePath,
            ...lineAndColumn(source, start - 1),
            message,
          });
        }
      }
    } else if (external && isText(external.initializer)) {
      const file = path.resolve(
        path.dirname(filePath),
        external.initializer.text,
      );
      const template = readFile(file);
      if (template === undefined) return undefined;
      templateFile = file;
      const result = recycleTemplate(compiler, template, file);
      if (result.edits.length === 0 && result.warnings.length === 0) {
        return undefined;
      }
      componentEdits.push({
        start: external.getStart(sourceFile),
        end: external.getEnd(),
        text: `template: \`${asTemplateLiteral(applyEdits(template, result.edits))}\``,
      });
      for (const { offset, message } of result.warnings) {
        componentWarnings.push({
          file,
          ...lineAndColumn(template, offset),
          message,
        });
      }
    } else {
      return undefined;
    }

    // Only a row the rewrite made needs the directive: a list whose @for it
    // left just loses its `recycle`.
    if (!componentEdits.some(({ text }) => text.includes('*lynxListFor='))) {
      return {
        edits: componentEdits,
        warnings: componentWarnings,
        templateFile,
      };
    }
    const imports = property('imports');
    if (!imports) {
      const standalone = property('standalone');
      if (
        standalone &&
        standalone.initializer.kind === typescript.SyntaxKind.FalseKeyword
      ) {
        componentWarnings.push({
          file: filePath,
          ...lineAndColumn(source, metadata.getStart(sourceFile)),
          message:
            'A <list recycle> in a component declared in an NgModule ' +
            '(standalone: false) builds every row up front, as a plain @for ' +
            "does: the rewrite can't add LynxListFor to its module's " +
            'imports. Rewrite its @for with *lynxListFor to recycle its rows.',
        });
        return { edits: [], warnings: componentWarnings };
      }
      const at = metadata.getStart(sourceFile) + 1;
      componentEdits.push({
        start: at,
        end: at,
        text: ` imports: [${DIRECTIVE}],`,
      });
    } else if (typescript.isArrayLiteralExpression(imports.initializer)) {
      const { elements } = imports.initializer;
      const last = elements[elements.length - 1];
      componentEdits.push(
        last
          ? { start: last.getEnd(), end: last.getEnd(), text: `, ${DIRECTIVE}` }
          : {
              start: elements.pos,
              end: elements.pos,
              text: DIRECTIVE,
            },
      );
    } else {
      // `imports: SHARED`: spread into an array with the directive, which
      // Angular still reads statically.
      const value = imports.initializer;
      componentEdits.push(
        {
          start: value.getStart(sourceFile),
          end: value.getStart(sourceFile),
          text: '[...',
        },
        { start: value.getEnd(), end: value.getEnd(), text: `, ${DIRECTIVE}]` },
      );
    }
    return { edits: componentEdits, warnings: componentWarnings, templateFile };
  };

  let rewritten = false;
  const visit = (node: ts.Node): void => {
    if (typescript.isDecorator(node)) {
      const call = node.expression;
      if (
        typescript.isCallExpression(call) &&
        ((typescript.isIdentifier(call.expression) &&
          call.expression.text === 'Component') ||
          (typescript.isPropertyAccessExpression(call.expression) &&
            call.expression.name.text === 'Component'))
      ) {
        const metadata = call.arguments[0];
        if (metadata && typescript.isObjectLiteralExpression(metadata)) {
          const result = recycleComponent(metadata);
          if (result) {
            edits.push(...result.edits);
            warnings.push(...result.warnings);
            rewritten ||= result.edits.some(({ text }) =>
              text.includes(DIRECTIVE),
            );
            if (result.templateFile && result.edits.length > 0) {
              templateFiles.push(result.templateFile);
            }
          }
        }
        return;
      }
    }
    typescript.forEachChild(node, visit);
  };
  visit(sourceFile);

  if (rewritten) {
    // On the line of the file's last import, so the lines after keep their
    // numbers.
    const imports = sourceFile.statements.filter(
      typescript.isImportDeclaration,
    );
    const lastImport = imports[imports.length - 1];
    const at = lastImport?.getEnd() ?? 0;
    edits.push({
      start: at,
      end: at,
      text: `${lastImport ? ' ' : ''}import { LynxListFor as ${DIRECTIVE} } from '@blotch/angular-lynx';${lastImport ? '' : ' '}`,
    });
  }
  if (edits.length === 0 && warnings.length === 0) return undefined;
  return { code: applyEdits(source, edits), edits, warnings, templateFiles };
};
