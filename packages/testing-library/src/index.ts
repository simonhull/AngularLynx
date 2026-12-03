export { render, cleanup, waitForUpdate } from './render.js';
export type { RenderInputs, RenderOptions, RenderResult } from './render.js';
export type { ComponentRef } from '@angular/core';
export { setAppState } from './app-state.js';
export type { AppState } from './app-state.js';
export { pressBackButton } from './back-button.js';
export {
  biometricPrompts,
  queueBiometricResult,
  setBiometrics,
} from './biometrics.js';
export type {
  BiometricPrompt,
  BiometricResult,
  FakeBiometrics,
} from './biometrics.js';
export {
  savedFiles,
  setFilePickerCanceled,
  setPickedFiles,
} from './file-picker.js';
export type { FakePickedFile, SavedFile } from './file-picker.js';
export {
  failImagePicker,
  imagePickerRequests,
  setPickedImage,
  setTakenPhoto,
} from './image-picker.js';
export type {
  FakeImage,
  FakeImageSource,
  ImagePickerRequest,
  ImagePickFailure,
} from './image-picker.js';
export {
  cancelBarcodeScan,
  failBarcodeScan,
  queueBarcodeScan,
} from './barcode-scanner.js';
export type {
  BarcodeScanFailure,
  QueuedBarcodeScan,
} from './barcode-scanner.js';
export {
  locationPrompts,
  setLocation,
  setLocationAlways,
  setLocationAlwaysAnswer,
  setLocationAnswer,
  setLocationEnabled,
  setLocationPermission,
} from './geolocation.js';
export type { FakeLocation, FakeLocationPermission } from './geolocation.js';
export { addBluetoothDevice, setBluetoothState } from './bluetooth.js';
export type {
  FakeBluetoothCharacteristic,
  FakeBluetoothDevice,
  FakeBluetoothDeviceRef,
  FakeBluetoothWrite,
} from './bluetooth.js';
export { fireEvent, eventMap } from './fire-event.js';
export { savedPhotos, setPhotoLibraryPermission } from './photo-library.js';
export type {
  FakePhotoLibraryPermission,
  SavedPhoto,
} from './photo-library.js';
export { openedAppSettings, openedURLs, openLink } from './linking.js';
export { setOnline } from './network.js';
export { emitMotion, setHeading, shakeDevice } from './motion.js';
export type { EmittedHeading, EmittedMotion, MotionVector } from './motion.js';
export type { OpenedURL } from './linking.js';
export { runShortcut } from './shortcuts.js';
export { receiveShare } from './share-target.js';
export type { FakeShare } from './share-target.js';
export { reviewRequests } from './store-review.js';
export {
  setTrackingAnswer,
  setTrackingStatus,
  trackingPrompts,
} from './tracking.js';
export type { FakeTrackingStatus } from './tracking.js';
export {
  answerCalendarSheet,
  calendarEvents,
  failCalendarSheet,
} from './calendar.js';
export type {
  CalendarSheetAnswer,
  CalendarSheetEvent,
  CalendarSheetFailure,
} from './calendar.js';
export {
  addContact,
  answerContactPicker,
  contactPicker,
  failContactPicker,
  setContactsPermission,
} from './contacts.js';
export type {
  AddContactOptions,
  AnswerContactPickerOptions,
  FakeContact,
  FakeContactPickerInfo,
  FakeContactsPermission,
} from './contacts.js';
export {
  audioPlayback,
  failAudioPlayback,
  interruptAudioPlayback,
  pressRemoteCommand,
  setAudioFile,
} from './audio-player.js';
export type { FakeAudioFile, FakeAudioPlaybackInfo } from './audio-player.js';
export {
  audioRecording,
  emitAudioLevel,
  failAudioRecording,
  interruptAudioRecording,
  setMicrophonePermission,
  setRecordedAudio,
} from './audio-recorder.js';
export type {
  FakeAudioRecordingInfo,
  FakeMicrophonePermission,
  FakeRecordedAudio,
} from './audio-recorder.js';
export {
  failNfcSession,
  nfcSession,
  nfcWrites,
  setNfcState,
  tapNfcTag,
} from './nfc.js';
export type { FakeNfcTag, NfcSessionFailure, NfcSessionInfo } from './nfc.js';
export {
  allowWifiNetworkRead,
  denyWifiNetworkRead,
  queueWifiJoinResult,
  setWifiNetwork,
  wifiJoins,
  wifiLeaves,
} from './wifi.js';
export type {
  FakeWifiFailure,
  FakeWifiNetwork,
  WifiJoinRequest,
} from './wifi.js';
export {
  appleSignInRequests,
  setAppleCredentialState,
  setAppleSignInAvailable,
  setAppleSignInError,
  setAppleSignInResult,
} from './apple-sign-in.js';
export type {
  AppleSignInRequest,
  FakeAppleCredentialState,
  FakeAppleSignInResult,
} from './apple-sign-in.js';
export { screen, within, getQueriesForElement, queries } from './queries.js';
export type {
  BoundAccessibilityLabelQueries,
  BoundLynxQueries,
  LynxQueries,
  LynxScreen,
} from './queries.js';
export {
  queryAllByAccessibilityLabel,
  queryByAccessibilityLabel,
  getAllByAccessibilityLabel,
  getByAccessibilityLabel,
  findAllByAccessibilityLabel,
  findByAccessibilityLabel,
} from './accessibility-label-queries.js';
export {
  queryAllByRole,
  queryByRole,
  getAllByRole,
  getByRole,
  findAllByRole,
  findByRole,
} from './role-queries.js';

import { cleanup } from './render.js';

/**
 * Auto-cleanup after each test (matches @testing-library/react convention).
 * Set ATL_SKIP_AUTO_CLEANUP=true to opt out. Uses the global afterEach so this
 * works with vitest, jest, and jasmine.
 */
const registerAutoCleanup = (): void => {
  const _afterEach = (globalThis as any).afterEach;
  if (typeof _afterEach === 'function') {
    _afterEach(() => {
      cleanup();
      (globalThis as any).lynxTestingEnv?.reset();
    });
  }
};

// `process` is absent in non-Node runners (e.g. a browser). That guard cannot
// execute under Node/Vitest — and faking a process-less global crashes Angular's
// import (it reads process.platform) — so it is excluded from coverage. The
// Node path (the opt-out env check) is fully tested.
/* v8 ignore next 2 -- @preserve non-Node guard: unreachable + untestable under Vitest */
if (typeof process === 'undefined') {
  registerAutoCleanup();
} else if (process.env['ATL_SKIP_AUTO_CLEANUP'] !== 'true') {
  registerAutoCleanup();
}
