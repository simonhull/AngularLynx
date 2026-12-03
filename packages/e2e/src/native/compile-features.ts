import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import type { NativeFeatures } from '@blotch/angular-lynx-native';

import { REPO_ROOT } from '../../../release/src/packages.ts';

import { CheckError, check, step } from '../process.ts';
import {
  buildFromBundle,
  loadNativePackage,
  type Platform,
  readAngularJson,
} from './native-package.ts';

/**
 * The projects `ng build --platform` generates with code left out, which the
 * E2E app, with a fixture for every feature, never gets: no canvas at all
 * (issue #837), the build most apps get, and a canvas that draws only in 2D
 * (#847), what a chart or a signature pad gets.
 *
 * The first is also built without `permissions.biometrics`,
 * `permissions.camera` and `permissions.savePhotos`, as most apps are, which
 * leaves the biometrics module (#918), the barcode scanner's (#917), the
 * image picker's camera (#919) and the photo library's (#927) out. The E2E app asks for all three, so its own
 * build has the modules. Both are built
 * without `storeReview`, `calendar`, `motion`, `permissions.tracking`,
 * `permissions.nfc`, `permissions.microphone`, `permissions.contacts` and
 * `permissions.location`, which the E2E app sets and most apps don't (#931,
 * #926, #920, #935, #921, #922, #925, #916), and without `signInWithApple`, which leaves the iOS shell's
 * Sign in with Apple module and its entitlement out (#932), and without
 * `shareTarget`, which leaves the share target module out of both shells,
 * with the iOS Share Extension and its App Group (#936), and without
 * `backgroundAudio`, which leaves Android's playback service and iOS's audio
 * background mode out (#928). `no-canvas` is
 * built without angular.json's `filePicker` too, which leaves the file picker
 * module and MainActivity's launcher for it out (#924), while the E2E app
 * sets it. It's also built as an app that never calls
 * `crypto.getRandomValues()`, which leaves the `AngularLynxCrypto` module and
 * MainActivity's lines for it out, and `canvas-2d` as one that does, which
 * keeps them.
 *
 * The first also has a native plugin, examples/native-plugin's, so the
 * registration the builder writes for one is compiled too: unit tests read
 * the Swift and Kotlin it writes, but only Xcode and Gradle check the Lynx
 * calls in it and the plugin's classes they name.
 *
 * The E2E app turns on both parts of angular.json's `wifi` (#923). `no-canvas`
 * is built without it, which leaves the Wi-Fi module out, and `canvas-2d`
 * with `"join": true` alone, which keeps the module without its location
 * code (`// angular-lynx:wifi-read`): only a build shows the module still
 * compiles once those lines are taken out.
 *
 * The E2E app asks for `permissions.location`, `permissions.locationAlways`
 * and `backgroundLocation` (#1007). `canvas-2d` keeps the location alone, as
 * an app that finds the phone only while it's in use, which keeps the
 * geolocation module without its Always and area code
 * (`// angular-lynx:location-always`), Android's area receiver, its location
 * service and iOS's location background mode.
 */
export const VARIANTS: readonly {
  readonly name: string;
  readonly features: NativeFeatures;
  readonly biometrics: boolean;
  readonly filePicker: boolean;
  readonly camera: boolean;
  readonly savePhotos: boolean;
  /** Whether it sets `"wifi": { "join": true }`, and no more of `wifi`. */
  readonly wifiJoin: boolean;
  /**
   * Whether it keeps `permissions.location`, without `locationAlways` or
   * `backgroundLocation`.
   */
  readonly location: boolean;
  readonly plugin?: boolean;
}[] = [
  {
    name: 'no-canvas',
    features: { canvas: false, webgl: false, secureRandom: false },
    biometrics: false,
    filePicker: false,
    camera: false,
    savePhotos: false,
    wifiJoin: false,
    location: false,
    plugin: true,
  },
  {
    name: 'canvas-2d',
    features: { canvas: true, webgl: false, secureRandom: true },
    biometrics: true,
    filePicker: true,
    camera: true,
    savePhotos: true,
    wifiJoin: true,
    location: true,
  },
];

/** The example whose plugin the first variant builds with. */
const PLUGIN_EXAMPLE_DIR = path.join(REPO_ROOT, 'examples/native-plugin');

/**
 * The plugin the first variant builds with: the example's own entry in its
 * angular.json, so the variant registers what the example does.
 */
const PLUGIN_ENTRY = (
  Object.values(readAngularJson(PLUGIN_EXAMPLE_DIR).projects)[0]!.architect
    .build.options['nativePlugins'] as readonly { path: string }[]
)[0]!;

/** The plugin's folder, in the repository's checkout. */
const PLUGIN_DIR = path.join(PLUGIN_EXAMPLE_DIR, PLUGIN_ENTRY.path);

/**
 * A file of the plugin's in the generated project, and the calls in the
 * registration file that register its module and its element: whether
 * they're there shows the plugin was built in, rather than left out by a
 * builder that stopped reading `nativePlugins`.
 */
const PLUGIN_PROBES: Record<
  Platform,
  { file: string; registration: string; calls: readonly string[] }
> = {
  ios: {
    file: 'App/Plugins/greeter/NativeSwitch.swift',
    registration: 'App/AngularLynxPlugins.swift',
    calls: [
      'config.register(GreeterModule.self, withName: "Greeter"',
      'config.registerUI(NativeSwitch.self, withName: "native-switch")',
    ],
  },
  android: {
    file: 'app/src/main/java/plugins/greeter/com/example/greeter/NativeSwitch.kt',
    registration:
      'app/src/main/java/dev/angularlynx/shell/AngularLynxPlugins.kt',
    calls: [
      'builder.registerModule("Greeter", com.example.greeter.GreeterModule::class.java',
      'builder.addBehavior(object : Behavior("native-switch")',
    ],
  },
};

/**
 * A file of each set the builder leaves out, relative to the generated
 * project: whether it's there shows the variant really is the project an app
 * with those features gets, rather than everything compiled again (a features
 * file the builder stopped reading, for instance, gives an app everything).
 */
const PROBES: Record<
  Platform,
  {
    canvas: string;
    webgl: string;
    secureRandom: string;
    biometrics: string;
    filePicker: string;
    camera: string;
    savePhotos: string;
  }
> = {
  ios: {
    canvas: 'App/AngularLynxCanvas2DContext.m',
    webgl: 'App/AngularLynxWebGLContext.m',
    secureRandom: 'App/CryptoModule.swift',
    biometrics: 'App/BiometricsModule.swift',
    filePicker: 'App/FilePickerModule.swift',
    camera: 'App/BarcodeScannerModule.swift',
    savePhotos: 'App/PhotoLibraryModule.swift',
  },
  android: {
    canvas: 'app/src/main/java/dev/angularlynx/shell/Canvas2DContext.kt',
    webgl: 'app/src/main/java/dev/angularlynx/shell/WebGLContext.kt',
    secureRandom: 'app/src/main/java/dev/angularlynx/shell/CryptoModule.kt',
    biometrics: 'app/src/main/java/dev/angularlynx/shell/BiometricsModule.kt',
    filePicker: 'app/src/main/java/dev/angularlynx/shell/FilePickerModule.kt',
    camera: 'app/src/main/java/dev/angularlynx/shell/BarcodeScannerModule.kt',
    savePhotos: 'app/src/main/java/dev/angularlynx/shell/PhotoLibraryModule.kt',
  },
};

/**
 * The store review module, which the variants build without: the E2E app
 * sets angular.json's `storeReview`, which most apps don't, so only these
 * builds show the shells still compile once it and its registration are
 * taken out (issue #931).
 */
const STORE_REVIEW_PROBES: Record<Platform, string> = {
  ios: 'App/StoreReviewModule.swift',
  android: 'app/src/main/java/dev/angularlynx/shell/StoreReviewModule.kt',
};

/**
 * The calendar module, which the variants build without for the same reason
 * (issue #926): on Android, MainActivity's launcher for it goes too.
 */
const CALENDAR_PROBES: Record<Platform, string> = {
  ios: 'App/CalendarModule.swift',
  android: 'app/src/main/java/dev/angularlynx/shell/CalendarModule.kt',
};

/**
 * The share target module, which the variants build without, as most apps
 * are: the E2E app sets angular.json's `shareTarget` (issue #936).
 */
const SHARE_TARGET_PROBES: Record<Platform, string> = {
  ios: 'App/ShareTargetModule.swift',
  android: 'app/src/main/java/dev/angularlynx/shell/ShareTargetModule.kt',
};

/**
 * The iOS shell's Sign in with Apple module, which the variants build
 * without, as most apps are: the E2E app sets angular.json's
 * `signInWithApple` (issue #932).
 */
const APPLE_SIGN_IN_PROBE = 'App/AppleSignInModule.swift';

/**
 * The tracking module, which the variants build without for the same reason
 * (issue #935): on Android, Play's advertising ID library goes too.
 */
const TRACKING_PROBES: Record<Platform, string> = {
  ios: 'App/TrackingModule.swift',
  android: 'app/src/main/java/dev/angularlynx/shell/TrackingModule.kt',
};

/**
 * The NFC module, which the variants build without, as most apps are: the
 * E2E app sets angular.json's `permissions.nfc` (issue #921).
 */
const NFC_PROBES: Record<Platform, string> = {
  ios: 'App/NfcModule.swift',
  android: 'app/src/main/java/dev/angularlynx/shell/NfcModule.kt',
};

/**
 * The module that reads the address book, which the variants build without,
 * as most apps are: the E2E app sets angular.json's `permissions.contacts`
 * (issue #925). The contact picker stays in every build.
 */
const CONTACTS_PROBES: Record<Platform, string> = {
  ios: 'App/ContactsModule.swift',
  android: 'app/src/main/java/dev/angularlynx/shell/ContactsModule.kt',
};

/**
 * The audio recorder's module, which the variants build without, as most
 * apps are: the E2E app sets angular.json's `permissions.microphone` (issue
 * #922).
 */
const AUDIO_RECORDER_PROBES: Record<Platform, string> = {
  ios: 'App/AudioRecorderModule.swift',
  android: 'app/src/main/java/dev/angularlynx/shell/AudioRecorderModule.kt',
};

/**
 * The Wi-Fi module, which a variant keeps only with `wifiJoin`, and then
 * without the lines that read the network (issue #923).
 */
const WIFI_PROBES: Record<Platform, string> = {
  ios: 'App/WifiModule.swift',
  android: 'app/src/main/java/dev/angularlynx/shell/WifiModule.kt',
};

/**
 * The geolocation module, which a variant keeps only with `location`: the
 * E2E app sets angular.json's `permissions.location` (issue #916), which
 * most apps don't.
 */
const GEOLOCATION_PROBES: Record<Platform, string> = {
  ios: 'App/GeolocationModule.swift',
  android: 'app/src/main/java/dev/angularlynx/shell/GeolocationModule.kt',
};

/**
 * What `permissions.locationAlways` and `backgroundLocation` add, which no
 * variant keeps (issue #1007): a call only the Always and area code makes
 * (whose markers it's between), and on Android the area receiver and the
 * location service, and on iOS the location background mode.
 */
const LOCATION_ALWAYS_PROBES: Record<
  Platform,
  {
    readonly call: string;
    readonly files: readonly string[];
    readonly infoPlistText?: string;
  }
> = {
  ios: {
    call: 'requestAlwaysAuthorization()',
    files: [],
    infoPlistText: '<string>location</string>',
  },
  android: {
    call: 'addProximityAlert(',
    files: [
      'app/src/main/java/dev/angularlynx/shell/GeolocationRegionReceiver.kt',
      'app/src/main/java/dev/angularlynx/shell/LocationService.kt',
    ],
  },
};

/**
 * The motion module, which the variants build without, as for
 * STORE_REVIEW_PROBES (issue #920).
 */
const MOTION_PROBES: Record<Platform, string> = {
  ios: 'App/MotionModule.swift',
  android: 'app/src/main/java/dev/angularlynx/shell/MotionModule.kt',
};

/**
 * What `backgroundAudio` adds, which the variants build without, as most
 * apps are: the E2E app sets it (issue #928). The player itself is in every
 * app, so on Android it's the playback service that goes, and on iOS the
 * audio background mode in Info.plist.
 */
const BACKGROUND_AUDIO_PROBES: Record<
  Platform,
  { readonly file: string; readonly text?: string }
> = {
  ios: { file: 'App/Info.plist', text: '<key>UIBackgroundModes</key>' },
  android: {
    file: 'app/src/main/java/dev/angularlynx/shell/AudioPlaybackService.kt',
  },
};

/**
 * Compiles the app's native project once per VARIANTS entry, without
 * running it, with the native builder in `nativeDir`.
 *
 * Unit tests read the generated sources, but only the compiler and the linker
 * see everything a project with code left out still names: while #852 was
 * written, the 2D-only iOS project compiled and then failed to link, since
 * the 2D context called a function defined in the WebGL context's file
 * (#853). Each variant builds from a copy of the app's dist/ whose features
 * file says what the variant uses, so the builder generates the project as it
 * would for an app that uses only that. The bundle still draws on a canvas,
 * which is why nothing runs it.
 */
export const compileFeatureVariants = async ({
  platform,
  appDir,
  nativeDir,
  artifactsDir,
}: {
  platform: Platform;
  appDir: string;
  nativeDir: string;
  artifactsDir: string;
}) => {
  mkdirSync(artifactsDir, { recursive: true });
  const logFile = path.join(artifactsDir, `${platform}-features.log`);
  writeFileSync(logFile, '');
  const log = (message: string) => {
    console.log(message);
    appendFileSync(logFile, `${message}\n`);
  };
  const native = await loadNativePackage(nativeDir);
  const root = mkdtempSync(
    path.join(tmpdir(), 'angular-lynx-e2e-native-features-'),
  );
  const failures: string[] = [];
  try {
    const project = Object.values(readAngularJson(appDir).projects)[0]!;
    const appPermissions =
      (project.architect.build.options['permissions'] as
        | Record<string, string>
        | undefined) ?? {};
    // The folder the builder resolves nativePlugins from, as buildFromBundle
    // gives it.
    const projectRoot = path.join(appDir, project.root ?? '');
    for (const {
      name,
      features,
      biometrics,
      filePicker,
      camera,
      savePhotos,
      wifiJoin,
      location,
      plugin,
    } of VARIANTS) {
      step(`The ${platform} project with ${name}`);
      const variantDir = path.join(root, name);
      const bundleDir = path.join(variantDir, 'dist');
      // The bundle and its assets, without the binaries already built
      // beside them, which copyBundle would skip anyway.
      cpSync(path.join(appDir, 'dist'), bundleDir, {
        recursive: true,
        filter: (source) =>
          !['ios', 'android'].includes(
            path.relative(path.join(appDir, 'dist'), source),
          ),
      });
      writeFileSync(
        path.join(bundleDir, native.NATIVE_FEATURES_FILE),
        `${JSON.stringify(features, null, 2)}\n`,
      );
      // The builder reads the file the same way, so a format it no longer
      // reads fails here rather than compiling everything again unnoticed.
      const read = native.readNativeFeatures(bundleDir);
      if (JSON.stringify(read) !== JSON.stringify(features)) {
        failures.push(
          `${name}: the native builder read ${JSON.stringify(read)} from ${native.NATIVE_FEATURES_FILE}, not ${JSON.stringify(features)}.`,
        );
        continue;
      }
      try {
        const { artifacts, projectDir } = await buildFromBundle({
          native,
          platform,
          appDir,
          bundleDir,
          // A folder per variant, apart from the app's own build, so each
          // generates its own project.
          workDir: path.join(variantDir, 'work'),
          outputDir: path.join(variantDir, 'out'),
          log,
          // Without storeReview, calendar, signInWithApple, tracking, nfc,
          // microphone, contacts, motion, backgroundAudio,
          // backgroundLocation and locationAlways, which the E2E app sets
          // and most apps don't, and the app's permissions without the ones
          // the variant leaves out (location among them). The plugin is
          // relative to the project's root, as angular.json would list it.
          overrides: {
            storeReview: false,
            calendar: false,
            signInWithApple: false,
            shareTarget: false,
            wifi: wifiJoin ? { join: true } : {},
            motion: false,
            backgroundAudio: false,
            backgroundLocation: false,
            permissions: Object.fromEntries(
              Object.entries(appPermissions).filter(
                ([permission]) =>
                  permission !== 'tracking' &&
                  permission !== 'nfc' &&
                  permission !== 'microphone' &&
                  permission !== 'contacts' &&
                  permission !== 'locationAlways' &&
                  (location || permission !== 'location') &&
                  (biometrics || permission !== 'biometrics') &&
                  (camera || permission !== 'camera') &&
                  (savePhotos || permission !== 'savePhotos'),
              ),
            ),
            ...(!filePicker && { filePicker: false }),
            ...(plugin && {
              nativePlugins: [
                {
                  ...PLUGIN_ENTRY,
                  path: path.relative(projectRoot, PLUGIN_DIR),
                },
              ],
            }),
          },
        });
        if (plugin) {
          const { file, registration, calls } = PLUGIN_PROBES[platform];
          if (!existsSync(path.join(projectDir, file))) {
            failures.push(
              `${name}: the generated project lacks ${file}, so the plugin wasn't built in.`,
            );
          }
          // The module's and the element's, each on a line of code: the
          // file's comments mention the plugins too.
          const code = readFileSync(path.join(projectDir, registration), 'utf8')
            .split('\n')
            .filter((line) => !line.trim().startsWith('//'));
          for (const call of calls) {
            if (!code.some((line) => line.includes(call))) {
              failures.push(
                `${name}: ${registration} lacks \`${call}\`, so the plugin isn't registered.`,
              );
            }
          }
        }
        const kept = {
          ...features,
          biometrics,
          filePicker,
          camera,
          savePhotos,
        };
        for (const [feature, file] of Object.entries(PROBES[platform]) as [
          keyof typeof kept,
          string,
        ][]) {
          if (existsSync(path.join(projectDir, file)) !== kept[feature]) {
            failures.push(
              `${name}: the generated project ${kept[feature] ? 'has no' : 'still has'} ${file}, so it isn't the project an app with ${JSON.stringify(kept)} gets.`,
            );
          }
        }
        // Sign in with Apple is iOS's alone: Android has no module to probe.
        // Its entitlement is in Config/App.entitlements, which a variant
        // with wifiJoin has for Hotspot Configuration's.
        const entitlements = path.join(projectDir, 'Config/App.entitlements');
        if (
          platform === 'ios' &&
          (existsSync(path.join(projectDir, APPLE_SIGN_IN_PROBE)) ||
            (existsSync(entitlements) &&
              readFileSync(entitlements, 'utf8').includes('applesignin')))
        ) {
          failures.push(
            `${name}: the generated project still has ${APPLE_SIGN_IN_PROBE} or its entitlement, though the variant builds without signInWithApple.`,
          );
        }
        if (
          existsSync(path.join(projectDir, SHARE_TARGET_PROBES[platform])) ||
          (platform === 'ios' &&
            existsSync(path.join(projectDir, 'ShareExtension')))
        ) {
          failures.push(
            `${name}: the generated project still has ${SHARE_TARGET_PROBES[platform]} or the Share Extension, though the variant builds without shareTarget.`,
          );
        }
        if (existsSync(path.join(projectDir, STORE_REVIEW_PROBES[platform]))) {
          failures.push(
            `${name}: the generated project still has ${STORE_REVIEW_PROBES[platform]}, though the variant builds without storeReview.`,
          );
        }
        if (existsSync(path.join(projectDir, TRACKING_PROBES[platform]))) {
          failures.push(
            `${name}: the generated project still has ${TRACKING_PROBES[platform]}, though the variant builds without permissions.tracking.`,
          );
        }
        const geolocationModule = path.join(
          projectDir,
          GEOLOCATION_PROBES[platform],
        );
        if (existsSync(geolocationModule) !== location) {
          failures.push(
            `${name}: the generated project ${location ? 'has no' : 'still has'} ${GEOLOCATION_PROBES[platform]}, though the variant builds ${location ? 'with' : 'without'} permissions.location.`,
          );
        }
        const always = LOCATION_ALWAYS_PROBES[platform];
        if (
          location &&
          existsSync(geolocationModule) &&
          readFileSync(geolocationModule, 'utf8').includes(always.call)
        ) {
          failures.push(
            `${name}: ${GEOLOCATION_PROBES[platform]} still calls ${always.call}, though the variant builds without permissions.locationAlways.`,
          );
        }
        for (const file of always.files) {
          if (existsSync(path.join(projectDir, file))) {
            failures.push(
              `${name}: the generated project still has ${file}, though the variant builds without permissions.locationAlways and backgroundLocation.`,
            );
          }
        }
        if (
          always.infoPlistText &&
          readFileSync(
            path.join(projectDir, 'App/Info.plist'),
            'utf8',
          ).includes(always.infoPlistText)
        ) {
          failures.push(
            `${name}: App/Info.plist still has the location background mode, though the variant builds without backgroundLocation.`,
          );
        }
        if (existsSync(path.join(projectDir, NFC_PROBES[platform]))) {
          failures.push(
            `${name}: the generated project still has ${NFC_PROBES[platform]}, though the variant builds without permissions.nfc.`,
          );
        }
        if (
          existsSync(path.join(projectDir, AUDIO_RECORDER_PROBES[platform]))
        ) {
          failures.push(
            `${name}: the generated project still has ${AUDIO_RECORDER_PROBES[platform]}, though the variant builds without permissions.microphone.`,
          );
        }
        if (existsSync(path.join(projectDir, CONTACTS_PROBES[platform]))) {
          failures.push(
            `${name}: the generated project still has ${CONTACTS_PROBES[platform]}, though the variant builds without permissions.contacts.`,
          );
        }
        const wifiModule = path.join(projectDir, WIFI_PROBES[platform]);
        if (existsSync(wifiModule) !== wifiJoin) {
          failures.push(
            `${name}: the generated project ${wifiJoin ? 'has no' : 'still has'} ${WIFI_PROBES[platform]}, though the variant builds ${wifiJoin ? 'with' : 'without'} wifi.`,
          );
        } else if (
          wifiJoin &&
          // A marker line, not the doc comment that names it.
          /^\s*\/\/ angular-lynx:wifi-read$/m.test(
            readFileSync(wifiModule, 'utf8'),
          )
        ) {
          failures.push(
            `${name}: ${WIFI_PROBES[platform]} still has the lines that read the network, though the variant builds without wifi.readCurrentNetwork.`,
          );
        }
        if (existsSync(path.join(projectDir, CALENDAR_PROBES[platform]))) {
          failures.push(
            `${name}: the generated project still has ${CALENDAR_PROBES[platform]}, though the variant builds without calendar.`,
          );
        }
        if (existsSync(path.join(projectDir, MOTION_PROBES[platform]))) {
          failures.push(
            `${name}: the generated project still has ${MOTION_PROBES[platform]}, though the variant builds without motion.`,
          );
        }
        const backgroundAudio = BACKGROUND_AUDIO_PROBES[platform];
        const backgroundAudioFile = path.join(projectDir, backgroundAudio.file);
        if (
          backgroundAudio.text === undefined
            ? existsSync(backgroundAudioFile)
            : readFileSync(backgroundAudioFile, 'utf8').includes(
                backgroundAudio.text,
              )
        ) {
          failures.push(
            `${name}: the generated project still has ${backgroundAudio.text ?? backgroundAudio.file}${backgroundAudio.text ? ` in ${backgroundAudio.file}` : ''}, though the variant builds without backgroundAudio.`,
          );
        }
        check(
          artifacts.length > 0,
          `${name}: the build wrote no app to ${path.join(variantDir, 'out')}.`,
        );
        for (const artifact of artifacts) {
          log(`  ✓ ${name}: ${path.basename(artifact)}`);
        }
      } catch (error) {
        // The builder's error names its log, which is under `root`: keep
        // the build's own log with the artifacts.
        const buildLog = path.join(variantDir, 'work/logs', `${platform}.log`);
        if (existsSync(buildLog)) {
          cpSync(
            buildLog,
            path.join(artifactsDir, `${platform}-${name}-build.log`),
          );
        }
        failures.push(`${name}: ${(error as Error).message}`);
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  check(
    failures.length === 0,
    `The ${platform} projects with code left out failed to build:\n  - ${failures.join('\n  - ')}\nThe build logs are in ${artifactsDir}.`,
  );
  console.log(
    `✓ The ${platform} projects build with ${VARIANTS.map(({ name }) => name).join(' and ')}`,
  );
};

/**
 *   node packages/e2e/src/native/compile-features.ts --platform ios \
 *     --app <app> --native <unpacked @blotch/angular-lynx-native>
 *
 * `--app` is a built app's folder, with its bundle in dist/ (node_modules
 * isn't needed), as CI's build-app job exports it.
 */
if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      platform: { type: 'string' },
      app: { type: 'string' },
      native: { type: 'string' },
      'artifacts-dir': { type: 'string' },
    },
  });
  try {
    check(
      values.platform === 'ios' || values.platform === 'android',
      '--platform must be ios or android',
    );
    check(values.app, '--app must point at the built app');
    check(
      values.native,
      '--native must point at an unpacked or installed @blotch/angular-lynx-native',
    );
    await compileFeatureVariants({
      platform: values.platform,
      appDir: path.resolve(values.app),
      nativeDir: path.resolve(values.native),
      artifactsDir: path.resolve(
        values['artifacts-dir'] ??
          path.join(import.meta.dirname, '../../artifacts'),
      ),
    });
  } catch (error) {
    console.error(
      `\n✗ ${error instanceof CheckError ? error.message : (error as Error).stack}`,
    );
    process.exit(1);
  }
}
