// @vitest-environment jsdom
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  STRICT_GLOBALS_DOCS,
  createAppCodeTest,
  createCallerLocator,
  createStrictGlobals,
  describeReads,
  isFrameworkPackage,
} from './strict-globals-core.mjs';

describe('createAppCodeTest', () => {
  const files: Record<string, string> = {
    '/ws/package.json': JSON.stringify({ name: 'my-app' }),
    '/ws/libs/shared/package.json': JSON.stringify({ name: 'shared' }),
    '/ws/packages/runtime/package.json': JSON.stringify({
      name: '@blotch/angular-lynx',
    }),
    // Marks the folder's module format, and names no package.
    '/ws/packages/runtime/builders/package.json': JSON.stringify({
      type: 'commonjs',
    }),
    '/ws/src/broken/package.json': '{',
  };
  const isAppCode = createAppCodeTest({
    fs: {
      readFile: (file) => files[file],
      exists: (file) => !file.endsWith('.js') || !file.includes('chunk-'),
      dirname: path.posix.dirname,
      join: path.posix.join,
    },
    dependencies: new Set(['lodash-es', '@angular/core', 'rxjs']),
  });

  it("takes the app's files, and its workspace's libraries, for the app's code", () => {
    expect(isAppCode('/ws/src/app/todo-store.ts')).toBe(true);
    expect(isAppCode('/ws/libs/shared/src/api.ts')).toBe(true);
  });

  it('takes the libraries in its dependencies, which ship with it, but not Angular or AngularLynx', () => {
    expect(isAppCode('/ws/node_modules/lodash-es/clone.js')).toBe(true);
    expect(isAppCode('/ws/node_modules/rxjs/dist/esm/index.js')).toBe(true);
    expect(isAppCode('/ws/node_modules/@angular/core/fesm2022/core.mjs')).toBe(
      false,
    );
    // A workspace's link to a framework package resolves outside
    // node_modules.
    expect(isAppCode('/ws/packages/runtime/dist/fesm2022/x.mjs')).toBe(false);
    expect(isAppCode('/ws/packages/runtime/builders/unit-test/x.mjs')).toBe(
      false,
    );
    expect(isAppCode('/ws/src/broken/x.ts')).toBe(true);
  });

  it("leaves out the tests' own code and the packages only tests use", () => {
    expect(isAppCode('/ws/src/app/todo-store.spec.ts')).toBe(false);
    expect(isAppCode('/ws/src/app/todo-store.test.ts')).toBe(false);
    expect(isAppCode('/ws/src/testing/fake-api.ts')).toBe(false);
    expect(isAppCode('/ws/src/test-utils/render.ts')).toBe(false);
    expect(isAppCode('/ws/node_modules/jsdom/lib/api.js')).toBe(false);
    expect(isAppCode('/ws/node_modules/left-pad/index.js')).toBe(false);
    expect(isAppCode('/ws/init-testbed.js')).toBe(false);
    expect(isAppCode('/ws/polyfills.js')).toBe(false);
    // A bundle Angular's test build keeps in memory, at a position its
    // source map doesn't map: code Angular's compiler generated.
    expect(isAppCode('/ws/chunk-5Q2K7W3M.js')).toBe(false);
    expect(isAppCode('node:internal/timers')).toBe(false);
    expect(isAppCode(undefined)).toBe(false);
  });

  it('knows the framework packages by name and scope', () => {
    expect(isFrameworkPackage('@angular/cdk')).toBe(true);
    expect(isFrameworkPackage('@blotch/angular-lynx-testing-library')).toBe(
      true,
    );
    expect(isFrameworkPackage('@blotch/ui')).toBe(false);
    expect(isFrameworkPackage('vitest-extra')).toBe(false);
  });
});

describe('createCallerLocator', () => {
  it('finds the source file and line of the code that called a function', () => {
    const locate = createCallerLocator();
    const callee = (): ReturnType<typeof locate> => locate(callee);
    const caller = callee();
    expect(caller.file).toBe(import.meta.filename);
    expect(caller.line).toMatch(/strict-globals-core\.test\.ts:\d+:\d+$/);
    // Asked again from the same place, it answers from its cache.
    expect(callee).not.toThrow();
  });
});

/**
 * A strict mode over a global object of the test's own, where code is the
 * app's while `app.code` is set, read from `where`.
 */
const strictOver = (target: Record<string, any>) => {
  const app = { code: false };
  const strict = createStrictGlobals({
    target,
    isAppCode: () => app.code,
    locateCaller: () => ({
      key: 'here',
      file: '/ws/src/app/x.ts',
      line: '/ws/src/app/x.ts:1:1',
    }),
  });
  strict.guardAll();
  /**
   * Runs `read` as the app's code.
   */
  const asApp = <T>(read: () => T): T => {
    app.code = true;
    try {
      return read();
    } finally {
      app.code = false;
    }
  };
  return { strict, asApp };
};

describe('createStrictGlobals', () => {
  it("gives the app's code undefined for a global the main thread lacks, and records it", () => {
    const form = class {};
    const target: Record<string, any> = { FormData: form };
    const { strict, asApp } = strictOver(target);

    expect(asApp(() => target['FormData'])).toBeUndefined();
    expect(asApp(() => typeof target['FormData'])).toBe('undefined');
    expect(target['FormData']).toBe(form);
    expect(strict.takeReads()).toEqual(
      new Map([['FormData', new Set(['/ws/src/app/x.ts:1:1'])]]),
    );
    expect(strict.takeReads()).toEqual(new Map());
  });

  it('leaves the globals the main thread has as they are', () => {
    const fetch = () => undefined;
    const target: Record<string, any> = { fetch, Map };
    strictOver(target);
    expect(Object.getOwnPropertyDescriptor(target, 'fetch')).toEqual({
      value: fetch,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  });

  it('keeps a guarded global settable, and an accessor live', () => {
    let storage = { getItem: () => 'a' };
    const target: Record<string, any> = { FormData: 1 };
    Object.defineProperty(target, 'localStorage', {
      configurable: true,
      enumerable: true,
      get: () => storage,
      set: (value) => {
        storage = value;
      },
    });
    strictOver(target);
    target['FormData'] = 2;
    expect(target['FormData']).toBe(2);
    const replaced = { getItem: () => 'b' };
    target['localStorage'] = replaced;
    expect(target['localStorage']).toBe(replaced);
  });

  it("leaves a global it can't redefine alone", () => {
    const target: Record<string, any> = {};
    Object.defineProperty(target, 'WebSocket', { value: 1 });
    const { asApp } = strictOver(target);
    expect(asApp(() => target['WebSocket'])).toBe(1);
  });

  it("gives the app's code only what each stand-in has on the main thread", () => {
    const target: Record<string, any> = {
      navigator: { userAgent: 'jsdom', language: 'en-GB' },
    };
    const { strict, asApp } = strictOver(target);

    const navigator = asApp(() => target['navigator']);
    expect(navigator.userAgent).toBe('jsdom');
    expect(asApp(() => navigator.language)).toBeUndefined();
    expect('language' in navigator).toBe(false);
    expect(Object.keys(navigator)).toEqual(['userAgent']);
    expect(asApp(() => target['navigator'])).toBe(navigator);
    expect(target['navigator'].language).toBe('en-GB');
    expect([...strict.takeReads().keys()]).toEqual(['navigator.language']);
  });

  it("hands the stand-in's real member to code that isn't the app's", () => {
    const target: Record<string, any> = {
      navigator: { userAgent: '', language: 'en-GB' },
    };
    const { strict, asApp } = strictOver(target);
    const navigator = asApp(() => target['navigator']);
    // The app handed its view on, to Angular or a test helper.
    expect(navigator.language).toBe('en-GB');
    expect(strict.takeReads()).toEqual(new Map());
  });

  it("gives the app's code jsdom's document with only the stand-in's members, its methods bound", () => {
    const target: Record<string, any> = { document, window };
    const { strict, asApp } = strictOver(target);
    const appDocument = asApp(() => target['document']);

    expect(asApp(() => appDocument.querySelector('body'))).toBe(document.body);
    expect(asApp(() => appDocument.createTextNode)).toBeUndefined();
    expect(appDocument instanceof Document).toBe(true);
    const view = asApp(() => appDocument.defaultView);
    expect(view).not.toBe(window);
    expect(asApp(() => view.localStorage)).toBeUndefined();
    expect(asApp(() => typeof view.setTimeout)).toBe('function');
    expect([...strict.takeReads().keys()]).toEqual([
      'document.createTextNode',
      'window.localStorage',
    ]);
  });

  it("narrows window and self to the main thread's globals", () => {
    const target: Record<string, any> = { window, self: window };
    const { asApp } = strictOver(target);
    const appWindow = asApp(() => target['window']);
    expect(asApp(() => appWindow.matchMedia)).toBeUndefined();
    expect('matchMedia' in appWindow).toBe(false);
    expect('setTimeout' in appWindow).toBe(true);
    expect(asApp(() => target['self']).innerWidth).toBe(window.innerWidth);
    appWindow.strictGlobalsTest = 1;
    expect((window as any).strictGlobalsTest).toBe(1);
    delete (window as any).strictGlobalsTest;
  });

  it('leaves alone a global the build adds, as the intl option adds Intl', () => {
    const target: Record<string, any> = { Intl };
    const strict = createStrictGlobals({
      target,
      isAppCode: () => true,
      locateCaller: () => ({
        key: 'k',
        file: '/ws/a.ts',
        line: '/ws/a.ts:1:1',
      }),
      present: ['Intl'],
    });
    strict.guardAll();
    expect(Object.getOwnPropertyDescriptor(target, 'Intl')?.value).toBe(Intl);
  });

  it("narrows console, performance and crypto to Lynx's members", () => {
    const target: Record<string, any> = { console, crypto, performance };
    const { strict, asApp } = strictOver(target);
    const appCrypto = asApp(() => target['crypto']);
    expect(asApp(() => typeof appCrypto.randomUUID())).toBe('string');
    expect(
      asApp(() => appCrypto.getRandomValues(new Uint8Array(4))),
    ).toHaveLength(4);
    expect(asApp(() => appCrypto.subtle)).toBeUndefined();
    expect(asApp(() => target['performance'].mark)).toBeUndefined();
    expect(asApp(() => typeof target['performance'].now())).toBe('number');
    expect(asApp(() => target['console'].assert)).toBeUndefined();
    expect([...strict.takeReads().keys()]).toEqual([
      'crypto.subtle',
      'performance.mark',
      'console.assert',
    ]);
  });

  it('turns off, as on the background thread', () => {
    const target: Record<string, any> = { NativeModules: {} };
    const { strict, asApp } = strictOver(target);
    strict.setEnabled(false);
    expect(asApp(() => target['NativeModules'])).toEqual({});
    strict.setEnabled(true);
    expect(asApp(() => target['NativeModules'])).toBeUndefined();
  });

  it('guards again what was written back as a plain value', () => {
    const target: Record<string, any> = { Intl };
    const { strict, asApp } = strictOver(target);
    Object.defineProperty(target, 'Intl', {
      value: Intl,
      writable: true,
      configurable: true,
    });
    target['WebSocket'] = class {};
    strict.guardAll();
    expect(asApp(() => target['Intl'])).toBeUndefined();
    expect(asApp(() => target['WebSocket'])).toBeUndefined();
  });

  it("doesn't ask again while it works out who's reading", () => {
    const target: Record<string, any> = { process: { cwd: () => '/' } };
    let inner: unknown = 'unread';
    const strict = createStrictGlobals({
      target,
      isAppCode: () => true,
      locateCaller: () => {
        inner = target['process'];
        return { key: 'k', file: '/ws/a.ts', line: '/ws/a.ts:1:1' };
      },
    });
    strict.guardAll();
    expect(target['process']).toBeUndefined();
    expect(inner).toEqual({ cwd: expect.any(Function) });
  });
});

describe('describeReads', () => {
  it('names each global, where it was read, and the guide', () => {
    expect(describeReads(new Map())).toBeUndefined();
    const note = describeReads(
      new Map([
        ['FormData', new Set(['/ws/src/app/a.ts:3:5'])],
        ['navigator.language', new Set(['/ws/src/app/b.ts:1:1'])],
      ]),
    );
    expect(note).toContain('  - FormData, read at /ws/src/app/a.ts:3:5');
    expect(note).toContain(
      '  - navigator.language, read at /ws/src/app/b.ts:1:1',
    );
    expect(note).toContain(STRICT_GLOBALS_DOCS);
    expect(
      describeReads(new Map([['Intl', new Set(['/ws/a.ts:1:1'])]]), (place) =>
        place.replace('/ws/', ''),
      ),
    ).toContain('  - Intl, read at a.ts:1:1');
  });
});
