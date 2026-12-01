// `ng test`'s last polyfill when angular.json's test target sets
// `strictGlobals: true`: from here on, an app's own code sees only the
// globals Lynx's main thread has (see strict-globals-core.mjs). After the
// testing library's setup, which reads jsdom's globals to make the Lynx
// testing environment.

import { afterEach, beforeEach } from 'vitest';

import {
  createAppCodeTest,
  createCallerLocator,
  createStrictGlobals,
  describeReads,
} from './strict-globals-core.mjs';

// Node's, taken before anything is guarded. `process` is one of the globals
// the main thread lacks, and this module is loaded as a package, not
// compiled for Node, so it reads its modules from Node itself.
const nodeProcess = globalThis.process;
const fs = nodeProcess.getBuiltinModule('node:fs');
const path = nodeProcess.getBuiltinModule('node:path');

/**
 * The file's text, or `undefined` when there's no such file.
 *
 * @param {string} file
 */
const readFile = (file) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
};

/**
 * The `dependencies` of the package.json nearest to the folder `ng test`
 * runs in, the app's: the libraries that ship to the phone with it.
 */
const appDependencies = () => {
  for (let directory = nodeProcess.cwd(); ;) {
    const text = readFile(path.join(directory, 'package.json'));
    if (text !== undefined) {
      try {
        return new Set(Object.keys(JSON.parse(text).dependencies ?? {}));
      } catch {
        return new Set();
      }
    }
    const parent = path.dirname(directory);
    if (parent === directory) return new Set();
    directory = parent;
  }
};

/**
 * What the builder found in the app's build options: the globals the build
 * adds to the main thread (`Intl`, with the `intl` option).
 *
 * @returns {{ present?: string[] }}
 */
const fromBuilder = () => {
  try {
    return JSON.parse(nodeProcess.env['ANGULAR_LYNX_STRICT_GLOBALS'] ?? '{}');
  } catch {
    return {};
  }
};

const strict = createStrictGlobals({
  target: globalThis,
  present: fromBuilder().present ?? [],
  isAppCode: createAppCodeTest({
    fs: {
      readFile,
      exists: (file) => fs.existsSync(file),
      dirname: path.dirname,
      join: path.join,
    },
    dependencies: appDependencies(),
  }),
  locateCaller: createCallerLocator(),
});
strict.guardAll();

// The Lynx testing environment (the testing library's) writes each thread's
// globals onto the global object when it switches thread, and the main
// thread's list doesn't apply on the background thread.
const lynxTestingEnv = /** @type {any} */ (globalThis).lynxTestingEnv;
if (lynxTestingEnv) {
  const toMain = lynxTestingEnv.switchToMainThread.bind(lynxTestingEnv);
  const toBackground =
    lynxTestingEnv.switchToBackgroundThread.bind(lynxTestingEnv);
  lynxTestingEnv.switchToMainThread = () => {
    toMain();
    strict.setEnabled(true);
    strict.guardAll();
  };
  lynxTestingEnv.switchToBackgroundThread = () => {
    toBackground();
    strict.setEnabled(false);
  };
}

/** @type {Map<string, Set<string>>} */
let beforeTest = new Map();
/** @type {Map<string, Set<string>>} */
let duringTest = new Map();

beforeEach(({ onTestFailed }) => {
  strict.guardAll();
  // Read as the spec's modules loaded.
  beforeTest = strict.takeReads();
  onTestFailed(({ task }) => {
    const reads = new Map(beforeTest);
    for (const [name, places] of [...duringTest, ...strict.takeReads()]) {
      reads.set(name, new Set([...(reads.get(name) ?? []), ...places]));
    }
    const note = describeReads(reads, (place) => {
      const relative = path.relative(nodeProcess.cwd(), place);
      return relative.startsWith('..') ? place : relative;
    });
    const errors = task.result?.errors;
    if (!note || !errors) return;
    if (errors[0]) errors[0].message += `\n${note}`;
    else errors.push({ name: 'StrictGlobals', message: note.trim() });
  });
});

// Vitest runs a test's afterEach hooks before its onTestFailed handlers.
afterEach(() => {
  duringTest = strict.takeReads();
});
