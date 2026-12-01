import {
  type BuilderContext,
  type BuilderOutput,
  createBuilder,
  type Target,
  targetFromTargetString,
} from '@angular-devkit/architect';
import { createRequire } from 'node:module';
import path from 'node:path';

import { asAngularBuildTargets, importAngularBuild } from '../angular-build';
import type { UnitTestBuilderOptions } from './schema';

/** The part of @angular/build this builder uses (its public API). */
export type AngularBuildModule = {
  readonly executeUnitTestBuilder: (
    options: UnitTestBuilderOptions,
    context: BuilderContext,
  ) => AsyncIterable<BuilderOutput>;
};

export type UnitTestBuilderDeps = {
  readonly importAngularBuild: (
    projectRoot: string,
  ) => Promise<AngularBuildModule>;
  readonly hasTestingLibrary: (projectRoot: string) => boolean;
};

/**
 * Whether the project has @blotch/angular-lynx-testing-library. Its package.json
 * isn't in its `exports` in every version, and Node then refuses to resolve
 * it, but only when the package is there.
 */
export const hasTestingLibrary = (projectRoot: string): boolean => {
  try {
    createRequire(path.join(projectRoot, 'package.json')).resolve(
      '@blotch/angular-lynx-testing-library/package.json',
    );
    return true;
  } catch (error) {
    return (
      (error as { code?: string }).code === 'ERR_PACKAGE_PATH_NOT_EXPORTED'
    );
  }
};

const defaultDeps: UnitTestBuilderDeps = {
  importAngularBuild: (projectRoot) =>
    importAngularBuild<AngularBuildModule>(projectRoot),
  hasTestingLibrary,
};

/**
 * The options as Angular CLI hands them to Angular's own builders. For a
 * builder outside `@angular/build`, it sets every array option the user left
 * out to `[]` (and nested ones too, e.g. `coverageWatermarks.lines`), which
 * Angular's unit-test builder reads as set: `reporters: []` runs Vitest with
 * no reporter, so `ng test` printed nothing. An empty list never means more
 * than an absent one here, so empty lists are dropped.
 */
const withoutEmptyLists = <T>(value: T): T => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, item]) => !(Array.isArray(item) && item.length === 0))
      .map(([key, item]) => [key, withoutEmptyLists(item)]),
  ) as T;
};

/**
 * The polyfills the test target names for itself (the `polyfills` option,
 * new in Angular 22.3), which the tests load in place of the build target's.
 * `undefined` when it names none, and the build target's apply.
 *
 * An empty list in `options` doesn't say which: Angular CLI fills one in
 * when the option is left out (see `withoutEmptyLists`). angular.json does.
 * An empty list written there means the tests load none of the app's
 * polyfills, which is what Angular asks a zoneless project to write, to keep
 * Zone.js out of its tests.
 */
const testTargetPolyfills = async (
  options: UnitTestBuilderOptions,
  context: BuilderContext,
  target: Target,
): Promise<readonly string[] | undefined> => {
  if (options.polyfills?.length) {
    return options.polyfills;
  }
  const configured = (await context.getTargetOptions(target))['polyfills'];
  return Array.isArray(configured) ? [] : undefined;
};

/**
 * Why `strictGlobals` can't run with these options, or `undefined` when it
 * can. It tells an app's code by its source file in Node's stack traces and
 * hooks into Vitest's tests, so it needs Vitest, in Node: Karma, and Vitest's
 * browser mode, run the tests in a browser.
 */
const strictGlobalsUnsupported = (
  options: UnitTestBuilderOptions,
): string | undefined => {
  if (options.runner === 'karma') {
    return 'strictGlobals needs the Vitest runner: Karma runs the tests in a browser.';
  }
  if (options.browsers?.length) {
    return 'strictGlobals runs the tests in Node: leave out `browsers`, which runs them in a browser.';
  }
  return undefined;
};

/** The variable strict-globals.mjs reads the build's additions from. */
export const STRICT_GLOBALS_ENV = 'ANGULAR_LYNX_STRICT_GLOBALS';

/**
 * The globals the app's build adds to Lynx's main thread beyond what it
 * always has: `Intl`, when the build target's `intl` option lists any of its
 * APIs (strictGlobals doesn't check which).
 */
const presentFromBuild = async (
  options: UnitTestBuilderOptions,
  context: BuilderContext,
  target: Target,
): Promise<string[]> => {
  const buildTarget = options.buildTarget
    ? targetFromTargetString(options.buildTarget)
    : { project: target.project, target: 'build' };
  try {
    const intl = (await context.getTargetOptions(buildTarget))['intl'];
    return Array.isArray(intl) && intl.length > 0 ? ['Intl'] : [];
  } catch {
    // No such target: Angular's builder reports it.
    return [];
  }
};

/**
 * `ng test`: Angular's unit-test builder (`@angular/build:unit-test`), so the
 * options, test discovery (`*.spec.ts` and `*.test.ts`), TestBed, watch mode
 * and coverage are the ones Angular developers know, and the tests compile
 * ahead of time like the app. Two modules load first: one defines the
 * compile-time flags the AngularLynx runtime reads, and, when the project has
 * @blotch/angular-lynx-testing-library, its setup prepares the Lynx
 * environment its `render()` needs.
 *
 * With `strictGlobals: true`, a third module loads last and gives the app's
 * own code only the globals Lynx's main thread has (strict-globals-core.mjs).
 * It's an AngularLynx option, so it isn't handed to Angular's builder.
 *
 * Tests render through Angular's DOM renderer under TestBed and through the
 * Lynx renderer under the testing library's `render()`. Either way the test
 * compile checks templates strictly, as the Angular Language Service does:
 * a component that uses Lynx elements imports LYNX_ELEMENTS (as generated
 * ones do). The app build is laxer, which Angular's test build has no hook
 * for: it accepts Lynx's elements and the attributes LYNX_ELEMENTS declares
 * in a component that doesn't import it, and reports Angular's other
 * unknown-element and unknown-property errors at the `elementChecks` build
 * option's level.
 */
export const runUnitTest = async function* (
  options: UnitTestBuilderOptions,
  context: BuilderContext,
  deps: UnitTestBuilderDeps = defaultDeps,
): AsyncIterable<BuilderOutput> {
  const target = context.target;
  if (!target?.project) {
    yield { success: false, error: 'The builder needs a project target.' };
    return;
  }
  const metadata = await context.getProjectMetadata(target.project);
  const projectRoot = path.join(
    context.workspaceRoot,
    (metadata['root'] as string | undefined) ?? '',
  );
  let angularBuild: AngularBuildModule;
  try {
    angularBuild = await deps.importAngularBuild(projectRoot);
  } catch (error) {
    yield {
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
    return;
  }
  // The Lynx setup goes in as polyfills rather than `setupFiles` because
  // Angular compiles setup files with the tests, and TypeScript rejects one
  // outside the tsconfig's folder when the tsconfig sets an `outDir`, as
  // `ng new`'s tsconfig.spec.json does: a package in the workspace's
  // node_modules is outside a project in `projects/`. Polyfills are bundled
  // as modules, and run first.
  const { strictGlobals = false, ...angularOptions } = options;
  if (strictGlobals) {
    const unsupported = strictGlobalsUnsupported(angularOptions);
    if (unsupported) {
      yield { success: false, error: unsupported };
      return;
    }
  }
  const lynxPolyfills = [
    '@blotch/angular-lynx-build/unit-test/lynx-globals',
    ...(deps.hasTestingLibrary(projectRoot)
      ? ['@blotch/angular-lynx-testing-library/setup']
      : []),
    // Last, after the testing library's setup has made the Lynx testing
    // environment out of jsdom's globals.
    ...(strictGlobals
      ? ['@blotch/angular-lynx-build/unit-test/strict-globals']
      : []),
  ];
  // Angular takes the test target's own polyfills in place of the build
  // target's, which would leave the Lynx setup out with them: every test
  // would then fail on a missing `__DEV__`. So the setup follows whichever
  // list Angular reads.
  const ownPolyfills = await testTargetPolyfills(
    angularOptions,
    context,
    target,
  );
  const run = angularBuild.executeUnitTestBuilder(
    {
      ...withoutEmptyLists(angularOptions),
      ...(ownPolyfills && { polyfills: [...ownPolyfills, ...lynxPolyfills] }),
    },
    asAngularBuildTargets(context, lynxPolyfills, ownPolyfills),
  );
  if (!strictGlobals) {
    yield* run;
    return;
  }
  // The strict globals module reads what the build adds to the main thread
  // from the environment, which Vitest's workers inherit: a polyfill has no
  // options of its own.
  const previous = process.env[STRICT_GLOBALS_ENV];
  process.env[STRICT_GLOBALS_ENV] = JSON.stringify({
    present: await presentFromBuild(angularOptions, context, target),
  });
  try {
    yield* run;
  } finally {
    if (previous === undefined) delete process.env[STRICT_GLOBALS_ENV];
    else process.env[STRICT_GLOBALS_ENV] = previous;
  }
};

export default createBuilder<UnitTestBuilderOptions>((options, context) =>
  runUnitTest(options, context),
);
