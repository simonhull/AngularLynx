import { readdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The single list of packages we publish to npm.
 *
 * The E2E harness (`packages/e2e`) packs and installs exactly these, and
 * `publish.yml` checks the versions of and publishes exactly these (through
 * `check-version.ts` and the tarballs the harness produces). Before this list existed the publish
 * workflow repeated it five times, and a package missing from one of those
 * copies would ship stale or not at all.
 */
export type PublishablePackage = {
  /** The npm package name. */
  readonly name: string;
  /** The workspace directory, relative to the repository root. */
  readonly dir: string;
  /**
   * The directory `npm publish` runs from, relative to the repository root.
   * Differs from `dir` for the runtime, which ng-packagr builds into `dist/`
   * together with its own copy of `package.json`.
   */
  readonly publishDir: string;
  /** Whether the package ships TypeScript types, so `attw` should check them. */
  readonly hasTypes: boolean;
  /**
   * Files that must be in the tarball. A tripwire for the failure behind
   * 22.2.0 and 22.2.1, where packaging rules stripped the library and the
   * compiled schematics from the runtime tarball without any error.
   */
  readonly requiredFiles: readonly string[];
};

export const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../..',
);

// Order matters: it is the publish order. Each package is published before
// anything that installs it, so a failed publish part-way through never leaves
// a released package pointing at a version of a dependency that doesn't exist.
export const PUBLISHABLE_PACKAGES: readonly PublishablePackage[] = [
  {
    name: '@blotch/rsbuild-plugin-angular-lynx',
    dir: 'packages/rsbuild-plugin-angular-lynx',
    publishDir: 'packages/rsbuild-plugin-angular-lynx',
    hasTypes: true,
    requiredFiles: ['dist/index.js', 'dist/index.d.ts'],
  },
  {
    name: '@blotch/angular-lynx-native',
    dir: 'packages/native',
    publishDir: 'packages/native',
    hasTypes: true,
    requiredFiles: [
      'dist/index.js',
      'dist/index.d.ts',
      // The native shells the generator copies. Without them every
      // `ng build --platform` fails, and no unit test would notice. The
      // Xcode project isn't in git: `npm run build` renders it.
      'templates/ios/App.xcodeproj/project.pbxproj',
      'templates/ios/App.xcodeproj/xcshareddata/xcschemes/App.xcscheme',
      'templates/ios/App/Info.plist',
      'templates/android/gradlew',
      'templates/android/app/build.gradle.kts',
      'templates/android/app/src/main/AndroidManifest.xml',
    ],
  },
  {
    name: '@blotch/angular-lynx-build',
    dir: 'packages/build',
    publishDir: 'packages/build',
    hasTypes: true,
    requiredFiles: [
      'dist/index.js',
      'dist/index.d.ts',
      // The `ng build` / `ng serve` / `ng test` builders. builders/package.json
      // marks them as CommonJS in this ESM package: Angular CLI require()s
      // them.
      'builders/builders.json',
      'builders/package.json',
      'builders/application/index.js',
      'builders/application/schema.json',
      'builders/dev-server/index.js',
      'builders/dev-server/schema.json',
      'builders/unit-test/index.js',
      'builders/unit-test/schema.json',
      // Loaded by `ng test` before the tests, through the package's exports.
      'builders/unit-test/lynx-globals.mjs',
      // Loaded after it with `strictGlobals: true`, and the module it runs.
      'builders/unit-test/strict-globals.mjs',
      'builders/unit-test/strict-globals-core.mjs',
      // The app's types for asset and CSS imports.
      'client.d.ts',
    ],
  },
  {
    name: '@blotch/angular-lynx',
    dir: 'packages/runtime',
    publishDir: 'packages/runtime/dist',
    hasTypes: true,
    requiredFiles: [
      'fesm2022/blotch-angular-lynx.mjs',
      'types/blotch-angular-lynx.d.ts',
      'schematics/collection.json',
      // Marks the tsc-compiled schematics as CommonJS. ng-packagr stamps
      // `"type": "module"` on the dist package, and without this marker Node
      // loads them as ESM and Angular CLI reports that the package "does not
      // provide any `ng add` actions". Every factory in collection.json is
      // also checked separately, in packages/e2e/src/check-packages.ts.
      'schematics/package.json',
      // The preset a library shared with a web app extends, and the types of
      // Lynx's main thread it names, both through the package's exports.
      'tsconfig.shared.json',
      'main-thread-globals.d.ts',
      // The main thread's globals by name, which `ng test`'s strictGlobals
      // mode reads.
      'main-thread-globals-list.mjs',
      'main-thread-globals-list.d.mts',
    ],
  },
  {
    name: '@blotch/angular-lynx-testing-library',
    dir: 'packages/testing-library',
    publishDir: 'packages/testing-library',
    hasTypes: true,
    requiredFiles: ['dist/index.js', 'dist/index.d.ts', 'dist/setup.js'],
  },
  {
    name: '@blotch/dolan',
    dir: 'packages/dolan',
    publishDir: 'packages/dolan',
    // dolan is a CLI first; its two `utils/*` exports are consumed by copied
    // component source, not by a type-checked import of the package root.
    hasTypes: false,
    requiredFiles: ['dist/index.js'],
  },
  {
    name: 'create-angular-lynx',
    dir: 'packages/create-angular-lynx',
    publishDir: 'packages/create-angular-lynx',
    hasTypes: false,
    requiredFiles: ['src/index.js'],
  },
];

type WorkspacePackageJson = {
  name: string;
  version: string;
  private?: boolean;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};

const readJson = <T>(file: string): T =>
  JSON.parse(readFileSync(file, 'utf8')) as T;

/** Reads a publishable package's `package.json` from its source directory. */
export const readPackageJson = (pkg: PublishablePackage) =>
  readJson<WorkspacePackageJson>(path.join(REPO_ROOT, pkg.dir, 'package.json'));

const PUBLISHABLE_NAMES = new Set(PUBLISHABLE_PACKAGES.map((pkg) => pkg.name));

/**
 * The dependencies of one publishable package on another (such as
 * @blotch/angular-lynx-build on @blotch/rsbuild-plugin-angular-lynx). They
 * are pinned to an exact version: the packages are released together, and a
 * package is tested only with the others from its own release.
 */
export const readInternalPins = (pkg: PublishablePackage) =>
  Object.entries(readPackageJson(pkg).dependencies ?? {})
    .filter(([name]) => PUBLISHABLE_NAMES.has(name))
    .map(([name, version]) => ({ name, version }));

/**
 * The peer ranges of one publishable package on another (such as
 * @blotch/angular-lynx-testing-library on @blotch/angular-lynx), and the
 * version each starts at: `floor` is the version of a `^x.y.z` range, or the
 * whole range when it isn't one, so a range of another shape never matches a
 * version.
 *
 * Each range starts at its own release's version. A package imports what its
 * own release of the other one exports, so a floor left on an older release
 * lets npm pair it with a version that lacks those exports, and the ES module
 * then fails to link. A release never moved the testing library's
 * `^22.3.0` floor, while it imported `ɵenableFetch` and others that 22.3.0 and
 * 22.3.1 don't export (#774). `set-version.ts` moves them with the version.
 */
export const readInternalPeers = (pkg: PublishablePackage) =>
  Object.entries(readPackageJson(pkg).peerDependencies ?? {})
    .filter(([name]) => PUBLISHABLE_NAMES.has(name))
    .map(([name, range]) => ({
      name,
      range,
      floor: /^\^(\d+\.\d+\.\d+(?:-[\w.-]+)?)$/.exec(range)?.[1] ?? range,
    }));

/**
 * Each publishable package's version, from its source `package.json`, each
 * pin from one to another, and the floor of each peer range from one on
 * another. The packages are released in lockstep, so these should all be
 * equal: the `consistent-package-versions` lint rule checks that on every
 * lint run, and `check-version.ts` checks them against the tag before a
 * release.
 */
export const readVersions = () =>
  PUBLISHABLE_PACKAGES.flatMap((pkg) => [
    { name: pkg.name, version: readPackageJson(pkg).version },
    ...readInternalPins(pkg).map((pin) => ({
      name: `${pkg.name}'s dependency ${pin.name}`,
      version: pin.version,
    })),
    ...readInternalPeers(pkg).map((peer) => ({
      name: `${pkg.name}'s peer ${peer.name}`,
      version: peer.floor,
    })),
  ]);

/**
 * The packages `ng update` moves together: the ones an app installs. Each
 * declares this list as its `ng-update.packageGroup`, the way every @angular
 * package lists the others, so `ng update @blotch/angular-lynx` (or any one of
 * them) updates them all to the same release, and `ng update` with no
 * arguments lists them. The runtime's `ng-update` also names the migrations
 * collection that `ng update` runs.
 */
export const NG_UPDATE_PACKAGE_GROUP: readonly string[] = [
  '@blotch/angular-lynx',
  '@blotch/angular-lynx-build',
  '@blotch/angular-lynx-testing-library',
  '@blotch/rsbuild-plugin-angular-lynx',
  '@blotch/angular-lynx-native',
];

/**
 * The packages of {@link NG_UPDATE_PACKAGE_GROUP} whose `ng-update.packageGroup`
 * isn't that list. The `consistent-package-versions` lint rule reports them.
 */
export const findPackageGroupMismatches = (): string[] =>
  PUBLISHABLE_PACKAGES.filter((pkg) =>
    NG_UPDATE_PACKAGE_GROUP.includes(pkg.name),
  )
    .filter(
      (pkg) =>
        JSON.stringify(
          (
            readPackageJson(pkg) as {
              'ng-update'?: { packageGroup?: string[] };
            }
          )['ng-update']?.packageGroup,
        ) !== JSON.stringify(NG_UPDATE_PACKAGE_GROUP),
    )
    .map((pkg) => pkg.name);

/**
 * Whether a package is one of Angular's or Angular CLI's, which Angular
 * releases together under one version number.
 */
export const isAngularPackage = (name: string) =>
  name.startsWith('@angular/') ||
  name.startsWith('@angular-devkit/') ||
  name === '@schematics/angular';

/**
 * A published package's peer range on an Angular package, and the Angular
 * version the range starts at.
 */
export type AngularPeer = {
  /** Who peers on what, e.g. "@blotch/angular-lynx's peer @angular/forms". */
  readonly name: string;
  readonly range: string;
  /** The version the range starts at, as Angular numbers it, e.g. 22.2.0. */
  readonly floor: readonly [major: number, minor: number, patch: number];
};

/**
 * Each caret peer range the published packages have on Angular. A
 * `0.MMmm.p` floor (`@angular-devkit/architect`'s numbering, where 0.2202 is
 * Angular CLI 22.2) is read as the Angular version it stands for. Other
 * ranges are left out: the build's `>=0.2200.0 <0.2300.0` architect peer
 * covers the whole major, and moves with the update-angular skill.
 */
export const readAngularPeers = (): AngularPeer[] =>
  PUBLISHABLE_PACKAGES.flatMap((pkg) =>
    Object.entries(readPackageJson(pkg).peerDependencies ?? {})
      .filter(([name]) => isAngularPackage(name))
      .flatMap(([name, range]) => {
        const match = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(range);
        if (!match) {
          return [];
        }
        const [first, second, patch] = match.slice(1).map(Number) as [
          number,
          number,
          number,
        ];
        return [
          {
            name: `${pkg.name}'s peer ${name}`,
            range,
            floor:
              first === 0
                ? [Math.floor(second / 100), second % 100, patch]
                : [first, second, patch],
          },
        ];
      }),
  );

const compareFloors = (a: AngularPeer['floor'], b: AngularPeer['floor']) =>
  a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/**
 * The lowest Angular the published packages' peer ranges allow, e.g.
 * `22.2.0`. The E2E tests install exactly this version (`--angular lowest`),
 * so the floor every peer range promises is tested.
 */
export const lowestAngular = (peers = readAngularPeers()) => {
  const [lowest] = peers.map((peer) => peer.floor).sort(compareFloors);
  if (!lowest) {
    throw new Error('No published package has a caret peer range on Angular.');
  }
  return lowest.join('.');
};

/**
 * The Angular peer ranges that start above the others. An app on the lowest
 * Angular the others allow can't install a package with one (npm refuses
 * the install), so the ranges promise a floor no app gets. Every peer moves
 * together, with the release-minor and update-angular skills; a bot raising
 * one is how `@angular/forms` came to need 22.2.5 (#571). The
 * `consistent-package-versions` lint rule reports them.
 */
export const findAngularPeerFloorMismatches = (): string[] => {
  const peers = readAngularPeers();
  if (peers.length === 0) {
    return [];
  }
  const lowest = lowestAngular(peers);
  return peers
    .filter((peer) => peer.floor.join('.') !== lowest)
    .map((peer) => `${peer.name} ${peer.range}`);
};

/**
 * Finds workspace packages that npm would publish (no `"private": true`) but
 * that are missing from {@link PUBLISHABLE_PACKAGES}. A new package added to the
 * monorepo must either be listed here, so it is tested and published, or be
 * marked private.
 */
export const findUnlistedPublicPackages = (): string[] => {
  const listed = new Set(PUBLISHABLE_PACKAGES.map((pkg) => pkg.dir));
  const packagesDir = path.join(REPO_ROOT, 'packages');
  return readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `packages/${entry.name}`)
    .filter((dir) => existsSync(path.join(REPO_ROOT, dir, 'package.json')))
    .filter((dir) => {
      const pkg = readJson<WorkspacePackageJson>(
        path.join(REPO_ROOT, dir, 'package.json'),
      );
      return !pkg.private && !listed.has(dir);
    });
};
