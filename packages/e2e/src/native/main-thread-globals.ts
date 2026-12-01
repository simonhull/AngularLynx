import { readFileSync } from 'node:fs';
import path from 'node:path';

import { REPO_ROOT } from '../../../release/src/packages.ts';

/**
 * The declaration file a library extending `tsconfig.shared.json` is typed
 * against: what the runtime's package ships.
 */
export const MAIN_THREAD_GLOBALS_FILE = path.join(
  REPO_ROOT,
  'packages/runtime/main-thread-globals.d.ts',
);

/**
 * Globals the main thread has that main-thread-globals.d.ts leaves out on
 * purpose: the stand-ins for the browser that Angular, its libraries and the
 * canvas need. They exist, but they aren't the browser's (`document` and
 * `navigator` are small objects, `window` and `self` are `globalThis`,
 * `getComputedStyle()` answers with empty values), so shared code shouldn't
 * count on them. The canvas's classes come into an app whose code names
 * them, as the globals page does.
 */
export const STAND_IN_GLOBALS: readonly string[] = [
  'window',
  'self',
  'document',
  'navigator',
  'location',
  'history',
  'addEventListener',
  'removeEventListener',
  'dispatchEvent',
  'innerWidth',
  'innerHeight',
  'devicePixelRatio',
  'getComputedStyle',
  'ResizeObserver',
  'IntersectionObserver',
  'XMLHttpRequest',
  'Image',
  'ImageData',
  'createImageBitmap',
  'OffscreenCanvas',
];

/**
 * A top-level `declare var`, `declare function` (once per overload) or
 * `declare const`, at the start of its line, and the name it declares.
 */
const DECLARATION =
  /^declare (?:var|let|const|function) ([\p{L}_$][\p{L}\p{N}_$]*)/gmu;

/**
 * The globals a declaration file declares: its functions and variables.
 *
 * Read line by line, not with TypeScript's parser, because the native E2E
 * jobs run this harness from a checkout without `npm ci`, where only Node's
 * own modules resolve. src/native/main-thread-globals.test.ts holds the
 * result to what TypeScript's parser reads from the same file.
 */
export const declaredGlobals = (
  file = MAIN_THREAD_GLOBALS_FILE,
): readonly string[] => [
  ...new Set(
    Array.from(
      readFileSync(file, 'utf8').matchAll(DECLARATION),
      ([, name]) => name ?? '',
    ),
  ),
];

/**
 * What the globals page (fixtures/globals.ts) must list on a phone: every
 * global main-thread-globals.d.ts declares and every stand-in, sorted as the
 * page sorts them. native/globals.yaml gets it as MAIN_THREAD_GLOBALS. A
 * global the phone has that neither names, or one either names that the
 * phone doesn't have, changes the page's list, and the flow fails.
 */
export const expectedMainThreadGlobals = (
  file = MAIN_THREAD_GLOBALS_FILE,
): string =>
  [...new Set([...declaredGlobals(file), ...STAND_IN_GLOBALS])]
    .sort()
    .join(' ');
