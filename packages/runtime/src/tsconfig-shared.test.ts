import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { beforeAll, describe, expect, it } from 'vitest';

import {
  ECMASCRIPT_GLOBALS,
  WEB_GLOBAL_MEMBERS,
  WEB_GLOBALS,
} from '../main-thread-globals-list.mjs';

// `@blotch/angular-lynx/tsconfig.shared.json` is for a library of stores and
// services that a web app and an AngularLynx app both import. It types that
// library against what Lynx's main thread has (main-thread-globals.d.ts)
// rather than the DOM, so a browser-only API is a type error there instead of
// a crash on a phone. These tests type-check a small such library
// (test-fixtures/shared-library) the way its own tsconfig.json would, through
// the package's exports, as a library installed beside the runtime does.

const runtime = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = join(runtime, 'test-fixtures/shared-library');

type CompilerOptionsJson = Record<string, unknown>;

/**
 * Type-checks the fixture library with `files` added to its `src` folder, and
 * returns the configuration's errors and each file's diagnostics as text.
 */
const typeCheck = (
  files: Record<string, string>,
  compilerOptions: CompilerOptionsJson = {},
) => {
  const configPath = join(fixture, 'tsconfig.json');
  const { config } = ts.readConfigFile(configPath, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(
    {
      ...config,
      compilerOptions: { ...config.compilerOptions, ...compilerOptions },
    },
    ts.sys,
    fixture,
    undefined,
    configPath,
  );
  const added = new Map(
    Object.entries(files).map(([name, text]) => [
      join(fixture, 'src', name),
      text,
    ]),
  );
  const host = ts.createCompilerHost(parsed.options);
  const { fileExists, getSourceFile, readFile } = host;
  host.fileExists = (name) => added.has(name) || fileExists(name);
  host.readFile = (name) => added.get(name) ?? readFile(name);
  host.getSourceFile = (name, language, ...rest) => {
    const text = added.get(name);
    return text === undefined
      ? getSourceFile(name, language, ...rest)
      : ts.createSourceFile(name, text, language);
  };
  const program = ts.createProgram(
    [...parsed.fileNames, ...added.keys()],
    parsed.options,
    host,
  );
  const byFile = new Map<string, string[]>();
  for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
    const file = diagnostic.file
      ? diagnostic.file.fileName.slice(fixture.length + 1)
      : '(global)';
    const messages = byFile.get(file) ?? [];
    messages.push(
      ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
    );
    byFile.set(file, messages);
  }
  return {
    configErrors: parsed.errors.map((error) =>
      ts.flattenDiagnosticMessageText(error.messageText, '\n'),
    ),
    byFile,
  };
};

/**
 * Browser APIs that Lynx's main thread doesn't have, or has with less than
 * the web's version, each with what TypeScript says about it under the
 * preset. Checked on Lynx 4.1's main thread on iOS and Android.
 */
const DISALLOWED: Record<string, { code: string; error: string }> = {
  document: {
    code: `document.querySelector('view');`,
    error: `Cannot find name 'document'`,
  },
  window: { code: `window.innerWidth;`, error: `Cannot find name 'window'` },
  navigator: {
    code: `navigator.userAgent;`,
    error: `Cannot find name 'navigator'`,
  },
  localStorage: {
    code: `localStorage.getItem('token');`,
    error: `Cannot find name 'localStorage'`,
  },
  getComputedStyle: {
    code: `getComputedStyle({});`,
    error: `Cannot find name 'getComputedStyle'`,
  },
  structuredClone: {
    code: `structuredClone({ a: 1 });`,
    error: `Cannot find name 'structuredClone'`,
  },
  EventTarget: {
    code: `new EventTarget();`,
    error: `Cannot find name 'EventTarget'`,
  },
  FormData: { code: `new FormData();`, error: `Cannot find name 'FormData'` },
  WebSocket: {
    code: `new WebSocket('wss://example.com');`,
    error: `Cannot find name 'WebSocket'`,
  },
  XMLHttpRequest: {
    code: `new XMLHttpRequest();`,
    error: `Cannot find name 'XMLHttpRequest'`,
  },
  Float16Array: {
    code: `new Float16Array(1);`,
    error: `Cannot find name 'Float16Array'`,
  },
  Atomics: { code: `Atomics.notify;`, error: `Cannot find name 'Atomics'` },
  getRandomValues: {
    code: `crypto.getRandomValues(new Uint8Array(4));`,
    error: `Property 'getRandomValues' does not exist on type 'Crypto'`,
  },
  'AbortSignal.timeout': {
    code: `AbortSignal.timeout(1000);`,
    error: `Property 'timeout' does not exist`,
  },
  'console.assert': {
    code: `console.assert(true);`,
    error: `Property 'assert' does not exist on type 'Console'`,
  },
  'setTimeout arguments': {
    code: `setTimeout((name: string) => name, 0, 'Ada');`,
    error: `Expected 1-2 arguments, but got 3`,
  },
  'Error cause': {
    code: `new Error('Failed', { cause: 1 });`,
    error: `Expected 0-1 arguments, but got 2`,
  },
  'resizable ArrayBuffer': {
    code: `new ArrayBuffer(8, { maxByteLength: 16 });`,
    error: `Expected 0-1 arguments, but got 2`,
  },
  'TextDecoder label': {
    code: `new TextDecoder('utf-16le');`,
    error: `'"utf-16le"' is not assignable`,
  },
  'the TextDecoder label type': {
    code: `const label: TextDecoderLabel = 'utf-8';`,
    error: `Cannot find name 'TextDecoderLabel'`,
  },
  'a Map for URLSearchParams': {
    code: `new URLSearchParams(new Map([['a', '1']]));`,
    error: `is not assignable to parameter of type`,
  },
  'a Map for Headers': {
    code: `new Headers(new Map([['Accept', 'text/plain']]));`,
    error: `is not assignable to parameter of type`,
  },
  'ReadableStream.from': {
    code: `ReadableStream.from([1]);`,
    error: `Property 'from' does not exist`,
  },
  'cancelAnimationFrame(null)': {
    code: `cancelAnimationFrame(null);`,
    error: `is not assignable to parameter of type 'number'`,
  },
  'a stream request body': {
    code: `fetch('https://example.com', { body: {} as ReadableStream });`,
    error: `is not assignable to type 'BodyInit | null | undefined'`,
  },
};

/**
 * The lib list the preset sets, read from it, for the web check below.
 */
const presetLib = (): string[] =>
  JSON.parse(readFileSync(join(runtime, 'tsconfig.shared.json'), 'utf8'))
    .compilerOptions.lib;

/**
 * The snippets' file names, one file each in the fixture's `src` folder.
 */
const snippetFile = (name: string): string =>
  `${name.replaceAll(/\W/g, '-')}.ts`;

/**
 * The file that names every ECMAScript global of main-thread-globals-list.mjs.
 */
const ECMASCRIPT_FILE = 'ecmascript-globals.ts';

describe('tsconfig.shared.json', () => {
  // Each program loads Angular's and TypeScript's declarations, which takes
  // seconds on CI, so each configuration is checked once, with every snippet
  // in its own file, and the tests read the results.
  let preset: ReturnType<typeof typeCheck>;
  let web: ReturnType<typeof typeCheck>;

  beforeAll(() => {
    preset = typeCheck({
      ...Object.fromEntries(
        Object.entries(DISALLOWED).map(([name, { code }]) => [
          snippetFile(name),
          `export {};\n${code}\n`,
        ]),
      ),
      // Every ECMAScript global strictGlobals leaves an app's code, named.
      [ECMASCRIPT_FILE]: `export const globals = [${ECMASCRIPT_GLOBALS.join(', ')}];\n`,
    });
    // A web app's compile: the DOM's own declarations, as `ng new`'s target
    // brings them in, with the same ECMAScript libraries.
    // It's also the way back to typing a library against the DOM: `types`
    // and `lib` in its own tsconfig.json replace the preset's.
    web = typeCheck(
      { 'dom.ts': `export const view = document.querySelector('view');\n` },
      {
        lib: [...presetLib(), 'DOM', 'DOM.Iterable', 'DOM.AsyncIterable'],
        types: [],
      },
    );
  }, 120_000);

  it('type-checks a store that uses HttpClient, httpResource and every global it declares', () => {
    expect(preset.configErrors).toEqual([]);
    const snippets = new Set(
      Object.keys(DISALLOWED).map((name) => `src/${snippetFile(name)}`),
    );
    snippets.add(`src/${ECMASCRIPT_FILE}`);
    const others = [...preset.byFile].filter(([file]) => !snippets.has(file));

    expect(Object.fromEntries(others)).toEqual({});
  });

  it('accepts only what a web app compiling the same library accepts', () => {
    // surface.ts uses every global the preset declares, in each of its forms.
    expect(web.configErrors).toEqual([]);
    expect(Object.fromEntries(web.byFile)).toEqual({});
  });

  it.each(Object.entries(DISALLOWED))(
    'makes %s a type error',
    (name, { error }) => {
      expect(
        preset.byFile.get(`src/${snippetFile(name)}`)?.join('\n'),
      ).toContain(error);
    },
  );

  it('declares every ECMAScript global the strictGlobals list has', () => {
    expect(preset.byFile.get(`src/${ECMASCRIPT_FILE}`)).toBeUndefined();
  });

  it('leaves the DOM to a library that sets its own lib and types', () => {
    expect(web.byFile.get('src/dom.ts')).toBeUndefined();
  });

  it('declares the globals checked on the main thread and nothing else', () => {
    // WEB_GLOBALS is the list `ng test`'s strictGlobals mode reads too. Each
    // name in it was checked with `typeof` on Lynx 4.1's main thread, on iOS
    // and Android. A global added to the declaration file needs the same
    // check before it's listed.
    const source = ts.createSourceFile(
      'main-thread-globals.d.ts',
      readFileSync(join(runtime, 'main-thread-globals.d.ts'), 'utf8'),
      ts.ScriptTarget.Latest,
    );
    const globals = source.statements.flatMap((statement) => {
      if (ts.isFunctionDeclaration(statement) && statement.name) {
        return [statement.name.text];
      }
      if (ts.isVariableStatement(statement)) {
        return statement.declarationList.declarations.map((declaration) =>
          declaration.name.getText(source),
        );
      }
      return [];
    });

    expect(new Set(globals)).toEqual(new Set(WEB_GLOBALS));
  });

  it("declares console's, performance's and crypto's members as the strictGlobals list has them", () => {
    const source = ts.createSourceFile(
      'main-thread-globals.d.ts',
      readFileSync(join(runtime, 'main-thread-globals.d.ts'), 'utf8'),
      ts.ScriptTarget.Latest,
    );
    const membersOf = (name: string) =>
      source.statements
        .filter(ts.isInterfaceDeclaration)
        .filter((statement) => statement.name.text === name)
        .flatMap((statement) =>
          statement.members.map((member) => member.name?.getText(source)),
        );

    expect({
      console: membersOf('Console'),
      performance: membersOf('Performance'),
      crypto: membersOf('Crypto'),
    }).toEqual(WEB_GLOBAL_MEMBERS);
  });
});
