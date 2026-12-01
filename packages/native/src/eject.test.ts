import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { ANDROID_CANVAS_SOURCES } from './android/project.ts';
import { renderEjectedProject } from './eject.ts';
import { type NativeFeatures } from './features.ts';
import { EJECT_MARKER } from './generate.ts';
import { IOS_CANVAS_SOURCES } from './ios/project.ts';
import type { NativeAppOptions } from './options.ts';

const render = (
  platform: 'ios' | 'android',
  features?: NativeFeatures,
  options: Omit<NativeAppOptions, 'appId'> = {},
) =>
  renderEjectedProject({
    platform,
    projectRoot: '/project',
    projectName: 'my-app',
    app: { appId: 'com.example.ejected', ...options },
    generatorVersion: '1.2.3',
    ...(features && { features }),
  });

const ANDROID_SHELL_SOURCES = 'app/src/main/java/dev/angularlynx/shell';

describe('renderEjectedProject', () => {
  it("hands over the plugins' files and their registration", () => {
    const projectRoot = mkdtempSync(
      path.join(os.tmpdir(), 'angular-lynx-eject-'),
    );
    try {
      const plugin = path.join(projectRoot, 'native/greeter');
      mkdirSync(path.join(plugin, 'ios'), { recursive: true });
      writeFileSync(
        path.join(plugin, 'ios/GreeterModule.swift'),
        'final class GreeterModule {}',
      );
      const files = renderEjectedProject({
        platform: 'ios',
        projectRoot,
        projectName: 'my-app',
        app: {
          nativePlugins: [
            {
              path: 'native/greeter',
              ios: { modules: { Greeter: 'GreeterModule' } },
            },
          ],
        },
        generatorVersion: '1.2.3',
      });
      expect(
        files.get('App/Plugins/greeter/GreeterModule.swift')?.toString(),
      ).toBe('final class GreeterModule {}');
      expect(files.get('App/AngularLynxPlugins.swift')?.toString()).toContain(
        'config.register(GreeterModule.self, withName: "Greeter", param: pluginHost)',
      );
    } finally {
      rmSync(projectRoot, { recursive: true, force: true });
    }
  });

  it("hands over a package plugin's files, with its version in the registration's header", () => {
    const projectRoot = mkdtempSync(
      path.join(os.tmpdir(), 'angular-lynx-eject-'),
    );
    try {
      const dir = path.join(projectRoot, 'node_modules/@example/echo');
      mkdirSync(path.join(dir, 'android/com/example/echo'), {
        recursive: true,
      });
      writeFileSync(
        path.join(dir, 'package.json'),
        JSON.stringify({
          name: '@example/echo',
          version: '1.2.0',
          angularLynx: {
            core: '*',
            nativePlugin: {
              android: {
                packageName: 'com.example.echo',
                modules: { Echo: 'EchoModule' },
              },
            },
          },
        }),
      );
      writeFileSync(
        path.join(dir, 'android/com/example/echo/EchoModule.kt'),
        'package com.example.echo\nclass EchoModule',
      );
      const files = renderEjectedProject({
        platform: 'android',
        projectRoot,
        projectName: 'my-app',
        app: { nativePlugins: [{ package: '@example/echo' }] },
        generatorVersion: '1.2.3',
      });
      expect(
        files
          .get(
            'app/src/main/java/plugins/example-echo/com/example/echo/EchoModule.kt',
          )
          ?.toString(),
      ).toBe('package com.example.echo\nclass EchoModule');
      const registration = files
        .get('app/src/main/java/dev/angularlynx/shell/AngularLynxPlugins.kt')
        ?.toString();
      expect(registration).toContain('// Plugin package @example/echo 1.2.0');
      expect(registration).toContain(
        'builder.registerModule("Echo", com.example.echo.EchoModule::class.java, activity)',
      );
    } finally {
      rmSync(projectRoot, { recursive: true, force: true });
    }
  });

  it('renders the configured iOS project with the eject marker', () => {
    const files = render('ios');
    expect(files.get('Config/App.xcconfig')?.toString()).toContain(
      'PRODUCT_BUNDLE_IDENTIFIER = com.example.ejected',
    );
    expect(files.has('App.xcodeproj/project.pbxproj')).toBe(true);
    expect(files.get(EJECT_MARKER)?.toString()).toContain(
      'Ejected from @blotch/angular-lynx-native 1.2.3.',
    );
    // npm never packs .gitignore, so eject writes its own.
    expect(files.get('.gitignore')?.toString()).toContain('Frameworks');
  });

  it('renders the configured Android project, binary files included', () => {
    const files = render('android');
    expect(files.get('angular-lynx.properties')?.toString()).toContain(
      'applicationId=com.example.ejected',
    );
    // A jar is a zip: it must come through byte for byte.
    expect(
      files.get('gradle/wrapper/gradle-wrapper.jar')?.subarray(0, 2).toString(),
    ).toBe('PK');
    expect(files.get('.gitignore')?.toString()).toContain('local.properties');
    expect(files.has('local.properties')).toBe(false);
  });

  // angular.json no longer applies to an ejected project, so one ejected
  // without Bluetooth gets no module to add the permission to later.
  it('has the Bluetooth module only when the app asks for Bluetooth', () => {
    for (const [platform, module] of [
      ['ios', 'App/BluetoothModule.swift'],
      ['android', 'app/src/main/java/dev/angularlynx/shell/BluetoothModule.kt'],
    ] as const) {
      expect(render(platform).has(module)).toBe(false);
      expect(
        render(platform, undefined, { permissions: { bluetooth: 'x' } }).has(
          module,
        ),
      ).toBe(true);
    }
  });

  it('keeps the canvas, WebGL and ANGLE by default, for the user to grow', () => {
    const ios = render('ios');
    for (const file of IOS_CANVAS_SOURCES)
      expect(ios.has(file), file).toBe(true);
    expect(ios.get('App.xcodeproj/project.pbxproj')?.toString()).toContain(
      'libEGL.xcframework',
    );
    const android = render('android');
    for (const file of ANDROID_CANVAS_SOURCES) {
      expect(android.has(`${ANDROID_SHELL_SOURCES}/${file}`), file).toBe(true);
    }
  });

  // The benchmark's ReactLynx iOS app is built from an ejected project, so
  // without this its shell carried the canvas and ANGLE that the AngularLynx
  // app's generated shell leaves out (issue #858).
  it('leaves out what `features` says the app never uses, as a generated project does', () => {
    const none = { canvas: false, webgl: false, secureRandom: true };
    const ios = render('ios', none);
    for (const file of IOS_CANVAS_SOURCES) {
      expect(ios.has(file), file).toBe(false);
    }
    const project = ios.get('App.xcodeproj/project.pbxproj')?.toString();
    expect(project).not.toMatch(/libEGL|libGLESv2/);
    expect(project).toContain('Lynx.xcframework in Embed Frameworks');
    expect(ios.has(EJECT_MARKER)).toBe(true);

    const android = render('android', none);
    for (const file of ANDROID_CANVAS_SOURCES) {
      expect(android.has(`${ANDROID_SHELL_SOURCES}/${file}`), file).toBe(false);
    }
    expect(
      android.get(`${ANDROID_SHELL_SOURCES}/MainActivity.kt`)?.toString(),
    ).not.toContain('angular-lynx:canvas');
  });

  // angular.json no longer applies to an ejected project, so one ejected
  // without filePicker has no module to turn on later: it's added by hand,
  // from the template.
  it('has the file picker module only when the app sets filePicker', () => {
    for (const [platform, module] of [
      ['ios', 'App/FilePickerModule.swift'],
      ['android', `${ANDROID_SHELL_SOURCES}/FilePickerModule.kt`],
    ] as const) {
      expect(render(platform).has(module)).toBe(false);
      expect(
        render(platform, undefined, { filePicker: true }).has(module),
      ).toBe(true);
    }
  });

  // angular.json no longer applies to an ejected project, so one ejected
  // without storeReview has no module to turn on later: it's added by hand,
  // from the template.
  it('has the store review module only when the app sets storeReview', () => {
    for (const [platform, module] of [
      ['ios', 'App/StoreReviewModule.swift'],
      ['android', `${ANDROID_SHELL_SOURCES}/StoreReviewModule.kt`],
    ] as const) {
      expect(render(platform).has(module)).toBe(false);
      expect(
        render(platform, undefined, { storeReview: true }).has(module),
      ).toBe(true);
    }
  });

  it('has the Wi-Fi module only when the app sets wifi', () => {
    for (const [platform, module] of [
      ['ios', 'App/WifiModule.swift'],
      ['android', `${ANDROID_SHELL_SOURCES}/WifiModule.kt`],
    ] as const) {
      expect(render(platform).has(module)).toBe(false);
      expect(
        render(platform, undefined, { wifi: { join: true } }).has(module),
      ).toBe(true);
    }
  });

  it('has the tracking module only when the app asks for tracking', () => {
    for (const [platform, module] of [
      ['ios', 'App/TrackingModule.swift'],
      ['android', `${ANDROID_SHELL_SOURCES}/TrackingModule.kt`],
    ] as const) {
      expect(render(platform).has(module)).toBe(false);
      expect(
        render(platform, undefined, {
          permissions: { tracking: 'Shows you ads' },
        }).has(module),
      ).toBe(true);
    }
  });

  it('has the calendar module only when the app sets calendar', () => {
    for (const [platform, module] of [
      ['ios', 'App/CalendarModule.swift'],
      ['android', `${ANDROID_SHELL_SOURCES}/CalendarModule.kt`],
    ] as const) {
      expect(render(platform).has(module)).toBe(false);
      expect(render(platform, undefined, { calendar: true }).has(module)).toBe(
        true,
      );
    }
  });

  it('has the share target module, and on iOS the Share Extension, only when the app sets shareTarget', () => {
    const shareTarget = { mimeTypes: ['image/*'] };
    for (const [platform, module] of [
      ['ios', 'App/ShareTargetModule.swift'],
      ['android', `${ANDROID_SHELL_SOURCES}/ShareTargetModule.kt`],
    ] as const) {
      expect(render(platform).has(module)).toBe(false);
      expect(render(platform, undefined, { shareTarget }).has(module)).toBe(
        true,
      );
    }
    expect(render('ios').has('ShareExtension/ShareViewController.swift')).toBe(
      false,
    );
    const sharing = render('ios', undefined, { shareTarget });
    expect(sharing.has('ShareExtension/ShareViewController.swift')).toBe(true);
    expect(sharing.get('App.xcodeproj/project.pbxproj')?.toString()).toContain(
      'ShareExtension.appex',
    );
  });

  it('has the geolocation module only when the app asks for location', () => {
    for (const [platform, module] of [
      ['ios', 'App/GeolocationModule.swift'],
      ['android', `${ANDROID_SHELL_SOURCES}/GeolocationModule.kt`],
    ] as const) {
      expect(render(platform).has(module)).toBe(false);
      expect(
        render(platform, undefined, {
          permissions: { location: 'Shows shops near you' },
        }).has(module),
      ).toBe(true);
    }
  });

  it('has the NFC module only when the app sets permissions.nfc', () => {
    for (const [platform, module] of [
      ['ios', 'App/NfcModule.swift'],
      ['android', `${ANDROID_SHELL_SOURCES}/NfcModule.kt`],
    ] as const) {
      expect(render(platform).has(module)).toBe(false);
      expect(
        render(platform, undefined, {
          permissions: { nfc: 'Reads cards' },
        }).has(module),
      ).toBe(true);
    }
  });

  it('has the audio recorder only when the app sets permissions.microphone', () => {
    for (const [platform, module] of [
      ['ios', 'App/AudioRecorderModule.swift'],
      ['android', `${ANDROID_SHELL_SOURCES}/AudioRecorderModule.kt`],
    ] as const) {
      expect(render(platform).has(module)).toBe(false);
      expect(
        render(platform, undefined, {
          permissions: { microphone: 'Records voice notes' },
        }).has(module),
      ).toBe(true);
    }
  });

  it('has the contacts reading module only when the app sets permissions.contacts, and the picker always', () => {
    for (const [platform, module, picker] of [
      ['ios', 'App/ContactsModule.swift', 'App/ContactPickerModule.swift'],
      [
        'android',
        `${ANDROID_SHELL_SOURCES}/ContactsModule.kt`,
        `${ANDROID_SHELL_SOURCES}/ContactPickerModule.kt`,
      ],
    ] as const) {
      const without = render(platform);
      expect(without.has(module)).toBe(false);
      expect(without.has(picker)).toBe(true);
      expect(
        render(platform, undefined, {
          permissions: { contacts: 'Finds your friends' },
        }).has(module),
      ).toBe(true);
    }
  });

  // Sign in with Apple is iOS's alone: the Android shell has no module.
  it('has the Sign in with Apple module and its entitlement only when the app sets signInWithApple', () => {
    const ejected = render('ios');
    expect(ejected.has('App/AppleSignInModule.swift')).toBe(false);
    expect(ejected.has('App/AppleSignInButton.swift')).toBe(false);
    expect(ejected.has('Config/App.entitlements')).toBe(false);
    const signingIn = render('ios', undefined, { signInWithApple: true });
    expect(signingIn.has('App/AppleSignInModule.swift')).toBe(true);
    expect(signingIn.has('App/AppleSignInButton.swift')).toBe(true);
    expect(signingIn.get('Config/App.entitlements')?.toString()).toContain(
      '<key>com.apple.developer.applesignin</key>',
    );
  });

  // As with storeReview: an ejected project without motion has no module to
  // turn on later.
  it('has the motion module only when the app sets motion', () => {
    for (const [platform, module] of [
      ['ios', 'App/MotionModule.swift'],
      ['android', `${ANDROID_SHELL_SOURCES}/MotionModule.kt`],
    ] as const) {
      expect(render(platform).has(module)).toBe(false);
      expect(render(platform, undefined, { motion: true }).has(module)).toBe(
        true,
      );
    }
  });
});
