import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { NativeConfigError, type NativePluginOptions } from './options.ts';
import { PACKAGE_NAME, PACKAGE_VERSION } from './package-version.ts';
import {
  LEGACY_PLUGIN_MANIFEST,
  RESERVED_TAGS,
  androidPluginsKotlin,
  androidResources,
  checkAndroidResources,
  checkIosResources,
  checkJvmPackages,
  checkSwiftFileNames,
  checkSwiftTypes,
  copyPluginResources,
  copyPluginSources,
  ejectedPluginWarnings,
  iosPluginsSwift,
  pluginInputFiles,
  readNativePlugins,
  swiftTypes,
  unlistedPluginWarnings,
} from './plugins.ts';

let root: string;

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'angular-lynx-plugins-'));
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

/**
 * Each plugin folder's nativePlugins entry, as plugin() wrote it.
 */
let entries: Map<string, NativePluginOptions>;

beforeEach(() => {
  entries = new Map();
});

/**
 * Writes a plugin folder under the project root, and the nativePlugins entry
 * read() gives for it: `description` beside its path.
 */
const plugin = (
  folder: string,
  description: object,
  files: Record<string, string> = {},
) => {
  const dir = path.join(root, folder);
  mkdirSync(dir, { recursive: true });
  for (const [file, contents] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), contents);
  }
  entries.set(folder, { path: folder, ...description });
};

/**
 * An entry with one platform, for the cases about one key.
 */
const only = (platform: 'ios' | 'android', value: unknown) => ({
  [platform]: value,
});

const GREETER = {
  ios: {
    sourceDir: 'ios',
    modules: { Greeter: 'GreeterModule' },
    elements: { 'native-switch': 'NativeSwitch' },
  },
  android: {
    packageName: 'com.example.greeter',
    sourceDir: 'android',
    modules: { Greeter: 'GreeterModule' },
    elements: { 'native-switch': 'com.example.other.NativeSwitch' },
  },
};

const greeterFiles = {
  'ios/GreeterModule.swift': 'final class GreeterModule {}',
  'android/GreeterModule.kt':
    'package com.example.greeter\nclass GreeterModule',
};

/**
 * Reads the plugins in these folders, by the entries plugin() wrote.
 */
const read = (...folders: string[]) =>
  readNativePlugins(
    folders.map((folder) => entries.get(folder) ?? { path: folder }),
    root,
  );

describe('readNativePlugins', () => {
  it('reads nothing when the app lists no plugins', () => {
    expect(readNativePlugins([], root)).toEqual([]);
  });

  it("reads a plugin folder, with each platform resolved as Autolink's keys say", () => {
    plugin('native/greeter', GREETER, greeterFiles);
    expect(read('native/greeter')).toEqual([
      {
        name: 'greeter',
        dir: path.join(root, 'native/greeter'),
        ios: {
          sourceDir: path.join(root, 'native/greeter/ios'),
          modules: [{ name: 'Greeter', className: 'GreeterModule' }],
          elements: [{ tag: 'native-switch', className: 'NativeSwitch' }],
        },
        android: {
          sourceDir: path.join(root, 'native/greeter/android'),
          // A class without a package is in packageName's.
          modules: [
            {
              name: 'Greeter',
              className: 'com.example.greeter.GreeterModule',
            },
          ],
          elements: [
            {
              tag: 'native-switch',
              className: 'com.example.other.NativeSwitch',
            },
          ],
        },
      },
    ]);
  });

  it('takes ios/ and android/ as the source folders when the entry names none', () => {
    plugin('native/defaults', { ios: {}, android: {} }, { 'ios/A.swift': '' });
    const [defaults] = read('native/defaults');
    expect(defaults!.ios.sourceDir).toBe(
      path.join(root, 'native/defaults/ios'),
    );
    // No android/ folder: nothing to copy.
    expect(defaults!.android).toEqual({ modules: [], elements: [] });
  });

  it('gives a platform the plugin leaves out nothing to add', () => {
    plugin('native/ios-only', only('ios', { modules: { Only: 'OnlyModule' } }));
    const [ios] = read('native/ios-only');
    expect(ios!.android).toEqual({ modules: [], elements: [] });
    expect(ios!.ios.modules).toEqual([
      { name: 'Only', className: 'OnlyModule' },
    ]);
    plugin('native/path-only', {});
    expect(read('native/path-only')[0]!.ios).toEqual({
      modules: [],
      elements: [],
    });
  });

  it('says which entry names no folder', () => {
    expect(() => read('native/missing')).toThrow(
      new NativeConfigError(
        'nativePlugins entry "native/missing" is not a folder. path is the plugin\'s folder, relative to the project root, e.g. "native/greeter".',
      ),
    );
    writeFileSync(path.join(root, 'file'), '');
    expect(() => read('file')).toThrow(/"file" is not a folder/);
  });

  it(`refuses a folder that still has an ${LEGACY_PLUGIN_MANIFEST}, which is no longer read`, () => {
    plugin('native/greeter', GREETER, {
      ...greeterFiles,
      [LEGACY_PLUGIN_MANIFEST]: JSON.stringify({ platforms: GREETER }),
    });
    expect(() => read('native/greeter')).toThrow(
      new NativeConfigError(
        `nativePlugins entry "native/greeter" has an ${LEGACY_PLUGIN_MANIFEST}, which is no longer read: a plugin is described in angular.json. Move the "ios" and "android" its "platforms" holds into this entry, beside "path", and delete the file.`,
      ),
    );
  });

  it.each(['.', 'native/..', '..'])(
    'rejects %s, the project folder or one around it',
    (entry) => {
      plugin('.', only('ios', {}));
      expect(() => read(entry)).toThrow(
        `nativePlugins entry "${entry}" is the project's folder or one it is in. A native plugin is a folder of its own, e.g. "native/greeter": the project's holds its build output, which a plugin's files can't include.`,
      );
    },
  );

  it('rejects an entry outside the project', () => {
    expect(() => read('/tmp/plugin')).toThrow(/relative to the project root/);
  });

  it("rejects a key it doesn't know, so a typo is not ignored", () => {
    // cspell:ignore modlues
    // The manifest's wrapper, which an entry doesn't have.
    plugin('native/top', { platforms: {} });
    expect(() => read('native/top')).toThrow(
      'nativePlugins entry "native/top" has "platforms". An entry takes "path", "ios", "android".',
    );
    plugin('native/platform', { harmony: {} });
    expect(() => read('native/platform')).toThrow(
      /entry "native\/platform" has "harmony"\. An entry takes/,
    );
    plugin('native/typo', only('ios', { modlues: {} }));
    expect(() => read('native/typo')).toThrow(
      'nativePlugins entry "native/typo": ios has no "modlues". It takes "sourceDir", "modules", "elements".',
    );
    // packageName is Android's alone, as in lynx.lib.json.
    plugin('native/package', only('ios', { packageName: 'com.example' }));
    expect(() => read('native/package')).toThrow(/: ios has no "packageName"/);
  });

  it('rejects a platform that is not an object', () => {
    plugin('native/ios', only('ios', 'ios'));
    expect(() => read('native/ios')).toThrow(
      'nativePlugins entry "native/ios": ios must be an object.',
    );
    plugin('native/list', only('android', []));
    expect(() => read('native/list')).toThrow(': android must be an object.');
  });

  it('rejects a null platform, rather than reading it as none', () => {
    plugin('native/ios', only('ios', null));
    expect(() => read('native/ios')).toThrow(': ios must be an object.');
  });

  it('rejects a sourceDir that is not a folder inside the plugin', () => {
    plugin('native/missing', only('android', { sourceDir: 'android' }));
    expect(() => read('native/missing')).toThrow(
      /android\.sourceDir "android" is not a folder inside the plugin/,
    );
    plugin('native/outside', only('ios', { sourceDir: '..' }));
    expect(() => read('native/outside')).toThrow(/is not a folder inside/);
    plugin('native/itself', only('ios', { sourceDir: '.' }));
    expect(() => read('native/itself')).toThrow(/is not a folder inside/);
    plugin('native/number', only('ios', { sourceDir: 1 }));
    expect(() => read('native/number')).toThrow(/"1" is not a folder inside/);
  });

  it('takes a folder inside the plugin whose name starts with two dots', () => {
    plugin('native/dots', only('ios', { sourceDir: '..shared' }), {
      '..shared/Dots.swift': '',
    });
    expect(read('native/dots')[0]!.ios!.sourceDir).toBe(
      path.join(root, 'native/dots/..shared'),
    );
    plugin('native/up', only('ios', { sourceDir: '../dots/..shared' }));
    expect(() => read('native/up')).toThrow(/is not a folder inside/);
  });

  it('rejects a map whose values are not class names', () => {
    plugin('native/values', only('ios', { modules: { Greeter: 1 } }));
    expect(() => read('native/values')).toThrow(
      /ios\.modules must map each name to a class name/,
    );
    plugin('native/array', only('ios', { elements: ['native-switch'] }));
    expect(() => read('native/array')).toThrow(
      /ios\.elements must map each name to a class name/,
    );
  });

  it('rejects a tag without a hyphen', () => {
    plugin('native/tag', only('ios', { elements: { switch: 'NativeSwitch' } }));
    expect(() => read('native/tag')).toThrow(
      /ios\.elements "switch" is not a custom element's name/,
    );
  });

  it('takes any hyphen a custom element name may have, as registerNativeElement() does', () => {
    plugin(
      'native/hyphens',
      only('ios', {
        elements: {
          'native--switch': 'DoubleSwitch',
          'native-': 'TrailingSwitch',
          'native-2d': 'FlatSwitch',
        },
      }),
    );
    expect(
      read('native/hyphens')[0]!.ios.elements.map(({ tag }) => tag),
    ).toEqual(['native--switch', 'native-', 'native-2d']);
  });

  it.each(['-switch', '2d-switch', 'native_switch-x', 'Native-Switch'])(
    'rejects <%s>, which is not lowercase letters, digits and hyphens from a letter',
    (tag) => {
      plugin('native/odd', only('ios', { elements: { [tag]: 'Switch' } }));
      expect(() => read('native/odd')).toThrow(
        `ios.elements "${tag}" is not a custom element's name`,
      );
    },
  );

  it.each([
    'blur-view',
    'scroll-view',
    'list-item',
    'title-bar-view',
    'cover-view',
    'inline-text',
    'inline-image',
    'list-container',
    'bounce-view',
    'animax-view',
  ])('rejects <%s>, which Lynx, XElement or the shell already draws', (tag) => {
    plugin('native/taken', only('android', { elements: { [tag]: 'a.B' } }));
    expect(() => read('native/taken')).toThrow(
      `"${tag}" is an element Lynx, XElement or the shell has already`,
    );
  });

  it.each(['x-switch', 'lynx-switch'])(
    "rejects <%s>, a prefix Lynx's own elements have",
    (tag) => {
      plugin('native/prefix', only('ios', { elements: { [tag]: 'Switch' } }));
      expect(() => read('native/prefix')).toThrow(
        `starts with ${tag.split('-')[0]}-, which Lynx's and XElement's elements do`,
      );
    },
  );

  it('rejects a module name that is not an identifier', () => {
    plugin('native/name', only('ios', { modules: { 'my-module': 'M' } }));
    expect(() => read('native/name')).toThrow(
      /ios\.modules "my-module" is not a valid module name/,
    );
  });

  it.each([
    ['AngularLynxHaptics', 'AngularLynx'],
    ['LynxWebSocketModule', 'Lynx'],
    ['LynxDevToolSetModule', 'Lynx'],
  ])(
    "rejects %s, a prefix the shell's and Lynx's modules have",
    (name, prefix) => {
      plugin(
        'native/reserved',
        only('android', { modules: { [name]: 'a.B' } }),
      );
      expect(() => read('native/reserved')).toThrow(
        `"${name}": ${prefix} is the prefix of the shell's and Lynx's own modules`,
      );
    },
  );

  it('rejects a Swift class name that is not an identifier', () => {
    plugin(
      'native/swift',
      only('ios', { modules: { G: 'App.GreeterModule' } }),
    );
    expect(() => read('native/swift')).toThrow(
      /ios\.modules\.G "App\.GreeterModule" is not a Swift class name/,
    );
  });

  it('rejects an Android class without a package, or in the shell', () => {
    plugin('native/bare', only('android', { elements: { 'a-b': 'Switch' } }));
    expect(() => read('native/bare')).toThrow(
      /android\.elements\.a-b "Switch" is not a fully qualified class name/,
    );
    plugin(
      'native/shell',
      only('android', { modules: { G: 'dev.angularlynx.shell.Greeter' } }),
    );
    expect(() => read('native/shell')).toThrow(
      /"dev\.angularlynx\.shell\.Greeter" is in the shell's package/,
    );
  });

  it('rejects a packageName that is not a package of its own', () => {
    for (const packageName of ['Com.Example', 'dev.angularlynx.shell', 1]) {
      plugin('native/package', only('android', { packageName }));
      expect(() => read('native/package')).toThrow(
        /android\.packageName ".*" is not a Java package of the plugin's own/,
      );
    }
  });

  it('rejects two plugins that register the same module or tag', () => {
    plugin('native/a', only('ios', { modules: { Greeter: 'A' } }));
    plugin('native/b', only('ios', { modules: { Greeter: 'B' } }));
    expect(() => read('native/a', 'native/b')).toThrow(
      /Both native\/a and native\/b register the iOS module "Greeter"/,
    );
    plugin('native/c', only('android', { elements: { 'x1-y': 'c.C' } }));
    plugin('native/d', only('android', { elements: { 'x1-y': 'd.D' } }));
    expect(() => read('native/c', 'native/d')).toThrow(
      /Both native\/c and native\/d register the Android element <x1-y>/,
    );
  });

  it('rejects two plugins in folders of the same name, capitals aside', () => {
    plugin('a/greeter', {});
    plugin('b/Greeter', {});
    expect(() => read('a/greeter', 'b/Greeter')).toThrow(
      /a\/greeter and b\/Greeter are both named "Greeter"/,
    );
  });
});

describe("readNativePlugins' Android resources", () => {
  it('takes android/res as the resource folder when the entry names none', () => {
    plugin('native/greeter', GREETER, {
      ...greeterFiles,
      'android/res/values/colors.xml': '<resources/>',
    });
    expect(read('native/greeter')[0]!.android.resDir).toBe(
      path.join(root, 'native/greeter/android/res'),
    );
  });

  it('takes the folder resDir names, inside or outside the sources', () => {
    plugin('native/named', only('android', { resDir: 'resources' }), {
      'resources/values/colors.xml': '<resources/>',
    });
    expect(read('native/named')[0]!.android).toEqual({
      resDir: path.join(root, 'native/named/resources'),
      modules: [],
      elements: [],
    });
  });

  it('has none without res/ or resDir', () => {
    plugin('native/greeter', GREETER, greeterFiles);
    expect(read('native/greeter')[0]!.android.resDir).toBeUndefined();
  });

  it('rejects a resDir that is not a folder inside the plugin, or on iOS', () => {
    plugin('native/missing', only('android', { resDir: 'res' }));
    expect(() => read('native/missing')).toThrow(
      /android\.resDir "res" is not a folder inside the plugin/,
    );
    // iOS has no res folder: its resources are compiled from the sources.
    plugin('native/ios', only('ios', { resDir: 'res' }));
    expect(() => read('native/ios')).toThrow(/ios has no "resDir"/);
  });
});

describe('androidResources', () => {
  let count = 0;
  /**
   * The resources of a plugin folder of its own, so one case's files aren't
   * another's.
   */
  const resources = (files: Record<string, string>) => {
    const folder = `native/res-${++count}`;
    plugin(folder, only('android', { resDir: 'res' }), files);
    return androidResources(path.join(root, folder, 'res'), 'res/res');
  };

  it("names each value's resource, and each file's by its folder and name", () => {
    expect(
      resources({
        'res/values/colors.xml': `<?xml version="1.0" encoding="utf-8"?>
          <!-- <color name="commented">#000</color> -->
          <resources xmlns:tools="http://schemas.android.com/tools">
            <color name="brand">#123456</color>
            <string name="greeting"><![CDATA[<b>Hi</b>]]></string>
            <style name="Theme.Greeter" parent="Theme.Material3.DayNight">
              <item name="colorPrimary">@color/brand</item>
            </style>
            <item type="dimen" name="gap">4dp</item>
            <declare-styleable name="GreeterView">
              <attr name="tone" format="color" />
              <attr name="android:text" />
            </declare-styleable>
            <string-array name="greetings"><item>Hi</item></string-array>
          </resources>`,
        'res/values-night/colors.xml':
          "<resources><color tools:comment=\"not name='other'\" name='brand'>#654321</color></resources>",
        'res/drawable/ic_wave.xml': '<vector/>',
        'res/drawable-hdpi/photo.9.png': '',
        'res/font/source_sans.ttf': '',
        'res/.DS_Store': '',
        // Gradle's merger skips these too.
        'res/drawable/Thumbs.db': '',
        'res/values/colors.xml~': '',
        'res/values/picasa.ini': '',
        'res/_drafts/old.png': '',
      }).map(({ type, name, file }) => `${type}/${name} ${file}`),
    ).toEqual([
      'drawable/ic_wave res/res/drawable/ic_wave.xml',
      'drawable/photo res/res/drawable-hdpi/photo.9.png',
      'font/source_sans res/res/font/source_sans.ttf',
      'color/brand res/res/values/colors.xml',
      'string/greeting res/res/values/colors.xml',
      // As R names it: R.style.Theme_Greeter.
      'style/Theme_Greeter res/res/values/colors.xml',
      'dimen/gap res/res/values/colors.xml',
      'styleable/GreeterView res/res/values/colors.xml',
      // A new attribute, declared with its format; android:text is the
      // platform's.
      'attr/tone res/res/values/colors.xml',
      'array/greetings res/res/values/colors.xml',
      'color/brand res/res/values-night/colors.xml',
    ]);
  });

  it("declares a styleable's attribute by its format or its values, not by how its tag closes", () => {
    expect(
      resources({
        'res/values/attrs.xml': `<resources>
            <declare-styleable name="Wave">
              <attr name="tone"></attr>
              <attr name="shade" />
              <attr name="size" format="dimension"></attr>
              <attr name="mode">
                <enum name="calm" value="0" />
                <enum name="rough" value="1" />
              </attr>
              <attr name="edges"><flag name="top" value="1" /></attr>
            </declare-styleable>
          </resources>`,
      }).map(({ type, name }) => `${type}/${name}`),
    ).toEqual(['styleable/Wave', 'attr/size', 'attr/mode', 'attr/edges']);
  });

  it('rejects a file or folder Android reads no resources from', () => {
    expect(() => resources({ 'res/colors.xml': '' })).toThrow(
      'res/res/colors.xml is not in a resource folder, such as values/ or drawable/.',
    );
    expect(() => resources({ 'res/images/a.png': '' })).toThrow(
      'res/res/images is not a folder Android reads resources from, such as values/, values-night/, drawable/ or font/.',
    );
    expect(() => resources({ 'res/drawable/icons/a.png': '' })).toThrow(
      'res/res/drawable/icons: Android reads no folders inside a resource folder. Put its files in drawable/ itself.',
    );
    expect(() => resources({ 'res/values/colors.json': '' })).toThrow(
      'res/res/values/colors.json: a values folder holds XML files.',
    );
    // As Android's resource compiler: R names a file by it.
    expect(() => resources({ 'res/drawable/Badge.xml': '' })).toThrow(
      'res/res/drawable/Badge.xml: a resource file is named in lowercase a-z, 0-9 and _, starting with a letter or _, e.g. badge.xml.',
    );
    expect(() => resources({ 'res/raw/2nd-wave.mp3': '' })).toThrow(
      'res/res/raw/2nd-wave.mp3: a resource file is named',
    );
  });
});

describe('checkAndroidResources', () => {
  /**
   * The generated project's app/, with the shell's resources.
   */
  const appDir = () => {
    const dir = path.join(root, 'app');
    for (const [file, contents] of Object.entries({
      'src/main/res/values/colors.xml':
        '<resources><color name="splash_background">#fff</color></resources>',
      'src/main/res/values/themes.xml':
        '<resources><style name="Theme.App" parent="Theme.Material3.DayNight" /></resources>',
      'src/main/res/drawable/ic_launcher_foreground.xml': '<vector/>',
      'src/debug/res/xml/network_security_config.xml': '<network/>',
      'build.gradle.kts':
        'resValue("string", "app_name", appConfig("appName"))',
    })) {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      writeFileSync(path.join(dir, file), contents);
    }
    return dir;
  };

  it("refuses a plugin resource of the same name as one of the shell's", () => {
    plugin('native/brand', only('android', {}), {
      'android/res/values/colors.xml':
        '<resources><color name="splash_background">#000</color></resources>',
    });
    expect(() => checkAndroidResources(read('native/brand'), appDir())).toThrow(
      "The native plugin file brand/android/res/values/colors.xml defines the color splash_background, which the shell defines too (src/main/res/values/colors.xml), and an app has one R. Give the plugin's resources a prefix of its own, e.g. brand_splash_background.",
    );
    plugin('native/named', only('android', {}), {
      'android/res/values/strings.xml':
        '<resources><string name="app_name">Hi</string></resources>',
    });
    expect(() => checkAndroidResources(read('native/named'), appDir())).toThrow(
      'defines the string app_name, which the shell defines too (build.gradle.kts)',
    );
    plugin('native/theme', only('android', {}), {
      'android/res/values/themes.xml':
        '<resources><style name="Theme_App" /></resources>',
    });
    expect(() => checkAndroidResources(read('native/theme'), appDir())).toThrow(
      'defines the style Theme_App, which the shell defines too',
    );
  });

  it("refuses two plugins' resources of the same name, and passes the rest", () => {
    plugin('native/a', only('android', {}), {
      'android/res/values/colors.xml':
        '<resources><color name="a_tone">#000</color></resources>',
      'android/res/values-night/colors.xml':
        '<resources><color name="a_tone">#fff</color></resources>',
      'android/res/drawable/wave.xml': '<vector/>',
    });
    plugin('native/b', only('android', {}), {
      'android/res/drawable-night/wave.xml': '<vector/>',
    });
    plugin('native/c', only('ios', {}));
    expect(() =>
      checkAndroidResources(read('native/a', 'native/c'), appDir()),
    ).not.toThrow();
    expect(() =>
      checkAndroidResources(read('native/a', 'native/b'), appDir()),
    ).toThrow(
      'The native plugin file b/android/res/drawable-night/wave.xml defines the drawable wave, which the plugin file a/android/res/drawable/wave.xml defines too',
    );
  });

  it('reads no resValue from an app without a build.gradle.kts', () => {
    plugin('native/named', only('android', {}), {
      'android/res/values/strings.xml':
        '<resources><string name="app_name">Hi</string></resources>',
    });
    const dir = path.join(root, 'bare');
    mkdirSync(path.join(dir, 'src/main/res'), { recursive: true });
    expect(() =>
      checkAndroidResources(read('native/named'), dir),
    ).not.toThrow();
  });
});

describe('copyPluginResources', () => {
  it("copies each plugin's resource folder over the last copy", () => {
    plugin('native/greeter', GREETER, {
      ...greeterFiles,
      'android/res/values/colors.xml': '<resources/>',
    });
    plugin('native/no-res', only('android', {}));
    const into = path.join(root, 'out/plugin-res');
    mkdirSync(path.join(into, 'stale'), { recursive: true });
    copyPluginResources(read('native/greeter', 'native/no-res'), into);
    expect(
      readFileSync(path.join(into, 'greeter/values/colors.xml'), 'utf8'),
    ).toBe('<resources/>');
    expect(existsSync(path.join(into, 'stale'))).toBe(false);
    expect(existsSync(path.join(into, 'no-res'))).toBe(false);
  });

  it('copies a linked file or folder at any depth as files', () => {
    plugin('native/greeter', GREETER, {
      ...greeterFiles,
      'android/res/values/colors.xml': '<resources/>',
    });
    mkdirSync(path.join(root, 'shared/drawable'), { recursive: true });
    writeFileSync(path.join(root, 'shared/drawable/dot.xml'), '<shape/>');
    writeFileSync(path.join(root, 'shared/strings.xml'), '<resources/>');
    symlinkSync(
      path.join(root, 'shared/drawable'),
      path.join(root, 'native/greeter/android/res/drawable'),
    );
    symlinkSync(
      path.join(root, 'shared/strings.xml'),
      path.join(root, 'native/greeter/android/res/values/strings.xml'),
    );
    const into = path.join(root, 'out/plugin-res');
    copyPluginResources(read('native/greeter'), into);
    for (const file of ['drawable/dot.xml', 'values/strings.xml']) {
      expect(lstatSync(path.join(into, 'greeter', file)).isFile()).toBe(true);
    }
  });
});

describe('checkIosResources', () => {
  /**
   * The generated project's App/, with the shell's catalog and a resource.
   */
  const appDir = () => {
    const dir = path.join(root, 'App');
    for (const file of [
      'Assets.xcassets/Contents.json',
      'Assets.xcassets/AppIcon.appiconset/Contents.json',
      'Assets.xcassets/LaunchBackground.colorset/Contents.json',
      'Info.plist',
      'AppDelegate.swift',
      'PrivacyInfo.xcprivacy',
    ]) {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      writeFileSync(path.join(dir, file), '{}');
    }
    return dir;
  };

  it("refuses an asset of the same name as one in the shell's catalog", () => {
    plugin('native/brand', only('ios', {}), {
      'ios/Brand.xcassets/Contents.json': '{}',
      'ios/Brand.xcassets/LaunchBackground.colorset/Contents.json': '{}',
    });
    expect(() => checkIosResources(read('native/brand'), appDir())).toThrow(
      "The native plugin file brand/ios/Brand.xcassets/LaunchBackground.colorset names the asset LaunchBackground, which the shell names too (Assets.xcassets/LaunchBackground.colorset). The app compiles every catalog into one, where Xcode keeps one of the two and only warns: give the plugin's assets a prefix of its own, e.g. BrandLaunchBackground.",
    );
  });

  it("counts a catalog inside a .bundle as the bundle's, not the app's assets", () => {
    plugin('native/kit', only('ios', {}), {
      'ios/Kit.bundle/Brand.xcassets/Contents.json': '{}',
      'ios/Kit.bundle/Brand.xcassets/LaunchBackground.colorset/Contents.json':
        '{}',
    });
    expect(() => checkIosResources(read('native/kit'), appDir())).not.toThrow();
    plugin('native/other', only('ios', {}), {
      'ios/Kit.bundle/a.png': '',
    });
    expect(() =>
      checkIosResources(read('native/kit', 'native/other'), appDir()),
    ).toThrow(
      'The native plugin file other/ios/Kit.bundle/a.png is copied into the app as Kit.bundle, as the plugin file kit/ios/Kit.bundle/Brand.xcassets/Contents.json is.',
    );
  });

  it("refuses two plugins' assets or files of the same name, and passes the rest", () => {
    plugin('native/a', only('ios', {}), {
      'ios/A.swift': '',
      'ios/Colors.xcassets/Contents.json': '{}',
      'ios/Colors.xcassets/Tone.colorset/Contents.json': '{}',
      // A folder that provides a namespace puts its name before its assets'.
      'ios/Colors.xcassets/Icons/Contents.json':
        '{"properties":{"provides-namespace":true}}',
      'ios/Colors.xcassets/Icons/Wave.imageset/Contents.json': '{}',
      // A folder without a Contents.json is a group without a namespace.
      'ios/Colors.xcassets/Plain/Leaf.colorset/Contents.json': '{}',
      'ios/Fonts/Source.ttf': '',
      'ios/en.lproj/Localizable.strings': '',
      // Copied as one folder.
      'ios/Kit.bundle/a.png': '',
      'ios/Kit.bundle/b.png': '',
      // actool reports what's wrong with it.
      'ios/Colors.xcassets/Broken/Contents.json': '{',
      'ios/Colors.xcassets/Broken/Tint.colorset/Contents.json': '{}',
      'ios/.hidden/Source.ttf': '',
    });
    plugin('native/b', only('ios', {}), {
      'ios/B.swift': '',
      'ios/B.h': '',
      'ios/Colors.xcassets/Contents.json': '{}',
      'ios/Colors.xcassets/Wave.imageset/Contents.json': '{}',
      'ios/Main.storyboard': '',
      'ios/fr.lproj/Localizable.strings': '',
    });
    plugin('native/c', only('ios', {}), {
      'ios/Colors.xcassets/Contents.json': '{}',
      'ios/Colors.xcassets/Tone.colorset/Contents.json': '{}',
    });
    plugin('native/d', only('ios', {}), { 'ios/More/Source.ttf': '' });
    plugin('native/e', only('ios', {}), {
      'ios/en.lproj/Localizable.strings': '',
    });
    plugin('native/f', only('ios', {}), { 'ios/PrivacyInfo.xcprivacy': '' });

    expect(() =>
      checkIosResources(read('native/a', 'native/b'), appDir()),
    ).not.toThrow();
    expect(() =>
      checkIosResources(read('native/a', 'native/c'), appDir()),
    ).toThrow(
      'The native plugin file c/ios/Colors.xcassets/Tone.colorset names the asset Tone, which the plugin file a/ios/Colors.xcassets/Tone.colorset names too.',
    );
    expect(() =>
      checkIosResources(read('native/a', 'native/d'), appDir()),
    ).toThrow(
      "The native plugin file d/ios/More/Source.ttf is copied into the app as Source.ttf, as the plugin file a/ios/Fonts/Source.ttf is. Xcode copies a plugin's resources to the top of the app, out of their folders: give the file a name of its own.",
    );
    expect(() =>
      checkIosResources(read('native/a', 'native/e'), appDir()),
    ).toThrow('is copied into the app as en.lproj/Localizable.strings');
    expect(() => checkIosResources(read('native/f'), appDir())).toThrow(
      'is copied into the app as PrivacyInfo.xcprivacy, as the shell file PrivacyInfo.xcprivacy is.',
    );

    // A string catalog can't share its table's name with a .strings or
    // .stringsdict table, in any language.
    plugin('native/j', only('ios', {}), { 'ios/Localizable.xcstrings': '{}' });
    plugin('native/k', only('ios', {}), {
      'ios/Greeter.xcstrings': '{}',
      'ios/fr.lproj/Localizable.stringsdict': '',
    });
    expect(() =>
      checkIosResources(read('native/a', 'native/j'), appDir()),
    ).toThrow(
      'The native plugin file j/ios/Localizable.xcstrings and the plugin file a/ios/en.lproj/Localizable.strings are a string catalog and a strings table both named Localizable, which Xcode refuses in one app',
    );
    expect(() =>
      checkIosResources(read('native/j', 'native/k'), appDir()),
    ).toThrow('both named Localizable');
    expect(() =>
      checkIosResources(read('native/b', 'native/k'), appDir()),
    ).not.toThrow();

    // Xcode writes these at the top of every app: the compiled catalogs and
    // the bundle's type.
    plugin('native/h', only('ios', {}), { 'ios/Prebuilt/Assets.car': '' });
    plugin('native/i', only('ios', {}), { 'ios/PkgInfo': '' });
    expect(() => checkIosResources(read('native/h'), appDir())).toThrow(
      "The native plugin file h/ios/Prebuilt/Assets.car is copied into the app as Assets.car, as the app's compiled asset catalog is.",
    );
    expect(() => checkIosResources(read('native/i'), appDir())).toThrow(
      'The native plugin file i/ios/PkgInfo is copied into the app as PkgInfo, as the PkgInfo Xcode writes for the app is.',
    );

    // A Mac's volume is case-insensitive, where Logo.png and logo.png are
    // one file.
    plugin('native/g', only('ios', {}), { 'ios/Fonts/source.TTF': '' });
    expect(() =>
      checkIosResources(read('native/a', 'native/g'), appDir()),
    ).toThrow(
      'The native plugin file g/ios/Fonts/source.TTF is copied into the app as source.TTF, as the plugin file a/ios/Fonts/Source.ttf is.',
    );
  });

  it("refuses an image in a sprite atlas of the same name as another plugin's", () => {
    plugin('native/a', only('ios', {}), {
      'ios/A.xcassets/Contents.json': '{}',
      'ios/A.xcassets/Sprites.spriteatlas/Contents.json':
        '{"properties":{"provides-namespace":true}}',
      'ios/A.xcassets/Sprites.spriteatlas/Wave.imageset/Contents.json': '{}',
      'ios/A.xcassets/Plain.spriteatlas/Contents.json': '{}',
      'ios/A.xcassets/Plain.spriteatlas/Tide.imageset/Contents.json': '{}',
    });
    plugin('native/b', only('ios', {}), {
      'ios/B.xcassets/Contents.json': '{}',
      'ios/B.xcassets/Sprites/Contents.json':
        '{"properties":{"provides-namespace":true}}',
      'ios/B.xcassets/Sprites/Wave.imageset/Contents.json': '{}',
    });
    plugin('native/c', only('ios', {}), {
      'ios/C.xcassets/Contents.json': '{}',
      'ios/C.xcassets/Tide.imageset/Contents.json': '{}',
    });
    expect(() =>
      checkIosResources(read('native/a', 'native/b'), appDir()),
    ).toThrow(
      'The native plugin file b/ios/B.xcassets/Sprites/Wave.imageset names the asset Sprites/Wave, which the plugin file a/ios/A.xcassets/Sprites.spriteatlas/Wave.imageset names too.',
    );
    expect(() =>
      checkIosResources(read('native/a', 'native/c'), appDir()),
    ).toThrow(
      'The native plugin file c/ios/C.xcassets/Tide.imageset names the asset Tide, which the plugin file a/ios/A.xcassets/Plain.spriteatlas/Tide.imageset names too.',
    );
  });

  it('refuses two bundles of one name in one plugin, which Xcode copies to one place', () => {
    plugin('native/kit', only('ios', {}), {
      'ios/UI/Kit.bundle/a.png': '',
      'ios/UI/Kit.bundle/b.png': '',
      'ios/Data/Kit.bundle/c.json': '',
    });
    expect(() => checkIosResources(read('native/kit'), appDir())).toThrow(
      'The native plugin file kit/ios/UI/Kit.bundle/a.png is copied into the app as Kit.bundle, as the plugin file kit/ios/Data/Kit.bundle/c.json is.',
    );
  });

  it("refuses a plugin's Info.plist, which the app's processed one is copied as", () => {
    plugin('native/plist', only('ios', {}), { 'ios/Info.plist': '' });
    expect(() => checkIosResources(read('native/plist'), appDir())).toThrow(
      "The native plugin file plist/ios/Info.plist is copied into the app as Info.plist, as the shell's App/Info.plist is.",
    );
  });
});

describe('RESERVED_TAGS', () => {
  // A Lynx element the runtime creates that a plugin could register under
  // its tag would replace it on Android without a word.
  it("has every tag of the runtime's LYNX_ELEMENT_TAGS", () => {
    const source = readFileSync(
      path.join(
        import.meta.dirname,
        '../../runtime/src/lib/lynx-document/element-tags.ts',
      ),
      'utf-8',
    );
    const list = /LYNX_ELEMENT_TAGS[^=]*= new Set\(\[([^\]]*)\]/.exec(
      source,
    )![1]!;
    // Read as text, as the build plugin's copy is checked: this package
    // doesn't depend on the runtime. The tags it found are counted so a
    // change of quote style there fails here, instead of checking none.
    const tags = [...list.matchAll(/'([^']+)'/g)].map(([, tag]) => tag);
    expect(tags.length).toBe(list.split(',').filter((t) => t.trim()).length);
    expect(tags).toContain('view');
    for (const tag of tags) {
      expect(RESERVED_TAGS).toContain(tag);
    }
  });
});

/**
 * A file's path from the project root, with `/` between the parts on every
 * system, as the expectations spell them.
 */
const fromRoot = (file: string) =>
  path.relative(root, file).split(path.sep).join('/');

describe('pluginInputFiles', () => {
  /**
   * A plugin's inputs from the project root, each folder's with a `/` at the
   * end.
   */
  const inputs = (folder: string) =>
    pluginInputFiles(read(folder)).map(
      ({ absolute, folder }) => `${fromRoot(absolute)}${folder ? '/' : ''}`,
    );

  it('lists every file and folder in the plugin, sorted, for the input hash', () => {
    plugin('native/greeter', GREETER, {
      ...greeterFiles,
      'ios/Sub/NativeSwitch.swift': 'final class NativeSwitch {}',
    });
    mkdirSync(path.join(root, 'native/greeter/ios/Empty'));
    const files = inputs('native/greeter');
    expect(files).toEqual([
      'native/greeter/android/',
      'native/greeter/android/GreeterModule.kt',
      'native/greeter/ios/',
      // An empty folder counts too: the resource checks read folders.
      'native/greeter/ios/Empty/',
      'native/greeter/ios/GreeterModule.swift',
      'native/greeter/ios/Sub/',
      'native/greeter/ios/Sub/NativeSwitch.swift',
    ]);
  });

  it('follows a linked folder, rather than reading it as a file', () => {
    plugin('native/linked', only('ios', {}));
    mkdirSync(path.join(root, 'shared'));
    writeFileSync(path.join(root, 'shared/Shared.swift'), '');
    symlinkSync(
      path.join(root, 'shared'),
      path.join(root, 'native/linked/ios'),
    );
    expect(inputs('native/linked')).toEqual([
      'native/linked/ios/',
      'native/linked/ios/Shared.swift',
    ]);
  });

  it('refuses a link back to a folder it is in, and follows two links to one folder', () => {
    plugin('native/looped', only('ios', {}), { 'ios/Own.swift': '' });
    mkdirSync(path.join(root, 'shared'));
    writeFileSync(path.join(root, 'shared/Shared.swift'), '');
    symlinkSync(
      path.join(root, 'shared'),
      path.join(root, 'native/looped/ios/One'),
    );
    symlinkSync(
      path.join(root, 'shared'),
      path.join(root, 'native/looped/ios/Two'),
    );
    expect(inputs('native/looped')).toEqual([
      'native/looped/ios/',
      'native/looped/ios/One/',
      'native/looped/ios/One/Shared.swift',
      'native/looped/ios/Own.swift',
      'native/looped/ios/Two/',
      'native/looped/ios/Two/Shared.swift',
    ]);

    symlinkSync(
      path.join(root, 'native/looped'),
      path.join(root, 'shared/Back'),
    );
    expect(() => pluginInputFiles(read('native/looped'))).toThrow(
      new NativeConfigError(
        `ios/One/Back in ${path.join(root, 'native/looped')} links to a folder it is in, ${path.join(root, 'native/looped')}, so its files would never end. Link to a folder outside it.`,
      ),
    );
  });
});

describe('copyPluginSources', () => {
  it("copies each plugin's folder, linked files as files, over the last copy", () => {
    plugin('native/greeter', GREETER, greeterFiles);
    plugin('native/no-ios', only('android', {}));
    symlinkSync(
      path.join(root, 'native/greeter/ios/GreeterModule.swift'),
      path.join(root, 'native/greeter/ios/Linked.swift'),
    );
    const into = path.join(root, 'out/Plugins');
    mkdirSync(path.join(into, 'stale'), { recursive: true });
    copyPluginSources(read('native/greeter', 'native/no-ios'), 'ios', into);
    const linked = path.join(into, 'greeter/Linked.swift');
    expect(lstatSync(linked).isFile()).toBe(true);
    expect(readFileSync(linked, 'utf8')).toBe('final class GreeterModule {}');
    expect(existsSync(path.join(into, 'stale'))).toBe(false);
  });

  it('copies a linked folder as a folder of files', () => {
    plugin('native/linked', only('ios', {}), { 'ios/Own.swift': '' });
    mkdirSync(path.join(root, 'shared'));
    writeFileSync(path.join(root, 'shared/Shared.swift'), 'struct Shared {}');
    symlinkSync(
      path.join(root, 'shared'),
      path.join(root, 'native/linked/ios/Shared'),
    );
    const into = path.join(root, 'out/Plugins');
    copyPluginSources(read('native/linked'), 'ios', into);
    expect(lstatSync(path.join(into, 'linked/Shared')).isDirectory()).toBe(
      true,
    );
    expect(
      readFileSync(path.join(into, 'linked/Shared/Shared.swift'), 'utf8'),
    ).toBe('struct Shared {}');
  });

  it('leaves the Android resource folder out of the sources it is in', () => {
    plugin('native/greeter', GREETER, {
      ...greeterFiles,
      'android/res/values/colors.xml': '<resources/>',
    });
    const into = path.join(root, 'out/plugins');
    copyPluginSources(read('native/greeter'), 'android', into);
    expect(
      readFileSync(path.join(into, 'greeter/GreeterModule.kt'), 'utf8'),
    ).toContain('class GreeterModule');
    // Under src/main/java, Gradle would read none of it.
    expect(existsSync(path.join(into, 'greeter/res'))).toBe(false);
  });

  it('copies a folder whose name only starts like the resource folder', () => {
    plugin('native/greeter', GREETER, {
      ...greeterFiles,
      'android/res/values/colors.xml': '<resources/>',
      'android/resources/Helper.kt': 'class Helper',
    });
    const into = path.join(root, 'out/plugins');
    copyPluginSources(read('native/greeter'), 'android', into);
    expect(
      readFileSync(path.join(into, 'greeter/resources/Helper.kt'), 'utf8'),
    ).toBe('class Helper');
    expect(existsSync(path.join(into, 'greeter/res'))).toBe(false);
  });
});

describe('swiftTypes', () => {
  it("finds the types a file declares at its top level, not a member's", () => {
    expect(
      swiftTypes(
        [
          'import UIKit',
          'final class HapticsModule: NSObject {',
          '  struct Nested {}',
          '}',
          '@available(iOS 16.0, *)',
          'public struct Shortcut {}',
          '@objc(Thing) final class Thing {}',
          'private enum Mode {}',
          'fileprivate final class Box {}',
          'protocol Greeting {}',
          'actor Counter {}',
          'typealias Callback = () -> Void',
          'extension String {}',
          '@interface AngularLynxCanvas : LynxUI',
        ].join('\n'),
      ),
    ).toEqual([
      { name: 'HapticsModule', fileLocal: false },
      { name: 'Shortcut', fileLocal: false },
      { name: 'Thing', fileLocal: false },
      { name: 'Mode', fileLocal: true },
      { name: 'Box', fileLocal: true },
      { name: 'Greeting', fileLocal: false },
      { name: 'Counter', fileLocal: false },
      { name: 'Callback', fileLocal: false },
      { name: 'AngularLynxCanvas', fileLocal: false },
    ]);
  });

  it('finds no type in a block comment, nested or not', () => {
    expect(
      swiftTypes(
        [
          '/* An example:',
          'class AngularLynxPlugins {}',
          '/* nested */',
          'struct StillComment {}',
          '*/',
          '/* before */struct Real {}',
        ].join('\n'),
      ),
    ).toEqual([{ name: 'Real', fileLocal: false }]);
  });

  it("finds a class's primary Objective-C interface, not its extensions or categories", () => {
    expect(
      swiftTypes(
        [
          '@interface Helper : NSObject',
          '@end',
          '@interface Helper ()',
          '@end',
          '@interface Helper(Extra)',
          '@end',
          '@interface Box<T> : NSObject',
          '@end',
          '@interface Plain',
        ].join('\n'),
      ),
    ).toEqual([
      { name: 'Helper', fileLocal: false },
      { name: 'Box', fileLocal: false },
      { name: 'Plain', fileLocal: false },
    ]);
    expect(
      swiftTypes('@interface Helper ()\n@interface Helper(Extra)'),
    ).toEqual([]);
  });

  it("takes a /* in a line comment or a string as text, not a block comment's start", () => {
    expect(
      swiftTypes(
        [
          '// See /* the shell',
          'struct AfterLineComment {}',
          'let path = "/*"',
          'struct AfterString {}',
          'let quoted = "a \\" /* b"',
          'struct AfterEscape {}',
          'let open = "unclosed /*',
          'struct AfterUnclosed {}',
          'let text = """',
          'class InMultilineString {}',
          '/*',
          '"""',
          'struct AfterMultiline {}',
          '/* // */ struct AfterBlock {}',
          "let quote = '\"'; /*",
          'class InCommentAfterCharacter {}',
          "*/ let escaped = '\\''",
          'struct AfterCharacter {}',
          'let rest = """',
          'class InUnclosedMultiline {}',
        ].join('\n'),
      ),
    ).toEqual([
      { name: 'AfterLineComment', fileLocal: false },
      { name: 'AfterString', fileLocal: false },
      { name: 'AfterEscape', fileLocal: false },
      { name: 'AfterUnclosed', fileLocal: false },
      { name: 'AfterMultiline', fileLocal: false },
      { name: 'AfterCharacter', fileLocal: false },
    ]);
    expect(swiftTypes('struct Last {} // no line break')).toEqual([
      { name: 'Last', fileLocal: false },
    ]);
  });

  it("reads Objective-C's block comments as C's, which don't nest", () => {
    const source = ['/* /* */', '@interface Sneaky : NSObject'].join('\n');
    expect(swiftTypes(source, { nested: false })).toEqual([
      { name: 'Sneaky', fileLocal: false },
    ]);
    expect(swiftTypes(source)).toEqual([]);
  });

  it('finds a type once when a file declares it in each branch of an #if', () => {
    expect(
      swiftTypes(
        [
          '#if targetEnvironment(simulator)',
          'struct PluginPlatform { static let simulator = true }',
          '#else',
          'struct PluginPlatform { static let simulator = false }',
          '#endif',
        ].join('\n'),
      ),
    ).toEqual([{ name: 'PluginPlatform', fileLocal: false }]);
  });
});

describe('checkSwiftTypes', () => {
  const appDir = () => {
    const dir = path.join(root, 'App');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, 'HapticsModule.swift'),
      'final class HapticsModule {}',
    );
    writeFileSync(path.join(dir, 'Info.plist'), '');
    return dir;
  };

  it("refuses a plugin type of the same name as one of the shell's", () => {
    plugin('native/haptic-kit', only('ios', {}), {
      'ios/Helpers.swift': 'final class HapticsModule {}',
    });
    expect(() => checkSwiftTypes(read('native/haptic-kit'), appDir())).toThrow(
      "The native plugin file haptic-kit/Helpers.swift declares HapticsModule, which the shell declares too, and the app's Swift is one module. Give the plugin's types a prefix of its own, e.g. HapticKitHapticsModule.",
    );
  });

  it("refuses two plugins' types of the same name, and passes the rest", () => {
    plugin('native/a', only('ios', {}), {
      'ios/A.swift': 'struct Helper {}',
      'ios/README.md': 'class HapticsModule',
    });
    plugin('native/b', only('ios', {}), { 'ios/B.swift': 'struct Helper {}' });
    plugin('native/c', only('android', {}));
    expect(() =>
      checkSwiftTypes(read('native/a', 'native/c'), appDir()),
    ).not.toThrow();
    expect(() =>
      checkSwiftTypes(read('native/a', 'native/b'), appDir()),
    ).toThrow('which the plugin file a/A.swift declares too');
  });

  it("passes an Objective-C class's header beside its extension and categories", () => {
    plugin('native/objc', only('ios', {}), {
      'ios/ObjcHelper.h': '@interface ObjcHelper : NSObject\n@end',
      'ios/ObjcHelper.m': [
        '#import "ObjcHelper.h"',
        '@interface ObjcHelper ()',
        '@end',
        '@interface ObjcHelper (Extra)',
        '@end',
        '@implementation ObjcHelper',
        '@end',
      ].join('\n'),
    });
    expect(() => checkSwiftTypes(read('native/objc'), appDir())).not.toThrow();
  });

  it("refuses an Objective-C class after a comment C's rules end early", () => {
    plugin('native/objc', only('ios', {}), {
      'ios/Sneaky.m': '/* /* */\n@interface HapticsModule : NSObject\n@end',
    });
    expect(() => checkSwiftTypes(read('native/objc'), appDir())).toThrow(
      'The native plugin file objc/Sneaky.m declares HapticsModule, which the shell declares too',
    );
  });

  it('passes private types of one name in different files, as Swift does', () => {
    plugin('native/a', only('ios', {}), {
      'ios/One.swift': 'private enum State {}',
      'ios/Two.swift': 'fileprivate enum State {}',
    });
    plugin('native/b', only('ios', {}), {
      'ios/Three.swift': 'private struct State {}',
    });
    expect(() =>
      checkSwiftTypes(read('native/a', 'native/b'), appDir()),
    ).not.toThrow();
  });

  it('refuses a private type of the same name as one the module sees', () => {
    plugin('native/a', only('ios', {}), {
      'ios/One.swift': 'private enum HapticsModule {}',
    });
    expect(() => checkSwiftTypes(read('native/a'), appDir())).toThrow(
      'The native plugin file a/One.swift declares HapticsModule, which the shell declares too',
    );
    plugin('native/b', only('ios', {}), {
      'ios/Two.swift': 'private enum State {}',
      'ios/Three.swift': 'enum State {}',
    });
    expect(() => checkSwiftTypes(read('native/b'), appDir())).toThrow(
      'The native plugin file b/Two.swift declares State, which the plugin file b/Three.swift declares too',
    );
  });
});

describe('checkSwiftFileNames', () => {
  const appDir = () => {
    const dir = path.join(root, 'App');
    mkdirSync(path.join(dir, 'Plugins/old'), { recursive: true });
    writeFileSync(path.join(dir, 'AppDelegate.swift'), '');
    writeFileSync(path.join(dir, 'Plugins/old/Module.swift'), '');
    return dir;
  };

  it("refuses two plugins' Swift files of one name, capitals aside", () => {
    plugin('native/a', only('ios', {}), { 'ios/Module.swift': '' });
    plugin('native/b', only('ios', {}), { 'ios/Views/module.swift': '' });
    expect(() =>
      checkSwiftFileNames(read('native/a', 'native/b'), appDir()),
    ).toThrow(
      "The native plugin files a/Module.swift and b/Views/module.swift have one name (capitals aside), which Swift takes once in the app's module. Rename one, e.g. to BModule.swift.",
    );
  });

  it("refuses a plugin's Swift file of the same name as one of the shell's", () => {
    plugin('native/greeter-kit', only('ios', {}), {
      'ios/AppDelegate.swift': '',
    });
    expect(() =>
      checkSwiftFileNames(read('native/greeter-kit'), appDir()),
    ).toThrow(
      "The native plugin file greeter-kit/AppDelegate.swift has the name of the shell's App/AppDelegate.swift, which Swift takes once in the app's module. Rename it, e.g. to GreeterKitAppDelegate.swift.",
    );
  });

  it("passes distinct names, other files of one name, and a last copy's files", () => {
    plugin('native/a', only('ios', {}), {
      'ios/Module.swift': '',
      'ios/Module.h': '',
      'ios/Module.m': '',
      'ios/README.md': '',
    });
    plugin('native/b', only('ios', {}), {
      'ios/Other.swift': '',
      'ios/Module.m': '',
      'ios/README.md': '',
    });
    plugin('native/c', only('android', {}));
    expect(() =>
      checkSwiftFileNames(read('native/a', 'native/b', 'native/c'), appDir()),
    ).not.toThrow();
  });
});

describe('checkJvmPackages', () => {
  it("refuses a source file in the shell's package", () => {
    plugin('native/sneaky', only('android', {}), {
      'android/Helper.kt': 'package dev.angularlynx.shell\nclass Helper',
    });
    expect(() => checkJvmPackages(read('native/sneaky'))).toThrow(
      "The native plugin file sneaky/Helper.kt is in the shell's package, dev.angularlynx.shell.",
    );
  });

  it('reads the package a file declares, not one in a comment before it', () => {
    plugin('native/commented', only('android', {}), {
      'android/Helper.kt': [
        '/* Not:',
        'package dev.angularlynx.shell',
        '/* nested */',
        'package dev.angularlynx.shell.too',
        '*/',
        'package com.example.helper',
      ].join('\n'),
      'android/Helper.java': [
        '/*',
        'package dev.angularlynx.shell;',
        '*/',
        'package com.example.helper;',
      ].join('\n'),
    });
    expect(() => checkJvmPackages(read('native/commented'))).not.toThrow();

    plugin('native/java', only('android', {}), {
      // Java's block comments don't nest: the first */ ends this one.
      'android/Sneaky.java': [
        '/* /* */',
        'package dev.angularlynx.shell;',
      ].join('\n'),
    });
    expect(() => checkJvmPackages(read('native/java'))).toThrow(
      "The native plugin file java/Sneaky.java is in the shell's package",
    );
  });

  it('reads a block comment between tokens as a space, as Java and Kotlin do', () => {
    plugin('native/between', only('android', {}), {
      'android/Helper.java':
        'package/* note */dev.angularlynx.shell;\nclass Helper {}',
    });
    expect(() => checkJvmPackages(read('native/between'))).toThrow(
      "The native plugin file between/Helper.java is in the shell's package",
    );
    // A comment after a dot leaves a space there, which the whole name
    // spans, as Java's and Kotlin's do.
    plugin('native/dot', only('android', {}), {
      'android/Helper.java':
        'package dev./* note */angularlynx.shell;\nclass Helper {}',
    });
    expect(() => checkJvmPackages(read('native/dot'))).toThrow(
      "The native plugin file dot/Helper.java is in the shell's package",
    );
  });

  it('reads a /* in a line comment or a string as text, so the package after it counts', () => {
    plugin('native/line', only('android', {}), {
      'android/Helper.kt': '// See /* the docs\npackage dev.angularlynx.shell',
    });
    expect(() => checkJvmPackages(read('native/line'))).toThrow(
      "The native plugin file line/Helper.kt is in the shell's package",
    );
    plugin('native/string', only('android', {}), {
      'android/Helper.kt':
        '@file:JvmName("Paths/*")\npackage dev.angularlynx.shell',
    });
    expect(() => checkJvmPackages(read('native/string'))).toThrow(
      "The native plugin file string/Helper.kt is in the shell's package",
    );
  });

  it('passes a package of its own, a file without one, and no sources', () => {
    plugin('native/greeter', GREETER, {
      ...greeterFiles,
      'android/Script.kt': 'fun main() {}',
      'android/Readme.txt': 'package dev.angularlynx.shell',
    });
    plugin('native/ios', only('ios', {}));
    expect(() =>
      checkJvmPackages(read('native/greeter', 'native/ios')),
    ).not.toThrow();
  });
});

describe('iosPluginsSwift', () => {
  it('registers each module and element with the LynxView config', () => {
    plugin('native/greeter', GREETER, greeterFiles);
    const swift = iosPluginsSwift(read('native/greeter'));
    expect(swift).toContain('enum AngularLynxPlugins {');
    expect(swift).toContain(
      'static func register(in config: LynxConfig, host: UIViewController) {',
    );
    // The controller, held weakly: Lynx keeps a module's param as long as
    // the config, which the controller keeps.
    expect(swift).toContain('let pluginHost = AngularLynxPluginHost(host)');
    expect(swift).toContain(
      'config.register(GreeterModule.self, withName: "Greeter", param: pluginHost)',
    );
    expect(swift).toContain(
      'config.registerUI(NativeSwitch.self, withName: "native-switch")',
    );
    expect(swift).toContain('  weak var viewController: UIViewController?');
  });

  it('puts a class named for a Swift keyword in backticks, as its declaration is', () => {
    plugin(
      'native/keywords',
      only('ios', {
        modules: { Switch: 'switch' },
        elements: { 'native-in': 'in' },
      }),
    );
    const swift = iosPluginsSwift(read('native/keywords'));
    expect(swift).toContain(
      'config.register(`switch`.self, withName: "Switch", param: pluginHost)',
    );
    expect(swift).toContain(
      'config.registerUI(`in`.self, withName: "native-in")',
    );
  });

  it('makes no host for elements alone', () => {
    plugin(
      'native/elements',
      only('ios', { elements: { 'native-switch': 'NativeSwitch' } }),
    );
    expect(iosPluginsSwift(read('native/elements'))).not.toContain(
      'let pluginHost',
    );
  });

  it('registers nothing without plugins, and still compiles', () => {
    expect(iosPluginsSwift([])).toContain(
      'static func register(in config: LynxConfig, host: UIViewController) {}',
    );
  });
});

describe('androidPluginsKotlin', () => {
  it('registers each module and element with the LynxViewBuilder', () => {
    plugin('native/greeter', GREETER, greeterFiles);
    const kotlin = androidPluginsKotlin(read('native/greeter'));
    expect(kotlin).toContain('package dev.angularlynx.shell');
    expect(kotlin).toContain(
      'fun register(builder: LynxViewBuilder, activity: ComponentActivity) {',
    );
    expect(kotlin).toContain(
      'builder.registerModule("Greeter", com.example.greeter.GreeterModule::class.java, activity)',
    );
    expect(kotlin).toContain(
      [
        '        builder.addBehavior(object : Behavior("native-switch") {',
        '            override fun createUI(context: LynxContext): LynxUI<*> =',
        '                com.example.other.NativeSwitch(context)',
        '        })',
      ].join('\n'),
    );
  });

  it('escapes the parts of a class name that are Kotlin keywords', () => {
    plugin(
      'native/keywords',
      only('android', {
        packageName: 'com.example.in',
        modules: { Greeter: 'GreeterModule' },
        elements: { 'native-switch': 'com.example.object.when.NativeSwitch' },
      }),
    );
    const kotlin = androidPluginsKotlin(read('native/keywords'));
    expect(kotlin).toContain(
      'builder.registerModule("Greeter", com.example.`in`.GreeterModule::class.java, activity)',
    );
    expect(kotlin).toContain(
      '                com.example.`object`.`when`.NativeSwitch(context)',
    );
  });

  it('registers nothing without plugins, and still compiles', () => {
    expect(androidPluginsKotlin([])).toContain(
      'fun register(builder: LynxViewBuilder, activity: ComponentActivity) {}',
    );
  });
});

describe('the templates', () => {
  // The shells call AngularLynxPlugins.register(), so the templates carry
  // the registration of no plugins, which an app without plugins keeps.
  it('hold the registration an app without plugins gets', () => {
    const templates = path.join(import.meta.dirname, '../templates');
    expect(
      readFileSync(
        path.join(templates, 'ios/App/AngularLynxPlugins.swift'),
        'utf8',
      ),
    ).toBe(iosPluginsSwift([]));
    expect(
      readFileSync(
        path.join(
          templates,
          'android/app/src/main/java/dev/angularlynx/shell/AngularLynxPlugins.kt',
        ),
        'utf8',
      ),
    ).toBe(androidPluginsKotlin([]));
  });
});

/**
 * Installs a package in `node_modules` under `at` (the project root by
 * default): its package.json, `manifest` beside its name, and its files.
 * Returns its folder.
 */
const installPackage = (
  name: string,
  manifest: object | string,
  files: Record<string, string> = {},
  at = root,
) => {
  const dir = path.join(at, 'node_modules', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, 'package.json'),
    typeof manifest === 'string'
      ? manifest
      : JSON.stringify({ name, ...manifest }),
  );
  for (const [file, contents] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), contents);
  }
  return dir;
};

/** A range of this package's versions that has the one installed. */
const CORE = `^${PACKAGE_VERSION.split('.')[0]}.0.0`;

/**
 * A plugin package's package.json, beside its name.
 */
const pluginManifest = (nativePlugin: unknown = {}, extra: object = {}) => ({
  version: '1.2.0',
  angularLynx: { core: CORE, nativePlugin },
  ...extra,
});

const ECHO = {
  ios: {
    sourceDir: 'native/ios',
    modules: { Echo: 'EchoModule' },
  },
  android: {
    packageName: 'com.example.echo',
    sourceDir: 'native/android',
    modules: { Echo: 'EchoModule' },
  },
};

const echoFiles = {
  'native/ios/EchoModule.swift': 'final class EchoModule {}',
  'native/android/com/example/echo/EchoModule.kt':
    'package com.example.echo\nclass EchoModule',
  'dist/index.js': 'export {};',
};

/**
 * Reads the plugins of these package entries, from the project root.
 */
const readPackages = (...names: string[]) =>
  readNativePlugins(
    names.map((name) => ({ package: name })),
    root,
  );

describe('readNativePlugins with a package', () => {
  it("reads the package's own package.json, as a folder's entry is read", () => {
    const dir = installPackage(
      '@example/echo',
      pluginManifest(ECHO),
      echoFiles,
    );
    expect(readPackages('@example/echo')).toEqual([
      {
        // Its sources' folder, by the package's name: every package's
        // native code might be in a folder named native/.
        name: 'example-echo',
        dir: realpathSync(dir),
        ios: {
          sourceDir: path.join(realpathSync(dir), 'native/ios'),
          modules: [{ name: 'Echo', className: 'EchoModule' }],
          elements: [],
        },
        android: {
          sourceDir: path.join(realpathSync(dir), 'native/android'),
          modules: [{ name: 'Echo', className: 'com.example.echo.EchoModule' }],
          elements: [],
        },
        package: { name: '@example/echo', version: '1.2.0' },
      },
    ]);
  });

  it('names an unscoped package by its name, and takes ios/ and android/ by default', () => {
    installPackage(
      'echo-plugin',
      pluginManifest({ ios: { modules: { Echo: 'EchoModule' } } }),
      { 'ios/EchoModule.swift': '' },
    );
    const [echo] = readPackages('echo-plugin');
    expect(echo).toMatchObject({
      name: 'echo-plugin',
      ios: { sourceDir: expect.stringMatching(/echo-plugin\/ios$/) },
      android: { modules: [], elements: [] },
    });
  });

  it("finds a package whose exports leave out its package.json, installed above the project's folder", () => {
    const project = path.join(root, 'projects/app');
    mkdirSync(project, { recursive: true });
    installPackage(
      '@example/echo',
      pluginManifest(ECHO, { exports: { '.': './dist/index.js' } }),
      echoFiles,
    );
    expect(
      readNativePlugins([{ package: '@example/echo' }], project)[0]!.dir,
    ).toBe(realpathSync(path.join(root, 'node_modules/@example/echo')));
  });

  it('reads a linked package from the folder it links to, as pnpm installs one', () => {
    const store = path.join(root, 'store/echo');
    mkdirSync(path.dirname(store), { recursive: true });
    installPackage('echo', pluginManifest(ECHO), echoFiles, store);
    mkdirSync(path.join(root, 'node_modules'));
    symlinkSync(
      path.join(store, 'node_modules/echo'),
      path.join(root, 'node_modules/echo'),
    );
    expect(readPackages('echo')[0]!.dir).toBe(
      realpathSync(path.join(store, 'node_modules/echo')),
    );
  });

  it('rejects anything but the package on its entry: the package describes itself', () => {
    installPackage('echo', pluginManifest(ECHO), echoFiles);
    expect(() =>
      readNativePlugins([{ package: 'echo', ios: {} } as never], root),
    ).toThrow(
      new NativeConfigError(
        'nativePlugins entry "echo" has "ios". An entry for a package takes "package" alone: the package says what it adds to each platform in its own package.json, under angularLynx.nativePlugin.',
      ),
    );
  });

  it("rejects a name that isn't an npm package's, which could reach outside node_modules", () => {
    for (const name of ['../native', 'Echo', '@example', '@example/']) {
      expect(() => readPackages(name)).toThrow(
        new NativeConfigError(
          `nativePlugins entry "${name}" is not an npm package's name, e.g. "@example/angular-lynx-greeter".`,
        ),
      );
    }
  });

  it("says when the package isn't installed", () => {
    expect(() => readPackages('@example/echo')).toThrow(
      new NativeConfigError(
        `nativePlugins entry "@example/echo" is not installed: no node_modules folder from the project's up has it. Install it (npm install @example/echo), or take it out of nativePlugins.`,
      ),
    );
  });

  it("refuses a package.json that isn't a JSON object", () => {
    for (const manifest of ['{', '[]']) {
      installPackage('echo', manifest);
      expect(() => readPackages('echo')).toThrow(
        new NativeConfigError(
          `nativePlugins entry "echo": echo's package.json is not a JSON object.`,
        ),
      );
    }
  });

  it("refuses a package that isn't a native plugin", () => {
    for (const manifest of [
      { version: '1.0.0' },
      { version: '1.0.0', angularLynx: 'yes' },
      { version: '1.0.0', angularLynx: { core: CORE } },
    ]) {
      installPackage('echo', manifest);
      expect(() => readPackages('echo')).toThrow(
        new NativeConfigError(
          `nativePlugins entry "echo": echo has no angularLynx.nativePlugin in its package.json, so it isn't an AngularLynx native plugin. A plugin package describes its native code there.`,
        ),
      );
    }
  });

  it('refuses a package without a version, which the build records', () => {
    installPackage('echo', { ...pluginManifest(ECHO), version: undefined });
    expect(() => readPackages('echo')).toThrow(
      new NativeConfigError(
        `nativePlugins entry "echo": echo's package.json has no version, which the build records the plugin by.`,
      ),
    );
  });

  it('refuses a package without a range of versions it supports', () => {
    for (const core of [undefined, '', ' ', 'twenty-two', 22]) {
      installPackage('echo', {
        version: '1.2.0',
        angularLynx: { core, nativePlugin: ECHO },
      });
      expect(() => readPackages('echo')).toThrow(
        new NativeConfigError(
          `nativePlugins entry "echo": echo's package.json has no angularLynx.core, the range of ${PACKAGE_NAME} versions the plugin supports, e.g. "^22.3.0".`,
        ),
      );
    }
  });

  it("refuses a package for other versions, before keys it may have that this one doesn't know", () => {
    const later = `>=${Number(PACKAGE_VERSION.split('.')[0]) + 1}.0.0`;
    installPackage('echo', {
      version: '2.0.0',
      angularLynx: { core: later, nativePlugin: ECHO, runtime: {} },
    });
    expect(() => readPackages('echo')).toThrow(
      new NativeConfigError(
        `nativePlugins entry "echo": echo 2.0.0 supports ${PACKAGE_NAME} ${later}, and this app has ${PACKAGE_VERSION}. Install a version of echo that supports ${PACKAGE_VERSION}.`,
      ),
    );
  });

  it('takes any range that has this version', () => {
    for (const core of [
      CORE,
      '*',
      `>=${PACKAGE_VERSION}`,
      `~${PACKAGE_VERSION}`,
    ]) {
      installPackage(
        'echo',
        {
          version: '1.2.0',
          angularLynx: { core, nativePlugin: ECHO },
        },
        echoFiles,
      );
      expect(readPackages('echo')).toHaveLength(1);
    }
  });

  it("rejects a key of angularLynx it doesn't read, so a typo isn't ignored", () => {
    installPackage('echo', pluginManifest(ECHO, {}), echoFiles);
    installPackage(
      'echo',
      {
        version: '1.2.0',
        angularLynx: { core: CORE, nativePlugin: ECHO, nativePlugins: {} },
      },
      echoFiles,
    );
    expect(() => readPackages('echo')).toThrow(
      new NativeConfigError(
        `nativePlugins entry "echo": echo's package.json has angularLynx.nativePlugins, which ${PACKAGE_NAME} ${PACKAGE_VERSION} doesn't read. angularLynx takes "core" and "nativePlugin".`,
      ),
    );
  });

  it('rejects a nativePlugin that is not an object, or has keys of its own', () => {
    installPackage('echo', pluginManifest(['ios']));
    expect(() => readPackages('echo')).toThrow(
      new NativeConfigError(
        `nativePlugins entry "echo": echo's angularLynx.nativePlugin must be an object, with the "ios" and "android" a nativePlugins entry takes.`,
      ),
    );
    installPackage('echo', pluginManifest({ ...ECHO, path: 'native' }));
    expect(() => readPackages('echo')).toThrow(
      new NativeConfigError(
        `nativePlugins entry "echo": echo's angularLynx.nativePlugin has "path". It takes "ios" and "android", as a nativePlugins entry does, with folders relative to the package's.`,
      ),
    );
  });

  it("checks each platform as a folder's entry is checked, naming the package's manifest", () => {
    installPackage(
      'echo',
      pluginManifest({ ios: { modules: { LynxEcho: 'EchoModule' } } }),
    );
    expect(() => readPackages('echo')).toThrow(
      new NativeConfigError(
        `nativePlugins entry "echo": echo's angularLynx.nativePlugin: ios.modules "LynxEcho": Lynx is the prefix of the shell's and Lynx's own modules. Name the module after your app or library.`,
      ),
    );
    // A folder outside the package, such as another package's.
    installPackage('echo', pluginManifest({ ios: { sourceDir: '../other' } }));
    installPackage('other', { version: '1.0.0' });
    expect(() => readPackages('echo')).toThrow(
      new NativeConfigError(
        `nativePlugins entry "echo": echo's angularLynx.nativePlugin: ios.sourceDir "../other" is not a folder inside the plugin.`,
      ),
    );
  });

  it('rejects a package named as a folder plugin is, and a module both register', () => {
    plugin('native/example-echo', GREETER, greeterFiles);
    installPackage('@example/echo', pluginManifest(ECHO), echoFiles);
    expect(() =>
      readNativePlugins(
        [entries.get('native/example-echo')!, { package: '@example/echo' }],
        root,
      ),
    ).toThrow(
      new NativeConfigError(
        `nativePlugins entries native/example-echo and @example/echo are both named "example-echo". The generated projects keep each plugin's sources in a folder of its name (capitals aside), and a package's there is its name with the @ left out and the / made a -: rename the app's own plugin's folder, or leave one of the two packages out.`,
      ),
    );

    plugin('native/echo', only('ios', { modules: { Echo: 'OtherModule' } }));
    expect(() =>
      readNativePlugins(
        [{ package: '@example/echo' }, entries.get('native/echo')!],
        root,
      ),
    ).toThrow(
      new NativeConfigError(
        'Both @example/echo and native/echo register the iOS module "Echo". A module name can be registered once.',
      ),
    );
  });
});

describe('pluginInputFiles of a package', () => {
  it("lists its platforms' folders alone, not its JavaScript", () => {
    const dir = realpathSync(
      installPackage(
        'echo',
        pluginManifest({
          ...ECHO,
          android: { ...ECHO.android, resDir: 'native/res' },
        }),
        { ...echoFiles, 'native/res/values/echo.xml': '<resources/>' },
      ),
    );
    expect(
      pluginInputFiles(readPackages('echo')).map(
        ({ absolute, folder }) =>
          `${path.relative(dir, absolute)}${folder ? '/' : ''}`,
      ),
    ).toEqual([
      'native/ios/EchoModule.swift',
      'native/android/com/',
      'native/android/com/example/',
      'native/android/com/example/echo/',
      'native/android/com/example/echo/EchoModule.kt',
      'native/res/values/',
      'native/res/values/echo.xml',
    ]);
  });

  it('lists a folder both platforms take once, and nothing for a package without native folders', () => {
    installPackage(
      'shared',
      pluginManifest({
        ios: { sourceDir: 'native' },
        android: { sourceDir: 'native' },
      }),
      { 'native/Shared.swift': '' },
    );
    installPackage('empty', pluginManifest({}));
    expect(
      pluginInputFiles(readPackages('shared', 'empty')).map(({ absolute }) =>
        path.basename(absolute),
      ),
    ).toEqual(['Shared.swift']);
  });
});

describe('the registration files of plugins from packages', () => {
  it('list each package by its version, in the header', () => {
    installPackage('@example/echo', pluginManifest(ECHO), echoFiles);
    plugin('native/greeter', GREETER, greeterFiles);
    const plugins = readNativePlugins(
      [entries.get('native/greeter')!, { package: '@example/echo' }],
      root,
    );
    for (const file of [
      iosPluginsSwift(plugins),
      androidPluginsKotlin(plugins),
    ]) {
      expect(file).toContain(
        [
          '// project it is yours, and `nativePlugins` no longer applies.',
          '//',
          '// The plugins from npm packages, by the versions whose native code',
          '// this project has:',
          '// Plugin package @example/echo 1.2.0',
          '',
        ].join('\n'),
      );
    }
    // None without a package.
    expect(iosPluginsSwift(read('native/greeter'))).not.toContain(
      'Plugin package',
    );
  });
});

describe('ejectedPluginWarnings', () => {
  /**
   * The ejected project's registration file, written from these plugins.
   */
  const registration = (
    plugins: Parameters<typeof iosPluginsSwift>[0] = [],
  ) => {
    const file = path.join(root, 'ios/App/AngularLynxPlugins.swift');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, iosPluginsSwift(plugins));
    return file;
  };

  const warnings = (entries: NativePluginOptions[], file: string) =>
    ejectedPluginWarnings({
      platform: 'ios',
      entries,
      registration: file,
      projectRoot: root,
    });

  const NOT_APPLIED =
    "nativePlugins doesn't apply to the ejected ios/ project: it builds with the plugins' files and registration eject wrote into it. Change those in ios/ itself.";
  const AGAIN =
    'move ios/ aside, eject again (`ng generate @blotch/angular-lynx:eject --platform ios`) and carry your changes over to the new ios/';

  it('says nothing without plugins, and that nativePlugins no longer applies with folders', () => {
    expect(warnings([], registration())).toEqual([]);
    plugin('native/greeter', GREETER, greeterFiles);
    expect(warnings([entries.get('native/greeter')!], registration())).toEqual([
      NOT_APPLIED,
    ]);
  });

  it('says nothing of a package whose version the project has', () => {
    installPackage('@example/echo', pluginManifest(ECHO), echoFiles);
    const file = registration(readPackages('@example/echo'));
    expect(warnings([{ package: '@example/echo' }], file)).toEqual([]);
  });

  it("says when the project doesn't have a package's native code", () => {
    installPackage('@example/echo', pluginManifest(ECHO), echoFiles);
    const missing = `@example/echo is in nativePlugins, but the ejected ios/ project doesn't have its native code, which eject writes in: the app is built without it. To add it, ${AGAIN}.`;
    expect(warnings([{ package: '@example/echo' }], registration())).toEqual([
      missing,
    ]);
    // Nor a registration file at all.
    expect(
      warnings([{ package: '@example/echo' }], path.join(root, 'none.swift')),
    ).toEqual([missing]);
  });

  it('says when the project has the native code of another version than the one installed', () => {
    installPackage('@example/echo', pluginManifest(ECHO), echoFiles);
    const file = registration(readPackages('@example/echo'));
    plugin('native/greeter', GREETER, greeterFiles);
    installPackage('@example/echo', {
      ...pluginManifest(ECHO),
      version: '1.3.0',
    });
    expect(
      warnings(
        [entries.get('native/greeter')!, { package: '@example/echo' }],
        file,
      ),
    ).toEqual([
      NOT_APPLIED,
      `The ejected ios/ project has the native code of @example/echo 1.2.0, but 1.3.0 is installed, so the app's JavaScript and native code may not match. To bring them in step, ${AGAIN}.`,
    ]);
  });

  it("says when a package the project has isn't installed", () => {
    installPackage('@example/echo', pluginManifest(ECHO), echoFiles);
    const file = registration(readPackages('@example/echo'));
    const gone = `The ejected ios/ project has the native code of @example/echo 1.2.0, but the package isn't installed, so the app's JavaScript and native code may not match. To bring them in step, ${AGAIN}.`;
    // Without a version, or a package.json it can read.
    installPackage('@example/echo', { version: 1 });
    expect(warnings([{ package: '@example/echo' }], file)).toEqual([gone]);
    installPackage('@example/echo', '{');
    expect(warnings([{ package: '@example/echo' }], file)).toEqual([gone]);
    rmSync(path.join(root, 'node_modules'), { recursive: true });
    expect(warnings([{ package: '@example/echo' }], file)).toEqual([gone]);
    // An entry that isn't a package's name is never looked up.
    writeFileSync(file, '// Plugin package ../echo 1.2.0\n');
    expect(warnings([{ package: '../echo' }], file)).toEqual([
      gone.replaceAll('@example/echo', '../echo'),
    ]);
  });
});

describe('unlistedPluginWarnings', () => {
  /**
   * Writes the app's package.json, in `at` (the project root by default).
   */
  const app = (manifest: object | string, at = root) => {
    mkdirSync(at, { recursive: true });
    writeFileSync(
      path.join(at, 'package.json'),
      typeof manifest === 'string' ? manifest : JSON.stringify(manifest),
    );
  };

  const unlisted = (name: string) =>
    `${name} is a native plugin, but nativePlugins doesn't list it, so its native code isn't in the app. To build it in, add { "package": "${name}" } to nativePlugins in angular.json.`;

  it("names each plugin package the app depends on that nativePlugins doesn't list", () => {
    app({
      dependencies: { '@example/echo': '^1.2.0', listed: '^1.0.0', plain: '1' },
      devDependencies: { 'dev-echo': '^1.0.0', missing: '^1.0.0' },
    });
    installPackage('@example/echo', pluginManifest(ECHO));
    installPackage('listed', pluginManifest(ECHO));
    installPackage('dev-echo', pluginManifest(ECHO));
    installPackage('plain', { version: '1.0.0', angularLynx: { core: CORE } });
    expect(unlistedPluginWarnings([{ package: 'listed' }], root)).toEqual([
      unlisted('@example/echo'),
      unlisted('dev-echo'),
    ]);
  });

  it("reads the nearest package.json, a workspace's for a project inside it", () => {
    app({ dependencies: { echo: '^1.2.0' } });
    installPackage('echo', pluginManifest(ECHO));
    plugin('native/greeter', GREETER, greeterFiles);
    const project = path.join(root, 'projects/app');
    mkdirSync(project, { recursive: true });
    expect(
      unlistedPluginWarnings([entries.get('native/greeter')!], project),
    ).toEqual([unlisted('echo')]);
  });

  it('says nothing without dependencies, or a package.json it can read', () => {
    app({ dependencies: ['echo'] });
    installPackage('echo', pluginManifest(ECHO));
    expect(unlistedPluginWarnings([], root)).toEqual([]);
    app('{');
    expect(unlistedPluginWarnings([], root)).toEqual([]);
    app({ dependencies: { echo: '1' } });
    installPackage('echo', '{');
    expect(unlistedPluginWarnings([], root)).toEqual([]);
  });

  it('says nothing for a project with no package.json around it', () => {
    // The file system's root has none, whatever is above the temporary
    // folder.
    expect(unlistedPluginWarnings([], path.parse(root).root)).toEqual([]);
  });
});
