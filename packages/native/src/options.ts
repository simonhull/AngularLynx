/**
 * The app identity and native settings a project declares in angular.json, as
 * options of the `@blotch/angular-lynx-build:application` builder.
 *
 * The options are flat on purpose. Angular merges a `configurations` entry
 * into the base options one key deep, so a nested `app: { id }` override in a
 * "staging" configuration would drop every other `app` field. With flat keys,
 * `"staging": { "appId": "com.example.app.staging" }` changes only the ID.
 * The `ios` and `android` objects are still replaced as a whole when a
 * configuration sets them.
 */
export type NativeAppOptions = {
  /** The name under the icon. Defaults to the project name. */
  readonly appName?: string;
  /** iOS bundle ID and Android applicationId, e.g. `com.example.myapp`. */
  readonly appId?: string;
  /** The user-facing version (CFBundleShortVersionString / versionName). */
  readonly version?: string;
  /** The store build number (CFBundleVersion / versionCode). */
  readonly buildNumber?: number;
  readonly orientation?: Orientation;
  /**
   * Whether the page fills the screen, under the status bar and the home
   * indicator, with CSS `env(safe-area-inset-*)` carrying the insets, as
   * Safari does for a page with `viewport-fit=cover`. Defaults to true; false
   * lays the page out inside the safe area, with `env()` at 0.
   */
  readonly edgeToEdge?: boolean;
  /**
   * Whether the app's text follows the phone's text size: iOS's Dynamic Type
   * and Android's font size. The page's root font size grows by the user's
   * scale, so every size in `rem` grows with it (a size in `px` doesn't), and
   * `LynxAccessibilitySettings.textScale()` reads it. On by default; `false`
   * keeps the text at its default size, and `{ "max": 1.6 }` stops it
   * growing past 1.6 times that, for a layout that can't take more.
   */
  readonly textScaling?: boolean | TextScaling;
  /** Each permission the app uses, with the reason shown to the user. */
  readonly permissions?: Partial<Record<Permission, string>>;
  /**
   * Whether the app lets the person pick documents and save files with the
   * runtime's `LynxFilePicker`: `UIDocumentPickerViewController` on iOS, and
   * the system's document picker and save screen on Android. Neither needs a
   * permission. Off by default, which leaves the native module out of both
   * apps.
   */
  readonly filePicker?: boolean;
  /**
   * Whether the iOS Files app lists the app's Documents folder, under On My
   * iPhone (Info.plist's `UIFileSharingEnabled` and
   * `LSSupportsOpeningDocumentsInPlace`), so the person can save a file
   * there with `LynxFilePicker.save()` and pick it again later. Off by
   * default. Android has no equivalent: its document picker already shows
   * Downloads.
   */
  readonly fileSharing?: boolean;
  /**
   * Whether the app asks for a rating in the app with the runtime's
   * `LynxStoreReview`: StoreKit's review prompt on iOS, and Google Play's
   * In-App Review API on Android. Off by default, which leaves the native
   * module out of both apps, and Play's review library out of the Android
   * one.
   */
  readonly storeReview?: boolean;
  /**
   * Whether the app adds events to the person's calendar with the runtime's
   * `LynxCalendar`, through the system's own event editor: EventKitUI's on
   * iOS 17 and later, and the calendar app's on Android. Neither needs a
   * calendar permission. Off by default, which leaves the native module out
   * of both apps.
   */
  readonly calendar?: boolean;
  /**
   * Whether the app offers Sign in with Apple's native sheet with the
   * runtime's `LynxAppleSignIn` (`ASAuthorizationAppleIDProvider`). iOS only:
   * Android has no native sheet, and signs in with Apple's web flow through
   * `LynxWebAuthSession`. Off by default, which leaves the native module and
   * the `com.apple.developer.applesignin` entitlement out of the app: a free
   * Personal Team can't sign that entitlement.
   */
  readonly signInWithApple?: boolean;
  /**
   * Puts the app in other apps' share sheets for the types it lists, e.g.
   * `{ "mimeTypes": ["text/plain", "text/uri-list", "image/*"] }`, so the
   * runtime's `LynxShareTarget` receives what the person shares to it: an
   * `ACTION_SEND` intent filter on Android, and a Share Extension on iOS,
   * which hands the share to the app through an App Group. Off by default,
   * which leaves the native module, the extension and the App Groups
   * entitlement out of both apps: a free Personal Team can't sign App
   * Groups.
   */
  readonly shareTarget?: ShareTargetOptions | false;
  /**
   * Whether the app reads the phone's Wi-Fi network and joins others with
   * the runtime's `LynxWifi` (see {@link WifiOptions}). Off by default, which
   * leaves the native module, its entitlements and its manifest permissions
   * out of both apps.
   */
  readonly wifi?: WifiOptions;
  /**
   * Whether the app reads the phone's motion sensors and compass, and hears
   * it shaken, with the runtime's `LynxMotion`: Core Motion and
   * `CLLocationManager`'s heading on iOS, and `SensorManager` on Android.
   * None of them needs a permission. Off by default, which leaves the native
   * module out of both apps.
   */
  readonly motion?: boolean;
  /**
   * Whether `LynxAudioPlayer` plays on with the app in the background and the
   * phone locked: iOS's `audio` background mode (Info.plist's
   * `UIBackgroundModes`), and on Android a Media3 `MediaSessionService` of
   * the `mediaPlayback` foreground service type, with `FOREGROUND_SERVICE`,
   * `FOREGROUND_SERVICE_MEDIA_PLAYBACK` and `WAKE_LOCK`, whose notification
   * holds the controls. Off by default: the player still plays while the
   * app is on the screen, and pauses when it leaves. App Review rejects an
   * app with the `audio` mode that plays nothing in the background
   * (guideline 2.5.4), and Google Play asks what the foreground service is
   * for, so it's only for an app that's listened to with the screen off.
   */
  readonly backgroundAudio?: boolean;
  /**
   * Whether `LynxGeolocation.watchPosition({ background: true })` goes on
   * finding the phone with the app in the background and the phone locked,
   * as a run or a delivery is followed: iOS's `location` background mode
   * (Info.plist's `UIBackgroundModes`), and on Android a foreground service
   * of the `location` type, with `FOREGROUND_SERVICE` and
   * `FOREGROUND_SERVICE_LOCATION`, whose notification shows while the watch
   * runs. Needs `permissions.location`, and only the "while using the app"
   * permission it asks for: a watch the app starts on the screen carries on
   * when it leaves. Off by default. App Review rejects an app with the
   * `location` mode that has no use for it (guideline 2.5.4), and Google
   * Play asks what the foreground service is for.
   */
  readonly backgroundLocation?: boolean;
  /** Custom URL schemes that open the app, e.g. `["myapp"]`. */
  readonly deepLinkSchemes?: readonly string[];
  /**
   * The app's own websites, whose https links open the app rather than the
   * browser, e.g. `["example.com", "*.example.com"]`: Universal Links on iOS
   * (the Associated Domains entitlement) and App Links on Android (a
   * verified intent filter). Each site has to serve the file that names the
   * app, which the build writes beside the app (see `appLinkFiles`).
   */
  readonly appLinkDomains?: readonly string[];
  /**
   * Other apps' URL schemes `LynxLinking.canOpenURL()` can ask about, e.g.
   * `["whatsapp", "instagram"]`. iOS answers only for the schemes in
   * Info.plist's LSApplicationQueriesSchemes, and Android 11 and later only
   * for the apps the manifest's `<queries>` asks about. `http`, `https`,
   * `mailto`, `tel` and `sms` are always there.
   */
  readonly canOpenURLSchemes?: readonly string[];
  /**
   * Things the app does that the phone offers outside it (see
   * {@link AppShortcut}): on iOS through Siri, Spotlight and the Shortcuts
   * app, and on Android in the menu a long press on the app's icon opens.
   * The app hears each one through the runtime's `LynxShortcuts`.
   */
  readonly shortcuts?: readonly AppShortcut[];
  /**
   * A 1024×1024 PNG without transparency, relative to the project root. iOS
   * uses it as it is. Android gets it resized for each screen density, round
   * for the launchers that want a round icon, and as an adaptive icon (see
   * {@link AndroidOptions.adaptiveIcon}).
   */
  readonly icon?: string;
  /**
   * What the phone shows from the tap on the app's icon until the app's
   * first screen is drawn (see {@link SplashOptions}).
   */
  readonly splash?: SplashOptions;
  /**
   * The app's native plugins: each a folder, relative to the project root, of
   * the Swift and Kotlin it adds to the generated projects, and the modules
   * and elements to register from them (see plugins.ts).
   */
  readonly nativePlugins?: readonly NativePluginOptions[];
  readonly ios?: IosOptions;
  readonly android?: AndroidOptions;
};

/**
 * One of angular.json's `nativePlugins`: a folder of the app's own Swift and
 * Kotlin, and what each platform registers from it. In angular.json, beside
 * the app's other options, as Angular's `assets` and `fileReplacements` take
 * objects: the builder's schema checks it and editors complete it, and
 * `configurations` override it as they do any option.
 *
 * Each platform's keys are those of Lynx Autolink's `lynx.lib.json`
 * (`platforms.ios.sourceDir`, `platforms.android.packageName` and
 * `sourceDir`), so the same keys mean the same things, plus `modules` and
 * `elements`, which name the classes to register: Autolink finds them from
 * markers in the sources (`@LynxNativeModule`, `@LynxElement`), which Swift
 * can't carry. A plugin isn't an Autolink library, so it has no
 * `lynx.lib.json` of its own: its sources are compiled into the app, with no
 * `build.gradle` or podspec, which Lynx's Autolink tools require of a folder
 * with one.
 */
export type NativePluginOptions = {
  /** The plugin's folder, relative to the project root: `native/greeter`. */
  readonly path: string;
  readonly ios?: NativePluginPlatform;
  readonly android?: NativePluginPlatform & {
    /**
     * The Java package the plugin's classes are in, as Autolink's
     * `packageName`. A class named without one is in this package.
     */
    readonly packageName?: string;
    /**
     * The plugin's Android resources (`values/`, `values-night/`,
     * `drawable/`, `font/`, …), relative to the plugin's folder, as a
     * module's `src/main/res` is laid out. Defaults to `res` in the source
     * folder when that folder is there. Autolink has no key for it: an
     * Autolink library is a Gradle module with resources of its own.
     */
    readonly resDir?: string;
  };
};

/** One platform's half of a native plugin. */
export type NativePluginPlatform = {
  /**
   * The folder of source files, relative to the plugin's folder, copied into
   * the generated project: Swift on iOS, Kotlin and Java on Android. Defaults
   * to `ios` or `android`, as Autolink's does, when that folder is there.
   */
  readonly sourceDir?: string;
  /**
   * Each native module, as the name the app's code calls it by
   * (`getNativeModule('<name>')`) to its class.
   */
  readonly modules?: Readonly<Record<string, string>>;
  /**
   * Each native element, as the tag templates use (with a hyphen, as a
   * custom element's) to its `LynxUI` class.
   */
  readonly elements?: Readonly<Record<string, string>>;
};

/**
 * The launch screen: an image centered on a color, from the tap on the app's
 * icon until the app hides it (the runtime's `provideSplashScreen()`), or
 * until Angular first draws, without that.
 *
 * iOS shows it as the launch screen (`UILaunchScreen`), and the shell keeps a
 * copy of it over the app until then. Android shows it as the splash screen,
 * through AndroidX's `core-splashscreen`, which gives Android 7 to 11 the
 * same splash as 12 and later.
 */
export type SplashOptions = {
  /**
   * A PNG with transparency, relative to the project root, drawn centered.
   * Without one, iOS shows the color alone, and Android the launcher icon,
   * as Android 12 does by default.
   */
  readonly image?: string;
  /**
   * The image's width on screen, in points and dp; its height follows from
   * its shape. Needed with `image`. Give the PNG at least three times this
   * many pixels across, for the sharpest iPhones.
   *
   * Android shows a splash image inside a circle 192 dp across, so an image
   * whose corners reach past it is drawn smaller there, with a build warning.
   */
  readonly imageWidth?: number;
  /**
   * The color behind the image, which the shells also paint behind the app
   * (`#RRGGBB` or `#RGB`). Defaults to white, and on Android, to black in
   * dark mode.
   */
  readonly backgroundColor?: string;
  /** The image and the color in dark mode. Each defaults to the light one. */
  readonly dark?: {
    readonly image?: string;
    readonly backgroundColor?: string;
  };
};

/** The splash's image and color in one appearance, light or dark. */
export type SplashAppearance = {
  readonly image?: string;
  /** Undefined keeps the shell's own color. */
  readonly backgroundColor?: string;
};

/** {@link SplashOptions} checked, with the dark values filled in. */
export type ResolvedSplash = {
  /** Set when either appearance has an image. */
  readonly imageWidth?: number;
  readonly light: SplashAppearance;
  readonly dark: SplashAppearance;
};

export type Orientation = 'portrait' | 'landscape' | 'all';

/**
 * One thing the app does, which the person can ask for without opening the
 * app first.
 *
 * iOS makes it an App Shortcut (an App Intent the shell declares): Siri runs
 * it when it hears one of its `phrases`, and it's listed in Spotlight and in
 * the Shortcuts app, where it can go on the Action button or in an
 * automation. Android lists it in the menu a long press on the app's icon
 * opens. Either way the app comes to the front, the router goes to `route`
 * when there is one, and `LynxShortcuts` calls the handlers the app
 * registered for `id`.
 */
export type AppShortcut = {
  /**
   * What the app's code knows the shortcut by: `LynxShortcuts.on(id, …)`.
   * Letters, digits, hyphens and underscores, starting with a letter. Keep
   * it once the app is released: the shortcuts people saved are stored
   * under it.
   */
  readonly id: string;
  /** The name the phone lists it under, such as "Refresh". */
  readonly title: string;
  /**
   * What the person says to Siri. Each one names the app with `{appName}`,
   * which Siri requires: `"Refresh {appName}"`. Defaults to the title and the
   * app's name, `"<title> in {appName}"`. iOS only.
   */
  readonly phrases?: readonly string[];
  /**
   * The path the router navigates to when the shortcut runs, such as
   * `/photos`. Without one, the app stays where it is.
   */
  readonly route?: string;
  /**
   * The SF Symbol iOS draws beside it, such as `arrow.clockwise`. iOS only.
   */
  readonly symbol?: string;
};

/** An {@link AppShortcut} with its default phrase. */
export type ResolvedShortcut = {
  readonly id: string;
  readonly title: string;
  /** Each holds {@link APP_NAME_PLACEHOLDER} once or more. */
  readonly phrases: readonly string[];
  readonly route?: string;
  readonly symbol?: string;
};

/** Where a shortcut's phrase names the app. */
export const APP_NAME_PLACEHOLDER = '{appName}';

export type Permission =
  | 'camera'
  | 'microphone'
  | 'location'
  | 'locationAlways'
  | 'photos'
  | 'savePhotos'
  | 'contacts'
  | 'notifications'
  | 'localNetwork'
  | 'biometrics'
  | 'bluetooth'
  | 'tracking'
  | 'nfc';

/**
 * How the `.ipa` is signed, as Xcode's export methods name it:
 * `app-store-connect` for App Store Connect and TestFlight, and
 * `release-testing` (ad hoc) for the iPhones registered to the team, which
 * install it from Finder or Apple Configurator.
 */
export type IosExportMethod = 'app-store-connect' | 'release-testing';

export const IOS_EXPORT_METHODS: readonly IosExportMethod[] = [
  'app-store-connect',
  'release-testing',
];

export type IosOptions = {
  /**
   * The Apple Developer team that signs the app. On its own, it signs the
   * development builds `--run --device <iPhone>` installs, with the Apple ID
   * signed in to Xcode; a free Apple ID's Personal Team works for those.
   */
  readonly teamId?: string;
  /**
   * Builds an `.ipa` signed this way. Defaults to `app-store-connect` once
   * `signing` is set; without `signing`, the Apple ID signed in to Xcode
   * signs it.
   */
  readonly export?: IosExportMethod;
  /**
   * Headless signing with an App Store Connect API key. Each field names the
   * environment variable that holds the value, so no secret is ever written
   * to angular.json.
   */
  readonly signing?: {
    readonly keyIdEnv?: string;
    readonly issuerIdEnv?: string;
    readonly keyPathEnv?: string;
  };
};

export type AndroidOptions = {
  /**
   * The upload key for Google Play. The `*Env` fields name environment
   * variables, so no secret is ever written to angular.json. A release
   * build signed with it holds only the ARM ABIs, which pass Play's 16 KB
   * page-size check; the Android shell template's README says why.
   */
  readonly signing?: {
    readonly storeFileEnv?: string;
    readonly storePasswordEnv?: string;
    readonly keyAlias?: string;
    readonly keyPasswordEnv?: string;
  };
  /**
   * The two layers of the adaptive icon Android 8 and later show. The
   * launcher masks it to its own shape and moves the layers apart as the
   * icon is touched. Without it, the adaptive icon is `icon` alone, as the
   * background layer, scaled so the masked shape shows all of it.
   */
  readonly adaptiveIcon?: AdaptiveIcon;
};

export type AdaptiveIcon = {
  /**
   * A 1024×1024 PNG with transparency, relative to the project root. The
   * launcher's mask crops its edges: keep what matters inside the middle 66
   * of its 108 dp, about 626 px of the 1024.
   */
  readonly foreground?: string;
  /** A color (`#RRGGBB` or `#RGB`), or a 1024×1024 PNG like `foreground`. */
  readonly background?: string;
};

/**
 * {@link NativeAppOptions.wifi}: which of `LynxWifi`'s parts the app uses.
 * Each adds an iOS capability, which a free Personal Team can't sign, so the
 * app asks only for the parts it calls.
 */
export type WifiOptions = {
  /**
   * `join()` and `leave()`: the Hotspot Configuration entitlement
   * (`NEHotspotConfigurationManager`) on iOS, and `CHANGE_WIFI_STATE` and
   * `CHANGE_NETWORK_STATE` on Android.
   */
  readonly join?: boolean;
  /**
   * `currentNetwork()`: the Access Wi-Fi Information entitlement
   * (`NEHotspotNetwork`) on iOS, and `ACCESS_WIFI_STATE` on Android. Both
   * platforms also need the person's location to give the network's name,
   * so it needs `permissions.location`, whose reason iOS shows.
   */
  readonly readCurrentNetwork?: boolean;
};

/** {@link NativeAppOptions.wifi} with its defaults applied. */
export type ResolvedWifi = {
  readonly join: boolean;
  readonly readCurrentNetwork: boolean;
};

/** {@link NativeAppOptions.textScaling} as an object. */
export type TextScaling = {
  /**
   * The largest scale the app's text takes, such as 1.6: at a larger text
   * size it stays 1.6 times its default size. At least 1. Without it, the
   * text follows the phone's largest sizes (about 3.1 on iOS, 2 on Android).
   */
  readonly max?: number;
};

/** {@link NativeAppOptions.textScaling} with its default applied. */
export type ResolvedTextScaling = {
  readonly enabled: boolean;
  /** The cap, or undefined for none. */
  readonly max?: number;
};

/** angular.json's `shareTarget`. */
export type ShareTargetOptions = {
  /**
   * The MIME types the app receives, such as `text/plain` for text,
   * `text/uri-list` for links, `image/*` for photos or `application/pdf`.
   */
  readonly mimeTypes: readonly string[];
};

/** {@link ShareTargetOptions}, checked, with each type in lowercase once. */
export type ResolvedShareTarget = {
  readonly mimeTypes: readonly string[];
};

/** {@link NativeAppOptions} with every default applied and every value checked. */
export type ResolvedApp = {
  readonly name: string;
  readonly id: string;
  readonly version: string;
  readonly buildNumber: number;
  readonly orientation: Orientation;
  readonly edgeToEdge: boolean;
  readonly textScaling: ResolvedTextScaling;
  readonly permissions: Partial<Record<Permission, string>>;
  readonly filePicker: boolean;
  readonly fileSharing: boolean;
  readonly storeReview: boolean;
  readonly calendar: boolean;
  readonly signInWithApple: boolean;
  /** {@link NativeAppOptions.shareTarget}, or undefined when it's off. */
  readonly shareTarget: ResolvedShareTarget | undefined;
  readonly wifi: ResolvedWifi;
  readonly motion: boolean;
  readonly backgroundAudio: boolean;
  readonly backgroundLocation: boolean;
  readonly deepLinkSchemes: readonly string[];
  /** {@link NativeAppOptions.appLinkDomains} in lowercase, each once. */
  readonly appLinkDomains: readonly string[];
  /**
   * {@link NativeAppOptions.canOpenURLSchemes} after
   * {@link ALWAYS_QUERIED_SCHEMES}, in lowercase, each once.
   */
  readonly canOpenURLSchemes: readonly string[];
  readonly shortcuts: readonly ResolvedShortcut[];
  readonly icon?: string;
  readonly splash: ResolvedSplash;
  /** `MyApp`: the iOS product (and so .app/.ipa) name. */
  readonly productName: string;
  /**
   * {@link NativeAppOptions.nativePlugins}, as listed: compact() would drop
   * a platform given as `{}`, which takes its source folder by the default,
   * where one left out adds nothing.
   */
  readonly nativePlugins: readonly NativePluginOptions[];
  /** `my-app`: the base name of Android artifacts. */
  readonly artifactName: string;
  readonly ios: IosOptions;
  readonly android: AndroidOptions;
};

export class NativeConfigError extends Error {}

/**
 * Letters and digits in dot-separated segments that each start with a letter:
 * the intersection of what iOS (no underscores) and Android (no hyphens)
 * accept, so one ID works on both.
 */
const APP_ID = /^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9]*)+$/;
/** Up to three period-separated integers, as App Store Connect requires. */
const VERSION = /^\d+(\.\d+){0,2}$/;
const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*$/;
/**
 * A host name of two labels or more, optionally after `*.` for its
 * subdomains, as both the `applinks:` entitlement and an intent filter's
 * `android:host` take it. No scheme, port or path: iOS takes a port only in
 * its developer mode, and the site's file chooses the paths.
 */
const APP_LINK_DOMAIN =
  /^(\*\.)?([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]([a-z0-9-]*[a-z0-9])?$/;
/**
 * The colors both CSS and Android resources read the same way. Android also
 * takes `#ARGB` and `#AARRGGBB`, but CSS reads 4 and 8 digits with the alpha
 * last, and an adaptive icon's background should be opaque anyway.
 */
export const ICON_BACKGROUND_COLOR = /^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/;
/** Google Play's maximum versionCode. */
const MAX_BUILD_NUMBER = 2_100_000_000;
/**
 * The schemes `LynxLinking.canOpenURL()` can always ask about: the web, mail,
 * the phone and messages, which most apps link to.
 */
export const ALWAYS_QUERIED_SCHEMES: readonly string[] = [
  'http',
  'https',
  'mailto',
  'tel',
  'sms',
];
/** The most schemes iOS reads from LSApplicationQueriesSchemes. */
const MAX_QUERIED_SCHEMES = 50;
const SHORTCUT_ID = /^[A-Za-z][A-Za-z0-9_-]*$/;
/** SF Symbols are named in dot-separated words: `arrow.clockwise`. */
const SF_SYMBOL = /^[A-Za-z0-9]+(\.[A-Za-z0-9]+)*$/;
/**
 * The most App Shortcuts iOS takes from one app. Android's launchers show
 * about four, the first ones listed.
 */
const MAX_SHORTCUTS = 10;
/**
 * Whether the text has a line break or another control character, which
 * neither a Swift string literal nor an Android string resource takes as it
 * is. Checked by code point: a regular expression for them would hold the
 * control characters themselves.
 */
const hasControlCharacter = (text: string): boolean =>
  [...text].some((character) => {
    const code = character.codePointAt(0)!;
    return code < 0x20 || code === 0x7f || code === 0x2028 || code === 0x2029;
  });
const PERMISSIONS: readonly Permission[] = [
  'camera',
  'microphone',
  'location',
  'locationAlways',
  'photos',
  'savePhotos',
  'contacts',
  'notifications',
  'localNetwork',
  'biometrics',
  'bluetooth',
  'tracking',
  'nfc',
];

/** A `nativePlugins` entry, for messages. */
const PLUGIN_EXAMPLE =
  '{ "path": "native/greeter", "ios": { "modules": { "Greeter": "GreeterModule" } } }';

/**
 * Applies defaults and validates the options, so the generators never see a
 * value that would produce a project Xcode or Gradle rejects later with a
 * less helpful message.
 */
export const resolveAppOptions = (
  rawOptions: NativeAppOptions,
  defaults: { readonly projectName: string; readonly packageVersion?: string },
): ResolvedApp => {
  const options = (compact(rawOptions) ?? {}) as NativeAppOptions;
  const name = (options.appName ?? defaults.projectName).trim();
  if (!name) {
    throw new NativeConfigError('appName must not be empty.');
  }

  const id =
    options.appId ?? `com.example.${toIdSegment(defaults.projectName)}`;
  if (!APP_ID.test(id)) {
    throw new NativeConfigError(
      `appId "${id}" is not valid. Use letters and digits in at least two dot-separated parts, each starting with a letter (e.g. com.example.myapp). iOS rejects underscores and Android rejects hyphens.`,
    );
  }

  const packageVersion =
    defaults.packageVersion && VERSION.test(defaults.packageVersion)
      ? defaults.packageVersion
      : undefined;
  // `ng new` sets 0.0.0, which App Store Connect rejects.
  const version =
    options.version ??
    (packageVersion && packageVersion !== '0.0.0' ? packageVersion : '1.0.0');
  if (!VERSION.test(version)) {
    throw new NativeConfigError(
      `version "${version}" is not valid. Use up to three period-separated numbers, e.g. 1.2.0.`,
    );
  }

  const buildNumber = options.buildNumber ?? 1;
  if (
    !Number.isInteger(buildNumber) ||
    buildNumber < 1 ||
    buildNumber > MAX_BUILD_NUMBER
  ) {
    throw new NativeConfigError(
      `buildNumber ${buildNumber} is not valid. Use a whole number from 1 to ${MAX_BUILD_NUMBER}.`,
    );
  }

  const permissions = options.permissions ?? {};
  for (const [permission, reason] of Object.entries(permissions)) {
    if (!PERMISSIONS.includes(permission as Permission)) {
      throw new NativeConfigError(
        `Unknown permission "${permission}". Supported: ${PERMISSIONS.join(', ')}.`,
      );
    }
    if (typeof reason !== 'string' || !reason.trim()) {
      throw new NativeConfigError(
        `permissions.${permission} needs the reason shown to the user, e.g. "Scan receipts".`,
      );
    }
  }

  // Checked here because the generators keep the module, or the Info.plist
  // keys, for any truthy value, so a string such as "false" would quietly
  // ship them.
  // The switches are read from the options as given: compact() drops an
  // empty object, which would then pass as false rather than be rejected.
  const filePicker = resolveSwitch(
    'filePicker',
    rawOptions.filePicker,
    'to let the person pick and save files with LynxFilePicker',
  );
  const fileSharing = resolveSwitch(
    'fileSharing',
    rawOptions.fileSharing,
    "to list the app's Documents folder in the iOS Files app",
  );

  // Checked here because the generators keep the module for any truthy
  // value, so a string such as "false" would quietly ship it. Read from the
  // options as given: compact() drops an empty object, which would then
  // pass as false rather than be rejected.
  const storeReview = rawOptions.storeReview ?? false;
  if (typeof storeReview !== 'boolean') {
    throw new NativeConfigError(
      `storeReview ${JSON.stringify(storeReview)} is not valid. Use true to ask for ratings in the app with LynxStoreReview, or false.`,
    );
  }

  // Checked for the same reason as filePicker.
  const calendar = resolveSwitch(
    'calendar',
    rawOptions.calendar,
    'to add events to the calendar with LynxCalendar',
  );

  // An entitlement too, so a string such as "false" would also make a
  // Personal Team's signing fail.
  const signInWithApple = resolveSwitch(
    'signInWithApple',
    rawOptions.signInWithApple,
    "to offer Sign in with Apple's native sheet with LynxAppleSignIn",
  );

  const wifi = resolveWifi(options.wifi, permissions);
  // As for calendar.
  const motion = resolveSwitch(
    'motion',
    rawOptions.motion,
    'to read the motion sensors and compass with LynxMotion',
  );
  // As for calendar: a string such as "false" would otherwise turn on a
  // background mode App Review asks about.
  const backgroundAudio = resolveSwitch(
    'backgroundAudio',
    rawOptions.backgroundAudio,
    "to play LynxAudioPlayer's tracks on in the background and with the phone locked",
  );
  // As for backgroundAudio.
  const backgroundLocation = resolveSwitch(
    'backgroundLocation',
    rawOptions.backgroundLocation,
    "to follow the phone with LynxGeolocation's watches in the background",
  );
  // Both find the phone through LynxGeolocation, whose module only
  // `permissions.location` keeps. iOS needs its reason too: it shows the
  // "while using the app" prompt before any Always one, and lists no Always
  // choice without NSLocationWhenInUseUsageDescription.
  if (backgroundLocation && !permissions.location) {
    throw new NativeConfigError(
      'backgroundLocation needs permissions.location too: a watch that goes on in the background is a LynxGeolocation watch, which asks for the location while the app is in use. Add the reason iOS shows, e.g. "permissions": { "location": "Follows your run on the map" }.',
    );
  }
  if (permissions.locationAlways && !permissions.location) {
    throw new NativeConfigError(
      'permissions.locationAlways needs permissions.location too: iOS asks for the location while the app is in use before it offers "Always", with that reason. Add it, e.g. "permissions": { "location": "Shows the shops near you", "locationAlways": "Tells you when you reach a shop" }.',
    );
  }

  const deepLinkSchemes = options.deepLinkSchemes ?? [];
  for (const scheme of deepLinkSchemes) {
    if (!SCHEME.test(scheme)) {
      throw new NativeConfigError(
        `deepLinkSchemes entry "${scheme}" is not a valid URL scheme.`,
      );
    }
  }

  // Host names are case-insensitive, so "Example.com" and "example.com" are
  // one.
  const appLinkDomains = [
    ...new Set(
      (options.appLinkDomains ?? []).map((domain) => domain.toLowerCase()),
    ),
  ];
  for (const domain of appLinkDomains) {
    if (!APP_LINK_DOMAIN.test(domain)) {
      throw new NativeConfigError(
        `appLinkDomains entry "${domain}" is not a domain. Give the host name alone, without https:// or a path, e.g. "example.com", or "*.example.com" for its subdomains.`,
      );
    }
  }

  const userQueriedSchemes = options.canOpenURLSchemes ?? [];
  for (const scheme of userQueriedSchemes) {
    if (!SCHEME.test(scheme)) {
      throw new NativeConfigError(
        `canOpenURLSchemes entry "${scheme}" is not a valid URL scheme. Give the scheme alone, without "://", e.g. "whatsapp".`,
      );
    }
  }
  // Schemes are case-insensitive, so "WhatsApp" and "whatsapp" are one.
  const canOpenURLSchemes = [
    ...new Set(
      [...ALWAYS_QUERIED_SCHEMES, ...userQueriedSchemes].map((scheme) =>
        scheme.toLowerCase(),
      ),
    ),
  ];
  if (canOpenURLSchemes.length > MAX_QUERIED_SCHEMES) {
    throw new NativeConfigError(
      `canOpenURLSchemes lists ${canOpenURLSchemes.length} schemes with the ${ALWAYS_QUERIED_SCHEMES.length} always there (${ALWAYS_QUERIED_SCHEMES.join(', ')}). iOS reads no more than ${MAX_QUERIED_SCHEMES}.`,
    );
  }

  const textScaling = resolveTextScaling(options.textScaling);
  const shortcuts = resolveShortcuts(options.shortcuts ?? []);
  const splash = resolveSplash(options.splash ?? {});

  const android = options.android ?? {};
  if (android.adaptiveIcon) {
    const { foreground, background } = android.adaptiveIcon;
    if (!foreground || !background) {
      throw new NativeConfigError(
        'android.adaptiveIcon needs both a foreground (a PNG) and a background (a color like "#111111", or a PNG).',
      );
    }
    if (
      !ICON_BACKGROUND_COLOR.test(background) &&
      !background.toLowerCase().endsWith('.png')
    ) {
      throw new NativeConfigError(
        `android.adaptiveIcon.background "${background}" is neither a color (#RRGGBB or #RGB) nor a PNG file.`,
      );
    }
    // Android 7, and launchers that ignore adaptive icons, still show the
    // flat icon made from \`icon\`.
    if (!options.icon) {
      throw new NativeConfigError(
        'android.adaptiveIcon needs icon too: Android 7 shows the flat icon made from it.',
      );
    }
  }

  const exportMethod = options.ios?.export;
  if (
    exportMethod !== undefined &&
    !IOS_EXPORT_METHODS.includes(exportMethod)
  ) {
    throw new NativeConfigError(
      `ios.export "${exportMethod}" is not valid. Use ${IOS_EXPORT_METHODS.join(' or ')}.`,
    );
  }

  // Only the list's shape here: each entry is read when the project is
  // generated (readNativePlugins), which has the project root to find its
  // folder in. Read from the options as given: compact() drops an empty
  // object, which would then pass as no plugins rather than be rejected, and
  // an empty platform, which isn't the same as none.
  const nativePlugins: unknown = rawOptions.nativePlugins ?? [];
  if (!Array.isArray(nativePlugins)) {
    throw new NativeConfigError(
      `nativePlugins must list the app's plugins, e.g. [${PLUGIN_EXAMPLE}].`,
    );
  }
  for (const entry of nativePlugins as unknown[]) {
    // The folder alone was the entry while each plugin had a file of its own
    // describing it. Angular's schema check stops one first in ng build, but
    // not a caller of the builder's API.
    if (typeof entry === 'string') {
      throw new NativeConfigError(
        `nativePlugins entry "${entry}" is a folder alone. Give each plugin as an object with its folder as path and what it registers on each platform, e.g. ${PLUGIN_EXAMPLE}.`,
      );
    }
    if (
      typeof entry !== 'object' ||
      entry === null ||
      Array.isArray(entry) ||
      typeof (entry as { path?: unknown }).path !== 'string' ||
      !(entry as { path: string }).path
    ) {
      throw new NativeConfigError(
        `nativePlugins must give each plugin as an object with its folder, relative to the project root, as path, e.g. ${PLUGIN_EXAMPLE}.`,
      );
    }
  }

  const productName = name.replace(/[^A-Za-z0-9]/g, '') || 'App';
  const artifactName =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'app';

  return {
    name,
    id,
    version,
    buildNumber,
    orientation: options.orientation ?? 'portrait',
    edgeToEdge: options.edgeToEdge ?? true,
    textScaling,
    permissions,
    filePicker,
    fileSharing,
    storeReview,
    calendar,
    signInWithApple,
    shareTarget: resolveShareTarget(options.shareTarget),
    wifi,
    motion,
    backgroundAudio,
    backgroundLocation,
    deepLinkSchemes,
    appLinkDomains,
    canOpenURLSchemes,
    shortcuts,
    icon: options.icon,
    splash,
    productName,
    nativePlugins: nativePlugins as readonly NativePluginOptions[],
    artifactName,
    ios: options.ios ?? {},
    android,
  };
};

/**
 * A MIME type, or a wildcard for its subtype (`image/*`) or for everything
 * (`*\/*`), as Android's intent filters take them.
 */
const SHARE_MIME_TYPE =
  /^(?:\*\/\*|[a-z0-9][a-z0-9!#$&^_.+-]*\/(?:\*|[a-z0-9][a-z0-9!#$&^_.+-]*))$/;

/**
 * Checks `shareTarget`: an object with at least one MIME type, each in
 * lowercase once (MIME types are case-insensitive, and Android's intent
 * filters match them case-sensitively in lowercase).
 */
const resolveShareTarget = (
  value: unknown,
): ResolvedShareTarget | undefined => {
  if (value === undefined || value === false) return undefined;
  const mimeTypes = (value as { mimeTypes?: unknown } | null)?.mimeTypes;
  if (
    typeof value !== 'object' ||
    value === null ||
    !Array.isArray(mimeTypes) ||
    mimeTypes.length === 0 ||
    mimeTypes.some((type) => typeof type !== 'string')
  ) {
    throw new NativeConfigError(
      `shareTarget ${JSON.stringify(value)} is not valid. Give the types the app receives, e.g. { "mimeTypes": ["text/plain", "image/*"] }, or false.`,
    );
  }
  const types = [
    ...new Set((mimeTypes as string[]).map((type) => type.toLowerCase())),
  ];
  for (const type of types) {
    if (!SHARE_MIME_TYPE.test(type)) {
      throw new NativeConfigError(
        `shareTarget.mimeTypes entry "${type}" is not a MIME type. Give a type and subtype, such as "text/plain", "image/*" or "application/pdf".`,
      );
    }
  }
  return { mimeTypes: types };
};

/**
 * A boolean option that's off by default, checked so that anything but
 * `true` or `false`, such as the string "false", is an error naming it.
 */
const resolveSwitch = (
  name: string,
  value: unknown,
  purpose: string,
): boolean => {
  if (value === undefined) return false;
  if (typeof value !== 'boolean') {
    throw new NativeConfigError(
      `${name} ${JSON.stringify(value)} is not valid. Use true ${purpose}, or false.`,
    );
  }
  return value;
};

/**
 * Checks `wifi`: an object of the two switches, each a boolean, since the
 * generators keep the module, the entitlements and the permissions for any
 * truthy value. Reading the network's name needs the person's location on
 * both platforms, so `readCurrentNetwork` needs `permissions.location`, whose
 * reason iOS shows: without it, iOS shows no prompt and the name stays hidden.
 */
const resolveWifi = (
  wifi: unknown,
  permissions: Partial<Record<Permission, string>>,
): ResolvedWifi => {
  if (wifi === undefined) return { join: false, readCurrentNetwork: false };
  if (typeof wifi !== 'object' || wifi === null || Array.isArray(wifi)) {
    throw new NativeConfigError(
      `wifi ${JSON.stringify(wifi)} is not valid. Use an object of the parts of LynxWifi the app uses, e.g. { "join": true, "readCurrentNetwork": true }.`,
    );
  }
  for (const key of Object.keys(wifi)) {
    if (key !== 'join' && key !== 'readCurrentNetwork') {
      throw new NativeConfigError(
        `Unknown wifi option "${key}". Supported: join, readCurrentNetwork.`,
      );
    }
  }
  const { join, readCurrentNetwork } = wifi as WifiOptions;
  const resolved = {
    join: resolveSwitch(
      'wifi.join',
      join,
      'to join Wi-Fi networks with LynxWifi',
    ),
    readCurrentNetwork: resolveSwitch(
      'wifi.readCurrentNetwork',
      readCurrentNetwork,
      "to read the phone's Wi-Fi network with LynxWifi",
    ),
  };
  if (resolved.readCurrentNetwork && !permissions.location) {
    throw new NativeConfigError(
      'wifi.readCurrentNetwork needs permissions.location too: iOS and Android give the network\'s name only to an app with the person\'s location. Add the reason iOS shows, e.g. "permissions": { "location": "Find your Wi-Fi network to set up the device" }.',
    );
  }
  return resolved;
};

/**
 * Checks `textScaling` and gives it its default, on. A cap below 1 would make
 * the default text smaller than the app was designed at, so it's caught here,
 * where the message can name the option.
 */
const resolveTextScaling = (
  textScaling: boolean | TextScaling | undefined,
): ResolvedTextScaling => {
  if (textScaling === undefined || textScaling === true) {
    return { enabled: true };
  }
  if (textScaling === false) return { enabled: false };
  const max = textScaling.max;
  if (max === undefined) return { enabled: true };
  if (typeof max !== 'number' || !Number.isFinite(max) || max < 1) {
    throw new NativeConfigError(
      `textScaling.max ${String(max)} is not valid. Use a number of at least 1, such as 1.6, or "textScaling": false to keep the text at its default size.`,
    );
  }
  return { enabled: true, max };
};

/**
 * A shortcut's ID as part of a Swift type name or an Android resource name,
 * neither of which takes a hyphen: `show-photos` → `show_photos`.
 */
export const shortcutIdentifier = (id: string): string => id.replace(/-/g, '_');

/**
 * Checks each shortcut and gives it its default phrase. What's wrong is
 * caught here, where the message can name the option: the Swift and XML the
 * generators write from these would otherwise fail in Xcode's App Intents
 * step or in Gradle, far from angular.json.
 */
const resolveShortcuts = (
  shortcuts: readonly AppShortcut[],
): readonly ResolvedShortcut[] => {
  if (shortcuts.length > MAX_SHORTCUTS) {
    throw new NativeConfigError(
      `shortcuts lists ${shortcuts.length}. iOS takes no more than ${MAX_SHORTCUTS} from an app.`,
    );
  }
  const identifiers = new Set<string>();
  const heard = new Set<string>();
  return shortcuts.map((entry, index) => {
    // compact() leaves undefined where angular.json has an empty object.
    const shortcut = (entry ?? {}) as Partial<AppShortcut>;
    const { id, route, symbol } = shortcut;
    if (typeof id !== 'string' || !SHORTCUT_ID.test(id)) {
      throw new NativeConfigError(
        `shortcuts[${index}].id "${id}" is not valid. Use letters, digits, hyphens and underscores, starting with a letter, e.g. "show-photos".`,
      );
    }
    // The Swift type and the Android resources are named after the ID with
    // its hyphens as underscores, so two IDs a hyphen apart would share them.
    const identifier = shortcutIdentifier(id).toLowerCase();
    if (identifiers.has(identifier)) {
      throw new NativeConfigError(
        `shortcuts has two entries with the id "${id}". Each needs its own (a hyphen and an underscore count as the same, and so do capitals).`,
      );
    }
    identifiers.add(identifier);

    const title =
      typeof shortcut.title === 'string' ? shortcut.title.trim() : '';
    if (!title || hasControlCharacter(title)) {
      throw new NativeConfigError(
        `shortcuts "${id}" needs a title on one line, the name the phone lists it under, e.g. "Show photos".`,
      );
    }

    const phrases = (
      shortcut.phrases ?? [`${title} in ${APP_NAME_PLACEHOLDER}`]
    ).map((phrase) => (typeof phrase === 'string' ? phrase.trim() : ''));
    if (phrases.length === 0) {
      throw new NativeConfigError(
        `shortcuts "${id}" has no phrases. Give Siri at least one, e.g. "${title} in ${APP_NAME_PLACEHOLDER}", or leave phrases out for that one.`,
      );
    }
    for (const phrase of phrases) {
      if (
        !phrase.includes(APP_NAME_PLACEHOLDER) ||
        hasControlCharacter(phrase)
      ) {
        throw new NativeConfigError(
          `shortcuts "${id}" has the phrase "${phrase}", which doesn't name the app. Siri only listens for phrases that do: put ${APP_NAME_PLACEHOLDER} where the app's name is said, e.g. "${title} in ${APP_NAME_PLACEHOLDER}".`,
        );
      }
      // Siri couldn't tell which of two shortcuts a phrase they share means.
      const spoken = phrase.toLowerCase();
      if (heard.has(spoken)) {
        throw new NativeConfigError(
          `shortcuts has the phrase "${phrase}" twice. Siri needs each phrase to mean one shortcut.`,
        );
      }
      heard.add(spoken);
    }

    if (
      route !== undefined &&
      (typeof route !== 'string' ||
        !route.startsWith('/') ||
        hasControlCharacter(route))
    ) {
      throw new NativeConfigError(
        `shortcuts "${id}" has the route "${route}". Give the path the router navigates to, starting with "/", e.g. "/photos".`,
      );
    }
    if (
      symbol !== undefined &&
      (typeof symbol !== 'string' || !SF_SYMBOL.test(symbol))
    ) {
      throw new NativeConfigError(
        `shortcuts "${id}" has the symbol "${symbol}", which is not an SF Symbol's name, e.g. "arrow.clockwise".`,
      );
    }
    return {
      id,
      title,
      phrases,
      ...(route !== undefined && { route }),
      ...(symbol !== undefined && { symbol }),
    };
  });
};

/**
 * Checks the splash options, and gives dark mode the light values it doesn't
 * set. The images themselves are read when the project is generated.
 */
const resolveSplash = (splash: SplashOptions): ResolvedSplash => {
  const { image, imageWidth, backgroundColor } = splash;
  const dark = splash.dark ?? {};
  for (const [option, file] of [
    ['splash.image', image],
    ['splash.dark.image', dark.image],
  ] as const) {
    if (
      file !== undefined &&
      (typeof file !== 'string' || !file.toLowerCase().endsWith('.png'))
    ) {
      throw new NativeConfigError(
        `${option} "${file}" is not a PNG file. Give the path of a PNG with transparency, relative to the project root.`,
      );
    }
  }
  for (const [option, color] of [
    ['splash.backgroundColor', backgroundColor],
    ['splash.dark.backgroundColor', dark.backgroundColor],
  ] as const) {
    if (
      color !== undefined &&
      (typeof color !== 'string' || !ICON_BACKGROUND_COLOR.test(color))
    ) {
      throw new NativeConfigError(
        `${option} "${color}" is not a color. Use #RRGGBB or #RGB, e.g. "#09090B".`,
      );
    }
  }
  // The dark image takes its size from imageWidth too, and a light mode
  // without an image while dark mode has one would be a mistake.
  if (dark.image !== undefined && image === undefined) {
    throw new NativeConfigError(
      'splash.dark.image needs splash.image too: dark mode has an image of its own only where light mode has one.',
    );
  }
  if (image !== undefined) {
    if (
      typeof imageWidth !== 'number' ||
      !Number.isFinite(imageWidth) ||
      imageWidth <= 0
    ) {
      throw new NativeConfigError(
        `splash.imageWidth ${imageWidth === undefined ? 'is missing' : `${imageWidth} is not valid`}. Give the image's width on screen in points and dp, e.g. 200: a phone's screen is about 400 across.`,
      );
    }
  } else if (imageWidth !== undefined) {
    throw new NativeConfigError(
      'splash.imageWidth needs splash.image: it sets how wide the image is drawn.',
    );
  }
  return {
    ...(image !== undefined && { imageWidth }),
    light: { image, backgroundColor },
    dark: {
      image: dark.image ?? image,
      backgroundColor: dark.backgroundColor ?? backgroundColor,
    },
  };
};

/**
 * `my-app` → `myapp`: a project name as one app ID segment.
 */
const toIdSegment = (projectName: string): string => {
  const segment = projectName.toLowerCase().replace(/[^a-z0-9]/g, '');
  return /^[a-z]/.test(segment) ? segment : `app${segment}`;
};

/**
 * Drops `undefined` values and the objects left empty by that. Angular CLI
 * fills in every property its schema declares for a nested option object,
 * as `undefined` when the user didn't set it, so `ios: {}` arrives as
 * `{ teamId: undefined, signing: { keyIdEnv: undefined, ... } }`, which
 * would read as "signing configured, but incomplete".
 */
export const compact = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(compact);
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  const entries = Object.entries(value)
    .map(([key, entry]) => [key, compact(entry)] as const)
    .filter(([, entry]) => entry !== undefined);
  return entries.length === 0 ? undefined : Object.fromEntries(entries);
};
