import {
  chmodSync,
  existsSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  type NativeFeatures,
  leaveOutWifi,
  removeMarkedLines,
  removeTemplateFiles,
} from '../features.ts';
import type { PlatformGenerator } from '../generate.ts';
import {
  type Orientation,
  type ResolvedApp,
  shortcutIdentifier,
} from '../options.ts';
import { type AndroidPermission, PERMISSION_MAP } from '../permissions.ts';
import {
  androidPluginsKotlin,
  checkAndroidResources,
  checkJvmPackages,
  copyPluginResources,
  copyPluginSources,
  readNativePlugins,
} from '../plugins.ts';
import { writeAndroidSplash } from '../splash.ts';
import { writeAndroidIcon } from './icon.ts';
import { escapeXml, replaceMarker } from '../xml.ts';

const MANIFEST = 'app/src/main/AndroidManifest.xml';
const RESOURCES = 'app/src/main/res';
const APP_BUILD_FILE = 'app/build.gradle.kts';
const BARCODE_SCANNER_MARKER = '// angular-lynx:barcode-scanner';

/** LynxBarcodeScanner's module, which needs the `camera` permission. */
export const ANDROID_BARCODE_SCANNER_SOURCE =
  'app/src/main/java/dev/angularlynx/shell/BarcodeScannerModule.kt';
const BLUETOOTH_MODULE =
  'app/src/main/java/dev/angularlynx/shell/BluetoothModule.kt';

const SCREEN_ORIENTATIONS: Record<Orientation, string> = {
  portrait: 'portrait',
  landscape: 'sensorLandscape',
  all: 'unspecified',
};

/**
 * Writes the app options into the Android template: identity goes in
 * angular-lynx.properties (which app/build.gradle.kts reads), and permissions,
 * deep links and the apps canOpenURL can see go between the manifest's
 * `angular-lynx:*` markers, the icon options become the launcher icon's
 * resources, the shortcuts become the static shortcuts' resources, and the
 * splash becomes the splash theme's color and image. The barcode scanner's
 * module and the library behind it stay only in an app with the `camera`
 * permission, and the Bluetooth module only in an app with the `bluetooth`
 * permission. The store review module stays only in an app with
 * `storeReview`, the calendar module only in one with `calendar`, the
 * tracking module only in one with `permissions.tracking`, the NFC module
 * only in one with `permissions.nfc`, the audio recorder's module only in one
 * with `permissions.microphone`, the geolocation module only in one with
 * `permissions.location` (its Always and area code and receiver only in one
 * with `permissions.locationAlways`, and its foreground service only in one
 * with `backgroundLocation`), the contacts reading module only in one with
 * `permissions.contacts`, the motion module only in one with `motion`, the
 * audio player's background service only in one with `backgroundAudio`, and
 * the Wi-Fi module only in one with `wifi`, with only the parts it turns on.
 */
export const androidGenerator: PlatformGenerator = {
  configure: (dir, app, projectRoot) => {
    // npm keeps file modes when it packs, but a copy through another tool
    // (or a Windows checkout) may not, and Gradle can't start without it.
    chmodSync(path.join(dir, 'gradlew'), 0o755);
    writeFileSync(path.join(dir, 'angular-lynx.properties'), properties(app));

    const manifestPath = path.join(dir, MANIFEST);
    let manifest = readFileSync(manifestPath, 'utf8');
    manifest = replaceMarker(manifest, 'permissions', permissionEntries(app));
    manifest = replaceMarker(manifest, 'deep-links', deepLinkEntries(app));
    manifest = replaceMarker(manifest, 'queries', queriesEntries(app));
    manifest = replaceMarker(manifest, 'share-target', shareTargetEntries(app));
    manifest = replaceMarker(
      manifest,
      'background-audio',
      backgroundAudioEntries(app),
    );
    manifest = replaceMarker(
      manifest,
      'background-location',
      backgroundLocationEntries(app),
    );
    manifest = replaceMarker(
      manifest,
      'location-regions',
      locationRegionEntries(app),
    );
    writeFileSync(manifestPath, manifest);

    // The template's shortcuts.xml is an empty list, which an app without
    // shortcuts keeps.
    if (app.shortcuts.length > 0) {
      writeFileSync(
        path.join(dir, RESOURCES, 'xml/shortcuts.xml'),
        shortcutsXml(app),
      );
      writeFileSync(
        path.join(dir, RESOURCES, 'values/shortcuts.xml'),
        shortcutStringsXml(app),
      );
    }

    // As on iOS (see iosGenerator), an app that doesn't ask for the camera
    // ships no scanner: neither the module nor Google's code scanner, which
    // brings Play services' libraries. MainActivity registers the module
    // only when its class is there.
    if (!app.permissions.camera) {
      rmSync(path.join(dir, ANDROID_BARCODE_SCANNER_SOURCE), { force: true });
      const buildFile = path.join(dir, APP_BUILD_FILE);
      // Configuring the same copy twice finds the lines already gone.
      if (readFileSync(buildFile, 'utf8').includes(BARCODE_SCANNER_MARKER)) {
        removeMarkedLines(buildFile, 'barcode-scanner');
      }
    }

    // As on iOS (see iosGenerator), an app that doesn't ask for Bluetooth
    // ships no Bluetooth code. MainActivity registers the module only when
    // its class is there.
    if (!app.permissions.bluetooth) {
      rmSync(path.join(dir, BLUETOOTH_MODULE), { force: true });
    }

    writeAndroidIcon(dir, app, projectRoot);
    writeAndroidSplash(dir, app, projectRoot);

    // The types ShareTargetModule checks each shared file against.
    if (app.shareTarget) {
      writeFileSync(
        path.join(dir, SHARE_TARGET_STRINGS),
        shareTargetStringsXml(app.shareTarget.mimeTypes),
      );
    }

    // The prompt's subtitle when the app gives none, as iOS shows
    // NSFaceIDUsageDescription. leaveOut deletes the file without it.
    const reason = app.permissions.biometrics;
    if (reason) {
      writeFileSync(
        path.join(dir, BIOMETRICS_STRINGS),
        biometricsStringsXml(reason),
      );
    }
  },
  // The plugins' Kotlin and Java: Gradle compiles everything under
  // src/main/java, whatever its package. Their resources, a resource folder
  // each, which build.gradle.kts adds to the app module's. The registration
  // replaces the template's, which registers nothing.
  writePlugins: (dir, app, projectRoot) => {
    const plugins = readNativePlugins(app.nativePlugins, projectRoot);
    checkJvmPackages(plugins);
    checkAndroidResources(plugins, path.join(dir, 'app'));
    copyPluginSources(
      plugins,
      'android',
      path.join(dir, ANDROID_PLUGIN_SOURCES),
    );
    copyPluginResources(plugins, path.join(dir, ANDROID_PLUGIN_RESOURCES));
    writeFileSync(
      path.join(dir, SHELL_SOURCES, 'AngularLynxPlugins.kt'),
      androidPluginsKotlin(plugins),
    );
  },
  leaveOut: (dir, features, app) => {
    // The biometrics module, AndroidX Biometric and the lines that register
    // it are only for an app that asks for biometrics.
    if (!app.permissions.biometrics) {
      removeTemplateFiles(dir, [
        ...ANDROID_BIOMETRICS_SOURCES.map((file) =>
          path.join(SHELL_SOURCES, file),
        ),
        BIOMETRICS_STRINGS,
      ]);
      for (const file of ANDROID_BIOMETRICS_MARKED) {
        removeMarkedLines(path.join(dir, file), 'biometrics');
      }
    }
    // The document picker is only for an app that turns it on with
    // `filePicker`: the module, and MainActivity's lines that launch the
    // pickers and register it.
    if (!app.filePicker) {
      removeTemplateFiles(
        dir,
        ANDROID_FILE_PICKER_SOURCES.map((file) =>
          path.join(SHELL_SOURCES, file),
        ),
      );
      removeMarkedLines(
        path.join(dir, SHELL_SOURCES, 'MainActivity.kt'),
        'file-picker',
      );
    }
    // As on iOS, an app that doesn't ask for ratings in the app leaves the
    // module out, with the lines that register it and Google Play's review
    // library (`// angular-lynx:store-review`), so its APK carries none of
    // Play's review code.
    if (!app.storeReview) {
      removeTemplateFiles(dir, [ANDROID_STORE_REVIEW_SOURCE]);
      for (const file of ANDROID_STORE_REVIEW_MARKED) {
        removeMarkedLines(path.join(dir, file), 'store-review');
      }
    }
    // An app that doesn't add events to the calendar (angular.json's
    // `calendar`) leaves out the module and MainActivity's lines that open
    // the calendar app's editor for it (`// angular-lynx:calendar`).
    if (!app.calendar) {
      removeTemplateFiles(dir, [ANDROID_CALENDAR_SOURCE]);
      removeMarkedLines(
        path.join(dir, SHELL_SOURCES, 'MainActivity.kt'),
        'calendar',
      );
    }
    // An app that isn't a share target (angular.json's `shareTarget`) has
    // no intent filters for it (configure writes none), and leaves out the
    // module, its types and MainActivity's lines that hand it the intents
    // (`// angular-lynx:share-target`).
    if (!app.shareTarget) {
      removeTemplateFiles(dir, [
        ANDROID_SHARE_TARGET_SOURCE,
        SHARE_TARGET_STRINGS,
      ]);
      removeMarkedLines(
        path.join(dir, SHELL_SOURCES, 'MainActivity.kt'),
        'share-target',
      );
    }
    // As on iOS, an app that doesn't say why it tracks
    // (`permissions.tracking`) leaves out the module, the lines that register
    // it and Play's advertising ID library (`// angular-lynx:tracking`),
    // which would otherwise declare AD_ID for it.
    if (!app.permissions.tracking) {
      removeTemplateFiles(dir, [ANDROID_TRACKING_SOURCE]);
      for (const file of ANDROID_TRACKING_MARKED) {
        removeMarkedLines(path.join(dir, file), 'tracking');
      }
    }
    // As on iOS, the NFC module is only for an app that says why it reads
    // tags (`permissions.nfc`, which also declares the NFC permission): the
    // module and MainActivity's lines that register it
    // (`// angular-lynx:nfc`).
    if (!app.permissions.nfc) {
      removeTemplateFiles(dir, [ANDROID_NFC_SOURCE]);
      removeMarkedLines(
        path.join(dir, SHELL_SOURCES, 'MainActivity.kt'),
        'nfc',
      );
    }
    // As on iOS, the recorder is only for an app that says why it uses the
    // microphone (`permissions.microphone`, which also declares
    // RECORD_AUDIO): the module and MainActivity's lines that register it
    // (`// angular-lynx:audio-recorder`).
    if (!app.permissions.microphone) {
      removeTemplateFiles(dir, [ANDROID_AUDIO_RECORDER_SOURCE]);
      removeMarkedLines(
        path.join(dir, SHELL_SOURCES, 'MainActivity.kt'),
        'audio-recorder',
      );
    }
    // As on iOS, reading the address book is only for an app that says why
    // (`permissions.contacts`, which also declares READ_CONTACTS): the module
    // and MainActivity's lines that register it (`// angular-lynx:contacts`).
    // The contact picker stays, since picking needs no permission.
    if (!app.permissions.contacts) {
      removeTemplateFiles(dir, [ANDROID_CONTACTS_SOURCE]);
      removeMarkedLines(
        path.join(dir, SHELL_SOURCES, 'MainActivity.kt'),
        'contacts',
      );
    }
    // As on iOS, the geolocation module is only for an app that says why it
    // finds the phone (`permissions.location`, which also declares the
    // location permissions): the module and MainActivity's lines that
    // register it (`// angular-lynx:geolocation`).
    if (!app.permissions.location) {
      removeTemplateFiles(dir, [ANDROID_GEOLOCATION_SOURCE]);
      removeMarkedLines(
        path.join(dir, SHELL_SOURCES, 'MainActivity.kt'),
        'geolocation',
      );
    }
    // As on iOS, asking for the location all the time and watching areas
    // are only for an app with `permissions.locationAlways`, which declares
    // ACCESS_BACKGROUND_LOCATION: the module's code for them
    // (`// angular-lynx:location-always`) and the receiver that hears the
    // areas, which configure declares only then. The runtime answers both
    // with `unavailable` otherwise.
    if (!app.permissions.locationAlways) {
      removeTemplateFiles(dir, [ANDROID_LOCATION_REGION_RECEIVER_SOURCE]);
      if (app.permissions.location) {
        removeMarkedLines(
          path.join(dir, ANDROID_GEOLOCATION_SOURCE),
          'location-always',
        );
      }
    }
    // As the audio player's service: only an app with `backgroundLocation`
    // has the foreground service that keeps a watch going in the background,
    // and its notification's icon. GeolocationModule finds the service by
    // name.
    if (!app.backgroundLocation) {
      removeTemplateFiles(dir, ANDROID_LOCATION_SERVICE_SOURCES);
    }
    // The photo library module, and the lines that register it, are only
    // for an app that asks for savePhotos.
    if (!app.permissions.savePhotos) {
      removeTemplateFiles(
        dir,
        ANDROID_PHOTO_LIBRARY_SOURCES.map((file) =>
          path.join(SHELL_SOURCES, file),
        ),
      );
      removeMarkedLines(
        path.join(dir, SHELL_SOURCES, 'MainActivity.kt'),
        'photo-library',
      );
    }
    // As on iOS, an app keeps only the Wi-Fi code of the parts of `wifi` it
    // turns on, and none, nor MainActivity's lines that register the module
    // (`// angular-lynx:wifi`), without either.
    if (!app.wifi.join && !app.wifi.readCurrentNetwork) {
      removeMarkedLines(
        path.join(dir, SHELL_SOURCES, 'MainActivity.kt'),
        'wifi',
      );
    }
    leaveOutWifi(dir, app.wifi, ANDROID_WIFI_SOURCE);
    // The audio player plays in every app, but only one with
    // `backgroundAudio` plays on in the background: the service, which
    // configure declares with its permissions only then. Play Console asks
    // what a foreground service is for, so an app without it has none.
    // AudioPlayerModule finds the service by name.
    if (!app.backgroundAudio) {
      removeTemplateFiles(dir, [ANDROID_AUDIO_PLAYBACK_SERVICE_SOURCE]);
    }
    // As on iOS, an app that doesn't read the motion sensors leaves the
    // module out, with the lines in MainActivity that register it
    // (`// angular-lynx:motion`).
    if (!app.motion) {
      removeTemplateFiles(dir, [ANDROID_MOTION_SOURCE]);
      removeMarkedLines(
        path.join(dir, SHELL_SOURCES, 'MainActivity.kt'),
        'motion',
      );
    }
    // As on iOS, LynxImagePicker's camera is only for an app that says why
    // it uses the camera (`permissions.camera`, which also declares CAMERA):
    // the module's takePhoto, MainActivity's camera launcher
    // (`// angular-lynx:image-picker-camera`), and the folder FileProvider
    // shares the photo from.
    if (!app.permissions.camera) {
      for (const file of ANDROID_IMAGE_PICKER_CAMERA_MARKED) {
        removeMarkedLines(path.join(dir, file), 'image-picker-camera');
      }
      const paths = path.join(dir, FILE_PROVIDER_PATHS);
      writeFileSync(
        paths,
        replaceMarker(readFileSync(paths, 'utf8'), 'image-picker-camera', ''),
      );
    }
    // As on iOS, an app whose code never calls crypto.getRandomValues()
    // leaves its module out, with the lines in MainActivity that register it
    // (`// angular-lynx:secure-random`).
    if (!features.secureRandom) {
      removeTemplateFiles(dir, [ANDROID_CRYPTO_SOURCE]);
      removeMarkedLines(
        path.join(dir, SHELL_SOURCES, 'MainActivity.kt'),
        'secure-random',
      );
    }
    leaveOutCanvas(dir, features);
  },
  bundleDir: (dir) => path.join(dir, 'app/src/main/assets'),
};

/**
 * Takes out the canvas code the bundle doesn't use (see NativeFeatures).
 */
const leaveOutCanvas = (dir: string, features: NativeFeatures): void => {
  if (features.webgl) return;
  if (features.canvas) {
    // A 2D canvas keeps the module, without the WebGL2 context and the
    // module's lines that make one (`// angular-lynx:webgl`).
    removeTemplateFiles(
      dir,
      ANDROID_WEBGL_SOURCES.map((file) => path.join(SHELL_SOURCES, file)),
    );
    removeMarkedLines(path.join(dir, SHELL_SOURCES, 'WebGLModule.kt'), 'webgl');
    return;
  }
  removeTemplateFiles(
    dir,
    ANDROID_CANVAS_SOURCES.map((file) => path.join(SHELL_SOURCES, file)),
  );
  // The lines that register them (`// angular-lynx:canvas`).
  removeMarkedLines(path.join(dir, SHELL_SOURCES, 'MainActivity.kt'), 'canvas');
};

const SHELL_SOURCES = 'app/src/main/java/dev/angularlynx/shell';

/** The module behind `LynxStoreReview`, which only `storeReview` keeps. */
export const ANDROID_STORE_REVIEW_SOURCE = `${SHELL_SOURCES}/StoreReviewModule.kt`;

/** The module behind `LynxWifi`, which only `wifi` keeps. */
export const ANDROID_WIFI_SOURCE = `${SHELL_SOURCES}/WifiModule.kt`;

/** The module behind `LynxCalendar`, which only `calendar` keeps. */
export const ANDROID_CALENDAR_SOURCE = `${SHELL_SOURCES}/CalendarModule.kt`;

/**
 * The module behind `LynxAudioRecorder`, which only `permissions.microphone`
 * keeps.
 */
export const ANDROID_AUDIO_RECORDER_SOURCE = `${SHELL_SOURCES}/AudioRecorderModule.kt`;

/**
 * The module behind `LynxContacts.getAll()`, which only `permissions.contacts`
 * keeps. `ContactPickerModule.kt`, behind `pick()`, is in every app.
 */
export const ANDROID_CONTACTS_SOURCE = `${SHELL_SOURCES}/ContactsModule.kt`;

/** The module behind `LynxNfc`, which only `permissions.nfc` keeps. */
export const ANDROID_NFC_SOURCE = `${SHELL_SOURCES}/NfcModule.kt`;

/**
 * The files with LynxImagePicker's camera in them, between
 * `// angular-lynx:image-picker-camera` markers, which only an app with
 * `permissions.camera` keeps.
 */
export const ANDROID_IMAGE_PICKER_CAMERA_MARKED = [
  `${SHELL_SOURCES}/ImagePickerModule.kt`,
  `${SHELL_SOURCES}/MainActivity.kt`,
] as const;

/**
 * The folders FileProvider shares from: the camera's, between
 * `<!-- angular-lynx:image-picker-camera -->` markers, is only in an app
 * with `permissions.camera`.
 */
const FILE_PROVIDER_PATHS = 'app/src/main/res/xml/share_paths.xml';

/**
 * The module behind `LynxGeolocation`, which only `permissions.location`
 * keeps.
 */
export const ANDROID_GEOLOCATION_SOURCE = `${SHELL_SOURCES}/GeolocationModule.kt`;

/**
 * What hears `LynxGeolocation.watchRegion()`'s areas, which only
 * `permissions.locationAlways` keeps.
 */
export const ANDROID_LOCATION_REGION_RECEIVER_SOURCE = `${SHELL_SOURCES}/GeolocationRegionReceiver.kt`;

/**
 * The foreground service that keeps `LynxGeolocation`'s background watches
 * going, and its notification's icon, which only `backgroundLocation` keeps.
 */
export const ANDROID_LOCATION_SERVICE_SOURCES = [
  `${SHELL_SOURCES}/LocationService.kt`,
  'app/src/main/res/drawable/ic_location_notification.xml',
] as const;

/**
 * The permissions the background watches' service needs, both granted at
 * install: running in the foreground (API 28), and as a location service
 * (API 34, which older versions ignore). The location itself is the
 * "while using the app" permission `permissions.location` declares: a
 * foreground service the app starts on the screen keeps it.
 */
const BACKGROUND_LOCATION_PERMISSIONS = [
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_LOCATION',
] as const;

/**
 * The module behind `LynxTracking`, which only an app with
 * `permissions.tracking` keeps.
 */
export const ANDROID_TRACKING_SOURCE = `${SHELL_SOURCES}/TrackingModule.kt`;

/**
 * The files with lines for the tracking module: MainActivity registers it,
 * and app/build.gradle.kts adds Google Play's advertising ID library.
 */
const ANDROID_TRACKING_MARKED = [
  `${SHELL_SOURCES}/MainActivity.kt`,
  'app/build.gradle.kts',
];

/**
 * The files with lines for the store review module: MainActivity registers
 * it, and app/build.gradle.kts adds Google Play's review library.
 */
const ANDROID_STORE_REVIEW_MARKED = [
  `${SHELL_SOURCES}/MainActivity.kt`,
  'app/build.gradle.kts',
];

/**
 * The service that keeps `LynxAudioPlayer` playing in the background, which
 * only `backgroundAudio` keeps.
 */
export const ANDROID_AUDIO_PLAYBACK_SERVICE_SOURCE = `${SHELL_SOURCES}/AudioPlaybackService.kt`;

/**
 * The permissions the background service needs, all granted at install:
 * running in the foreground (API 28), as a media player (API 34, which
 * older versions ignore), and keeping the CPU and Wi-Fi awake while it
 * streams with the screen off (ExoPlayer's wake mode).
 */
const BACKGROUND_AUDIO_PERMISSIONS = [
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
  'android.permission.WAKE_LOCK',
] as const;

/** The module behind `LynxMotion`, which only `motion` keeps. */
export const ANDROID_MOTION_SOURCE = `${SHELL_SOURCES}/MotionModule.kt`;

/**
 * The module behind `crypto.getRandomValues()`, which only an app that calls
 * it keeps (NativeFeatures' `secureRandom`).
 */
export const ANDROID_CRYPTO_SOURCE = `${SHELL_SOURCES}/CryptoModule.kt`;

/**
 * The shell's biometrics module, `AngularLynxBiometrics` (LynxBiometrics, and
 * the values LynxSecureStorage keeps behind a fingerprint or a face), which
 * only an app with `permissions.biometrics` keeps.
 */
export const ANDROID_BIOMETRICS_SOURCES = ['BiometricsModule.kt'] as const;

/**
 * The shell's file picker module, `AngularLynxFilePicker` (LynxFilePicker),
 * which only an app with `filePicker` keeps.
 */
export const ANDROID_FILE_PICKER_SOURCES = ['FilePickerModule.kt'] as const;

/**
 * The shell's photo library module, `AngularLynxPhotoLibrary`
 * (LynxPhotoLibrary), which only an app with `permissions.savePhotos` keeps.
 */
export const ANDROID_PHOTO_LIBRARY_SOURCES = ['PhotoLibraryModule.kt'] as const;

/** The prompt's default reason, from `permissions.biometrics`. */
const BIOMETRICS_STRINGS = `${RESOURCES}/values/biometrics.xml`;

/**
 * The files whose lines between `// angular-lynx:biometrics` markers name
 * the module or AndroidX Biometric: MainActivity's registration and the
 * Gradle dependency.
 */
const ANDROID_BIOMETRICS_MARKED = [
  'app/build.gradle.kts',
  `${SHELL_SOURCES}/MainActivity.kt`,
] as const;

/**
 * res/values/biometrics.xml: the reason a biometric prompt shows when the
 * app gives none, angular.json's `permissions.biometrics`.
 */
export const biometricsStringsXml = (reason: string): string =>
  [
    '<?xml version="1.0" encoding="utf-8"?>',
    "<!-- Written from angular.json's permissions.biometrics on every build. -->",
    '<resources>',
    `    <string name="angular_lynx_biometrics_reason">${stringResource(reason)}</string>`,
    '</resources>',
    '',
  ].join('\n');

/** Where the plugins' Kotlin and Java go, a folder per plugin. */
export const ANDROID_PLUGIN_SOURCES = 'app/src/main/java/plugins';

/**
 * Where the plugins' Android resources go, a resource folder per plugin,
 * which the template's build.gradle.kts adds to the app module's.
 */
export const ANDROID_PLUGIN_RESOURCES = 'app/src/main/plugin-res';

/**
 * The shell's `<canvas>`, its `AngularLynxWebGL` module and its contexts, and
 * `<video>`'s readable frames, which only MainActivity's marked lines reach.
 * R8 can't drop them while those lines register them, so they go with the
 * lines.
 */
export const ANDROID_CANVAS_SOURCES = [
  'BitmapPresenter.kt',
  'BitmapRendererContext.kt',
  'Canvas2DContext.kt',
  'Canvas2DOps.kt',
  'CanvasFilter.kt',
  'CanvasUI.kt',
  'VideoFrameTarget.kt',
  'VideoUI.kt',
  'WebGLContext.kt',
  'WebGLModule.kt',
  'WebGLOps.kt',
] as const;

/**
 * The WebGL2 context, which an app that draws only in 2D leaves out, and
 * `WebGLModule.kt`'s lines that make one (issue #847). `VideoFrameTarget.kt`
 * reads a video's frames with an EGL context of its own, for the 2D
 * context's `drawImage()` too, so it stays.
 */
export const ANDROID_WEBGL_SOURCES = [
  'WebGLContext.kt',
  'WebGLOps.kt',
] as const;

/**
 * Escapes a value for a Java properties file. `Properties.load` reads the
 * file as ISO-8859-1, so anything outside ASCII (an app named "Café" or
 * "日記") must be written as `\uXXXX` or Gradle reads mojibake.
 */
export const propertyValue = (value: string) =>
  value
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(
      /[^\x20-\x7e]/g,
      (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
    );

export const properties = (app: ResolvedApp): string =>
  [
    '# Written by @blotch/angular-lynx-native from the builder options in',
    '# angular.json on every build. Edits here are overwritten; change',
    '# angular.json instead (or eject).',
    `applicationId=${app.id}`,
    `versionName=${app.version}`,
    `versionCode=${app.buildNumber}`,
    `appName=${propertyValue(app.name)}`,
    `screenOrientation=${SCREEN_ORIENTATIONS[app.orientation]}`,
    `edgeToEdge=${app.edgeToEdge}`,
    // MainActivity's font scale: the system's, capped at the max (0 for
    // none), or 1 when it's off.
    `textScaling=${app.textScaling.enabled}`,
    `maxTextScale=${app.textScaling.max ?? 0}`,
    '',
  ].join('\n');

/**
 * The manifest permissions `LynxWifi`'s parts need, all granted at install:
 * reading the network (`WifiManager.getConnectionInfo`, with the location
 * permission `permissions.location` adds) and joining one
 * (`WifiNetworkSuggestion`, and `ConnectivityManager.requestNetwork` for a
 * `WifiNetworkSpecifier`). Both need `ACCESS_NETWORK_STATE` too, which the
 * manifest template declares for every app, since `LynxNetwork` needs it.
 */
const wifiPermissions = (app: ResolvedApp): readonly string[] => [
  ...(app.wifi.readCurrentNetwork
    ? ['android.permission.ACCESS_WIFI_STATE']
    : []),
  ...(app.wifi.join
    ? [
        'android.permission.ACCESS_WIFI_STATE',
        'android.permission.CHANGE_WIFI_STATE',
        'android.permission.CHANGE_NETWORK_STATE',
      ]
    : []),
];

export const permissionEntries = (app: ResolvedApp): string => {
  const entries = Object.keys(app.permissions).map(
    (permission) => PERMISSION_MAP[permission as keyof typeof PERMISSION_MAP],
  );
  const features = [
    ...new Set([
      ...entries.flatMap((entry) => entry.androidFeatures ?? []),
      ...(app.wifi.join || app.wifi.readCurrentNetwork
        ? ['android.hardware.wifi']
        : []),
    ]),
  ];
  return [
    ...usesPermissions([
      ...entries.flatMap((entry) => entry.android),
      ...wifiPermissions(app),
      ...(app.backgroundAudio ? BACKGROUND_AUDIO_PERMISSIONS : []),
      ...(app.backgroundLocation ? BACKGROUND_LOCATION_PERMISSIONS : []),
    ]),
    ...features.map(
      (name) =>
        `<uses-feature android:name="${escapeXml(name)}" android:required="false" />`,
    ),
  ].join('\n');
};

/**
 * One `<uses-permission>` for each name, in the order the names first come.
 * Two of the app's permissions can need the same Android one: `bluetooth`
 * needs fine location to scan on old Android versions only, and `location`
 * needs it on every version. The one element has to give each what it needs,
 * so it keeps an attribute only when every declaration has it: the highest
 * `maxSdkVersion`, and only the `usesPermissionFlags` they all promise.
 *
 * `usesPermissionFlags` came in Android 12 (codename S), which the app's
 * minSdk predates. Older versions ignore it, and `tools:targetApi` tells
 * Android lint that's intended.
 */
export const usesPermissions = (
  permissions: readonly AndroidPermission[],
): string[] => {
  const declarations = new Map<string, Exclude<AndroidPermission, string>[]>();
  for (const permission of permissions) {
    const declaration =
      typeof permission === 'string' ? { name: permission } : permission;
    declarations.set(declaration.name, [
      ...(declarations.get(declaration.name) ?? []),
      declaration,
    ]);
  }
  return [...declarations].map(([name, all]) => {
    const maxSdkVersions = all.map((each) => each.maxSdkVersion);
    const flags = all
      .map((each) => each.usesPermissionFlags?.split('|') ?? [])
      .reduce((common, each) => common.filter((flag) => each.includes(flag)));
    return [
      '<uses-permission',
      `android:name="${escapeXml(name)}"`,
      ...(maxSdkVersions.every((version) => version !== undefined)
        ? [`android:maxSdkVersion="${Math.max(...maxSdkVersions)}"`]
        : []),
      ...(flags.length > 0
        ? [
            `android:usesPermissionFlags="${escapeXml(flags.join('|'))}"`,
            'tools:targetApi="s"',
          ]
        : []),
      '/>',
    ].join(' ');
  });
};

/**
 * The intent filters for the links that open the app: one for the
 * `deepLinkSchemes`, and one for https links to the `appLinkDomains`.
 *
 * The second is an App Link: `autoVerify` has Android check, when the app is
 * installed, that each domain's assetlinks.json names the app and its
 * signing key (see appLinkFiles), and then open its links in the app with
 * no chooser. Android 12 and later open an unverified domain's links in the
 * browser. The `<data>` elements of one filter combine, so the scheme goes
 * with every host.
 */
export const deepLinkEntries = (app: ResolvedApp): string =>
  [
    ...(app.deepLinkSchemes.length === 0
      ? []
      : [
          '<intent-filter>',
          ...VIEW_INTENT,
          ...app.deepLinkSchemes.map(
            (scheme) => `    <data android:scheme="${escapeXml(scheme)}" />`,
          ),
          '</intent-filter>',
        ]),
    ...(app.appLinkDomains.length === 0
      ? []
      : [
          '<intent-filter android:autoVerify="true">',
          ...VIEW_INTENT,
          '    <data android:scheme="https" />',
          ...app.appLinkDomains.map(
            (domain) => `    <data android:host="${escapeXml(domain)}" />`,
          ),
          '</intent-filter>',
        ]),
  ].join('\n');

/** The module behind `LynxShareTarget`, which only `shareTarget` keeps. */
export const ANDROID_SHARE_TARGET_SOURCE = `${SHELL_SOURCES}/ShareTargetModule.kt`;

/** `shareTarget.mimeTypes`, which ShareTargetModule reads. */
const SHARE_TARGET_STRINGS = 'app/src/main/res/values/share_target.xml';

/**
 * The intent filters that put the app in other apps' share sheets for
 * `shareTarget.mimeTypes`: one for a share of one thing (`ACTION_SEND`) and
 * one for several (`ACTION_SEND_MULTIPLE`), each with every type.
 *
 * Android shares a link as text: Chrome sends a page's URL as `text/plain`,
 * and few apps send `text/uri-list`. So `text/uri-list` keeps its own type
 * and also takes `text/plain`, and ShareTargetModule hands the app only the shares whose
 * text is one link when `text/plain` itself isn't listed.
 */
export const shareTargetEntries = (app: ResolvedApp): string => {
  if (!app.shareTarget) return '';
  const types = [
    ...new Set(
      app.shareTarget.mimeTypes.flatMap((type) =>
        type === 'text/uri-list' ? ['text/uri-list', 'text/plain'] : [type],
      ),
    ),
  ];
  return ['SEND', 'SEND_MULTIPLE']
    .flatMap((action) => [
      '<intent-filter>',
      `    <action android:name="android.intent.action.${action}" />`,
      '    <category android:name="android.intent.category.DEFAULT" />',
      ...types.map(
        (type) => `    <data android:mimeType="${escapeXml(type)}" />`,
      ),
      '</intent-filter>',
    ])
    .join('\n');
};

/**
 * angular.json's `backgroundAudio`: the Media3 session service that keeps
 * `LynxAudioPlayer` playing in the background (AudioPlaybackService.kt), of
 * the `mediaPlayback` type Android 14 requires of a foreground service. It's
 * not exported: the notification reaches it through its own pending
 * intents, and the lock screen, headphones and cars through the session,
 * so no other app needs to bind to it.
 */
export const backgroundAudioEntries = (app: ResolvedApp): string =>
  app.backgroundAudio
    ? [
        '<service',
        '    android:name=".AudioPlaybackService"',
        '    android:exported="false"',
        '    android:foregroundServiceType="mediaPlayback" />',
      ].join('\n')
    : '';

/**
 * angular.json's `backgroundLocation`: the foreground service of the
 * `location` type that keeps `LynxGeolocation`'s background watches going
 * (LocationService.kt). Not exported: only GeolocationModule starts it.
 * It stops with the task, as the page whose watches it runs goes with it.
 */
export const backgroundLocationEntries = (app: ResolvedApp): string =>
  app.backgroundLocation
    ? [
        '<service',
        '    android:name=".LocationService"',
        '    android:exported="false"',
        '    android:stopWithTask="true"',
        '    android:foregroundServiceType="location" />',
      ].join('\n')
    : '';

/**
 * angular.json's `permissions.locationAlways`: the receiver Android's
 * proximity alerts reach for `LynxGeolocation.watchRegion()`
 * (GeolocationRegionReceiver.kt). Declared in the manifest rather than
 * registered by the module, so Android 14 and later deliver an area to an
 * app in the background, which they hold back from a receiver the app
 * registered while it's cached. Not exported: the alerts are the app's own
 * pending intents.
 */
export const locationRegionEntries = (app: ResolvedApp): string =>
  app.permissions.locationAlways
    ? '<receiver android:name=".GeolocationRegionReceiver" android:exported="false" />'
    : '';

/** res/values/share_target.xml: the types the app takes, for ShareTargetModule. */
export const shareTargetStringsXml = (mimeTypes: readonly string[]): string =>
  [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<!-- Written by @blotch/angular-lynx-native from shareTarget in angular.json. -->',
    '<resources>',
    '    <string-array name="angular_lynx_share_mime_types" translatable="false">',
    ...mimeTypes.map((type) => `        <item>${escapeXml(type)}</item>`),
    '    </string-array>',
    '</resources>',
    '',
  ].join('\n');

/** What an intent filter for links a browser can follow opens on. */
const VIEW_INTENT = [
  '    <action android:name="android.intent.action.VIEW" />',
  '    <category android:name="android.intent.category.DEFAULT" />',
  '    <category android:name="android.intent.category.BROWSABLE" />',
];

/**
 * The apps LinkingModule's canOpenURL can see from Android 11: those that
 * open a URL with one of the schemes. resolveActivity() finds no other app,
 * though startActivity() still opens one.
 */
export const queriesEntries = (app: ResolvedApp): string =>
  [
    '<queries>',
    ...app.canOpenURLSchemes.flatMap((scheme) => [
      '    <intent>',
      '        <action android:name="android.intent.action.VIEW" />',
      `        <data android:scheme="${escapeXml(scheme)}" />`,
      '    </intent>',
    ]),
    '</queries>',
  ].join('\n');

/**
 * The string resource holding a shortcut's label.
 */
const shortcutLabel = (id: string) => `shortcut_${shortcutIdentifier(id)}`;

/**
 * res/xml/shortcuts.xml: angular.json's `shortcuts` as the app's static
 * shortcuts, the ones in the menu a long press on the app's icon opens.
 * They're there from the moment the app is installed, which the ones an app
 * adds while it runs aren't.
 *
 * Each starts ShortcutActivity with its ID and route, which hands them to
 * MainActivity (see ShortcutActivity.kt for why not directly). A shortcut's
 * intent names its activity in full, with the applicationId as the package,
 * since the manifest's placeholders don't reach other resources.
 */
export const shortcutsXml = (app: ResolvedApp): string =>
  [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<!--',
    '  Written by @blotch/angular-lynx-native from the shortcuts in',
    "  angular.json's builder options on every build. Edits here are",
    '  overwritten; change angular.json instead (or eject).',
    '-->',
    '<shortcuts xmlns:android="http://schemas.android.com/apk/res/android">',
    ...app.shortcuts.flatMap((shortcut) => [
      '    <shortcut',
      `        android:shortcutId="${escapeXml(shortcut.id)}"`,
      '        android:enabled="true"',
      // A shortcut without an icon gets an empty circle in the launcher's
      // menu, so each takes the app's.
      '        android:icon="@mipmap/ic_launcher"',
      `        android:shortcutShortLabel="@string/${shortcutLabel(shortcut.id)}">`,
      '        <intent',
      '            android:action="android.intent.action.VIEW"',
      `            android:targetPackage="${escapeXml(app.id)}"`,
      '            android:targetClass="dev.angularlynx.shell.ShortcutActivity">',
      `            <extra android:name="angularLynxShortcutId" android:value="${escapeXml(shortcut.id)}" />`,
      ...(shortcut.route === undefined
        ? []
        : [
            `            <extra android:name="angularLynxShortcutRoute" android:value="${escapeXml(shortcut.route)}" />`,
          ]),
      '        </intent>',
      '    </shortcut>',
    ]),
    '</shortcuts>',
    '',
  ].join('\n');

/**
 * Text as an Android string resource. Besides XML's own characters, a
 * resource reads `'` and `"` as quoting, a backslash as an escape, and a
 * leading `@` or `?` as a reference to another resource.
 */
export const stringResource = (text: string): string =>
  text
    .replace(/[\\'"]/g, '\\$&')
    .replace(/^[@?]/, '\\$&')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

/**
 * res/values/shortcuts.xml: each shortcut's title, which a shortcut can only
 * take from a string resource.
 */
export const shortcutStringsXml = (app: ResolvedApp): string =>
  [
    '<?xml version="1.0" encoding="utf-8"?>',
    "<!-- Written from angular.json's shortcuts (see xml/shortcuts.xml). -->",
    '<resources>',
    ...app.shortcuts.map(
      (shortcut) =>
        `    <string name="${shortcutLabel(shortcut.id)}">${stringResource(shortcut.title)}</string>`,
    ),
    '</resources>',
    '',
  ].join('\n');

/** The Android SDK, from the environment or the Android Studio default. */
export const findAndroidSdk = (
  env: NodeJS.ProcessEnv = process.env,
): string | undefined => {
  const candidates = [
    env['ANDROID_HOME'],
    env['ANDROID_SDK_ROOT'],
    process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library/Android/sdk')
      : process.platform === 'win32'
        ? path.join(env['LOCALAPPDATA'] ?? '', 'Android/Sdk')
        : path.join(os.homedir(), 'Android/Sdk'),
  ];
  return candidates.find(
    (candidate): candidate is string => !!candidate && existsSync(candidate),
  );
};
