/*
 * Public API Surface of @blotch/angular-lynx
 */

export {
  ACCESSIBILITY_WORDS,
  LynxAccessibility,
  LynxAccessibilitySettings,
  provideAccessibilityWords,
} from './lib/accessibility';
export type { AccessibilityWords } from './lib/lynx-element/aria-words';
export type {
  AccessibilityTrait,
  AccessibilityTraitStates,
} from './lib/accessibility/accessibility-traits';
export { LynxAppState } from './lib/app-state';
export type { LynxAppStateValue } from './lib/app-state';
export { afterFrame } from './lib/animation/after-frame';
export { provideAnimateEnterLeaveDisabled } from './lib/animation/animate-enter-leave';
export { LynxAnimation } from './lib/animation/animation';
export { AudioPlayerError, LynxAudioPlayer } from './lib/audio-player';
export type {
  AudioPlayerErrorCode,
  AudioPlayerState,
  AudioRemoteCommand,
  AudioRemoteCommandHandlers,
  AudioRemoteCommandOptions,
  AudioTrack,
} from './lib/audio-player';
export { AudioRecorderError, LynxAudioRecorder } from './lib/audio-recorder';
export type {
  AudioClip,
  AudioRecorderErrorCode,
  AudioRecording,
  AudioRecordingOptions,
  AudioRecordingState,
  MicrophonePermission,
} from './lib/audio-recorder';
export {
  BluetoothError,
  canonicalBluetoothUUID,
  LynxBluetooth,
} from './lib/bluetooth';
export type {
  BluetoothCharacteristic,
  BluetoothCharacteristicProperty,
  BluetoothConnection,
  BluetoothConnectOptions,
  BluetoothDevice,
  BluetoothErrorCode,
  BluetoothScan,
  BluetoothScanOptions,
  BluetoothService,
  BluetoothState,
  BluetoothWriteOptions,
} from './lib/bluetooth';
export { ClipboardError, LynxClipboard } from './lib/clipboard';
export type { ClipboardErrorCode } from './lib/clipboard';
export { LynxDevTools, LynxPerformance } from './lib/devtools';
export type { DevToolsStats, LynxTraceOptions } from './lib/devtools';
export type {
  BaseLynxAnimation,
  LynxAnimationOptions,
} from './lib/animation/animation';
export { registerDataProcessors } from './lib/data-flow/data-processors';
export type {
  DataProcessorDefinition,
  GlobalData,
  InitData,
  InitDataRaw,
} from './lib/data-flow/data-flow.types';
export { LynxGlobalData } from './lib/data-flow/global-data';
export { LynxInitData } from './lib/data-flow/init-data';
export { LynxErrorHandler } from './lib/error-handler/lynx-error-handler';
export { GeolocationError, LynxGeolocation } from './lib/geolocation';
export type {
  GeolocationAccuracy,
  GeolocationBackgroundOptions,
  GeolocationErrorCode,
  GeolocationOptions,
  GeolocationPermissionOptions,
  GeolocationPosition,
  GeolocationRegion,
  GeolocationRegionEvent,
  GeolocationState,
  GeolocationWatch,
  GeolocationWatchOptions,
} from './lib/geolocation';
export { LynxExposure, LynxGlobalExposure } from './lib/exposure';
export type {
  ExposureEventDetail,
  GlobalExposureEvent,
  ObserverFrameRateOptions,
} from './lib/exposure';
export { LynxFont } from './lib/font';
export { LynxHaptics } from './lib/haptics';
export type { HapticImpactStyle, HapticNotificationType } from './lib/haptics';
export { LynxMotion } from './lib/motion';
export type {
  LynxAcceleration,
  LynxHeading,
  LynxMotionAvailability,
  LynxMotionOptions,
  LynxOrientation,
  LynxRotationRate,
  LynxShakeOptions,
} from './lib/motion';
export { reportFullyDrawn } from './lib/fully-drawn';
export {
  FILE_PICKER_MAX_BYTES,
  FilePickerError,
  LynxFilePicker,
} from './lib/file-picker';
export type {
  FilePickerErrorCode,
  FilePickerOptions,
  PickedFile,
  SaveFile,
} from './lib/file-picker';
export {
  BARCODE_FORMATS,
  BarcodeScannerError,
  LynxBarcodeScanner,
} from './lib/barcode-scanner';
export type {
  BarcodeFormat,
  BarcodeScan,
  BarcodeScannerErrorCode,
  BarcodeScanOptions,
} from './lib/barcode-scanner';
export { ImagePickerError, LynxImagePicker } from './lib/image-picker';
export type {
  ImagePickerErrorCode,
  ImagePickerOptions,
  ImagePickerSource,
  PickedImage,
} from './lib/image-picker';
export { loadLazyBundle } from './lib/lazy-bundle';
// Called by code the build plugin adds to each component's module in a
// development build (see the file).
export { ɵhmrAccept } from './lib/hmr/hmr-accept';
export { getLynxAppLocale, LynxLocale, provideLocale } from './lib/locale';
export type {
  LynxFontEntry,
  LynxFontFaceConfig,
  LynxFontStatus,
} from './lib/font';
export {
  BaseGesture,
  ComposedGesture,
  ContinuousGesture,
  FlingGesture,
  Gesture,
  GestureStateManager,
  LongPressGesture,
  LynxGestureDetector,
  PanGesture,
  PinchGesture,
  RotationGesture,
  TapGesture,
  FlingDirection,
  GestureState,
  GestureType,
} from './lib/gesture';
export type {
  FlingGestureEvent,
  GestureCallback,
  GestureCallbackWithState,
  GestureEvent,
  LongPressGestureEvent,
  PanGestureEvent,
  PanOffset,
  PinchGestureEvent,
  RotationGestureEvent,
  TapGestureEvent,
} from './lib/gesture';
export {
  LYNX_ELEMENTS,
  LYNX_FORM_ACCESSORS,
  LynxAccessibilityTraits,
  LynxAppleSignInButton,
  LynxBlock,
  // The attributes every element has, as a directive to extend for an
  // element of the host's own; BaseLynxElement is the element itself.
  LynxElementBase as LynxElementAttributes,
  LynxBlurView,
  LynxCoverView,
  LynxFor,
  LynxFrame,
  LynxIf,
  LynxImage,
  LynxInlineTruncation,
  LynxInput,
  LynxInputValueAccessor,
  LynxFieldValueAccessor,
  type LynxFieldParseError,
  type LynxFieldValue,
  LynxList,
  LynxListFor,
  LynxListItem,
  LynxOverlay,
  LynxRefresh,
  LynxRefreshHeader,
  LynxRouterLinkActive,
  LynxScrollCoordinator,
  LynxScrollCoordinatorHeader,
  LynxScrollCoordinatorSlot,
  LynxScrollCoordinatorSlotDrag,
  LynxScrollCoordinatorToolbar,
  LynxScrollView,
  LynxSvg,
  LynxText,
  LynxTextarea,
  LynxTextareaValueAccessor,
  LynxTitleBarView,
  LynxVideo,
  LynxView,
  LynxViewPager,
  LynxViewPagerItem,
  LynxWebView,
} from './lib/lynx-elements';
export { LynxListForContext } from './lib/list-for';
// What the build's rewrite of an @for in a <list recycle> imports
// (list-recycle-component.ts in rsbuild-plugin-angular-lynx).
export { LynxListItemsPipe as ɵLynxListItemsPipe } from './lib/list-for';
export type { LynxListForOf, LynxListItemAttributes } from './lib/list-for';
export type { BaseLynxElement } from './lib/lynx-element/types';
// <canvas> and its 2D, WebGL2 and bitmaprenderer contexts, for typing a
// canvas's ElementRef.
export type { LynxImageBitmapRenderingContext } from './lib/canvas/bitmap-renderer-context';
export type { LynxCanvasRenderingContext2D } from './lib/canvas/canvas-2d-context';
export type { LynxCanvasElement } from './lib/canvas/canvas-element';
export type { LynxWebGL2RenderingContext } from './lib/canvas/webgl2-context';
// Called by the build plugin in each main-thread module that can make a
// canvas (a template's <canvas>, document.createElement('canvas'),
// OffscreenCanvas, Image and the like), so apps that never make one leave the
// canvas out of their bundle.
export { ɵenableCanvas } from './lib/canvas/enable-canvas';
// Called by the build plugin in each module that asks for a WebGL2 context,
// so apps that never draw leave the context out of their bundle.
export { ɵenableWebGL2 } from './lib/canvas/enable-webgl2';
// Called by the build plugin in each module that asks for a 2D context.
export { ɵenableCanvas2D } from './lib/canvas/enable-canvas-2d';
// Called by the build plugin in each main-thread module that names fetch,
// XMLHttpRequest, EventSource, IntersectionObserver (or compiles
// `@defer (on viewport)`), TextEncoder, TextDecoder, ReadableStream or Blob,
// so apps that use none of them leave them out of their bundle.
export {
  ɵenableBlob,
  ɵenableEventSource,
  ɵenableFetch,
  ɵenableReadableStream,
  ɵenableTextDecoder,
  ɵenableTextEncoder,
  ɵenableXMLHttpRequest,
} from './lib/network/enable';
export { ɵenableIntersectionObserver } from './lib/lynx-element/intersection-observer';
// Called by the build plugin in each main-thread module that names
// structuredClone or EventTarget.
export {
  ɵenableEventTarget,
  ɵenableStructuredClone,
} from './lib/web-globals/enable';
// Called by the build plugin in each main-thread module that names
// getRandomValues.
export { ɵenableGetRandomValues } from './lib/web-globals/enable-random-values';
export type { LynxPointerEvent } from './lib/lynx-element/pointer-events';
export type { LynxDOMRect } from './lib/lynx-element/layout';
// The type of `$event` on element events. Angular infers it in templates;
// these name it for a handler declared apart from its template.
export type {
  AccessibilityActionDetail,
  LayoutChangeDetail,
  LynxEvent,
  LynxEventTarget,
  UIAppearanceDetail,
  WithPrefixes,
} from './lib/types/lynx-event';
export type {
  FrameLoadDetail,
  FrameLoadMetricsDetail,
  ImageErrorDetail,
  ImageLoadDetail,
  InputDetail,
  InputSelectionDetail,
  InputValueDetail,
  ListAttachedCell,
  ListItemInfo,
  ListLayoutCompleteDetail,
  ListScrollDetail,
  ListScrollStateChangeDetail,
  ListSnapDetail,
  OverlayErrorDetail,
  OverlayTouchDetail,
  RefreshHeaderOffsetDetail,
  RefreshStartDetail,
  RefreshStateChangeDetail,
  ScrollCoordinatorOffsetDetail,
  ScrollDetail,
  TextLayoutDetail,
  TextSelectionChangeDetail,
  VideoBufferingDetail,
  VideoErrorDetail,
  VideoFirstFrameDetail,
  VideoTimeUpdateDetail,
  ViewPagerChangeDetail,
  ViewPagerOffsetChangeDetail,
  WebViewErrorDetail,
  WebViewMessageDetail,
  WebViewUrlDetail,
  // For an element of the app's own, as the template checker sees it.
  LynxTagElement,
} from './lib/types/element-events';
export { LynxLogger } from './lib/lynx-logger';
export { LinkingError, LynxLinking } from './lib/linking';
export type {
  LinkingErrorCode,
  LynxLinkHandler,
  OpenInAppOptions,
} from './lib/linking';
export { LynxNativeModule } from './lib/native-module';
export { LynxNetwork } from './lib/network-status';
export { provideFetchStreaming } from './lib/network/provide-fetch-streaming';
export type {
  FetchStreaming,
  FetchStreamingRule,
} from './lib/network/streaming';
export { LynxPortal, PortalRef } from './lib/portal';
export type { PortalConfig } from './lib/portal';
export type { NativeModuleMap, NativeModuleProxy } from './lib/native-module';
export {
  mainThreadFn,
  backgroundFn,
  MainThreadRef,
  createMainThreadRef,
  MainThreadElement,
  LynxMainThreadEvent,
  LynxMainThread,
} from './lib/main-thread';
export type { MainThreadFnHandle, BackgroundFnHandle } from './lib/main-thread';
export type { MainThread } from './lib/main-thread';
export { LynxResourcePrefetch } from './lib/resource-prefetch';
export {
  LynxSafeArea,
  SAFE_AREA_INSET_BOTTOM,
  SAFE_AREA_INSET_LEFT,
  SAFE_AREA_INSET_RIGHT,
  SAFE_AREA_INSET_TOP,
} from './lib/safe-area';
export type {
  PrefetchCacheTarget,
  PrefetchPriority,
  PrefetchRequest,
  PrefetchResultDetail,
  ResourcePrefetchData,
  ResourcePrefetchResult,
} from './lib/resource-prefetch';
export { LynxSessionStorage } from './lib/session-storage';
export type { SessionStorageSubscription } from './lib/session-storage';
export { LynxPhotoLibrary, PhotoLibraryError } from './lib/photo-library';
export type {
  PhotoLibraryErrorCode,
  PhotoLibraryFile,
  PhotoLibraryPermission,
} from './lib/photo-library';
export { LynxShare, ShareError } from './lib/share';
export type { ShareData, ShareErrorCode, ShareFile } from './lib/share';
export { LynxShareTarget } from './lib/share-target';
export type {
  ReceivedShare,
  ReceivedShareFile,
  ShareTargetHandler,
} from './lib/share-target';
export { LynxStoreReview } from './lib/store-review';
export { LynxTracking } from './lib/tracking';
export type { TrackingStatus } from './lib/tracking';
export { CalendarError, LynxCalendar } from './lib/calendar';
export type {
  CalendarErrorCode,
  CalendarEvent,
  CalendarSheetResult,
} from './lib/calendar';
export { ContactsError, LynxContacts } from './lib/contacts';
export type {
  Contact,
  ContactField,
  ContactSelection,
  ContactsErrorCode,
  ContactsPermission,
  GetContactsOptions,
  PickContactOptions,
} from './lib/contacts';
export { AppleSignInError, LynxAppleSignIn } from './lib/apple-sign-in';
export { LynxNfc, NfcError } from './lib/nfc';
// The NDEF codec LynxNfc uses, for the testing library's fake NFC module,
// which reads what the app writes and builds the tags a spec taps.
export {
  encodeRecord as ɵencodeNfcRecord,
  parseRecord as ɵparseNfcRecord,
} from './lib/nfc/ndef';
export type {
  NfcErrorCode,
  NfcRecord,
  NfcRecordInit,
  NfcScan,
  NfcSessionOptions,
  NfcState,
  NfcTag,
} from './lib/nfc';
export type {
  AppleCredentialState,
  AppleRealUserStatus,
  AppleSignInErrorCode,
  AppleSignInFullName,
  AppleSignInOptions,
  AppleSignInResult,
  AppleSignInScope,
} from './lib/apple-sign-in';
export { LynxWifi, WifiError } from './lib/wifi';
export type { WifiErrorCode, WifiJoinOptions, WifiNetwork } from './lib/wifi';
export { LynxBackButton } from './lib/back-button';
export { BiometricsError, LynxBiometrics } from './lib/biometrics';
export type {
  BiometricsAuthenticateOptions,
  BiometricsAvailability,
  BiometricsErrorCode,
  BiometryType,
} from './lib/biometrics';
export type { LynxBackHandler } from './lib/back-button';
export { LynxShortcuts } from './lib/shortcuts';
export type { LynxShortcut, LynxShortcutHandler } from './lib/shortcuts';
export {
  LynxSplashScreen,
  provideSplashScreen,
  hideSplashScreenUnlessProvided as ɵhideSplashScreenUnlessProvided,
} from './lib/splash-screen';
export type {
  SplashScreenHide,
  SplashScreenOptions,
} from './lib/splash-screen';
export { LynxLocalStorage, LynxSecureStorage } from './lib/storage';
export type {
  SecureStorageGetOptions,
  SecureStorageSetOptions,
} from './lib/storage';
export { LynxSystemInfo } from './lib/system-info';
export type { PlatformType } from './lib/system-info';
export { LynxTextMeasure } from './lib/text-measure';
export {
  DYNAMIC_COLOR_ROLES,
  LynxTheme,
  provideColorScheme,
} from './lib/theme';
export type {
  DynamicColorRole,
  DynamicColors,
  DynamicColorScheme,
  LynxAppearance,
  LynxColorScheme,
} from './lib/theme';
export { LynxTransition, LynxTransitionGroup } from './lib/transition';
export { LynxViewport } from './lib/viewport';
export type { ViewportOrientation } from './lib/viewport';
export {
  LynxWebAuthSession,
  WebAuthSessionError,
} from './lib/web-auth-session';
export type {
  WebAuthSessionErrorCode,
  WebAuthSessionOptions,
} from './lib/web-auth-session';
export { provideRenderer } from './lib/renderer/providers';
export { registerHostElement } from './lib/lynx-document/host-elements';
export { registerNativeElement } from './lib/lynx-document/native-elements';
export type { HostElementTag } from './lib/lynx-document/host-elements';
export { LynxLocationStrategy } from './lib/router/lynx-location-strategy';
export { LynxPlatformLocation } from './lib/router/lynx-platform-location';
export { LynxRouteReuseStrategy } from './lib/router/lynx-route-reuse-strategy';
export { provideDeepLinkRoute } from './lib/router/deep-links';
export type { DeepLink, DeepLinkRoute } from './lib/router/deep-links';
export { provideRouter } from './lib/router/lynx-router';
export { LynxStackOutlet } from './lib/router/stack/lynx-stack-outlet';
export { LynxStackPage } from './lib/router/stack/stack-page';
export type { StackNavigationInfo } from './lib/router/stack/stack-change';
export type { StackAnimation } from './lib/router/stack/stack-motion';
export { LynxStackChrome } from './lib/router/stack/stack-chrome';
export { LynxStackBottomBar } from './lib/router/stack/stack-bottom-bar';
export { LynxTabOutlet } from './lib/router/tabs/lynx-tab-outlet';
export { LynxTabPage } from './lib/router/tabs/tab-page';
export type {
  StackBarMotion,
  StackBottomBar,
  StackBottomBarDefault,
} from './lib/router/stack/stack-chrome';
export { bootstrapApplication, ɵstartBackgroundThread } from './lib/runtime';
import './lib/types/runtime-types';
import './lib/types/lynx';
