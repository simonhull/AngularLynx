import path from 'node:path';
import type { RsbuildPluginAPI, Rspack } from '@lynx-js/rspeedy';
import * as ts from 'typescript';
import { isAngularLynxPackageModule, LAYERS } from '../layers.js';
import { INTL_APIS, type IntlApi, resolveIntlApis } from './apis.js';

/**
 * How the build reports code that needs an `Intl` API Lynx lacks and the
 * `intl` option doesn't add:
 *
 * - `'warning'`, the default: as warnings, which leave the build passing.
 * - `'error'`: as errors, which fail it.
 * - `'off'`: not at all.
 *
 * The same levels as `elementChecks`.
 */
export type IntlChecks = 'warning' | 'error' | 'off';

/** The values `intlChecks` takes, for checking angular.json's. */
const LEVELS: readonly IntlChecks[] = ['warning', 'error', 'off'];

/**
 * The level a build uses: the plugin's own option wins, as `eagerImports`'
 * does, since a plain rspeedy app has no Angular CLI build options to set it
 * in. Otherwise angular.json's `intlChecks` build option, and `'warning'`
 * without either.
 *
 * @param option - The plugin's `intlChecks` option.
 * @param buildOptions - The Angular CLI's build options, under `ng build` or
 *   `ng serve`.
 * @returns The level to report at.
 */
export const resolveIntlChecks = (
  option: IntlChecks | undefined,
  buildOptions: Readonly<Record<string, unknown>> | undefined,
): IntlChecks => {
  const value = option ?? buildOptions?.['intlChecks'] ?? 'warning';
  if (!LEVELS.includes(value as IntlChecks)) {
    // A plain rspeedy app's lynx.config.ts may be JavaScript, which nothing
    // type-checks.
    throw new Error(
      `pluginAngularLynx(): intlChecks must be 'warning', 'error' or 'off', not ${JSON.stringify(value)}.`,
    );
  }
  return value as IntlChecks;
};

/** Something a module does that needs an `Intl` API Lynx lacks. */
export type IntlUse = {
  /** What the code does, as the message names it: `Intl.PluralRules`. */
  readonly name: string;
  /** The APIs of the `intl` option, any one of which gives it what it needs. */
  readonly apis: readonly IntlApi[];
};

const API_NAMES: ReadonlySet<string> = new Set(INTL_APIS);

/** The globals code reaches `Intl` through: `globalThis.Intl`. */
const GLOBAL_OBJECTS: ReadonlySet<string> = new Set([
  'globalThis',
  'window',
  'self',
  'global',
]);

/**
 * The options a date formats with, which the engine's own
 * `Date.prototype.toLocaleString()` ignores without `Intl`.
 */
const DATE_OPTIONS: ReadonlySet<string> = new Set([
  'calendar',
  'dateStyle',
  'day',
  'dayPeriod',
  'era',
  'formatMatcher',
  'fractionalSecondDigits',
  'hour',
  'hour12',
  'hourCycle',
  'minute',
  'month',
  'second',
  'timeStyle',
  'timeZone',
  'timeZoneName',
  'weekday',
  'year',
]);

/**
 * The options `Number.prototype.toLocaleString()` formats without `Intl`
 * (es-builtins/number-to-locale-string.js), and those that change nothing a
 * number shows. Any other number option (`style`, `currency`, `notation`…)
 * is ignored without `NumberFormat`.
 */
const FALLBACK_NUMBER_OPTIONS: ReadonlySet<string> = new Set([
  'localeMatcher',
  'maximumFractionDigits',
  'minimumFractionDigits',
  'numberingSystem',
  'useGrouping',
]);

/**
 * Text a module needs before it's worth parsing: one of the names this
 * looks for. It matches more than that (a comment, a string), never less,
 * except a name written with escapes, which code doesn't do.
 */
const HINT = /\bIntl\b|toLocale(?:Date|Time)?String|localeCompare/;

/**
 * The expression inside any parentheses around `node`.
 */
const unwrap = (node: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(node) ? unwrap(node.expression) : node;

/**
 * Whether an argument is known, from the code alone, to ask for a locale or
 * options: a string (`'de-DE'`), a list (`['de-DE']`) or an object with a
 * property (`{ numeric: true }`). A variable or a call may hold `undefined`,
 * which asks for nothing, so it isn't counted, nor is `undefined` or `{}`.
 */
const asksForLocale = (node: ts.Expression): boolean =>
  ts.isStringLiteralLike(node) ||
  (ts.isArrayLiteralExpression(node) && node.elements.length > 0) ||
  (ts.isObjectLiteralExpression(node) && node.properties.length > 0);

/**
 * The name of a property written as `a.b` or `a['b']`, if it's one.
 */
const propertyName = (node: ts.Node): string | undefined => {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (
    ts.isElementAccessExpression(node) &&
    ts.isStringLiteralLike(node.argumentExpression)
  ) {
    return node.argumentExpression.text;
  }
  return undefined;
};

/**
 * The object of `a.b` or `a['b']`.
 */
const objectOf = (node: ts.Node): ts.Expression | undefined =>
  ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)
    ? node.expression
    : undefined;

/**
 * Whether the module declares a binding named `Intl` of its own.
 */
const declaresIntl = (sourceFile: ts.SourceFile): boolean => {
  const visit = (node: ts.Node): boolean => {
    const name = (node as { name?: ts.Node }).name;
    if (
      (ts.isVariableDeclaration(node) ||
        ts.isParameter(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isClassDeclaration(node) ||
        ts.isImportClause(node) ||
        ts.isImportSpecifier(node) ||
        ts.isNamespaceImport(node) ||
        ts.isBindingElement(node)) &&
      name !== undefined &&
      ts.isIdentifier(name) &&
      name.text === 'Intl'
    ) {
      return true;
    }
    return ts.forEachChild(node, visit) ?? false;
  };
  return visit(sourceFile);
};

/**
 * Whether `node` is the global `Intl`: the identifier, read as a value, or
 * `globalThis.Intl` and its siblings.
 */
const isIntl = (node: ts.Node): boolean => {
  if (ts.isIdentifier(node)) {
    const parent = node.parent;
    return (
      node.text === 'Intl' &&
      // `a.Intl` names a property, and `Intl.X` in a type is a type.
      !(ts.isPropertyAccessExpression(parent) && parent.name === node) &&
      !ts.isQualifiedName(parent) &&
      !ts.isTypeReferenceNode(parent)
    );
  }
  const object = objectOf(node);
  return (
    object !== undefined &&
    propertyName(node) === 'Intl' &&
    ts.isIdentifier(object) &&
    GLOBAL_OBJECTS.has(object.text)
  );
};

/**
 * Skips the parentheses around `node`, upward.
 */
const outerOf = (node: ts.Node): ts.Node => {
  let outer = node;
  while (ts.isParenthesizedExpression(outer.parent)) outer = outer.parent;
  return outer;
};

/**
 * Whether `node`'s value is only tested, as a feature check tests it: the
 * operand of `typeof` or `!`, the condition of an `if`, a loop or `?:`, the
 * left of `&&`, `||` or `??`, a side of a comparison, or a chain that goes
 * on with `?.`.
 */
const isTested = (node: ts.Node): boolean => {
  const outer = outerOf(node);
  const parent = outer.parent;
  if (ts.isTypeOfExpression(parent)) return true;
  if (
    ts.isPrefixUnaryExpression(parent) &&
    parent.operator === ts.SyntaxKind.ExclamationToken
  ) {
    return true;
  }
  if (
    (ts.isIfStatement(parent) ||
      ts.isWhileStatement(parent) ||
      ts.isDoStatement(parent)) &&
    parent.expression === outer
  ) {
    return true;
  }
  if (ts.isConditionalExpression(parent) && parent.condition === outer) {
    return true;
  }
  if (ts.isBinaryExpression(parent)) {
    const operator = parent.operatorToken.kind;
    if (
      parent.left === outer &&
      (operator === ts.SyntaxKind.AmpersandAmpersandToken ||
        operator === ts.SyntaxKind.BarBarToken ||
        operator === ts.SyntaxKind.QuestionQuestionToken)
    ) {
      return true;
    }
    if (
      operator === ts.SyntaxKind.EqualsEqualsEqualsToken ||
      operator === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
      operator === ts.SyntaxKind.EqualsEqualsToken ||
      operator === ts.SyntaxKind.ExclamationEqualsToken
    ) {
      return true;
    }
  }
  // `Intl?.X` or `Intl.X?.()`: the code expects it may be missing.
  return (
    (ts.isPropertyAccessExpression(parent) ||
      ts.isElementAccessExpression(parent) ||
      ts.isCallExpression(parent)) &&
    parent.questionDotToken !== undefined
  );
};

/**
 * The string a node is, if it's a string literal.
 */
const stringOf = (node: ts.Node | undefined): string | undefined =>
  node !== undefined && ts.isStringLiteralLike(node) ? node.text : undefined;

/**
 * The keys of an object literal, or none when it isn't one.
 */
const keysOf = (node: ts.Expression | undefined): string[] | undefined => {
  if (node === undefined || !ts.isObjectLiteralExpression(node)) {
    return undefined;
  }
  return node.properties.flatMap((property) => {
    const name = property.name;
    if (name === undefined) return [];
    if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) {
      return [name.text];
    }
    return [];
  });
};

/**
 * What a call of one of the locale methods asks for that the engine's own
 * ignores without `Intl`, if anything (see findIntlUses).
 */
const methodUse = (
  method: string,
  written: readonly ts.Expression[],
): IntlUse | undefined => {
  // `('de-DE')` asks for a locale as `'de-DE'` does.
  const args = written.map(unwrap);
  const given = args.filter(asksForLocale);
  switch (method) {
    case 'toLocaleDateString':
    case 'toLocaleTimeString':
      return given.length > 0
        ? {
            name: `${method}() with a locale or options`,
            apis: ['DateTimeFormat'],
          }
        : undefined;
    case 'localeCompare':
      // The first argument is the other string.
      return args.slice(1).some(asksForLocale)
        ? {
            name: 'localeCompare() with a locale or options',
            apis: ['Collator'],
          }
        : undefined;
    case 'toLocaleString': {
      const keys = keysOf(args[1]);
      if (keys?.some((key) => DATE_OPTIONS.has(key))) {
        return {
          name: 'toLocaleString() with date options',
          apis: ['DateTimeFormat'],
        };
      }
      if (keys?.some((key) => !FALLBACK_NUMBER_OPTIONS.has(key))) {
        return {
          name: 'toLocaleString() with number options',
          apis: ['NumberFormat'],
        };
      }
      // A number formats as en-US without Intl, which a date nearly does
      // too: only a locale written out, and not English, is sure to differ.
      const locale = stringOf(args[0]);
      if (locale !== undefined && !/^en(?:-|$)/i.test(locale)) {
        return {
          name: 'toLocaleString() with a locale',
          apis: ['NumberFormat', 'DateTimeFormat'],
        };
      }
      return undefined;
    }
    default:
      return undefined;
  }
};

/**
 * What a module does that needs an `Intl` API the `intl` option can add,
 * each named once, in the order it first does it:
 *
 * - **`Intl.X`**, for each of INTL_APIS, read through `Intl`,
 *   `globalThis.Intl` (or `window`, `self`, `global`), by a string key, or
 *   taken apart (`const { PluralRules } = Intl`). Lynx has no `Intl` where
 *   the app runs, so each throws `ReferenceError: Intl is not defined`.
 * - **The locale methods given what only `Intl` reads**, which Lynx's engine
 *   ignores rather than throws on: `toLocaleDateString()` and
 *   `toLocaleTimeString()` with a locale or options (it writes every date as
 *   `01/15/2026`), `localeCompare()` with a locale or options (it compares
 *   UTF-16 code units), and `toLocaleString()` with options that the
 *   fallback for numbers (es-builtins/number-to-locale-string.js) doesn't
 *   format or with a locale written out that isn't English. A call whose
 *   arguments are variables isn't counted: what they hold isn't known.
 *
 * A use behind a feature check is left out: in a module that tests for
 * `Intl` anywhere (`typeof Intl`, `'Intl' in globalThis`, `globalThis.Intl
 * &&`), nothing is counted, and in one that tests for an API (`typeof
 * Intl.PluralRules`, `'PluralRules' in Intl`, `Intl.PluralRules ? … : …`),
 * that API isn't. The check is the module's, not the statement's, so a
 * module that checks for `Intl` in one place and not in another counts as
 * checking: a missed warning costs less than a wrong one. A module with an
 * `Intl` of its own isn't looked at for `Intl.X`, nor are comments, strings
 * and types.
 *
 * @param code - The module's code, as it's bundled.
 * @param filename - The module's path.
 * @returns What it uses.
 */
export const findIntlUses = (code: string, filename: string): IntlUse[] => {
  if (!HINT.test(code)) return [];
  const sourceFile = ts.createSourceFile(
    filename,
    code,
    ts.ScriptTarget.Latest,
    true,
    /\.[cm]?tsx?$/.test(filename) ? ts.ScriptKind.TS : ts.ScriptKind.JS,
  );
  const ownIntl = declaresIntl(sourceFile);
  let checksIntl = false;
  const checkedApis = new Set<string>();
  const uses = new Map<string, IntlUse>();
  const use = (found: IntlUse): void => {
    if (!uses.has(found.name)) uses.set(found.name, found);
  };
  const apiUses: { api: IntlApi }[] = [];
  const visit = (node: ts.Node): void => {
    if (!ownIntl && isIntl(node)) {
      const parent = outerOf(node).parent;
      const api = propertyName(parent);
      if (
        api !== undefined &&
        objectOf(parent) !== undefined &&
        outerOf(objectOf(parent) as ts.Node) === outerOf(node)
      ) {
        if (API_NAMES.has(api)) {
          // `globalThis.Intl?.PluralRules` expects it may be missing.
          const optional =
            (ts.isPropertyAccessExpression(parent) ||
              ts.isElementAccessExpression(parent)) &&
            parent.questionDotToken !== undefined;
          if (optional || isTested(parent)) checkedApis.add(api);
          else apiUses.push({ api: api as IntlApi });
        }
      } else if (
        ts.isBinaryExpression(parent) &&
        parent.operatorToken.kind === ts.SyntaxKind.InKeyword &&
        parent.right === outerOf(node)
      ) {
        // `'PluralRules' in Intl`
        const api = stringOf(parent.left);
        if (api !== undefined) checkedApis.add(api);
      } else if (
        ts.isVariableDeclaration(parent) &&
        parent.initializer === outerOf(node) &&
        ts.isObjectBindingPattern(parent.name)
      ) {
        // `const { PluralRules } = Intl`
        for (const element of parent.name.elements) {
          const name = element.propertyName ?? element.name;
          if (ts.isIdentifier(name) && API_NAMES.has(name.text)) {
            apiUses.push({ api: name.text as IntlApi });
          }
        }
      } else if (isTested(node)) {
        checksIntl = true;
      }
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.InKeyword &&
      stringOf(node.left) === 'Intl'
    ) {
      // `'Intl' in globalThis`
      checksIntl = true;
    } else if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression)
    ) {
      const found = methodUse(node.expression.name.text, node.arguments);
      if (found) use(found);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  if (checksIntl) return [];
  const methodUses = [...uses.values()];
  uses.clear();
  for (const { api } of apiUses) {
    if (!checkedApis.has(api)) use({ name: `Intl.${api}`, apis: [api] });
  }
  return [...uses.values(), ...methodUses];
};

/** What the bundle uses, by what the message names, with the files that do. */
export type IntlUsage = IntlUse & { readonly files: readonly string[] };

/**
 * Whether `file` is code the check leaves out: FormatJS's polyfills and the
 * module the `intl` option writes (apply-intl.ts), which define `Intl`, and
 * AngularLynx's own packages, which check for it.
 */
const isExempt = (file: string): boolean =>
  /[\\/]node_modules[\\/]@formatjs[\\/]/.test(file) ||
  /[\\/]node_modules[\\/]\.cache[\\/]angular-lynx[\\/]intl[\\/]/.test(file) ||
  isAngularLynxPackageModule(file);

/** A module as the bundle has it: its file, and the thread's layer. */
export type BundledFile = { file: string; layer: string };

/**
 * Keeps, for each module of the `lynx` environment and each thread's copy of
 * it, what it uses of `Intl`, as angular.ts's transform reports them.
 */
export type IntlUsageCollector = {
  /**
   * Records one thread's copy of a module, as it's bundled. The copy
   * transformed again (a watch rebuild) replaces what it said; the other
   * thread's copy, which can keep uses this one drops (as
   * `backgroundTreeShaking: 'aggressive'` does), is kept.
   */
  record(file: string, layer: string, code: string): void;
  /**
   * What the modules among `modules` use, on either thread, each with the
   * files that use it.
   */
  usesIn(modules: Iterable<BundledFile>): IntlUsage[];
};

export const createIntlUsageCollector = (): IntlUsageCollector => {
  // By layer, then file.
  const used = new Map<string, Map<string, readonly IntlUse[]>>();
  return {
    record(file, layer, code) {
      const key = path.normalize(file);
      if (isExempt(key)) return;
      const uses = findIntlUses(code, file);
      let layerUses = used.get(layer);
      if (uses.length > 0) {
        if (!layerUses) used.set(layer, (layerUses = new Map()));
        layerUses.set(key, uses);
      } else {
        layerUses?.delete(key);
      }
    },
    usesIn(modules) {
      const usage = new Map<string, { use: IntlUse; files: Set<string> }>();
      for (const { file, layer } of modules) {
        const key = path.normalize(file);
        for (const use of used.get(layer)?.get(key) ?? []) {
          const entry = usage.get(use.name) ?? { use, files: new Set() };
          entry.files.add(key);
          usage.set(use.name, entry);
        }
      }
      return [...usage.values()].map(({ use, files }) => ({
        ...use,
        files: [...files],
      }));
    },
  };
};

/**
 * What a use does on the device, measured on Lynx 4.1's main and background
 * threads (PrimJS, iOS and Android).
 */
const effectOf = (use: IntlUse): string => {
  if (use.name.startsWith('Intl.')) {
    return 'but Lynx has no Intl where the app runs, so it throws "Intl is not defined" on the device';
  }
  if (use.apis.length > 1) {
    return 'whose locale Lynx ignores without Intl: on the device a number reads as in en-US and a date as 01/15/2026, 01:05:09 PM';
  }
  switch (use.apis[0]) {
    case 'Collator':
      return 'whose locale and options Lynx ignores without Intl: on the device it compares UTF-16 code units, so "file10" sorts before "file2" and "é" after "z"';
    case 'NumberFormat':
      return 'whose options Lynx ignores without Intl: on the device a currency, percent or compact number reads as a plain en-US number';
    default:
      return 'whose locale and options Lynx ignores without Intl: on the device every date reads 01/15/2026, 01:05:09 PM';
  }
};

/** How many files a message names before it counts the rest. */
const FILES_NAMED = 3;

/**
 * The message for each use the `intl` option doesn't cover: the API, the
 * files that use it and the fix. An API the option lists covers a use, and
 * so do those its polyfills call (NumberFormat's adds PluralRules).
 *
 * @param usage - What the bundle uses (IntlUsageCollector.usesIn).
 * @param listed - The APIs the `intl` option lists.
 * @param rootPath - The project's folder, which file names are relative to.
 * @returns One message per use, in `usage`'s order.
 */
export const intlCheckMessages = (
  usage: readonly IntlUsage[],
  listed: readonly IntlApi[],
  rootPath: string,
): string[] => {
  const added = new Set(resolveIntlApis(listed));
  return usage
    .filter((use) => !use.apis.some((api) => added.has(api)))
    .map((use) => {
      const names = use.files.map((file) =>
        path.relative(rootPath, file).split(path.sep).join('/'),
      );
      const files =
        names.length > FILES_NAMED
          ? `${names.slice(0, FILES_NAMED).join(', ')} and ${names.length - FILES_NAMED} more`
          : names.join(', ');
      const what = `${use.name} is used in ${files}, ${effectOf(use)}.`;
      const fix =
        use.apis.length === 1
          ? `add "${use.apis[0]}" to the intl build option`
          : `add "${use.apis[0]}" (for a number) or "${use.apis[1]}" (for a date) to the intl build option`;
      return `${what} To fix it, ${fix} (in angular.json, or pluginAngularLynx({ intl })). If the code never runs on Lynx, set "intlChecks": "off".`;
    });
};

/**
 * A module as rspack's `finishModules` passes it: its file and its layer.
 */
type BundledModule = {
  nameForCondition(): string | null | undefined;
  readonly layer?: string | null;
};

const PLUGIN_NAME = 'lynx:angular:intl-checks';

export type IntlChecksOptions = {
  readonly collector: IntlUsageCollector;
  readonly level: Exclude<IntlChecks, 'off'>;
  /** The APIs the `intl` option lists. */
  readonly apis: readonly IntlApi[];
  readonly rootPath: string;
};

/**
 * Reports, for the `lynx` environment, what the bundle's modules use of
 * `Intl` that the `intl` option doesn't add, from rspack's module graph once
 * it's built (`finishModules`), so a file only reached for its types, or
 * left out of this build, doesn't count.
 *
 * A module rspack takes from its persistent cache isn't transformed again,
 * so the collector never hears about it. With that cache on, nothing is
 * reported: a check that sees only some modules would come and go.
 */
export class IntlChecksPlugin {
  readonly #options: IntlChecksOptions;

  constructor(options: IntlChecksOptions) {
    this.#options = options;
  }

  apply(compiler: Rspack.Compiler): void {
    const cache = compiler.options.cache;
    if (
      typeof cache === 'object' &&
      cache !== null &&
      cache.type === 'persistent'
    ) {
      return;
    }
    const { collector, level, apis, rootPath } = this.#options;
    compiler.hooks.thisCompilation.tap(PLUGIN_NAME, (compilation) => {
      compilation.hooks.finishModules.tap(PLUGIN_NAME, (modules) => {
        const files: BundledFile[] = [];
        for (const module of modules as Iterable<BundledModule>) {
          const file = module.nameForCondition();
          if (
            file &&
            (module.layer === LAYERS.MAIN_THREAD ||
              module.layer === LAYERS.BACKGROUND)
          ) {
            files.push({ file, layer: module.layer });
          }
        }
        const reports =
          level === 'error' ? compilation.errors : compilation.warnings;
        for (const message of intlCheckMessages(
          collector.usesIn(files),
          apis,
          rootPath,
        )) {
          const error = new Error(message) as Error & { hideStack?: boolean };
          error.name =
            level === 'error' ? 'IntlCheckError' : 'IntlCheckWarning';
          // The stack would point into this plugin, not at the app's code.
          error.hideStack = true;
          reports.push(error as never);
        }
      });
    });
  }
}

/**
 * Adds IntlChecksPlugin to the `lynx` environment, unless `level` is
 * `'off'`. The `web` environment runs in a browser, which has `Intl`.
 */
export const applyIntlChecks = (
  api: Pick<RsbuildPluginAPI, 'modifyBundlerChain' | 'context'>,
  {
    level,
    apis,
    collector,
  }: {
    readonly level: IntlChecks;
    readonly apis: readonly IntlApi[];
    readonly collector: IntlUsageCollector;
  },
): void => {
  if (level === 'off') return;
  const rootPath = api.context.rootPath;
  api.modifyBundlerChain((chain, { environment }) => {
    if (environment.name !== 'lynx') return;
    chain
      .plugin(PLUGIN_NAME)
      .use(IntlChecksPlugin, [{ collector, level, apis, rootPath }]);
  });
};
