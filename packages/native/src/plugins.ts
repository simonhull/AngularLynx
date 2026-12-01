import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import type * as Semver from 'semver';

import { type ListedFile, listFiles } from './files.ts';
import {
  NativeConfigError,
  type NativePluginFolder,
  type NativePluginOptions,
  type NativePluginPackage,
} from './options.ts';
import { PACKAGE_NAME, PACKAGE_VERSION } from './package-version.ts';

/**
 * The file that described a native plugin, in its folder, before each
 * plugin was described in angular.json's `nativePlugins` (issue #1051). A
 * folder that still has one is refused, so what it says isn't left unread
 * without a word: the build would leave out the modules and elements it
 * names, which the app would find missing only when it runs.
 */
export const LEGACY_PLUGIN_MANIFEST = 'angular-lynx-plugin.json';

/** A plugin's platform, checked, with its sources as an absolute path. */
export type ResolvedPluginPlatform = {
  readonly sourceDir?: string;
  readonly modules: readonly {
    readonly name: string;
    readonly className: string;
  }[];
  readonly elements: readonly {
    readonly tag: string;
    readonly className: string;
  }[];
};

/** A plugin's Android platform, checked, with its folders as absolute paths. */
export type ResolvedAndroidPlatform = ResolvedPluginPlatform & {
  readonly resDir?: string;
};

/** A plugin as the generators use it. */
export type NativePlugin = {
  /**
   * The folder's name, which the copied sources go under in the generated
   * project, so two plugins' files can't overwrite each other.
   */
  readonly name: string;
  /** The plugin's folder: the package's, for a plugin from npm. */
  readonly dir: string;
  readonly ios: ResolvedPluginPlatform;
  readonly android: ResolvedAndroidPlatform;
  /**
   * The npm package a `{ "package" }` entry names, with the version
   * installed, which the registration files record for a build of an
   * ejected project to compare. Undefined for a folder of the app's own.
   */
  readonly package?: { readonly name: string; readonly version: string };
};

type PlatformName = 'ios' | 'android';

const PLATFORM_LABEL: Record<PlatformName, string> = {
  ios: 'iOS',
  android: 'Android',
};

const PLATFORM_KEYS: Record<PlatformName, readonly string[]> = {
  ios: ['sourceDir', 'modules', 'elements'],
  android: ['packageName', 'sourceDir', 'resDir', 'modules', 'elements'],
};

/**
 * A custom element's name, as HTML has them: lowercase, starting with a
 * letter, with a hyphen anywhere after it (`native--switch`, `native-`),
 * which keeps a plugin's tags apart from Lynx's elements without one
 * (`view`, `image`). Letters, digits and hyphens only, as the runtime's
 * `registerNativeElement()` takes.
 */
const TAG = /^[a-z][a-z0-9-]*-[a-z0-9-]*$/;

/**
 * The tags something else already draws, which a plugin's element would
 * replace without a word: a behavior added later wins on Android.
 *
 * - The runtime's `LYNX_ELEMENT_TAGS` (`packages/runtime/src/lib/lynx-document/element-tags.ts`),
 *   which a test keeps this copy of.
 * - Lynx's own on Android (`BuiltInUIRegistry` in the 4.1.0 AAR) that the
 *   runtime doesn't create: `component`, `list-container`, `inline-text`,
 *   `inline-image` and `bounce-view`.
 * - XElement's `animax-view`, which the shells leave out but the name is
 *   still XElement's.
 *
 * Tags starting with {@link RESERVED_TAG_PREFIXES} are refused too.
 */
export const RESERVED_TAGS: ReadonlySet<string> = new Set([
  // The runtime's LYNX_ELEMENT_TAGS, in its order.
  'page',
  'view',
  'text',
  'raw-text',
  'inline-truncation',
  'image',
  'scroll-view',
  'list',
  'list-item',
  'block',
  'if',
  'for',
  'frame',
  'input',
  'textarea',
  'overlay',
  'svg',
  'viewpager',
  'viewpager-item',
  'refresh',
  'refresh-header',
  'title-bar-view',
  'scroll-coordinator',
  'scroll-coordinator-header',
  'scroll-coordinator-toolbar',
  'scroll-coordinator-slot',
  'scroll-coordinator-slot-drag',
  'blur-view',
  'webview',
  'video',
  'cover-view',
  'canvas',
  'apple-sign-in-button',
  'comment',
  // Lynx's on Android, besides those.
  'component',
  'list-container',
  'inline-text',
  'inline-image',
  'bounce-view',
  // XElement's.
  'animax-view',
]);

/**
 * `x-` is XElement's (`x-svg`) and Lynx for Web's (`x-view`, `x-text`), and
 * `lynx-` Lynx for Web's own (`lynx-view`, `lynx-wrapper`).
 */
const RESERVED_TAG_PREFIXES: readonly string[] = ['x-', 'lynx-'];

/** What `getNativeModule()` takes: a JavaScript identifier. */
const MODULE_NAME = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/**
 * The shells' own modules are `AngularLynx…`, and their development
 * modules, in place of Lynx DevTool's, `Lynx…` (`LynxWebSocketModule`,
 * `LynxDevToolSetModule`), as Lynx's own are. A plugin's module of such a name
 * would replace one the runtime, the dev server or Lynx calls.
 */
const RESERVED_MODULE_PREFIXES: readonly string[] = ['AngularLynx', 'Lynx'];

/**
 * A Swift class in the app's module, which the registration names as it is:
 * the sources are compiled into the app, so no module prefix.
 */
const SWIFT_CLASS = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** A Java package: `com.example.greeter`. */
const JVM_PACKAGE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/;

/** A fully qualified JVM class: `com.example.greeter.GreeterModule`. */
const JVM_CLASS =
  /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*\.[A-Za-z_][A-Za-z0-9_]*$/;

/** The package of the Android shell's own code, which a plugin keeps out of. */
const SHELL_PACKAGE = 'dev.angularlynx.shell';

/**
 * Reads and checks the plugins angular.json's `nativePlugins` lists, each a
 * folder relative to the project root and what each platform registers from
 * it. What's wrong is caught here, with the entry's folder in the message:
 * the Swift and Kotlin the generators write from an entry would otherwise
 * fail in Xcode or Gradle, far from it.
 *
 * @param entries - `nativePlugins` from the builder options.
 * @param projectRoot - The Angular project's root folder.
 * @throws NativeConfigError for anything a build would fail on, or a name
 *   that would replace one of Lynx's or the shell's.
 */
export const readNativePlugins = (
  entries: readonly NativePluginOptions[],
  projectRoot: string,
): readonly NativePlugin[] => {
  const plugins = entries.map((entry) => readPlugin(entry, projectRoot));

  // Case-insensitively: the folders on a Mac's disk are.
  const names = new Map<string, number>();
  for (const [index, plugin] of plugins.entries()) {
    const otherIndex = names.get(plugin.name.toLowerCase());
    if (otherIndex !== undefined) {
      const fromPackage = !!(plugin.package ?? plugins[otherIndex]!.package);
      throw new NativeConfigError(
        `nativePlugins entries ${entryName(entries[otherIndex]!)} and ${entryName(entries[index]!)} are both named "${plugin.name}". The generated projects keep each plugin's sources in a folder of its name (capitals aside)${fromPackage ? ", and a package's there is its name with the @ left out and the / made a -: rename the app's own plugin's folder, or leave one of the two packages out" : ': rename one of the folders'}.`,
      );
    }
    names.set(plugin.name.toLowerCase(), index);
  }

  for (const platform of ['ios', 'android'] as const) {
    const modules = new Map<string, string>();
    const elements = new Map<string, string>();
    for (const [index, plugin] of plugins.entries()) {
      const entry = entryName(entries[index]!);
      for (const { name } of plugin[platform].modules) {
        const other = modules.get(name);
        if (other !== undefined) {
          throw new NativeConfigError(
            `Both ${other} and ${entry} register the ${PLATFORM_LABEL[platform]} module "${name}". A module name can be registered once.`,
          );
        }
        modules.set(name, entry);
      }
      for (const { tag } of plugin[platform].elements) {
        const other = elements.get(tag);
        if (other !== undefined) {
          throw new NativeConfigError(
            `Both ${other} and ${entry} register the ${PLATFORM_LABEL[platform]} element <${tag}>. A tag can be registered once.`,
          );
        }
        elements.set(tag, entry);
      }
    }
  }
  return plugins;
};

/** The keys a `nativePlugins` entry for a folder takes. */
const ENTRY_KEYS: readonly string[] = ['path', 'ios', 'android'];

/**
 * Whether an entry names an npm package rather than a folder.
 */
const isPackageEntry = (
  entry: NativePluginOptions,
): entry is NativePluginPackage => 'package' in entry;

/**
 * An entry as angular.json lists it, for messages: by its folder or its
 * package, as an index would change as the list does.
 */
const entryName = (entry: NativePluginOptions): string =>
  isPackageEntry(entry) ? entry.package : entry.path;

const readPlugin = (
  entry: NativePluginOptions,
  projectRoot: string,
): NativePlugin =>
  isPackageEntry(entry)
    ? readPackagePlugin(entry, projectRoot)
    : readFolderPlugin(entry, projectRoot);

const readFolderPlugin = (
  entry: NativePluginFolder,
  projectRoot: string,
): NativePlugin => {
  const folder = entry.path;
  const label = `nativePlugins entry "${folder}"`;
  if (path.isAbsolute(folder)) {
    throw new NativeConfigError(
      `${label} is not a folder relative to the project root, e.g. "native/greeter".`,
    );
  }
  const dir = path.resolve(projectRoot, folder);
  // The generated projects are in Angular's cache, under the project folder:
  // a plugin around it would hash and copy them, and node_modules.
  if (!path.relative(dir, projectRoot).startsWith('..')) {
    throw new NativeConfigError(
      `${label} is the project's folder or one it is in. A native plugin is a folder of its own, e.g. "native/greeter": the project's holds its build output, which a plugin's files can't include.`,
    );
  }
  if (!isFolder(dir)) {
    throw new NativeConfigError(
      `${label} is not a folder. path is the plugin's folder, relative to the project root, e.g. "native/greeter".`,
    );
  }
  if (existsSync(path.join(dir, LEGACY_PLUGIN_MANIFEST))) {
    throw new NativeConfigError(
      `${label} has an ${LEGACY_PLUGIN_MANIFEST}, which is no longer read: a plugin is described in angular.json. Move the "ios" and "android" its "platforms" holds into this entry, beside "path", and delete the file.`,
    );
  }
  for (const key of Object.keys(entry)) {
    if (!ENTRY_KEYS.includes(key)) {
      throw new NativeConfigError(
        `${label} has "${key}". An entry takes ${ENTRY_KEYS.map((name) => `"${name}"`).join(', ')}.`,
      );
    }
  }
  return {
    name: path.basename(dir),
    dir,
    ios: readPlatform('ios', entry.ios, dir, label),
    android: readPlatform('android', entry.android, dir, label),
  };
};

/**
 * An npm package's name, as npm takes a new one: lowercase, and scoped or
 * not. Checked before it's looked up, so a name can't reach outside
 * node_modules (`../native`).
 */
const NPM_PACKAGE = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;

/** The keys a plugin package's `angularLynx` takes. */
const MANIFEST_KEYS: readonly string[] = ['core', 'nativePlugin'];

/** The keys of its `angularLynx.nativePlugin`. */
const NATIVE_PLUGIN_KEYS: readonly string[] = ['ios', 'android'];

/**
 * A plugin a `{ "package" }` entry names: an npm package installed in the
 * app's node_modules, which describes its native code in its own
 * package.json, under `angularLynx`:
 *
 * - `core`: the range of this package's versions the plugin supports, as a
 *   peer dependency's (`^22.3.0`), checked before anything is generated, so
 *   a plugin written for other shells fails here rather than in Xcode or
 *   Gradle.
 * - `nativePlugin`: its `ios` and `android`, as a folder's entry gives them,
 *   relative to the package's folder, and read by the same code.
 *
 * Its name, which its sources' folder in the generated projects is named, is
 * the package's, made a folder's name: the folder its sources are in is
 * usually `native/` or the like in every package.
 */
const readPackagePlugin = (
  entry: NativePluginPackage,
  projectRoot: string,
): NativePlugin => {
  const name = entry.package;
  const label = `nativePlugins entry "${name}"`;
  for (const key of Object.keys(entry)) {
    if (key !== 'package') {
      throw new NativeConfigError(
        `${label} has "${key}". An entry for a package takes "package" alone: the package says what it adds to each platform in its own package.json, under angularLynx.nativePlugin.`,
      );
    }
  }
  if (!NPM_PACKAGE.test(name)) {
    throw new NativeConfigError(
      `${label} is not an npm package's name, e.g. "@example/angular-lynx-greeter".`,
    );
  }
  const dir = findPackage(name, projectRoot);
  if (dir === undefined) {
    throw new NativeConfigError(
      `${label} is not installed: no node_modules folder from the project's up has it. Install it (npm install ${name}), or take it out of nativePlugins.`,
    );
  }
  const manifest = readPackageJson(dir);
  if (manifest === undefined) {
    throw new NativeConfigError(
      `${label}: ${name}'s package.json is not a JSON object.`,
    );
  }
  const angularLynx = manifest['angularLynx'];
  if (!isObject(angularLynx) || angularLynx['nativePlugin'] === undefined) {
    throw new NativeConfigError(
      `${label}: ${name} has no angularLynx.nativePlugin in its package.json, so it isn't an AngularLynx native plugin. A plugin package describes its native code there.`,
    );
  }
  const version = manifest['version'];
  if (typeof version !== 'string') {
    throw new NativeConfigError(
      `${label}: ${name}'s package.json has no version, which the build records the plugin by.`,
    );
  }
  const { satisfies, validRange } = semver();
  // Before the other keys, so a plugin for a later version, which may have
  // keys this one doesn't know, is refused for its version.
  const core = angularLynx['core'];
  if (typeof core !== 'string' || !core.trim() || validRange(core) === null) {
    throw new NativeConfigError(
      `${label}: ${name}'s package.json has no angularLynx.core, the range of ${PACKAGE_NAME} versions the plugin supports, e.g. "^22.3.0".`,
    );
  }
  // A prerelease of a version in the range is in it too, so a plugin
  // written for 22.x builds with 22.4.0-rc.0.
  if (!satisfies(PACKAGE_VERSION, core, { includePrerelease: true })) {
    throw new NativeConfigError(
      `${label}: ${name} ${version} supports ${PACKAGE_NAME} ${core}, and this app has ${PACKAGE_VERSION}. Install a version of ${name} that supports ${PACKAGE_VERSION}.`,
    );
  }
  for (const key of Object.keys(angularLynx)) {
    if (!MANIFEST_KEYS.includes(key)) {
      throw new NativeConfigError(
        `${label}: ${name}'s package.json has angularLynx.${key}, which ${PACKAGE_NAME} ${PACKAGE_VERSION} doesn't read. angularLynx takes ${MANIFEST_KEYS.map((key) => `"${key}"`).join(' and ')}.`,
      );
    }
  }
  const nativePlugin = angularLynx['nativePlugin'];
  const manifestLabel = `${label}: ${name}'s angularLynx.nativePlugin`;
  if (!isObject(nativePlugin)) {
    throw new NativeConfigError(
      `${manifestLabel} must be an object, with the "ios" and "android" a nativePlugins entry takes.`,
    );
  }
  for (const key of Object.keys(nativePlugin)) {
    if (!NATIVE_PLUGIN_KEYS.includes(key)) {
      throw new NativeConfigError(
        `${manifestLabel} has "${key}". It takes ${NATIVE_PLUGIN_KEYS.map((key) => `"${key}"`).join(' and ')}, as a nativePlugins entry does, with folders relative to the package's.`,
      );
    }
  }
  return {
    name: name.replace(/^@/, '').replace('/', '-'),
    dir,
    ios: readPlatform('ios', nativePlugin['ios'], dir, manifestLabel),
    android: readPlatform(
      'android',
      nativePlugin['android'],
      dir,
      manifestLabel,
    ),
    package: { name, version },
  };
};

/**
 * semver, loaded the first time a plugin from a package is read rather than
 * with this module, as pngjs is (png.ts): building for iOS, an app without
 * one loads nothing but Node's built-ins.
 */
const semver = (): typeof Semver =>
  createRequire(import.meta.url)('semver') as typeof Semver;

/**
 * The folder of the package `name` installed for the project, by its real
 * path (pnpm links packages into its store): `node_modules/<name>` in the
 * project's folder or the nearest folder above it with one, as Node looks a
 * package up. Looked up rather than resolved with `require.resolve()`,
 * which refuses `<name>/package.json` for a package whose `exports` leaves
 * it out.
 */
const findPackage = (name: string, projectRoot: string): string | undefined => {
  for (let dir = path.resolve(projectRoot); ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, 'node_modules', name);
    if (existsSync(path.join(candidate, 'package.json'))) {
      return realpathSync(candidate);
    }
    if (path.dirname(dir) === dir) return undefined;
  }
};

/**
 * A package.json in `dir`, or undefined when it isn't a JSON object.
 */
const readPackageJson = (dir: string): Record<string, unknown> | undefined => {
  try {
    const manifest: unknown = JSON.parse(
      readFileSync(path.join(dir, 'package.json'), 'utf8'),
    );
    return isObject(manifest) ? manifest : undefined;
  } catch {
    return undefined;
  }
};

/**
 * What a build of an ejected project says about `nativePlugins`, which no
 * longer applies to it: the project builds with the plugins' files and
 * registration eject wrote. A plugin from npm is checked against the
 * versions the registration file's header lists (generatedHeader), so the
 * build says when one is missing from the project, or has the native code of
 * another version than the one installed, whose JavaScript the app runs. A
 * folder of the app's own has no version, so for those it says only that
 * nativePlugins doesn't apply.
 *
 * @param platform - The platform the ejected project is for.
 * @param entries - `nativePlugins` from the builder options.
 * @param registration - The ejected project's registration file
 *   (`PlatformGenerator.pluginsFile`).
 * @param projectRoot - The Angular project's root folder.
 */
export const ejectedPluginWarnings = ({
  platform,
  entries,
  registration,
  projectRoot,
}: {
  readonly platform: PlatformName;
  readonly entries: readonly NativePluginOptions[];
  readonly registration: string;
  readonly projectRoot: string;
}): readonly string[] => {
  const folder = `${platform}/`;
  const packages = entries.filter(isPackageEntry);
  const warnings =
    packages.length < entries.length
      ? [
          `nativePlugins doesn't apply to the ejected ${folder} project: it builds with the plugins' files and registration eject wrote into it. Change those in ${folder} itself.`,
        ]
      : [];
  if (packages.length === 0) return warnings;
  const ejected = new Map(
    existsSync(registration)
      ? [...readFileSync(registration, 'utf8').matchAll(PACKAGE_LINE)].map(
          ([, name, version]) => [name, version],
        )
      : [],
  );
  const again = `move ${folder} aside, eject again (\`ng generate @blotch/angular-lynx:eject --platform ${platform}\`) and carry your changes over to the new ${folder}`;
  for (const { package: name } of packages) {
    const had = ejected.get(name);
    const installed = installedVersion(name, projectRoot);
    if (had === undefined) {
      warnings.push(
        `${name} is in nativePlugins, but the ejected ${folder} project doesn't have its native code, which eject writes in: the app is built without it. To add it, ${again}.`,
      );
    } else if (installed !== had) {
      warnings.push(
        `The ejected ${folder} project has the native code of ${name} ${had}, but ${installed === undefined ? "the package isn't installed" : `${installed} is installed`}, so the app's JavaScript and native code may not match. To bring them in step, ${again}.`,
      );
    }
  }
  return warnings;
};

/**
 * Warns of each native plugin from npm the app depends on that
 * `nativePlugins` doesn't list: the plugins are never linked by being
 * installed, so angular.json names everything that goes into the native
 * apps, and a package installed without its entry is caught here rather
 * than when its native module turns out to be missing. Only the app's own
 * `dependencies` and `devDependencies`, from the nearest package.json, as a
 * plugin a dependency brings with it is that dependency's to document.
 *
 * @param entries - `nativePlugins` from the builder options.
 * @param projectRoot - The Angular project's root folder.
 */
export const unlistedPluginWarnings = (
  entries: readonly NativePluginOptions[],
  projectRoot: string,
): readonly string[] => {
  const app = nearestPackageJson(projectRoot);
  if (app === undefined) return [];
  const listed = new Set(
    entries.filter(isPackageEntry).map((entry) => entry.package),
  );
  const dependencies = new Set(
    [app['dependencies'], app['devDependencies']].flatMap((field) =>
      isObject(field) ? Object.keys(field) : [],
    ),
  );
  return [...dependencies]
    .filter((name) => !listed.has(name) && isPluginPackage(name, projectRoot))
    .map(
      (name) =>
        `${name} is a native plugin, but nativePlugins doesn't list it, so its native code isn't in the app. To build it in, add { "package": "${name}" } to nativePlugins in angular.json.`,
    );
};

/**
 * The version of the package installed for the project, if it is.
 */
const installedVersion = (
  name: string,
  projectRoot: string,
): string | undefined => {
  const dir = NPM_PACKAGE.test(name)
    ? findPackage(name, projectRoot)
    : undefined;
  const version =
    dir === undefined ? undefined : readPackageJson(dir)?.['version'];
  return typeof version === 'string' ? version : undefined;
};

/**
 * Whether the package installed for the project is a native plugin.
 */
const isPluginPackage = (name: string, projectRoot: string): boolean => {
  const dir = findPackage(name, projectRoot);
  const angularLynx =
    dir === undefined ? undefined : readPackageJson(dir)?.['angularLynx'];
  return isObject(angularLynx) && angularLynx['nativePlugin'] !== undefined;
};

/**
 * The package.json in the project's folder or the nearest above it, which
 * lists the app's dependencies: an Angular workspace's projects share the
 * workspace's.
 */
const nearestPackageJson = (
  projectRoot: string,
): Record<string, unknown> | undefined => {
  for (let dir = path.resolve(projectRoot); ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, 'package.json'))) return readPackageJson(dir);
    if (path.dirname(dir) === dir) return undefined;
  }
};

const readPlatform = (
  platform: PlatformName,
  value: unknown,
  dir: string,
  label: string,
): ResolvedAndroidPlatform => {
  if (value === undefined) return { modules: [], elements: [] };
  const field: string = platform;
  if (!isObject(value)) {
    throw new NativeConfigError(`${label}: ${field} must be an object.`);
  }
  for (const key of Object.keys(value)) {
    if (!PLATFORM_KEYS[platform].includes(key)) {
      throw new NativeConfigError(
        `${label}: ${field} has no "${key}". It takes ${PLATFORM_KEYS[platform].map((name) => `"${name}"`).join(', ')}.`,
      );
    }
  }

  const sourceDir = readSourceDir(value['sourceDir'], platform, dir, label);
  const resDir =
    platform === 'android'
      ? readResDir(value['resDir'], sourceDir, dir, label)
      : undefined;

  const packageName = value['packageName'];
  if (
    packageName !== undefined &&
    (typeof packageName !== 'string' ||
      !JVM_PACKAGE.test(packageName) ||
      isShellPackage(packageName))
  ) {
    throw new NativeConfigError(
      `${label}: ${field}.packageName "${String(packageName)}" is not a Java package of the plugin's own, e.g. "com.example.greeter".`,
    );
  }

  const classOf = (kind: string, key: string, name: string): string => {
    if (platform === 'ios') {
      if (!SWIFT_CLASS.test(name)) {
        throw new NativeConfigError(
          `${label}: ${field}.${kind}.${key} "${name}" is not a Swift class name. Give the class's name alone, e.g. "GreeterModule": the sources are compiled into the app.`,
        );
      }
      return name;
    }
    const qualified =
      SWIFT_CLASS.test(name) && packageName !== undefined
        ? `${packageName as string}.${name}`
        : name;
    if (!JVM_CLASS.test(qualified)) {
      throw new NativeConfigError(
        `${label}: ${field}.${kind}.${key} "${name}" is not a fully qualified class name, e.g. "com.example.greeter.GreeterModule", or a class in ${field}.packageName.`,
      );
    }
    if (isShellPackage(qualified.slice(0, qualified.lastIndexOf('.')))) {
      throw new NativeConfigError(
        `${label}: ${field}.${kind}.${key} "${name}" is in the shell's package, ${SHELL_PACKAGE}. Put the plugin's classes in a package of its own.`,
      );
    }
    return qualified;
  };

  const modules = readMap(value['modules'], `${field}.modules`, label).map(
    ([name, moduleClass]) => {
      if (!MODULE_NAME.test(name)) {
        throw new NativeConfigError(
          `${label}: ${field}.modules "${name}" is not a valid module name. Use letters, digits and underscores, as a JavaScript identifier, e.g. "Greeter".`,
        );
      }
      const prefix = RESERVED_MODULE_PREFIXES.find((reserved) =>
        name.startsWith(reserved),
      );
      if (prefix !== undefined) {
        throw new NativeConfigError(
          `${label}: ${field}.modules "${name}": ${prefix} is the prefix of the shell's and Lynx's own modules. Name the module after your app or library.`,
        );
      }
      return { name, className: classOf('modules', name, moduleClass) };
    },
  );

  const elements = readMap(value['elements'], `${field}.elements`, label).map(
    ([tag, uiClass]) => {
      if (!TAG.test(tag)) {
        throw new NativeConfigError(
          `${label}: ${field}.elements "${tag}" is not a custom element's name. Use lowercase letters and digits with a hyphen, e.g. "native-switch".`,
        );
      }
      const prefix = RESERVED_TAG_PREFIXES.find((reserved) =>
        tag.startsWith(reserved),
      );
      if (RESERVED_TAGS.has(tag) || prefix !== undefined) {
        throw new NativeConfigError(
          `${label}: ${field}.elements "${tag}" ${prefix === undefined ? 'is an element Lynx, XElement or the shell has already' : `starts with ${prefix}, which Lynx's and XElement's elements do`}. Give the element a name of its own.`,
        );
      }
      return { tag, className: classOf('elements', tag, uiClass) };
    },
  );

  return {
    ...(sourceDir !== undefined && { sourceDir }),
    ...(resDir !== undefined && { resDir }),
    modules,
    elements,
  };
};

/**
 * The platform's source folder: the one `sourceDir` names, which must be a
 * folder inside the plugin, or else `ios` or `android` when it's there, as
 * Autolink's default is.
 */
const readSourceDir = (
  sourceDir: unknown,
  platform: PlatformName,
  dir: string,
  label: string,
): string | undefined => {
  if (sourceDir === undefined) {
    const fallback = path.join(dir, platform);
    return isFolder(fallback) ? fallback : undefined;
  }
  return readFolder(sourceDir, `${platform}.sourceDir`, dir, label);
};

/**
 * The Android resource folder: the one `resDir` names, or else `res` in the
 * source folder when it's there, beside the Kotlin, as the iOS catalogs are
 * beside the Swift.
 */
const readResDir = (
  resDir: unknown,
  sourceDir: string | undefined,
  dir: string,
  label: string,
): string | undefined => {
  if (resDir === undefined) {
    const fallback = sourceDir && path.join(sourceDir, 'res');
    return fallback && isFolder(fallback) ? fallback : undefined;
  }
  return readFolder(resDir, 'android.resDir', dir, label);
};

/**
 * A folder an entry names, which must be inside the plugin.
 */
const readFolder = (
  value: unknown,
  field: string,
  dir: string,
  label: string,
): string => {
  const resolved =
    typeof value === 'string' && !path.isAbsolute(value)
      ? path.resolve(dir, value)
      : undefined;
  const inside = resolved && path.relative(dir, resolved);
  if (
    !resolved ||
    !inside ||
    // By its first component, so a folder named "..shared" is inside, and
    // absolute, as Windows gives for a folder on another drive.
    path.isAbsolute(inside) ||
    inside.split(path.sep)[0] === '..' ||
    !isFolder(resolved)
  ) {
    throw new NativeConfigError(
      `${label}: ${field} "${String(value)}" is not a folder inside the plugin.`,
    );
  }
  return resolved;
};

const isFolder = (file: string): boolean =>
  existsSync(file) && statSync(file).isDirectory();

const readMap = (
  value: unknown,
  field: string,
  label: string,
): (readonly [string, string])[] => {
  if (value === undefined) return [];
  if (
    !isObject(value) ||
    !Object.values(value).every((entry) => typeof entry === 'string')
  ) {
    throw new NativeConfigError(
      `${label}: ${field} must map each name to a class name, e.g. { "Greeter": "GreeterModule" }.`,
    );
  }
  return Object.entries(value as Record<string, string>);
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isShellPackage = (name: string): boolean =>
  name === SHELL_PACKAGE || name.startsWith(`${SHELL_PACKAGE}.`);

/**
 * Every file and folder the plugins' generated code comes from, sorted:
 * everything under each plugin's folder, and for a plugin from npm, under
 * its platforms' folders alone, so its JavaScript (`dist/`) isn't read, and
 * an update to it, which changes its version, writes only the plugins
 * again. The folders too, empty ones included, as the resource checks refuse
 * a folder Android reads nothing from. What each plugin registers is in
 * angular.json or the package's package.json, which the caller hashes with
 * these.
 *
 * @param plugins - From readNativePlugins.
 */
export const pluginInputFiles = (
  plugins: readonly NativePlugin[],
): readonly ListedFile[] =>
  plugins.flatMap(({ dir, ios, android, package: from }) =>
    from === undefined
      ? listFiles(dir, { folders: true })
      : [
          ...new Set(
            [ios.sourceDir, android.sourceDir, android.resDir].filter(
              (folder) => folder !== undefined,
            ),
          ),
        ].flatMap((folder) => listFiles(folder, { folders: true })),
  );

/**
 * Copies the files under `from` to `to`, keeping their folders, but for those
 * `skip` names. Links are copied as the files they point at, so the generated
 * project holds no link into the app: file by file, from listFiles, as
 * cpSync's `dereference` follows a link only at the top of the copy and
 * copies one below it as a link.
 *
 * @param from - The folder to copy.
 * @param to - Where its files go.
 * @param skip - Whether to leave out a file, by its absolute path.
 */
const copyFiles = (
  from: string,
  to: string,
  skip: (absolute: string) => boolean = () => false,
): void => {
  for (const { relative, absolute } of listFiles(from)) {
    if (skip(absolute)) continue;
    const copy = path.join(to, relative);
    mkdirSync(path.dirname(copy), { recursive: true });
    copyFileSync(absolute, copy);
  }
};

/**
 * Copies each plugin's sources for `platform` into `<into>/<name>`, after
 * deleting what an earlier copy left there, with copyFiles. On Android, the
 * resource folder is left out, as copyPluginResources copies it.
 *
 * @param plugins - From readNativePlugins.
 * @param platform - Which half of each plugin to copy.
 * @param into - The folder, inside the generated project, the build compiles
 *   every source file under.
 */
export const copyPluginSources = (
  plugins: readonly NativePlugin[],
  platform: PlatformName,
  into: string,
): void => {
  rmSync(into, { recursive: true, force: true });
  for (const plugin of plugins) {
    const { sourceDir } = plugin[platform];
    if (!sourceDir) continue;
    // Android's resources go to a folder of their own (copyPluginResources):
    // under src/main/java, Gradle reads none of them.
    const { resDir } = plugin.android;
    copyFiles(sourceDir, path.join(into, plugin.name), (file) => {
      if (platform !== 'android' || !resDir) return false;
      const inside = path.relative(resDir, file);
      return inside !== '..' && !inside.startsWith(`..${path.sep}`);
    });
  }
};

/** A type a Swift or Objective-C file declares at its top level. */
export type SwiftType = {
  readonly name: string;
  /**
   * Declared `private` or `fileprivate`, so seen only in its file: two files
   * can each have one of a name, but not one beside a type the whole module
   * sees, which Swift calls an invalid redeclaration.
   */
  readonly fileLocal: boolean;
};

/**
 * The types a Swift or Objective-C file declares at its top level: `class`,
 * `struct`, `enum`, `protocol`, `actor` and `typealias` at the start of a
 * line, after any attributes and modifiers, and a class's primary
 * `@interface`. Swift compiles every file of the app into one module, so two
 * such types of one name fail the build, unless both are file-local. An
 * Objective-C class extension (`@interface Helper ()`) or category
 * (`@interface Helper (Extra)`) adds to a class declared elsewhere, as a
 * `.m` does to its header's, so it declares nothing.
 *
 * A name the file declares twice is one type: the file is either declaring it
 * in each branch of an `#if`, of which only one compiles, or failing in the
 * compiler on its own, which names the file.
 *
 * @param source - The file's text.
 * @param options - Whether the language's block comments nest: Swift's do,
 *   and Objective-C's, which are C's, don't.
 */
export const swiftTypes = (
  source: string,
  { nested = true }: { readonly nested?: boolean } = {},
): readonly SwiftType[] => {
  const types = new Map<string, boolean>();
  const add = (name: string, fileLocal: boolean) =>
    types.set(name, (types.get(name) ?? true) && fileLocal);
  const code = withoutCommentsAndStrings(source, { nested });
  for (const [, modifiers, name] of code.matchAll(
    /^((?:@\w+(?:\([^)]*\))?\s+|(?:public|internal|private|fileprivate|open|final)\s+)*)(?:class|struct|enum|protocol|actor|typealias)\s+([A-Za-z_]\w*)/gm,
  )) {
    add(name!, /\b(?:private|fileprivate)\s/.test(modifiers!));
  }
  for (const [, name] of code.matchAll(
    /^@interface\s+([A-Za-z_]\w*)\b(?!\s*\()/gm,
  )) {
    add(name!, false);
  }
  return [...types].map(([name, fileLocal]) => ({ name, fileLocal }));
};

/**
 * The source without its comments and string literals, each replaced by the
 * line breaks in it (and a block comment after a token by a space), so a declaration in an example in a comment or a string
 * isn't read as one, and a `/*` in a line comment or a string doesn't start
 * a block comment. A nested block comment (`nested`, as Swift's and Kotlin's
 * are) ends at the `*\/` that matches its own `/*`; Java's and C's end at the
 * first. A `"""` string runs to the next `"""`, as Swift's, Kotlin's and
 * Java's multiline strings do; a string in `"` or a character in `'` ends at
 * its unescaped quote or the end of the line, so one this misreads, such as a
 * raw string's backslash, hides no more than its line.
 *
 * @param source - The file's text.
 * @param options - Whether the language's block comments nest.
 */
const withoutCommentsAndStrings = (
  source: string,
  { nested }: { readonly nested: boolean },
): string => {
  const lineBreaks = (text: string) => text.replaceAll(/[^\n]/g, '');
  let code = '';
  let depth = 0;
  let index = 0;
  while (index < source.length) {
    if (depth > 0) {
      if (nested && source.startsWith('/*', index)) {
        depth += 1;
        index += 2;
      } else if (source.startsWith('*/', index)) {
        depth -= 1;
        index += 2;
        // A comment separates tokens, as whitespace does, so
        // `package/* note */dev.angularlynx.shell` still reads as a package.
        // One at the start of a line leaves none, as the type scan reads only
        // declarations that start their line (top-level ones).
        if (depth === 0 && code !== '' && !code.endsWith('\n')) code += ' ';
      } else {
        if (source.charAt(index) === '\n') code += '\n';
        index += 1;
      }
    } else if (source.startsWith('/*', index)) {
      depth = 1;
      index += 2;
    } else if (source.startsWith('//', index)) {
      const end = source.indexOf('\n', index);
      index = end === -1 ? source.length : end;
    } else if (source.startsWith('"""', index)) {
      const close = source.indexOf('"""', index + 3);
      const end = close === -1 ? source.length : close + 3;
      code += lineBreaks(source.slice(index, end));
      index = end;
    } else if (source.charAt(index) === '"' || source.charAt(index) === "'") {
      const quote = source.charAt(index);
      index += 1;
      while (index < source.length) {
        const char = source.charAt(index);
        if (char === '\n') break;
        index += char === '\\' ? 2 : 1;
        if (char === quote) break;
      }
    } else {
      code += source.charAt(index);
      index += 1;
    }
  }
  return code;
};

/**
 * Checks that no plugin's Swift declares a type the iOS shell or another
 * plugin declares: the app's sources are one Swift module, and Xcode's
 * "invalid redeclaration" names neither the plugin nor the fix. File-local
 * types of one name in different files pass, as they do in Swift.
 *
 * @param plugins - From readNativePlugins.
 * @param appDir - The generated project's App/ folder, with the shell's
 *   sources and not yet the plugins'.
 * @throws NativeConfigError naming the plugin's file and the type.
 */
export const checkSwiftTypes = (
  plugins: readonly NativePlugin[],
  appDir: string,
): void => {
  const declared = new Map<string, { owner: string; fileLocal: boolean }>();
  const declare = (
    { name, fileLocal }: SwiftType,
    owner: string,
  ): string | undefined => {
    const other = declared.get(name);
    if (other === undefined) {
      declared.set(name, { owner, fileLocal });
      return undefined;
    }
    return other.fileLocal && fileLocal ? undefined : other.owner;
  };
  for (const file of readdirSync(appDir)) {
    if (/\.(swift|h|m)$/.test(file)) {
      for (const type of swiftTypes(
        readFileSync(path.join(appDir, file), 'utf8'),
        { nested: file.endsWith('.swift') },
      )) {
        declare(type, 'the shell');
      }
    }
  }
  for (const plugin of plugins) {
    const { sourceDir } = plugin.ios;
    if (!sourceDir) continue;
    for (const { relative, absolute } of listFiles(sourceDir)) {
      if (!/\.(swift|h|m)$/.test(relative)) continue;
      const file = path.posix.join(plugin.name, relative);
      for (const type of swiftTypes(readFileSync(absolute, 'utf8'), {
        nested: relative.endsWith('.swift'),
      })) {
        const other = declare(type, `the plugin file ${file}`);
        if (other !== undefined) {
          throw new NativeConfigError(
            `The native plugin file ${file} declares ${type.name}, which ${other} declares too, and the app's Swift is one module. Give the plugin's types a prefix of its own, e.g. ${pascal(plugin.name)}${type.name}.`,
          );
        }
      }
    }
  }
};

/**
 * Checks that no two Swift files of the app, the shell's and the plugins',
 * have one name: the compiler takes a file name once in a module ("filename
 * used twice"), wherever the files are, and, with names that differ only in
 * capitals, writes their objects over each other on a Mac's disk. Objective-C
 * files may share a name, as Xcode gives each object a name of its own.
 *
 * @param plugins - From readNativePlugins.
 * @param appDir - The generated project's App/ folder, with the shell's
 *   sources at its top.
 * @throws NativeConfigError naming the plugin's file and the other.
 */
export const checkSwiftFileNames = (
  plugins: readonly NativePlugin[],
  appDir: string,
): void => {
  // Each file name, in lowercase, to the file and whether it's the shell's.
  const named = new Map<string, { file: string; shell: boolean }>();
  for (const file of readdirSync(appDir)) {
    if (file.endsWith('.swift')) {
      named.set(file.toLowerCase(), { file: `App/${file}`, shell: true });
    }
  }
  for (const plugin of plugins) {
    const { sourceDir } = plugin.ios;
    if (!sourceDir) continue;
    for (const { relative } of listFiles(sourceDir)) {
      if (!relative.endsWith('.swift')) continue;
      const file = path.posix.join(plugin.name, relative);
      const base = path.posix.basename(relative);
      const other = named.get(base.toLowerCase());
      if (other !== undefined) {
        const rename = `${pascal(plugin.name)}${base.charAt(0).toUpperCase()}${base.slice(1)}`;
        throw new NativeConfigError(
          other.shell
            ? `The native plugin file ${file} has the name of the shell's ${other.file}, which Swift takes once in the app's module. Rename it, e.g. to ${rename}.`
            : `The native plugin files ${other.file} and ${file} have one name (capitals aside), which Swift takes once in the app's module. Rename one, e.g. to ${rename}.`,
        );
      }
      named.set(base.toLowerCase(), { file, shell: false });
    }
  }
};

/**
 * Checks that no plugin's Kotlin or Java is in the Android shell's package,
 * where a class of the same name as one of the shell's would fail the build.
 *
 * @param plugins - From readNativePlugins.
 * @throws NativeConfigError naming the plugin's file.
 */
export const checkJvmPackages = (plugins: readonly NativePlugin[]): void => {
  for (const plugin of plugins) {
    const { sourceDir } = plugin.android;
    if (!sourceDir) continue;
    for (const { relative, absolute } of listFiles(sourceDir)) {
      if (!/\.(kt|java)$/.test(relative)) continue;
      // Kotlin's block comments nest, as Swift's do; Java's end at the
      // first */. Space may surround the dots, as a comment the scanner
      // reads as a space leaves there.
      const declared = /^\s*package\s+(\w+(?:\s*\.\s*\w+)*)/m
        .exec(
          withoutCommentsAndStrings(readFileSync(absolute, 'utf8'), {
            nested: relative.endsWith('.kt'),
          }),
        )?.[1]
        ?.replaceAll(/\s/g, '');
      if (declared !== undefined && isShellPackage(declared)) {
        throw new NativeConfigError(
          `The native plugin file ${path.posix.join(plugin.name, relative)} is in the shell's package, ${SHELL_PACKAGE}. Put the plugin's classes in a package of its own.`,
        );
      }
    }
  }
};

/** A resource a plugin or the shell defines, as `R` names it. */
export type AndroidResource = {
  /** `R`'s inner class: `color`, `style`, `drawable`, … */
  readonly type: string;
  /** `R`'s field, with a style's dots as underscores (`R.style.Theme_App`). */
  readonly name: string;
  /** The file that defines it, as messages name it. */
  readonly file: string;
};

/**
 * The folders Android reads resources from, before any qualifier
 * (`values-night`, `drawable-hdpi`). A folder of any other name is skipped
 * by Gradle without a word.
 */
const ANDROID_RESOURCE_FOLDERS: ReadonlySet<string> = new Set([
  'anim',
  'animator',
  'color',
  'drawable',
  'font',
  'interpolator',
  'layout',
  'menu',
  'mipmap',
  'navigation',
  'raw',
  'transition',
  'values',
  'xml',
]);

/** The values elements whose `R` class has another name than the element's. */
const VALUE_TYPES: Readonly<Record<string, string>> = {
  'declare-styleable': 'styleable',
  'string-array': 'array',
  'integer-array': 'array',
};

/**
 * Values elements that define no resource of their own, and ids, which
 * Android merges rather than refuses: two layouts that both say `@+id/title`
 * share one.
 */
const NOT_DEFINED: ReadonlySet<string> = new Set([
  'eat-comment',
  'skip',
  'public',
  'public-group',
  'staging-public-group',
  'overlayable',
  'id',
]);

/**
 * Every resource in an Android resource folder, as Gradle's merger and
 * `R` see them: a file's by its folder's type and its name before the
 * first dot (`drawable-hdpi/photo.9.png` is `drawable/photo`), and each
 * value in a values file by its element. What Gradle would skip or refuse is
 * refused here, with the file's name.
 *
 * @param resDir - The resource folder, laid out as `src/main/res`.
 * @param label - The folder as messages name it.
 * @throws NativeConfigError for a file or folder Android reads no
 *   resources from.
 */
export const androidResources = (
  resDir: string,
  label: string,
): readonly AndroidResource[] =>
  mergedEntries(resDir).flatMap((folderName) => {
    const folder = path.join(resDir, folderName);
    const folderLabel = path.posix.join(label, folderName);
    if (!isFolder(folder)) {
      throw new NativeConfigError(
        `${folderLabel} is not in a resource folder, such as values/ or drawable/.`,
      );
    }
    const type = folderName.split('-')[0]!;
    if (!ANDROID_RESOURCE_FOLDERS.has(type)) {
      throw new NativeConfigError(
        `${folderLabel} is not a folder Android reads resources from, such as values/, values-night/, drawable/ or font/.`,
      );
    }
    return mergedEntries(folder).flatMap((fileName) => {
      const file = path.join(folder, fileName);
      const fileLabel = path.posix.join(folderLabel, fileName);
      if (isFolder(file)) {
        throw new NativeConfigError(
          `${fileLabel}: Android reads no folders inside a resource folder. Put its files in ${type}/ itself.`,
        );
      }
      if (type !== 'values') {
        const name = fileName.split('.')[0]!;
        // As Android's resource compiler requires, since R names the file by
        // it: rejected here rather than by Gradle.
        if (!/^[a-z_][a-z0-9_]*$/.test(name)) {
          throw new NativeConfigError(
            `${fileLabel}: a resource file is named in lowercase a-z, 0-9 and _, starting with a letter or _, e.g. badge.xml.`,
          );
        }
        return [{ type, name, file: fileLabel }];
      }
      if (!fileName.endsWith('.xml')) {
        throw new NativeConfigError(
          `${fileLabel}: a values folder holds XML files.`,
        );
      }
      return valueResources(readFileSync(file, 'utf8'), fileLabel);
    });
  });

/**
 * A folder's entries, sorted, without the hidden ones (`.DS_Store`), which
 * Gradle skips too.
 */
/**
 * A resource folder's entries that Gradle's resource merger reads: without
 * those its default filter skips, `!.svn:!.git:!.ds_store:!*.scc:.*:<dir>_*:
 * !CVS:!thumbs.db:!picasa.ini:!*~` (`PatternBasedFileFilter`), whatever their
 * capitals, such as the `Thumbs.db` Windows leaves beside images.
 */
const mergedEntries = (dir: string): readonly string[] =>
  visibleEntries(dir).filter(
    (name) =>
      !/\.scc$|~$|^(?:cvs|thumbs\.db|picasa\.ini)$/i.test(name) &&
      !(name.startsWith('_') && isFolder(path.join(dir, name))),
  );

const visibleEntries = (dir: string): readonly string[] =>
  readdirSync(dir)
    .filter((name) => !name.startsWith('.'))
    .sort((a, b) => a.localeCompare(b));

/**
 * The resources a values file defines: each element of `<resources>`, and
 * each attribute a `<declare-styleable>` declares with its format or its
 * `<enum>` or `<flag>` values. One with neither, `<attr name="tone"/>` or
 * `<attr name="tone"></attr>`, is a use of an attribute defined elsewhere,
 * as Android's resource compiler reads it. A style's items, an array's and
 * a plural's are not resources, so only those depths count. Comments, CDATA
 * and the XML declaration are taken out first, as they may hold anything.
 */
const valueResources = (
  xml: string,
  file: string,
): readonly AndroidResource[] => {
  const text = xml.replace(
    /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>/g,
    '',
  );
  const found: AndroidResource[] = [];
  const open: string[] = [];
  // The open styleable attribute with no format, until a value of its own
  // shows that it declares the attribute; its closing tag ends it.
  let undeclared: AndroidResource | undefined;
  for (const [, closing, tag, attributes, selfClosing] of text.matchAll(
    /<(\/?)([A-Za-z][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g,
  )) {
    if (closing) {
      open.pop();
      undeclared = undefined;
      continue;
    }
    const depth = open.length;
    if (!selfClosing) open.push(tag!);
    if (undeclared !== undefined && (tag === 'enum' || tag === 'flag')) {
      found.push(undeclared);
      undeclared = undefined;
      continue;
    }
    // Each attribute whole, from the first, so a value that holds
    // `name="…"` is read as the value it is.
    const values = new Map(
      [
        ...attributes!.matchAll(
          /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
        ),
      ].map(([, key, double, single]) => [key!, double ?? single!]),
    );
    const attribute = (name: string): string | undefined => values.get(name);
    const styleableAttr =
      depth === 2 && open[1] === 'declare-styleable' && tag === 'attr';
    const type =
      depth === 1
        ? tag === 'item'
          ? attribute('type')
          : (VALUE_TYPES[tag!] ?? tag)
        : styleableAttr
          ? 'attr'
          : undefined;
    const name = attribute('name');
    // A name with a package (`android:text`) is that package's resource.
    if (
      type === undefined ||
      NOT_DEFINED.has(type) ||
      name === undefined ||
      name.includes(':')
    ) {
      continue;
    }
    const resource = { type, name: name.replace(/[.-]/g, '_'), file };
    if (!styleableAttr || attribute('format') !== undefined) {
      found.push(resource);
    } else if (!selfClosing) {
      undeclared = resource;
    }
  }
  return found;
};

/**
 * Checks that no plugin's Android resources define one the shell or another
 * plugin defines. Gradle merges every resource folder of the app into one
 * `R`, so the same name would fail the build as a duplicate, or, across
 * qualifiers (`values` and `values-night`), quietly give the app one
 * plugin's resource in the other's place. A plugin may define a resource
 * again under its own qualifiers, which is how it has a night color.
 *
 * @param plugins - From readNativePlugins.
 * @param appDir - The generated project's `app/` folder, with the shell's
 *   resources (`src/main/res`, `src/debug/res`) and the `resValue`s in its
 *   `build.gradle.kts`.
 * @throws NativeConfigError naming the plugin's file and the resource.
 */
export const checkAndroidResources = (
  plugins: readonly NativePlugin[],
  appDir: string,
): void => {
  const defined = new Map<
    string,
    { readonly owner: string; readonly by: string }
  >();
  const key = ({ type, name }: AndroidResource) => `${type}/${name}`;
  for (const set of ['main', 'debug', 'release']) {
    const res = path.join(appDir, 'src', set, 'res');
    if (!isFolder(res)) continue;
    for (const resource of androidResources(res, `src/${set}/res`)) {
      defined.set(key(resource), {
        owner: '',
        by: `the shell defines too (${resource.file})`,
      });
    }
  }
  const gradle = path.join(appDir, 'build.gradle.kts');
  if (existsSync(gradle)) {
    for (const [, type, name] of readFileSync(gradle, 'utf8').matchAll(
      /resValue\(\s*"(\w+)",\s*"(\w+)"/g,
    )) {
      defined.set(`${type}/${name}`, {
        owner: '',
        by: 'the shell defines too (build.gradle.kts)',
      });
    }
  }
  for (const plugin of plugins) {
    const { resDir } = plugin.android;
    if (!resDir) continue;
    const label = path.posix.join(
      plugin.name,
      path.relative(plugin.dir, resDir).split(path.sep).join('/'),
    );
    for (const resource of androidResources(resDir, label)) {
      const other = defined.get(key(resource));
      if (other === undefined) {
        defined.set(key(resource), {
          owner: plugin.name,
          by: `the plugin file ${resource.file} defines too`,
        });
      } else if (other.owner !== plugin.name) {
        throw new NativeConfigError(
          `The native plugin file ${resource.file} defines the ${resource.type} ${resource.name}, which ${other.by}, and an app has one R. Give the plugin's resources a prefix of its own, e.g. ${plugin.name.replace(/[^A-Za-z0-9]+/g, '_')}_${resource.name}.`,
        );
      }
    }
  }
};

/**
 * Copies each plugin's Android resource folder to `<into>/<name>`, after
 * deleting what an earlier copy left there. Each is a resource folder of the
 * app module of its own (the template's `build.gradle.kts` adds every folder
 * in `into`), so a plugin's `values/colors.xml` sits beside the shell's file
 * of that name rather than over it. Links are copied as the files they
 * point at, with copyFiles.
 *
 * @param plugins - From readNativePlugins and checkAndroidResources.
 * @param into - The folder, inside the generated project, Gradle reads the
 *   plugins' resource folders from.
 */
export const copyPluginResources = (
  plugins: readonly NativePlugin[],
  into: string,
): void => {
  rmSync(into, { recursive: true, force: true });
  for (const plugin of plugins) {
    const { resDir } = plugin.android;
    if (resDir) copyFiles(resDir, path.join(into, plugin.name));
  }
};

/** The source files Xcode compiles rather than copies into the app. */
const IOS_SOURCE = /\.(swift|m|mm|c|cc|cpp|cxx|h|hh|hpp|metal)$/;

/**
 * Checks that no plugin's iOS resources take a name the shell's or another
 * plugin's have. App/ is a synchronized folder, so Xcode builds whatever the
 * plugins' folders hold: their asset catalogs (`.xcassets`) are compiled
 * with the shell's into the app's one `Assets.car`, where two assets of a
 * name leave one, with only a warning; and every other file that isn't a
 * source (a font, a JSON file, a `.lproj` folder's strings) is copied to the
 * top of the app, out of its folders, where two files of a name, or one
 * of the name of a file Xcode writes there (`Assets.car`, `PkgInfo`), fail
 * the build with "Multiple commands produce".
 *
 * @param plugins - From readNativePlugins.
 * @param appDir - The generated project's App/ folder. Only its own catalogs
 *   and files are the shell's: a copy of the plugins may be in App/Plugins.
 * @throws NativeConfigError naming the plugin's file and the name.
 */
export const checkIosResources = (
  plugins: readonly NativePlugin[],
  appDir: string,
): void => {
  const assets = new Map<
    string,
    { readonly owner: string; readonly by: string }
  >();
  // Each name at the top of the app, in lowercase as a Mac's case-insensitive
  // volume compares them, to what has it, and for a `.bundle` the folder it's
  // copied from: a bundle's files share its name.
  const files = new Map<
    string,
    { readonly by: string; readonly root?: string }
  >();
  // Each strings table by name, in lowercase, to whether it's a string
  // catalog (`.xcstrings`) and what has it: Xcode refuses a catalog beside
  // `.strings` or `.stringsdict` tables of the same name, in any language.
  const tables = new Map<
    string,
    { readonly catalog: boolean; readonly by: string }
  >();
  // What Xcode writes at the top of every app, beside the copied files:
  // the catalogs compiled into one, and the bundle's type and creator.
  files.set('assets.car', { by: "the app's compiled asset catalog" });
  files.set('pkginfo', { by: 'the PkgInfo Xcode writes for the app' });
  for (const name of visibleEntries(appDir)) {
    const file = path.join(appDir, name);
    if (name.endsWith('.xcassets')) {
      for (const asset of catalogAssets(file, name)) {
        assets.set(asset.name, {
          owner: '',
          by: `the shell names too (${asset.file})`,
        });
      }
    } else if (name === 'Info.plist') {
      // The target leaves it out of its resources (membershipExceptions),
      // and processes it into the app's own Info.plist, which a plugin's
      // file of the name would be copied over: "Multiple commands produce".
      files.set(name.toLowerCase(), { by: "the shell's App/Info.plist" });
    } else if (!isFolder(file) && !IOS_SOURCE.test(name)) {
      files.set(name.toLowerCase(), { by: `the shell file ${name}` });
    }
  }
  for (const plugin of plugins) {
    const { sourceDir } = plugin.ios;
    if (!sourceDir) continue;
    const label = path.posix.join(
      plugin.name,
      path.relative(plugin.dir, sourceDir).split(path.sep).join('/'),
    );
    const catalogs = new Set<string>();
    for (const { relative } of listFiles(sourceDir)) {
      const parts = relative.split('/');
      const bundle = parts.findIndex((part) => part.endsWith('.bundle'));
      const catalog = parts.findIndex((part) => part.endsWith('.xcassets'));
      // A catalog inside a `.bundle` is part of the bundle, which Xcode
      // copies whole without compiling it, so its assets aren't the app's:
      // it counts only as the bundle's name at the top of the app.
      if (catalog !== -1 && (bundle === -1 || catalog < bundle)) {
        catalogs.add(parts.slice(0, catalog + 1).join('/'));
        continue;
      }
      const name = bundledName(parts);
      if (name === undefined) continue;
      const file = path.posix.join(label, relative);
      const root =
        bundle === -1
          ? undefined
          : path.posix.join(plugin.name, ...parts.slice(0, bundle + 1));
      const table = /^(.+)\.(xcstrings|strings|stringsdict)$/.exec(
        parts.at(-1)!,
      );
      if (bundle === -1 && table !== null) {
        const catalog = table[2] === 'xcstrings';
        const named = tables.get(table[1]!.toLowerCase());
        if (named === undefined) {
          tables.set(table[1]!.toLowerCase(), {
            catalog,
            by: `the plugin file ${file}`,
          });
        } else if (named.catalog !== catalog) {
          throw new NativeConfigError(
            `The native plugin file ${file} and ${named.by} are a string catalog and a strings table both named ${table[1]}, which Xcode refuses in one app: give the plugin's table a name of its own.`,
          );
        }
      }
      const other = files.get(name.toLowerCase());
      if (other === undefined) {
        files.set(name.toLowerCase(), {
          by: `the plugin file ${file}`,
          ...(root !== undefined && { root }),
        });
      } else if (root === undefined || other.root !== root) {
        throw new NativeConfigError(
          `The native plugin file ${file} is copied into the app as ${name}, as ${other.by} is. Xcode copies a plugin's resources to the top of the app, out of their folders: give the file a name of its own.`,
        );
      }
    }
    for (const catalog of catalogs) {
      for (const asset of catalogAssets(
        path.join(sourceDir, catalog),
        path.posix.join(label, catalog),
      )) {
        const other = assets.get(asset.name);
        if (other !== undefined) {
          throw new NativeConfigError(
            `The native plugin file ${asset.file} names the asset ${asset.name}, which ${other.by}. The app compiles every catalog into one, where Xcode keeps one of the two and only warns: give the plugin's assets a prefix of its own, e.g. ${pascal(plugin.name)}${asset.name}.`,
          );
        }
        assets.set(asset.name, {
          owner: plugin.name,
          by: `the plugin file ${asset.file} names too`,
        });
      }
    }
  }
};

/**
 * What a file in a plugin's iOS folder is called at the top of the app, or
 * undefined for a source file or a hidden one: its name alone, a
 * `.lproj` folder's file inside that folder, the whole of a `.bundle`, and
 * an Interface Builder file under its compiled name.
 */
const bundledName = (parts: readonly string[]): string | undefined => {
  const name = parts.at(-1)!;
  if (parts.some((part) => part.startsWith('.')) || IOS_SOURCE.test(name)) {
    return undefined;
  }
  const bundle = parts.find((part) => part.endsWith('.bundle'));
  if (bundle !== undefined) return bundle;
  const compiled = name
    .replace(/\.storyboard$/, '.storyboardc')
    .replace(/\.xib$/, '.nib');
  const localized = parts.findLast((part) => part.endsWith('.lproj'));
  return localized === undefined ? compiled : `${localized}/${compiled}`;
};

/**
 * The assets an asset catalog holds, by the name an app loads them with
 * (`UIColor(named:)`, `UIImage(named:)`): each folder with an asset type's
 * extension (`.colorset`, `.imageset`, `.dataset`, …), and a sprite atlas's
 * image sets, after the names of the folders above it that provide a
 * namespace.
 */
const catalogAssets = (
  dir: string,
  label: string,
  namespace = '',
): readonly { readonly name: string; readonly file: string }[] =>
  visibleEntries(dir).flatMap((entry) => {
    const folder = path.join(dir, entry);
    if (!isFolder(folder)) return [];
    const file = path.posix.join(label, entry);
    const extension = path.extname(entry);
    if (extension === '.spriteatlas') {
      // An atlas is an asset of its own, and holds image sets an app loads
      // by name, after the atlas's if it provides a namespace.
      const name = entry.slice(0, -extension.length);
      return [
        { name: namespace + name, file },
        ...catalogAssets(
          folder,
          file,
          providesNamespace(folder) ? `${namespace}${name}/` : namespace,
        ),
      ];
    }
    if (extension !== '') {
      return [{ name: namespace + entry.slice(0, -extension.length), file }];
    }
    return catalogAssets(
      folder,
      file,
      providesNamespace(folder) ? `${namespace}${entry}/` : namespace,
    );
  });

/**
 * Whether a catalog's folder puts its name before its assets'.
 */
const providesNamespace = (folder: string): boolean => {
  const contents = path.join(folder, 'Contents.json');
  if (!existsSync(contents)) return false;
  try {
    const json: unknown = JSON.parse(readFileSync(contents, 'utf8'));
    return (
      isObject(json) &&
      isObject(json['properties']) &&
      json['properties']['provides-namespace'] === true
    );
  } catch {
    // actool reports a broken Contents.json itself, with the folder's name.
    return false;
  }
};

/**
 * `greeter-kit` → `GreeterKit`, for a suggested type prefix.
 */
const pascal = (name: string): string =>
  name
    .split(/[^A-Za-z0-9]+/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');

/**
 * The comment the registration files start with. In a generated project they
 * are written again on every build; eject writes them once, after which
 * they're the user's, as the rest of the ejected project is. It lists the
 * plugins from npm by their versions, one {@link PACKAGE_LINE} each, which a
 * build of an ejected project compares with those installed
 * (ejectedPluginWarnings).
 */
const generatedHeader = (
  comment: string,
  plugins: readonly NativePlugin[],
): readonly string[] => {
  const packages = plugins.flatMap(({ package: from }) => from ?? []);
  return [
    "Written by @blotch/angular-lynx-native from the plugins angular.json's",
    '`nativePlugins` lists: a generated project gets a new copy on every',
    'build, so change the plugins rather than this file. In an ejected',
    'project it is yours, and `nativePlugins` no longer applies.',
    ...(packages.length === 0
      ? []
      : [
          '',
          'The plugins from npm packages, by the versions whose native code',
          'this project has:',
          ...packages.map(
            ({ name, version }) => `${PACKAGE_LINE_PREFIX} ${name} ${version}`,
          ),
        ]),
  ].map((line) => (line ? `${comment} ${line}` : comment));
};

/** How the registration files' header lists a plugin from npm. */
const PACKAGE_LINE_PREFIX = 'Plugin package';

/**
 * A line of the header listing a plugin from npm, `// Plugin package
 * @example/greeter 1.2.0`, which a package's name and version, having no
 * spaces, end.
 */
const PACKAGE_LINE = new RegExp(
  `^// ${PACKAGE_LINE_PREFIX} (\\S+) (\\S+)$`,
  'gm',
);

/**
 * App/AngularLynxPlugins.swift: registers the plugins' modules and elements
 * with the LynxView's config, which LynxViewController calls before it
 * builds the view, after the shell's own. Per view rather than in
 * LynxComponentRegistry, as Android's are with the LynxViewBuilder.
 *
 * A module's param is an `AngularLynxPluginHost`, which holds the view
 * controller weakly: Lynx keeps a module's param for as long as the config
 * (`LynxModuleWrapper.param` is strong), and the controller keeps the config
 * through its LynxView, so the controller itself would never be freed.
 *
 * @param plugins - From readNativePlugins.
 */
export const iosPluginsSwift = (plugins: readonly NativePlugin[]): string => {
  const lines = plugins.flatMap(({ ios }) => [
    ...ios.modules.map(
      ({ name, className }) =>
        `    config.register(${swiftName(className)}.self, withName: ${JSON.stringify(name)}, param: pluginHost)`,
    ),
    ...ios.elements.map(
      ({ tag, className }) =>
        `    config.registerUI(${swiftName(className)}.self, withName: ${JSON.stringify(tag)})`,
    ),
  ]);
  const hasModules = plugins.some(({ ios }) => ios.modules.length > 0);
  const signature =
    '  static func register(in config: LynxConfig, host: UIViewController)';
  return [
    ...generatedHeader('//', plugins),
    'import Lynx',
    'import UIKit',
    '',
    "/// The app's native plugins' modules and elements.",
    'enum AngularLynxPlugins {',
    ...(lines.length === 0
      ? [`${signature} {}`]
      : [
          `${signature} {`,
          ...(hasModules
            ? ['    let pluginHost = AngularLynxPluginHost(host)']
            : []),
          ...lines,
          '  }',
        ]),
    '}',
    '',
    "/// A plugin module's param: the view controller showing the app, for a",
    '/// module that presents a screen of its own. Weak, as Lynx keeps the',
    '/// param as long as the config, which the controller keeps.',
    'final class AngularLynxPluginHost: NSObject {',
    '  weak var viewController: UIViewController?',
    '',
    '  init(_ viewController: UIViewController) {',
    '    self.viewController = viewController',
    '  }',
    '}',
    '',
  ].join('\n');
};

/**
 * AngularLynxPlugins.kt: registers the plugins' modules and elements with
 * the LynxViewBuilder MainActivity builds its LynxView with, after the
 * shell's own. A module gets the activity as its param, as the shell's own
 * modules that need one do.
 *
 * @param plugins - From readNativePlugins.
 */
export const androidPluginsKotlin = (
  plugins: readonly NativePlugin[],
): string => {
  const modules = plugins.flatMap(({ android }) =>
    android.modules.map(
      ({ name, className }) =>
        `        builder.registerModule(${kotlinString(name)}, ${kotlinName(className)}::class.java, activity)`,
    ),
  );
  const elements = plugins.flatMap(({ android }) =>
    android.elements.map(({ tag, className }) =>
      [
        `        builder.addBehavior(object : Behavior(${kotlinString(tag)}) {`,
        '            override fun createUI(context: LynxContext): LynxUI<*> =',
        `                ${kotlinName(className)}(context)`,
        '        })',
      ].join('\n'),
    ),
  );
  const signature =
    '    fun register(builder: LynxViewBuilder, activity: ComponentActivity)';
  const body = [...modules, ...elements];
  return [
    ...generatedHeader('//', plugins),
    'package dev.angularlynx.shell',
    '',
    'import androidx.activity.ComponentActivity',
    'import com.lynx.tasm.LynxViewBuilder',
    // Only with an element, so a project without one has no unused imports.
    ...(elements.length === 0
      ? []
      : [
          'import com.lynx.tasm.behavior.Behavior',
          'import com.lynx.tasm.behavior.LynxContext',
          'import com.lynx.tasm.behavior.ui.LynxUI',
        ]),
    '',
    "/** The app's native plugins' modules and elements. */",
    'internal object AngularLynxPlugins {',
    ...(body.length === 0
      ? [`${signature} {}`]
      : [`${signature} {`, ...body, '    }']),
    '}',
    '',
  ].join('\n');
};

/**
 * Swift's keywords that can't be an identifier unless it's in backticks: the
 * ones the language reference lists for declarations, statements, and
 * expressions and types
 * (https://docs.swift.org/swift-book/documentation/the-swift-programming-language/lexicalstructure/#Keywords-and-Punctuation).
 */
const SWIFT_KEYWORDS: ReadonlySet<string> = new Set([
  'associatedtype',
  'borrowing',
  'class',
  'consuming',
  'deinit',
  'enum',
  'extension',
  'fileprivate',
  'func',
  'import',
  'init',
  'inout',
  'internal',
  'let',
  'nonisolated',
  'open',
  'operator',
  'precedencegroup',
  'private',
  'protocol',
  'public',
  'rethrows',
  'static',
  'struct',
  'subscript',
  'typealias',
  'var',
  'break',
  'case',
  'catch',
  'continue',
  'default',
  'defer',
  'do',
  'else',
  'fallthrough',
  'for',
  'guard',
  'if',
  'in',
  'repeat',
  'return',
  'throw',
  'switch',
  'where',
  'while',
  'Any',
  'as',
  'await',
  'false',
  'is',
  'nil',
  'self',
  'Self',
  'super',
  'throws',
  'true',
  'try',
]);

/**
 * A Swift class name as source spells it, in backticks when it's a keyword,
 * as its declaration must be: `switch` → `` `switch` ``.
 */
const swiftName = (name: string): string =>
  SWIFT_KEYWORDS.has(name) ? `\`${name}\`` : name;

/**
 * Kotlin's hard keywords, which can't be an identifier, even a part of a
 * qualified name, unless it's in backticks
 * (https://kotlinlang.org/docs/keyword-reference.html). A Java package can
 * have the ones Java doesn't reserve, such as `in`, `is`, `fun`, `object` and
 * `when`.
 */
const KOTLIN_HARD_KEYWORDS: ReadonlySet<string> = new Set([
  'as',
  'break',
  'class',
  'continue',
  'do',
  'else',
  'false',
  'for',
  'fun',
  'if',
  'in',
  'interface',
  'is',
  'null',
  'object',
  'package',
  'return',
  'super',
  'this',
  'throw',
  'true',
  'try',
  'typealias',
  'typeof',
  'val',
  'var',
  'when',
  'while',
]);

/**
 * A qualified JVM class name as Kotlin source spells it, with the parts that
 * are hard keywords in backticks: `com.example.in.Greeter` →
 * ``com.example.`in`.Greeter``.
 */
const kotlinName = (qualified: string): string =>
  qualified
    .split('.')
    .map((part) => (KOTLIN_HARD_KEYWORDS.has(part) ? `\`${part}\`` : part))
    .join('.');

/**
 * A Kotlin string literal, without templates.
 */
const kotlinString = (text: string): string =>
  JSON.stringify(text).replace(/\$/g, '\\$');
