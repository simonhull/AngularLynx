import fs from 'node:fs';
import path from 'node:path';
import type * as AngularCompiler from '@angular/compiler';
import type * as AotCompilationModule from '@angular/build/src/tools/angular/compilation/aot-compilation';
import type * as ts from 'typescript';
import type {
  AngularDiagnosticLocation,
  AngularDiagnosticMessage,
  AngularDiagnostics,
} from './angular-diagnostics.js';
import type { LynxDiagnostic } from './lynx-diagnostics.js';
import { initializeHash } from './utils/angular/build-internals.js';
import { mayRecycle, recycleTemplate } from './list-recycle.js';
import {
  mayRecycleSource,
  type ReadFile,
  type RecycledSource,
  recycleSource,
} from './list-recycle-source.js';
import {
  moveSourcePositions,
  offsetBeforeEdits,
  type SourceMapPayload,
} from './source-map-edits.js';

/** A file the compilation got rewritten, and its text as written. */
export type RecycledFile = RecycledSource & { original: string };

const readFile: ReadFile = (file) => {
  try {
    return fs.readFileSync(file, 'utf-8');
  } catch {
    return undefined;
  }
};

/**
 * The files of the app's own that might hold a component.
 */
const isProjectSource = (file: string): boolean =>
  /\.[cm]?tsx?$/.test(file) &&
  !file.endsWith('.d.ts') &&
  !/[\\/]node_modules[\\/]/.test(file);

/**
 * Whether any of the files, or a template one of them names, has a
 * `<list recycle>`, read from disk. The build asks before it compiles, to
 * pick the compilation that rewrites them (see createRecyclingCompilation),
 * so an app without one keeps Angular's own. The text is searched first, and
 * only a file that mentions both a `<list` and `recycle` is parsed: a
 * comment about recycled rows doesn't count.
 *
 * @param files - The files to look in.
 * @param typescript - The TypeScript to parse a component file with.
 * @param loadCompiler - Loads `@angular/compiler`, the first time a file
 *   needs parsing.
 */
export const anyRecycles = async (
  files: Iterable<string>,
  typescript: typeof ts,
  loadCompiler: () => Promise<typeof AngularCompiler>,
): Promise<boolean> => {
  for (const file of files) {
    if (/\.html?$/.test(file)) {
      // A template on its own: one a component names, edited.
      const template = readFile(file) ?? '';
      if (
        mayRecycle(template) &&
        recycleTemplate(await loadCompiler(), template, file).edits.length > 0
      ) {
        return true;
      }
      continue;
    }
    if (!isProjectSource(file)) continue;
    const source = readFile(file);
    if (
      source !== undefined &&
      mayRecycleSource(file, source, readFile) &&
      recycleSource(await loadCompiler(), typescript, file, source, readFile)
    ) {
      return true;
    }
  }
  return false;
};

/**
 * The project's files under `directories`, which may hold components: the
 * app's TypeScript, without node_modules, output folders and hidden ones.
 */
export const projectSourcesUnder = (
  directories: Iterable<string>,
): string[] => {
  const files: string[] = [];
  const seen = new Set<string>();
  const walk = (directory: string): void => {
    if (seen.has(directory)) return;
    seen.add(directory);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (
          !entry.name.startsWith('.') &&
          entry.name !== 'node_modules' &&
          entry.name !== 'dist'
        ) {
          walk(file);
        }
      } else if (isProjectSource(file)) {
        files.push(file);
      }
    }
  };
  for (const directory of directories) walk(directory);
  return files;
};

/**
 * The component files with recycled lists, rewritten (see recycleSource),
 * which the compilation's compiler host is given in place of the files on
 * disk. Each file is read and decided once, until it or a template it
 * names changes.
 */
export class RecycledSources {
  readonly #typescript: typeof ts;
  #compiler: typeof AngularCompiler | undefined;
  /** Each file decided: its rewrite and its SourceFile, or `null` for none. */
  readonly #decided = new Map<
    string,
    { file: RecycledFile; sourceFile: ts.SourceFile } | null
  >();
  /** The components each external template is rewritten into. */
  readonly #owners = new Map<string, Set<string>>();

  constructor(typescript: typeof ts) {
    this.#typescript = typescript;
  }

  /**
   * Hands over `@angular/compiler`, which the rewrite parses with.
   */
  useCompiler(compiler: typeof AngularCompiler): void {
    this.#compiler = compiler;
  }

  /**
   * The rewritten SourceFile for a file the compiler host asks for, or
   * `undefined` to read the file as it is.
   *
   * @param fileName - As TypeScript names it.
   * @param options - The program's compiler options, which say how the
   *   file is parsed as TypeScript's own host would.
   */
  sourceFile(
    fileName: string,
    options: ts.CompilerOptions,
  ): ts.SourceFile | undefined {
    const compiler = this.#compiler;
    if (!compiler || !isProjectSource(fileName)) return undefined;
    const key = path.normalize(fileName);
    let decided = this.#decided.get(key);
    if (decided === undefined) {
      decided = null;
      const original = readFile(key);
      const result =
        original === undefined
          ? undefined
          : recycleSource(compiler, this.#typescript, key, original, readFile);
      if (original !== undefined && result) {
        const typescript = this.#typescript;
        decided = {
          file: { ...result, original },
          sourceFile: typescript.createSourceFile(fileName, result.code, {
            languageVersion: options.target ?? typescript.ScriptTarget.Latest,
            impliedNodeFormat: typescript.getImpliedNodeFormatForFile(
              fileName,
              undefined,
              typescript.sys,
              options,
            ),
            jsDocParsingMode: typescript.JSDocParsingMode.ParseForTypeErrors,
          }),
        };
        for (const template of result.templateFiles) {
          let owners = this.#owners.get(template);
          if (!owners) this.#owners.set(template, (owners = new Set()));
          owners.add(key);
        }
      }
      this.#decided.set(key, decided);
    }
    return decided?.sourceFile;
  }

  /**
   * Forgets what was decided for changed files, and for the components that
   * hold a changed template, so they're read again.
   */
  forget(files: Iterable<string>): void {
    for (const file of files) {
      const key = path.normalize(file);
      this.#decided.delete(key);
      for (const owner of this.#owners.get(key) ?? []) {
        this.#decided.delete(owner);
      }
      this.#owners.delete(key);
    }
  }

  /**
   * The rewritten files, by path.
   */
  get files(): ReadonlyMap<string, RecycledFile> {
    const files = new Map<string, RecycledFile>();
    for (const [file, decided] of this.#decided) {
      if (decided) files.set(file, decided.file);
    }
    return files;
  }
}

type AotCompilationClass = typeof AotCompilationModule.AotCompilation;

/**
 * An in-process `AotCompilation` whose compiler host reads the component
 * files with recycled lists as `sources` rewrites them.
 *
 * Angular's own compilation (`createAngularCompilation`, the plugin's
 * default) runs in a worker thread that reads every file from disk, with no
 * hook for a template: `@angular/build`'s host transforms only stylesheets
 * (`transformResource`), and the worker is handed nothing but stylesheet and
 * web worker callbacks. An in-process compilation builds its host with the
 * compilation's own source file cache, which it checks before the disk
 * (`augmentHostWithCaching`), so the rewritten files are served from there.
 *
 * It leans on three protected members of `@angular/build`'s
 * TypeScriptCompilation, a class its package doesn't export: `sourceFiles`,
 * the cache; `invalidateFiles`, through which `update()` and `initialize()`
 * evict changed files; and `loadConfiguration`, for the compiler options the
 * rewritten files are parsed with. A test compiles a component through it
 * (list-recycle-compilation.test.ts), so an Angular update that changes
 * them fails there. Only an app with a `<list recycle>` compiles this way;
 * the others keep Angular's worker.
 */
export const createRecyclingCompilation = (
  AotCompilation: AotCompilationClass,
  sources: RecycledSources,
  loadCompiler: () => Promise<typeof AngularCompiler>,
  browserOnlyBuild: boolean,
): InstanceType<AotCompilationClass> => {
  /**
   * The compilation's source file cache, answering for the rewritten files
   * first. TypeScript's host asks `has()` and then `get()` for each file.
   */
  class RecyclingSourceFiles extends Map<string, ts.SourceFile> {
    options: ts.CompilerOptions = {};
    override has(fileName: string): boolean {
      return (
        sources.sourceFile(fileName, this.options) !== undefined ||
        super.has(fileName)
      );
    }
    override get(fileName: string): ts.SourceFile | undefined {
      return sources.sourceFile(fileName, this.options) ?? super.get(fileName);
    }
  }

  class RecyclingCompilation extends AotCompilation {
    protected override readonly sourceFiles = new RecyclingSourceFiles();

    override async initialize(
      ...args: Parameters<InstanceType<AotCompilationClass>['initialize']>
    ) {
      // What Angular's worker does first, for the host's SourceFile
      // versions (`@angular/build`'s utils/hash.ts).
      await initializeHash();
      sources.useCompiler(await loadCompiler());
      return super.initialize(...args);
    }

    protected override async loadConfiguration(
      ...args: Parameters<
        InstanceType<AotCompilationClass>['loadConfiguration']
      >
    ) {
      const configuration = await super.loadConfiguration(...args);
      this.sourceFiles.options = configuration.compilerOptions;
      return configuration;
    }

    protected override invalidateFiles(files: Iterable<string>): void {
      const list = [...files];
      sources.forget(list);
      super.invalidateFiles(list);
    }
  }

  return new RecyclingCompilation(browserOnlyBuild);
};

/**
 * A compiled file's map, pointing back into the file as the app wrote it
 * rather than as the compilation read it (see moveSourcePositions).
 */
export const restoreSourceMap = (
  map: SourceMapPayload,
  file: string,
  recycled: RecycledFile,
): SourceMapPayload => {
  const sources = map.sources ?? [];
  const name = path.basename(file);
  const index =
    sources.length === 1
      ? 0
      : sources.findIndex((source) => path.basename(source) === name);
  if (index < 0) return map;
  return moveSourcePositions(
    map,
    index,
    recycled.original,
    recycled.code,
    [...recycled.edits].sort((a, b) => a.start - b.start),
  );
};

/**
 * The line and column of a location in a rewritten file, as written.
 */
const restoreLocation = (
  location: AngularDiagnosticLocation | null | undefined,
  files: ReadonlyMap<string, RecycledFile>,
): AngularDiagnosticLocation | null | undefined => {
  if (!location?.file || location.line === undefined) return location;
  const recycled = files.get(path.normalize(path.resolve(location.file)));
  if (!recycled) return location;
  const rewrittenLines = recycled.code.split('\n');
  const offset =
    rewrittenLines
      .slice(0, location.line - 1)
      .reduce((sum, line) => sum + line.length + 1, 0) + (location.column ?? 0);
  const original = offsetBeforeEdits(
    [...recycled.edits].sort((a, b) => a.start - b.start),
    offset,
  );
  const before = recycled.original.slice(0, original);
  const line = before.split('\n').length;
  const lineStart = before.lastIndexOf('\n') + 1;
  const lineEnd = recycled.original.indexOf('\n', lineStart);
  return {
    ...location,
    line,
    column: original - lineStart,
    lineText: recycled.original
      .slice(lineStart, lineEnd < 0 ? undefined : lineEnd)
      .trimEnd(),
  };
};

/**
 * The compile's diagnostics, with those in rewritten files pointing where
 * the app wrote the code they're about.
 */
export const restoreDiagnostics = (
  diagnostics: AngularDiagnostics,
  files: ReadonlyMap<string, RecycledFile>,
): AngularDiagnostics => {
  if (files.size === 0) return diagnostics;
  const restore = (message: AngularDiagnosticMessage) => ({
    ...message,
    location: restoreLocation(message.location, files),
    ...(message.notes && {
      notes: message.notes.map((note) => ({
        ...note,
        location: restoreLocation(note.location, files),
      })),
    }),
  });
  return {
    errors: diagnostics.errors.map(restore),
    warnings: diagnostics.warnings.map(restore),
  };
};

/** The warnings for the `@for`s the rewrite left, for the build to print. */
export const recycleDiagnostics = (
  files: ReadonlyMap<string, RecycledFile>,
): LynxDiagnostic[] =>
  [...files].flatMap(([component, { warnings }]) =>
    warnings.map(({ file, line, column, message }) => ({
      // The component, for the report to tell whether it's bundled.
      file: component,
      message: `${path.relative(process.cwd(), file)}:${line}:${column}: ${message}`,
      category: 'list' as const,
    })),
  );

/**
 * Whether the build rewrites a `@for` in a `<list recycle>` as
 * `*lynxListFor` (see recycleTemplate): the plugin's own `listRecycle`
 * option wins, as `eagerImports`' does, then angular.json's `listRecycle`
 * build option, and on without either. Off, every `@for` compiles as Angular
 * compiles it, and a `<list recycle>` is a plain list.
 *
 * @param option - The plugin's `listRecycle` option.
 * @param buildOptions - The Angular CLI's build options, under `ng build` or
 *   `ng serve`.
 * @returns Whether to rewrite them.
 */
export const resolveListRecycle = (
  option: boolean | undefined,
  buildOptions: Readonly<Record<string, unknown>> | undefined,
): boolean => {
  const value = option ?? buildOptions?.['listRecycle'] ?? true;
  if (typeof value !== 'boolean') {
    // A plain rspeedy app's lynx.config.ts may be JavaScript, which nothing
    // type-checks.
    throw new Error(
      `pluginAngularLynx(): listRecycle must be true or false, not ${JSON.stringify(value)}.`,
    );
  }
  return value;
};
