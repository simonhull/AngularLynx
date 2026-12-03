import type { Permission } from './options.ts';

/**
 * A manifest permission: its name alone, or with the attributes that narrow
 * it.
 */
export type AndroidPermission =
  | string
  | {
      readonly name: string;
      /**
       * The newest API level that gets the permission, for one a later
       * Android version replaced with another.
       */
      readonly maxSdkVersion?: number;
      /**
       * `|`-separated promises about how the app uses it, such as
       * `neverForLocation`.
       */
      readonly usesPermissionFlags?: string;
    };

/**
 * What each cross-platform permission becomes on each OS. iOS asks the user
 * with the app's own reason string (an Info.plist usage description); Android
 * declares manifest permissions and shows a system message instead.
 */
export const PERMISSION_MAP: Record<
  Permission,
  {
    readonly ios: readonly string[];
    readonly android: readonly AndroidPermission[];
    /**
     * Hardware the Android permission implies. Declared as not required, or
     * Google Play hides the app from devices without it (a tablet without a
     * camera, say), which a permission alone silently causes.
     */
    readonly androidFeatures?: readonly string[];
  }
> = {
  camera: {
    ios: ['NSCameraUsageDescription'],
    android: ['android.permission.CAMERA'],
    androidFeatures: ['android.hardware.camera'],
  },
  microphone: {
    ios: ['NSMicrophoneUsageDescription'],
    android: ['android.permission.RECORD_AUDIO'],
    androidFeatures: ['android.hardware.microphone'],
  },
  // Where the phone is, while the app is in use, through LynxGeolocation.
  // iOS asks with this reason the first time the app asks for the location.
  // Android asks at runtime for both, and Android 12 and later let the
  // person grant only the coarse one ("Approximate"). The shells'
  // geolocation module is only in apps that ask for this: App Store Connect
  // flags an app whose code uses Core Location without the reason.
  location: {
    ios: ['NSLocationWhenInUseUsageDescription'],
    android: [
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.ACCESS_FINE_LOCATION',
    ],
    androidFeatures: ['android.hardware.location'],
  },
  // Where the phone is while the app isn't in use, for LynxGeolocation's
  // requestPermission({ always: true }) and watchRegion(), and needed with
  // `location`, whose module asks for it. iOS asks with this reason, once
  // the app has "while using" (or in the first prompt, which grants Always
  // for now and asks the person whether to keep it the first time the app
  // hears about an area in the background). Android 10 asks in a prompt,
  // and 11 and later send
  // the person to the app's location settings. Google Play only lets an app
  // declare ACCESS_BACKGROUND_LOCATION with its background location
  // declaration, which is why a watch that goes on in the background
  // (`backgroundLocation`) doesn't need it: a foreground service has the
  // "while using" permission. The shells' Always and area code is only in
  // apps that ask for this (`angular-lynx:location-always` markers): App
  // Store Connect flags an app whose code asks for Always without the reason.
  locationAlways: {
    ios: ['NSLocationAlwaysAndWhenInUseUsageDescription'],
    android: ['android.permission.ACCESS_BACKGROUND_LOCATION'],
  },
  // Reading the photo library, on iOS only. Nothing in the shells reads it:
  // LynxImagePicker uses PHPicker and Android's Photo Picker, which need no
  // permission. Android declares nothing for it, since Google Play rejects
  // an app that declares READ_MEDIA_IMAGES without a core need for the
  // whole library (its Photo and Video Permissions policy).
  photos: {
    ios: ['NSPhotoLibraryUsageDescription'],
    android: [],
  },
  // Adding to the photo library only, as the share sheet's Save Image and
  // LynxPhotoLibrary do. The shells' photo library module is only in apps
  // that ask for this. Android 10 and later let an app add its own media
  // without a permission; Android 7 to 9 need WRITE_EXTERNAL_STORAGE, which
  // the module asks for as it first saves there. READ_EXTERNAL_STORAGE goes
  // with it: Android 8 and 9 mount shared storage writable for an app only
  // when it holds both, so with WRITE alone a save works until the app
  // restarts. Declared here, it also stops Android adding READ by itself,
  // uncapped. Both are capped at Android 9, so newer phones neither list nor
  // grant them.
  savePhotos: {
    ios: ['NSPhotoLibraryAddUsageDescription'],
    android: [
      { name: 'android.permission.READ_EXTERNAL_STORAGE', maxSdkVersion: 28 },
      { name: 'android.permission.WRITE_EXTERNAL_STORAGE', maxSdkVersion: 28 },
    ],
  },
  // Reading the address book, for LynxContacts.getAll(). iOS asks with this
  // reason the first time the app asks; Android asks at runtime. Picking a
  // contact needs neither: the system's picker runs outside the app, and
  // every app has it. The shells' module that reads is only in apps that
  // ask for this: App Store Connect flags an app whose code uses
  // CNContactStore without the reason.
  contacts: {
    ios: ['NSContactsUsageDescription'],
    android: ['android.permission.READ_CONTACTS'],
  },
  // Connecting to a device or server on the local network, such as a printer,
  // a TV or a server on the Mac during development: iOS (14 and later) asks
  // first, with this reason. Android needs no permission for it.
  localNetwork: {
    ios: ['NSLocalNetworkUsageDescription'],
    android: [],
  },
  // Face ID, Touch ID or a fingerprint, for LynxBiometrics and the values
  // LynxSecureStorage keeps behind them. iOS shows the reason the first time
  // the app uses Face ID (Touch ID needs none), and ends nothing without it:
  // Face ID just fails. Android's USE_BIOMETRIC is granted at install. The
  // shells' biometrics module is only in apps that ask for this.
  biometrics: {
    ios: ['NSFaceIDUsageDescription'],
    android: ['android.permission.USE_BIOMETRIC'],
  },
  // Bluetooth LE devices, through LynxBluetooth. iOS asks with this reason the
  // first time the app uses Bluetooth. Android 12 replaced BLUETOOTH and
  // BLUETOOTH_ADMIN with the nearby devices permissions it asks for at
  // runtime, so the old ones stop where it starts; before it, a scan also
  // needs location. neverForLocation promises the app doesn't work out where
  // the phone is from what a scan finds, so scanning needs no location from
  // Android 12, which leaves some beacons out of the results in return.
  bluetooth: {
    ios: ['NSBluetoothAlwaysUsageDescription'],
    android: [
      { name: 'android.permission.BLUETOOTH', maxSdkVersion: 30 },
      { name: 'android.permission.BLUETOOTH_ADMIN', maxSdkVersion: 30 },
      { name: 'android.permission.ACCESS_FINE_LOCATION', maxSdkVersion: 30 },
      {
        name: 'android.permission.BLUETOOTH_SCAN',
        usesPermissionFlags: 'neverForLocation',
      },
      'android.permission.BLUETOOTH_CONNECT',
    ],
    androidFeatures: ['android.hardware.bluetooth_le'],
  },
  // Tracking the person across other companies' apps and websites, as an ad
  // or install-attribution SDK does with the advertising ID: iOS (14.5 and
  // later) won't hand over the advertising ID until the person allows it in App
  // Tracking Transparency's prompt, which shows this reason, and ends an app
  // that asks without one. Android 13 and later give an app that doesn't
  // declare AD_ID a zeroed advertising ID. The shells' tracking module, and
  // Google Play's advertising ID library on Android, are only in apps that
  // ask for this (LynxTracking).
  tracking: {
    ios: ['NSUserTrackingUsageDescription'],
    android: ['com.google.android.gms.permission.AD_ID'],
  },
  // Reading and writing NFC tags, for LynxNfc. iOS ends an app that opens a
  // reader session without the reason, and refuses one signed without the
  // NFC Tag Reading entitlement, which this adds too (IOS_ENTITLEMENTS in
  // ios/project.ts). Android's NFC permission is granted at install. The feature isn't required, so Google Play still
  // offers the app to phones without NFC, where LynxNfc says unsupported.
  // The shells' NFC module is only in apps that ask for this.
  nfc: {
    ios: ['NFCReaderUsageDescription'],
    android: ['android.permission.NFC'],
    androidFeatures: ['android.hardware.nfc'],
  },
  // iOS asks for notification permission at runtime without a usage string.
  notifications: {
    ios: [],
    android: ['android.permission.POST_NOTIFICATIONS'],
  },
};
