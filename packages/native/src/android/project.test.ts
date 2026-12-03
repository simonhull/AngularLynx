import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { TEMPLATES_DIR } from '../generate.ts';
import { resolveAppOptions } from '../options.ts';
import {
  ANDROID_BIOMETRICS_SOURCES,
  ANDROID_FILE_PICKER_SOURCES,
  ANDROID_BARCODE_SCANNER_SOURCE,
  ANDROID_CANVAS_SOURCES,
  ANDROID_STORE_REVIEW_SOURCE,
  ANDROID_CALENDAR_SOURCE,
  ANDROID_SHARE_TARGET_SOURCE,
  ANDROID_TRACKING_SOURCE,
  ANDROID_NFC_SOURCE,
  ANDROID_IMAGE_PICKER_CAMERA_MARKED,
  ANDROID_AUDIO_RECORDER_SOURCE,
  ANDROID_CONTACTS_SOURCE,
  ANDROID_WIFI_SOURCE,
  ANDROID_GEOLOCATION_SOURCE,
  ANDROID_AUDIO_PLAYBACK_SERVICE_SOURCE,
  ANDROID_MOTION_SOURCE,
  ANDROID_CRYPTO_SOURCE,
  ANDROID_WEBGL_SOURCES,
  androidGenerator,
  biometricsStringsXml,
  ANDROID_PHOTO_LIBRARY_SOURCES,
  deepLinkEntries,
  findAndroidSdk,
  permissionEntries,
  properties,
  queriesEntries,
  propertyValue,
  backgroundAudioEntries,
  backgroundLocationEntries,
  locationRegionEntries,
  ANDROID_LOCATION_REGION_RECEIVER_SOURCE,
  ANDROID_LOCATION_SERVICE_SOURCES,
  shareTargetEntries,
  shareTargetStringsXml,
  shortcutStringsXml,
  shortcutsXml,
  stringResource,
  usesPermissions,
} from './project.ts';

const app = (options = {}) =>
  resolveAppOptions(options, { projectName: 'my-app' });

describe('properties', () => {
  it('writes the identity build.gradle.kts reads', () => {
    expect(
      properties(
        app({
          appId: 'com.example.app',
          version: '1.2.0',
          buildNumber: 42,
          appName: 'My App',
          orientation: 'landscape',
        }),
      ),
    ).toContain(
      [
        'applicationId=com.example.app',
        'versionName=1.2.0',
        'versionCode=42',
        'appName=My App',
        'screenOrientation=sensorLandscape',
        'edgeToEdge=true',
        'textScaling=true',
        'maxTextScale=0',
      ].join('\n'),
    );
  });

  it('tells the shell to keep the page inside the safe area', () => {
    expect(properties(app({ edgeToEdge: false }))).toContain(
      'edgeToEdge=false',
    );
  });

  it("tells the shell the text scale's cap, or that it's off", () => {
    expect(properties(app({ textScaling: { max: 1.6 } }))).toContain(
      'textScaling=true\nmaxTextScale=1.6',
    );
    expect(properties(app({ textScaling: false }))).toContain(
      'textScaling=false\nmaxTextScale=0',
    );
  });

  it('escapes what Properties.load would misread', () => {
    expect(propertyValue('Café 日記 \\ a\nb')).toBe(
      'Caf\\u00e9 \\u65e5\\u8a18 \\\\ a\\nb',
    );
  });
});

describe('permissionEntries', () => {
  it('declares each permission once, and its hardware as optional', () => {
    expect(
      permissionEntries(app({ permissions: { camera: 'x', location: 'y' } })),
    ).toBe(
      [
        '<uses-permission android:name="android.permission.CAMERA" />',
        '<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />',
        '<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />',
        '<uses-feature android:name="android.hardware.camera" android:required="false" />',
        '<uses-feature android:name="android.hardware.location" android:required="false" />',
      ].join('\n'),
    );
    expect(permissionEntries(app())).toBe('');
  });

  it('declares AD_ID for tracking', () => {
    expect(
      permissionEntries(app({ permissions: { tracking: 'Shows you ads' } })),
    ).toBe(
      '<uses-permission android:name="com.google.android.gms.permission.AD_ID" />',
    );
  });

  // Google Play still offers the app to a phone without NFC, where LynxNfc
  // says unsupported.
  it('declares NFC, and the NFC feature as not required, for nfc', () => {
    expect(
      permissionEntries(app({ permissions: { nfc: 'Reads cards' } })),
    ).toBe(
      [
        '<uses-permission android:name="android.permission.NFC" />',
        '<uses-feature android:name="android.hardware.nfc" android:required="false" />',
      ].join('\n'),
    );
  });

  it('declares USE_BIOMETRIC for biometrics', () => {
    expect(
      permissionEntries(app({ permissions: { biometrics: 'Unlock' } })),
    ).toBe(
      '<uses-permission android:name="android.permission.USE_BIOMETRIC" />',
    );
  });

  it('declares Bluetooth with the permissions each Android version asks for, and its radio as optional', () => {
    expect(permissionEntries(app({ permissions: { bluetooth: 'x' } }))).toBe(
      [
        '<uses-permission android:name="android.permission.BLUETOOTH" android:maxSdkVersion="30" />',
        '<uses-permission android:name="android.permission.BLUETOOTH_ADMIN" android:maxSdkVersion="30" />',
        '<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" android:maxSdkVersion="30" />',
        '<uses-permission android:name="android.permission.BLUETOOTH_SCAN" android:usesPermissionFlags="neverForLocation" tools:targetApi="s" />',
        '<uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />',
        '<uses-feature android:name="android.hardware.bluetooth_le" android:required="false" />',
      ].join('\n'),
    );
  });

  it("keeps location on every Android version for an app that asks for it besides Bluetooth's", () => {
    for (const permissions of [
      { bluetooth: 'x', location: 'y' },
      { location: 'y', bluetooth: 'x' },
    ]) {
      const entries = permissionEntries(app({ permissions }));
      expect(entries).toContain(
        '<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />',
      );
      expect(entries.match(/ACCESS_FINE_LOCATION/g)).toHaveLength(1);
    }
  });
});

describe('usesPermissions', () => {
  it('keeps an attribute only when every declaration of the name has it', () => {
    expect(
      usesPermissions([
        { name: 'a', maxSdkVersion: 28 },
        { name: 'b', usesPermissionFlags: 'x|y' },
        { name: 'a', maxSdkVersion: 30 },
        { name: 'b', usesPermissionFlags: 'y|z' },
        { name: 'c', maxSdkVersion: 30, usesPermissionFlags: 'x' },
        'c',
        { name: 'd', usesPermissionFlags: 'x' },
        { name: 'd', usesPermissionFlags: 'y' },
      ]),
    ).toEqual([
      '<uses-permission android:name="a" android:maxSdkVersion="30" />',
      '<uses-permission android:name="b" android:usesPermissionFlags="y" tools:targetApi="s" />',
      '<uses-permission android:name="c" />',
      '<uses-permission android:name="d" />',
    ]);
  });

  it('escapes names and flags', () => {
    expect(
      usesPermissions([{ name: 'a"b', usesPermissionFlags: '<x>' }]),
    ).toEqual([
      '<uses-permission android:name="a&quot;b" android:usesPermissionFlags="&lt;x&gt;" tools:targetApi="s" />',
    ]);
  });
});

describe('permissionEntries and the photo library', () => {
  it('declares nothing for photos', () => {
    // Google Play rejects READ_MEDIA_IMAGES without a core need: the Photo
    // Picker needs no permission.
    expect(permissionEntries(app({ permissions: { photos: 'x' } }))).toBe('');
  });

  it('declares the storage permissions for savePhotos, up to Android 9 only', () => {
    // Android 7 to 9 need them to add to MediaStore (issue #968): WRITE, and
    // READ, without which Android 8 and 9 don't mount storage writable; from
    // Android 10 an app adds its own media without either.
    expect(
      permissionEntries(app({ permissions: { photos: 'x', savePhotos: 'y' } })),
    ).toBe(
      [
        '<uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="28" />',
        '<uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />',
      ].join('\n'),
    );
  });
});

describe('androidGenerator and the photo library', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'angular-lynx-android-'));
    cpSync(path.join(TEMPLATES_DIR, 'android'), dir, { recursive: true });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const shell = path.join('app/src/main/java/dev/angularlynx/shell');
  const read = (file: string) => readFileSync(path.join(dir, file), 'utf8');

  it('keeps the module and its registration for an app with savePhotos', () => {
    const withSave = app({ permissions: { savePhotos: 'Save your edits' } });
    androidGenerator.configure(dir, withSave, dir);
    androidGenerator.leaveOut(
      dir,
      { canvas: true, webgl: true, secureRandom: true },
      withSave,
    );
    for (const file of ANDROID_PHOTO_LIBRARY_SOURCES) {
      expect(existsSync(path.join(dir, shell, file))).toBe(true);
    }
    expect(read(`${shell}/MainActivity.kt`)).toContain(
      'registerModule(PhotoLibraryModule.NAME, PhotoLibraryModule::class.java, permissionHost)',
    );
  });

  it('takes them out of an app without savePhotos', () => {
    androidGenerator.configure(dir, app(), dir);
    androidGenerator.leaveOut(
      dir,
      { canvas: true, webgl: true, secureRandom: true },
      app(),
    );
    for (const file of ANDROID_PHOTO_LIBRARY_SOURCES) {
      expect(existsSync(path.join(dir, shell, file))).toBe(false);
    }
    const activity = read(`${shell}/MainActivity.kt`);
    expect(activity).not.toContain('angular-lynx:photo-library');
    expect(activity).toContain('registerModule(ShareModule.NAME');
    for (const file of readdirSync(path.join(dir, shell))) {
      const source = read(path.join(shell, file))
        .replace(/\/\/.*$/gm, '')
        .replace(/\/\*[\s\S]*?\*\//g, '');
      expect(source, file).not.toMatch(/\bPhotoLibraryModule\b/);
    }
  });
});

describe('biometricsStringsXml', () => {
  it('holds the reason as a string resource', () => {
    expect(biometricsStringsXml("Unlock Dad's notes & more")).toContain(
      '<string name="angular_lynx_biometrics_reason">Unlock Dad\\\'s notes &amp; more</string>',
    );
  });
});

describe('androidGenerator and biometrics', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'angular-lynx-android-'));
    cpSync(path.join(TEMPLATES_DIR, 'android'), dir, { recursive: true });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const shell = path.join('app/src/main/java/dev/angularlynx/shell');
  const read = (file: string) => readFileSync(path.join(dir, file), 'utf8');
  const strings = 'app/src/main/res/values/biometrics.xml';

  it('keeps the module, AndroidX Biometric and its registration, with the reason', () => {
    const withBiometrics = app({
      permissions: { biometrics: 'Unlock your notes' },
    });
    androidGenerator.configure(dir, withBiometrics, dir);
    androidGenerator.leaveOut(
      dir,
      { canvas: true, webgl: true, secureRandom: true },
      withBiometrics,
    );
    for (const file of ANDROID_BIOMETRICS_SOURCES) {
      expect(existsSync(path.join(dir, shell, file))).toBe(true);
    }
    expect(read(`${shell}/MainActivity.kt`)).toContain(
      'registerModule(BiometricsModule.NAME',
    );
    expect(read('app/build.gradle.kts')).toContain('androidx.biometric');
    expect(read(strings)).toContain('>Unlock your notes</string>');
    expect(read('app/src/main/AndroidManifest.xml')).toContain(
      'android.permission.USE_BIOMETRIC',
    );
  });

  it('takes them all out of an app without biometrics', () => {
    androidGenerator.configure(dir, app(), dir);
    androidGenerator.leaveOut(
      dir,
      { canvas: true, webgl: true, secureRandom: true },
      app(),
    );
    for (const file of ANDROID_BIOMETRICS_SOURCES) {
      expect(existsSync(path.join(dir, shell, file))).toBe(false);
    }
    expect(existsSync(path.join(dir, strings))).toBe(false);
    const activity = read(`${shell}/MainActivity.kt`);
    expect(activity).not.toContain('angular-lynx:biometrics');
    expect(activity).not.toContain('registerModule(BiometricsModule');
    // The modules around them stay.
    expect(activity).toContain('registerModule(ShareModule.NAME');
    expect(read('app/build.gradle.kts')).not.toMatch(
      /androidx\.biometric|angular-lynx:biometrics/,
    );
    expect(read('app/build.gradle.kts')).toContain('androidx.exifinterface');
    // Nothing left names what went.
    for (const file of readdirSync(path.join(dir, shell))) {
      const source = read(path.join(shell, file))
        .replace(/\/\/.*$/gm, '')
        .replace(/\/\*[\s\S]*?\*\//g, '');
      expect(source, file).not.toMatch(
        /\bBiometricsModule\b|androidx\.biometric|angular_lynx_biometrics_reason/,
      );
    }
  });
});

describe('androidGenerator and the file picker', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'angular-lynx-android-'));
    cpSync(path.join(TEMPLATES_DIR, 'android'), dir, { recursive: true });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const shell = path.join('app/src/main/java/dev/angularlynx/shell');
  const read = (file: string) => readFileSync(path.join(dir, file), 'utf8');

  it('keeps the module, its launcher and its registration in an app with filePicker', () => {
    const withFiles = app({ filePicker: true });
    androidGenerator.configure(dir, withFiles, dir);
    androidGenerator.leaveOut(
      dir,
      { canvas: true, webgl: true, secureRandom: true },
      withFiles,
    );
    for (const file of ANDROID_FILE_PICKER_SOURCES) {
      expect(existsSync(path.join(dir, shell, file))).toBe(true);
    }
    const activity = read(`${shell}/MainActivity.kt`);
    expect(activity).toContain('registerModule(FilePickerModule.NAME');
    expect(activity).toContain('FilePickerModule.Host');
  });

  it('takes them all out of an app without filePicker', () => {
    androidGenerator.configure(dir, app(), dir);
    androidGenerator.leaveOut(
      dir,
      { canvas: true, webgl: true, secureRandom: true },
      app(),
    );
    for (const file of ANDROID_FILE_PICKER_SOURCES) {
      expect(existsSync(path.join(dir, shell, file))).toBe(false);
    }
    const activity = read(`${shell}/MainActivity.kt`);
    expect(activity).not.toContain('angular-lynx:file-picker');
    // The Photo Picker's launcher, beside it, stays.
    expect(activity).toContain('registerModule(ImagePickerModule.NAME');
    for (const file of readdirSync(path.join(dir, shell))) {
      const source = read(path.join(shell, file))
        .replace(/\/\/.*$/gm, '')
        .replace(/\/\*[\s\S]*?\*\//g, '');
      expect(source, file).not.toMatch(
        /\bFilePickerModule\b|filePickerHost|documentLauncher/,
      );
    }
  });
});

describe('deepLinkEntries', () => {
  it('writes one VIEW intent filter for all schemes', () => {
    expect(deepLinkEntries(app({ deepLinkSchemes: ['a', 'b'] }))).toBe(
      [
        '<intent-filter>',
        '    <action android:name="android.intent.action.VIEW" />',
        '    <category android:name="android.intent.category.DEFAULT" />',
        '    <category android:name="android.intent.category.BROWSABLE" />',
        '    <data android:scheme="a" />',
        '    <data android:scheme="b" />',
        '</intent-filter>',
      ].join('\n'),
    );
    expect(deepLinkEntries(app())).toBe('');
  });

  it('writes a verified https filter for the app link domains', () => {
    expect(
      deepLinkEntries(
        app({
          deepLinkSchemes: ['a'],
          appLinkDomains: ['example.com', '*.example.com'],
        }),
      ),
    ).toBe(
      [
        '<intent-filter>',
        '    <action android:name="android.intent.action.VIEW" />',
        '    <category android:name="android.intent.category.DEFAULT" />',
        '    <category android:name="android.intent.category.BROWSABLE" />',
        '    <data android:scheme="a" />',
        '</intent-filter>',
        '<intent-filter android:autoVerify="true">',
        '    <action android:name="android.intent.action.VIEW" />',
        '    <category android:name="android.intent.category.DEFAULT" />',
        '    <category android:name="android.intent.category.BROWSABLE" />',
        '    <data android:scheme="https" />',
        '    <data android:host="example.com" />',
        '    <data android:host="*.example.com" />',
        '</intent-filter>',
      ].join('\n'),
    );
    // Without schemes, the app links' filter alone.
    expect(
      deepLinkEntries(app({ appLinkDomains: ['example.com'] })).startsWith(
        '<intent-filter android:autoVerify="true">',
      ),
    ).toBe(true);
  });
});

describe('queriesEntries', () => {
  it('asks about the apps that open each scheme', () => {
    const entries = queriesEntries(app({ canOpenURLSchemes: ['whatsapp'] }));
    expect(entries.startsWith('<queries>\n')).toBe(true);
    expect(entries.endsWith('\n</queries>')).toBe(true);
    expect(entries).toContain(
      [
        '    <intent>',
        '        <action android:name="android.intent.action.VIEW" />',
        '        <data android:scheme="whatsapp" />',
        '    </intent>',
      ].join('\n'),
    );
    expect(entries.match(/<intent>/g)).toHaveLength(6);
  });
});

describe('shortcutsXml', () => {
  const shortcuts = app({
    appId: 'com.example.app',
    shortcuts: [
      { id: 'refresh', title: 'Refresh' },
      {
        id: 'show-photos',
        title: 'Show "my" photos',
        route: '/photos?a=1&b=2',
      },
    ],
  });

  it('points each shortcut at the trampoline activity, with its ID and route', () => {
    expect(shortcutsXml(shortcuts)).toContain(
      [
        '    <shortcut',
        '        android:shortcutId="refresh"',
        '        android:enabled="true"',
        '        android:icon="@mipmap/ic_launcher"',
        '        android:shortcutShortLabel="@string/shortcut_refresh">',
        '        <intent',
        '            android:action="android.intent.action.VIEW"',
        '            android:targetPackage="com.example.app"',
        '            android:targetClass="dev.angularlynx.shell.ShortcutActivity">',
        '            <extra android:name="angularLynxShortcutId" android:value="refresh" />',
        '        </intent>',
        '    </shortcut>',
      ].join('\n'),
    );
    expect(shortcutsXml(shortcuts)).toContain(
      [
        // A hyphen can't be in a resource's name.
        '        android:shortcutShortLabel="@string/shortcut_show_photos">',
        '        <intent',
        '            android:action="android.intent.action.VIEW"',
        '            android:targetPackage="com.example.app"',
        '            android:targetClass="dev.angularlynx.shell.ShortcutActivity">',
        '            <extra android:name="angularLynxShortcutId" android:value="show-photos" />',
        '            <extra android:name="angularLynxShortcutRoute" android:value="/photos?a=1&amp;b=2" />',
      ].join('\n'),
    );
  });

  it('keeps each title in a string resource, which is all a shortcut takes', () => {
    expect(shortcutStringsXml(shortcuts)).toContain(
      [
        '<resources>',
        '    <string name="shortcut_refresh">Refresh</string>',
        '    <string name="shortcut_show_photos">Show \\"my\\" photos</string>',
        '</resources>',
      ].join('\n'),
    );
  });
});

describe('stringResource', () => {
  it('escapes what Android would read as quoting, an escape, a reference or markup', () => {
    expect(stringResource(`Don't "go" back\\`)).toBe(
      `Don\\'t \\"go\\" back\\\\`,
    );
    expect(stringResource('@home')).toBe('\\@home');
    expect(stringResource('?why')).toBe('\\?why');
    expect(stringResource('Q&A <now>')).toBe('Q&amp;A &lt;now&gt;');
    expect(stringResource('mail@home?')).toBe('mail@home?');
  });
});

describe('androidGenerator', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'angular-lynx-android-'));
    cpSync(path.join(TEMPLATES_DIR, 'android'), dir, { recursive: true });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('fills the real template', () => {
    androidGenerator.configure(
      dir,
      app({ permissions: { camera: 'x' }, deepLinkSchemes: ['myapp'] }),
      dir,
    );
    const manifest = readFileSync(
      path.join(dir, 'app/src/main/AndroidManifest.xml'),
      'utf8',
    );
    expect(manifest).toContain('android.permission.CAMERA');
    expect(manifest).toContain('<data android:scheme="myapp" />');
    // <queries> belongs to <manifest>, not to <application>.
    expect(manifest.indexOf('<queries>')).toBeLessThan(
      manifest.indexOf('<application'),
    );
    expect(manifest).toContain('<data android:scheme="mailto" />');
    expect(statSync(path.join(dir, 'gradlew')).mode & 0o111).not.toBe(0);
    expect(androidGenerator.bundleDir(dir)).toBe(
      path.join(dir, 'app/src/main/assets'),
    );
  });

  it("declares Bluetooth's permissions in a manifest that knows the tools namespace", () => {
    androidGenerator.configure(
      dir,
      app({ permissions: { bluetooth: 'x' } }),
      dir,
    );
    const manifest = readFileSync(
      path.join(dir, 'app/src/main/AndroidManifest.xml'),
      'utf8',
    );
    expect(manifest).toContain(
      'xmlns:tools="http://schemas.android.com/tools"',
    );
    expect(manifest).toContain('tools:targetApi="s"');
    expect(manifest).toContain('android.hardware.bluetooth_le');
  });

  it('keeps the Bluetooth module only in an app that asks for Bluetooth', () => {
    const module = path.join(
      dir,
      'app/src/main/java/dev/angularlynx/shell/BluetoothModule.kt',
    );
    writeFileSync(module, 'class BluetoothModule');
    androidGenerator.configure(
      dir,
      app({ permissions: { bluetooth: 'x' } }),
      dir,
    );
    expect(readFileSync(module, 'utf8')).toBe('class BluetoothModule');

    androidGenerator.configure(dir, app({ permissions: { camera: 'x' } }), dir);
    expect(existsSync(module)).toBe(false);
    // Nothing left to remove.
    expect(() => androidGenerator.configure(dir, app(), dir)).not.toThrow();
  });

  it('keeps the crypto module and its registration only in an app that calls getRandomValues', () => {
    const module = path.join(dir, ANDROID_CRYPTO_SOURCE);
    const activity = path.join(
      dir,
      'app/src/main/java/dev/angularlynx/shell/MainActivity.kt',
    );
    /**
     * Generates from a fresh copy of the template, as prepareProject does.
     */
    const generate = (secureRandom: boolean) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'android'), dir, { recursive: true });
      const resolved = app();
      androidGenerator.configure(dir, resolved, dir);
      androidGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom },
        resolved,
      );
    };

    generate(true);
    expect(existsSync(module)).toBe(true);
    expect(readFileSync(module, 'utf8')).toContain('SecureRandom()');
    expect(readFileSync(activity, 'utf8')).toContain(
      'registerModule(CryptoModule.NAME',
    );

    generate(false);
    expect(existsSync(module)).toBe(false);
    const kept = readFileSync(activity, 'utf8');
    expect(kept).not.toContain('CryptoModule');
    expect(kept).not.toContain('angular-lynx:secure-random');
    // The modules around it stay.
    expect(kept).toContain('registerModule(AssetsModule.NAME');
    expect(kept).toContain('setEnableMTSModule(true)');
  });

  it('keeps the background audio service, declared with its permissions, only in an app with backgroundAudio', () => {
    const service = path.join(dir, ANDROID_AUDIO_PLAYBACK_SERVICE_SOURCE);
    const manifestPath = path.join(dir, 'app/src/main/AndroidManifest.xml');
    const generate = (options: object) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'android'), dir, { recursive: true });
      const resolved = app(options);
      androidGenerator.configure(dir, resolved, dir);
      androidGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom: true },
        resolved,
      );
    };

    generate({ backgroundAudio: true });
    expect(existsSync(service)).toBe(true);
    const manifest = readFileSync(manifestPath, 'utf8');
    for (const permission of [
      'FOREGROUND_SERVICE',
      'FOREGROUND_SERVICE_MEDIA_PLAYBACK',
      'WAKE_LOCK',
    ]) {
      expect(manifest).toContain(
        `<uses-permission android:name="android.permission.${permission}" />`,
      );
    }
    // The service belongs to <application>, and the permissions to
    // <manifest>.
    expect(
      manifest.indexOf('android:name=".AudioPlaybackService"'),
    ).toBeGreaterThan(manifest.indexOf('<application'));
    expect(manifest.indexOf('FOREGROUND_SERVICE')).toBeLessThan(
      manifest.indexOf('<application'),
    );

    generate({});
    expect(existsSync(service)).toBe(false);
    const without = readFileSync(manifestPath, 'utf8');
    expect(without).not.toContain('android:name=".AudioPlaybackService"');
    expect(without).not.toContain('FOREGROUND_SERVICE');
    expect(without).not.toContain('WAKE_LOCK');
    // The player itself is in every app.
    expect(
      readFileSync(
        path.join(
          dir,
          'app/src/main/java/dev/angularlynx/shell/MainActivity.kt',
        ),
        'utf8',
      ),
    ).toContain('registerModule(AudioPlayerModule.NAME');
  });

  it('keeps the motion module and its registration only in an app with motion', () => {
    const module = path.join(dir, ANDROID_MOTION_SOURCE);
    const activity = path.join(
      dir,
      'app/src/main/java/dev/angularlynx/shell/MainActivity.kt',
    );
    /**
     * Generates from a fresh copy of the template, as prepareProject does.
     */
    const generate = (options: object) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'android'), dir, { recursive: true });
      const resolved = app(options);
      androidGenerator.configure(dir, resolved, dir);
      androidGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom: true },
        resolved,
      );
    };

    generate({ motion: true });
    expect(existsSync(module)).toBe(true);
    expect(readFileSync(activity, 'utf8')).toContain(
      'registerModule(MotionModule.NAME',
    );

    generate({});
    expect(existsSync(module)).toBe(false);
    const kept = readFileSync(activity, 'utf8');
    expect(kept).not.toContain('MotionModule::class');
    expect(kept).not.toContain('angular-lynx:motion');
    // The canvas's marked lines are another feature's, kept with the canvas.
    expect(kept).toContain('// angular-lynx:canvas');
  });

  it("keeps the barcode scanner's module and library only with the camera permission", () => {
    const module = path.join(dir, ANDROID_BARCODE_SCANNER_SOURCE);
    const buildFile = path.join(dir, 'app/build.gradle.kts');
    // In the template, so a renamed file can't stay in every app unnoticed.
    expect(existsSync(module)).toBe(true);
    androidGenerator.configure(dir, app({ permissions: { camera: 'x' } }), dir);
    expect(existsSync(module)).toBe(true);
    expect(readFileSync(buildFile, 'utf8')).toContain(
      'play-services-code-scanner',
    );

    androidGenerator.configure(dir, app(), dir);
    expect(existsSync(module)).toBe(false);
    const gradle = readFileSync(buildFile, 'utf8');
    expect(gradle).not.toContain('play-services-code-scanner');
    expect(gradle).not.toContain('angular-lynx:barcode-scanner');
    // Configuring the same copy again leaves it as it is.
    androidGenerator.configure(dir, app(), dir);
    expect(readFileSync(buildFile, 'utf8')).toBe(gradle);
    // MainActivity looks the module up by name, so it builds without it.
    const activity = readFileSync(
      path.join(dir, 'app/src/main/java/dev/angularlynx/shell/MainActivity.kt'),
      'utf8',
    );
    expect(activity).toContain('"dev.angularlynx.shell.BarcodeScannerModule"');
    expect(activity).not.toContain('BarcodeScannerModule::class');
  });

  it("keeps the store review module, its registration and Play's review library only in an app with storeReview", () => {
    const module = path.join(dir, ANDROID_STORE_REVIEW_SOURCE);
    const activity = path.join(
      dir,
      'app/src/main/java/dev/angularlynx/shell/MainActivity.kt',
    );
    const gradle = path.join(dir, 'app/build.gradle.kts');
    /**
     * Generates from a fresh copy of the template, as prepareProject does.
     */
    const generate = (options: object) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'android'), dir, { recursive: true });
      const resolved = app(options);
      androidGenerator.configure(dir, resolved, dir);
      androidGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom: true },
        resolved,
      );
    };

    generate({ storeReview: true });
    expect(existsSync(module)).toBe(true);
    expect(readFileSync(activity, 'utf8')).toContain(
      'registerModule(StoreReviewModule.NAME',
    );
    expect(readFileSync(gradle, 'utf8')).toContain(
      'com.google.android.play:review:',
    );

    generate({});
    expect(existsSync(module)).toBe(false);
    const kept = readFileSync(activity, 'utf8');
    expect(kept).not.toContain('StoreReviewModule::class');
    expect(kept).not.toContain('angular-lynx:store-review');
    expect(readFileSync(gradle, 'utf8')).not.toContain(
      'com.google.android.play',
    );
    // The canvas's marked lines are another feature's, kept with the canvas.
    expect(kept).toContain('// angular-lynx:canvas');
  });

  it('keeps the tracking module, its registration and the advertising ID library only in an app with permissions.tracking', () => {
    const module = path.join(dir, ANDROID_TRACKING_SOURCE);
    const read = (file: string) => readFileSync(path.join(dir, file), 'utf8');
    const activity = 'app/src/main/java/dev/angularlynx/shell/MainActivity.kt';
    const generate = (options: object) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'android'), dir, { recursive: true });
      const resolved = app(options);
      androidGenerator.configure(dir, resolved, dir);
      androidGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom: true },
        resolved,
      );
    };

    generate({ permissions: { tracking: 'Shows you ads' } });
    expect(existsSync(module)).toBe(true);
    expect(read(activity)).toContain('registerModule(TrackingModule.NAME');
    expect(read('app/build.gradle.kts')).toContain(
      'play-services-ads-identifier',
    );
    expect(read('app/src/main/AndroidManifest.xml')).toContain(
      'com.google.android.gms.permission.AD_ID',
    );

    generate({});
    expect(existsSync(module)).toBe(false);
    expect(read(activity)).not.toMatch(/TrackingModule|angular-lynx:tracking/);
    expect(read(activity)).toContain('// angular-lynx:canvas');
    expect(read('app/build.gradle.kts')).not.toMatch(
      /play-services-ads-identifier|angular-lynx:tracking/,
    );
    expect(read('app/src/main/AndroidManifest.xml')).not.toContain('AD_ID');
  });

  it('keeps the Wi-Fi module, its registration and its permissions only in an app with wifi, and only the parts it turns on', () => {
    const module = path.join(dir, ANDROID_WIFI_SOURCE);
    const read = (file: string) => readFileSync(path.join(dir, file), 'utf8');
    const activity = 'app/src/main/java/dev/angularlynx/shell/MainActivity.kt';
    const manifest = 'app/src/main/AndroidManifest.xml';
    const location = { location: 'Find your Wi-Fi network' };
    const generate = (options: object) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'android'), dir, { recursive: true });
      const resolved = app(options);
      androidGenerator.configure(dir, resolved, dir);
      androidGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom: true },
        resolved,
      );
    };

    generate({
      permissions: location,
      wifi: { join: true, readCurrentNetwork: true },
    });
    expect(read(ANDROID_WIFI_SOURCE)).toContain('fun currentNetwork(');
    expect(read(ANDROID_WIFI_SOURCE)).toContain('fun join(');
    // With the activity's permission prompt, which a read asks for the
    // location through (issue #990).
    expect(read(activity)).toContain(
      'registerModule(WifiModule.NAME, WifiModule::class.java, permissionHost)',
    );
    for (const permission of [
      'ACCESS_WIFI_STATE',
      'CHANGE_WIFI_STATE',
      'ACCESS_NETWORK_STATE',
      'CHANGE_NETWORK_STATE',
      'ACCESS_FINE_LOCATION',
    ]) {
      expect(read(manifest)).toContain(`android.permission.${permission}"`);
    }
    // Once, though both parts need it, and the network state once, though
    // the template declares it for LynxNetwork too.
    expect(read(manifest).match(/ACCESS_WIFI_STATE/g)).toHaveLength(1);
    expect(
      read(manifest).match(/"android\.permission\.ACCESS_NETWORK_STATE"/g),
    ).toHaveLength(1);
    expect(read(manifest)).toContain(
      '<uses-feature android:name="android.hardware.wifi" android:required="false" />',
    );

    // Joining only: no location code, which needs a permission it hasn't.
    generate({ wifi: { join: true } });
    const joinOnly = read(ANDROID_WIFI_SOURCE);
    expect(joinOnly).toContain('fun join(');
    expect(joinOnly).not.toMatch(
      /fun currentNetwork|LocationManager\b|Manifest\.permission|as\? PermissionHost|^\s*\/\/ angular-lynx:wifi-read/m,
    );
    // It still gives up the networks it joined when Lynx lets it go.
    expect(joinOnly).toMatch(/override fun destroy\(\)[\s\S]*request\.release/);
    expect(read(manifest)).toContain('CHANGE_WIFI_STATE');
    expect(read(manifest)).not.toContain('LOCATION');

    // Reading only: nothing that changes the phone's networks.
    generate({ permissions: location, wifi: { readCurrentNetwork: true } });
    const readOnly = read(ANDROID_WIFI_SOURCE);
    expect(readOnly).toContain('fun currentNetwork(');
    expect(readOnly).not.toMatch(
      /fun join|fun leave|WifiNetworkSpecifier\.Builder|requests\.clear|^\s*\/\/ angular-lynx:wifi-join/m,
    );
    expect(readOnly).toContain('requestPermissions(LOCATION_PERMISSIONS)');
    expect(read(manifest)).toContain('ACCESS_WIFI_STATE');
    expect(read(manifest)).not.toMatch(
      /CHANGE_WIFI_STATE|CHANGE_NETWORK_STATE/,
    );

    generate({});
    expect(existsSync(module)).toBe(false);
    expect(read(activity)).not.toMatch(/WifiModule|angular-lynx:wifi/);
    expect(read(activity)).toContain('// angular-lynx:canvas');
    expect(read(manifest)).not.toMatch(
      /WIFI|CHANGE_NETWORK_STATE|hardware\.wifi/,
    );
    // Every app reads whether the phone is online (LynxNetwork).
    expect(read(manifest)).toContain(
      '<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />',
    );
  });

  it('keeps the calendar module, its launcher and its registration only in an app with calendar', () => {
    const module = path.join(dir, ANDROID_CALENDAR_SOURCE);
    const activity = path.join(
      dir,
      'app/src/main/java/dev/angularlynx/shell/MainActivity.kt',
    );
    const generate = (options: object) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'android'), dir, { recursive: true });
      const resolved = app(options);
      androidGenerator.configure(dir, resolved, dir);
      androidGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom: true },
        resolved,
      );
    };

    generate({ calendar: true });
    expect(existsSync(module)).toBe(true);
    const withCalendar = readFileSync(activity, 'utf8');
    expect(withCalendar).toContain('registerModule(CalendarModule.NAME');
    expect(withCalendar).toContain('CalendarModule.Host');

    generate({});
    expect(existsSync(module)).toBe(false);
    const kept = readFileSync(activity, 'utf8');
    expect(kept).not.toContain('CalendarModule');
    expect(kept).not.toContain('angular-lynx:calendar');
    expect(kept).toContain('// angular-lynx:canvas');
  });

  it('puts the app in share sheets, with its module and types, only in an app with shareTarget', () => {
    const module = path.join(dir, ANDROID_SHARE_TARGET_SOURCE);
    const strings = path.join(dir, 'app/src/main/res/values/share_target.xml');
    const manifest = path.join(dir, 'app/src/main/AndroidManifest.xml');
    const activity = path.join(
      dir,
      'app/src/main/java/dev/angularlynx/shell/MainActivity.kt',
    );
    const generate = (options: object) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'android'), dir, { recursive: true });
      const resolved = app(options);
      androidGenerator.configure(dir, resolved, dir);
      androidGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom: true },
        resolved,
      );
    };

    generate({ shareTarget: { mimeTypes: ['image/*', 'text/uri-list'] } });
    expect(existsSync(module)).toBe(true);
    expect(readFileSync(strings, 'utf8')).toBe(
      shareTargetStringsXml(['image/*', 'text/uri-list']),
    );
    expect(readFileSync(manifest, 'utf8')).toContain(
      'android.intent.action.SEND_MULTIPLE',
    );
    const withShares = readFileSync(activity, 'utf8');
    expect(withShares).toContain('registerModule(ShareTargetModule.NAME');
    expect(withShares).toContain('ShareTargetModule.receive(this, intent)');

    generate({});
    expect(existsSync(module)).toBe(false);
    expect(existsSync(strings)).toBe(false);
    expect(readFileSync(manifest, 'utf8')).not.toContain(
      'android.intent.action.SEND',
    );
    const kept = readFileSync(activity, 'utf8');
    expect(kept).not.toContain('ShareTargetModule');
    expect(kept).not.toContain('angular-lynx:share-target');
    expect(kept).toContain('// angular-lynx:canvas');
  });

  it('keeps the NFC module and its registration only in an app with permissions.nfc', () => {
    const module = path.join(dir, ANDROID_NFC_SOURCE);
    const activity = path.join(
      dir,
      'app/src/main/java/dev/angularlynx/shell/MainActivity.kt',
    );
    const generate = (options: object) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'android'), dir, { recursive: true });
      const resolved = app(options);
      androidGenerator.configure(dir, resolved, dir);
      androidGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom: true },
        resolved,
      );
    };

    generate({ permissions: { nfc: 'Reads cards' } });
    expect(existsSync(module)).toBe(true);
    expect(readFileSync(activity, 'utf8')).toContain(
      'registerModule(NfcModule.NAME',
    );

    generate({});
    expect(existsSync(module)).toBe(false);
    const kept = readFileSync(activity, 'utf8');
    expect(kept).not.toContain('NfcModule');
    expect(kept).not.toContain('angular-lynx:nfc');
    expect(kept).toContain('// angular-lynx:canvas');
  });

  it("keeps LynxImagePicker's camera only in an app with permissions.camera", () => {
    const module = path.join(dir, ANDROID_IMAGE_PICKER_CAMERA_MARKED[0]);
    const activity = path.join(dir, ANDROID_IMAGE_PICKER_CAMERA_MARKED[1]);
    const paths = path.join(dir, 'app/src/main/res/xml/share_paths.xml');
    const generate = (options: object) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'android'), dir, { recursive: true });
      const resolved = app(options);
      androidGenerator.configure(dir, resolved, dir);
      androidGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom: true },
        resolved,
      );
    };

    generate({ permissions: { camera: 'Takes a photo of the receipt' } });
    expect(readFileSync(module, 'utf8')).toContain('fun takePhoto(');
    expect(readFileSync(activity, 'utf8')).toContain(
      'ActivityResultContracts.TakePicture()',
    );
    // One of the two at a time, including one an activity Android has since
    // recreated opened.
    expect(readFileSync(activity, 'utf8')).toContain(
      'if (imageRequest != null || lostImageRequest != null) return false',
    );
    // A photo taken while Android recreated the activity is kept for
    // recover(), and photos nothing will read are deleted.
    expect(readFileSync(activity, 'utf8')).toContain(
      'ImagePickerModule.keepLostPhoto(lost, taken)',
    );
    expect(readFileSync(activity, 'utf8')).toContain(
      'ImagePickerModule.deleteUnusedPhotos(',
    );
    const withCamera = readFileSync(module, 'utf8');
    // The camera's file is kept, not read, until recover() asks for it.
    expect(withCamera).toContain('settleLost(Taken(file, request))');
    // The photos to delete are listed when the activity starts, so a photo
    // the camera writes after that isn't one of them, and deleted on the
    // worker, which owns what's kept.
    expect(withCamera).toMatch(
      /val listed = cameraFolder\([^\n]*\.listFiles\(\)[\s\S]{0,200}\n\s*worker\.execute \{[\s\S]{0,200}listed\.filter/,
    );
    // The cleanup leaves the file of whatever is kept, however long it has
    // been kept: a recover() that asked in time may be waiting for it behind
    // a read, and handOver(), not the cleanup, decides whether it's too old.
    expect(withCamera).toContain(
      'val kept = setOfNotNull(keep, lostKept?.photo)',
    );
    expect(withCamera).not.toMatch(/fun fresh\(|fresh\(\)/);
    // A photo taken with the camera while nothing went missing replaces what
    // an older request kept, as a pick does.
    expect(withCamera).toMatch(
      /host\.takePicture\([\s\S]*?if \(opened\) forgetLost\(\) else callback\.invoke\(failed\(/,
    );
    expect(readFileSync(paths, 'utf8')).toContain('angular-lynx-camera/');

    generate({});
    const kept = readFileSync(module, 'utf8');
    expect(kept).not.toMatch(
      /fun takePhoto|Manifest\.permission|FileProvider\.|\/\/ angular-lynx:image-picker-camera/,
    );
    // The library picker stays, with what keeps its result when Android
    // recreates the activity.
    expect(kept).toContain('fun pick(');
    expect(kept).toContain('fun recover(');
    expect(kept).not.toMatch(/keepLostPhoto|deleteUnusedPhotos|class Taken/);
    // A picked image is kept as its URI and read only for recover(), so an
    // app that never asks for it doesn't read it.
    const keepLost = /fun keepLost\([\s\S]*?\n {8}\}/.exec(kept)?.[0];
    expect(keepLost).toContain(
      'Picked(context.applicationContext, it, request)',
    );
    expect(keepLost).not.toMatch(/prepare\(|worker\./);
    // A runtime that ends stops waiting, so the photo goes to a live one,
    // and the check and the answer are one step its destroy() can't come
    // between.
    expect(kept).toMatch(
      /override fun destroy\(\) \{\s*synchronized\(this\) \{ destroyed = true \}[\s\S]*?lostWaiting\.removeAll \{ it\.owner === this \}[\s\S]*?super\.destroy\(\)/,
    );
    expect(kept).toMatch(
      /fun answer\(answer: JavaOnlyMap\): Boolean =\s*synchronized\(owner\) \{/,
    );
    // One owner, the worker, holds what's kept and who's waiting: no lock,
    // generation or reading flag to keep in step.
    expect(kept).not.toMatch(/synchronized\(lost\)|lostGeneration|lostReading/);
    expect(kept).toMatch(
      /fun expectLost\(\) =\s*worker\.execute \{\s*lostExpected = true\s*replaceLost\(null\)/,
    );
    expect(kept).toMatch(
      /fun settleLost\(found: Lost\?\) =\s*worker\.execute \{\s*lostExpected = false\s*replaceLost\(found\)\s*handOver\(\)/,
    );
    expect(kept).toMatch(/const val LOST_FOR_MS = /);
    // An ordinary pick replaces what an older request kept, so a later
    // recover() can't get the earlier photo.
    expect(kept).toMatch(
      /host\.pickImage\([\s\S]*?if \(opened\) forgetLost\(\) else callback\.invoke\(failed\(/,
    );
    expect(kept).toMatch(
      /fun forgetLost\(\) = worker\.execute \{ replaceLost\(null\) \}/,
    );
    // The photo goes to the first runtime still running; only then are the
    // others told there's none, and when every one has ended, it's kept for
    // the next to ask, still checked for freshness when that one does.
    const handOver = /private fun handOver\(\) \{[\s\S]*?\n {8}\}/.exec(
      kept,
    )?.[0];
    expect(handOver).toMatch(
      /val taker = inTime\.firstOrNull \{ it\.answer\(answer\) \}[\s\S]*?lostWaiting\.remove\(taker\)\s*replaceLost\(null\)[\s\S]*?lostWaiting\.forEach \{ it\.answer\(canceled\(\)\) \}/,
    );
    // How long it's kept is measured to when each recover() asked, not to
    // when the worker gets to it behind a photo being read, so one that
    // asked in time gets the photo however long it waited its turn.
    expect(kept).toMatch(
      /class Waiter\([\s\S]{0,200}val asked = SystemClock\.elapsedRealtime\(\)/,
    );
    expect(handOver).toContain(
      'val inTime = lostWaiting.filter { it.asked - found.at < LOST_FOR_MS }',
    );
    expect(handOver).not.toContain('fresh()');
    const activityKept = readFileSync(activity, 'utf8');
    expect(activityKept).not.toMatch(
      /TakePicture|takePicture|keepLostPhoto|deleteUnusedPhotos|\/\/ angular-lynx:image-picker-camera/,
    );
    expect(activityKept).toContain('override fun pickImage(');
    expect(activityKept).toContain(
      'ImagePickerModule.keepLost(this, lost, uri)',
    );
    expect(activityKept).toContain('?.save(outState)');
    // A recreated activity keeps waiting for its result until it comes or
    // the activity ends: Android hands the result to the activity that
    // asked for it whenever the picker or the camera closes, and being the
    // top resumed activity is focus, which in multi-window it can have while
    // the camera is still open in the other pane.
    expect(activityKept).not.toMatch(/noImageLost|nothingLost/);
    expect(activityKept).not.toMatch(
      /onTopResumedActivityChanged[^}]*lostImageRequest/,
    );
    // A recreated activity that ends before its result comes stops
    // recover() waiting for it; its camera file goes only when the activity
    // won't be recreated to wait for it again.
    expect(activityKept).toMatch(
      /override fun onDestroy\(\) \{[\s\S]*?lostImageRequest\?\.let \{ ImagePickerModule\.lostLeft\(it, isFinishing\) \}[\s\S]*?super\.onDestroy\(\)/,
    );
    // A result that came and that no runtime has taken goes only to the
    // activity Android recreates in place of the one it reached: it's
    // retired when that activity finishes, and when the app starts afresh,
    // so a later launch in the same process can't recover() it.
    expect(activityKept).toMatch(
      /override fun onDestroy\(\) \{[\s\S]*?if \(isFinishing\) ImagePickerModule\.forgetLost\(\)[\s\S]*?super\.onDestroy\(\)/,
    );
    expect(activityKept).toMatch(
      /if \(savedInstanceState == null\) ImagePickerModule\.forgetLost\(\)/,
    );
    expect(kept).not.toContain('private fun forgetLost');
    expect(kept).toMatch(
      /fun lostLeft\(request: Request, finishing: Boolean\) \{\s*if \(finishing\) request\.photo\?\.let \{ path -> worker\.execute \{ File\(path\)\.delete\(\) \} \}\s*settleLost\(null\)/,
    );
    const pathsKept = readFileSync(paths, 'utf8');
    expect(pathsKept).not.toContain('angular-lynx-camera/');
    expect(pathsKept).toContain('angular-lynx-share/');
  });

  it('keeps the location service, its icon and its permissions only in an app with backgroundLocation', () => {
    const manifestPath = path.join(dir, 'app/src/main/AndroidManifest.xml');
    const generate = (options: object) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'android'), dir, { recursive: true });
      const resolved = app({
        permissions: { location: 'Follows your run' },
        ...options,
      });
      androidGenerator.configure(dir, resolved, dir);
      androidGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom: true },
        resolved,
      );
    };

    generate({ backgroundLocation: true });
    for (const file of ANDROID_LOCATION_SERVICE_SOURCES) {
      expect(existsSync(path.join(dir, file))).toBe(true);
    }
    const manifest = readFileSync(manifestPath, 'utf8');
    for (const permission of [
      'FOREGROUND_SERVICE',
      'FOREGROUND_SERVICE_LOCATION',
    ]) {
      expect(manifest).toContain(
        `<uses-permission android:name="android.permission.${permission}" />`,
      );
    }
    expect(manifest.indexOf('android:name=".LocationService"')).toBeGreaterThan(
      manifest.indexOf('<application'),
    );
    // A foreground service keeps the "while using" location: no
    // background location, which Google Play reviews.
    expect(manifest).not.toContain('ACCESS_BACKGROUND_LOCATION');

    // With background audio too, FOREGROUND_SERVICE is declared once.
    generate({ backgroundLocation: true, backgroundAudio: true });
    expect(
      readFileSync(manifestPath, 'utf8').match(
        /android\.permission\.FOREGROUND_SERVICE"/g,
      ),
    ).toHaveLength(1);

    generate({});
    for (const file of ANDROID_LOCATION_SERVICE_SOURCES) {
      expect(existsSync(path.join(dir, file))).toBe(false);
    }
    const without = readFileSync(manifestPath, 'utf8');
    expect(without).not.toContain('android:name=".LocationService"');
    expect(without).not.toContain('FOREGROUND_SERVICE');
  });

  it('keeps the Always and area code, its receiver and ACCESS_BACKGROUND_LOCATION only in an app with permissions.locationAlways', () => {
    const manifestPath = path.join(dir, 'app/src/main/AndroidManifest.xml');
    const receiver = path.join(dir, ANDROID_LOCATION_REGION_RECEIVER_SOURCE);
    const module = path.join(dir, ANDROID_GEOLOCATION_SOURCE);
    const generate = (permissions: object) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'android'), dir, { recursive: true });
      const resolved = app({ permissions });
      androidGenerator.configure(dir, resolved, dir);
      androidGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom: true },
        resolved,
      );
    };

    generate({ location: 'Shops', locationAlways: 'Arrivals' });
    expect(existsSync(receiver)).toBe(true);
    const manifest = readFileSync(manifestPath, 'utf8');
    expect(manifest).toContain(
      '<uses-permission android:name="android.permission.ACCESS_BACKGROUND_LOCATION" />',
    );
    expect(
      manifest.indexOf('android:name=".GeolocationRegionReceiver"'),
    ).toBeGreaterThan(manifest.indexOf('<application'));
    const kept = readFileSync(module, 'utf8');
    expect(kept).toContain('fun startRegionWatch(');
    expect(kept).toContain('GeolocationRegionReceiver.pendingIntent(');

    generate({ location: 'Shops' });
    expect(existsSync(receiver)).toBe(false);
    const without = readFileSync(manifestPath, 'utf8');
    expect(without).not.toContain('ACCESS_BACKGROUND_LOCATION');
    expect(without).not.toContain('android:name=".GeolocationRegionReceiver"');
    const stripped = readFileSync(module, 'utf8');
    expect(stripped).not.toContain('fun startRegionWatch(');
    expect(stripped).not.toContain('GeolocationRegionReceiver');
    expect(stripped).not.toMatch(/^\s*\/\/ \/?angular-lynx:location-always$/m);
    // What "while using the app" allows stays.
    expect(stripped).toContain('fun startWatch(');

    // Without the module, there are no markers to take out.
    generate({});
    expect(existsSync(receiver)).toBe(false);
    expect(existsSync(module)).toBe(false);
  });

  it('keeps the geolocation module, its registration and the location permissions only in an app with permissions.location', () => {
    const module = path.join(dir, ANDROID_GEOLOCATION_SOURCE);
    const read = (file: string) => readFileSync(path.join(dir, file), 'utf8');
    const activity = 'app/src/main/java/dev/angularlynx/shell/MainActivity.kt';
    const generate = (options: object) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'android'), dir, { recursive: true });
      const resolved = app(options);
      androidGenerator.configure(dir, resolved, dir);
      androidGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom: true },
        resolved,
      );
    };

    generate({ permissions: { location: 'Shows shops near you' } });
    expect(existsSync(module)).toBe(true);
    // It asks through the activity's permission prompt.
    expect(read(activity)).toContain(
      'registerModule(GeolocationModule.NAME, GeolocationModule::class.java, permissionHost)',
    );
    expect(read('app/src/main/AndroidManifest.xml')).toContain(
      'android.permission.ACCESS_COARSE_LOCATION',
    );

    generate({});
    expect(existsSync(module)).toBe(false);
    expect(read(activity)).not.toMatch(
      /GeolocationModule|angular-lynx:geolocation/,
    );
    expect(read(activity)).toContain('// angular-lynx:canvas');
    expect(read('app/src/main/AndroidManifest.xml')).not.toContain('LOCATION');
  });

  it('keeps the audio recorder and its registration only in an app with permissions.microphone', () => {
    const module = path.join(dir, ANDROID_AUDIO_RECORDER_SOURCE);
    const activity = path.join(
      dir,
      'app/src/main/java/dev/angularlynx/shell/MainActivity.kt',
    );
    const generate = (options: object) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'android'), dir, { recursive: true });
      const resolved = app(options);
      androidGenerator.configure(dir, resolved, dir);
      androidGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom: true },
        resolved,
      );
    };

    generate({ permissions: { microphone: 'Records voice notes' } });
    expect(existsSync(module)).toBe(true);
    const activitySource = readFileSync(activity, 'utf8');
    expect(activitySource).toContain(
      'registerModule(AudioRecorderModule.NAME, AudioRecorderModule::class.java, permissionHost)',
    );
    expect(
      readFileSync(path.join(dir, 'app/src/main/AndroidManifest.xml'), 'utf8'),
    ).toContain('android.permission.RECORD_AUDIO');

    generate({});
    expect(existsSync(module)).toBe(false);
    const kept = readFileSync(activity, 'utf8');
    expect(kept).not.toContain('AudioRecorderModule');
    expect(kept).not.toContain('angular-lynx:audio-recorder');
    expect(kept).toContain('// angular-lynx:canvas');
  });

  it('keeps the contacts reading module and its registration only in an app with permissions.contacts, and the picker in every app', () => {
    const module = path.join(dir, ANDROID_CONTACTS_SOURCE);
    const picker = path.join(
      dir,
      'app/src/main/java/dev/angularlynx/shell/ContactPickerModule.kt',
    );
    const activity = path.join(
      dir,
      'app/src/main/java/dev/angularlynx/shell/MainActivity.kt',
    );
    const generate = (options: object) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'android'), dir, { recursive: true });
      const resolved = app(options);
      androidGenerator.configure(dir, resolved, dir);
      androidGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom: true },
        resolved,
      );
    };

    generate({ permissions: { contacts: 'Finds your friends' } });
    expect(existsSync(module)).toBe(true);
    expect(readFileSync(activity, 'utf8')).toContain(
      'registerModule(ContactsModule.NAME, ContactsModule::class.java, permissionHost)',
    );
    expect(
      readFileSync(path.join(dir, 'app/src/main/AndroidManifest.xml'), 'utf8'),
    ).toContain('android.permission.READ_CONTACTS');

    generate({});
    expect(existsSync(module)).toBe(false);
    expect(existsSync(picker)).toBe(true);
    const kept = readFileSync(activity, 'utf8');
    expect(kept).not.toContain('ContactsModule');
    expect(kept).not.toContain('angular-lynx:contacts');
    expect(kept).toContain(
      'registerModule(ContactPickerModule.NAME, ContactPickerModule::class.java, contactPickerHost)',
    );
    expect(
      readFileSync(path.join(dir, 'app/src/main/AndroidManifest.xml'), 'utf8'),
    ).not.toContain('READ_CONTACTS');
  });

  it("writes the shortcuts' resources, which the launcher activity points Android to", () => {
    const xml = path.join(dir, 'app/src/main/res/xml/shortcuts.xml');
    const strings = path.join(dir, 'app/src/main/res/values/shortcuts.xml');
    androidGenerator.configure(dir, app(), dir);
    // The template's empty list, which the manifest still refers to.
    expect(readFileSync(xml, 'utf8')).not.toContain('<shortcut ');
    expect(existsSync(strings)).toBe(false);

    androidGenerator.configure(
      dir,
      app({ shortcuts: [{ id: 'refresh', title: 'Refresh' }] }),
      dir,
    );
    expect(readFileSync(xml, 'utf8')).toContain('android:shortcutId="refresh"');
    expect(readFileSync(strings, 'utf8')).toContain(
      '<string name="shortcut_refresh">Refresh</string>',
    );
    const manifest = readFileSync(
      path.join(dir, 'app/src/main/AndroidManifest.xml'),
      'utf8',
    );
    expect(manifest).toContain('android:resource="@xml/shortcuts"');
    // Its own task, or Android would end the open app to start a shortcut.
    expect(manifest).toMatch(
      /android:name="\.ShortcutActivity"[^>]*android:taskAffinity=""/,
    );
  });

  it("gives plugins an element that keeps its children's touches outside the LynxView", () => {
    androidGenerator.configure(dir, app(), dir);
    // LynxView's dispatchTouchEvent hit-tests from the page's root, so a
    // child moved into a BottomSheetDialog drew but got no taps. The element
    // moves its own view into a frame that dispatches from the element, as
    // Lynx's <overlay> does for its dialog, and lays the children out, which
    // the LynxView's layout pass no longer reaches.
    const kotlin = readFileSync(
      path.join(
        dir,
        'app/src/main/java/dev/angularlynx/shell/HostElementUI.kt',
      ),
      'utf8',
    );
    expect(kotlin).toContain(
      'open class HostElementUI(context: LynxContext) : UIView(context)',
    );
    expect(kotlin).toContain('fun showChildren(container: ViewGroup)');
    expect(kotlin).toContain('fun returnChildren()');
    expect(kotlin).toContain('HostedTouchEventDispatcher(host.lynxContext)');
    expect(kotlin).toContain(
      'dispatchOnPage(ev) { dispatcher.onTouchEvent(ev, host) }',
    );
    expect(kotlin).toContain('host.layoutChildren()');
    expect(kotlin).toContain('override fun handleLayout()');
    const back = kotlin.slice(kotlin.indexOf('fun returnChildren()'));
    // Not Lynx's insertView(), which counts the siblings whose views are
    // shown elsewhere too, and throws once that's past the views the parent
    // holds: after the sibling before it whose view is there.
    expect(back.slice(0, back.indexOf('\n    }'))).not.toContain(
      'parent.insertView(this)',
    );
    expect(kotlin).toContain(
      'if (drawParent is UIGroup<*>) addAmongAttached(placed, outer, drawParent.view)',
    );
    // A <scroll-view>'s addView() puts its children in a layout of its own,
    // so the view goes in beside the sibling's, wherever that is inside the
    // parent's view.
    expect(kotlin).toContain('holder != null && holder.isIn(container)');
    expect(kotlin).toContain(
      'holder.addView(view, holder.indexOfChild(sibling) + 1)',
    );
    // A flattened parent has no view: Lynx put the element's in the draw
    // parent's (LynxUIOwner.insertIntoDrawList), so it goes back there.
    expect(kotlin).toContain(
      'if (parent?.isFlatten == true) parent.drawParent else parent',
    );
  });

  it("takes a hosted element's box-shadow and outline along into its container", () => {
    androidGenerator.configure(dir, app(), dir);
    // Lynx draws an element's box-shadow and outline in the view of the
    // UIShadowProxy it wraps the element in, which holds the element's view:
    // moving only the element's view left them on the page. With a proxy, its
    // view goes into the frame and back instead.
    const kotlin = readFileSync(
      path.join(
        dir,
        'app/src/main/java/dev/angularlynx/shell/HostElementUI.kt',
      ),
      'utf8',
    );
    expect(kotlin).toContain('get() = shadowProxy?.view ?: mView');
    const show = kotlin.slice(kotlin.indexOf('fun showChildren('));
    expect(show.slice(0, show.indexOf('\n    }'))).toContain(
      'hosted.addView(outer, FrameLayout.LayoutParams(width, height))',
    );
    // On the way back the proxy goes in the element's place among the
    // parent's children, and is laid out again to fill its parent's view.
    const back = kotlin.slice(kotlin.indexOf('fun returnChildren()'));
    const returned = back.slice(0, back.indexOf('\n    }'));
    expect(returned).toContain('val placed: LynxBaseUI = proxy ?: this');
    // A shadow given while it's in the frame wraps the element in a new proxy
    // whose view Lynx puts on the page: adding it again there threw.
    expect(returned).toContain(
      '(outer.parent as? ViewGroup)?.removeView(outer)',
    );
    expect(returned).not.toContain('hosted.removeView(outer)');
    expect(returned).toContain('proxy?.view?.scrollTo(0, 0)');
    expect(returned).toContain('proxy?.layout()');
    // The proxy draws the shadow around the element's place on the page, so
    // in the frame its view covers the element's frame and is scrolled by
    // that place, and the element's stays at that place inside it: at the
    // frame's top left. Not moved up and left: with a negative place the
    // proxy's view started inside the element, and a native control in that
    // strip got no touches.
    const layout = kotlin.slice(kotlin.indexOf('private fun layOutInFrame()'));
    expect(layout).toContain('proxy.view.layout(0, 0, width, height)');
    expect(layout).toContain('proxy.view.scrollTo(left, top)');
    expect(layout).not.toContain('-left, -top');
    expect(layout).toContain(
      'mView.layout(left, top, left + width, top + height)',
    );
    expect(kotlin).toContain('host.outerView.layoutParams');
  });

  it("cancels a hosted child's tap when a scroll-view outside the LynxView starts scrolling", () => {
    androidGenerator.configure(dir, app(), dir);
    // A scroll-view that starts scrolling tells the LynxContext, which tells
    // only the dispatcher it holds: the frame's own never heard, and a short
    // drag in a sheet's list also tapped the row. While a touch in the frame
    // lasts, the frame's dispatcher is the context's, passing each call on to
    // the one it replaced, so the LynxView's and another host's hear it too.
    const kotlin = readFileSync(
      path.join(
        dir,
        'app/src/main/java/dev/angularlynx/shell/HostElementUI.kt',
      ),
      'utf8',
    );
    const dispatcher = kotlin.slice(
      kotlin.indexOf('private class HostedTouchEventDispatcher'),
    );
    expect(dispatcher).toContain('TouchEventDispatcher(context.lynxUIOwner)');
    for (const call of [
      'onGestureRecognized()',
      'onGestureRecognized(ui)',
      'onGestureRecognized(sign)',
      'onPropsChanged(ui)',
      'reset()',
    ]) {
      expect(dispatcher).toContain(`super.${call}\n`);
      expect(dispatcher).toContain(`below?.${call}\n`);
    }
    expect(dispatcher).toContain(
      'super.isTouchMoving() || below?.isTouchMoving() == true',
    );
    // It takes itself out of the chain wherever it is, since two frames'
    // touches can end in either order, rather than putting back what it
    // found, which may be a dispatcher whose touch has ended.
    const end = dispatcher.slice(dispatcher.indexOf('fun endTouch()'));
    expect(end).toContain('context.touchEventDispatcher = next');
    expect(end).toContain('above.below = next');
    // It's the context's from DOWN, and leaves on UP or CANCEL even if the
    // dispatch throws, or when the window goes without either.
    const frame = kotlin.slice(
      kotlin.indexOf('override fun dispatchTouchEvent'),
      kotlin.indexOf('private class HostedTouchEventDispatcher'),
    );
    expect(frame).toMatch(
      /action == MotionEvent\.ACTION_DOWN\) \{[^}]*dispatcher\.beginTouch\(\)/,
    );
    expect(frame).toMatch(
      /\} finally \{[^}]*ACTION_CANCEL\) \{\s*dispatcher\.endTouch\(\)/,
    );
    expect(frame).toMatch(
      /override fun onDetachedFromWindow\(\) \{\s*dispatcher\.endTouch\(\)/,
    );
    // A DOWN neither Lynx nor a view in the frame takes sends the frame no
    // UP or CANCEL, so it leaves then.
    expect(frame).toContain(
      'if (!handled && action == MotionEvent.ACTION_DOWN) dispatcher.endTouch()',
    );
  });

  it("gives a hosted child's touches their places on the page and in the child", () => {
    androidGenerator.configure(dir, app(), dir);
    // The frame's coordinates are the element's own, but Lynx sends the
    // event's as pageX and pageY, and takes the target's place on the page
    // away from them for x and y: pageX was measured from the element, and x
    // was off by the element's place. The frame maps the event onto the page
    // as Lynx measures it, and the element hit-tests with the touch mapped
    // back to the frame meanwhile, so the touch still reaches the right child.
    const kotlin = readFileSync(
      path.join(
        dir,
        'app/src/main/java/dev/angularlynx/shell/HostElementUI.kt',
      ),
      'utf8',
    );
    const onPage = kotlin.slice(
      kotlin.indexOf('private inline fun <T> dispatchOnPage('),
    );
    const body = onPage.slice(0, onPage.indexOf('\n\n'));
    expect(body).toContain(
      'if (!toPage.invert(toFrame)) return@withWindowShift block()',
    );
    expect(body).toContain('host.pageToFrame = toFrame');
    expect(body).toContain('ev.transform(toPage)');
    // Mapped back, even if the dispatch throws: the views in the frame get
    // the event next, in the frame's coordinates.
    expect(body).toMatch(
      /\} finally \{\s*ev\.transform\(toFrame\)\s*host\.pageToFrame = null/,
    );
    // Measured through the views, as Lynx measures a target's place for x
    // and y, so taking a child's away leaves the touch's place in the child.
    // From the frame, not the element: Lynx puts an element's transform on
    // its view, which moves it inside the frame, and the element's place
    // counted that twice. The whole matrix, not just the frame's place: in a
    // container that scales the frame, the child's place is in the page's
    // units.
    const toPage = kotlin.slice(kotlin.indexOf('private fun frameToPage()'));
    for (const point of [
      'PointF(0f, 0f)',
      'PointF(1f, 0f)',
      'PointF(0f, 1f)',
    ]) {
      expect(toPage).toContain(
        `ViewHelper.convertPointFromViewToAnother(this, page, ${point})`,
      );
    }
    expect(kotlin).not.toContain('convertRectFromUIToRootUI');
    expect(kotlin).not.toContain('ev.offsetLocation(');
    expect(kotlin).toContain(
      'dispatchOnPage(ev) { dispatcher.blockNativeEvent(ev) }',
    );
    // It measures the slide from where the DOWN it was given went down.
    expect(kotlin).toContain(
      'dispatchOnPage(ev) { dispatcher.consumeSlideEvent(ev) }',
    );
    // Only while the frame dispatches: the page's dispatcher hit-tests the
    // element from its parent, in the element's own coordinates.
    expect(kotlin).toContain(
      'override fun hitTest(x: Float, y: Float, ignoreUserInteraction: Boolean): EventTarget',
    );
    expect(kotlin).toContain(
      'val toFrame = pageToFrame ?: return super.hitTest(x, y, ignoreUserInteraction)',
    );
    expect(kotlin).toContain('toFrame.mapPoints(point)');
  });

  it("adds the hosted frame's window place to a touch, for a window that doesn't fill the screen", () => {
    androidGenerator.configure(dir, app(), dir);
    // Lynx's ViewHelper goes from one window's views to another's without
    // the windows' places on the screen, so in a PopupWindow pageX and pageY
    // were off by the window's place (issue #1105). Moving the touch alone
    // would put x and y off instead, since Lynx measures the target the same
    // way: the frame's matrix carries the place while the frame dispatches,
    // so Lynx measures both through it.
    const kotlin = readFileSync(
      path.join(
        dir,
        'app/src/main/java/dev/angularlynx/shell/HostElementUI.kt',
      ),
      'utf8',
    );
    expect(kotlin).toContain(
      'override fun getMatrix(): Matrix = measuredMatrix ?: super.getMatrix()',
    );
    const onPage = kotlin.slice(
      kotlin.indexOf('private inline fun <T> dispatchOnPage('),
    );
    const body = onPage.slice(0, onPage.indexOf('\n\n'));
    // Set before frameToPage() measures the frame, so the touch and its
    // target both get the place.
    expect(body).toMatch(/withWindowShift \{\s*val toPage = frameToPage\(\)/);
    // Put back even if the dispatch throws.
    expect(kotlin).toMatch(
      /val outer = measuredMatrix\s*measuredMatrix = windowShift\(\)\s*try \{\s*return block\(\)\s*\} finally \{\s*measuredMatrix = outer/,
    );
    // Lynx fires a long press later, from a copy of the moved DOWN, and
    // measures its target again then: without the place, its x and y were
    // off by it.
    expect(kotlin).toContain(
      'HostedTouchEventDispatcher(host.lynxContext) { block -> withWindowShift(block) }',
    );
    expect(kotlin).toContain(
      'override fun fireLongpress(e: MotionEvent) {\n            measureInFrame { super.fireLongpress(e) }',
    );
    const shift = kotlin.slice(kotlin.indexOf('private fun windowShift()'));
    // In the LynxView's own window, Lynx measures right without it.
    expect(shift).toContain('if (root === pageRoot) return null');
    // The frame's window less the LynxView's: Lynx took the frame's root for
    // the LynxView's, so the frame's window's place is what it left out. The
    // other way round would double the error rather than undo it.
    expect(shift).toMatch(
      /val here = windowOrigin\(root\)\s*val there = windowOrigin\(pageRoot\)\s*val shift = floatArrayOf\(here\.x - there\.x, here\.y - there\.y\)/,
    );
    // Taken back through the views above the frame, in case one scales it.
    expect(shift).toContain('rootToParent.mapVectors(shift)');
    // The root's own matrix too, when the frame sits right in the root:
    // ViewHelper hands a point from the root to itself back unchanged, but
    // Lynx's way up from the frame goes through that matrix.
    expect(shift).toMatch(
      /if \(parentView === root\) \{[^}]*parentToRoot\.set\(root\.matrix\)/,
    );
    expect(shift).toContain(
      'return Matrix(super.getMatrix()).apply { postTranslate(shift[0], shift[1]) }',
    );
    // The window's place, not the root view's, whose own transform Lynx
    // already counts on its way up.
    expect(kotlin).toContain('root.getLocationOnScreen(onScreen)');
    expect(kotlin).toContain('root.getLocationInWindow(inWindow)');
  });

  it("leaves Lynx's INFO lines out of a release build's Android log", () => {
    androidGenerator.configure(dir, app(), dir);
    const application = readFileSync(
      path.join(
        dir,
        'app/src/main/java/dev/angularlynx/shell/ShellApplication.kt',
      ),
      'utf8',
    );
    // Lynx's release libraries log every touch, flush, layout and module
    // call at INFO, each a JNI call into android.util.Log on the engine
    // thread. Only a build that isn't debuggable leaves them out: the debug
    // build `ng serve --platform android` installs keeps them.
    expect(application).toMatch(
      /if \(\(applicationInfo\.flags and ApplicationInfo\.FLAG_DEBUGGABLE\) == 0\) \{\s+LLog\.setMinimumLoggingLevel\(LLog\.WARN\)\s+\}/,
    );
    // After init, which loads Lynx's native library: before it, the call
    // does nothing.
    expect(application.indexOf('LynxEnv.inst().init(')).toBeGreaterThan(-1);
    expect(
      application.indexOf('LLog.setMinimumLoggingLevel(LLog.WARN)'),
    ).toBeGreaterThan(application.indexOf('LynxEnv.inst().init('));
  });

  it('hides the splash screen ahead of the frames its check cancels', () => {
    androidGenerator.configure(dir, app(), dir);
    const module = readFileSync(
      path.join(dir, 'app/src/main/java/dev/angularlynx/shell/ShellModule.kt'),
      'utf8',
    );
    // An asynchronous message, which the sync barrier each canceled frame
    // schedules doesn't hold back: an ordinary one waited a frame more.
    expect(module).toContain(
      'private val beforeNextFrame = HandlerCompat.createAsync(Looper.getMainLooper())',
    );
    expect(module).toContain(
      'beforeNextFrame.post { host.hideSplashScreen() }',
    );
  });

  it("gives Lynx the color scheme, the app's own choice over the phone's", () => {
    androidGenerator.configure(dir, app(), dir);
    const shell = (file: string) =>
      readFileSync(
        path.join(dir, 'app/src/main/java/dev/angularlynx/shell', file),
        'utf8',
      );
    const activity = shell('MainActivity.kt');
    // From the first frame, for the media queries Lynx evaluates itself.
    expect(activity).toContain('setColorScheme(builtColorScheme)');
    // On every switch, and after a load, which gives the new engine the
    // scheme the LynxView was built with.
    expect(activity).toMatch(
      /override fun onConfigurationChanged[\s\S]*?applyColorScheme\(newConfig\)/,
    );
    expect(activity).toMatch(
      /override fun onLoadSuccess\(\) \{[\s\S]*?appliedColorScheme = builtColorScheme\s+applyColorScheme\(/,
    );
    expect(activity).toContain('colorSchemeOverride?.let { return it }');
    expect(activity).toContain('lynxView.updateColorScheme(scheme)');
    // A reload starts from the phone's again, as the runtime does.
    expect(activity).toMatch(
      /DevServer\.register\(this\) \{\s+colorSchemeOverride = null/,
    );
    // Lynx takes it only on the UI thread.
    expect(shell('ShellModule.kt')).toContain(
      'main.post { host.setColorScheme(scheme) }',
    );
  });

  it("keeps Android's focus highlight off the page", () => {
    androidGenerator.configure(dir, app(), dir);
    const activity = readFileSync(
      path.join(dir, 'app/src/main/java/dev/angularlynx/shell/MainActivity.kt'),
      'utf8',
    );
    // Out of touch mode (after any key press) the focused LynxView would
    // otherwise be drawn under a 12% black, darkening every color (#362).
    expect(activity).toContain('lynxView.defaultFocusHighlightEnabled = false');
  });

  it('tells Lynx and the app the window and LynxView sizes before the LynxView is measured at them', () => {
    androidGenerator.configure(dir, app(), dir);
    const activity = readFileSync(
      path.join(dir, 'app/src/main/java/dev/angularlynx/shell/MainActivity.kt'),
      'utf8',
    );
    // A fold, a rotation or a split-screen resize measures the container,
    // which fills the window, before the LynxView: it hands both sizes on
    // first.
    const measure = activity.slice(
      activity.indexOf('override fun onMeasure('),
      activity.indexOf('container.addView'),
    );
    expect(measure).toContain('updateSizes(');
    expect(measure.indexOf('updateSizes(')).toBeLessThan(
      measure.indexOf('super.onMeasure('),
    );
    // In Lynx's foldable guide's order: the window's size, which rpx follows
    // and which lays nothing out by itself, then the viewport, then the
    // global props. Nothing when neither size changed.
    const update = activity.slice(activity.indexOf('private fun updateSizes('));
    const body = update.slice(0, update.indexOf('\n    }'));
    expect(body).toMatch(
      /if \(window == windowSize && viewport == viewportSize\) return/,
    );
    const metrics = body.indexOf(
      'lynxView.updateScreenMetrics(window.width, window.height)',
    );
    const viewport = body.indexOf('lynxView.updateViewport(');
    const props = body.indexOf('sendGlobalProps()');
    expect(metrics).toBeGreaterThan(-1);
    expect(viewport).toBeGreaterThan(metrics);
    expect(props).toBeGreaterThan(viewport);
    // LynxViewport reads them in dp.
    for (const [key, axis] of [
      ['screenWidth', 'width'],
      ['screenHeight', 'height'],
      ['viewportWidth', 'width'],
      ['viewportHeight', 'height'],
    ]) {
      expect(activity).toMatch(
        new RegExp(`props\\["${key}"\\] = it\\.${axis} / density`),
      );
    }
  });
});

describe('findAndroidSdk', () => {
  it('prefers ANDROID_HOME, then ANDROID_SDK_ROOT', () => {
    const sdk = mkdtempSync(path.join(os.tmpdir(), 'sdk-'));
    try {
      expect(findAndroidSdk({ ANDROID_HOME: sdk })).toBe(sdk);
      expect(
        findAndroidSdk({ ANDROID_HOME: '/missing', ANDROID_SDK_ROOT: sdk }),
      ).toBe(sdk);
    } finally {
      rmSync(sdk, { recursive: true });
    }
  });

  it('falls back to the Android Studio default location', () => {
    const home = mkdtempSync(path.join(os.tmpdir(), 'home-'));
    const original = process.env['HOME'];
    process.env['HOME'] = home;
    try {
      const studio =
        process.platform === 'darwin'
          ? path.join(home, 'Library/Android/sdk')
          : path.join(home, 'Android/Sdk');
      expect(findAndroidSdk({})).toBeUndefined();
      mkdirSync(studio, { recursive: true });
      expect(findAndroidSdk({})).toBe(studio);
    } finally {
      process.env['HOME'] = original;
      rmSync(home, { recursive: true });
    }
  });
});

describe('androidGenerator.leaveOut', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'angular-lynx-android-'));
    cpSync(path.join(TEMPLATES_DIR, 'android'), dir, { recursive: true });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const shell = (main = 'main') =>
    path.join(dir, `app/src/${main}/java/dev/angularlynx/shell`);
  // The optional modules an app turns on keep their MainActivity lines, so
  // those don't change with the canvas's.
  const withEveryModule = app({
    permissions: {
      camera: 'Takes a photo',
      biometrics: 'Unlock',
      tracking: 'Shows you ads',
      nfc: 'Reads cards',
      savePhotos: 'Save',
      microphone: 'Records voice notes',
      contacts: 'Finds your friends',
      location: 'Shows shops near you',
    },
    filePicker: true,
    storeReview: true,
    calendar: true,
    shareTarget: { mimeTypes: ['text/plain'] },
    wifi: { join: true },
    motion: true,
    backgroundAudio: true,
  });
  const mainActivity = () =>
    readFileSync(path.join(shell(), 'MainActivity.kt'), 'utf8');

  it('keeps everything for an app that draws', () => {
    const before = mainActivity();
    androidGenerator.leaveOut(
      dir,
      { canvas: true, webgl: true, secureRandom: true },
      withEveryModule,
    );
    expect(mainActivity()).toBe(before);
    for (const file of ANDROID_CANVAS_SOURCES) {
      expect(existsSync(path.join(shell(), file))).toBe(true);
    }
  });

  it('takes out the canvas sources and the lines that register them', () => {
    androidGenerator.leaveOut(
      dir,
      { canvas: false, webgl: false, secureRandom: true },
      withEveryModule,
    );
    for (const file of ANDROID_CANVAS_SOURCES) {
      expect(existsSync(path.join(shell(), file))).toBe(false);
    }
    expect(mainActivity()).not.toContain('angular-lynx:canvas');
    // The modules and elements around them stay.
    expect(mainActivity()).toContain('registerModule(AssetsModule.NAME');
    expect(mainActivity()).toContain(
      'addBehaviors(XElementBehaviors().create())',
    );
  });

  it('leaves no file that needs what it took out', () => {
    // Every name the files taken out declare at their top level (a class, an
    // object, a function, a value), which another file of the package could
    // use: AssetsModule.kt used WebGLModule.kt's wordsFromBytes() until it
    // moved to ModuleBytes.kt.
    const declared = new Set<string>();
    for (const file of ANDROID_CANVAS_SOURCES) {
      const source = readFileSync(path.join(shell(), file), 'utf8');
      for (const [, name] of source.matchAll(
        /^(?:(?:internal|public|abstract|open|data|sealed|enum|const)\s+)*(?:class|interface|object|fun|val|var)\s+(?:<[^>]*>\s*)?(?:[\w.]+\.)?(\w+)/gm,
      )) {
        declared.add(name!);
      }
    }
    expect(declared).toContain('bitmapOf');
    expect(declared).toContain('CanvasRegistry');
    androidGenerator.leaveOut(
      dir,
      { canvas: false, webgl: false, secureRandom: true },
      withEveryModule,
    );
    const names = new RegExp(`\\b(${[...declared].join('|')})\\b`);
    for (const main of ['main', 'debug', 'release']) {
      for (const file of readdirSync(shell(main))) {
        const source = readFileSync(path.join(shell(main), file), 'utf8')
          // What a comment names isn't code.
          .replace(/\/\/.*$/gm, '')
          .replace(/\/\*[\s\S]*?\*\//g, '');
        expect(source.match(names)?.[0], file).toBeUndefined();
      }
    }
  });

  describe('for an app that draws only in 2D', () => {
    const module = () =>
      readFileSync(path.join(shell(), 'WebGLModule.kt'), 'utf8');

    it('takes out the WebGL2 context, and keeps the rest of the canvas and its registration', () => {
      const before = mainActivity();
      androidGenerator.leaveOut(
        dir,
        { canvas: true, webgl: false, secureRandom: true },
        withEveryModule,
      );
      for (const file of ANDROID_WEBGL_SOURCES) {
        expect(existsSync(path.join(shell(), file)), file).toBe(false);
      }
      for (const file of ANDROID_CANVAS_SOURCES.filter(
        (file) => !(ANDROID_WEBGL_SOURCES as readonly string[]).includes(file),
      )) {
        expect(existsSync(path.join(shell(), file)), file).toBe(true);
      }
      expect(mainActivity()).toBe(before);
    });

    it("takes the module's WebGL2 methods out, and keeps its 2D and image methods", () => {
      androidGenerator.leaveOut(
        dir,
        { canvas: true, webgl: false, secureRandom: true },
        withEveryModule,
      );
      const source = module();
      expect(source).not.toMatch(/^\s*\/\/ \/?angular-lynx:webgl$/m);
      expect(source).not.toMatch(
        /fun (create|run|destroy|encodeImage)\(contextId/,
      );
      expect(source).toContain('fun create2D(');
      expect(source).toContain('fun decodeImage(');
      expect(source).toContain('fun videoSize(');
      expect(source).toContain('override fun destroy()');
      expect(source).toContain('private fun encodeFailed(');
    });

    it('leaves no code that needs the WebGL2 context', () => {
      const declared = new Set<string>();
      for (const file of ANDROID_WEBGL_SOURCES) {
        const source = readFileSync(path.join(shell(), file), 'utf8');
        for (const [, name] of source.matchAll(
          /^(?:(?:internal|public|abstract|open|data|sealed|enum|const)\s+)*(?:class|interface|object|fun|val|var)\s+(?:<[^>]*>\s*)?(?:[\w.]+\.)?(\w+)/gm,
        )) {
          declared.add(name!);
        }
      }
      expect(declared).toContain('WebGLContext');
      expect(declared).toContain('WebGLOps');
      // Declared in WebGLModule.kt for the WebGL2 context alone, and taken
      // out with its lines.
      declared.add('DrawingBufferPixels');
      androidGenerator.leaveOut(
        dir,
        { canvas: true, webgl: false, secureRandom: true },
        withEveryModule,
      );
      const names = new RegExp(`\\b(${[...declared].join('|')})\\b`);
      for (const main of ['main', 'debug', 'release']) {
        for (const file of readdirSync(shell(main))) {
          const source = readFileSync(path.join(shell(main), file), 'utf8')
            .replace(/\/\/.*$/gm, '')
            .replace(/\/\*[\s\S]*?\*\//g, '');
          expect(source.match(names)?.[0], file).toBeUndefined();
        }
      }
    });
  });
});

describe('shareTargetEntries', () => {
  it('writes nothing for an app that is not a share target', () => {
    expect(shareTargetEntries(app())).toBe('');
  });

  it('takes each type for one thing and for several, and links as the text Android shares them as', () => {
    expect(
      shareTargetEntries(
        app({
          shareTarget: {
            mimeTypes: ['text/uri-list', 'image/*', 'text/plain'],
          },
        }),
      ),
    ).toBe(
      ['SEND', 'SEND_MULTIPLE']
        .flatMap((action) => [
          '<intent-filter>',
          `    <action android:name="android.intent.action.${action}" />`,
          '    <category android:name="android.intent.category.DEFAULT" />',
          '    <data android:mimeType="text/uri-list" />',
          '    <data android:mimeType="text/plain" />',
          '    <data android:mimeType="image/*" />',
          '</intent-filter>',
        ])
        .join('\n'),
    );
  });
});

describe('backgroundAudioEntries', () => {
  it('writes nothing for an app without backgroundAudio', () => {
    expect(backgroundAudioEntries(app())).toBe('');
  });

  it('declares the media playback service, not exported', () => {
    expect(backgroundAudioEntries(app({ backgroundAudio: true }))).toBe(
      [
        '<service',
        '    android:name=".AudioPlaybackService"',
        '    android:exported="false"',
        '    android:foregroundServiceType="mediaPlayback" />',
      ].join('\n'),
    );
  });
});

describe('backgroundLocationEntries', () => {
  it('writes nothing for an app without backgroundLocation', () => {
    expect(backgroundLocationEntries(app())).toBe('');
  });

  it('declares the location service, not exported, stopping with the task', () => {
    expect(
      backgroundLocationEntries(
        app({
          backgroundLocation: true,
          permissions: { location: 'Follows your run' },
        }),
      ),
    ).toBe(
      [
        '<service',
        '    android:name=".LocationService"',
        '    android:exported="false"',
        '    android:stopWithTask="true"',
        '    android:foregroundServiceType="location" />',
      ].join('\n'),
    );
  });
});

describe('locationRegionEntries', () => {
  it('writes nothing for an app without permissions.locationAlways', () => {
    expect(
      locationRegionEntries(app({ permissions: { location: 'Shops' } })),
    ).toBe('');
  });

  it('declares the area receiver, not exported', () => {
    expect(
      locationRegionEntries(
        app({
          permissions: { location: 'Shops', locationAlways: 'Arrivals' },
        }),
      ),
    ).toBe(
      '<receiver android:name=".GeolocationRegionReceiver" android:exported="false" />',
    );
  });
});

describe('shareTargetStringsXml', () => {
  it('lists the types for ShareTargetModule, escaped', () => {
    expect(shareTargetStringsXml(['image/*', 'application/x&y'])).toContain(
      [
        '    <string-array name="angular_lynx_share_mime_types" translatable="false">',
        '        <item>image/*</item>',
        '        <item>application/x&amp;y</item>',
        '    </string-array>',
      ].join('\n'),
    );
  });
});

describe('EdgeToEdgeOverlay', () => {
  const overlay = () =>
    readFileSync(
      path.join(
        TEMPLATES_DIR,
        'android/app/src/main/java/dev/angularlynx/shell/EdgeToEdgeOverlay.kt',
      ),
      'utf8',
    );

  // With predictive back (enableOnBackInvokedCallback), Android 13 and later
  // send back to the overlay Dialog's OnBackInvokedCallback, never as the
  // KEYCODE_BACK XElement listens for, and the Dialog cancels itself: the
  // sheet vanished without its animation and `requestclose` never came, so
  // the app still thought it open and couldn't open it again.
  it('hands the back gesture to the overlay as requestclose, ahead of the Dialog', () => {
    const source = overlay();
    expect(source).toContain(
      'onBackInvokedDispatcher.registerOnBackInvokedCallback(',
    );
    expect(source).toContain('OnBackInvokedDispatcher.PRIORITY_OVERLAY');
    expect(source).toMatch(/LynxDetailEvent\(sign, "requestclose"\)/);
    // Only where the callback exists: below Android 13 the key still comes.
    expect(source).toContain('Build.VERSION_CODES.TIRAMISU');
  });
});

describe('EngineThreadHint', () => {
  const shell = (file: string) =>
    readFileSync(
      path.join(
        TEMPLATES_DIR,
        'android/app/src/main/java/dev/angularlynx/shell',
        file,
      ),
      'utf8',
    );

  // Lynx's engine thread works in bursts, which Android's scheduler starts
  // on a slow core: on a Pixel 9 Pro Fold a push took 44 ms from the tap's
  // handler to the page's first render without the session and 22 ms with it.
  it("keeps a performance hint session for Lynx's engine thread, reported over its target", () => {
    const source = shell('EngineThreadHint.kt');
    // Lynx's own name for the thread, which the session's ids are found by.
    expect(source).toContain('const val ENGINE_THREAD_NAME = "Lynx_TASM"');
    expect(source).toContain('File("/proc/self/task")');
    expect(source).toContain(
      'manager.createHintSession(threads, TARGET_NANOS)',
    );
    expect(source).toContain(
      'session.reportActualWorkDuration(REPORTED_NANOS)',
    );
    expect(source).toContain('const val REPORTED_NANOS = 2 * TARGET_NANOS');
    // A move reports no more often than the system reads reports.
    expect(source).toContain(
      'MotionEvent.ACTION_MOVE -> if (now - reportedAt < moveInterval) return',
    );
  });

  // Looking for the thread reads every thread's name in /proc on the UI
  // thread: if Lynx ever names it differently, a touch mustn't pay for that
  // each time.
  it('looks for a missing engine thread again no more than once a second', () => {
    const source = shell('EngineThreadHint.kt');
    expect(source).toContain('const val SEARCH_INTERVAL_MILLIS = 1_000L');
    const guard = source.indexOf(
      'if (missedAt?.let { now - it < SEARCH_INTERVAL_MILLIS } == true) return null',
    );
    expect(guard).toBeGreaterThan(-1);
    // The guard must come before the scan, or every touch would scan again.
    expect(source.indexOf('val threads = engineThreads()')).toBeGreaterThan(
      guard,
    );
    expect(source).toMatch(
      /if \(threads\.isEmpty\(\)\) \{\s+missedAt = now\s+return null/,
    );
  });

  it('reports each touch before Lynx gets it, on Android 12 and later, and ends with the activity', () => {
    const activity = shell('MainActivity.kt');
    expect(activity).toMatch(
      /override fun dispatchTouchEvent\(event: MotionEvent\): Boolean \{[^}]*engineThreadHint\?\.touched\(event\)\s+return super\.dispatchTouchEvent\(event\)/,
    );
    // PerformanceHintManager is API 31.
    expect(activity).toMatch(
      /if \(Build\.VERSION\.SDK_INT >= Build\.VERSION_CODES\.S\) \{\s+engineThreadHint = EngineThreadHint\(this\)/,
    );
    expect(shell('EngineThreadHint.kt')).toContain(
      '@RequiresApi(Build.VERSION_CODES.S)',
    );
    expect(activity).toContain('engineThreadHint?.close()');
  });
});
