import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { beforeAll, describe, expect, it } from 'vitest';

// `@blotch/angular-lynx/tsconfig.shared.json` is for a library of stores and
// services that a web app and an AngularLynx app both import. It types that
// library against what Lynx's main thread has (main-thread-globals.d.ts)
// rather than the DOM, so a browser-only API is a type error there instead of
// a crash on a phone. These tests type-check a small such library
// (test-fixtures/shared-library) the way its own tsconfig.json would, with
// `tsc -p`, through the package's exports, as a library installed beside the
// runtime does.
//
// The scheduled TypeScript check (.github/workflows/typescript-check.yml)
// runs them with another compiler and resolution: SHARED_TSC is the `tsc`
// script to run, and SHARED_MODULE_RESOLUTION `bundler` (the default) or
// `node16`.

const runtime = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = join(runtime, 'test-fixtures/shared-library');

const tsc =
  process.env['SHARED_TSC'] ??
  createRequire(import.meta.url).resolve('typescript/bin/tsc');

/**
 * The compiler options for SHARED_MODULE_RESOLUTION: `node16` needs a
 * matching `module`.
 */
const resolution = (): Record<string, string> => {
  const name = process.env['SHARED_MODULE_RESOLUTION'] ?? 'bundler';
  if (name === 'bundler') return {};
  if (name === 'node16')
    return { module: 'Node16', moduleResolution: 'Node16' };
  throw new Error(`SHARED_MODULE_RESOLUTION is bundler or node16, not ${name}`);
};

type CompilerOptionsJson = Record<string, unknown>;

/**
 * Type-checks the fixture library with `tsc -p`, with `files` added beside
 * its `src` folder, and returns the configuration's errors and each file's
 * diagnostics as text, an added file's under `src/`.
 */
const typeCheck = (
  name: string,
  files: Record<string, string>,
  compilerOptions: CompilerOptionsJson = {},
) => {
  const added = `.check-${name}`;
  const config = `tsconfig.check-${name}.json`;
  rmSync(join(fixture, added), { recursive: true, force: true });
  mkdirSync(join(fixture, added));
  for (const [file, text] of Object.entries(files)) {
    writeFileSync(join(fixture, added, file), text);
  }
  writeFileSync(
    join(fixture, config),
    JSON.stringify({
      extends: './tsconfig.json',
      compilerOptions: { ...resolution(), ...compilerOptions },
      include: ['src/**/*.ts', `${added}/**/*.ts`],
    }),
  );
  let output: string;
  try {
    output = execFileSync(
      process.execPath,
      [tsc, '-p', config, '--pretty', 'false'],
      { cwd: fixture, encoding: 'utf8' },
    );
  } catch (error) {
    // tsc exits with 1 or 2 when it reports errors; they're on stdout. Any
    // other failure, or one without a diagnostic, is the compiler's own, and
    // reading it as no errors would pass the checks of what it accepts.
    const { status, stdout } = error as { status?: unknown; stdout?: unknown };
    output = String(stdout ?? '');
    if ((status !== 1 && status !== 2) || !/error TS\d+:/.test(output)) {
      throw error;
    }
  } finally {
    rmSync(join(fixture, added), { recursive: true, force: true });
    rmSync(join(fixture, config), { force: true });
  }
  const configErrors: string[] = [];
  const byFile = new Map<string, string[]>();
  let last: string[] | undefined;
  for (const line of output.split('\n')) {
    // A message's later lines are indented under its first.
    if (line.startsWith('  ') && last) {
      last.push(`${last.pop()}\n${line.trim()}`);
      continue;
    }
    const match = /^(?:(.+?)\(\d+,\d+\): )?error TS\d+: (.*)$/.exec(line);
    if (!match) continue;
    const [, file = '(global)', message = ''] = match;
    if (file.endsWith('.json')) {
      last = configErrors;
    } else {
      const key = file.startsWith(`${added}/`)
        ? `src/${file.slice(added.length + 1)}`
        : file;
      last = byFile.get(key) ?? [];
      byFile.set(key, last);
    }
    last.push(message);
  }
  return { configErrors, byFile };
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
  'crypto.subtle': {
    code: `crypto.subtle;`,
    error: `Property 'subtle' does not exist on type 'Crypto'`,
  },
  'getRandomValues on a float array': {
    code: `crypto.getRandomValues(new Float32Array(4));`,
    error: `is not assignable to parameter of type`,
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
  "an iterator's completion value": {
    code: `const key: string = new URLSearchParams().keys().next().value;`,
    error: `is not assignable to type 'string'`,
  },
  "an async iterator's completion value": {
    code: `const chunk = async (stream: ReadableStream<string>) => {
  const value: string = (await stream.values().next()).value;
  return value;
};`,
    error: `is not assignable to type 'string'`,
  },
  "a reader's closed promise as undefined": {
    code: `const done: Promise<undefined> = new ReadableStream().getReader().closed;`,
    error: `is not assignable to type 'Promise<undefined>'`,
  },
  'ReadableStream.from': {
    code: `ReadableStream.from([1]);`,
    error: `Property 'from' does not exist`,
  },
  'cancelAnimationFrame(null)': {
    code: `cancelAnimationFrame(null);`,
    error: `is not assignable to parameter of type 'number'`,
  },
  'a Uint8Array of any buffer as a Blob part': {
    code: `export const part = (bytes: Uint8Array) => new Blob([bytes]);`,
    error: `is not assignable to type 'BlobPart'`,
  },
  'a Uint8Array of any buffer as a request body': {
    code: `export const send = (bytes: Uint8Array) => fetch('https://example.com', { body: bytes });`,
    error: `is not assignable to type 'BodyInit | null | undefined'`,
  },
  'a stream request body': {
    code: `fetch('https://example.com', { body: {} as ReadableStream });`,
    error: `is not assignable to type 'BodyInit | null | undefined'`,
  },
  // Lynx's HTTP services follow every redirect, make no CORS checks and
  // check no integrity: Lynx's Request keeps none of these options.
  'a redirect other than follow': {
    code: `fetch('https://example.com', { redirect: 'manual' });`,
    error: `Type '"manual"' is not assignable to type '"follow"'`,
  },
  'a mode other than cors': {
    code: `new Request('https://example.com', { mode: 'same-origin' });`,
    error: `Type '"same-origin"' is not assignable to type '"cors"'`,
  },
  'an integrity to check': {
    code: `const init: RequestInit = { integrity: 'sha256-abc' };`,
    error: `is not assignable to type 'undefined'`,
  },
  'an EventSource option the web has not': {
    code: `new EventSource('https://example.com', { headers: {} });`,
    error: `'headers' does not exist in type 'EventSourceInit'`,
  },
};

/**
 * The snippets a web app's compile rejects too: those the preset refuses
 * to keep a library inside the DOM's types.
 */
const WEB_REJECTS = new Set([
  'Float16Array',
  'the TextDecoder label type',
  'a Map for URLSearchParams',
  'a Map for Headers',
  "an iterator's completion value",
  "an async iterator's completion value",
  "a reader's closed promise as undefined",
  'ReadableStream.from',
  'cancelAnimationFrame(null)',
  'a Uint8Array of any buffer as a Blob part',
  'a Uint8Array of any buffer as a request body',
  'an EventSource option the web has not',
]);

/**
 * Snippets a web app's compile accepts: options a browser applies and
 * Lynx's HTTP services ignore, which the preset refuses so a library
 * doesn't count on them.
 */
const WEB_ACCEPTS = new Set([
  'a redirect other than follow',
  'a mode other than cors',
  'an integrity to check',
]);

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
 * Each snippet in a file of its own, by its file name.
 */
const snippets = (): Record<string, string> =>
  Object.fromEntries(
    Object.entries(DISALLOWED).map(([name, { code }]) => [
      snippetFile(name),
      `export {};\n${code}\n`,
    ]),
  );

/**
 * Whether a check's diagnostics are for one of the snippets' files.
 */
const isSnippet = (file: string): boolean =>
  Object.keys(DISALLOWED).some((name) => file === `src/${snippetFile(name)}`);

/**
 * The way to keep a fetch option Lynx doesn't apply, in a call that only
 * ever runs on the web. Both compiles of the library check the file, so the
 * comment has to hold in each: the preset's, where the line is an error, and
 * the web app's, where it isn't. `@ts-expect-error` would be an unused
 * directive in the web app's, which is an error too.
 */
const WEB_ONLY_OPTION = {
  'web-only-option.ts': `export const check = () =>
  fetch('https://example.com', {
    // @ts-ignore Only the web app calls this, and it needs the redirect.
    // A web app's compile accepts the line, so @ts-expect-error would fail there.
    redirect: 'manual',
  });
`,
};

describe('tsconfig.shared.json', () => {
  // Each program loads Angular's and TypeScript's declarations, which takes
  // seconds on CI, so each configuration is checked once, with every snippet
  // in its own file, and the tests read the results.
  let preset: ReturnType<typeof typeCheck>;
  let web: ReturnType<typeof typeCheck>;

  beforeAll(() => {
    preset = typeCheck('preset', { ...snippets(), ...WEB_ONLY_OPTION });
    // A web app's compile: the DOM's own declarations, as `ng new`'s target
    // brings them in, with the same ECMAScript libraries and the
    // SharedArrayBuffer every target since ES2017 has, which widens a bare
    // Uint8Array to a view of either kind of buffer.
    // It's also the way back to typing a library against the DOM: `types`
    // and `lib` in its own tsconfig.json replace the preset's.
    web = typeCheck(
      'web',
      {
        'dom.ts': `export const view = document.querySelector('view');\n`,
        ...snippets(),
        ...WEB_ONLY_OPTION,
      },
      {
        lib: [
          ...presetLib(),
          'ES2017.SharedMemory',
          'DOM',
          'DOM.Iterable',
          'DOM.AsyncIterable',
        ],
        types: [],
      },
    );
  }, 120_000);

  it('type-checks a store that uses HttpClient, httpResource and every global it declares', () => {
    expect(preset.configErrors).toEqual([]);
    const snippets = new Set(
      Object.keys(DISALLOWED).map((name) => `src/${snippetFile(name)}`),
    );
    const others = [...preset.byFile].filter(([file]) => !snippets.has(file));

    expect(Object.fromEntries(others)).toEqual({});
  });

  it('accepts only what a web app compiling the same library accepts', () => {
    // surface.ts uses every global the preset declares, in each of its forms.
    expect(web.configErrors).toEqual([]);
    const others = [...web.byFile].filter(([file]) => !isSnippet(file));
    expect(Object.fromEntries(others)).toEqual({});
  });

  it.each([...WEB_REJECTS])(
    'makes %s a type error in a web app too',
    (name) => {
      expect(web.byFile.get(`src/${snippetFile(name)}`)).toEqual([
        expect.any(String),
      ]);
    },
  );

  it.each([...WEB_ACCEPTS])(
    'makes %s a type error only under the preset, since a browser applies it',
    (name) => {
      expect(web.byFile.get(`src/${snippetFile(name)}`)).toBeUndefined();
    },
  );

  it.each(Object.entries(DISALLOWED))(
    'makes %s a type error',
    (name, { error }) => {
      expect(
        preset.byFile.get(`src/${snippetFile(name)}`)?.join('\n'),
      ).toContain(error);
    },
  );

  it('leaves the DOM to a library that sets its own lib and types', () => {
    expect(web.byFile.get('src/dom.ts')).toBeUndefined();
  });

  it('finds its types under node10 resolution too, with no typesVersions', () => {
    // node10 ignores the exports, but the file sits at the package's root,
    // where `@blotch/angular-lynx/main-thread-globals` names it. TypeScript 6
    // reports the option itself as deprecated, and TypeScript 7 removes it.
    const { resolvedTypeReferenceDirective } = ts.resolveTypeReferenceDirective(
      '@blotch/angular-lynx/main-thread-globals',
      join(fixture, 'src/surface.ts'),
      { moduleResolution: ts.ModuleResolutionKind.Node10 },
      ts.sys,
    );
    expect(resolvedTypeReferenceDirective?.resolvedFileName).toBe(
      join(runtime, 'main-thread-globals.d.ts'),
    );
  });

  it('declares the globals checked on the main thread and nothing else', () => {
    // Each name here was checked with `typeof` on Lynx 4.1's main thread, on
    // iOS and Android. A global added to the declaration file needs the same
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

    expect(new Set(globals)).toEqual(
      new Set([
        'console',
        'setTimeout',
        'setInterval',
        'clearTimeout',
        'clearInterval',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'requestIdleCallback',
        'cancelIdleCallback',
        'queueMicrotask',
        'performance',
        'AbortSignal',
        'AbortController',
        'URL',
        'URLSearchParams',
        'atob',
        'btoa',
        'DOMException',
        'TextEncoder',
        'TextDecoder',
        'crypto',
        'Blob',
        'ReadableStream',
        'Headers',
        'Request',
        'Response',
        'fetch',
        'Event',
        'CustomEvent',
        'EventTarget',
        'EventSource',
        'structuredClone',
      ]),
    );
  });
});
