// What `strictGlobals: true` does to the unit tests: an app's own code sees
// only the globals Lynx's main thread has. The tests run in jsdom, under
// Node, where every browser and Node global exists, so code that calls
// `structuredClone()`, `localStorage` or `new FormData()` passed `ng test` and
// then failed on a phone. strict-globals.mjs installs this as `ng test`'s
// last polyfill.
//
// The list of what the main thread has is the runtime's
// (@blotch/angular-lynx/main-thread-globals-list), the one
// main-thread-globals.d.ts is held to.
//
// Only an app's own code is held to it, and the libraries in its
// package.json's `dependencies`, which ship to the phone with it. Angular,
// AngularLynx, Vitest, jsdom and Testing Library read the jsdom globals they
// need as before: Angular's TestBed renders into jsdom's DOM, the testing
// library's elements are jsdom's, and the runtime's own jsdom branches only
// run in tests. So each guarded global asks who read it: the source file of
// the code that read it, from the stack.
//
// What the app's code gets for a global the main thread lacks is
// `undefined`, which is what `globalThis.structuredClone` is on the phone,
// and keeps `typeof structuredClone` an honest feature check ('undefined',
// not a throw). Calling it fails as it would on the phone, and the test's
// failure then names each such global the test read, and where.
//
// Plain JavaScript, so `ng test` loads it from the installed package without
// compiling it (see lynx-globals.mjs).

import {
  STAND_IN_MEMBERS,
  WEB_GLOBAL_MEMBERS,
  isMainThreadGlobal,
} from '@blotch/angular-lynx/main-thread-globals-list';

/**
 * The globals that are objects with fewer members on the main thread than in
 * jsdom: the stand-ins, and `console`, `performance` and `crypto`.
 *
 * @type {Readonly<Record<string, readonly string[]>>}
 */
const NARROWED = { ...WEB_GLOBAL_MEMBERS, ...STAND_IN_MEMBERS };

/** The guide's section on the mode, which each failure links to. */
export const STRICT_GLOBALS_DOCS =
  'https://angularlynx.js.org/guide/testing/#strict-globals';

/**
 * The packages that read jsdom's globals for the tests, never on a phone, or
 * that AngularLynx checks on phones itself: their code reads globals as
 * before. A name ending in `/` is a scope.
 */
const FRAMEWORK_PACKAGES = [
  '@angular/',
  '@blotch/angular-lynx',
  '@blotch/angular-lynx-build',
  '@blotch/angular-lynx-testing-library',
  '@blotch/rsbuild-plugin-angular-lynx',
  '@lynx-js/',
  '@testing-library/',
  '@vitest/',
  'vitest',
  'jsdom',
  'happy-dom',
  'zone.js',
];

/**
 * Whether `name` is one of FRAMEWORK_PACKAGES.
 *
 * @param {string} name
 */
export const isFrameworkPackage = (name) =>
  FRAMEWORK_PACKAGES.some((framework) =>
    framework.endsWith('/') ? name.startsWith(framework) : name === framework,
  );

/**
 * A test's own files, which the tests run but the app doesn't ship: specs,
 * and the helpers in a folder for tests.
 */
const TEST_FILE =
  /\.(spec|test)\.[cm]?[jt]sx?$|[\\/](__tests__|__mocks__|test-utils|testing|tests?)[\\/]/;

/**
 * The files Angular's unit-test builder generates: the polyfills, TestBed's
 * setup and its patch of `vi.mock`. Their code is Angular's and the
 * polyfills', with no source map back to it.
 */
const ANGULAR_TEST_FILE =
  /[\\/](polyfills|init-testbed|init-compiler|vitest-mock-patch)\.js$/;

/**
 * The name of the package a path in `node_modules` is in, or `undefined`
 * outside one.
 *
 * @param {string} file
 */
const packageInNodeModules = (file) => {
  const parts = file.split(/[\\/]/);
  const index = parts.lastIndexOf('node_modules');
  if (index === -1) return undefined;
  const first = parts[index + 1] ?? '';
  return first.startsWith('@') ? `${first}/${parts[index + 2]}` : first;
};

/**
 * @typedef {object} FileSystem
 * @property {(file: string) => string | undefined} readFile The file's
 *   text, or `undefined` when there's no such file.
 * @property {(file: string) => boolean} exists
 * @property {(file: string) => string} dirname
 * @property {(...parts: string[]) => string} join
 */

/**
 * Tells an app's code from the code that only runs its tests, by source file.
 *
 * App code is a file of a package that isn't one of FRAMEWORK_PACKAGES
 * outside `node_modules` (the app, or a library of its workspace), or one in
 * `node_modules` that `dependencies` names. Tests, files without a path
 * (Node's own, `eval`), and files that aren't on disk aren't: the last are
 * the bundles Angular's test build keeps in memory, where a position the
 * source maps don't map back to a source file is code Angular's compiler
 * generated.
 *
 * @param {object} options
 * @param {FileSystem} options.fs
 * @param {ReadonlySet<string>} options.dependencies The app's package.json's
 *   `dependencies`.
 * @returns {(file: string | undefined) => boolean}
 */
export const createAppCodeTest = ({ fs, dependencies }) => {
  /** @type {Map<string, string | undefined>} */
  const packageNames = new Map();
  /** @type {Map<string, boolean>} */
  const onDisk = new Map();
  /**
   * The `name` in the package.json nearest to `directory` that has one: a
   * package.json without one only marks its folder's module format, as the
   * builders' does.
   *
   * @param {string} directory
   * @returns {string | undefined}
   */
  const packageNameAt = (directory) => {
    if (packageNames.has(directory)) return packageNames.get(directory);
    const text = fs.readFile(fs.join(directory, 'package.json'));
    let name;
    if (text !== undefined) {
      try {
        const parsed = JSON.parse(text).name;
        if (typeof parsed === 'string') name = parsed;
      } catch {
        // Not JSON: not a package's.
      }
    }
    const parent = fs.dirname(directory);
    if (name === undefined && parent !== directory) {
      name = packageNameAt(parent);
    }
    packageNames.set(directory, name);
    return name;
  };

  return (file) => {
    if (!file || file.startsWith('node:') || !/^([\\/]|[A-Za-z]:)/.test(file)) {
      return false;
    }
    if (TEST_FILE.test(file) || ANGULAR_TEST_FILE.test(file)) return false;
    const installed = packageInNodeModules(file);
    if (installed !== undefined) {
      return dependencies.has(installed) && !isFrameworkPackage(installed);
    }
    if (!onDisk.has(file)) onDisk.set(file, fs.exists(file));
    if (!onDisk.get(file)) return false;
    const name = packageNameAt(fs.dirname(file));
    return name !== undefined && !isFrameworkPackage(name);
  };
};

/**
 * @typedef {object} CallSite
 * @property {() => string | null | undefined} getFileName
 * @property {() => number | null} getLineNumber
 * @property {() => number | null} getColumnNumber
 */

/**
 * The source file and position of the code that called `fn`, mapped through
 * the source maps Vitest installs: Angular bundles a spec with the app code
 * it imports, so the generated file doesn't say which is which.
 *
 * Only the one frame is captured and mapped, and the answer is cached by its
 * generated position, since a guarded global such as `document` is read
 * often.
 *
 * @returns {(fn: Function) => { key: string, file: string | undefined, line: string }}
 */
export const createCallerLocator = () => {
  /** @type {Map<string, { key: string, file: string | undefined, line: string }>} */
  const cache = new Map();
  return (fn) => {
    const ErrorClass = /** @type {any} */ (Error);
    const prepare = ErrorClass.prepareStackTrace;
    const limit = ErrorClass.stackTraceLimit;
    /** @type {CallSite | undefined} */
    let site;
    /** @type {Error | undefined} */
    let error;
    ErrorClass.stackTraceLimit = 1;
    ErrorClass.prepareStackTrace = (
      /** @type {Error} */ thrown,
      /** @type {CallSite[]} */ sites,
    ) => {
      error = thrown;
      site = sites[0];
      return '';
    };
    const holder = /** @type {{ stack?: string }} */ ({});
    try {
      ErrorClass.captureStackTrace(holder, fn);
      void holder.stack;
    } finally {
      ErrorClass.prepareStackTrace = prepare;
      ErrorClass.stackTraceLimit = limit;
    }
    const generated = site
      ? `${site.getFileName() ?? ''}:${site.getLineNumber() ?? 0}:${site.getColumnNumber() ?? 0}`
      : '';
    const cached = cache.get(generated);
    if (cached) return cached;
    // The installed prepareStackTrace maps the frame, when there is one: it's
    // Vitest's, which reads the bundles' source maps.
    let mapped = generated;
    if (site && typeof prepare === 'function') {
      const text = String(prepare(error, [site]));
      const frame = text.split('\n').pop() ?? '';
      const match = /\(?((?:file:\/\/)?[^()\s]+:\d+:\d+)\)?\s*$/.exec(frame);
      if (match?.[1]) mapped = match[1];
    }
    mapped = mapped.replace(/^file:\/\//, '');
    const position = /:\d+:\d+$/.exec(mapped);
    const file = position ? mapped.slice(0, position.index) : undefined;
    const result = { key: generated, file: file || undefined, line: mapped };
    cache.set(generated, result);
    return result;
  };
};

/**
 * @typedef {object} StrictGlobalsOptions
 * @property {Record<string, any>} target The global object.
 * @property {(file: string | undefined) => boolean} isAppCode
 * @property {(fn: Function) => { key: string, file: string | undefined, line: string }} locateCaller
 * @property {readonly string[]} [present] Globals the app's main thread has
 *   beyond the list: `Intl`, when the build's `intl` option adds it.
 */

/**
 * Hides from an app's code the globals Lynx's main thread doesn't have, and
 * the members its stand-ins (`document`, `navigator`, `location`, `history`,
 * and `window` and `self`, which are `globalThis` there), `console`,
 * `performance` and `crypto` don't have.
 *
 * Each global the main thread lacks, and each stand-in, becomes an accessor
 * that hands the app's code `undefined` (or the stand-in's members only) and
 * everything else the value as before. Setting one sets the value as before.
 * Globals that can't be redefined (the ones jsdom makes non-configurable)
 * are left alone.
 *
 * @param {StrictGlobalsOptions} options
 */
export const createStrictGlobals = ({
  target,
  isAppCode,
  locateCaller,
  present = [],
}) => {
  const added = new Set(present);
  /**
   * Whether the app's main thread has the global `name`.
   *
   * @param {string} name
   */
  const has = (name) => isMainThreadGlobal(name) || added.has(name);
  /** @type {Map<string, Set<string>>} */
  const reads = new Map();
  /** @type {WeakSet<Function>} */
  const ours = new WeakSet();
  let enabled = true;
  let locating = false;

  /**
   * Whether the code that called `fn` is the app's. Never while the answer
   * is being worked out: reading a file may read a guarded global.
   *
   * @param {Function} fn
   */
  const calledByApp = (fn) => {
    if (!enabled || locating) return undefined;
    locating = true;
    try {
      const caller = locateCaller(fn);
      return isAppCode(caller.file) ? caller : undefined;
    } finally {
      locating = false;
    }
  };

  /**
   * Notes that the app's code read `name`, which the main thread lacks.
   *
   * @param {string} name
   * @param {string} where
   */
  const record = (name, where) => {
    const places = reads.get(name) ?? new Set();
    places.add(where);
    reads.set(name, places);
  };

  /** @type {WeakMap<object, object>} */
  const views = new WeakMap();

  /**
   * The app's view of `value`, a stand-in: only the members it has on the
   * main thread, which `allowed` says. A Proxy around an empty object rather
   * than `value`, so it can hide what jsdom made non-configurable, and with
   * methods bound to `value`, as jsdom's check their receiver.
   *
   * @param {object} value
   * @param {string} label The global's name, for the failure.
   * @param {(name: string) => boolean} allowed
   */
  const viewOf = (value, label, allowed) => {
    const existing = views.get(value);
    if (existing) return existing;
    /** @type {Map<Function, Function>} */
    const bound = new Map();
    /**
     * `value`'s member `key`, a method bound to `value`, and a window as the
     * app's view of it.
     *
     * @param {string | symbol} key
     */
    const member = (key) => {
      const found = Reflect.get(value, key, value);
      if (key === 'defaultView' || key === 'window' || key === 'self') {
        return standInView('window', found);
      }
      if (typeof found !== 'function') return found;
      let method = bound.get(found);
      if (!method) {
        method = found.bind(value);
        bound.set(found, method);
      }
      return method;
    };
    /** @type {ProxyHandler<object>} */
    const handler = {
      get(_target, key) {
        if (typeof key === 'symbol' || allowed(key)) return member(key);
        // The app may have handed its view to Angular or a test helper.
        const caller = handler.get && calledByApp(handler.get);
        if (!caller) return member(key);
        record(`${label}.${key}`, caller.line);
        return undefined;
      },
      set(_target, key, newValue) {
        return Reflect.set(value, key, newValue, value);
      },
      has(_target, key) {
        return (typeof key === 'symbol' || allowed(key)) && key in value;
      },
      getPrototypeOf() {
        return Reflect.getPrototypeOf(value);
      },
      ownKeys() {
        return Reflect.ownKeys(value).filter(
          (key) => typeof key === 'symbol' || allowed(key),
        );
      },
      getOwnPropertyDescriptor(_target, key) {
        if (typeof key !== 'symbol' && !allowed(key)) return undefined;
        const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
        return descriptor && { ...descriptor, configurable: true };
      },
    };
    const view = new Proxy(Object.create(null), handler);
    views.set(value, view);
    return view;
  };

  /**
   * The app's view of the stand-in `name`, whose value is `value`.
   *
   * @param {string} name
   * @param {unknown} value
   */
  const standInView = (name, value) => {
    if (typeof value !== 'object' || value === null) return value;
    if (name === 'window' || name === 'self') {
      return viewOf(/** @type {object} */ (value), name, (member) =>
        has(member),
      );
    }
    const members = new Set(NARROWED[name]);
    return viewOf(/** @type {object} */ (value), name, (member) =>
      members.has(member),
    );
  };

  /**
   * Whether strict mode guards the global `name`: one the main thread
   * lacks, or a stand-in whose members it narrows.
   *
   * @param {string} name
   */
  const guards = (name) =>
    !has(name) || name in NARROWED || name === 'window' || name === 'self';

  /**
   * Makes the global `name` an accessor that asks who's reading it.
   *
   * @param {string} name
   */
  const guard = (name) => {
    const descriptor = Object.getOwnPropertyDescriptor(target, name);
    if (!descriptor?.configurable) return;
    if (descriptor.get && ours.has(descriptor.get)) return;
    let value = descriptor.value;
    const read = descriptor.get
      ? () => descriptor.get?.call(target)
      : () => value;
    const write = descriptor.get
      ? (/** @type {unknown} */ newValue) =>
          descriptor.set?.call(target, newValue)
      : (/** @type {unknown} */ newValue) => {
          value = newValue;
        };
    const lacking = !has(name);
    const get = () => {
      const real = read();
      const caller = calledByApp(get);
      if (!caller) return real;
      if (lacking) {
        record(name, caller.line);
        return undefined;
      }
      return standInView(name, real);
    };
    ours.add(get);
    Object.defineProperty(target, name, {
      configurable: true,
      enumerable: descriptor.enumerable,
      get,
      set: write,
    });
  };

  return {
    /**
     * Guards every global strict mode narrows, including those set since the
     * last call, or put back as plain values (the Lynx testing environment
     * writes its thread's globals at each thread switch).
     */
    guardAll() {
      for (const name of Object.getOwnPropertyNames(target)) {
        if (guards(name)) guard(name);
      }
    },
    /**
     * Turns the guards off, as on Lynx's background thread, where the main
     * thread's list doesn't apply, and back on.
     *
     * @param {boolean} on
     */
    setEnabled(on) {
      enabled = on;
    },
    /**
     * The globals the app's code read that the main thread lacks, since the
     * last call, and where; then forgets them.
     *
     * @returns {Map<string, Set<string>>}
     */
    takeReads() {
      const taken = new Map(reads);
      reads.clear();
      return taken;
    },
  };
};

/**
 * What a failed test's error adds about the globals it read, or `undefined`
 * when it read none.
 *
 * @param {Map<string, Set<string>>} reads
 * @param {(place: string) => string} [show] How to write a place: the entry
 *   module writes it relative to the folder `ng test` runs in.
 */
export const describeReads = (reads, show = (place) => place) => {
  if (reads.size === 0) return undefined;
  const lines = [...reads].map(
    ([name, places]) =>
      `  - ${name}, read at ${[...places].map(show).join(', ')}`,
  );
  return [
    '',
    "strictGlobals: this test's code read globals that Lynx's main thread doesn't have:",
    ...lines,
    'Each reads as `undefined` here. On the phone, code that needs one fails.',
    `See ${STRICT_GLOBALS_DOCS}`,
  ].join('\n');
};
