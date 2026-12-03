import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { TEMPLATES_DIR } from '../generate.ts';
import { resolveAppOptions } from '../options.ts';
import {
  appShortcutsSwift,
  entitlementsPlist,
  infoPlistEntries,
  IOS_APPLE_SIGN_IN_SOURCES,
  IOS_BIOMETRICS_SOURCES,
  IOS_ENTITLEMENTS,
  iosEntitlements,
  IOS_FILE_PICKER_SOURCES,
  IOS_PHOTO_LIBRARY_SOURCES,
  IOS_BARCODE_SCANNER_SOURCE,
  IOS_MOTION_SOURCE,
  IOS_CRYPTO_SOURCE,
  IOS_CANVAS_SOURCES,
  IOS_STORE_REVIEW_SOURCE,
  IOS_CALENDAR_SOURCE,
  IOS_SHARE_EXTENSION_DIR,
  IOS_SHARE_TARGET_SOURCE,
  IOS_TRACKING_SOURCE,
  IOS_NFC_SOURCE,
  IOS_IMAGE_PICKER_SOURCE,
  IOS_AUDIO_RECORDER_SOURCE,
  IOS_CONTACTS_SOURCE,
  IOS_WIFI_SOURCE,
  IOS_GEOLOCATION_SOURCE,
  IOS_WEBGL_SOURCES,
  IOS_PRIVACY_MANIFEST,
  IOS_REQUIRED_REASONS,
  iosGenerator,
  LOCAL_NETWORK_REASON,
  mergeEntitlements,
  shareActivationRule,
  shareExtensionEntitlementsPlist,
  shareExtensionPlistEntries,
  shareGroup,
  shareScheme,
  withShareExtension,
  withoutFrameworks,
  xcconfig,
} from './project.ts';

const app = (options = {}) =>
  resolveAppOptions(options, { projectName: 'my-app' });

/**
 * A solid-color PNG of the given size (just the header matters here).
 */
const png = (width: number, height: number) => {
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'ascii');
  ihdr.writeUInt32BE(width, 8);
  ihdr.writeUInt32BE(height, 12);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    ihdr,
    deflateSync(Buffer.alloc(0)),
  ]);
};

describe('xcconfig', () => {
  it('writes the identity Xcode reads', () => {
    expect(
      xcconfig(
        app({
          appName: 'My $App // 2',
          appId: 'com.example.app',
          version: '1.2.0',
          buildNumber: 42,
          ios: { teamId: 'ABCDE12345' },
        }),
      ),
    ).toContain(
      [
        'ANGULAR_LYNX_PRODUCT_NAME = MyApp2',
        // `$` and `//` would otherwise start a variable and a comment.
        'ANGULAR_LYNX_DISPLAY_NAME = My $$App /$()/ 2',
        'PRODUCT_BUNDLE_IDENTIFIER = com.example.app',
        'MARKETING_VERSION = 1.2.0',
        'CURRENT_PROJECT_VERSION = 42',
        'DEVELOPMENT_TEAM = ABCDE12345',
      ].join('\n'),
    );
  });
});

describe('entitlements', () => {
  it('points the target at them only when an option adds one', () => {
    expect(xcconfig(app())).not.toContain('CODE_SIGN_ENTITLEMENTS');
    for (const options of [
      { appLinkDomains: ['example.com'] },
      { signInWithApple: true },
      { shareTarget: { mimeTypes: ['text/plain'] } },
      { permissions: { nfc: 'Reads your card' } },
    ]) {
      expect(xcconfig(app(options))).toContain(
        'CODE_SIGN_ENTITLEMENTS = Config/App.entitlements\n',
      );
    }
  });

  it('adds none for the options left at their defaults', () => {
    expect(iosEntitlements(app())).toEqual({});
  });

  it('adds the App Group the Share Extension leaves shares in with shareTarget', () => {
    expect(
      iosEntitlements(
        app({
          appId: 'com.example.notes',
          shareTarget: { mimeTypes: ['image/*'] },
        }),
      ),
    ).toEqual({
      'com.apple.security.application-groups': ['group.com.example.notes'],
    });
  });

  it("adds Sign in with Apple's entitlement with signInWithApple", () => {
    expect(entitlementsPlist(app({ signInWithApple: true }))).toContain(
      [
        '\t<key>com.apple.developer.applesignin</key>',
        '\t<array>',
        '\t\t<string>Default</string>',
        '\t</array>',
      ].join('\n'),
    );
  });

  // TAG is the only format an app for iOS 13 and later may declare.
  it("adds NFC Tag Reading's entitlement with permissions.nfc", () => {
    expect(
      entitlementsPlist(app({ permissions: { nfc: 'Reads your card' } })),
    ).toContain(
      [
        '\t<key>com.apple.developer.nfc.readersession.formats</key>',
        '\t<array>',
        '\t\t<string>TAG</string>',
        '\t</array>',
      ].join('\n'),
    );
  });

  it("adds each of wifi's parts' entitlement, only for the parts it turns on", () => {
    const permissions = { location: 'Find your Wi-Fi network' };
    expect(iosEntitlements(app({ wifi: { join: true } }))).toEqual({
      'com.apple.developer.networking.HotspotConfiguration': true,
    });
    expect(
      iosEntitlements(app({ permissions, wifi: { readCurrentNetwork: true } })),
    ).toEqual({ 'com.apple.developer.networking.wifi-info': true });
    const plist = entitlementsPlist(
      app({ permissions, wifi: { join: true, readCurrentNetwork: true } }),
    );
    expect(plist).toContain(
      '<!-- Written by @blotch/angular-lynx-native from wifi.join, wifi.readCurrentNetwork in angular.json. -->',
    );
    expect(plist).toContain(
      [
        '\t<key>com.apple.developer.networking.HotspotConfiguration</key>',
        '\t<true/>',
        '\t<key>com.apple.developer.networking.wifi-info</key>',
        '\t<true/>',
      ].join('\n'),
    );
    expect(iosEntitlements(app({ wifi: {} }))).toEqual({});
  });

  // Each option's keys go in the one file, so a second capability doesn't
  // drop the first.
  it("merges every option's entitlements into one file, its keys sorted", () => {
    const plist = entitlementsPlist(
      app({ appLinkDomains: ['example.com'], signInWithApple: true }),
    );
    expect(plist).toContain(
      '<!-- Written by @blotch/angular-lynx-native from appLinkDomains, signInWithApple in angular.json. -->',
    );
    expect(plist).toContain(
      [
        '<dict>',
        '\t<key>com.apple.developer.applesignin</key>',
        '\t<array>',
        '\t\t<string>Default</string>',
        '\t</array>',
        '\t<key>com.apple.developer.associated-domains</key>',
        '\t<array>',
        '\t\t<string>applinks:example.com</string>',
        '\t</array>',
        '</dict>',
      ].join('\n'),
    );
  });

  it('names a capability for each option, which build.ts matches signing errors against', () => {
    expect(
      IOS_ENTITLEMENTS.map(({ option, capability }) => [option, capability]),
    ).toEqual([
      ['appLinkDomains', 'Associated Domains'],
      ['signInWithApple', 'Sign In with Apple'],
      ['shareTarget', 'App Groups'],
      ['permissions.nfc', 'NFC Tag Reading'],
      ['wifi.join', 'Hotspot Configuration'],
      ['wifi.readCurrentNetwork', 'Access WiFi Information'],
    ]);
  });

  it('associate the app with each domain', () => {
    expect(
      entitlementsPlist(app({ appLinkDomains: ['example.com', '*.a.b'] })),
    ).toContain(
      [
        '\t<key>com.apple.developer.associated-domains</key>',
        '\t<array>',
        '\t\t<string>applinks:example.com</string>',
        '\t\t<string>applinks:*.a.b</string>',
        '\t</array>',
      ].join('\n'),
    );
  });
});

describe('mergeEntitlements', () => {
  it("joins two options' lists under one key, each value once", () => {
    expect(
      mergeEntitlements([
        {
          option: 'appLinkDomains',
          entitlements: {
            'com.apple.developer.associated-domains': [
              'applinks:example.com',
              'applinks:example.com',
            ],
          },
        },
        {
          option: 'passwordAutofill',
          entitlements: {
            'com.apple.developer.associated-domains': [
              'webcredentials:example.com',
              'applinks:example.com',
            ],
            'aps-environment': 'production',
          },
        },
      ]),
    ).toEqual({
      'aps-environment': 'production',
      'com.apple.developer.associated-domains': [
        'applinks:example.com',
        'webcredentials:example.com',
      ],
    });
  });

  it('keeps a flag or a string two options agree on', () => {
    expect(
      mergeEntitlements([
        { option: 'a', entitlements: { flag: true, mode: 'x' } },
        { option: 'b', entitlements: { flag: true, mode: 'x' } },
      ]),
    ).toEqual({ flag: true, mode: 'x' });
  });

  // Only one value can be signed, and picking one would quietly break the
  // other option's feature.
  it.each([
    [true, false],
    ['development', 'production'],
    [['a'], 'a'],
    ['a', ['a']],
  ])('rejects two options setting one key to %j and %j', (first, second) => {
    expect(() =>
      mergeEntitlements([
        { option: 'first', entitlements: { key: first } },
        { option: 'second', entitlements: { key: second } },
      ]),
    ).toThrow(/^first and second set the key entitlement to different values/);
  });
});

describe('infoPlistEntries', () => {
  it('lists the orientations', () => {
    expect(infoPlistEntries(app({ orientation: 'landscape' }))).toBe(
      [
        '<key>UILaunchScreen</key>',
        '<dict>',
        '\t<key>UIColorName</key>',
        '\t<string>LaunchBackground</string>',
        '</dict>',
        '<key>UISupportedInterfaceOrientations</key>',
        '<array>',
        '\t<string>UIInterfaceOrientationLandscapeLeft</string>',
        '\t<string>UIInterfaceOrientationLandscapeRight</string>',
        '</array>',
        '<key>AngularLynxEdgeToEdge</key>',
        '<true/>',
        '<key>AngularLynxTextScaling</key>',
        '<true/>',
        '<key>NSPhotoLibraryAddUsageDescription</key>',
        '<string>Saves the images you choose to your photo library.</string>',
        '<key>LSApplicationQueriesSchemes</key>',
        '<array>',
        '\t<string>http</string>',
        '\t<string>https</string>',
        '\t<string>mailto</string>',
        '\t<string>tel</string>',
        '\t<string>sms</string>',
        '</array>',
      ].join('\n'),
    );
  });

  it("names the splash image in the launch screen when there's one", () => {
    expect(
      infoPlistEntries(
        app({ splash: { image: 'splash.png', imageWidth: 100 } }),
      ),
    ).toContain(
      [
        '<key>UILaunchScreen</key>',
        '<dict>',
        '\t<key>UIColorName</key>',
        '\t<string>LaunchBackground</string>',
        '\t<key>UIImageName</key>',
        '\t<string>LaunchImage</string>',
        '</dict>',
      ].join('\n'),
    );
  });

  it("gives Save Image a reason, so the share sheet's action doesn't end the app", () => {
    expect(infoPlistEntries(app({}))).toContain(
      '<key>NSPhotoLibraryAddUsageDescription</key>\n<string>Saves the images you choose to your photo library.</string>',
    );
    const entries = infoPlistEntries(
      app({ permissions: { savePhotos: 'Saves your edits' } }),
    );
    expect(entries).toContain(
      '<key>NSPhotoLibraryAddUsageDescription</key>\n<string>Saves your edits</string>',
    );
    expect(entries.match(/NSPhotoLibraryAddUsageDescription/g)).toHaveLength(1);
  });

  it('asks for the local network only in the development app', () => {
    expect(infoPlistEntries(app({}))).not.toContain(
      'NSLocalNetworkUsageDescription',
    );
    expect(infoPlistEntries(app({}), { development: true })).toContain(
      `<key>NSLocalNetworkUsageDescription</key>\n<string>${LOCAL_NETWORK_REASON}</string>`,
    );
  });

  it('asks for the local network with the app’s own reason when it uses it', () => {
    const reason = 'Finds the printers on your network';
    for (const development of [false, true]) {
      const entries = infoPlistEntries(
        app({ permissions: { localNetwork: reason } }),
        { development },
      );
      expect(entries).toContain(
        `<key>NSLocalNetworkUsageDescription</key>\n<string>${reason}</string>`,
      );
      expect(entries.match(/NSLocalNetworkUsageDescription/g)).toHaveLength(1);
    }
  });

  it("gives Bluetooth the app's reason, only when it asks for Bluetooth", () => {
    expect(infoPlistEntries(app({}))).not.toContain('NSBluetooth');
    expect(
      infoPlistEntries(
        app({ permissions: { bluetooth: 'Connects to your <heart> monitor' } }),
      ),
    ).toContain(
      '<key>NSBluetoothAlwaysUsageDescription</key>\n<string>Connects to your &lt;heart&gt; monitor</string>',
    );
  });

  it('tells the shell to keep the page inside the safe area', () => {
    expect(infoPlistEntries(app({ edgeToEdge: false }))).toContain(
      '<key>AngularLynxEdgeToEdge</key>\n<false/>',
    );
  });

  it("tells the shell whether text follows Dynamic Type, and the scale's cap", () => {
    const defaults = infoPlistEntries(app());
    expect(defaults).toContain('<key>AngularLynxTextScaling</key>\n<true/>');
    expect(defaults).not.toContain('AngularLynxMaxTextScale');
    expect(infoPlistEntries(app({ textScaling: { max: 1.6 } }))).toContain(
      '<key>AngularLynxTextScaling</key>\n<true/>\n<key>AngularLynxMaxTextScale</key>\n<real>1.6</real>',
    );
    expect(infoPlistEntries(app({ textScaling: false }))).toContain(
      '<key>AngularLynxTextScaling</key>\n<false/>',
    );
  });

  it('lists the schemes canOpenURL asks about', () => {
    expect(
      infoPlistEntries(app({ canOpenURLSchemes: ['whatsapp'] })),
    ).toContain('<string>sms</string>\n\t<string>whatsapp</string>\n</array>');
  });

  it('adds usage descriptions and URL schemes', () => {
    const entries = infoPlistEntries(
      app({
        permissions: { camera: 'Scan <receipts>', notifications: 'News' },
        deepLinkSchemes: ['myapp'],
        appId: 'com.example.app',
      }),
    );
    expect(entries).toContain(
      '<key>NSCameraUsageDescription</key>\n<string>Scan &lt;receipts&gt;</string>',
    );
    // iOS has no usage string for notifications.
    expect(entries).not.toContain('News');
    expect(entries).toContain('<string>myapp</string>');
    expect(entries).toContain('<key>CFBundleURLName</key>');
  });
});

describe('appShortcutsSwift', () => {
  const swift = appShortcutsSwift(
    app({
      shortcuts: [
        {
          id: 'refresh',
          title: 'Refresh',
          phrases: ['Refresh {appName}', 'Reload {appName} now'],
          symbol: 'arrow.clockwise',
        },
        { id: 'show-photos', title: 'Show photos', route: '/photos' },
      ],
    }),
  );

  it('makes each shortcut an App Intent that opens the app and leaves its ID and route for the runtime', () => {
    expect(swift).toContain(
      [
        '@available(iOS 16.0, *)',
        'struct Shortcut_refresh: AppIntent {',
        '  static let title: LocalizedStringResource = "Refresh"',
      ].join('\n'),
    );
    expect(swift).toContain('ShortcutCenter.shared.run(id: "refresh")\n');
    // A hyphen can't be in a Swift type's name.
    expect(swift).toContain('struct Shortcut_show_photos: AppIntent {');
    expect(swift).toContain(
      'ShortcutCenter.shared.run(id: "show-photos", route: "/photos")',
    );
    expect(swift.match(/static let openAppWhenRun = true/g)).toHaveLength(2);
    expect(swift).toContain(
      'static var supportedModes: IntentModes { .foreground }',
    );
  });

  it("lists them in the app's one shortcuts provider, with the app's name where Siri hears it", () => {
    expect(swift).toContain(
      [
        'struct AngularLynxAppShortcuts: AppShortcutsProvider {',
        '  static var appShortcuts: [AppShortcut] {',
        '    AppShortcut(',
        '      intent: Shortcut_refresh(),',
        '      phrases: [',
        '        "Refresh \\(.applicationName)",',
        '        "Reload \\(.applicationName) now",',
        '      ],',
        '      shortTitle: "Refresh",',
        '      systemImageName: "arrow.clockwise"',
        '    )',
        '    AppShortcut(',
        '      intent: Shortcut_show_photos(),',
        '      phrases: [',
        '        "Show photos in \\(.applicationName)",',
        '      ],',
        // No symbol: the argument is left out, and so is the comma.
        '      shortTitle: "Show photos"',
        '    )',
        '  }',
        '}',
      ].join('\n'),
    );
  });

  it('keeps a quote or a backslash in a title from ending the string or starting an interpolation', () => {
    const escaped = appShortcutsSwift(
      app({
        shortcuts: [
          {
            id: 'quote',
            title: 'Say "hi" \\(now)',
            phrases: ['Say "hi" with {appName}'],
            route: '/say/"hi"',
          },
        ],
      }),
    );
    expect(escaped).toContain('= "Say \\"hi\\" \\\\(now)"');
    expect(escaped).toContain('"Say \\"hi\\" with \\(.applicationName)",');
    expect(escaped).toContain('route: "/say/\\"hi\\"")');
  });
});

describe('iosGenerator', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'angular-lynx-ios-'));
    cpSync(path.join(TEMPLATES_DIR, 'ios'), dir, { recursive: true });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('fills the real template', () => {
    iosGenerator.configure(
      dir,
      app({ permissions: { camera: 'Scan' }, orientation: 'all' }),
      dir,
    );
    const plist = readFileSync(path.join(dir, 'App/Info.plist'), 'utf8');
    expect(plist).toContain('<key>NSCameraUsageDescription</key>');
    expect(plist).toContain('UIInterfaceOrientationLandscapeLeft');
    expect(plist.match(/UISupportedInterfaceOrientations/g)).toHaveLength(1);
    expect(plist.match(/UILaunchScreen/g)).toHaveLength(1);
    expect(plist).toContain('<key>LSApplicationQueriesSchemes</key>');
    expect(iosGenerator.bundleDir(dir)).toBe(path.join(dir, 'LynxBundle'));
  });

  it('keeps the motion module only in an app with motion', () => {
    const module = path.join(dir, IOS_MOTION_SOURCE);
    // In the template, so a renamed file can't stay in every app unnoticed.
    expect(existsSync(module)).toBe(true);
    const withMotion = app({ motion: true });
    iosGenerator.configure(dir, withMotion, dir);
    iosGenerator.leaveOut(
      dir,
      { canvas: true, webgl: true, secureRandom: true },
      withMotion,
    );
    expect(existsSync(module)).toBe(true);

    // A fresh copy of the template, as prepareProject generates from.
    rmSync(dir, { recursive: true, force: true });
    cpSync(path.join(TEMPLATES_DIR, 'ios'), dir, { recursive: true });
    const without = app();
    iosGenerator.configure(dir, without, dir);
    iosGenerator.leaveOut(
      dir,
      { canvas: true, webgl: true, secureRandom: true },
      without,
    );
    expect(existsSync(module)).toBe(false);
    // LynxViewController registers it by the name the module gives itself,
    // so the shell builds without it.
    expect(
      readFileSync(path.join(TEMPLATES_DIR, 'ios', IOS_MOTION_SOURCE), 'utf8'),
    ).toContain('@objc(AngularLynxMotionModule)');
    const controller = readFileSync(
      path.join(dir, 'App/LynxViewController.swift'),
      'utf8',
    );
    expect(controller).toContain(
      'NSClassFromString("AngularLynxMotionModule")',
    );
    expect(controller).not.toContain('MotionModule.self');
  });

  it('keeps the crypto module only in an app that calls getRandomValues', () => {
    const module = path.join(dir, IOS_CRYPTO_SOURCE);
    // In the template, so a renamed file can't stay in every app unnoticed.
    expect(existsSync(module)).toBe(true);
    iosGenerator.configure(dir, app(), dir);
    iosGenerator.leaveOut(
      dir,
      { canvas: false, webgl: false, secureRandom: true },
      app(),
    );
    expect(existsSync(module)).toBe(true);

    // A fresh copy of the template, as prepareProject generates from.
    rmSync(dir, { recursive: true, force: true });
    cpSync(path.join(TEMPLATES_DIR, 'ios'), dir, { recursive: true });
    iosGenerator.configure(dir, app(), dir);
    iosGenerator.leaveOut(
      dir,
      { canvas: true, webgl: true, secureRandom: false },
      app(),
    );
    expect(existsSync(module)).toBe(false);
    // LynxViewController registers it by the name the module gives itself,
    // so the shell builds without it.
    const source = readFileSync(
      path.join(TEMPLATES_DIR, 'ios', IOS_CRYPTO_SOURCE),
      'utf8',
    );
    expect(source).toContain('@objc(AngularLynxCryptoModule)');
    expect(source).toContain('"AngularLynxCrypto"');
    expect(source).toContain('SecRandomCopyBytes');
    const controller = readFileSync(
      path.join(dir, 'App/LynxViewController.swift'),
      'utf8',
    );
    expect(controller).toContain(
      'NSClassFromString("AngularLynxCryptoModule")',
    );
    expect(controller).not.toContain('CryptoModule.self');
  });

  it("gives Lynx the color scheme, the app's own choice over the phone's", () => {
    iosGenerator.configure(dir, app(), dir);
    const controller = readFileSync(
      path.join(dir, 'App/LynxViewController.swift'),
      'utf8',
    );
    // From the first frame, for the media queries Lynx evaluates itself.
    expect(controller).toContain('builder.colorScheme = self.builtColorScheme');
    // On every switch, before and since iOS 17, and after a load, which gives
    // the new engine the scheme the LynxView was built with.
    expect(controller.match(/applyColorScheme\(\)\n/g)?.length).toBe(4);
    expect(controller).toContain('appliedColorScheme = builtColorScheme');
    // Lynx's updateColorScheme:, as Swift imports it.
    expect(controller).toContain('lynxView?.update(scheme)');
    // A reload starts from the phone's again, as the runtime does.
    expect(controller).toContain('self?.colorSchemeOverride = nil');
    // The module reaches the controller through its param.
    expect(controller).toContain(
      'config.register(ShellModule.self, param: AngularLynxPluginHost(self))',
    );
    const module = readFileSync(
      path.join(dir, 'App/ShellModule.swift'),
      'utf8',
    );
    expect(module).toContain('"setColorScheme": NSStringFromSelector');
    expect(module).toContain('host?.setColorScheme(scheme)');
  });

  it("keeps the barcode scanner's module only with the camera permission", () => {
    const module = path.join(dir, IOS_BARCODE_SCANNER_SOURCE);
    // In the template, so a renamed file can't stay in every app unnoticed.
    expect(existsSync(module)).toBe(true);
    iosGenerator.configure(dir, app({ permissions: { camera: 'Scan' } }), dir);
    expect(existsSync(module)).toBe(true);

    // Without NSCameraUsageDescription, App Store Connect flags an app whose
    // code uses the camera.
    iosGenerator.configure(dir, app({ permissions: { photos: 'x' } }), dir);
    expect(existsSync(module)).toBe(false);
    // LynxViewController registers it by name, so it builds without it.
    const controller = readFileSync(
      path.join(dir, 'App/LynxViewController.swift'),
      'utf8',
    );
    expect(controller).toContain(
      'NSClassFromString("AngularLynxBarcodeScannerModule")',
    );
    expect(controller).not.toContain('BarcodeScannerModule.self');
  });

  it('keeps the store review module only in an app with storeReview', () => {
    /**
     * Generates from a fresh copy of the template, as prepareProject does.
     */
    const generate = (options: object) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'ios'), dir, { recursive: true });
      const resolved = app(options);
      iosGenerator.configure(dir, resolved, dir);
      iosGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom: true },
        resolved,
      );
      return existsSync(path.join(dir, IOS_STORE_REVIEW_SOURCE));
    };
    expect(generate({ storeReview: true })).toBe(true);
    expect(generate({})).toBe(false);
    // LynxViewController registers it by the name the module gives itself.
    expect(
      readFileSync(
        path.join(TEMPLATES_DIR, 'ios', IOS_STORE_REVIEW_SOURCE),
        'utf8',
      ),
    ).toContain('@objc(AngularLynxStoreReviewModule)');
    expect(
      readFileSync(path.join(dir, 'App/LynxViewController.swift'), 'utf8'),
    ).toContain('NSClassFromString("AngularLynxStoreReviewModule")');
  });

  it('keeps the tracking module only in an app with permissions.tracking, with its usage description', () => {
    const generate = (options: object) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'ios'), dir, { recursive: true });
      const resolved = app(options);
      iosGenerator.configure(dir, resolved, dir);
      iosGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom: true },
        resolved,
      );
      return existsSync(path.join(dir, IOS_TRACKING_SOURCE));
    };
    expect(generate({ permissions: { tracking: 'Shows you ads' } })).toBe(true);
    expect(readFileSync(path.join(dir, 'App/Info.plist'), 'utf8')).toContain(
      '<key>NSUserTrackingUsageDescription</key>\n\t<string>Shows you ads</string>',
    );
    expect(generate({})).toBe(false);
    expect(
      readFileSync(path.join(dir, 'App/Info.plist'), 'utf8'),
    ).not.toContain('NSUserTrackingUsageDescription');
    expect(
      readFileSync(
        path.join(TEMPLATES_DIR, 'ios', IOS_TRACKING_SOURCE),
        'utf8',
      ),
    ).toContain('@objc(AngularLynxTrackingModule)');
    expect(
      readFileSync(path.join(dir, 'App/LynxViewController.swift'), 'utf8'),
    ).toContain('NSClassFromString("AngularLynxTrackingModule")');
  });

  it('keeps the calendar module only in an app with calendar', () => {
    const generate = (options: object) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'ios'), dir, { recursive: true });
      const resolved = app(options);
      iosGenerator.configure(dir, resolved, dir);
      iosGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom: true },
        resolved,
      );
      return existsSync(path.join(dir, IOS_CALENDAR_SOURCE));
    };
    expect(generate({ calendar: true })).toBe(true);
    expect(generate({})).toBe(false);
    expect(
      readFileSync(
        path.join(TEMPLATES_DIR, 'ios', IOS_CALENDAR_SOURCE),
        'utf8',
      ),
    ).toContain('@objc(AngularLynxCalendarModule)');
    expect(
      readFileSync(path.join(dir, 'App/LynxViewController.swift'), 'utf8'),
    ).toContain('NSClassFromString("AngularLynxCalendarModule")');
  });

  it('keeps the Sign in with Apple module and button only in an app with signInWithApple', () => {
    /**
     * Generates from a fresh copy of the template, as prepareProject does.
     */
    const generate = (options: object) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'ios'), dir, { recursive: true });
      const resolved = app(options);
      iosGenerator.configure(dir, resolved, dir);
      iosGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom: true },
        resolved,
      );
      return {
        module: IOS_APPLE_SIGN_IN_SOURCES.every((file) =>
          existsSync(path.join(dir, file)),
        ),
        gone: IOS_APPLE_SIGN_IN_SOURCES.every(
          (file) => !existsSync(path.join(dir, file)),
        ),
        entitlements: existsSync(path.join(dir, 'Config/App.entitlements')),
      };
    };
    // The module and the entitlement go together: the sheet fails without
    // the entitlement, and a Personal Team can't sign it.
    expect(generate({ signInWithApple: true })).toEqual({
      module: true,
      gone: false,
      entitlements: true,
    });
    expect(generate({})).toEqual({
      module: false,
      gone: true,
      entitlements: false,
    });
    // LynxViewController registers the module, and XElementRegistry the
    // button, by the names they give themselves.
    const [moduleSource, buttonSource] = IOS_APPLE_SIGN_IN_SOURCES.map((file) =>
      readFileSync(path.join(TEMPLATES_DIR, 'ios', file), 'utf8'),
    );
    expect(moduleSource).toContain('@objc(AngularLynxAppleSignInModule)');
    expect(buttonSource).toContain('@objc(AngularLynxAppleSignInButton)');
    expect(
      readFileSync(path.join(dir, 'App/LynxViewController.swift'), 'utf8'),
    ).toContain('NSClassFromString("AngularLynxAppleSignInModule")');
    expect(
      readFileSync(path.join(dir, 'App/XElementRegistry.swift'), 'utf8'),
    ).toContain('NSClassFromString("AngularLynxAppleSignInButton")');
  });

  it('keeps the NFC module, its usage description and its entitlement only in an app with permissions.nfc', () => {
    const generate = (options: object) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'ios'), dir, { recursive: true });
      const resolved = app(options);
      iosGenerator.configure(dir, resolved, dir);
      iosGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom: true },
        resolved,
      );
      return {
        module: existsSync(path.join(dir, IOS_NFC_SOURCE)),
        entitlements: existsSync(path.join(dir, 'Config/App.entitlements')),
        reason:
          /<key>NFCReaderUsageDescription<\/key>\s*<string>Reads your card<\/string>/.test(
            readFileSync(path.join(dir, 'App/Info.plist'), 'utf8'),
          ),
      };
    };
    expect(generate({ permissions: { nfc: 'Reads your card' } })).toEqual({
      module: true,
      entitlements: true,
      reason: true,
    });
    expect(generate({})).toEqual({
      module: false,
      entitlements: false,
      reason: false,
    });
    expect(
      readFileSync(path.join(TEMPLATES_DIR, 'ios', IOS_NFC_SOURCE), 'utf8'),
    ).toContain('@objc(AngularLynxNfcModule)');
    expect(
      readFileSync(path.join(dir, 'App/LynxViewController.swift'), 'utf8'),
    ).toContain('NSClassFromString("AngularLynxNfcModule")');
  });

  it("keeps LynxImagePicker's camera only in an app with permissions.camera", () => {
    const generate = (options: object) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'ios'), dir, { recursive: true });
      const resolved = app(options);
      iosGenerator.configure(dir, resolved, dir);
      iosGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom: true },
        resolved,
      );
      return readFileSync(path.join(dir, IOS_IMAGE_PICKER_SOURCE), 'utf8');
    };

    const withCamera = generate({ permissions: { camera: 'Takes a photo' } });
    expect(withCamera).toContain('methods["takePhoto"]');
    expect(withCamera).toContain('import AVFoundation');
    expect(withCamera).toContain('sourceType = .camera');

    const without = generate({});
    // No camera code at all, for App Store Connect's ITMS-90683 check.
    expect(without).not.toMatch(
      /func takePhoto|"takePhoto"|import AVFoundation|AVCaptureDevice|UIImagePickerController|\/\/ angular-lynx:image-picker-camera/,
    );
    expect(without).toContain('PHPickerViewController');
    expect(without).toContain('"pick": NSStringFromSelector');
  });

  it('keeps the audio recorder and its usage description only in an app with permissions.microphone', () => {
    const generate = (options: object) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'ios'), dir, { recursive: true });
      const resolved = app(options);
      iosGenerator.configure(dir, resolved, dir);
      iosGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom: true },
        resolved,
      );
      return {
        module: existsSync(path.join(dir, IOS_AUDIO_RECORDER_SOURCE)),
        reason:
          /<key>NSMicrophoneUsageDescription<\/key>\s*<string>Records voice notes<\/string>/.test(
            readFileSync(path.join(dir, 'App/Info.plist'), 'utf8'),
          ),
      };
    };
    expect(
      generate({ permissions: { microphone: 'Records voice notes' } }),
    ).toEqual({ module: true, reason: true });
    expect(generate({})).toEqual({ module: false, reason: false });
    expect(
      readFileSync(
        path.join(TEMPLATES_DIR, 'ios', IOS_AUDIO_RECORDER_SOURCE),
        'utf8',
      ),
    ).toContain('@objc(AngularLynxAudioRecorderModule)');
    expect(
      readFileSync(path.join(dir, 'App/LynxViewController.swift'), 'utf8'),
    ).toContain('NSClassFromString("AngularLynxAudioRecorderModule")');
  });

  it('keeps the contacts reading module and its usage description only in an app with permissions.contacts, and the picker in every app', () => {
    const generate = (options: object) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'ios'), dir, { recursive: true });
      const resolved = app(options);
      iosGenerator.configure(dir, resolved, dir);
      iosGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom: true },
        resolved,
      );
      return {
        module: existsSync(path.join(dir, IOS_CONTACTS_SOURCE)),
        picker: existsSync(path.join(dir, 'App/ContactPickerModule.swift')),
        reason:
          /<key>NSContactsUsageDescription<\/key>\s*<string>Finds your friends<\/string>/.test(
            readFileSync(path.join(dir, 'App/Info.plist'), 'utf8'),
          ),
      };
    };
    expect(
      generate({ permissions: { contacts: 'Finds your friends' } }),
    ).toEqual({ module: true, picker: true, reason: true });
    expect(generate({})).toEqual({
      module: false,
      picker: true,
      reason: false,
    });
    expect(
      readFileSync(
        path.join(TEMPLATES_DIR, 'ios', IOS_CONTACTS_SOURCE),
        'utf8',
      ),
    ).toContain('@objc(AngularLynxContactsModule)');
    const controller = readFileSync(
      path.join(dir, 'App/LynxViewController.swift'),
      'utf8',
    );
    expect(controller).toContain(
      'NSClassFromString("AngularLynxContactsModule")',
    );
    expect(controller).toContain('config.register(ContactPickerModule.self)');
  });

  it('keeps the Wi-Fi module only in an app with wifi, with only the parts it turns on', () => {
    const permissions = { location: 'Find your Wi-Fi network' };
    const generate = (options: object) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'ios'), dir, { recursive: true });
      const resolved = app(options);
      iosGenerator.configure(dir, resolved, dir);
      iosGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom: true },
        resolved,
      );
      const module = path.join(dir, IOS_WIFI_SOURCE);
      return existsSync(module) ? readFileSync(module, 'utf8') : undefined;
    };

    const both = generate({
      permissions,
      wifi: { join: true, readCurrentNetwork: true },
    });
    expect(both).toContain('import CoreLocation');
    expect(both).toContain('NEHotspotConfigurationManager.shared.apply');
    expect(both).toContain('checkJoined');

    // App Store Connect flags location code without a usage description,
    // so an app that only joins has none, and trusts apply.
    const joinOnly = generate({ wifi: { join: true } })!;
    expect(joinOnly).toContain('methods["join"]');
    expect(joinOnly).not.toMatch(
      /import CoreLocation|CLLocationManager\b|func currentNetwork|checkJoined\(|^\s*\/\/ angular-lynx:wifi-read/m,
    );

    const readOnly = generate({
      permissions,
      wifi: { readCurrentNetwork: true },
    })!;
    expect(readOnly).toContain('methods["currentNetwork"]');
    expect(readOnly).not.toMatch(
      /NEHotspotConfigurationManager\.shared|methods\["join"\]|^\s*\/\/ angular-lynx:wifi-join/m,
    );

    expect(generate({})).toBeUndefined();
    expect(
      readFileSync(path.join(TEMPLATES_DIR, 'ios', IOS_WIFI_SOURCE), 'utf8'),
    ).toContain('@objc(AngularLynxWifiModule)');
    expect(
      readFileSync(path.join(dir, 'App/LynxViewController.swift'), 'utf8'),
    ).toContain('NSClassFromString("AngularLynxWifiModule")');
  });

  it('keeps the geolocation module only in an app with permissions.location, with its usage description', () => {
    const generate = (options: object) => {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'ios'), dir, { recursive: true });
      const resolved = app(options);
      iosGenerator.configure(dir, resolved, dir);
      iosGenerator.leaveOut(
        dir,
        { canvas: true, webgl: true, secureRandom: true },
        resolved,
      );
      return {
        module: existsSync(path.join(dir, IOS_GEOLOCATION_SOURCE)),
        reason:
          /<key>NSLocationWhenInUseUsageDescription<\/key>\s*<string>Shows shops near you<\/string>/.test(
            readFileSync(path.join(dir, 'App/Info.plist'), 'utf8'),
          ),
      };
    };
    expect(
      generate({ permissions: { location: 'Shows shops near you' } }),
    ).toEqual({ module: true, reason: true });
    expect(generate({})).toEqual({ module: false, reason: false });
    const source = () =>
      readFileSync(path.join(dir, IOS_GEOLOCATION_SOURCE), 'utf8');
    // The Always and area code goes with the Always reason, which App Store
    // Connect asks for in an app whose code asks for Always.
    generate({ permissions: { location: 'Shows shops near you' } });
    expect(source()).not.toContain('requestAlwaysAuthorization');
    expect(source()).not.toContain('startMonitoring');
    expect(source()).not.toMatch(/^\s*\/\/ \/?angular-lynx:location-always$/m);
    expect(source()).toContain('"startWatch"');
    generate({
      permissions: {
        location: 'Shows shops near you',
        locationAlways: 'Tells you when you reach a shop',
      },
    });
    expect(source()).toContain('requestAlwaysAuthorization()');
    expect(source()).toContain('methods["startRegionWatch"]');
    expect(
      readFileSync(
        path.join(TEMPLATES_DIR, 'ios', IOS_GEOLOCATION_SOURCE),
        'utf8',
      ),
    ).toContain('@objc(AngularLynxGeolocationModule)');
    expect(
      readFileSync(path.join(dir, 'App/LynxViewController.swift'), 'utf8'),
    ).toContain('NSClassFromString("AngularLynxGeolocationModule")');
  });

  it('writes the entitlements beside the xcconfig, only with app link domains', () => {
    const entitlements = path.join(dir, 'Config/App.entitlements');
    iosGenerator.configure(dir, app(), dir);
    expect(existsSync(entitlements)).toBe(false);

    iosGenerator.configure(dir, app({ appLinkDomains: ['example.com'] }), dir);
    expect(readFileSync(entitlements, 'utf8')).toContain(
      '<string>applinks:example.com</string>',
    );
    expect(
      readFileSync(path.join(dir, 'Config/App.xcconfig'), 'utf8'),
    ).toContain('CODE_SIGN_ENTITLEMENTS = Config/App.entitlements');
  });

  it('lets the app draw at 120 fps on a ProMotion iPhone', () => {
    iosGenerator.configure(dir, app(), dir);
    // Without it iOS holds the app's CADisplayLink, which Lynx animates
    // through, to 60 fps on an iPhone.
    expect(readFileSync(path.join(dir, 'App/Info.plist'), 'utf8')).toContain(
      '<key>CADisableMinimumFrameDurationOnPhone</key>\n\t<true/>',
    );
  });

  it("asks for 120 fps on Core Animation's transitions before the first LynxView", () => {
    iosGenerator.configure(dir, app(), dir);
    // Lynx's Core Animation transitions ask for no rate, which iOS runs at
    // 60 fps even with the Info.plist key, so the shell asks on each one as
    // it's added, leaving loops that never end at the system's rate.
    const swift = readFileSync(
      path.join(dir, 'App/AnimationFrameRate.swift'),
      'utf8',
    );
    expect(swift).toContain(
      'CAFrameRateRange(minimum: 80, maximum: 120, preferred: 120)',
    );
    expect(swift).toContain('#selector(CALayer.add(_:forKey:))');
    const delegate = readFileSync(
      path.join(dir, 'App/AppDelegate.swift'),
      'utf8',
    );
    expect(delegate.indexOf('AnimationFrameRate.install()')).toBeGreaterThan(
      -1,
    );
    expect(delegate.indexOf('AnimationFrameRate.install()')).toBeLessThan(
      delegate.indexOf('LynxEnv.sharedInstance().prepareConfig'),
    );
  });

  it("leaves Lynx's INFO lines out of a release build's log, before Lynx starts", () => {
    iosGenerator.configure(dir, app(), dir);
    // Lynx's release frameworks log every touch move, flush, layout and
    // module call at INFO, each with a synchronous NSLog on the engine or UI
    // thread. The Debug configuration `ng serve --platform ios` builds
    // defines DEBUG, so it keeps them.
    const delegate = readFileSync(
      path.join(dir, 'App/AppDelegate.swift'),
      'utf8',
    );
    const gate =
      /#if !DEBUG\s+SetMinimumLoggingLevel\(\.warning\)\s+#endif/.exec(
        delegate,
      );
    expect(gate).not.toBeNull();
    // The launch's first statement, so Lynx's own start is left out too:
    // only comments come before it.
    const launch = delegate.indexOf('-> Bool {') + '-> Bool {'.length;
    const before = delegate
      .slice(launch, gate!.index)
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('//'));
    expect(before).toEqual([]);
    expect(gate!.index).toBeLessThan(
      delegate.indexOf('XElementRegistry.register()'),
    );
  });

  it("asks for Lynx's own animator's rate from the main thread while it runs", () => {
    iosGenerator.configure(dir, app(), dir);
    // Lynx's animator asks for 120 fps from a display link on the engine
    // thread, which iOS doesn't raise the display's rate for, so the shell
    // asks again from the main thread for each frame Lynx's link is asked for.
    const swift = readFileSync(
      path.join(dir, 'App/AnimationFrameRate.swift'),
      'utf8',
    );
    expect(swift).toContain('NSClassFromString("LynxVSyncPulse")');
    expect(swift).toContain('NSSelectorFromString("requestPulse")');
    // Installed with the Core Animation hook, before the first LynxView.
    const install = swift.slice(swift.indexOf('static func install()'));
    expect(install.slice(0, install.indexOf('}'))).toContain(
      'LynxAnimatorFrameRate.install()',
    );
  });

  it("gives plugins an element that keeps its children's touches outside the LynxView", () => {
    iosGenerator.configure(dir, app(), dir);
    // Lynx hit-tests from the LynxView, so a child moved into a system sheet
    // drew but got no taps. HostElementUI moves its own view, with Lynx's
    // views in it, and roots an event handler of its own at it while it's
    // elsewhere, as Lynx's <overlay> does, and only then: in the LynxView,
    // two handlers would send each event twice.
    const swift = readFileSync(
      path.join(dir, 'App/HostElementUI.swift'),
      'utf8',
    );
    expect(swift).toContain('class HostElementUI: LynxUI<UIView>');
    expect(swift).toContain(
      'LynxEventHandler(rootView: view, withRootUI: self)',
    );
    expect(swift).toContain('func showChildren(in container: UIView)');
    expect(swift).toContain('func returnChildren()');
    // Lynx sets props before the element's view is in a window, so a
    // subclass that presents from it hears when it is.
    expect(swift).toContain('func viewDidMoveToWindow() {}');
    expect(swift).toContain('host?.viewDidMoveToWindow()');
    const back = swift.slice(swift.indexOf('func returnChildren()'));
    expect(back.slice(0, back.indexOf('\n  }'))).toContain(
      'handler.removeEventGestures()',
    );
    // Back beside the nearest sibling still in the parent's view, rather than
    // at the element's index among its siblings, which counts the ones shown
    // elsewhere too and the parent's views that aren't elements'.
    expect(back.slice(0, back.indexOf('\n  }'))).toContain(
      'returnView(to: parent)',
    );
    const returnView = swift.slice(swift.indexOf('func returnView('));
    const returnViewBody = returnView.slice(0, returnView.indexOf('\n  }'));
    expect(returnViewBody).toContain(
      'belowSubview: Self.outermostView(of: sibling)',
    );
    expect(returnViewBody).toContain(
      'aboveSubview: Self.outermostView(of: sibling)',
    );
    // Below the sibling's background layer and above its border layer, as
    // Lynx's insertChild orders them, so neither draws over the other.
    expect(returnViewBody).toContain('below: Self.bottomLayer(of: sibling)');
    expect(returnViewBody).toContain('above: Self.topLayer(of: sibling)');
    // The handler finds a touch's target while UIKit hit-tests, from its root
    // view, as a LynxView's does; without it every tap was dropped.
    const hitTest = swift.slice(swift.indexOf('override func hitTest('));
    expect(hitTest.slice(0, hitTest.indexOf('\n  }'))).toContain(
      'findTouchTarget',
    );
    // Lynx's layout moves the view to the element's place on the page, which
    // means nothing in the container.
    expect(swift).toMatch(
      /override func frameDidChange\(\) \{\s*super\.frameDidChange\(\)[^}]*pinToContainer\(\)/,
    );
  });

  it("takes a HostElementUI's own background, border and shadow along to its container", () => {
    iosGenerator.configure(dir, app(), dir);
    // LynxBackgroundManager draws them in layers beside the view's layer, in
    // its superlayer, so moving the view alone left a patch on the page and a
    // plain sheet (#1050).
    const swift = readFileSync(
      path.join(dir, 'App/HostElementUI.swift'),
      'utf8',
    );
    const body = (name: string) => {
      const rest = swift.slice(swift.indexOf(name));
      return rest.slice(0, rest.indexOf('\n  }\n'));
    };
    const keep = body('private func keepDrawnLayersWithView()');
    expect(keep).toContain('manager.backgroundLayer');
    expect(keep).toContain('manager.borderLayer');
    expect(keep).toContain('insertSublayer(border, above: layer)');
    expect(keep).toContain('insertSublayer(background, below: layer)');
    // Moved without Core Animation's implicit animations.
    expect(keep).toContain('CATransaction.setDisableActions(true)');
    // Lined up with the view as it's pinned to the container's top left, and
    // on each frame Lynx sets while it's there.
    expect(body('private func pinToContainer()')).toContain(
      'keepDrawnLayersWithView()',
    );
    // Back beside the view on the page before Lynx sets their frames again.
    expect(body('func returnChildren()')).toMatch(
      /keepDrawnLayersWithView\(\)[\s\S]*frameDidChange\(\)/,
    );
    // The view Lynx wraps the element in for a group opacity holds those
    // layers, so that's the one that moves.
    expect(body('func showChildren(in container: UIView)')).toContain(
      'container.addSubview(outer)',
    );
    expect(body('private static func outermostView(')).toContain(
      'backgroundManager?.opacityView',
    );
  });

  it('asks for 120 fps while a finger moves in the window, without taking part in its touches', () => {
    iosGenerator.configure(dir, app(), dir);
    // A page that follows a finger (the stack's swipe back, a sheet's drag)
    // changes from touch events, so no animation asks for a rate, and iOS
    // draws it at 60 fps. The window shows the shell each touch event after
    // sending it. Not a gesture recognizer: Lynx's touch handler waits for
    // every recognizer outside the LynxView to fail, and one that only
    // watches never does, so the stack's swipe back stopped working.
    const swift = readFileSync(
      path.join(dir, 'App/AnimationFrameRate.swift'),
      'utf8',
    );
    expect(swift).not.toContain('UIGestureRecognizer');
    expect(swift).toMatch(
      /final class ShellWindow: UIWindow \{\s*override func sendEvent\(_ event: UIEvent\) \{\s*super\.sendEvent\(event\)\s*TouchFrameRate\.shared\.windowSent\(event\)/,
    );
    const rate = swift.slice(swift.indexOf('final class TouchFrameRate'));
    expect(rate).toContain('$0.phase == .moved');
    expect(rate).toContain(
      'link.preferredFrameRateRange = AnimationFrameRate.fastMotion',
    );
    // The scene's window is one, so a system sheet's or popover's touches
    // count too.
    const delegate = readFileSync(
      path.join(dir, 'App/AppDelegate.swift'),
      'utf8',
    );
    expect(delegate).toContain(
      'let window = ShellWindow(windowScene: windowScene)',
    );
    expect(delegate).not.toContain('UIWindow(windowScene:');
  });

  it("writes the shortcuts' App Intents where Xcode compiles them, and none for an app without shortcuts", () => {
    const file = path.join(dir, 'App/AppShortcuts.swift');
    iosGenerator.configure(dir, app(), dir);
    expect(existsSync(file)).toBe(false);

    iosGenerator.configure(
      dir,
      app({ shortcuts: [{ id: 'refresh', title: 'Refresh' }] }),
      dir,
    );
    expect(readFileSync(file, 'utf8')).toContain(
      'struct Shortcut_refresh: AppIntent {',
    );
    // What the intents hand their shortcut to, and what takes it from there.
    const center = readFileSync(
      path.join(dir, 'App/ShortcutsModule.swift'),
      'utf8',
    );
    expect(center).toContain('func run(id: String, route: String? = nil)');
    expect(
      readFileSync(path.join(dir, 'App/LynxViewController.swift'), 'utf8'),
    ).toContain('config.register(ShortcutsModule.self)');
  });

  it('keeps the Bluetooth module only in an app that asks for Bluetooth', () => {
    const module = path.join(dir, 'App/BluetoothModule.swift');
    writeFileSync(module, 'final class BluetoothModule {}');
    iosGenerator.configure(dir, app({ permissions: { bluetooth: 'x' } }), dir);
    expect(readFileSync(module, 'utf8')).toBe('final class BluetoothModule {}');

    iosGenerator.configure(dir, app({ permissions: { camera: 'x' } }), dir);
    expect(existsSync(module)).toBe(false);
    // Nothing left to remove.
    expect(() => iosGenerator.configure(dir, app(), dir)).not.toThrow();
  });

  it('gives the development app the local network reason', () => {
    iosGenerator.configure(dir, app({}), dir, true);
    expect(readFileSync(path.join(dir, 'App/Info.plist'), 'utf8')).toContain(
      '<key>NSLocalNetworkUsageDescription</key>',
    );
  });

  it('uses a 1024×1024 icon and rejects other sizes', () => {
    writeFileSync(path.join(dir, 'icon.png'), png(1024, 1024));
    writeFileSync(path.join(dir, 'small.png'), png(512, 512));
    iosGenerator.configure(dir, app({ icon: 'icon.png' }), dir);
    expect(
      readFileSync(
        path.join(dir, 'App/Assets.xcassets/AppIcon.appiconset/AppIcon.png'),
      ),
    ).toEqual(png(1024, 1024));
    expect(() =>
      iosGenerator.configure(dir, app({ icon: 'small.png' }), dir),
    ).toThrow('small.png is 512×512. The app icon must be a 1024×1024 PNG.');
  });

  it('tells Lynx and the app the window and LynxView sizes when the window changes size', () => {
    iosGenerator.configure(dir, app(), dir);
    const swift = readFileSync(
      path.join(dir, 'App/LynxViewController.swift'),
      'utf8',
    );
    const layout = swift.slice(swift.indexOf('private func layoutLynxView()'));
    const body = layout.slice(0, layout.indexOf('\n  }'));
    // The window's bounds, not only the view's: rpx follows them.
    expect(body).toContain('view.window?.bounds.size ?? lastScreen');
    expect(body).toContain(
      'guard frame != lastViewport || screen != lastScreen else { return }',
    );
    // In Lynx's foldable guide's order: the window's size, which lays
    // nothing out by itself, then the viewport, then the global props, then
    // the layout.
    const metrics = body.indexOf(
      'lynxView.updateScreenMetrics(withWidth: screen.width, height: screen.height)',
    );
    const viewport = body.indexOf('lynxView.updateViewport(');
    const props = body.indexOf(
      'lynxView.updateGlobalProps(with: globalProps())',
    );
    const layoutCall = body.indexOf('lynxView.triggerLayout()');
    expect(metrics).toBeGreaterThan(-1);
    expect(viewport).toBeGreaterThan(metrics);
    expect(props).toBeGreaterThan(viewport);
    expect(layoutCall).toBeGreaterThan(props);
    // LynxViewport reads them in points.
    for (const [key, value] of [
      ['screenWidth', 'lastScreen.width'],
      ['screenHeight', 'lastScreen.height'],
      ['viewportWidth', 'lastViewport.width'],
      ['viewportHeight', 'lastViewport.height'],
    ]) {
      expect(swift).toContain(`"${key}": ${value},`);
    }
  });

  it('rejects an icon that is not a PNG', () => {
    writeFileSync(path.join(dir, 'icon.jpg'), 'not a png at all, honestly');
    expect(() =>
      iosGenerator.configure(dir, app({ icon: 'icon.jpg' }), dir),
    ).toThrow(/is not a PNG file/);
  });
});

describe('iosGenerator and biometrics', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'angular-lynx-ios-'));
    cpSync(path.join(TEMPLATES_DIR, 'ios'), dir, { recursive: true });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('keeps the module, and gives Face ID the reason', () => {
    const withBiometrics = app({
      permissions: { biometrics: 'Unlock your notes' },
    });
    iosGenerator.configure(dir, withBiometrics, dir);
    iosGenerator.leaveOut(
      dir,
      { canvas: true, webgl: true, secureRandom: true },
      withBiometrics,
    );
    for (const file of IOS_BIOMETRICS_SOURCES) {
      expect(existsSync(path.join(dir, file))).toBe(true);
    }
    expect(readFileSync(path.join(dir, 'App/Info.plist'), 'utf8')).toMatch(
      /<key>NSFaceIDUsageDescription<\/key>\s*<string>Unlock your notes<\/string>/,
    );
  });

  it('takes the module out of an app without biometrics, which names it only by name', () => {
    iosGenerator.configure(dir, app(), dir);
    iosGenerator.leaveOut(
      dir,
      { canvas: true, webgl: true, secureRandom: true },
      app(),
    );
    for (const file of IOS_BIOMETRICS_SOURCES) {
      expect(existsSync(path.join(dir, file))).toBe(false);
    }
    expect(
      readFileSync(path.join(dir, 'App/Info.plist'), 'utf8'),
    ).not.toContain('NSFaceIDUsageDescription');
    const app_ = path.join(dir, 'App');
    for (const file of readdirSync(app_).filter((f) => f.endsWith('.swift'))) {
      // What a comment names isn't code.
      const source = readFileSync(path.join(app_, file), 'utf8').replace(
        /\/\/.*$/gm,
        '',
      );
      expect(source, file).not.toMatch(
        /\bBiometricsModule\b|import LocalAuthentication/,
      );
    }
  });
});

describe('iosGenerator and the file picker', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'angular-lynx-ios-'));
    cpSync(path.join(TEMPLATES_DIR, 'ios'), dir, { recursive: true });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('keeps the module in an app with filePicker, registered by its own name', () => {
    const withFiles = app({ filePicker: true });
    iosGenerator.configure(dir, withFiles, dir);
    iosGenerator.leaveOut(
      dir,
      { canvas: true, webgl: true, secureRandom: true },
      withFiles,
    );
    for (const file of IOS_FILE_PICKER_SOURCES) {
      expect(readFileSync(path.join(dir, file), 'utf8')).toContain(
        '@objc(AngularLynxFilePickerModule)',
      );
    }
    expect(
      readFileSync(path.join(dir, 'App/LynxViewController.swift'), 'utf8'),
    ).toContain('NSClassFromString("AngularLynxFilePickerModule")');
  });

  it('takes the module out of an app without filePicker, which names it only by name', () => {
    iosGenerator.configure(dir, app(), dir);
    iosGenerator.leaveOut(
      dir,
      { canvas: true, webgl: true, secureRandom: true },
      app(),
    );
    for (const file of IOS_FILE_PICKER_SOURCES) {
      expect(existsSync(path.join(dir, file))).toBe(false);
    }
    const app_ = path.join(dir, 'App');
    for (const file of readdirSync(app_).filter((f) => f.endsWith('.swift'))) {
      // What a comment names isn't code.
      const source = readFileSync(path.join(app_, file), 'utf8').replace(
        /\/\/.*$/gm,
        '',
      );
      expect(source, file).not.toMatch(/\bFilePickerModule\b/);
    }
  });

  it("lists the app's Documents folder in Files only with fileSharing", () => {
    const keys =
      '<key>UIFileSharingEnabled</key>\n<true/>\n<key>LSSupportsOpeningDocumentsInPlace</key>\n<true/>';
    expect(infoPlistEntries(app({ fileSharing: true }))).toContain(keys);
    expect(infoPlistEntries(app())).not.toContain('UIFileSharingEnabled');
  });

  it('plays audio in the background only with backgroundAudio', () => {
    expect(infoPlistEntries(app({ backgroundAudio: true }))).toContain(
      '<key>UIBackgroundModes</key>\n<array>\n\t<string>audio</string>\n</array>',
    );
    expect(infoPlistEntries(app())).not.toContain('UIBackgroundModes');
  });

  it('follows the phone in the background only with backgroundLocation, in one list with audio', () => {
    const location = { permissions: { location: 'Follows your run' } };
    expect(
      infoPlistEntries(app({ ...location, backgroundLocation: true })),
    ).toContain(
      '<key>UIBackgroundModes</key>\n<array>\n\t<string>location</string>\n</array>',
    );
    const both = infoPlistEntries(
      app({ ...location, backgroundLocation: true, backgroundAudio: true }),
    );
    expect(both).toContain(
      '<key>UIBackgroundModes</key>\n<array>\n\t<string>audio</string>\n\t<string>location</string>\n</array>',
    );
    expect(both.match(/UIBackgroundModes/g)).toHaveLength(1);
    expect(infoPlistEntries(app(location))).not.toContain('UIBackgroundModes');
  });

  it("writes the Always reason with the location's for permissions.locationAlways", () => {
    const entries = infoPlistEntries(
      app({
        permissions: {
          location: 'Shows shops near you',
          locationAlways: 'Tells you when you reach a shop',
        },
      }),
    );
    expect(entries).toContain(
      '<key>NSLocationWhenInUseUsageDescription</key>\n<string>Shows shops near you</string>',
    );
    expect(entries).toContain(
      '<key>NSLocationAlwaysAndWhenInUseUsageDescription</key>\n<string>Tells you when you reach a shop</string>',
    );
    expect(
      infoPlistEntries(app({ permissions: { location: 'Shows shops' } })),
    ).not.toContain('NSLocationAlwaysAndWhenInUseUsageDescription');
  });
});

describe('iosGenerator.leaveOut', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'angular-lynx-ios-'));
    cpSync(path.join(TEMPLATES_DIR, 'ios'), dir, { recursive: true });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const project = () =>
    readFileSync(path.join(dir, 'App.xcodeproj/project.pbxproj'), 'utf8');

  it('keeps everything for an app that draws', () => {
    const before = project();
    iosGenerator.leaveOut(
      dir,
      { canvas: true, webgl: true, secureRandom: true },
      app(),
    );
    expect(project()).toBe(before);
    for (const file of IOS_CANVAS_SOURCES) {
      expect(existsSync(path.join(dir, file))).toBe(true);
    }
  });

  it('takes out the canvas sources and ANGLE for an app that never draws', () => {
    expect(project()).toContain('libEGL.xcframework');
    iosGenerator.leaveOut(
      dir,
      { canvas: false, webgl: false, secureRandom: true },
      app(),
    );
    for (const file of IOS_CANVAS_SOURCES) {
      expect(existsSync(path.join(dir, file))).toBe(false);
    }
    expect(project()).not.toMatch(/libEGL|libGLESv2/);
    // The rest of the frameworks are still linked and embedded.
    expect(project()).toContain('Lynx.xcframework in Embed Frameworks');
  });

  it('leaves no file that needs what it took out', () => {
    // Swift reaches the canvas classes only by name (NSClassFromString), so
    // no file left may import their headers, or the shell wouldn't build.
    iosGenerator.leaveOut(
      dir,
      { canvas: false, webgl: false, secureRandom: true },
      app(),
    );
    const appDir = path.join(dir, 'App');
    for (const file of readdirSync(appDir).filter((f) =>
      /\.(swift|m|h)$/.test(f),
    )) {
      const source = readFileSync(path.join(appDir, file), 'utf8');
      expect(source, file).not.toMatch(/#import "AngularLynx/);
      expect(source, file).not.toMatch(
        /\bAngularLynx(WebGL|Canvas|Video)\w*\.(self|alloc)\b/,
      );
    }
  });
});

describe('iosGenerator.leaveOut for an app that draws only in 2D', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'angular-lynx-ios-'));
    cpSync(path.join(TEMPLATES_DIR, 'ios'), dir, { recursive: true });
    iosGenerator.leaveOut(
      dir,
      { canvas: true, webgl: false, secureRandom: true },
      app(),
    );
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const project = () =>
    readFileSync(path.join(dir, 'App.xcodeproj/project.pbxproj'), 'utf8');
  const module = () =>
    readFileSync(path.join(dir, 'App/AngularLynxWebGL.m'), 'utf8');

  it('takes out the WebGL2 context and ANGLE, and keeps the rest of the canvas', () => {
    for (const file of IOS_WEBGL_SOURCES) {
      expect(existsSync(path.join(dir, file)), file).toBe(false);
    }
    for (const file of IOS_CANVAS_SOURCES.filter(
      (file) => !(IOS_WEBGL_SOURCES as readonly string[]).includes(file),
    )) {
      expect(existsSync(path.join(dir, file)), file).toBe(true);
    }
    expect(project()).not.toMatch(/libEGL|libGLESv2/);
    expect(project()).toContain('Lynx.xcframework in Embed Frameworks');
  });

  it("takes the module's WebGL2 methods out, and keeps its 2D and image methods", () => {
    const source = module();
    expect(source).not.toMatch(/^\s*\/\/ \/?angular-lynx:webgl$/m);
    expect(source).not.toContain('@"create" :');
    expect(source).not.toContain('@"encodeImage" :');
    expect(source).not.toContain('- (NSDictionary *)create:');
    expect(source).toContain('@"create2D" :');
    expect(source).toContain('- (NSDictionary *)create2D:');
    expect(source).toContain('@"decodeImage" :');
    expect(source).toContain('@"videoSize" :');
  });

  it('leaves no file that calls a function only the WebGL2 context defined', () => {
    // A C function the files taken out define, outside a static: the 2D and
    // bitmaprenderer contexts encoded with AngularLynxEncodeImage() from
    // AngularLynxWebGLContext.m, and failed to link without it. The template
    // is read from TEMPLATES_DIR, as the beforeEach already took them out.
    const defined = new Set<string>();
    for (const file of IOS_WEBGL_SOURCES) {
      const source = readFileSync(
        path.join(TEMPLATES_DIR, 'ios', file),
        'utf8',
      );
      for (const [, name] of source.matchAll(
        /^(?!static\b|typedef\b)[A-Za-z_][\w\s*]*?\b(\w+)\([^;]*?\)\s*\{/gm,
      )) {
        defined.add(name!);
      }
    }
    const app = path.join(dir, 'App');
    for (const file of readdirSync(app).filter((f) => /\.(m|swift)$/.test(f))) {
      const source = readFileSync(path.join(app, file), 'utf8');
      for (const name of defined) {
        expect(source, `${file} calls ${name}()`).not.toMatch(
          new RegExp(`\\b${name}\\(`),
        );
      }
    }
  });

  it('leaves no code that needs the WebGL2 context or ANGLE', () => {
    const app = path.join(dir, 'App');
    for (const file of readdirSync(app).filter((f) =>
      /\.(swift|m|h)$/.test(f),
    )) {
      const source = readFileSync(path.join(app, file), 'utf8')
        // What a comment names isn't code.
        .replace(/\/\/.*$/gm, '')
        .replace(/\/\*[\s\S]*?\*\//g, '');
      expect(source, file).not.toMatch(
        /\bAngularLynxWebGLContext\b|AngularLynxWebGLOps|<(EGL|GLES\d?)\//,
      );
    }
  });
});

describe('withoutFrameworks', () => {
  it('fails for a framework the project doesn’t have', () => {
    expect(() => withoutFrameworks('a\nb', ['libEGL'])).toThrow(
      'The project has no libEGL.xcframework to leave out.',
    );
  });
});

describe('the Share Extension', () => {
  const sharing = (mimeTypes: string[] = ['text/plain']) =>
    app({ appId: 'com.example.Notes', shareTarget: { mimeTypes } });

  it("names the App Group and the scheme after the app's bundle ID", () => {
    expect(shareGroup(sharing())).toBe('group.com.example.Notes');
    expect(shareScheme(sharing())).toBe('angularlynx-share.com.example.notes');
  });

  it.each([
    [
      ['text/plain'],
      {
        NSExtensionActivationSupportsText: true,
        NSExtensionActivationSupportsWebPageWithMaxCount: 1,
        NSExtensionActivationSupportsWebURLWithMaxCount: 1,
      },
    ],
    [
      ['text/uri-list'],
      {
        NSExtensionActivationSupportsWebPageWithMaxCount: 1,
        NSExtensionActivationSupportsWebURLWithMaxCount: 1,
      },
    ],
    [['image/*'], { NSExtensionActivationSupportsImageWithMaxCount: 100 }],
    [
      ['image/png'],
      {
        NSExtensionActivationSupportsImageWithMaxCount: 100,
      },
    ],
    [['video/mp4'], { NSExtensionActivationSupportsMovieWithMaxCount: 100 }],
    [
      ['application/pdf'],
      { NSExtensionActivationSupportsFileWithMaxCount: 100 },
    ],
    [
      ['text/*'],
      {
        NSExtensionActivationSupportsFileWithMaxCount: 100,
        NSExtensionActivationSupportsText: true,
        NSExtensionActivationSupportsWebPageWithMaxCount: 1,
        NSExtensionActivationSupportsWebURLWithMaxCount: 1,
      },
    ],
    [
      ['*/*'],
      {
        NSExtensionActivationSupportsFileWithMaxCount: 100,
        NSExtensionActivationSupportsImageWithMaxCount: 100,
        NSExtensionActivationSupportsMovieWithMaxCount: 100,
        NSExtensionActivationSupportsText: true,
        NSExtensionActivationSupportsWebPageWithMaxCount: 1,
        NSExtensionActivationSupportsWebURLWithMaxCount: 1,
      },
    ],
  ])('shows the app in share sheets for %j with %j', (mimeTypes, rule) => {
    expect(shareActivationRule(mimeTypes)).toEqual({
      NSExtensionActivationDictionaryVersion: 2,
      ...rule,
    });
  });

  it("writes the extension's Info.plist entries", () => {
    const entries = shareExtensionPlistEntries(
      sharing(['image/*', 'text/plain']),
    );
    expect(entries).toContain(
      [
        '<key>AngularLynxShareGroup</key>',
        '<string>group.com.example.Notes</string>',
        '<key>AngularLynxShareScheme</key>',
        '<string>angularlynx-share.com.example.notes</string>',
        '<key>AngularLynxShareMimeTypes</key>',
        '<array>',
        '\t<string>image/*</string>',
        '\t<string>text/plain</string>',
        '</array>',
      ].join('\n'),
    );
    expect(entries).toContain(
      [
        '\t\t\t<key>NSExtensionActivationDictionaryVersion</key>',
        '\t\t\t<integer>2</integer>',
        '\t\t\t<key>NSExtensionActivationSupportsImageWithMaxCount</key>',
        '\t\t\t<integer>100</integer>',
        '\t\t\t<key>NSExtensionActivationSupportsText</key>',
        '\t\t\t<true/>',
        '\t\t\t<key>NSExtensionActivationSupportsWebPageWithMaxCount</key>',
        '\t\t\t<integer>1</integer>',
      ].join('\n'),
    );
    expect(entries).toContain('<string>com.apple.share-services</string>');
    expect(entries).toContain(
      '<string>$(PRODUCT_MODULE_NAME).ShareViewController</string>',
    );
  });

  it("gives the extension the app's App Group alone", () => {
    const plist = shareExtensionEntitlementsPlist(sharing());
    expect(plist).toContain(
      [
        '\t<key>com.apple.security.application-groups</key>',
        '\t<array>',
        '\t\t<string>group.com.example.Notes</string>',
        '\t</array>',
      ].join('\n'),
    );
    expect(plist.match(/<key>/g)).toHaveLength(1);
  });

  it('tells the app its App Group and its share scheme, beside the deep link schemes', () => {
    const entries = infoPlistEntries(
      app({
        appId: 'com.example.Notes',
        deepLinkSchemes: ['notes'],
        shareTarget: { mimeTypes: ['text/plain'] },
      }),
    );
    expect(entries).toContain(
      '<key>AngularLynxShareGroup</key>\n<string>group.com.example.Notes</string>',
    );
    expect(entries).toContain(
      [
        '\t\t\t<string>notes</string>',
        '\t\t\t<string>angularlynx-share.com.example.notes</string>',
      ].join('\n'),
    );
    expect(infoPlistEntries(app())).not.toContain('AngularLynxShare');
    expect(infoPlistEntries(app())).not.toContain('CFBundleURLTypes');
  });

  it('adds a target that builds the extension and embeds it in the app', () => {
    const template = readFileSync(
      path.join(TEMPLATES_DIR, 'ios/App.xcodeproj/project.pbxproj'),
      'utf8',
    );
    const project = withShareExtension(template, sharing());
    expect(project).toContain(
      'productType = "com.apple.product-type.app-extension";',
    );
    expect(project).toContain(
      'PRODUCT_BUNDLE_IDENTIFIER = "com.example.Notes.ShareExtension";',
    );
    expect(project).toContain(
      'CODE_SIGN_ENTITLEMENTS = Config/ShareExtension.entitlements;',
    );
    expect(project).toContain('dstSubfolderSpec = 13;');
    expect(project).toContain('/* Begin PBXTargetDependency section */');
    expect(project).toContain('/* Begin PBXContainerItemProxy section */');
    // Two targets in the project, and each of the extension's objects is
    // defined once.
    const targets = /targets = \(\n([^)]*)\);/.exec(project)![1]!;
    expect(targets.trim().split('\n')).toHaveLength(2);
    for (const id of [...project.matchAll(/^\t\t([0-9A-F]{24}) .*= \{/gm)].map(
      ([, id]) => id,
    )) {
      expect(
        project.match(new RegExp(`^\\t\\t${id} .*= \\{`, 'gm')),
      ).toHaveLength(1);
    }
    // Balanced, so Xcode can read it.
    expect(project.split('{').length).toBe(project.split('}').length);
    expect(project.split('(').length).toBe(project.split(')').length);
  });

  it('refuses a template it no longer fits, rather than writing half a target', () => {
    expect(() =>
      withShareExtension('// !$*UTF8*$!\n{\n}\n', sharing()),
    ).toThrow(/no PBXBuildFile section/);
  });

  it('is in the app only with shareTarget', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'angular-lynx-ios-'));
    try {
      const generate = (options: object, webgl = true) => {
        rmSync(dir, { recursive: true, force: true });
        cpSync(path.join(TEMPLATES_DIR, 'ios'), dir, { recursive: true });
        const resolved = app(options);
        iosGenerator.configure(dir, resolved, dir);
        iosGenerator.leaveOut(
          dir,
          { canvas: webgl, webgl, secureRandom: true },
          resolved,
        );
      };
      const project = () =>
        readFileSync(path.join(dir, 'App.xcodeproj/project.pbxproj'), 'utf8');

      generate({ shareTarget: { mimeTypes: ['image/*'] } });
      expect(existsSync(path.join(dir, IOS_SHARE_TARGET_SOURCE))).toBe(true);
      expect(project()).toContain('ShareExtension.appex');
      expect(
        readFileSync(
          path.join(dir, IOS_SHARE_EXTENSION_DIR, 'Info.plist'),
          'utf8',
        ),
      ).toContain('NSExtensionActivationSupportsImageWithMaxCount');
      expect(
        existsSync(path.join(dir, 'Config/ShareExtension.entitlements')),
      ).toBe(true);
      expect(
        readFileSync(path.join(dir, 'Config/App.entitlements'), 'utf8'),
      ).toContain('com.apple.security.application-groups');
      // ANGLE's frameworks leave with WebGL, whatever else the project has.
      generate({ shareTarget: { mimeTypes: ['image/*'] } }, false);
      expect(project()).toContain('ShareExtension.appex');
      expect(project()).not.toContain('libEGL');

      generate({});
      expect(existsSync(path.join(dir, IOS_SHARE_TARGET_SOURCE))).toBe(false);
      expect(existsSync(path.join(dir, IOS_SHARE_EXTENSION_DIR))).toBe(false);
      expect(project()).not.toContain('ShareExtension');
      expect(existsSync(path.join(dir, 'Config/App.entitlements'))).toBe(false);
      // LynxViewController registers the module by the name it gives itself.
      expect(
        readFileSync(
          path.join(TEMPLATES_DIR, 'ios', IOS_SHARE_TARGET_SOURCE),
          'utf8',
        ),
      ).toContain('@objc(AngularLynxShareTargetModule)');
      expect(
        readFileSync(path.join(dir, 'App/LynxViewController.swift'), 'utf8'),
      ).toContain('NSClassFromString("AngularLynxShareTargetModule")');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('iosGenerator and the photo library', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'angular-lynx-ios-'));
    cpSync(path.join(TEMPLATES_DIR, 'ios'), dir, { recursive: true });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('keeps the module for an app with savePhotos, with its reason', () => {
    const withSave = app({ permissions: { savePhotos: 'Save your edits' } });
    iosGenerator.configure(dir, withSave, dir);
    iosGenerator.leaveOut(
      dir,
      { canvas: true, webgl: true, secureRandom: true },
      withSave,
    );
    for (const file of IOS_PHOTO_LIBRARY_SOURCES) {
      expect(existsSync(path.join(dir, file))).toBe(true);
    }
    expect(readFileSync(path.join(dir, 'App/Info.plist'), 'utf8')).toMatch(
      /<key>NSPhotoLibraryAddUsageDescription<\/key>\s*<string>Save your edits<\/string>/,
    );
  });

  it('takes the module out of an app without savePhotos, which names it only by name', () => {
    iosGenerator.configure(dir, app(), dir);
    iosGenerator.leaveOut(
      dir,
      { canvas: true, webgl: true, secureRandom: true },
      app(),
    );
    for (const file of IOS_PHOTO_LIBRARY_SOURCES) {
      expect(existsSync(path.join(dir, file))).toBe(false);
    }
    const app_ = path.join(dir, 'App');
    for (const file of readdirSync(app_).filter((f) => f.endsWith('.swift'))) {
      const source = readFileSync(path.join(app_, file), 'utf8').replace(
        /\/\/.*$/gm,
        '',
      );
      expect(source, file).not.toMatch(
        /\bPhotoLibraryModule\b|import Photos\b/,
      );
    }
  });
});

describe('the privacy manifest', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'angular-lynx-ios-'));
    cpSync(path.join(TEMPLATES_DIR, 'ios'), dir, { recursive: true });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /**
   * The manifest of an app generated from the template with `options`.
   */
  const generate = (options = {}) => {
    const resolved = app(options);
    iosGenerator.configure(dir, resolved, dir);
    iosGenerator.leaveOut(
      dir,
      { canvas: true, webgl: true, secureRandom: true },
      resolved,
    );
    return readFileSync(path.join(dir, IOS_PRIVACY_MANIFEST), 'utf8');
  };

  /**
   * The reasons a manifest gives for one category, or null.
   */
  const reasons = (manifest: string, category: string) => {
    const entry = new RegExp(
      `<string>NSPrivacyAccessedAPICategory${category}</string>\\s*<key>NSPrivacyAccessedAPITypeReasons</key>\\s*<array>([^]*?)</array>`,
    ).exec(manifest);
    return (
      entry &&
      [...entry[1]!.matchAll(/<string>(.+?)<\/string>/g)].map(
        (match) => match[1],
      )
    );
  };

  it('is in App/, which copies it into the app as a resource', () => {
    generate();
    // App/ is a synchronized folder: every file in it that isn't a source is
    // copied into the app, except Info.plist (APP_PROJECT's exceptions).
    expect(IOS_PRIVACY_MANIFEST).toBe('App/PrivacyInfo.xcprivacy');
    expect(
      readFileSync(path.join(dir, 'App.xcodeproj/project.pbxproj'), 'utf8'),
    ).not.toContain('PrivacyInfo');
  });

  it("declares the shell's user defaults for an app with every option left out", () => {
    expect(generate()).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
        "<!-- Written by @blotch/angular-lynx-native on every build: the reasons for the required-reason APIs the shell's code calls. Tracking and its domains, and the data the app collects, are the app's to declare, in an ejected project. -->",
        '<plist version="1.0">',
        '<dict>',
        '\t<key>NSPrivacyAccessedAPITypes</key>',
        '\t<array>',
        '\t\t<dict>',
        '\t\t\t<key>NSPrivacyAccessedAPIType</key>',
        '\t\t\t<string>NSPrivacyAccessedAPICategoryUserDefaults</string>',
        '\t\t\t<key>NSPrivacyAccessedAPITypeReasons</key>',
        '\t\t\t<array>',
        '\t\t\t\t<string>CA92.1</string>',
        '\t\t\t</array>',
        '\t\t</dict>',
        '\t</array>',
        '</dict>',
        '</plist>',
        '',
      ].join('\n'),
    );
  });

  it('gives the boot time reasons of only the modules the app keeps', () => {
    expect(reasons(generate(), 'SystemBootTime')).toBeNull();
    for (const [options, expected] of [
      // Bluetooth spaces a device's sightings, and the recorder times its
      // recording: time between the app's own events.
      [{ permissions: { bluetooth: 'x' } }, ['35F9.1']],
      [{ permissions: { microphone: 'x' } }, ['35F9.1']],
      // Motion also stamps each sample with the time it was measured.
      [{ motion: true }, ['35F9.1', '8FFB.1']],
      [
        { motion: true, permissions: { bluetooth: 'x', microphone: 'x' } },
        ['35F9.1', '8FFB.1'],
      ],
    ] as const) {
      rmSync(dir, { recursive: true, force: true });
      cpSync(path.join(TEMPLATES_DIR, 'ios'), dir, { recursive: true });
      expect(
        reasons(generate(options), 'SystemBootTime'),
        JSON.stringify(options),
      ).toEqual(expected);
    }
  });

  it('leaves tracking out, even with permissions.tracking, as it has no domains to list', () => {
    // Apple: with NSPrivacyTracking true "you need to provide a list of
    // internet domains in NSPrivacyTrackingDomains", which the build can't
    // know. A tracking app declares both in an ejected project.
    expect(
      generate({
        permissions: { tracking: 'Shows you ads that match your interests' },
      }),
    ).not.toContain('NSPrivacyTracking');
  });

  it('lists every shell source that calls a required-reason API, with its category', () => {
    // Apple's required-reason APIs (describing-use-of-required-reason-api),
    // by category, as they're named in Swift and Objective-C.
    const apis: Record<string, RegExp> = {
      UserDefaults: /\b(?:NS)?UserDefaults\b/,
      SystemBootTime: /\bsystemUptime\b|\bmach_absolute_time\b/,
      FileTimestamp:
        /\b(?:creationDate|modificationDate|fileModificationDate|contentModificationDateKey|creationDateKey|NSFileCreationDate|NSFileModificationDate|NSURLCreationDateKey|NSURLContentModificationDateKey)\b|\b(?:getattrlist|getattrlistbulk|fgetattrlist|getattrlistat|stat|fstat|fstatat|lstat)\s*\(/,
      DiskSpace:
        /\b(?:volumeAvailableCapacityKey|volumeAvailableCapacityForImportantUsageKey|volumeAvailableCapacityForOpportunisticUsageKey|volumeTotalCapacityKey|systemFreeSize|systemSize|NSFileSystemFreeSize|NSFileSystemSize|NSURLVolumeAvailableCapacityKey|NSURLVolumeTotalCapacityKey)\b|\b(?:statfs|statvfs|fstatfs|fstatvfs|getattrlist|fgetattrlist|getattrlistat)\s*\(/,
      ActiveKeyboards: /\bactiveInputModes\b/,
    };
    const template = path.join(TEMPLATES_DIR, 'ios');
    const found: string[] = [];
    for (const file of readdirSync(template, { recursive: true })) {
      const name = String(file).split(path.sep).join('/');
      if (!/\.(swift|m|h)$/.test(name)) continue;
      const code = readFileSync(path.join(template, name), 'utf8')
        .replace(/\/\*[^]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      for (const [category, api] of Object.entries(apis)) {
        if (api.test(code)) found.push(`${name} ${category}`);
      }
    }
    // A file that starts calling one has to be listed, with the reasons it
    // calls it for. One outside App/ is in the Share Extension, which would
    // need a manifest of its own.
    expect(found.sort()).toEqual(
      IOS_REQUIRED_REASONS.map(
        ({ file, category }) => `${file} ${category}`,
      ).sort(),
    );
  });

  it('is in an app that leaves out everything it can', () => {
    const resolved = app();
    iosGenerator.configure(dir, resolved, dir);
    iosGenerator.leaveOut(
      dir,
      { canvas: false, webgl: false, secureRandom: false },
      resolved,
    );
    expect(
      readFileSync(path.join(dir, IOS_PRIVACY_MANIFEST), 'utf8'),
    ).toContain('NSPrivacyAccessedAPICategoryUserDefaults');
  });
});
