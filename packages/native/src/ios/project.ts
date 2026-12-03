import {
  copyFileSync,
  existsSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

import {
  leaveOutWifi,
  type NativeFeatures,
  removeMarkedLines,
  removeTemplateFiles,
} from '../features.ts';
import type { PlatformGenerator } from '../generate.ts';
import { ANGLE_IOS_FRAMEWORKS } from './frameworks.ts';
import { readPngSize } from '../png.ts';
import {
  APP_NAME_PLACEHOLDER,
  type Orientation,
  type ResolvedApp,
  shortcutIdentifier,
} from '../options.ts';
import { PERMISSION_MAP } from '../permissions.ts';
import {
  checkIosResources,
  checkSwiftFileNames,
  checkSwiftTypes,
  copyPluginSources,
  iosPluginsSwift,
  readNativePlugins,
} from '../plugins.ts';
import { IOS_IMAGE_SET, writeIosSplash } from '../splash.ts';
import { escapeXml, replaceMarker } from '../xml.ts';

const ORIENTATIONS: Record<Orientation, readonly string[]> = {
  portrait: ['UIInterfaceOrientationPortrait'],
  landscape: [
    'UIInterfaceOrientationLandscapeLeft',
    'UIInterfaceOrientationLandscapeRight',
  ],
  all: [
    'UIInterfaceOrientationPortrait',
    'UIInterfaceOrientationLandscapeLeft',
    'UIInterfaceOrientationLandscapeRight',
  ],
};

/**
 * Writes the app options into the iOS template: build settings go in
 * Config/App.xcconfig (which App.xcodeproj reads), Info.plist entries go
 * between the template's `angular-lynx:info` markers, the shortcuts
 * become App/AppShortcuts.swift, the options that need a capability
 * (IOS_ENTITLEMENTS) become Config/App.entitlements, and the icon and the splash go in the asset
 * catalog. The barcode scanner's module stays only in an app with the
 * `camera` permission, the Bluetooth module only in an app with the
 * `bluetooth` permission, the store review module only in an app with
 * `storeReview`, the calendar module only in one with `calendar`, the
 * Sign in with Apple module only in one with `signInWithApple`, the
 * tracking module only in one with `permissions.tracking`, the NFC module
 * only in one with `permissions.nfc`, the audio recorder's module only in one
 * with `permissions.microphone`, the geolocation module only in one with
 * `permissions.location` (and its Always and area code only in one with
 * `permissions.locationAlways`), the contacts reading module only in one
 * with `permissions.contacts`, the motion module only in one with `motion`,
 * the Share Extension, its target and
 * its module only in one with `shareTarget`, and the Wi-Fi module only in
 * one with `wifi`, with only the parts it turns on.
 */
/** LynxBarcodeScanner's module, which needs the `camera` permission. */
export const IOS_BARCODE_SCANNER_SOURCE = 'App/BarcodeScannerModule.swift';

export const iosGenerator: PlatformGenerator = {
  configure: (dir, app, projectRoot, development = false) => {
    writeFileSync(path.join(dir, 'Config/App.xcconfig'), xcconfig(app));

    const plistPath = path.join(dir, 'App/Info.plist');
    writeFileSync(
      plistPath,
      replaceMarker(
        readFileSync(plistPath, 'utf8'),
        'info',
        infoPlistEntries(app, { development }),
      ),
    );

    // The project compiles every Swift file in App/, so the file only has to
    // be there. An app without shortcuts gets none, and declares no intents.
    if (app.shortcuts.length > 0) {
      writeFileSync(
        path.join(dir, 'App/AppShortcuts.swift'),
        appShortcutsSwift(app),
      );
    }

    // App Store Connect flags an app whose code uses the camera without
    // NSCameraUsageDescription (ITMS-90683), which only the `camera`
    // permission writes. So an app that doesn't ask for the camera leaves
    // the scanner's module out, and on Android its module and the Play
    // services library behind it (see androidGenerator). LynxViewController
    // registers the module by name only when it's compiled in.
    if (!app.permissions.camera) {
      rmSync(path.join(dir, IOS_BARCODE_SCANNER_SOURCE), { force: true });
    }

    // App Store Connect flags an app whose code uses CoreBluetooth without
    // NSBluetoothAlwaysUsageDescription (ITMS-90683), which only the
    // `bluetooth` permission writes. So an app that doesn't ask for Bluetooth
    // leaves the module out, and ships no Bluetooth code at all, on Android
    // as well (see androidGenerator). LynxViewController registers the module
    // by name only when it's compiled in.
    if (!app.permissions.bluetooth) {
      rmSync(path.join(dir, 'App/BluetoothModule.swift'), { force: true });
    }

    // In Config/, beside the xcconfig that points the target at it, rather
    // than in App/: Xcode would copy a file in that synchronized folder into
    // the app as a resource. An app whose options need no capability signs
    // with no entitlements, as the template does.
    if (hasEntitlements(app)) {
      writeFileSync(path.join(dir, ENTITLEMENTS), entitlementsPlist(app));
    }

    // The Share Extension, with its own target, Info.plist and entitlements.
    // The app's half (App Groups, the share scheme and ShareTargetModule) is
    // in the entitlements and Info.plist written above.
    if (app.shareTarget) {
      const projectFile = path.join(dir, PROJECT_FILE);
      writeFileSync(
        projectFile,
        withShareExtension(readFileSync(projectFile, 'utf8'), app),
      );
      const extensionPlist = path.join(
        dir,
        IOS_SHARE_EXTENSION_DIR,
        'Info.plist',
      );
      writeFileSync(
        extensionPlist,
        replaceMarker(
          readFileSync(extensionPlist, 'utf8'),
          'share-extension',
          shareExtensionPlistEntries(app),
        ),
      );
      writeFileSync(
        path.join(dir, SHARE_EXTENSION_ENTITLEMENTS),
        shareExtensionEntitlementsPlist(app),
      );
    }

    if (app.icon) {
      const icon = path.resolve(projectRoot, app.icon);
      const size = readPngSize(icon);
      if (size.width !== 1024 || size.height !== 1024) {
        throw new Error(
          `${app.icon} is ${size.width}×${size.height}. The app icon must be a 1024×1024 PNG.`,
        );
      }
      copyFileSync(
        icon,
        path.join(dir, 'App/Assets.xcassets/AppIcon.appiconset/AppIcon.png'),
      );
    }

    writeIosSplash(dir, app, projectRoot);
  },
  // The plugins' Swift, under App/ like the shell's own: App/ is a
  // synchronized folder, which compiles every source file in it, so the
  // project file needs no change. Their resources come with them, as the
  // folder's: asset catalogs compiled with the shell's, other files copied
  // into the app. The registration replaces the template's, which registers
  // nothing.
  writePlugins: (dir, app, projectRoot) => {
    const plugins = readNativePlugins(app.nativePlugins, projectRoot);
    checkSwiftFileNames(plugins, path.join(dir, 'App'));
    checkSwiftTypes(plugins, path.join(dir, 'App'));
    checkIosResources(plugins, path.join(dir, 'App'));
    copyPluginSources(plugins, 'ios', path.join(dir, IOS_PLUGIN_SOURCES));
    writeFileSync(
      path.join(dir, 'App/AngularLynxPlugins.swift'),
      iosPluginsSwift(plugins),
    );
  },
  leaveOut: (dir, features, app) => {
    // Face ID, Touch ID and the Keychain items behind them are only for an
    // app that says why it uses them: without NSFaceIDUsageDescription Face
    // ID fails, and App Review asks about LocalAuthentication code an app
    // gives no reason for. LynxViewController registers the module by name,
    // so the shell builds without it.
    if (!app.permissions.biometrics) {
      removeTemplateFiles(dir, IOS_BIOMETRICS_SOURCES);
    }
    // The document picker is only for an app that turns it on with
    // `filePicker`; LynxViewController registers it by name too.
    if (!app.filePicker) {
      removeTemplateFiles(dir, IOS_FILE_PICKER_SOURCES);
    }
    // An app that doesn't ask for ratings in the app (angular.json's
    // `storeReview`) ships no StoreKit review code it never calls.
    // LynxViewController registers the module by name too.
    if (!app.storeReview) {
      removeTemplateFiles(dir, [IOS_STORE_REVIEW_SOURCE]);
    }
    // Nor does an app that doesn't add events to the calendar (`calendar`)
    // ship EventKit code it never calls.
    if (!app.calendar) {
      removeTemplateFiles(dir, [IOS_CALENDAR_SOURCE]);
    }
    // Sign in with Apple's sheet goes with its entitlement (see
    // IOS_ENTITLEMENTS): an app that doesn't offer it has neither, and
    // LynxViewController registers the module by name.
    if (!app.signInWithApple) {
      removeTemplateFiles(dir, IOS_APPLE_SIGN_IN_SOURCES);
    }
    // App Tracking Transparency's prompt is only for an app that says why it
    // tracks (`permissions.tracking`): iOS ends an app that asks without
    // NSUserTrackingUsageDescription.
    if (!app.permissions.tracking) {
      removeTemplateFiles(dir, [IOS_TRACKING_SOURCE]);
    }
    // An app that isn't a share target has no extension, no App Group and
    // no module reading one; the project has no target for the extension
    // either (configure adds it only with shareTarget).
    if (!app.shareTarget) {
      removeTemplateFiles(dir, [IOS_SHARE_TARGET_SOURCE]);
      rmSync(path.join(dir, IOS_SHARE_EXTENSION_DIR), { recursive: true });
    }
    // Core NFC goes with its usage description and entitlement, which only
    // `permissions.nfc` writes: an app without them would be ended, or
    // refused, as it opened a session, and App Review asks about NFC code an
    // app gives no reason for.
    if (!app.permissions.nfc) {
      removeTemplateFiles(dir, [IOS_NFC_SOURCE]);
    }
    // App Store Connect flags an app whose code uses the microphone without
    // NSMicrophoneUsageDescription (ITMS-90683), which only
    // `permissions.microphone` writes, so the recorder goes with it.
    // LynxViewController registers the module by name.
    if (!app.permissions.microphone) {
      removeTemplateFiles(dir, [IOS_AUDIO_RECORDER_SOURCE]);
    }
    // App Store Connect flags an app whose code uses CNContactStore without
    // NSContactsUsageDescription (ITMS-90683), which only
    // `permissions.contacts` writes, so the module that reads the address
    // book goes with it. The contact picker stays: it runs outside the app
    // and needs no permission. LynxViewController registers the module by
    // name.
    if (!app.permissions.contacts) {
      removeTemplateFiles(dir, [IOS_CONTACTS_SOURCE]);
    }
    // Core Location goes with its usage description, which only
    // `permissions.location` writes: App Store Connect flags an app whose
    // code uses Core Location without NSLocationWhenInUseUsageDescription
    // (ITMS-90683), and iOS shows no prompt without it.
    if (!app.permissions.location) {
      removeTemplateFiles(dir, [IOS_GEOLOCATION_SOURCE]);
    } else if (!app.permissions.locationAlways) {
      // The same for asking for Always and watching areas, which go with
      // NSLocationAlwaysAndWhenInUseUsageDescription: the module keeps only
      // what "while using the app" allows, and the runtime answers
      // requestPermission({ always: true }) and watchRegion() with
      // `unavailable` (`// angular-lynx:location-always`).
      removeMarkedLines(
        path.join(dir, IOS_GEOLOCATION_SOURCE),
        'location-always',
      );
    }
    // Saving to the photo library is only for an app that says why, with
    // its own reason for the prompt. Every app has a reason for the share
    // sheet's Save Image (see infoPlistEntries), but App Review asks about
    // Photos code an app has no use for. Registered by name, as above.
    if (!app.permissions.savePhotos) {
      removeTemplateFiles(dir, IOS_PHOTO_LIBRARY_SOURCES);
    }
    // The Wi-Fi module goes with its entitlements (see IOS_ENTITLEMENTS),
    // each part with its own: an app keeps only the code of the parts it
    // turns on (`// angular-lynx:wifi-read`, `// angular-lynx:wifi-join`).
    // The location code especially, which App Store Connect flags in an app
    // without a location usage description.
    leaveOutWifi(dir, app.wifi, IOS_WIFI_SOURCE);
    // LynxImagePicker's camera goes with NSCameraUsageDescription, which
    // only `permissions.camera` writes: App Store Connect flags an app whose
    // code uses the camera without it (ITMS-90683), and iOS ends one that
    // opens the camera without it. Every other app keeps only the library
    // picker (`// angular-lynx:image-picker-camera`).
    if (!app.permissions.camera) {
      removeMarkedLines(
        path.join(dir, IOS_IMAGE_PICKER_SOURCE),
        'image-picker-camera',
      );
    }
    // An app that doesn't read the motion sensors (angular.json's `motion`)
    // ships no Core Motion or compass code it never calls. LynxViewController
    // registers the module by name, so the shell builds without it.
    if (!app.motion) {
      removeTemplateFiles(dir, [IOS_MOTION_SOURCE]);
    }
    // An app whose code never calls crypto.getRandomValues() ships no
    // module for it (see NativeFeatures). Registered by name, as above.
    if (!features.secureRandom) {
      removeTemplateFiles(dir, [IOS_CRYPTO_SOURCE]);
    }
    leaveOutCanvas(dir, features);
    // Last, from the sources still here: the manifest gives reasons only for
    // the required-reason APIs the app's code calls.
    writeFileSync(
      path.join(dir, IOS_PRIVACY_MANIFEST),
      privacyManifest(
        IOS_REQUIRED_REASONS.map(({ file }) => file).filter((file) =>
          existsSync(path.join(dir, file)),
        ),
      ),
    );
  },
  bundleDir: (dir) => path.join(dir, 'LynxBundle'),
};

/**
 * Takes the canvas out of an app that never draws, and its WebGL2 context
 * and ANGLE out of one that draws only in 2D.
 */
const leaveOutCanvas = (dir: string, features: NativeFeatures): void => {
  if (features.webgl) return;
  if (features.canvas) {
    // A 2D canvas keeps the module and the canvas's view, without the
    // WebGL2 context and the module's lines that make one.
    removeTemplateFiles(dir, IOS_WEBGL_SOURCES);
    for (const file of IOS_WEBGL_MARKED) {
      removeMarkedLines(path.join(dir, file), 'webgl');
    }
  } else {
    removeTemplateFiles(dir, IOS_CANVAS_SOURCES);
  }
  // Only the WebGL2 context draws with ANGLE. The canvas's view is still
  // a CAMetalLayer, which is QuartzCore's: a 2D context shows its bitmap
  // in a CALayer over it.
  const projectFile = path.join(dir, PROJECT_FILE);
  writeFileSync(
    projectFile,
    withoutFrameworks(readFileSync(projectFile, 'utf8'), ANGLE_IOS_FRAMEWORKS),
  );
};

/**
 * The app's privacy manifest. In App/, a synchronized folder, which copies
 * it into the app as a resource, where App Store Connect reads it.
 */
export const IOS_PRIVACY_MANIFEST = 'App/PrivacyInfo.xcprivacy';

/**
 * A category of Apple's required-reason APIs, as its
 * `NSPrivacyAccessedAPICategory…` name ends.
 */
export type RequiredReasonCategory =
  | 'UserDefaults'
  | 'SystemBootTime'
  | 'FileTimestamp'
  | 'DiskSpace'
  | 'ActiveKeyboards';

/**
 * Each shell source that calls one of Apple's required-reason APIs, with the
 * reasons it calls it for, from Apple's list for the category. App Store
 * Connect refuses an app whose code calls one without the reason in its
 * privacy manifest (ITMS-91053). A test reads the template for these APIs,
 * so a source that starts calling one fails it until it's listed here.
 *
 * The frameworks the app embeds are bundles of their own, which Apple reads
 * their own manifests in: SDWebImage's and MJRefresh's have one, Lynx's
 * don't.
 */
export const IOS_REQUIRED_REASONS: readonly {
  readonly file: string;
  readonly category: RequiredReasonCategory;
  readonly reasons: readonly string[];
}[] = [
  // LynxLocalStorage's values, in a suite only the app reads and writes.
  {
    file: 'App/LocalStorageModule.swift',
    category: 'UserDefaults',
    reasons: ['CA92.1'],
  },
  // The development build's dev server URL, kept in the app's own defaults
  // (compiled only under DEBUG).
  {
    file: 'App/DevServer.swift',
    category: 'UserDefaults',
    reasons: ['CA92.1'],
  },
  // Whether the app has asked for Always location, a flag in the app's own
  // defaults, since iOS shows that prompt only once. The calls are in the
  // `location-always` lines, which an app without permissions.locationAlways
  // leaves out; the manifest gives CA92.1 for LocalStorageModule anyway.
  {
    file: 'App/GeolocationModule.swift',
    category: 'UserDefaults',
    reasons: ['CA92.1'],
  },
  // The time between a device's sightings, which it sends no more often than
  // its interval.
  {
    file: 'App/BluetoothModule.swift',
    category: 'SystemBootTime',
    reasons: ['35F9.1'],
  },
  // How long a recording has run, which the clock being set can't move.
  {
    file: 'App/AudioRecorderModule.swift',
    category: 'SystemBootTime',
    reasons: ['35F9.1'],
  },
  // The time between the events it sends, and each sample's time since
  // 1970, from the uptime Core Motion stamps it with.
  {
    file: 'App/MotionModule.swift',
    category: 'SystemBootTime',
    reasons: ['35F9.1', '8FFB.1'],
  },
];

/** Apple's categories, in the order the manifest lists them. */
const REQUIRED_REASON_CATEGORIES: readonly RequiredReasonCategory[] = [
  'UserDefaults',
  'SystemBootTime',
  'FileTimestamp',
  'DiskSpace',
  'ActiveKeyboards',
];

/**
 * App/PrivacyInfo.xcprivacy: the reasons for the required-reason APIs that
 * `sources` (the files of {@link IOS_REQUIRED_REASONS} the app keeps) call.
 *
 * It declares no tracking, even with `permissions.tracking`: Apple requires
 * `NSPrivacyTrackingDomains` with `NSPrivacyTracking` true, and the build
 * doesn't know the domains an app tracks with. Nor does it declare collected
 * data. An app that tracks or collects data declares it in an ejected
 * project's manifest, and in App Store Connect.
 */
export const privacyManifest = (sources: readonly string[]): string => {
  const kept = IOS_REQUIRED_REASONS.filter(({ file }) =>
    sources.includes(file),
  );
  const categories = REQUIRED_REASON_CATEGORIES.flatMap((category) => {
    const reasons = [
      ...new Set(
        kept
          .filter((entry) => entry.category === category)
          .flatMap((entry) => entry.reasons),
      ),
    ].sort();
    return reasons.length > 0 ? [{ category, reasons }] : [];
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    "<!-- Written by @blotch/angular-lynx-native on every build: the reasons for the required-reason APIs the shell's code calls. Tracking and its domains, and the data the app collects, are the app's to declare, in an ejected project. -->",
    '<plist version="1.0">',
    '<dict>',
    '\t<key>NSPrivacyAccessedAPITypes</key>',
    '\t<array>',
    ...categories.flatMap(({ category, reasons }) => [
      '\t\t<dict>',
      '\t\t\t<key>NSPrivacyAccessedAPIType</key>',
      `\t\t\t<string>NSPrivacyAccessedAPICategory${category}</string>`,
      '\t\t\t<key>NSPrivacyAccessedAPITypeReasons</key>',
      '\t\t\t<array>',
      ...reasons.map((reason) => `\t\t\t\t<string>${reason}</string>`),
      '\t\t\t</array>',
      '\t\t</dict>',
    ]),
    '\t</array>',
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
};

/** The module behind `LynxStoreReview`, which only `storeReview` keeps. */
export const IOS_STORE_REVIEW_SOURCE = 'App/StoreReviewModule.swift';

/** The module behind `LynxCalendar`, which only `calendar` keeps. */
export const IOS_CALENDAR_SOURCE = 'App/CalendarModule.swift';

/**
 * The module behind `LynxAppleSignIn` and the `<apple-sign-in-button>`
 * element, which only `signInWithApple` keeps.
 */
export const IOS_APPLE_SIGN_IN_SOURCES = [
  'App/AppleSignInModule.swift',
  'App/AppleSignInButton.swift',
] as const;

/**
 * The module behind `LynxAudioRecorder`, which only `permissions.microphone`
 * keeps.
 */
export const IOS_AUDIO_RECORDER_SOURCE = 'App/AudioRecorderModule.swift';

/**
 * The module behind `LynxContacts.getAll()`, which only `permissions.contacts`
 * keeps. `ContactPickerModule.swift`, behind `pick()`, is in every app.
 */
export const IOS_CONTACTS_SOURCE = 'App/ContactsModule.swift';

/** The module behind `LynxNfc`, which only `permissions.nfc` keeps. */
export const IOS_NFC_SOURCE = 'App/NfcModule.swift';

/**
 * LynxImagePicker's module, whose camera (`// angular-lynx:image-picker-camera`)
 * only an app with `permissions.camera` keeps.
 */
export const IOS_IMAGE_PICKER_SOURCE = 'App/ImagePickerModule.swift';

/** The module behind `LynxWifi`, which only `wifi` keeps. */
export const IOS_WIFI_SOURCE = 'App/WifiModule.swift';

/** The module behind `LynxMotion`, which only `motion` keeps. */
export const IOS_MOTION_SOURCE = 'App/MotionModule.swift';

/**
 * The module behind `crypto.getRandomValues()`, which only an app that calls
 * it keeps (NativeFeatures' `secureRandom`).
 */
export const IOS_CRYPTO_SOURCE = 'App/CryptoModule.swift';

/**
 * The module behind `LynxGeolocation`, which only `permissions.location`
 * keeps.
 */
export const IOS_GEOLOCATION_SOURCE = 'App/GeolocationModule.swift';

/**
 * The module behind `LynxTracking`, which only an app with
 * `permissions.tracking` keeps.
 */
export const IOS_TRACKING_SOURCE = 'App/TrackingModule.swift';

/**
 * The shell's biometrics module, `AngularLynxBiometrics` (LynxBiometrics, and
 * the values LynxSecureStorage keeps behind Face ID or Touch ID), which only
 * an app with `permissions.biometrics` keeps.
 */
export const IOS_BIOMETRICS_SOURCES = ['App/BiometricsModule.swift'] as const;

/**
 * The shell's file picker module, `AngularLynxFilePicker` (LynxFilePicker),
 * which only an app with `filePicker` keeps.
 */
export const IOS_FILE_PICKER_SOURCES = ['App/FilePickerModule.swift'] as const;

/** Where the plugins' Swift goes, a folder per plugin. */
export const IOS_PLUGIN_SOURCES = 'App/Plugins';

/**
 * The shell's photo library module, `AngularLynxPhotoLibrary`
 * (LynxPhotoLibrary), which only an app with `permissions.savePhotos` keeps.
 */
export const IOS_PHOTO_LIBRARY_SOURCES = [
  'App/PhotoLibraryModule.swift',
] as const;

/**
 * The shell's `<canvas>`, its `AngularLynxWebGL` module and its contexts, and
 * `<video>`'s readable frames: about 176 kB of the executable. Swift reaches
 * them only by name (NSClassFromString in LynxViewController and
 * XElementRegistry), so without them the shell registers no canvas, keeps
 * XElement's own `<video>`, and still builds: App/ is a synchronized folder,
 * which compiles what's in it.
 */
export const IOS_CANVAS_SOURCES = [
  'App/AngularLynxBitmapRendererContext.m',
  'App/AngularLynxCanvas2DContext.m',
  'App/AngularLynxCanvas2DOps.h',
  'App/AngularLynxVideo.h',
  'App/AngularLynxVideo.m',
  'App/AngularLynxWebGL.h',
  'App/AngularLynxWebGL.m',
  'App/AngularLynxWebGLContext.m',
  'App/AngularLynxWebGLOps.h',
] as const;

/**
 * The WebGL2 context, which an app that draws only in 2D leaves out with
 * ANGLE (issue #847).
 */
export const IOS_WEBGL_SOURCES = [
  'App/AngularLynxWebGLContext.m',
  'App/AngularLynxWebGLOps.h',
] as const;

/**
 * The files whose lines between `// angular-lynx:webgl` markers name the
 * WebGL2 context, and go with it: the class's declaration, and the module's
 * methods that make and run one. Nothing else names it.
 */
const IOS_WEBGL_MARKED = [
  'App/AngularLynxWebGL.h',
  'App/AngularLynxWebGL.m',
] as const;

const PROJECT_FILE = 'App.xcodeproj/project.pbxproj';

/**
 * The project without the XCFrameworks named, which it then neither links
 * nor embeds: ANGLE's, about 6 MB of an app, are only for WebGL. Each
 * reference to a framework is one line of the project (its file, its build
 * files, and their places in the group, the link phase and the embed phase).
 */
export const withoutFrameworks = (
  project: string,
  frameworks: readonly string[],
): string => {
  const names = frameworks.map((name) => `${name}.xcframework`);
  // A renamed framework would otherwise stay in every app unnoticed.
  for (const name of names) {
    if (!project.includes(name)) {
      throw new Error(`The project has no ${name} to leave out.`);
    }
  }
  return project
    .split('\n')
    .filter((line) => !names.some((name) => line.includes(name)))
    .join('\n');
};

/** The app's entitlements, from the project folder (see xcconfig). */
const ENTITLEMENTS = 'Config/App.entitlements';

/**
 * An entitlement's value, in the shapes Apple's entitlements take: a flag
 * (`com.apple.developer.siri`), a string (`aps-environment`), or a list
 * of strings (`com.apple.developer.associated-domains`).
 */
export type EntitlementValue = boolean | string | readonly string[];

/** The entitlements one option adds, by key. */
export type Entitlements = Readonly<Record<string, EntitlementValue>>;

/**
 * Each option that needs an iOS capability, and the entitlements it adds to
 * Config/App.entitlements. A feature that needs one (Wi-Fi, in-app
 * purchases, push...) adds its entry here, rather than writing the file: the generator
 * writes the file, and points the target at it, only when an entry adds
 * something, and {@link mergeEntitlements} joins two options' lists under
 * the same key, as Associated Domains holds both `applinks:` and
 * `webcredentials:` domains.
 */
export const IOS_ENTITLEMENTS: readonly {
  /** The angular.json option, named in the file's header and in errors. */
  readonly option: string;
  /**
   * The capability's name as Xcode's signing errors give it, such as
   * "Personal development teams ... do not support the Associated Domains
   * capability", so the build can say which option to change.
   */
  readonly capability: string;
  readonly entitlements: (app: ResolvedApp) => Entitlements;
}[] = [
  {
    // Universal Links: iOS opens the app for an https link to one of the
    // domains, once the domain's apple-app-site-association names the app
    // (see appLinkFiles). iOS fetches that file through Apple's CDN when the
    // app is installed.
    option: 'appLinkDomains',
    capability: 'Associated Domains',
    entitlements: (app): Entitlements =>
      app.appLinkDomains.length === 0
        ? {}
        : {
            'com.apple.developer.associated-domains': app.appLinkDomains.map(
              (domain) => `applinks:${domain}`,
            ),
          },
  },
  {
    // ASAuthorizationAppleIDProvider's sheet fails without it
    // (ASAuthorizationError 1000). "Default" is the only value Apple
    // defines: the app is its own primary App ID for the sign-in.
    option: 'signInWithApple',
    capability: 'Sign In with Apple',
    entitlements: (app): Entitlements =>
      app.signInWithApple
        ? { 'com.apple.developer.applesignin': ['Default'] }
        : {},
  },
  {
    // The container the Share Extension leaves each share in for the app
    // (ShareTargetModule). The extension has the same group in its own
    // entitlements (shareExtensionEntitlementsPlist).
    option: 'shareTarget',
    capability: 'App Groups',
    entitlements: (app): Entitlements =>
      app.shareTarget
        ? { 'com.apple.security.application-groups': [shareGroup(app)] }
        : {},
  },
  {
    // Core NFC's NFCNDEFReaderSession, behind LynxNfc. TAG is the only
    // format an app for iOS 13 and later may declare: it covers NDEF
    // sessions too, and Xcode rejects the older NDEF value.
    option: 'permissions.nfc',
    capability: 'NFC Tag Reading',
    entitlements: (app): Entitlements =>
      app.permissions.nfc
        ? { 'com.apple.developer.nfc.readersession.formats': ['TAG'] }
        : {},
  },
  {
    // NEHotspotConfigurationManager's apply fails without it, behind
    // LynxWifi.join().
    option: 'wifi.join',
    capability: 'Hotspot Configuration',
    entitlements: (app): Entitlements =>
      app.wifi.join
        ? { 'com.apple.developer.networking.HotspotConfiguration': true }
        : {},
  },
  {
    // NEHotspotNetwork.fetchCurrent answers nil without it, behind
    // LynxWifi.currentNetwork().
    option: 'wifi.readCurrentNetwork',
    capability: 'Access WiFi Information',
    entitlements: (app): Entitlements =>
      app.wifi.readCurrentNetwork
        ? { 'com.apple.developer.networking.wifi-info': true }
        : {},
  },
];

/**
 * Joins the entitlements several options add into one dictionary, its keys
 * sorted, as Xcode writes them. Two lists under one key become one, each
 * value once, in the order the options name them. Two different flags or
 * strings under one key can't both be signed, so they throw, naming the
 * options.
 */
export const mergeEntitlements = (
  contributions: readonly {
    readonly option: string;
    readonly entitlements: Entitlements;
  }[],
): Entitlements => {
  const merged = new Map<string, { value: EntitlementValue; from: string }>();
  for (const { option, entitlements } of contributions) {
    for (const [key, value] of Object.entries(entitlements)) {
      const seen = merged.get(key);
      if (!seen) {
        merged.set(key, {
          value: Array.isArray(value) ? [...new Set(value)] : value,
          from: option,
        });
      } else if (Array.isArray(seen.value) && Array.isArray(value)) {
        seen.value = [...new Set([...seen.value, ...value])];
        seen.from = `${seen.from}, ${option}`;
      } else if (seen.value !== value) {
        throw new Error(
          `${seen.from} and ${option} set the ${key} entitlement to different values (${JSON.stringify(seen.value)}, ${JSON.stringify(value)}).`,
        );
      }
    }
  }
  return Object.fromEntries(
    [...merged.keys()].sort().map((key) => [key, merged.get(key)!.value]),
  );
};

/**
 * The options that add entitlements to `app`, in IOS_ENTITLEMENTS' order.
 */
const entitlementContributions = (app: ResolvedApp) =>
  IOS_ENTITLEMENTS.map(({ option, entitlements }) => ({
    option,
    entitlements: entitlements(app),
  })).filter(({ entitlements }) => Object.keys(entitlements).length > 0);

/** The app's entitlements, from every option that adds some. */
export const iosEntitlements = (app: ResolvedApp): Entitlements =>
  mergeEntitlements(entitlementContributions(app));

const hasEntitlements = (app: ResolvedApp): boolean =>
  entitlementContributions(app).length > 0;

/**
 * xcconfig values can't be quoted; `$` and `//` would start a variable or a comment.
 */
const xcconfigValue = (value: string) =>
  value.replace(/\$/g, '$$$$').replace(/\/\//g, '/$()/');

export const xcconfig = (app: ResolvedApp): string =>
  [
    '// Written by @blotch/angular-lynx-native from the builder options in',
    '// angular.json on every build. Edits here are overwritten; change',
    '// angular.json instead (or eject).',
    `ANGULAR_LYNX_PRODUCT_NAME = ${app.productName}`,
    `ANGULAR_LYNX_DISPLAY_NAME = ${xcconfigValue(app.name)}`,
    `PRODUCT_BUNDLE_IDENTIFIER = ${app.id}`,
    `MARKETING_VERSION = ${app.version}`,
    `CURRENT_PROJECT_VERSION = ${app.buildNumber}`,
    `DEVELOPMENT_TEAM = ${app.ios.teamId ?? ''}`,
    // Only when an option needs a capability (IOS_ENTITLEMENTS): an
    // entitlement nobody asked for could keep a free Personal Team from
    // signing the app.
    ...(hasEntitlements(app)
      ? [`CODE_SIGN_ENTITLEMENTS = ${ENTITLEMENTS}`]
      : []),
    '',
  ].join('\n');

/**
 * Config/App.entitlements: the capabilities the app's options ask for
 * ({@link IOS_ENTITLEMENTS}), merged.
 *
 * Signing most of them needs a team in the paid Apple Developer Program: a
 * free Personal Team can't sign Associated Domains, Sign in with Apple, NFC
 * Tag Reading or App Groups (explainSigningFailure in build.ts names the
 * option). The simulator app
 * needs no team.
 */
export const entitlementsPlist = (app: ResolvedApp): string => {
  const options = entitlementContributions(app).map(({ option }) => option);
  const value = (entitlement: EntitlementValue): string[] => {
    if (typeof entitlement === 'boolean') {
      return [entitlement ? '\t<true/>' : '\t<false/>'];
    }
    if (typeof entitlement === 'string') {
      return [`\t<string>${escapeXml(entitlement)}</string>`];
    }
    return [
      '\t<array>',
      ...entitlement.map((item) => `\t\t<string>${escapeXml(item)}</string>`),
      '\t</array>',
    ];
  };
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    `<!-- Written by @blotch/angular-lynx-native from ${options.join(', ')} in angular.json. -->`,
    '<plist version="1.0">',
    '<dict>',
    ...Object.entries(iosEntitlements(app)).flatMap(([key, entitlement]) => [
      `\t<key>${escapeXml(key)}</key>`,
      ...value(entitlement),
    ]),
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
};

/** What iOS shows the first time someone taps Save Image, without `savePhotos`. */
export const DEFAULT_SAVE_PHOTOS_REASON =
  'Saves the images you choose to your photo library.';

/**
 * What iOS shows the first time the development app connects to the dev
 * server, on a real iPhone. The simulator never asks.
 */
export const LOCAL_NETWORK_REASON =
  'Loads the app from ng serve on your computer while you develop it.';

export const infoPlistEntries = (
  app: ResolvedApp,
  { development = false }: { readonly development?: boolean } = {},
): string => {
  const lines: string[] = [];
  const array = (key: string, values: readonly string[]) => {
    lines.push(`<key>${key}</key>`, '<array>');
    values.forEach((value) =>
      lines.push(`\t<string>${escapeXml(value)}</string>`),
    );
    lines.push('</array>');
  };

  // The launch screen: angular.json's splash, its color (LaunchBackground,
  // white by default) and its image, if it has one, centered on the whole
  // screen. LynxViewController draws the same over the app until the app
  // hides it (SplashScreen.swift).
  lines.push(
    '<key>UILaunchScreen</key>',
    '<dict>',
    '\t<key>UIColorName</key>',
    '\t<string>LaunchBackground</string>',
    ...(app.splash.light.image
      ? ['\t<key>UIImageName</key>', `\t<string>${IOS_IMAGE_SET}</string>`]
      : []),
    '</dict>',
  );
  array('UISupportedInterfaceOrientations', ORIENTATIONS[app.orientation]);
  // Read by LynxViewController, which lays the LynxView out over the whole
  // screen or inside the safe area.
  lines.push(
    '<key>AngularLynxEdgeToEdge</key>',
    app.edgeToEdge ? '<true/>' : '<false/>',
  );
  // Read by LynxViewController, which sets the LynxView's font scale from
  // Dynamic Type, capped at the max, or keeps it at 1.
  lines.push(
    '<key>AngularLynxTextScaling</key>',
    app.textScaling.enabled ? '<true/>' : '<false/>',
  );
  if (app.textScaling.max !== undefined) {
    lines.push(
      '<key>AngularLynxMaxTextScale</key>',
      `<real>${app.textScaling.max}</real>`,
    );
  }

  // The share sheet LynxShare opens has Save Image for an image, which adds
  // it to the photo library, and iOS ends an app that does so without a
  // reason in Info.plist. So every app has one, which `savePhotos` changes.
  const permissions = {
    savePhotos: DEFAULT_SAVE_PHOTOS_REASON,
    ...app.permissions,
  };
  for (const [permission, reason] of Object.entries(permissions)) {
    for (const key of PERMISSION_MAP[permission as keyof typeof PERMISSION_MAP]
      .ios) {
      lines.push(`<key>${key}</key>`, `<string>${escapeXml(reason!)}</string>`);
    }
  }

  // `ng serve --platform ios`'s development app loads from the dev server at
  // the Mac's address on the local network, which iOS (14 and later) lets an
  // app reach only once the person allows it. iOS asks the first time, with
  // this reason. Only the development app has it, unless the app asks for
  // `localNetwork` itself: the app for the stores loads its own bundle, and
  // App Review asks about any reason it doesn't need.
  // An app that asks for `localNetwork` already has the key, with its own
  // reason, which also covers the dev server.
  if (development && !app.permissions.localNetwork) {
    lines.push(
      '<key>NSLocalNetworkUsageDescription</key>',
      `<string>${escapeXml(LOCAL_NETWORK_REASON)}</string>`,
    );
  }

  // The app's Documents folder in the Files app, under On My iPhone, where
  // LynxFilePicker's save() can put a file and pick() find it again. iOS
  // lists the folder only with both keys.
  if (app.fileSharing) {
    lines.push(
      '<key>UIFileSharingEnabled</key>',
      '<true/>',
      '<key>LSSupportsOpeningDocumentsInPlace</key>',
      '<true/>',
    );
  }

  // LynxAudioPlayer playing on in the background and with the phone locked
  // (AudioPlayerModule reads it, and pauses the track when the app leaves
  // the screen without it). Only with `backgroundAudio`: App Review rejects
  // an app with the mode that plays nothing in the background (guideline
  // 2.5.4).
  // LynxGeolocation's background watches (GeolocationModule checks for it
  // before it lets a watch go on in the background: iOS ends an app that
  // asks for background updates without it). Only with
  // `backgroundLocation`, for the same reason as `audio`.
  const backgroundModes = [
    ...(app.backgroundAudio ? ['audio'] : []),
    ...(app.backgroundLocation ? ['location'] : []),
  ];
  if (backgroundModes.length > 0) array('UIBackgroundModes', backgroundModes);

  // The schemes LinkingModule's canOpenURL can ask about: iOS answers false
  // for any other. UIApplication.open needs none of them.
  array('LSApplicationQueriesSchemes', app.canOpenURLSchemes);

  // The Share Extension opens the app with a scheme of its own, which
  // SceneDelegate tells from a deep link, and leaves the share in the App
  // Group ShareTargetModule reads.
  const schemes = [
    ...app.deepLinkSchemes,
    ...(app.shareTarget ? [shareScheme(app)] : []),
  ];
  if (app.shareTarget) {
    lines.push(
      '<key>AngularLynxShareGroup</key>',
      `<string>${escapeXml(shareGroup(app))}</string>`,
      '<key>AngularLynxShareScheme</key>',
      `<string>${escapeXml(shareScheme(app))}</string>`,
    );
  }
  if (schemes.length > 0) {
    lines.push(
      '<key>CFBundleURLTypes</key>',
      '<array>',
      '\t<dict>',
      '\t\t<key>CFBundleURLName</key>',
      `\t\t<string>${escapeXml(app.id)}</string>`,
      '\t\t<key>CFBundleURLSchemes</key>',
      '\t\t<array>',
      ...schemes.map((scheme) => `\t\t\t<string>${escapeXml(scheme)}</string>`),
      '\t\t</array>',
      '\t</dict>',
      '</array>',
    );
  }
  return lines.join('\n');
};

/**
 * Text as the inside of a Swift string literal.
 */
const swiftString = (text: string): string =>
  text.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

/**
 * A shortcut's phrase as a Swift string literal, with the app's name as the
 * interpolation App Intents reads it from: Siri then hears the name the
 * person knows the app by, and the names in Info.plist's
 * INAlternativeAppNames.
 */
const swiftPhrase = (phrase: string): string =>
  `"${phrase
    .split(APP_NAME_PLACEHOLDER)
    .map(swiftString)
    .join('\\(.applicationName)')}"`;

/**
 * App/AppShortcuts.swift: angular.json's `shortcuts` as App Intents, which is
 * how iOS offers an app's actions to Siri, Spotlight and the Shortcuts app.
 *
 * It's written as source, not read from a file when the app starts, because
 * Xcode's App Intents step reads the titles and phrases out of the compiled
 * code at build time, and takes only literals. Each intent opens the app
 * and leaves its shortcut with ShortcutCenter (ShortcutsModule.swift), where
 * the runtime's LynxShortcuts takes it.
 *
 * The intents are iOS 16's, which is when App Shortcuts arrived, and the
 * shell runs on iOS 15, which gets none. An intent's type name is what iOS
 * stores a saved shortcut under, so it comes from the ID alone.
 */
export const appShortcutsSwift = (app: ResolvedApp): string => {
  const intents = app.shortcuts.map((shortcut) => {
    const route =
      shortcut.route === undefined
        ? ''
        : `, route: "${swiftString(shortcut.route)}"`;
    return [
      '@available(iOS 16.0, *)',
      `struct Shortcut_${shortcutIdentifier(shortcut.id)}: AppIntent {`,
      `  static let title: LocalizedStringResource = "${swiftString(shortcut.title)}"`,
      '  // The app handles it, so it comes to the front: iOS 26 and later read',
      '  // supportedModes, and earlier ones openAppWhenRun.',
      '  static let openAppWhenRun = true',
      '  @available(iOS 26.0, *)',
      '  static var supportedModes: IntentModes { .foreground }',
      '',
      '  func perform() async throws -> some IntentResult {',
      `    ShortcutCenter.shared.run(id: "${swiftString(shortcut.id)}"${route})`,
      '    return .result()',
      '  }',
      '}',
    ].join('\n');
  });

  const shortcuts = app.shortcuts.map((shortcut) =>
    [
      '    AppShortcut(',
      `      intent: Shortcut_${shortcutIdentifier(shortcut.id)}(),`,
      '      phrases: [',
      ...shortcut.phrases.map((phrase) => `        ${swiftPhrase(phrase)},`),
      '      ],',
      `      shortTitle: "${swiftString(shortcut.title)}"${shortcut.symbol === undefined ? '' : ','}`,
      ...(shortcut.symbol === undefined
        ? []
        : [`      systemImageName: "${shortcut.symbol}"`]),
      '    )',
    ].join('\n'),
  );

  return [
    '// Written by @blotch/angular-lynx-native from the shortcuts in',
    "// angular.json's builder options on every build. Edits here are",
    '// overwritten; change angular.json instead (or eject).',
    'import AppIntents',
    '',
    intents.join('\n\n'),
    '',
    "/// What iOS reads the app's shortcuts from: there is one provider per app.",
    '@available(iOS 16.0, *)',
    'struct AngularLynxAppShortcuts: AppShortcutsProvider {',
    '  static var appShortcuts: [AppShortcut] {',
    shortcuts.join('\n'),
    '  }',
    '}',
    '',
  ].join('\n');
};

// ─── shareTarget: the Share Extension ────────────────────────────────────────

/** LynxShareTarget's module in the app, which only `shareTarget` keeps. */
export const IOS_SHARE_TARGET_SOURCE = 'App/ShareTargetModule.swift';

/**
 * The Share Extension's folder: the extension's code and its Info.plist,
 * which only `shareTarget` keeps, with the target the generator adds to the
 * project for it ({@link withShareExtension}).
 */
export const IOS_SHARE_EXTENSION_DIR = 'ShareExtension';

/** The extension's entitlements, beside the app's (see ENTITLEMENTS). */
const SHARE_EXTENSION_ENTITLEMENTS = 'Config/ShareExtension.entitlements';

/**
 * The App Group the app and its Share Extension share, where the extension
 * leaves each share for the app: `group.` and the app's bundle ID, as Xcode
 * names a new group.
 */
export const shareGroup = (app: ResolvedApp): string => `group.${app.id}`;

/**
 * The URL scheme the Share Extension opens the app with once it has left a
 * share: one of the app's own, from its bundle ID, so no other app answers
 * to it. SceneDelegate takes it for the share, never for a deep link.
 */
export const shareScheme = (app: ResolvedApp): string =>
  `angularlynx-share.${app.id.toLowerCase().replace(/[^a-z0-9.-]/g, '-')}`;

/**
 * The activation rule's keys for `mimeTypes`: which kinds of things in a
 * share sheet show the app. Apple's rule can't name a MIME type, only kinds,
 * so a type that isn't text, a link, an image or a video allows files, and
 * the extension then checks each file's own type against the list.
 */
export const shareActivationRule = (
  mimeTypes: readonly string[],
): Record<string, boolean | number> => {
  const takes = (kind: string) =>
    mimeTypes.some(
      (type) =>
        type === '*/*' || type === `${kind}/*` || type.startsWith(`${kind}/`),
    );
  // Version 2 shows the app when the share holds one thing it takes. The
  // first version asks that it take everything shared, and Safari shares a
  // page as both a link and text, so a text-only app wasn't listed there.
  const rule: Record<string, boolean | number> = {
    NSExtensionActivationDictionaryVersion: 2,
  };
  // The most of each kind iOS offers the app for. It only decides whether
  // the app shows in the share sheet: the extension's 20 MiB of files per
  // share is what limits a share, so this is high enough that a selection
  // of small photos that fits is never refused for its count alone.
  const most = 100;
  if (
    mimeTypes.some(
      (type) => type === '*/*' || type === 'text/*' || type === 'text/plain',
    )
  ) {
    rule['NSExtensionActivationSupportsText'] = true;
  }
  // Links for text/plain too, as Android shares them: iOS doesn't count a
  // page's link as text, and the extension hands a link to an app that
  // takes only text as its text.
  if (
    mimeTypes.some(
      (type) =>
        type === '*/*' ||
        type === 'text/*' ||
        type === 'text/uri-list' ||
        type === 'text/plain',
    )
  ) {
    rule['NSExtensionActivationSupportsWebURLWithMaxCount'] = 1;
    rule['NSExtensionActivationSupportsWebPageWithMaxCount'] = 1;
  }
  if (takes('image')) {
    rule['NSExtensionActivationSupportsImageWithMaxCount'] = most;
  }
  if (takes('video')) {
    rule['NSExtensionActivationSupportsMovieWithMaxCount'] = most;
  }
  if (
    mimeTypes.some(
      (type) =>
        !type.startsWith('image/') &&
        !type.startsWith('video/') &&
        type !== 'text/plain' &&
        type !== 'text/uri-list',
    )
  ) {
    rule['NSExtensionActivationSupportsFileWithMaxCount'] = most;
  }
  return Object.fromEntries(
    Object.keys(rule)
      .sort()
      .map((key) => [key, rule[key]!]),
  );
};

/**
 * The Share Extension's Info.plist entries, between its template's
 * `angular-lynx:share-extension` markers: the extension point, the
 * activation rule for `mimeTypes`, and what the extension reads (the types,
 * the App Group and the app's share scheme).
 */
export const shareExtensionPlistEntries = (app: ResolvedApp): string => {
  const { mimeTypes } = app.shareTarget!;
  return [
    '<key>AngularLynxShareGroup</key>',
    `<string>${escapeXml(shareGroup(app))}</string>`,
    '<key>AngularLynxShareScheme</key>',
    `<string>${escapeXml(shareScheme(app))}</string>`,
    '<key>AngularLynxShareMimeTypes</key>',
    '<array>',
    ...mimeTypes.map((type) => `\t<string>${escapeXml(type)}</string>`),
    '</array>',
    '<key>NSExtension</key>',
    '<dict>',
    '\t<key>NSExtensionAttributes</key>',
    '\t<dict>',
    '\t\t<key>NSExtensionActivationRule</key>',
    '\t\t<dict>',
    ...Object.entries(shareActivationRule(mimeTypes)).flatMap(
      ([key, value]) => [
        `\t\t\t<key>${key}</key>`,
        typeof value === 'boolean'
          ? '\t\t\t<true/>'
          : `\t\t\t<integer>${value}</integer>`,
      ],
    ),
    '\t\t</dict>',
    '\t</dict>',
    '\t<key>NSExtensionPointIdentifier</key>',
    '\t<string>com.apple.share-services</string>',
    '\t<key>NSExtensionPrincipalClass</key>',
    '\t<string>$(PRODUCT_MODULE_NAME).ShareViewController</string>',
    '</dict>',
  ].join('\n');
};

/**
 * Config/ShareExtension.entitlements: the App Group alone, which is all the
 * extension needs to leave a share where the app reads it.
 */
export const shareExtensionEntitlementsPlist = (app: ResolvedApp): string =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<!-- Written by @blotch/angular-lynx-native from shareTarget in angular.json. -->',
    '<plist version="1.0">',
    '<dict>',
    '\t<key>com.apple.security.application-groups</key>',
    '\t<array>',
    `\t\t<string>${escapeXml(shareGroup(app))}</string>`,
    '\t</array>',
    '</dict>',
    '</plist>',
    '',
  ].join('\n');

/**
 * The IDs of what {@link withShareExtension} adds to the project. Any 24 hex
 * digits do, as long as they're not the template's: fixed ones keep the
 * project the same from one build to the next, which Xcode's incremental
 * build state relies on.
 */
const SHARE_IDS = {
  target: '9D15F9546F164C486D749216',
  product: '57C1796F1E1D5E76E66D6B1C',
  embedFile: '7F7C1C4CBB392ABDC1101D98',
  embedPhase: '7AAA86580D6ADC71A7F9AEF7',
  exceptions: '5CCA31789B464279D620DE7A',
  group: 'B63CC0C639B6A1AFBB041D9A',
  frameworks: '37E44BB912BEB62673EF446D',
  resources: '845DC63496E277892316007B',
  sources: 'CF43D7AA4D8685F579119344',
  proxy: '9C2EA95DB61269E81E8FEF29',
  dependency: 'BF032A8D37EBD074ECB8FB5F',
  debug: 'B32A48D083991B263D7C3F38',
  release: '200485B5D20BCAA13A707402',
  configurations: '9BE5D382CCC82CC4917AEC6A',
} as const;

/** The template's own objects that the extension's are tied to. */
const TEMPLATE_IDS = {
  project: '0C772889932C3A1BA02CADB1',
  appTarget: 'FAC36A2364C8DD5EE47C8F83',
  xcconfig: '33520879069FA35A78AACE2A',
} as const;

/**
 * The project with the Share Extension's target added: built from the
 * synchronized ShareExtension/ folder, embedded in the app (Embed Foundation
 * Extensions), and built before it. The target reads App.xcconfig, as the
 * app's does, for the version, the team and the display name, and has
 * settings of its own for its bundle ID (the app's, then `.ShareExtension`,
 * as Apple requires), its Info.plist and its entitlements. It links none of
 * Lynx's frameworks: it can't run Lynx.
 *
 * Xcode's project format has no includes, so the target's objects are
 * written into the sections they belong to, and each list that names them
 * (the project's targets, the app's build phases and dependencies, the
 * groups) gets a line after a line of the template's it must find once.
 */
export const withShareExtension = (
  project: string,
  app: ResolvedApp,
): string => {
  const ids = SHARE_IDS;
  const lines = project.split('\n');
  /**
   * Inserts `added` after the one line that is `after`, trimmed.
   */
  const insertAfter = (after: string, added: readonly string[]) => {
    const found = lines.flatMap((line, index) =>
      line.trim() === after ? [index] : [],
    );
    if (found.length !== 1) {
      throw new Error(
        `The project template has ${found.length} lines "${after}", where the Share Extension's target needs one.`,
      );
    }
    const indent = /^\s*/.exec(lines[found[0]!]!)![0];
    lines.splice(found[0]! + 1, 0, ...added.map((line) => `${indent}${line}`));
  };
  /**
   * Inserts a section of its own after the section `after` ends.
   */
  const section = (after: string, name: string, objects: readonly string[]) => {
    const end = lines.findIndex(
      (line) => line === `/* End ${after} section */`,
    );
    if (end === -1) {
      throw new Error(`The project template has no ${after} section.`);
    }
    lines.splice(
      end + 1,
      0,
      '',
      `/* Begin ${name} section */`,
      ...objects,
      `/* End ${name} section */`,
    );
  };
  /**
   * Adds objects at the end of a section the template has.
   */
  const intoSection = (name: string, objects: readonly string[]) => {
    const end = lines.findIndex(
      (line) => line.trim() === `/* End ${name} section */`,
    );
    if (end === -1) {
      throw new Error(`The project template has no ${name} section.`);
    }
    lines.splice(end, 0, ...objects);
  };
  const settings = (configuration: 'Debug' | 'Release') => [
    `\t\t${ids[configuration === 'Debug' ? 'debug' : 'release']} /* ${configuration} */ = {`,
    '\t\t\tisa = XCBuildConfiguration;',
    `\t\t\tbaseConfigurationReference = ${TEMPLATE_IDS.xcconfig} /* Config/App.xcconfig */;`,
    '\t\t\tbuildSettings = {',
    '\t\t\t\tAPPLICATION_EXTENSION_API_ONLY = YES;',
    `\t\t\t\tCODE_SIGN_ENTITLEMENTS = ${SHARE_EXTENSION_ENTITLEMENTS};`,
    '\t\t\t\tCODE_SIGN_STYLE = Automatic;',
    '\t\t\t\tGENERATE_INFOPLIST_FILE = NO;',
    `\t\t\t\tINFOPLIST_FILE = ${IOS_SHARE_EXTENSION_DIR}/Info.plist;`,
    '\t\t\t\tLD_RUNPATH_SEARCH_PATHS = (',
    '\t\t\t\t\t"$(inherited)",',
    '\t\t\t\t\t"@executable_path/Frameworks",',
    '\t\t\t\t\t"@executable_path/../../Frameworks",',
    '\t\t\t\t);',
    `\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = "${app.id}.ShareExtension";`,
    '\t\t\t\tPRODUCT_NAME = ShareExtension;',
    '\t\t\t\tSKIP_INSTALL = YES;',
    '\t\t\t\tTARGETED_DEVICE_FAMILY = 1;',
    '\t\t\t};',
    `\t\t\tname = ${configuration};`,
    '\t\t};',
  ];

  intoSection('PBXBuildFile', [
    `\t\t${ids.embedFile} /* ShareExtension.appex in Embed Foundation Extensions */ = {isa = PBXBuildFile; fileRef = ${ids.product} /* ShareExtension.appex */; settings = {ATTRIBUTES = (RemoveHeadersOnCopy, ); }; };`,
  ]);
  section('PBXBuildFile', 'PBXContainerItemProxy', [
    `\t\t${ids.proxy} /* PBXContainerItemProxy */ = {`,
    '\t\t\tisa = PBXContainerItemProxy;',
    `\t\t\tcontainerPortal = ${TEMPLATE_IDS.project} /* Project object */;`,
    '\t\t\tproxyType = 1;',
    `\t\t\tremoteGlobalIDString = ${ids.target};`,
    '\t\t\tremoteInfo = ShareExtension;',
    '\t\t};',
  ]);
  intoSection('PBXCopyFilesBuildPhase', [
    `\t\t${ids.embedPhase} /* Embed Foundation Extensions */ = {`,
    '\t\t\tisa = PBXCopyFilesBuildPhase;',
    '\t\t\tbuildActionMask = 2147483647;',
    '\t\t\tdstPath = "";',
    '\t\t\tdstSubfolderSpec = 13;',
    '\t\t\tfiles = (',
    `\t\t\t\t${ids.embedFile} /* ShareExtension.appex in Embed Foundation Extensions */,`,
    '\t\t\t);',
    '\t\t\tname = "Embed Foundation Extensions";',
    '\t\t\trunOnlyForDeploymentPostprocessing = 0;',
    '\t\t};',
  ]);
  intoSection('PBXFileReference', [
    `\t\t${ids.product} /* ShareExtension.appex */ = {isa = PBXFileReference; explicitFileType = "wrapper.app-extension"; includeInIndex = 0; path = ShareExtension.appex; sourceTree = BUILT_PRODUCTS_DIR; };`,
  ]);
  intoSection('PBXFileSystemSynchronizedBuildFileExceptionSet', [
    `\t\t${ids.exceptions} /* PBXFileSystemSynchronizedBuildFileExceptionSet */ = {`,
    '\t\t\tisa = PBXFileSystemSynchronizedBuildFileExceptionSet;',
    '\t\t\tmembershipExceptions = (',
    '\t\t\t\tInfo.plist,',
    '\t\t\t);',
    `\t\t\ttarget = ${ids.target} /* ShareExtension */;`,
    '\t\t};',
  ]);
  intoSection('PBXFileSystemSynchronizedRootGroup', [
    `\t\t${ids.group} /* ShareExtension */ = {`,
    '\t\t\tisa = PBXFileSystemSynchronizedRootGroup;',
    '\t\t\texceptions = (',
    `\t\t\t\t${ids.exceptions} /* PBXFileSystemSynchronizedBuildFileExceptionSet */,`,
    '\t\t\t);',
    `\t\t\tpath = ${IOS_SHARE_EXTENSION_DIR};`,
    '\t\t\tsourceTree = "<group>";',
    '\t\t};',
  ]);
  const phase = (id: string, isa: string, name: string) => [
    `\t\t${id} /* ${name} */ = {`,
    `\t\t\tisa = ${isa};`,
    '\t\t\tbuildActionMask = 2147483647;',
    '\t\t\tfiles = (',
    '\t\t\t);',
    '\t\t\trunOnlyForDeploymentPostprocessing = 0;',
    '\t\t};',
  ];
  intoSection(
    'PBXFrameworksBuildPhase',
    phase(ids.frameworks, 'PBXFrameworksBuildPhase', 'Frameworks'),
  );
  intoSection('PBXNativeTarget', [
    `\t\t${ids.target} /* ShareExtension */ = {`,
    '\t\t\tisa = PBXNativeTarget;',
    `\t\t\tbuildConfigurationList = ${ids.configurations} /* Build configuration list for PBXNativeTarget "ShareExtension" */;`,
    '\t\t\tbuildPhases = (',
    `\t\t\t\t${ids.sources} /* Sources */,`,
    `\t\t\t\t${ids.frameworks} /* Frameworks */,`,
    `\t\t\t\t${ids.resources} /* Resources */,`,
    '\t\t\t);',
    '\t\t\tbuildRules = (',
    '\t\t\t);',
    '\t\t\tdependencies = (',
    '\t\t\t);',
    '\t\t\tfileSystemSynchronizedGroups = (',
    `\t\t\t\t${ids.group} /* ShareExtension */,`,
    '\t\t\t);',
    '\t\t\tname = ShareExtension;',
    '\t\t\tproductName = ShareExtension;',
    `\t\t\tproductReference = ${ids.product} /* ShareExtension.appex */;`,
    '\t\t\tproductType = "com.apple.product-type.app-extension";',
    '\t\t};',
  ]);
  intoSection(
    'PBXResourcesBuildPhase',
    phase(ids.resources, 'PBXResourcesBuildPhase', 'Resources'),
  );
  intoSection(
    'PBXSourcesBuildPhase',
    phase(ids.sources, 'PBXSourcesBuildPhase', 'Sources'),
  );
  section('PBXSourcesBuildPhase', 'PBXTargetDependency', [
    `\t\t${ids.dependency} /* PBXTargetDependency */ = {`,
    '\t\t\tisa = PBXTargetDependency;',
    `\t\t\ttarget = ${ids.target} /* ShareExtension */;`,
    `\t\t\ttargetProxy = ${ids.proxy} /* PBXContainerItemProxy */;`,
    '\t\t};',
  ]);
  intoSection('XCBuildConfiguration', [
    ...settings('Debug'),
    ...settings('Release'),
  ]);
  intoSection('XCConfigurationList', [
    `\t\t${ids.configurations} /* Build configuration list for PBXNativeTarget "ShareExtension" */ = {`,
    '\t\t\tisa = XCConfigurationList;',
    '\t\t\tbuildConfigurations = (',
    `\t\t\t\t${ids.debug} /* Debug */,`,
    `\t\t\t\t${ids.release} /* Release */,`,
    '\t\t\t);',
    '\t\t\tdefaultConfigurationIsVisible = 0;',
    '\t\t\tdefaultConfigurationName = Release;',
    '\t\t};',
  ]);

  // The lists that name the new objects.
  insertAfter('D84EC48E5D673EC745AF0F7D /* LynxBundle */,', [
    `${ids.group} /* ShareExtension */,`,
  ]);
  insertAfter('15B4BAB9D017652EC88BA5A1 /* App.app */,', [
    `${ids.product} /* ShareExtension.appex */,`,
  ]);
  // The app embeds the extension after its frameworks, and builds it first.
  insertAfter('60782C70CAE3611E1ABED20A /* Embed Frameworks */,', [
    `${ids.embedPhase} /* Embed Foundation Extensions */,`,
  ]);
  const appTarget = lines.findIndex((line) =>
    line.trim().startsWith(`${TEMPLATE_IDS.appTarget} /* App */ = {`),
  );
  const dependencies = lines.findIndex(
    (line, index) => index > appTarget && line.trim() === 'dependencies = (',
  );
  if (appTarget === -1 || dependencies === -1) {
    throw new Error("The project template's App target has no dependencies.");
  }
  const indent = /^\s*/.exec(lines[dependencies]!)![0];
  lines.splice(
    dependencies + 1,
    0,
    `${indent}\t${ids.dependency} /* PBXTargetDependency */,`,
  );
  insertAfter(`${TEMPLATE_IDS.appTarget} /* App */,`, [
    `${ids.target} /* ShareExtension */,`,
  ]);
  insertAfter('TargetAttributes = {', [
    `\t${ids.target} = {`,
    '\t\tCreatedOnToolsVersion = 27.0;',
    '\t};',
  ]);
  return lines.join('\n');
};
