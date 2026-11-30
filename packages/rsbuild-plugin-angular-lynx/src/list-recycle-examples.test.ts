import fs from 'node:fs';
import path from 'node:path';
import * as compiler from '@angular/compiler';
import { describe, expect, it } from 'vitest';
import {
  createRecyclingCompilation,
  projectSourcesUnder,
  RecycledSources,
} from './list-recycle-compilation';
import { recycleSource } from './list-recycle-source';
import {
  angularTypeScript,
  AotCompilation,
  createAngularCompilation,
} from './utils/angular/build-internals';

/**
 * The repository's examples. The rewrite is opt-in: only a `<list recycle>`
 * changes what Angular compiles, so every other component of every example
 * must compile to the same bytes with it as without it.
 */
const EXAMPLES = path.resolve(import.meta.dirname, '../../../examples');

const readFile = (file: string): string | undefined => {
  try {
    return fs.readFileSync(file, 'utf-8');
  } catch {
    return undefined;
  }
};

type Compilation = Awaited<ReturnType<typeof createAngularCompilation>>;

/**
 * Compiles an app, and returns each emitted file's code by path.
 */
const emit = async (
  compilation: Compilation,
  tsconfig: string,
): Promise<Map<string, string>> => {
  try {
    await compilation.initialize(
      tsconfig,
      {
        processWebWorker: (file) => file,
        transformStylesheet: async () => null,
      },
      { sourcemap: true },
    );
    const emitted = new Map<string, string>();
    for (const {
      filename,
      contents,
    } of await compilation.emitAffectedFiles()) {
      emitted.set(
        path.normalize(filename),
        typeof contents === 'string'
          ? contents
          : Buffer.from(contents).toString(),
      );
    }
    return emitted;
  } finally {
    await compilation.close?.();
  }
};

describe('the examples, with the rewrite', () => {
  it('leave every component file without a <list recycle> as it is', () => {
    const files = projectSourcesUnder([EXAMPLES]);
    expect(files.length).toBeGreaterThan(500);
    const changed = files.filter(
      (file) =>
        recycleSource(
          compiler,
          angularTypeScript,
          file,
          readFile(file)!,
          readFile,
        ) !== undefined,
    );
    // Only element-list has one, to show the rewrite beside *lynxListFor and
    // a plain @for.
    expect(changed).toEqual([
      path.join(EXAMPLES, 'element-list/src/app/app.ts'),
    ]);
  });

  it.each([
    ['element-list', ['src/app/app.ts']],
    ['kitchen-sink-app', []],
  ])(
    'compile %s to the same code as Angular’s own compilation, but for a <list recycle>',
    async (example, recycled) => {
      const tsconfig = path.join(EXAMPLES, example, 'tsconfig.app.json');
      const theirs = await emit(
        await createAngularCompilation(false, false),
        tsconfig,
      );
      const sources = new RecycledSources(angularTypeScript);
      const ours = await emit(
        createRecyclingCompilation(
          AotCompilation,
          sources,
          () => import('@angular/compiler'),
          false,
        ),
        tsconfig,
      );
      expect([...ours.keys()].sort()).toEqual([...theirs.keys()].sort());
      expect(ours.size).toBeGreaterThan(1);
      const different = [...ours].flatMap(([file, code]) =>
        theirs.get(file) === code ? [] : [file],
      );
      const rewritten = recycled.map((file) =>
        path.join(EXAMPLES, example, file),
      );
      expect(different).toEqual(rewritten);
      expect([...sources.files.keys()]).toEqual(rewritten);
    },
    180_000,
  );
});
