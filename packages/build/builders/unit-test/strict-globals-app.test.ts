import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

// Runs `ng test` on a small app (test-fixtures/strict-globals-app), through
// the compiled builder, with and without `strictGlobals`: one of its files
// copies with `structuredClone()`, which Lynx's main thread lacks; the others
// use only the main thread's globals, render with the testing library and
// with TestBed, and have a spec that uses jsdom itself.

const app = path.join(
  import.meta.dirname,
  '../../test-fixtures/strict-globals-app',
);
const ng = createRequire(import.meta.url).resolve('@angular/cli/bin/ng.js');

/**
 * The output of `ng test` in the app with `args`, and whether it passed.
 */
const ngTest = async (...args: string[]) => {
  try {
    const { stdout, stderr } = await promisify(execFile)(
      process.execPath,
      [ng, 'test', '--no-watch', ...args],
      {
        cwd: app,
        env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', CI: '1' },
      },
    );
    return { passed: true, output: stdout + stderr };
  } catch (error) {
    const { stdout = '', stderr = '' } = error as {
      stdout?: string;
      stderr?: string;
    };
    return { passed: false, output: stdout + stderr };
  }
};

describe('strictGlobals in ng test', () => {
  it('passes every test with it off, as before', async () => {
    const { passed, output } = await ngTest();
    expect(output).toContain('Tests  7 passed (7)');
    expect(passed).toBe(true);
  }, 120_000);

  it("fails the test whose code calls structuredClone(), naming it and where it's read", async () => {
    const { passed, output } = await ngTest('--strict-globals');
    expect(passed).toBe(false);
    expect(output).toMatch(
      /FAIL .*src\/app\/todo-copy\.test\.ts > copies a todo/,
    );
    expect(output).toContain('TypeError: structuredClone is not a function');
    expect(output).toContain(
      [
        "strictGlobals: this test's code read globals that Lynx's main thread doesn't have:",
        '  - structuredClone, read at src/app/todo-copy.ts:7:51',
        'Each reads as `undefined` here. On the phone, code that needs one fails.',
        'See https://angularlynx.js.org/guide/testing/#strict-globals',
      ].join('\n'),
    );
    expect(output).toContain('Tests  1 failed | 6 passed (7)');
  }, 120_000);

  it('passes code that uses only what the main thread has, and the renderers', async () => {
    const { passed, output } = await ngTest(
      '--strict-globals',
      '--include',
      'src/app/due-date.test.ts',
      '--include',
      'src/app/greeting.test.ts',
      '--include',
      'src/app/badge.spec.ts',
    );
    expect(output).toContain('Tests  6 passed (6)');
    expect(passed).toBe(true);
  }, 120_000);
});
