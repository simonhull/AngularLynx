import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  anyRecycles,
  createRecyclingCompilation,
  projectSourcesUnder,
  recycleDiagnostics,
  RecycledSources,
  resolveListRecycle,
  restoreDiagnostics,
  restoreSourceMap,
} from './list-recycle-compilation';
import { filterAngularDiagnostics } from './angular-diagnostics';
import { takeSourceMap } from './source-map-comment';
import {
  angularBuildRoot,
  angularTypeScript,
  AotCompilation,
  createAngularCompilation,
} from './utils/angular/build-internals';

/** The repository's node_modules, where the fixtures' packages resolve. */
const NODE_MODULES = path.resolve(angularBuildRoot, '..', '..');

let directory: string;

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'list-recycle-'));
});

afterEach(() => {
  fs.rmSync(directory, { recursive: true, force: true });
});

/**
 * Writes the files, relative to the test's directory.
 */
const write = (files: Record<string, string>): void => {
  for (const [name, contents] of Object.entries(files)) {
    const file = path.join(directory, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
  }
};

/**
 * An app of the files, with a tsconfig that compiles them all.
 */
const app = (files: Record<string, string>): string => {
  write({
    ...files,
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        module: 'ES2022',
        moduleResolution: 'bundler',
        strict: true,
        skipLibCheck: true,
        paths: {
          '@angular/*': [path.join(NODE_MODULES, '@angular', '*')],
          // The runtime's built types, which `npm run build` makes first.
          '@blotch/angular-lynx': [
            path.join(
              NODE_MODULES,
              '@blotch/angular-lynx/dist/types/blotch-angular-lynx.d.ts',
            ),
          ],
        },
      },
      files: Object.keys(files)
        .filter((name) => name.endsWith('.ts'))
        .map((name) => path.join(directory, name)),
      angularCompilerOptions: { strictTemplates: true },
    }),
  });
  return path.join(directory, 'tsconfig.json');
};

/**
 * A component whose template is `template`.
 */
const component = (
  template: string,
  name = 'Contacts',
  metadata = `template: \`${template}\``,
): string => `import { Component, signal } from '@angular/core';
import { LYNX_ELEMENTS } from '@blotch/angular-lynx';

type Contact = { id: number; name: string };

@Component({
  selector: 'app-${name.toLowerCase()}',
  imports: [LYNX_ELEMENTS],
  ${metadata},
})
export class ${name} {
  readonly contacts = signal<Contact[]>([]);
}
`;

const RECYCLED = `<list recycle>
    @for (c of contacts(); track c.id) {
      <list-item [estimated-main-axis-size-px]="64"><text>{{ c.name }}</text></list-item>
    } @empty {
      <list-item><text>None</text></list-item>
    }
  </list>`;

type Compilation = Awaited<ReturnType<typeof createAngularCompilation>>;

/**
 * Compiles the app as the plugin does, and returns each emitted file's
 * code and the diagnostics.
 */
const compile = async (
  compilation: Compilation,
  tsconfig: string,
  modifiedFiles?: Set<string>,
) => {
  await compilation.initialize(
    tsconfig,
    {
      processWebWorker: (file) => file,
      transformStylesheet: async () => null,
      modifiedFiles,
    },
    { sourcemap: true },
  );
  const diagnostics = filterAngularDiagnostics(
    await compilation.diagnoseFiles(),
  );
  const emitted = new Map<string, string>();
  for (const { filename, contents } of await compilation.emitAffectedFiles()) {
    emitted.set(
      path.normalize(filename),
      typeof contents === 'string'
        ? contents
        : Buffer.from(contents).toString(),
    );
  }
  return { emitted, diagnostics };
};

const recyclingCompilation = (sources: RecycledSources) =>
  createRecyclingCompilation(
    AotCompilation,
    sources,
    () => import('@angular/compiler'),
    // As the plugin makes it, and Angular's own compilation below.
    true,
  );

describe('createRecyclingCompilation', () => {
  it('compiles a @for in a <list recycle> as a *lynxListFor row', async () => {
    const tsconfig = app({ 'contacts.ts': component(RECYCLED) });
    const sources = new RecycledSources(angularTypeScript);
    const compilation = recyclingCompilation(sources);
    try {
      const { emitted, diagnostics } = await compile(compilation, tsconfig);
      // The rewritten template type-checks against the real directive.
      expect(diagnostics.errors).toEqual([]);
      const code = emitted.get(path.join(directory, 'contacts.ts'))!;
      expect(code).toContain('"lynxListFor", "lynxListForOf"');
      expect(code).toMatch(/ɵɵtemplate\(\d+, \w+, \d+, \d+, "list-item"/);
      expect(code).toContain('ɵɵproperty("lynxListForOf"');
      expect(code).toContain('ɵɵarrowFunction(');
      expect(code).toContain('ɵɵconditional(');
      expect(code).not.toContain('ɵɵrepeaterCreate');
      expect(code).not.toContain('"recycle"');
      expect([...sources.files.keys()]).toEqual([
        path.join(directory, 'contacts.ts'),
      ]);
    } finally {
      await compilation.close?.();
    }
  }, 60_000);

  it('compiles an external template the same way, and watches it', async () => {
    const tsconfig = app({
      'contacts.ts': component(
        '',
        'Contacts',
        "templateUrl: './contacts.html'",
      ),
      'contacts.html': RECYCLED,
    });
    const sources = new RecycledSources(angularTypeScript);
    const compilation = recyclingCompilation(sources);
    try {
      const { emitted, diagnostics } = await compile(compilation, tsconfig);
      expect(diagnostics.errors).toEqual([]);
      expect(emitted.get(path.join(directory, 'contacts.ts'))).toContain(
        '"lynxListFor", "lynxListForOf"',
      );
      expect(
        sources.files.get(path.join(directory, 'contacts.ts'))?.templateFiles,
      ).toEqual([path.join(directory, 'contacts.html')]);

      // An edit to the template reaches the next compile through
      // update(), which is how the plugin passes a rebuild's changes.
      write({ 'contacts.html': RECYCLED.replace('None', 'Nobody') });
      const changed = new Set([path.join(directory, 'contacts.html')]);
      await compilation.update(changed);
      const again = await compile(compilation, tsconfig, changed);
      expect(again.emitted.get(path.join(directory, 'contacts.ts'))).toContain(
        'Nobody',
      );
    } finally {
      await compilation.close?.();
    }
  }, 60_000);

  it('compiles the other components exactly as Angular’s own compilation does', async () => {
    const tsconfig = app({
      'contacts.ts': component(RECYCLED),
      'plain.ts': component(
        `<list>
    @for (c of contacts(); track c.id) {
      <list-item><text>{{ c.name }}</text></list-item>
    }
  </list>`,
        'Plain',
      ),
    });
    const sources = new RecycledSources(angularTypeScript);
    const recycling = recyclingCompilation(sources);
    const angular = await createAngularCompilation(false, true);
    try {
      const ours = await compile(recycling, tsconfig);
      const theirs = await compile(angular, tsconfig);
      const plain = path.join(directory, 'plain.ts');
      expect(ours.emitted.get(plain)).toBeDefined();
      expect(ours.emitted.get(plain)).toBe(theirs.emitted.get(plain));
      const contacts = path.join(directory, 'contacts.ts');
      expect(theirs.emitted.get(contacts)).toContain('ɵɵrepeaterCreate');
      expect(ours.emitted.get(contacts)).not.toBe(theirs.emitted.get(contacts));
    } finally {
      await recycling.close?.();
      await angular.close?.();
    }
  }, 60_000);

  it('points the diagnostics and the map at the file as written', async () => {
    const source = component(RECYCLED.replace('c.name', 'c.nickname'));
    const tsconfig = app({ 'contacts.ts': source });
    const sources = new RecycledSources(angularTypeScript);
    const compilation = recyclingCompilation(sources);
    try {
      const { emitted, diagnostics } = await compile(compilation, tsconfig);
      const restored = restoreDiagnostics(diagnostics, sources.files);
      const lines = source.split('\n');
      const line = lines.findIndex((text) => text.includes('c.nickname'));
      expect(restored.errors).toHaveLength(1);
      expect(restored.errors[0]!.text).toContain("'nickname'");
      expect(restored.errors[0]!.location).toMatchObject({
        file: path.join(directory, 'contacts.ts'),
        line: line + 1,
        column: lines[line]!.indexOf('nickname'),
        lineText: lines[line],
      });

      const file = path.join(directory, 'contacts.ts');
      const { map } = takeSourceMap(emitted.get(file)!, file);
      const fixed = restoreSourceMap(map!, file, sources.files.get(file)!);
      expect(fixed.sourcesContent).toEqual([source]);
      expect(fixed.mappings).not.toBe(map!.mappings);
    } finally {
      await compilation.close?.();
    }
  }, 60_000);

  it('reports the @for it leaves where the app wrote it', async () => {
    const source = component(
      `<list recycle>
    @for (c of contacts(); track c.id) {
      <list-item></list-item><list-item></list-item>
    }
  </list>`,
    );
    const tsconfig = app({ 'contacts.ts': source });
    const sources = new RecycledSources(angularTypeScript);
    const compilation = recyclingCompilation(sources);
    try {
      const { emitted } = await compile(compilation, tsconfig);
      expect(emitted.get(path.join(directory, 'contacts.ts'))).toContain(
        'ɵɵrepeaterCreate',
      );
      const line =
        source.split('\n').findIndex((text) => text.includes('@for')) + 1;
      expect(recycleDiagnostics(sources.files)).toEqual([
        {
          file: path.join(directory, 'contacts.ts'),
          message: expect.stringMatching(
            new RegExp(
              `contacts\\.ts:${line}:5: This @for in a <list recycle> builds every row up front.*more than one root`,
            ),
          ),
          category: 'list',
        },
      ]);
    } finally {
      await compilation.close?.();
    }
  }, 60_000);
});

describe('anyRecycles', () => {
  it('finds a <list recycle> in a component, its template or an edited template', async () => {
    write({
      'a.ts': component(RECYCLED),
      'b.ts': component('', 'B', "templateUrl: './b.html'"),
      'b.html': RECYCLED,
      'c.ts': component('<list></list>', 'C'),
      'c.html': '<list></list>',
      // Mentions both, as kitchen-sink-app's list does in a comment.
      'd.ts': component('<list></list>', 'D').replace(
        'export',
        '// recycled cells\nexport',
      ),
      'e.html': '<list></list><!-- recycled -->',
      'node_modules/x/x.ts': component(RECYCLED),
    });
    const at = (name: string) => path.join(directory, name);
    const recycles = (...names: string[]) =>
      anyRecycles(
        names.map(at),
        angularTypeScript,
        () => import('@angular/compiler'),
      );
    expect(await recycles('a.ts')).toBe(true);
    expect(await recycles('b.ts')).toBe(true);
    expect(await recycles('b.html')).toBe(true);
    expect(await recycles('c.ts', 'c.html', 'd.ts', 'e.html', 'f.ts')).toBe(
      false,
    );
    expect(await recycles('node_modules/x/x.ts', 'x.css', 'gone.html')).toBe(
      false,
    );
  });
});

describe('projectSourcesUnder', () => {
  it('lists the TypeScript files, without node_modules, output and hidden folders', () => {
    write({
      'src/app/a.ts': '',
      'src/app/a.html': '',
      'src/b.d.ts': '',
      'src/node_modules/x.ts': '',
      'src/dist/y.ts': '',
      'src/.cache/z.ts': '',
    });
    const src = path.join(directory, 'src');
    expect(
      projectSourcesUnder([src, src, path.join(directory, 'none')]),
    ).toEqual([path.join(src, 'app', 'a.ts')]);
  });
});

describe('RecycledSources', () => {
  it('reads nothing before it has the compiler, nor a file that is gone', async () => {
    const sources = new RecycledSources(angularTypeScript);
    write({ 'a.ts': component(RECYCLED) });
    expect(
      sources.sourceFile(path.join(directory, 'a.ts'), {}),
    ).toBeUndefined();
    sources.useCompiler(await import('@angular/compiler'));
    expect(
      sources.sourceFile(path.join(directory, 'gone.ts'), {}),
    ).toBeUndefined();
    expect(sources.sourceFile(path.join(directory, 'a.ts'), {})).toBeDefined();
    expect(sources.files.size).toBe(1);
    sources.forget([path.join(directory, 'a.ts')]);
    expect(sources.files.size).toBe(0);
  });

  it('reads both components that share a template again when it changes', async () => {
    write({
      'a.ts': component('', 'A', "templateUrl: './shared.html'"),
      'b.ts': component('', 'B', "templateUrl: './shared.html'"),
      'shared.html': RECYCLED,
    });
    const sources = new RecycledSources(angularTypeScript);
    sources.useCompiler(await import('@angular/compiler'));
    sources.sourceFile(path.join(directory, 'a.ts'), {});
    sources.sourceFile(path.join(directory, 'b.ts'), {});
    expect(sources.files.size).toBe(2);
    sources.forget([path.join(directory, 'shared.html')]);
    expect(sources.files.size).toBe(0);
  });
});

describe('restoreDiagnostics', () => {
  it('leaves the diagnostics alone when nothing was rewritten', () => {
    const diagnostics = { errors: [{ text: 'x' }], warnings: [] };
    expect(restoreDiagnostics(diagnostics, new Map())).toBe(diagnostics);
  });

  it('leaves a location in another file, or without a line, alone', () => {
    const files = new Map([
      [
        path.resolve('a.ts'),
        {
          original: 'a',
          code: 'ab',
          edits: [],
          warnings: [],
          templateFiles: [],
        },
      ],
    ]);
    const other = { file: 'b.ts', line: 1, column: 0 };
    expect(
      restoreDiagnostics(
        {
          errors: [
            {
              text: 'x',
              location: other,
              notes: [{ location: { file: 'a.ts' } }],
            },
          ],
          warnings: [{ text: 'y' }],
        },
        files,
      ),
    ).toEqual({
      errors: [
        { text: 'x', location: other, notes: [{ location: { file: 'a.ts' } }] },
      ],
      warnings: [{ text: 'y', location: undefined }],
    });
  });
});

describe('restoreDiagnostics in a rewritten file', () => {
  it('reads a location without a column as its line’s start, and the last line without a newline', () => {
    const files = new Map([
      [
        path.resolve('a.ts'),
        {
          original: 'one\ntwo',
          code: 'one\nXXtwo',
          edits: [{ start: 4, end: 4, text: 'XX' }],
          warnings: [],
          templateFiles: [],
        },
      ],
    ]);
    expect(
      restoreDiagnostics(
        {
          errors: [{ text: 'x', location: { file: 'a.ts', line: 2 } }],
          warnings: [],
        },
        files,
      ).errors[0]!.location,
    ).toEqual({ file: 'a.ts', line: 2, column: 0, lineText: 'two' });
  });
});

describe('restoreSourceMap', () => {
  const recycled = {
    original: 'a',
    code: 'a',
    edits: [],
    warnings: [],
    templateFiles: [],
  };

  it('finds the file among several sources by its name, or leaves the map', () => {
    const map = { version: 3, mappings: 'AAAA', sources: ['x.ts', 'a.ts'] };
    expect(restoreSourceMap(map, '/app/a.ts', recycled).mappings).toBe('AAAA');
    expect(
      restoreSourceMap(
        { ...map, sources: ['x.ts', 'y.ts'] },
        '/app/a.ts',
        recycled,
      ),
    ).toEqual({ ...map, sources: ['x.ts', 'y.ts'] });
    expect(
      restoreSourceMap({ version: 3, mappings: '' }, '/app/a.ts', recycled),
    ).toEqual({ version: 3, mappings: '' });
  });
});

describe('resolveListRecycle', () => {
  it('takes the plugin option, then angular.json, and is on without either', () => {
    expect(resolveListRecycle(false, { listRecycle: true })).toBe(false);
    expect(resolveListRecycle(undefined, { listRecycle: false })).toBe(false);
    expect(resolveListRecycle(undefined, undefined)).toBe(true);
  });

  it('refuses a value that is not true or false', () => {
    expect(() =>
      resolveListRecycle('false' as unknown as boolean, undefined),
    ).toThrow(
      'pluginAngularLynx(): listRecycle must be true or false, not "false".',
    );
  });
});
