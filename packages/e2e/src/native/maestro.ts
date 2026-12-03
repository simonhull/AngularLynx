import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import { REPO_ROOT } from '../../../release/src/packages.ts';
import { CheckError, runAllowFailure, type RunResult } from '../process.ts';
import { expectedMainThreadGlobals } from './main-thread-globals.ts';

export type Platform = 'ios' | 'android';

/**
 * What Layer 6 runs the bundle in: the app's own binary from
 * `ng build --platform` (what users ship), or Lynx Explorer opening the
 * bundle from a local server.
 */
export type NativeHost =
  | {
      readonly kind: 'shell';
      /** The .app or .apk `ng build --platform` wrote. */
      readonly binary: string;
      readonly appId: string;
      /** The iOS process name, for reading its log. */
      readonly processName: string;
    }
  | { readonly kind: 'explorer'; readonly bundleUrl: string };

/** A Maestro flow in packages/e2e/native/, and what it proves. */
export type Flow = {
  readonly file: string;
  readonly description: string;
  /**
   * Set, per platform, while a known bug makes this flow fail: the GitHub
   * issue that tracks it and what goes wrong. A failure is then only reported, and a pass fails the run, so the marker is removed
   * together with the fix (the same contract as Playwright's test.fail()).
   */
  readonly knownFailure?: Partial<Record<Platform, string>>;
  /**
   * The platform or host it runs on, or both, for a flow that can't run on
   * all of them.
   */
  readonly only?: {
    readonly platform?: Platform;
    readonly host?: NativeHost['kind'];
  };
  /**
   * How long the flow takes in CI's iOS job, in seconds: the median of its
   * passed runs there, without a restart after a device fault. CI splits the
   * flows between machines by these times ({@link splitIntoShards}), so a
   * shard holding the slow flows doesn't finish minutes after the other.
   * Every flow CI shards needs one (maestro.test.ts checks); a flow without
   * one counts as {@link DEFAULT_FLOW_SECONDS} until it has a time of its own.
   */
  readonly seconds?: number;
  /**
   * For a flow the device itself can hold up: reads the app's log after the
   * flow failed, and says what in it shows the device was at fault, or
   * returns undefined. The flow then runs once more in a new session (see
   * {@link runFlows}), or as many times as {@link deviceFaultRetries} says,
   * and fails the run only if it fails every time. The log is
   * the session's, so it can hold other flows' lines; `ran` is when this
   * flow ran, for a check that has to tell them apart.
   */
  readonly deviceFault?: DeviceFaultCheck;
  /**
   * How many times the flow runs again for a {@link deviceFault}, for a fault
   * one more run may not clear. {@link DEVICE_FAULT_RETRIES} by default.
   */
  readonly deviceFaultRetries?: number;
};

/** When a flow ran, in milliseconds since the epoch. */
export type FlowWindow = { readonly start: number; readonly end: number };

/**
 * What a {@link DeviceFaultCheck} found: what it says the device did, or that
 * and `restart`, for a fault that lasts until the device restarts, so the
 * flow runs again only after {@link FlowRunOptions.recover}.
 */
export type DeviceFault =
  | string
  | { readonly reason: string; readonly restart: true };

/** Reads the app's log for a device fault (see {@link Flow.deviceFault}). */
export type DeviceFaultCheck = (
  appLog: string,
  ran?: FlowWindow,
) => DeviceFault | undefined;

/**
 * A WebKit process that took this long to start was held up by the
 * simulator rather than the app. They start in about a second (1.0 to 1.4s
 * on GitHub's macOS runners), and the slowest seen on a passing run was over
 * 10s on a busy Mac.
 */
const SLOW_WEBKIT_LAUNCH_SECONDS = 30;

/**
 * What WebKit logs once one of a web view's processes has started, with how
 * long it took: "WebContent process (0x1136080c0) took 62.843029 seconds to
 * launch".
 */
const WEBKIT_LAUNCH_LINE =
  /\b(WebContent|GPU|Networking) process \(0x[0-9a-f]+\) took (\d+(?:\.\d+)?) seconds to launch/g;

/**
 * The first WebKit process in `appLog` the simulator took over
 * {@link SLOW_WEBKIT_LAUNCH_SECONDS} to start, or undefined. On GitHub's
 * macOS runners, about one iOS job in fifteen has the simulator stall
 * starting one of them for a minute or two (issue #633: WebContent and GPU
 * for 63s on the nightly of 2026-11-24, Networking for 124s on a PR the day
 * after), and the web view loads nothing until then. The other web views in
 * the same jobs, opened by later flows in new app processes, started theirs
 * in about a second.
 */
export const slowWebKitLaunch = (appLog: string): string | undefined => {
  for (const [, process, seconds] of appLog.matchAll(WEBKIT_LAUNCH_LINE)) {
    if (Number(seconds) >= SLOW_WEBKIT_LAUNCH_SECONDS) {
      return `the simulator took ${Math.round(Number(seconds))}s to start WebKit's ${process} process`;
    }
  }
  return undefined;
};

/**
 * A system UI process that took this long to start was held up by the
 * simulator rather than the app. Each starts in under a second on GitHub's
 * macOS runners: the photo picker in 0.2 to 0.6s on the passing runs of
 * 2026-11-26, the document picker and the event editor in 0.1 to 0.5s, and
 * the rating prompt in 0.2s, on those of 2026-11-28, and the contact picker
 * in 0.4s on one of 2026-12-01.
 */
const SLOW_SYSTEM_UI_LAUNCH_SECONDS = 30;

/**
 * The time at the start of a `log stream` line, such as
 * "2026-11-26 16:57:23.922154+0000", in parts `Date` can read: the date, the
 * time to the millisecond (it can't take microseconds), and the offset's
 * hours and minutes.
 */
const LOG_LINE_TIME =
  /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d\.\d{3})\d*([+-]\d\d)(\d\d)/;

/**
 * The time of a `log stream` line, in milliseconds, or undefined.
 */
const logLineTime = (line: string): number | undefined => {
  const match = LOG_LINE_TIME.exec(line);
  if (!match) {
    return undefined;
  }
  const [, date, time, hours, minutes] = match;
  return Date.parse(`${date}T${time}${hours}:${minutes}`);
};

/**
 * The ID of the process that logged a `log stream` line: the column after
 * the activity ID ("0x5a3b24a            75118  0    myapp: ...").
 */
export const LOG_LINE_PROCESS = /^\S+ \S+\s+\S+\s+\S+\s+\S+\s+(\d+)\s/;

/**
 * A screen iOS draws in a process of its own, which the app hosts: what the
 * app logs when it asks the simulator for that process, and when the process
 * has started. Until it starts, the app shows the sheet empty, or nothing.
 */
type SystemUi = {
  /** What it is, for the message. */
  readonly name: string;
  readonly asked: RegExp;
  readonly started: RegExp;
};

/**
 * PHPickerViewController runs in com.apple.mobileslideshow.photospicker,
 * which PlugInKit starts for the app.
 */
const PHOTOS_PICKER: SystemUi = {
  name: 'the photo picker',
  asked:
    /\[com\.apple\.mobileslideshow\.photospicker\([^)]*\)\] activating plugin/,
  started:
    /\[com\.apple\.mobileslideshow\.photospicker\([^)]*\)\] got pid from ready request/,
};

/**
 * UIDocumentPickerViewController runs in
 * com.apple.DocumentManagerUICore.Service, which PlugInKit starts for the
 * app, as it does the photo picker's.
 */
const DOCUMENT_PICKER: SystemUi = {
  name: 'the document picker',
  asked:
    /\[com\.apple\.DocumentManagerUICore\.Service\([^)]*\)\] activating plugin/,
  started:
    /\[com\.apple\.DocumentManagerUICore\.Service\([^)]*\)\] got pid from ready request/,
};

/**
 * EKEventEditViewController runs in the EventKitUIRemoteUIExtension
 * extension, which RunningBoard launches for the app. The app asks for it
 * three times as it sets up the editor; the first is the one that starts it.
 */
const EVENT_EDITOR: SystemUi = {
  name: 'the event editor',
  asked:
    /Sending launch request: <RBSLaunchRequest\| extension<com\.apple\.calendar\.EventKitUIRemoteUIExtension\b/,
  started:
    /Starting death monitoring for handle \[extension<com\.apple\.calendar\.EventKitUIRemoteUIExtension\b/,
};

/**
 * SKStoreReviewController's prompt runs in the StoreKitUIService view
 * service, which the app asks the system's shell to open.
 */
const RATING_PROMPT: SystemUi = {
  name: 'the rating prompt',
  asked:
    /Asking defaultShell to open app \w+ com\.apple\.ios\.StoreKitUIService\b/,
  started: /Linking to pid=\d+ for com\.apple\.ios\.StoreKitUIService\b/,
};

/**
 * CNContactPickerViewController runs in
 * com.apple.ContactsUI.ContactsViewService, which PlugInKit starts for the
 * app, as it does the photo picker's. Until it starts, the app shows no
 * picker at all, and ContactsUI logs "Contact picker delayed appearance timed
 * out" every 10 seconds.
 */
const CONTACTS_PICKER: SystemUi = {
  name: 'the contact picker',
  asked:
    /\[com\.apple\.ContactsUI\.ContactsViewService\([^)]*\)\] activating plugin/,
  started:
    /\[com\.apple\.ContactsUI\.ContactsViewService\([^)]*\)\] got pid from ready request/,
};

/**
 * A {@link Flow.deviceFault} that says so when the simulator took over
 * {@link SLOW_SYSTEM_UI_LAUNCH_SECONDS} to start `ui`'s process in `appLog`,
 * or hadn't started it that long after the app asked; otherwise undefined.
 *
 * On GitHub's macOS runners the simulator sometimes stalls starting these
 * processes, as it does WebKit's: the photo picker's for 132s on a PR's run
 * of 2026-11-26 (issue #672), the document picker's for 22s and the event
 * editor's for 15s on runs of 2026-11-28 (issue #987), and the contact
 * picker's for 35s on a PR's run of 2026-12-01 (issue #1115), each starting
 * in under a second on other runs. The app shows the sheet empty or not
 * at all until then, and the flows waiting on it failed. Closing and reopening
 * it doesn't help: the app asks for the process once, and every sheet it opens
 * waits for that one.
 *
 * Only each app process's first request counts, up to its first start: the
 * event editor's later requests come once its process is up. The process may
 * still be starting when the session ends, or when a later flow's launchApp
 * stops the app, so a request with no start after it counts too, timed to
 * the requesting app process's own last line: it keeps logging while it waits
 * (XCTest answers Maestro's queries in it), and another process's lines,
 * such as a later flow's, say nothing about how long it waited.
 */
const slowSystemUiLaunch =
  (ui: SystemUi): DeviceFaultCheck =>
  (appLog) => {
    const requested = new Map<string, number>();
    const started = new Set<string>();
    const lastLine = new Map<string, number>();
    const slow = (seconds: number) => seconds >= SLOW_SYSTEM_UI_LAUNCH_SECONDS;
    for (const line of appLog.split('\n')) {
      const time = logLineTime(line);
      if (time === undefined) {
        continue;
      }
      const process = LOG_LINE_PROCESS.exec(line)?.[1];
      if (process === undefined) {
        continue;
      }
      lastLine.set(process, time);
      if (started.has(process)) {
        continue;
      }
      if (ui.asked.test(line)) {
        if (!requested.has(process)) {
          requested.set(process, time);
        }
      } else if (ui.started.test(line)) {
        const asked = requested.get(process);
        if (asked !== undefined) {
          const seconds = (time - asked) / 1000;
          if (slow(seconds)) {
            return `the simulator took ${Math.round(seconds)}s to start ${ui.name}'s process`;
          }
          started.add(process);
        }
      }
    }
    for (const [process, asked] of requested) {
      if (started.has(process)) {
        continue;
      }
      const seconds = ((lastLine.get(process) ?? asked) - asked) / 1000;
      if (slow(seconds)) {
        return `the simulator hadn't started ${ui.name}'s process ${Math.round(seconds)}s after the app asked for it`;
      }
    }
    return undefined;
  };

export const slowPhotosPickerLaunch = slowSystemUiLaunch(PHOTOS_PICKER);
export const slowDocumentPickerLaunch = slowSystemUiLaunch(DOCUMENT_PICKER);
export const slowEventEditorLaunch = slowSystemUiLaunch(EVENT_EDITOR);
export const slowRatingPromptLaunch = slowSystemUiLaunch(RATING_PROMPT);
export const slowContactsPickerLaunch = slowSystemUiLaunch(CONTACTS_PICKER);

/**
 * A Metal compiler the simulator hadn't started this long after the app
 * asked for it was held up by the simulator rather than the app. It starts
 * in about a second on GitHub's macOS runners (1.1 to 1.4s on the passing
 * runs of 2026-11-27 and 2026-11-28), and the flows that reach it wait 15
 * seconds for what it holds up, so the limit sits under that.
 */
const STALLED_METAL_COMPILER_SECONDS = 10;

/**
 * What Metal logs in the app as it starts compiling a shader, with the app's
 * process ID ("1234  0    myapp: (Metal) Metal Compiling Shader"), and what
 * the simulator's MTLCompilerService logs as it begins a compile for it
 * ("Compilation BEGIN (ParentProcessName=myapp_1234)"). The app's log has
 * the second because the iOS host's log stream takes in MTLCompilerService's
 * lines that name the app (see runIosHost in ios.ts).
 */
const METAL_COMPILE_REQUEST_LINE = /: \(Metal\) Metal Compiling Shader$/;
const METAL_COMPILE_BEGIN_LINE =
  /Compilation BEGIN \(ParentProcessName=[^)]*_(\d+)\)/;

/**
 * Says so when an app process in `appLog` asked the simulator's Metal
 * compiler for shaders while the flow ran (`ran`), and the compiler hadn't
 * begun compiling for it {@link STALLED_METAL_COMPILER_SECONDS} later, or by
 * that process's last line; otherwise undefined. Only a request in the flow's
 * own time counts, and without that time nothing does: eight flows take this
 * check, and the log holds the whole session, so another flow's stall would
 * otherwise give a flow that failed for its own reasons a second run.
 *
 * The first WebGL context an app makes after the simulator boots has ANGLE
 * build its Metal shaders from source, through MTLCompilerService, which the
 * simulator starts for the app. On GitHub's macOS runners it sometimes never
 * started it (issue #890: on 2026-11-27 and 2026-11-28 the first flow to open
 * the canvas page, linking.yaml, connected and waited 18 seconds with nothing
 * started). ANGLE waits for it on Lynx's engine thread, where Angular runs, so
 * the canvas page shows none of its results and the app answers no tap:
 * linking.yaml's "Open linking" did nothing. The next flow, in a new app
 * process, got its compiler in about a second, and later ones find the
 * shaders cached and compile nothing.
 *
 * Only a process's first compile counts: once the compiler has started for
 * it, a later compile is no stall, however long after the first it comes. A
 * process that's stuck keeps logging while it waits (XCTest answers Maestro's
 * queries in it, about 100 lines a second on the failing runs), so its own
 * last line is how long it waited. That's its own rather than the log's last
 * line, since a later flow's launchApp may stop a process just after it asked,
 * and the session's log runs on through the flows after it.
 */
export const stalledMetalCompiler = (
  appLog: string,
  ran?: FlowWindow,
): string | undefined => {
  if (ran === undefined) {
    return undefined;
  }
  // Each app process's first request that hasn't begun, and its last line.
  const waiting = new Map<string, number>();
  const started = new Set<string>();
  const lastLine = new Map<string, number>();
  for (const line of appLog.split('\n')) {
    const time = logLineTime(line);
    if (time === undefined) {
      continue;
    }
    const begun = METAL_COMPILE_BEGIN_LINE.exec(line)?.[1];
    if (begun !== undefined) {
      const asked = waiting.get(begun);
      if (asked !== undefined) {
        const seconds = (time - asked) / 1000;
        if (seconds >= STALLED_METAL_COMPILER_SECONDS) {
          return `the simulator took ${Math.round(seconds)}s to start compiling the app's Metal shaders`;
        }
        waiting.delete(begun);
      }
      started.add(begun);
      continue;
    }
    const process = LOG_LINE_PROCESS.exec(line)?.[1];
    if (process === undefined) {
      continue;
    }
    lastLine.set(process, time);
    if (
      METAL_COMPILE_REQUEST_LINE.test(line) &&
      time >= ran.start &&
      time <= ran.end &&
      !started.has(process) &&
      !waiting.has(process)
    ) {
      waiting.set(process, time);
    }
  }
  for (const [process, asked] of waiting) {
    const seconds = ((lastLine.get(process) ?? asked) - asked) / 1000;
    if (seconds >= STALLED_METAL_COMPILER_SECONDS) {
      return `the simulator hadn't started compiling the app's Metal shaders ${Math.round(seconds)}s after the app asked for it`;
    }
  }
  return undefined;
};

/**
 * A photo library add the simulator's Photos daemon hadn't answered
 * this long after the app sent it was held up by the simulator rather than
 * the app. It answers in under a second (0.2s on a passing run of
 * 2026-11-28, 0.1s on a local Simulator), and save-photo.yaml's page gives up
 * after 20 seconds, so the limit sits under that.
 */
const UNANSWERED_PHOTO_SAVE_SECONDS = 15;

/**
 * What PhotoKit logs in the app for each `performChanges` it sends to
 * the Photos daemon, and for its reply, both with the change's ID.
 */
const PHOTO_CHANGE_SENT = /PhotoKit changes: \[([0-9A-F-]+)\] Request sent\b/;
const PHOTO_CHANGE_REPLIED =
  /PhotoKit changes: \[([0-9A-F-]+)\] Reply received\b/;

/**
 * Says so when a photo library change the app sent in `appLog` got no reply
 * for {@link UNANSWERED_PHOTO_SAVE_SECONDS}, by the sending process's own
 * last line or the reply's arrival; otherwise undefined. With `ran`, only a
 * change sent while the flow ran counts.
 *
 * On GitHub's iOS 27.2 Simulator, the Photos daemon sometimes takes an add and never
 * answers it (runs 46191432671, 46200203580 and 46204301352 of 2026-11-28 and
 * 2026-11-29, #927): it logged "Request received" and nothing more, while
 * other runs of the same commit replied in 70ms. It stays stuck for the rest
 * of the boot: the run that saved three times sent two more adds, and the daemon
 * never logged receiving them. So this asks for a restart, and the flow runs
 * again on a simulator booted afresh.
 *
 * What holds it up is the daemon rebuilding the library's thumbnails (the
 * simulator's sample photos and the harness's): each stuck add came while it
 * had started "Rebuilding thumbs for batch of 6 assets" and opened a
 * VideoToolbox tile decompression session, which never finished, and each
 * answered add came without one (#1041). That happened on the first boot in
 * 21 of 33 iOS jobs from 2026-11-27 to 2026-11-29, and on the restarted one in
 * 3 of 21. Restarting only the daemon didn't help: it began the same rebuild.
 *
 * The rebuild came from the runtime's sample photos, whose thumbnails iOS 27
 * migrates and rebuilds on the first boot, HEIC included, so the harness now
 * empties a new simulator's library before it boots (emptySamplePhotoLibrary
 * in ios.ts, #1053). Since then no shard has restarted for it. This check
 * stays for a stall that has another cause.
 */
export const unansweredPhotoSave: DeviceFaultCheck = (appLog, ran) => {
  const sent = new Map<string, { time: number; process: string }>();
  const lastLine = new Map<string, number>();
  const stuck = (seconds: number) => seconds >= UNANSWERED_PHOTO_SAVE_SECONDS;
  const fault = (reason: string): DeviceFault => ({ reason, restart: true });
  for (const line of appLog.split('\n')) {
    const time = logLineTime(line);
    if (time === undefined) {
      continue;
    }
    const process = LOG_LINE_PROCESS.exec(line)?.[1];
    if (process === undefined) {
      continue;
    }
    lastLine.set(process, time);
    const request = PHOTO_CHANGE_SENT.exec(line)?.[1];
    if (request !== undefined) {
      if (ran === undefined || (time >= ran.start && time <= ran.end)) {
        sent.set(request, { time, process });
      }
      continue;
    }
    const reply = PHOTO_CHANGE_REPLIED.exec(line)?.[1];
    const asked = reply === undefined ? undefined : sent.get(reply);
    if (reply !== undefined && asked !== undefined) {
      const seconds = (time - asked.time) / 1000;
      if (stuck(seconds)) {
        return fault(
          `the simulator's Photos daemon took ${Math.round(seconds)}s to answer the app's photo library change`,
        );
      }
      sent.delete(reply);
    }
  }
  for (const { time, process } of sent.values()) {
    const seconds = ((lastLine.get(process) ?? time) - time) / 1000;
    if (stuck(seconds)) {
      return fault(
        `the simulator's Photos daemon hadn't answered the app's photo library change ${Math.round(seconds)}s after the app sent it`,
      );
    }
  }
  return undefined;
};

/**
 * A {@link Flow.deviceFault} that finds whichever of `checks` comes first.
 */
const anyDeviceFault =
  (...checks: DeviceFaultCheck[]): DeviceFaultCheck =>
  (appLog, ran) => {
    for (const check of checks) {
      const fault = check(appLog, ran);
      if (fault) {
        return fault;
      }
    }
    return undefined;
  };

// No flow is a known failure on any platform. Android used to fail both flows
// because Maestro couldn't see flattened Lynx elements, which the fixtures now
// avoid (fixtures/counter.ts), and the iOS lazy route failed because Angular's
// Router skipped every navigation without a `URL` global (now polyfilled by
// the runtime).
export const FLOWS: readonly Flow[] = [
  {
    file: 'app.yaml',
    description: 'renders and handles taps',
    seconds: 16,
  },
  {
    file: 'lazy-route.yaml',
    seconds: 19,
    description: 'loads a lazy route from a routerLink',
  },
  {
    file: 'xelement.yaml',
    seconds: 23,
    description: "renders XElement's input, svg and overlay",
  },
  {
    file: 'main-thread.yaml',
    seconds: 16,
    description:
      'runs a main-thread handler beside a template one, and removes it set to null',
  },
  {
    file: 'background.yaml',
    seconds: 21,
    description: 'runs Angular once and reaches the background thread',
  },
  {
    file: 'gestures.yaml',
    seconds: 30,
    description:
      'measures a pan from the touch and ends a fling, again once the swiped element is put back',
  },
  {
    file: 'http.yaml',
    seconds: 10,
    description: 'loads JSON with HttpClient and httpResource',
  },
  {
    file: 'back-button.yaml',
    description: 'goes back a screen with the back button',
    // Only the app's own Android build has a back handler the runtime turns
    // on (AngularLynxShell in the Android template). iOS has no back button,
    // and Lynx Explorer's leaves the page.
    only: { platform: 'android', host: 'shell' },
  },
  {
    file: 'array-slots.yaml',
    seconds: 15,
    description: 'collects what pop() and splice() took out of an array',
  },
  {
    file: 'storage.yaml',
    seconds: 23,
    description: 'keeps local and secure storage after a restart',
    // Only the app's own builds have the storage modules. Lynx Explorer keeps
    // the values in memory, which a restart empties.
    only: { host: 'shell' },
  },
  {
    file: 'clipboard.yaml',
    seconds: 14,
    description: 'copies text to the clipboard and reads it back',
    // Only the app's own builds have the clipboard module. Lynx Explorer
    // rejects the copy.
    only: { host: 'shell' },
  },
  {
    file: 'file-picker.yaml',
    seconds: 29,
    description: "opens the platform's document picker and closes it",
    // Only the app's own builds have the file picker module, and only with
    // angular.json's filePicker, which the harness sets. In Lynx Explorer,
    // pick() rejects with unavailable.
    only: { host: 'shell' },
    deviceFault: slowDocumentPickerLaunch,
  },
  {
    file: 'store-review.yaml',
    seconds: 29,
    description: "asks for the store's rating prompt, which iOS shows",
    // Only the app's own builds have the store review module, and only
    // with angular.json's storeReview, which the harness sets. Lynx
    // Explorer has none, and request() resolves without a prompt.
    only: { host: 'shell' },
    deviceFault: slowRatingPromptLaunch,
  },
  {
    file: 'apple-sign-in.yaml',
    seconds: 22,
    description:
      "opens Sign in with Apple's sheet, which iOS answers with its Apple Account alert",
    // Only the app's own iOS build has the module, and only with
    // angular.json's signInWithApple, which the harness sets. Lynx Explorer
    // and Android have none.
    only: { platform: 'ios', host: 'shell' },
  },
  {
    file: 'tracking.yaml',
    seconds: 27,
    description:
      "asks whether the app may track, through iOS's App Tracking Transparency prompt",
    // Only the app's own builds have the tracking module, and only with
    // permissions.tracking, which the harness asks for. Lynx Explorer has
    // none, and answers unsupported.
    only: { host: 'shell' },
    // Through the canvas page, as linking.yaml. It can be the first flow
    // there on its shard: on run 46230656420 (#1041) the simulator took 22s
    // to start the Metal compiler, so "Open linking" did nothing.
    deviceFault: stalledMetalCompiler,
  },
  {
    file: 'wifi.yaml',
    seconds: 27,
    description:
      "reads the phone's Wi-Fi network, after asking for the person's location",
    // Only the app's own builds have the Wi-Fi module, and only with
    // angular.json's wifi, which the harness sets. Lynx Explorer has none,
    // and answers unavailable.
    only: { host: 'shell' },
    // Through the canvas page, as linking.yaml.
    deviceFault: stalledMetalCompiler,
  },
  {
    file: 'geolocation.yaml',
    seconds: 23,
    description:
      'finds the phone where the simulator is, after the location prompt',
    // Only the app's own builds have the geolocation module, and only with
    // permissions.location, which the harness asks for. Lynx Explorer has
    // none, and rejects with unavailable. It shares the location prompt
    // with wifi.yaml: it sees the coordinates at once when wifi.yaml's read
    // answered it earlier in the session, and answers it itself otherwise,
    // as on a shard of its own.
    only: { host: 'shell' },
    // Through the canvas page, as linking.yaml.
    deviceFault: stalledMetalCompiler,
  },
  {
    file: 'motion.yaml',
    seconds: 18,
    description: 'reads the motion sensors, which only the emulator has',
    // Only the app's own builds have the motion module, and only with
    // angular.json's motion, which the harness sets. Lynx Explorer has none,
    // and reports no sensors.
    only: { host: 'shell' },
    // It reaches the photo page through the canvas page, whose WebGL
    // context it can be the first flow to make (see stalledMetalCompiler).
    deviceFault: stalledMetalCompiler,
  },
  {
    file: 'linking.yaml',
    seconds: 17,
    description:
      'says which apps it can open, and on Android opens a link in a browser tab',
    // Only the app's own builds have the linking module. In Lynx Explorer,
    // openInApp() rejects and canOpenURL() says no.
    only: { host: 'shell' },
    // It reaches the linking page through the canvas page, whose WebGL
    // context it's often the first flow to make (see stalledMetalCompiler).
    deviceFault: stalledMetalCompiler,
  },
  {
    file: 'app-settings.yaml',
    seconds: 22,
    description:
      "opens the app's own page in the phone's Settings, and comes back",
    // Only the app's own builds have the linking module. In Lynx Explorer,
    // openAppSettings() rejects with unavailable.
    only: { host: 'shell' },
    // Through the canvas page, as linking.yaml.
    deviceFault: stalledMetalCompiler,
  },
  {
    file: 'app-state.yaml',
    seconds: 22,
    description: 'hears the app come back to the front',
    // Only the app's own builds send the app's state. Lynx Explorer sends
    // none, so the app stays active there.
    only: { host: 'shell' },
    // Through the canvas page, as linking.yaml.
    deviceFault: stalledMetalCompiler,
  },
  {
    file: 'canvas.yaml',
    seconds: 17,
    description:
      'draws a texture with WebGL2, a 2D canvas on another, as a texture and through filters, and a video on both, and reads them back',
    // Only the app's own builds have <canvas> and its WebGL module. Lynx
    // Explorer has neither, and its canvas is an empty view.
    only: { host: 'shell' },
    deviceFault: stalledMetalCompiler,
  },
  {
    file: 'video-toggle.yaml',
    seconds: 21,
    description:
      'reads a video as it goes from shown to display: none and back, twice',
    // Only the app's own builds have <video> drawn on a canvas, and the
    // photo page that links to it (see webview.yaml).
    only: { host: 'shell' },
    deviceFault: stalledMetalCompiler,
  },
  {
    file: 'webview.yaml',
    seconds: 25,
    description: "loads and draws a page in XElement's web view",
    // Only the app's own builds, where a web view that isn't linked or
    // registered would go unnoticed (issue #34). In Lynx Explorer, whose
    // navigation bar sits above the app, the canvas page's links are below
    // the bottom of CI's 320x640 Android emulator.
    only: { host: 'shell' },
    deviceFault: anyDeviceFault(slowWebKitLaunch, stalledMetalCompiler),
  },
  {
    file: 'overlays.yaml',
    seconds: 29,
    description:
      'replaces rows holding overlays, the rows dropping theirs first',
    // Only the app's own builds, where the page linking to it is reached
    // (see webview.yaml).
    only: { host: 'shell' },
    deviceFault: stalledMetalCompiler,
  },
  {
    file: 'portal.yaml',
    seconds: 33,
    description:
      'opens a LynxPortal and takes it off the screen with destroy()',
    // On the overlays page, so only the app's own builds (see overlays.yaml).
    only: { host: 'shell' },
    deviceFault: stalledMetalCompiler,
  },
  {
    file: 'photo.yaml',
    seconds: 54,
    description: 'picks a photo and uploads it as a Blob',
    // Only the app's own builds have the picker module. Lynx Explorer
    // rejects with unavailable.
    only: { host: 'shell' },
    deviceFault: anyDeviceFault(slowPhotosPickerLaunch, stalledMetalCompiler),
  },
  {
    file: 'scanner.yaml',
    seconds: 17,
    description:
      "opens LynxBarcodeScanner, which the Simulator's shell says it has no camera for",
    // Only the app's own iOS build: Lynx Explorer has no scanner module, and
    // Android's scanner is Play services', which CI's emulator may open or
    // download (see scanner.yaml).
    only: { platform: 'ios', host: 'shell' },
    deviceFault: stalledMetalCompiler,
  },
  {
    file: 'camera.yaml',
    seconds: 14,
    description:
      "opens LynxImagePicker's camera, which the Simulator's shell says it has no camera for",
    // Only the app's own iOS build: Lynx Explorer has no picker module, and
    // Android's camera is the emulator's camera app, behind a permission
    // prompt (see camera.yaml).
    only: { platform: 'ios', host: 'shell' },
    deviceFault: stalledMetalCompiler,
  },
  {
    file: 'globals.yaml',
    seconds: 15,
    description:
      'has the globals main-thread-globals.d.ts declares and its stand-ins, and no others',
  },
  {
    file: 'recycled-list.yaml',
    seconds: 18,
    description:
      'builds a screen of rows, not all 500, for an @for in a <list recycle>',
  },
  {
    file: 'contacts.yaml',
    seconds: 55,
    description:
      "picks a contact, a number and an address with LynxContacts' picker, and reads the address book",
    // Only the app's own builds: Lynx Explorer has no contacts modules. The
    // harness adds a contact to the Android emulator's empty address book.
    only: { host: 'shell' },
    deviceFault: slowContactsPickerLaunch,
  },
  {
    file: 'calendar.yaml',
    seconds: 35,
    description: "opens LynxCalendar's event editor and cancels it",
    // Only the app's own iOS build: Lynx Explorer has no calendar module,
    // and CI's Android emulator has no calendar app with an account to
    // open the editor in.
    only: { platform: 'ios', host: 'shell' },
    deviceFault: slowEventEditorLaunch,
  },
  {
    file: 'record-audio.yaml',
    seconds: 24,
    description:
      'records from the microphone with LynxAudioRecorder, after asking for it',
    // Only the app's own builds have the audio recorder module, and only
    // with angular.json's permissions.microphone, which the harness sets.
    // Lynx Explorer answers unavailable.
    only: { host: 'shell' },
    // Through the canvas page, as motion.yaml.
    deviceFault: stalledMetalCompiler,
  },
  {
    file: 'play-audio.yaml',
    seconds: 30,
    description:
      'plays a track with LynxAudioPlayer, and on through the home screen',
    // Only the app's own builds have the player module. Lynx Explorer
    // answers unavailable.
    only: { host: 'shell' },
  },
  {
    file: 'background-location.yaml',
    seconds: 40,
    description:
      'follows the phone with a watch that goes on through the home screen',
    // Only the app's own builds have the geolocation module, and the
    // background mode or service only with angular.json's
    // backgroundLocation, which the harness sets. Lynx Explorer answers
    // unavailable.
    only: { host: 'shell' },
  },
  {
    file: 'region.yaml',
    seconds: 45,
    description:
      'hears the phone enter and leave an area, after asking for the location all the time',
    // Only the app's own builds have the area code, and only with
    // angular.json's permissions.locationAlways, which the harness sets.
    // Lynx Explorer answers unavailable.
    only: { host: 'shell' },
  },
  {
    file: 'save-photo.yaml',
    seconds: 34,
    description: 'saves a photo to the library with LynxPhotoLibrary',
    // Only the app's own builds have the photo library module. Lynx Explorer
    // rejects with unavailable.
    only: { host: 'shell' },
    // Once, as for every flow: it ran again twice while the sample photos'
    // thumbnail rebuild could outlast a reboot, which emptying a new
    // simulator's library stopped (see unansweredPhotoSave).
    deviceFault: anyDeviceFault(unansweredPhotoSave, stalledMetalCompiler),
  },
];

/**
 * A made-up app log in which a process asked the Metal compiler for shaders
 * and was still waiting 12 seconds later, for {@link checkCanvasFlows}.
 */
const METAL_STALL_LOG = [
  '2026-11-29 06:25:19.647066+0000 0x1e686    Default     0x0                  47366  0    myapp: (Metal) Metal Compiling Shader',
  '2026-11-29 06:25:31.647066+0000 0x1e686    Default     0x0                  47366  0    myapp: (Lynx) still waiting',
].join('\n');

/**
 * Fails the run when a flow that opens the canvas page can't tell a Metal
 * compiler the simulator never started from the app's own failure (see
 * {@link stalledMetalCompiler}). Whichever such flow comes first on a shard
 * makes the app's first WebGL context, so each needs the check: tracking.yaml
 * went without it, and failed now and then on a tap the stall swallowed
 * (#1041). Checking here, before any flow runs, catches a new flow that leaves
 * it out on its first run rather than as a flake weeks later.
 */
/**
 * A Maestro tap on "Open canvas", in any form a flow can write it: the
 * command's value plain or quoted (`tapOn: 'Open canvas'`), or the `text` of
 * a `tapOn` map.
 */
const OPENS_CANVAS = /^\s*-?\s*(?:tapOn|text):\s*(['"]?)Open canvas\1\s*$/m;

const checkCanvasFlows = (flows: readonly Flow[]) => {
  const ran = {
    start: Date.parse('2026-11-29T06:25:00Z'),
    end: Date.parse('2026-11-29T06:26:00Z'),
  };
  const unguarded = flows.filter(
    (flow) =>
      OPENS_CANVAS.test(
        readFileSync(
          path.join(REPO_ROOT, 'packages/e2e/native', flow.file),
          'utf8',
        ),
      ) && !flow.deviceFault?.(METAL_STALL_LOG, ran),
  );
  if (unguarded.length > 0) {
    throw new CheckError(
      `${unguarded.map((flow) => `native/${flow.file}`).join(', ')} open${unguarded.length === 1 ? 's' : ''} the canvas page without stalledMetalCompiler in its deviceFault (src/native/maestro.ts). Add it, as linking.yaml has.`,
    );
  }
};

/**
 * The photo native/photo.yaml picks, which the harness adds to the device's
 * library before the flows run: an Android emulator has none, and Maestro's
 * own `addMedia` can't find a file when it runs several flows at once ("not
 * found in workspace", Maestro 2).
 */
export const LIBRARY_PHOTO = path.join(
  REPO_ROOT,
  'packages/e2e/native/photo.jpg',
);

/**
 * One of `count` parts of a host's flows, numbered from 1, for CI to run on
 * that many machines at once (`run-native.ts --shard 1/2`). Every opt-in
 * feature adds flows, and on one simulator the iOS job's flows ran into its
 * limit (#1028).
 */
export type Shard = { readonly index: number; readonly count: number };

/** Reads `--shard`'s `<index>/<count>`, such as `1/2`. */
export const parseShard = (value: string): Shard | undefined => {
  const match = /^(\d+)\/(\d+)$/.exec(value);
  if (!match) {
    return undefined;
  }
  const [index, count] = [Number(match[1]), Number(match[2])];
  return index >= 1 && index <= count ? { index, count } : undefined;
};

/**
 * What a flow with no {@link Flow.seconds} of its own counts as when the
 * flows are split between shards: a little over the flows' median (about
 * 22s), since a new flow usually opens a system sheet, and those are the
 * slower ones.
 */
export const DEFAULT_FLOW_SECONDS = 30;

/**
 * The time iOS shard 1 spends on its own after the flows: e2e.yml's "the iOS
 * shell with code left out" step, which builds two more shells (a median of
 * 80s on the PR runs of 2026-11-29). The split counts it as shard 1's head
 * start, so that shard takes fewer flows.
 */
export const IOS_FIRST_SHARD_SECONDS = 80;

/**
 * Splits `flows` between `count` shards so they take about as long: each
 * flow, the longest first, goes to the shard with the least time so far,
 * which starts at `headStart` for shard 1 (see {@link IOS_FIRST_SHARD_SECONDS}).
 *
 * Every other flow, as the shards took before, left the slow flows wherever
 * their position put them: one shard's flows took minutes longer than the
 * other's on most runs. It's deterministic, so a flow stays on its shard from
 * run to run until a time or the list changes, and a tie goes to the flow
 * earlier in the list and the lower shard. Each shard runs its flows in the
 * list's order, as a run without shards does, so a flow finds the device as
 * the comments in the list describe (geolocation.yaml, for one, finds the
 * location prompt already answered when wifi.yaml ran before it).
 */
export const splitIntoShards = (
  flows: readonly Flow[],
  count: number,
  headStart = 0,
): Flow[][] => {
  const loads = Array.from({ length: count }, (_, index) =>
    index === 0 ? headStart : 0,
  );
  const shardOf = new Map<Flow, number>();
  const longestFirst = flows
    .map((flow, position) => ({
      flow,
      position,
      seconds: flow.seconds ?? DEFAULT_FLOW_SECONDS,
    }))
    .sort((a, b) => b.seconds - a.seconds || a.position - b.position);
  for (const { flow, seconds } of longestFirst) {
    const lightest = loads.indexOf(Math.min(...loads));
    loads[lightest] += seconds;
    shardOf.set(flow, lightest);
  }
  return loads.map((_, index) =>
    flows.filter((flow) => shardOf.get(flow) === index),
  );
};

/**
 * The flows to run on a platform's host, or on its `shard`, split by their
 * times ({@link splitIntoShards}). The iOS shell's shard 1 starts with
 * {@link IOS_FIRST_SHARD_SECONDS}: that's the job that builds the shells with
 * code left out. Explorer's flows run in the same jobs, only on nightly
 * runs, so they're split without it.
 */
export const flowsFor = (
  platform: Platform,
  host: Pick<NativeHost, 'kind'>,
  shard?: Shard,
): Flow[] => {
  const flows = FLOWS.filter(
    ({ only }) =>
      (only?.platform === undefined || only.platform === platform) &&
      (only?.host === undefined || only.host === host.kind),
  );
  if (!shard) {
    return flows;
  }
  const headStart =
    platform === 'ios' && host.kind === 'shell' ? IOS_FIRST_SHARD_SECONDS : 0;
  return splitIntoShards(flows, shard.count, headStart)[shard.index - 1]!;
};

/**
 * What became of one flow in a Maestro run. A flow is `not-run` when Maestro
 * never reported on it: it hung, or it stopped before reaching the flow.
 */
export type FlowOutcome =
  | { readonly status: 'passed' }
  | { readonly status: 'failed' | 'not-run'; readonly reason: string };

/** Turns a flow's outcome into a failure message, or undefined if it's fine. */
export const judgeFlow = (
  flow: Flow,
  platform: Platform,
  outcome: FlowOutcome,
): string | undefined => {
  // A flow that never ran says nothing about the app, known failure or not.
  if (outcome.status === 'not-run') {
    return `native/${flow.file} (the app ${flow.description}) didn't run: ${outcome.reason}`;
  }
  const knownFailure = flow.knownFailure?.[platform];
  if (knownFailure) {
    if (outcome.status === 'passed') {
      return `native/${flow.file} (the app ${flow.description}) now passes on ${platform}, but is marked as a known failure (${knownFailure}). Remove it from knownFailure in src/native/maestro.ts, and close the bug's issue once no platform has it.`;
    }
    console.warn(`! native/${flow.file} failed as expected: ${knownFailure}`);
    return undefined;
  }
  return outcome.status === 'passed'
    ? undefined
    : `the app ${flow.description} check failed (native/${flow.file}): ${outcome.reason}`;
};

export type FlowRunOptions = {
  readonly device: string;
  readonly appId: string;
  readonly host: NativeHost;
  /**
   * Maestro writes each run's flows here, in a folder per run: every flow's
   * `takeScreenshot` images, commands and logs.
   */
  readonly outputDir: string;
  readonly logFile: string;
  /** Saves a screenshot of the device to `file`, for a run that hung. */
  readonly screenshot: (file: string) => Promise<void>;
  /**
   * The app's log so far, for the flows' {@link Flow.deviceFault}. Without
   * it, a flow that failed isn't run again.
   */
  readonly appLog?: () => string;
  /**
   * Brings the device back after Maestro lost it (see
   * {@link DEVICE_LOST_RETRIES}), or after a device fault that lasts until
   * it restarts (see {@link DeviceFault}), before the flows that failed run
   * again. The iOS Simulator restarts.
   */
  readonly recover?: () => Promise<void>;
};

/**
 * How long Maestro gives its XCTest driver to start. Its default is 15s. On
 * GitHub's macOS runners the first start (which installs the driver on the
 * fresh simulator) takes longer, and every flow then failed with "iOS driver
 * not ready in time" before touching the app.
 */
const DRIVER_STARTUP_TIMEOUT_MS = Number(
  process.env['MAESTRO_DRIVER_STARTUP_TIMEOUT'] ?? 180_000,
);

/**
 * The longest one flow may take. The slowest to pass in ten iOS and Android
 * CI jobs' logs took 97s. One that fails stops at the wait it failed on, the
 * longest of which is webview.yaml's 120s for WebKit's processes to start
 * (issue #633), after about 15s of opening the app and its pages; the next
 * is open-app.yaml's for Explorer, tried three times, at about 90s.
 */
const FLOW_TIMEOUT_MS = 4 * 60_000;

/**
 * How long Maestro may go without finishing a flow before the harness
 * counts it as hung and stops it: room for the driver to start, which it
 * does before the first flow, and for a flow. A hang used to run until
 * GitHub killed the job hours later, without the logs to say where: one PR's
 * iOS job sat in the Layer 6 step for over 80 minutes.
 */
const STALL_TIMEOUT_MS = DRIVER_STARTUP_TIMEOUT_MS + FLOW_TIMEOUT_MS;

/**
 * {@link STALL_TIMEOUT_MS} for messages, to a tenth of a minute.
 */
const stallMinutes = Math.round(STALL_TIMEOUT_MS / 6_000) / 10;

/**
 * The line Maestro prints for each finished flow when it runs them as a
 * suite:
 *
 *   [Passed] app (4s)
 *   [Failed] http (19s) (Assertion is false: "HTTP: pong/pong" is visible)
 *
 * The name is the flow's file name, since none of our flows sets `name:`. A
 * flow that passed with warnings ends in "(Warning)".
 */
const RESULT_LINE =
  /^\[(Passed|Failed)\] (\S+)(?: \(\d[^)]*\))?(?: \((.*)\))?$/;

/**
 * Lines that show Maestro is getting on: the driver started, or a flow
 * finished. They restart the stall timeout.
 */
const PROGRESS_LINE = /^(Waiting for flows to complete|\[(Passed|Failed)\] )/;

/**
 * What Maestro prints when its XCTest driver didn't start on the simulator in
 * time. The flows then fail before touching the app, so they say nothing
 * about the app.
 */
const DRIVER_NOT_READY = 'iOS driver not ready in time';

/**
 * How many times flows are run again when Maestro's iOS driver didn't start.
 * Once wasn't enough: on #35's CI run and the 2026-10-18 nightly (#31) the
 * driver missed its timeout twice in a row, and on #35's run a third start
 * succeeded.
 */
const DRIVER_RETRIES = 2;

/**
 * How many times the flows left over are run again after Maestro hung. Like
 * the driver errors above, the hangs seen so far were in Maestro rather than
 * the app: in 7 of 60 runs the Android job's Maestro sat 6 to 18 minutes in
 * launchApp's permission setup, talking to the emulator over adb, before it
 * launched anything (open-app.yaml now skips that). A new session gets past
 * such a hang; one that comes back fails the host.
 */
const STALL_RETRIES = 1;

/**
 * How many times a flow that failed runs again when its
 * {@link Flow.deviceFault} finds the device at fault. Once: a stall like
 * issue #633's was over by the next session, and a second failure is more
 * likely the app's.
 */
const DEVICE_FAULT_RETRIES = 1;

/**
 * What Maestro reports for a flow when it lost the device: its XCTest driver
 * stopped answering, so the command it was running, and every flow after it,
 * failed without reaching the app. Maestro prints no reason for these on its
 * result lines, only in the JUnit report.
 */
const DEVICE_LOST = /DeviceUnreachableException|Device became unreachable/;

/**
 * How many times the flows that failed in a session where Maestro lost the
 * device run again, after {@link FlowRunOptions.recover}. Once, as for
 * {@link DEVICE_FAULT_RETRIES}. On a PR's run of 2026-11-27 (#862), the app
 * the simulator launched for the first flow sat on a blank screen and logged
 * nothing at all, the simulator having taken 24 seconds to start its
 * process. The flow failed, the driver timed out trying to stop the app for
 * the next one, and every flow after it failed in a second, so 18 of 18
 * failed. The same commit passed on a re-run. That counts every failure of
 * the session, not just the ones Maestro blamed on the device: the flows
 * before it can have failed on the same stall, as app.yaml did. A flow still
 * runs again at most {@link DEVICE_FAULT_RETRIES} times (or its own
 * {@link Flow.deviceFaultRetries}) for either kind of
 * device fault.
 */
const DEVICE_LOST_RETRIES = 1;

/**
 * Runs `flows` against a booted simulator or emulator in one Maestro session.
 * Maestro is a standalone CLI (https://maestro.mobile.dev), installed by CI
 * with its install script; it isn't an npm package.
 *
 * One session per host rather than per flow: on GitHub's macOS runners, each
 * `maestro test` took 36 seconds (the median; up to 112) to start its XCTest
 * driver, about as long as the flow it then ran, so a session per flow cost
 * the iOS job about 9 minutes. Every flow still starts from a fresh app
 * process: they all open the app with open-app.yaml, whose launchApp stops it
 * first, as it did when each flow had its own session.
 */
const runMaestro = (
  flows: readonly Flow[],
  { device, appId, host, outputDir, logFile }: FlowRunOptions,
  run: number,
): Promise<RunResult> => {
  mkdirSync(outputDir, { recursive: true });
  return runAllowFailure(
    'maestro',
    [
      '--device',
      device,
      'test',
      // Plain result lines for RESULT_LINE.
      '--no-ansi',
      '-e',
      `APP_ID=${appId}`,
      '-e',
      `OPEN_WITH=${host.kind}`,
      '-e',
      `BUNDLE_URL=${host.kind === 'explorer' ? host.bundleUrl : ''}`,
      // What native/globals.yaml expects the globals page to list.
      '-e',
      `MAIN_THREAD_GLOBALS=${expectedMainThreadGlobals()}`,
      // Asking for a report also makes Maestro run a single flow as a suite,
      // so a retry of one flow prints the same result lines.
      '--format',
      'junit',
      '--output',
      path.join(outputDir, `report-${run}.xml`),
      // Maestro 2 saves `takeScreenshot` images here, and refuses paths
      // outside it.
      '--test-output-dir',
      outputDir,
      '--debug-output',
      outputDir,
      ...flows.map((flow) =>
        path.join(REPO_ROOT, 'packages/e2e/native', flow.file),
      ),
    ],
    {
      cwd: REPO_ROOT,
      logFile,
      env: {
        ...process.env,
        // Maestro sends usage analytics and prints promotional banners by
        // default; neither belongs in a test run.
        MAESTRO_CLI_NO_ANALYTICS: '1',
        MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED: 'true',
        MAESTRO_DRIVER_STARTUP_TIMEOUT: String(DRIVER_STARTUP_TIMEOUT_MS),
      },
      timeout: { ms: STALL_TIMEOUT_MS, progress: PROGRESS_LINE },
    },
  );
};

/**
 * Each failed flow's message in Maestro's JUnit report, by the flow's name,
 * or an empty map if there's no report. The report has a reason for every
 * failure, where Maestro's result lines leave some out (see
 * {@link DEVICE_LOST}).
 */
const reportFailures = (report: string): Map<string, string> => {
  const failures = new Map<string, string>();
  if (!existsSync(report)) {
    return failures;
  }
  const testCase =
    /<testcase id="([^"]+)"[^>]*>\s*<failure>([\s\S]*?)<\/failure>/g;
  for (const [, id, message] of readFileSync(report, 'utf8').matchAll(
    testCase,
  )) {
    failures.set(id!, message!.trim());
  }
  return failures;
};

/**
 * The flows Maestro reported on in `output`, with how each went. A failure
 * with no reason on its result line takes the first line of its message in
 * `reported` (from {@link reportFailures}).
 */
const parseResults = (
  output: string,
  flows: readonly Flow[],
  reported: ReadonlyMap<string, string> = new Map(),
) => {
  const results = new Map<Flow, FlowOutcome>();
  for (const line of stripVTControlCharacters(output).split('\n')) {
    const match = RESULT_LINE.exec(line.trim());
    const flow =
      match &&
      flows.find(
        (candidate) => path.basename(candidate.file, '.yaml') === match[2],
      );
    if (flow) {
      results.set(
        flow,
        match[1] === 'Passed'
          ? { status: 'passed' }
          : {
              status: 'failed',
              reason:
                match[3] ??
                reported.get(match[2]!)?.split('\n')[0] ??
                'Maestro gave no reason',
            },
      );
    }
  }
  return results;
};

/**
 * The end of `text`, at most `count` lines.
 */
const lastLines = (text: string, count: number) =>
  text.trimEnd().split('\n').slice(-count).join('\n');

/**
 * The log of Maestro's latest session in `outputDir`. It records every
 * command as it starts, unlike Maestro's output, which has a line per
 * finished flow.
 */
const latestMaestroLog = (outputDir: string): string | undefined => {
  const sessions = path.join(outputDir, '.maestro/tests');
  if (!existsSync(sessions)) {
    return undefined;
  }
  // Session folders are named by their start time, so the last sorts last.
  const latest = readdirSync(sessions).sort().at(-1);
  const log = latest && path.join(sessions, latest, 'maestro.log');
  return log && existsSync(log) ? log : undefined;
};

/** One command in a flow's `commands.json`, as far as the harness reads it. */
type FlowCommand = {
  command?: Record<string, unknown>;
  metadata?: {
    timestamp?: number;
    duration?: number;
    status?: string;
    error?: { message?: string };
  };
};

/**
 * The commands `flow` ran in Maestro's latest session in `outputDir`, or
 * undefined. Maestro writes each flow's commands, with when each started, how
 * long it took and how it ended, to `<outputDir>/<session>/<flow>/commands.json`,
 * a session folder named by its start time.
 */
const flowCommands = (
  outputDir: string,
  flow: Flow,
): FlowCommand[] | undefined => {
  if (!existsSync(outputDir)) {
    return undefined;
  }
  const name = path.basename(flow.file, '.yaml');
  const session = readdirSync(outputDir)
    .filter((entry) => existsSync(path.join(outputDir, entry, name)))
    .sort()
    .at(-1);
  const file = session && path.join(outputDir, session, name, 'commands.json');
  if (!file || !existsSync(file)) {
    return undefined;
  }
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as FlowCommand[];
  } catch {
    // A file Maestro was still writing when it stopped: no commands, so a
    // check that needs them finds no fault.
    return undefined;
  }
};

/**
 * When `flow` ran in Maestro's latest session in `outputDir`, from its first
 * command's start to its last one's end, or undefined.
 */
const flowWindow = (outputDir: string, flow: Flow): FlowWindow | undefined => {
  const times = (flowCommands(outputDir, flow) ?? []).flatMap(({ metadata }) =>
    metadata?.timestamp === undefined
      ? []
      : [metadata.timestamp, metadata.timestamp + (metadata.duration ?? 0)],
  );
  return times.length > 0
    ? { start: Math.min(...times), end: Math.max(...times) }
    : undefined;
};

/**
 * What simctl prints when the simulator didn't start the app it was asked to
 * launch, and said nothing about why.
 */
const SIMULATOR_LAUNCH_FAULT =
  /did not return a process handle nor launch error/;

/**
 * What simctl prints when it crashed in CoreSimulator, the Mac's framework
 * that runs the simulators: an Objective-C exception whose stack goes through
 * CoreSimulator. The app's own crashes can't look like this, since simctl
 * prints only its own, and an app on the simulator doesn't load the Mac's
 * CoreSimulator.
 */
const SIMCTL_CRASH = /uncaught exception[\s\S]*\bCoreSimulator\b/;

/**
 * Says so when the simulator, rather than the app, failed one of `flow`'s
 * commands in Maestro's latest session in `outputDir`; otherwise undefined.
 * Every flow can take it, since every flow opens the app (open-app.yaml).
 *
 * Maestro reports a failed simctl call as "Unknown error", and its `retry`
 * command can't catch one: it retries only Maestro's own failures, and a
 * failed simctl call is an IllegalStateException. So the harness reads the
 * error from the flow's commands, and runs the flow once more. It finds:
 *
 * - `launchApp` failing because the simulator didn't start the app. On
 *   GitHub's macOS runners the simulator sometimes fails to start the app
 *   that Maestro has just stopped: `xcrun simctl launch` gives up after 10 to
 *   15 seconds with "Application launch for '<app>' did not return a process
 *   handle nor launch error" (issue #987: main-thread.yaml and lazy-route.yaml
 *   on runs of 2026-11-28). The flows after it, in the same session, launched
 *   the app at once.
 * - simctl crashing in CoreSimulator ({@link SIMCTL_CRASH}), in any command
 *   that calls it. On the nightly of 2026-11-30 (issue #1090), the simctl
 *   that wifi.yaml's `launchApp` ran crashed as it connected to the
 *   simulators, on a "device pair added" notification (the runner's
 *   simulators include iPhones paired with Apple Watches) that carried no
 *   pair: `NSInternalInconsistencyException`, "Invalid parameter not
 *   satisfying: devicePair". The six flows after it, in the same session,
 *   launched the app at once. Any command that calls simctl connects the same
 *   way first, so a crash there says as little about the app.
 */
export const simulatorFault = (
  outputDir: string,
  flow: Flow,
): string | undefined => {
  const failed = (flowCommands(outputDir, flow) ?? []).filter(
    ({ metadata }) => metadata?.status === 'FAILED',
  );
  const message = ({ metadata }: FlowCommand) => metadata?.error?.message ?? '';
  if (
    failed.some(
      (command) =>
        command.command?.['launchAppCommand'] !== undefined &&
        SIMULATOR_LAUNCH_FAULT.test(message(command)),
    )
  ) {
    return "the simulator didn't start the app";
  }
  return failed.some((command) => SIMCTL_CRASH.test(message(command)))
    ? 'simctl crashed in CoreSimulator'
    : undefined;
};

/**
 * Saves what a maintainer needs to see why Maestro hung, since the CI log
 * only shows that a flow never finished: a screenshot of the device, and the
 * end of Maestro's output and log, where the last command started is the one
 * it hung on. Prints the log's end too. Returns the report's path.
 */
const reportStall = async (
  flow: Flow,
  result: RunResult,
  { outputDir, screenshot }: FlowRunOptions,
  run: number,
) => {
  const report = path.join(outputDir, `hung-${run}.log`);
  await screenshot(path.join(outputDir, `hung-${run}.png`));
  const log = latestMaestroLog(outputDir);
  const logEnd = log
    ? lastLines(readFileSync(log, 'utf8'), 80)
    : '(Maestro wrote no log.)';
  writeFileSync(
    report,
    `Maestro finished no flow for ${stallMinutes} minutes while running native/${flow.file}, so it was stopped.\n\n` +
      `The end of its output:\n${lastLines(result.output, 40)}\n\n` +
      `The end of its log (${log ?? 'none'}):\n${logEnd}\n`,
  );
  console.error(
    `\n! Maestro hung on native/${flow.file}. The end of its log:\n${lastLines(logEnd, 15)}\n(More in ${report}, with a screenshot.)`,
  );
  return report;
};

/**
 * Runs `flows` with {@link runMaestro} and returns each one's outcome, in
 * order. When Maestro stops before reporting on every flow, only the flows
 * it didn't report on run again, in a new session:
 *
 * - up to {@link DRIVER_RETRIES} times when its iOS driver didn't start.
 *   Even with the driver's startup timeout at 180s, it sometimes isn't up in
 *   time on GitHub's macOS runners (the nightly of 2026-10-14 and PR runs on
 *   2026-10-13 and 2026-10-15). It's always the first session on the fresh
 *   simulator, and the next, with the driver installed, gets going.
 * - up to {@link STALL_RETRIES} times when it hung, after saving what it was
 *   doing (see {@link reportStall}).
 *
 * A flow that ran and failed an assertion also runs again, up to
 * {@link DEVICE_FAULT_RETRIES} times, when its {@link Flow.deviceFault}
 * finds the device at fault in the app's log, or when the simulator failed
 * one of its commands (see {@link simulatorFault}). And every flow
 * that failed in
 * a session where Maestro lost the device runs again, once (see
 * {@link DEVICE_LOST_RETRIES}), after the device is brought back. Only these
 * infrastructure errors are retried: any other failed flow fails the run as
 * before.
 */
export const runFlows = async (
  flows: readonly Flow[],
  options: FlowRunOptions,
): Promise<Map<Flow, FlowOutcome>> => {
  checkCanvasFlows(flows);
  const outcomes = new Map<Flow, FlowOutcome>();
  let driverRetries = 0;
  let stallRetries = 0;
  let deviceLostRetries = 0;
  const deviceFaultRetries = new Map<Flow, number>();
  // The failure each flow running again for a device fault had, which stands
  // if the session ends before it runs.
  const deviceFaultFailures = new Map<Flow, FlowOutcome>();
  for (let run = 1; ; run++) {
    const pending = flows.filter((flow) => !outcomes.has(flow));
    // Only this session's part of the app's log counts as a device fault:
    // the log runs for the whole host, so a slow launch an earlier session
    // logged would otherwise rerun a flow that failed this time with WebKit
    // starting normally.
    const appLogStart = options.appLog?.().length ?? 0;
    const result = await runMaestro(pending, options, run);
    const output = result.timedOut?.output ?? result.output;
    const reported = reportFailures(
      path.join(options.outputDir, `report-${run}.xml`),
    );
    const deviceLost =
      deviceLostRetries < DEVICE_LOST_RETRIES &&
      [...reported.values()].some((message) => DEVICE_LOST.test(message));
    const deviceFaulted: Flow[] = [];
    // Whether a device fault this session lasts until the device restarts.
    let restart = false;
    for (const [flow, outcome] of parseResults(output, pending, reported)) {
      // Failed before touching the app, so it runs again.
      if (
        outcome.status === 'failed' &&
        outcome.reason.includes(DRIVER_NOT_READY)
      ) {
        continue;
      }
      // One allowance per flow (DEVICE_FAULT_RETRIES, or the flow's own
      // deviceFaultRetries) for both kinds of device fault, so a flow
      // run again because Maestro lost the device doesn't get another run
      // when its log then shows a slow launch: a flow that fails twice
      // fails the run. The second failure is the one reported, as for any
      // device fault: it happened on a device that answered, where the
      // first can be only Maestro's DeviceUnreachableException. (The first
      // stands only when the session ends before the flow runs again.)
      const retries = deviceFaultRetries.get(flow) ?? 0;
      const allowed = flow.deviceFaultRetries ?? DEVICE_FAULT_RETRIES;
      if (outcome.status === 'failed' && retries < allowed) {
        const fault = deviceLost
          ? 'Maestro lost the device in that session'
          : (simulatorFault(options.outputDir, flow) ??
            flow.deviceFault?.(
              options.appLog?.().slice(appLogStart) ?? '',
              flowWindow(options.outputDir, flow),
            ));
        if (fault) {
          const reason = typeof fault === 'string' ? fault : fault.reason;
          restart ||= typeof fault !== 'string';
          deviceFaultRetries.set(flow, retries + 1);
          deviceFaultFailures.set(flow, outcome);
          console.warn(
            `! native/${flow.file} failed (${outcome.reason}), and ${reason}; running it again (${retries + 1} of ${allowed}).`,
          );
          deviceFaulted.push(flow);
          continue;
        }
      }
      outcomes.set(flow, outcome);
    }
    if (deviceLost && deviceFaulted.length > 0) {
      deviceLostRetries++;
      console.warn(
        `! Maestro lost the device; ${deviceFaulted.length} flow(s) failed in that session, and run again in a new one once the device is back (${deviceLostRetries} of ${DEVICE_LOST_RETRIES}).`,
      );
      await options.recover?.();
    } else if (restart && deviceFaulted.length > 0) {
      console.warn(
        '! That device fault lasts until the device restarts; restarting it before the flow runs again.',
      );
      await options.recover?.();
    }
    const unfinished = pending.filter(
      (flow) => !outcomes.has(flow) && !deviceFaulted.includes(flow),
    );
    if (unfinished.length === 0) {
      if (deviceFaulted.length > 0) {
        continue;
      }
      break;
    }
    const names = unfinished.map((flow) => `native/${flow.file}`).join(', ');
    const [first] = unfinished as [Flow, ...Flow[]];
    let reason: (flow: Flow) => string;
    if (result.timedOut) {
      const report = await reportStall(first, result, options, run);
      if (stallRetries < STALL_RETRIES) {
        stallRetries++;
        console.warn(
          `! Running ${names} again in a new Maestro session (${stallRetries} of ${STALL_RETRIES}).`,
        );
        continue;
      }
      reason = (flow) =>
        flow === first
          ? `Maestro hung on it in ${STALL_RETRIES + 1} sessions, finishing no flow for ${stallMinutes} minutes each time (see ${report})`
          : `Maestro hung on native/${first.file} before it`;
    } else if (result.output.includes(DRIVER_NOT_READY)) {
      if (driverRetries < DRIVER_RETRIES) {
        driverRetries++;
        console.warn(
          `! Maestro's iOS driver didn't start in time; running ${names} again (${driverRetries} of ${DRIVER_RETRIES}).`,
        );
        continue;
      }
      reason = () =>
        `Maestro's iOS driver didn't start in time in ${DRIVER_RETRIES + 1} sessions`;
    } else {
      reason = () =>
        `Maestro exited with code ${result.code} without reporting on it (its output is above)`;
    }
    for (const flow of unfinished) {
      outcomes.set(
        flow,
        deviceFaultFailures.get(flow) ?? {
          status: 'not-run',
          reason: reason(flow),
        },
      );
    }
    for (const flow of deviceFaulted) {
      outcomes.set(flow, deviceFaultFailures.get(flow)!);
    }
    break;
  }
  return new Map(flows.map((flow) => [flow, outcomes.get(flow)!]));
};
