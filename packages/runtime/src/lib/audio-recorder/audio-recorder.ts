import {
  DestroyRef,
  effect,
  inject,
  Injectable,
  type Signal,
  signal,
  untracked,
} from '@angular/core';
import { LynxAppState } from '../app-state/app-state';
import { callOnBackground } from '../background-call';
import { LynxNativeModule } from '../native-module/native-module';
import { base64ToBytes } from '../network/base64';
import { installBlob } from '../network/index';
import { webRecorderHost, type WebRecorderHost } from './web-recorder';

/**
 * The native module of the apps `ng build --platform` makes with angular.json's
 * `permissions.microphone` (`AudioRecorderModule.swift` and
 * `AudioRecorderModule.kt` in `packages/native/templates`).
 */
const AUDIO_RECORDER_MODULE = 'AngularLynxAudioRecorder';

/**
 * The global event those apps send for what a recording does on its own:
 * its level as it records, the system pausing it, and its end once it
 * reaches its `maxDuration` or fails. Its one parameter is an object whose
 * `type` says which, and whose `recording` is the id `start` was given.
 */
const AUDIO_RECORDER_EVENT = 'angularLynxAudioRecorder';

/**
 * Whether the app may record from the microphone:
 * - `granted`: the person allowed it.
 * - `denied`: the person refused, or a policy forbids it. The system doesn't
 *   ask again: only Settings can change it.
 * - `undetermined`: the person hasn't been asked yet. The first
 *   {@link LynxAudioRecorder.start} or
 *   {@link LynxAudioRecorder.requestPermission} asks.
 * - `unsupported`: the host can't record, such as Lynx Explorer or an app
 *   built without angular.json's `permissions.microphone`.
 */
export type MicrophonePermission =
  | 'granted'
  | 'denied'
  | 'undetermined'
  | 'unsupported';

/**
 * Why a recording didn't start or didn't finish:
 * - `unavailable`: the host can't record (see {@link MicrophonePermission}'s
 *   `unsupported`).
 * - `denied`: the person refused the microphone.
 * - `busy`: another recording is open, in this app or, on Android, one the
 *   system won't share the microphone with.
 * - `failed`: anything else; the message has the platform's reason.
 */
export type AudioRecorderErrorCode =
  | 'unavailable'
  | 'denied'
  | 'busy'
  | 'failed';

/** The error {@link LynxAudioRecorder} and its recordings reject with. */
export class AudioRecorderError extends Error {
  constructor(
    readonly code: AudioRecorderErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AudioRecorderError';
  }
}

const DEFAULT_MESSAGES: Record<AudioRecorderErrorCode, string> = {
  unavailable:
    "This host can't record audio. Only the apps `ng build --platform` makes with angular.json's permissions.microphone, and the web preview, can.",
  denied:
    "The person didn't allow the microphone. Only the phone's Settings can change that now.",
  busy: 'Another recording is still open: stop it first.',
  failed: "The recording couldn't be made.",
};

/**
 * The codes the shells send. One a newer shell sends that this runtime
 * doesn't know reads as `failed`, so an app's `switch` on the code stays
 * complete.
 */
const CODES: ReadonlySet<string> = new Set<AudioRecorderErrorCode>([
  'unavailable',
  'denied',
  'busy',
  'failed',
]);

const PERMISSIONS: ReadonlySet<string> = new Set<MicrophonePermission>([
  'granted',
  'denied',
  'undetermined',
  'unsupported',
]);

const toPermission = (value: unknown): MicrophonePermission =>
  PERMISSIONS.has(value as string)
    ? (value as MicrophonePermission)
    : 'unsupported';

const toError = (code: unknown, message?: string): AudioRecorderError => {
  const known = (
    CODES.has(code as string) ? code : 'failed'
  ) as AudioRecorderErrorCode;
  return new AudioRecorderError(known, message ?? DEFAULT_MESSAGES[known]);
};

/** What {@link LynxAudioRecorder.start} takes. */
export type AudioRecordingOptions = {
  /**
   * The longest the recording may be, in milliseconds, not counting the
   * time it's paused. It stops by itself once it's this long, within the
   * tenth of a second its length is measured in: its
   * {@link AudioRecording.state} turns `stopped`, and
   * {@link AudioRecording.stop} resolves with the clip. No limit when left
   * out.
   */
  readonly maxDuration?: number;
};

/**
 * Where a recording is:
 * - `recording`: taking sound from the microphone.
 * - `paused`: by {@link AudioRecording.pause}, or by the system: a phone call
 *   or another app taking the microphone, or the app going to the
 *   background, since a recording only runs in the foreground.
 *   {@link AudioRecording.resume} carries on into the same clip.
 * - `stopped`: ended, by {@link AudioRecording.stop},
 *   {@link AudioRecording.cancel}, its `maxDuration` or an error.
 */
export type AudioRecordingState = 'recording' | 'paused' | 'stopped';

/** A finished recording. */
export type AudioClip = {
  /**
   * Where the file is: a `file://` URL in the app's temporary folder on a
   * phone, which the system may clear once the app isn't running (save the
   * {@link blob} somewhere of the app's choosing to keep it), and a `blob:`
   * URL in the web preview.
   */
  readonly uri: string;
  /** A file name for it, such as `recording-1764380000000.m4a`. */
  readonly name: string;
  /** How long it plays, in milliseconds. */
  readonly durationMs: number;
  /**
   * Its type: `audio/mp4` (AAC in an MPEG-4 file, `.m4a`) on a phone, and
   * whatever the browser records in the web preview, such as `audio/webm`.
   */
  readonly mimeType: string;
  /** Its size, in bytes. */
  readonly size: number;
  /**
   * Its bytes, read from the file, as {@link LynxShare}'s `share({ files })`
   * and an upload (`fetch()`'s body, sent with its type) take them.
   */
  blob(): Promise<Blob>;
};

/** A recording {@link LynxAudioRecorder.start} started. */
export type AudioRecording = {
  /** Where it is. */
  readonly state: Signal<AudioRecordingState>;
  /**
   * How loud the microphone is, from 0 (silence) to 1, about ten times a
   * second while it records, and 0 while it's paused or stopped. It's the
   * loudness in decibels from -60 dBFS to 0 scaled to 0..1, the same on
   * every platform, for drawing a meter or a waveform as the person speaks.
   */
  readonly level: Signal<number>;
  /** How long it is so far, in milliseconds, not counting pauses. */
  readonly durationMs: Signal<number>;
  /**
   * Why it ended by itself, such as the microphone failing, or undefined
   * while it runs and once it ended as asked. {@link stop} rejects with it.
   */
  readonly error: Signal<AudioRecorderError | undefined>;
  /** Pauses it. Does nothing unless it's `recording`. */
  pause(): Promise<void>;
  /** Carries on after a pause, into the same clip. Does nothing unless it's `paused`. */
  resume(): Promise<void>;
  /**
   * Ends it and resolves with the clip. Once it has ended by itself
   * (`maxDuration`), resolves with that clip; once it failed, rejects with
   * its {@link error}. Calling it again resolves with the same clip.
   */
  stop(): Promise<AudioClip>;
  /**
   * Ends it and deletes what it recorded. After it, {@link stop} rejects.
   * Does nothing once it's stopped.
   */
  cancel(): Promise<void>;
};

/**
 * A clip as the shells and the web preview describe it, before it gets its
 * {@link AudioClip.blob}.
 */
export type RawClip = {
  readonly uri: string;
  readonly name: string;
  readonly durationMs: number;
  readonly mimeType: string;
  readonly size: number;
};

/**
 * What a recording hears from the host as it runs, other than the answers
 * to its own calls.
 */
export type RecordingSink = {
  /** Its level (0..1) and length so far. */
  level(level: number, durationMs: number): void;
  /** The system paused it. */
  paused(): void;
  /** It ended on its own, with its clip or why it failed. */
  ended(result: { clip: RawClip } | { error: AudioRecorderError }): void;
};

/**
 * Where a recording records: the shells' module, or the browser in the web
 * preview. Each call rejects with an {@link AudioRecorderError}.
 */
export type RecorderHost = {
  permission(): Promise<MicrophonePermission>;
  requestPermission(): Promise<MicrophonePermission>;
  start(
    id: number,
    options: { maxDuration?: number },
    sink: RecordingSink,
  ): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<RawClip>;
  cancel(): Promise<void>;
  blob(clip: RawClip): Promise<Blob>;
};

/** What the shells' module answers with: its result, or `{ error, message }`. */
type Answer = {
  readonly permission?: string;
  readonly clip?: RawClip;
  readonly base64?: string;
  readonly error?: string;
  readonly message?: string;
};

type NativeEvent =
  | {
      readonly type: 'level';
      readonly recording: number;
      readonly level: number;
      readonly durationMs: number;
    }
  | { readonly type: 'paused'; readonly recording: number }
  | {
      readonly type: 'ended';
      readonly recording: number;
      readonly clip?: RawClip;
      readonly error?: string;
      readonly message?: string;
    };

type GlobalEventEmitter = {
  addListener(name: string, listener: (event: NativeEvent) => void): unknown;
  removeListener(name: string, listener: (event: NativeEvent) => void): unknown;
};

/**
 * Calls the shells' module, which answers through a callback on the
 * background thread, where `NativeModules` lives (callNativeModuleAsync in
 * background-call.ts keeps the callback there).
 */
const callModule = async (
  method: string,
  args: readonly unknown[],
): Promise<Answer> => {
  let answer: Answer | undefined;
  try {
    answer = (await callOnBackground(
      'callNativeModuleAsync',
      AUDIO_RECORDER_MODULE,
      method,
      [...args],
    )) as Answer | undefined;
  } catch {
    throw new AudioRecorderError('unavailable', DEFAULT_MESSAGES.unavailable);
  }
  if (answer?.error !== undefined) throw toError(answer.error, answer.message);
  return answer ?? {};
};

/**
 * The shells' module, with the recording its events are for. Events for a
 * recording the runtime has let go of, such as one a newer start replaced,
 * are dropped, as are all of them once `destroyRef` is destroyed.
 */
const nativeHost = (
  emitter: GlobalEventEmitter | undefined,
  destroyRef: DestroyRef,
): RecorderHost => {
  let current: { id: number; sink: RecordingSink } | undefined;
  /**
   * Set once the injector that made the recorder is destroyed, such as when
   * the testing library renders another app, or a host starts the app again
   * in the same LynxView. An event after that is the next app's: this
   * recorder's recordings are gone with the app.
   */
  let destroyed = false;
  const listener = (event: NativeEvent) => {
    if (destroyed || !current || event?.recording !== current.id) return;
    const { sink } = current;
    if (event.type === 'level') {
      sink.level(Number(event.level) || 0, Number(event.durationMs) || 0);
    } else if (event.type === 'paused') {
      sink.paused();
    } else if (event.type === 'ended') {
      current = undefined;
      sink.ended(
        event.clip
          ? { clip: event.clip }
          : { error: toError(event.error, event.message) },
      );
    }
  };
  // Listening first means an event that comes while start() waits for its
  // answer still reaches the recording.
  const added = Promise.resolve().then(() =>
    emitter?.addListener(AUDIO_RECORDER_EVENT, listener),
  );
  void added.catch(() => {
    // Without a background thread there are no global events to hear.
  });
  destroyRef.onDestroy(() => {
    destroyed = true;
    /**
     * Takes the listener off, after an addition that failed too: the main
     * thread's relay counts the listener before it sends the addition, and
     * keeps it until it's taken off.
     */
    const remove = () =>
      emitter?.removeListener(AUDIO_RECORDER_EVENT, listener);
    // Taken off too, so the emitter, and the relay that keeps the listener
    // for it, let go of this recorder. The same function reaches the one
    // that was added. An event sent before it's gone finds the recorder
    // destroyed, and does nothing.
    void added.then(remove, remove).catch(() => {
      // Without a background thread nothing was added.
    });
  });
  const clipOf = (answer: Answer): RawClip => {
    if (!answer.clip) {
      throw new AudioRecorderError('failed', DEFAULT_MESSAGES.failed);
    }
    return answer.clip;
  };
  return {
    permission: async () =>
      toPermission((await callModule('permission', [])).permission),
    requestPermission: async () =>
      toPermission((await callModule('requestPermission', [])).permission),
    start: async (id, options, sink) => {
      current = { id, sink };
      try {
        await callModule('start', [{ ...options, recording: id }]);
      } catch (error) {
        current = undefined;
        throw error;
      }
    },
    pause: async () => void (await callModule('pause', [])),
    resume: async () => void (await callModule('resume', [])),
    stop: async () => {
      current = undefined;
      return clipOf(await callModule('stop', []));
    },
    cancel: async () => {
      current = undefined;
      await callModule('cancel', []);
    },
    blob: async (clip) => {
      const { base64 } = await callModule('read', [{ uri: clip.uri }]);
      if (base64 === undefined) {
        throw new AudioRecorderError(
          'failed',
          `${clip.name} couldn't be read. The system may have cleared the app's temporary folder.`,
        );
      }
      // Not every app's main thread has a Blob (network/enable.ts), and an
      // app that records needn't name it, so the recorder brings it. It's
      // only installed where it's missing.
      installBlob(globalThis as unknown as Record<string, unknown>);
      return new Blob([base64ToBytes(base64)], { type: clip.mimeType });
    },
  };
};

/**
 * Records audio from the microphone, for voice notes, voice messages or a
 * meeting to transcribe: {@link start} starts a recording, whose
 * {@link AudioRecording.level} follows how loud the person is, and whose
 * {@link AudioRecording.stop} resolves with the clip, a file the app can
 * share with `LynxShare` or upload.
 *
 * - **iOS:** `AVAudioRecorder`, recording AAC into an `.m4a` file
 *   (`audio/mp4`), through an `AVAudioSession` it puts back once the
 *   recording ends.
 * - **Android:** `MediaRecorder`, recording AAC into an MPEG-4 file
 *   (`audio/mp4`), asking for `RECORD_AUDIO` with Android's prompt.
 * - **The web preview:** the browser's `MediaRecorder`, in whatever format it
 *   records (`audio/webm` in Chrome, `audio/mp4` in Safari).
 * - **Elsewhere** (Lynx Explorer, an app without the option):
 *   {@link permission} is `unsupported`, and {@link start} rejects with
 *   `unavailable`.
 *
 * A recording only runs while the app is in the foreground: the system
 * pauses it when the app goes to the background, and the app can
 * {@link AudioRecording.resume} it once it's back.
 *
 * The native module is in an app only when angular.json's build options set
 * `permissions.microphone`, the reason iOS shows
 * (`NSMicrophoneUsageDescription`), which also declares Android's
 * `RECORD_AUDIO`. The testing library's `setMicrophonePermission()` and
 * `setRecordedAudio()` steer a spec's recordings.
 *
 * @usageNotes
 * ```jsonc
 * // angular.json, in the build target's options
 * "permissions": { "microphone": "Records your voice notes" }
 * ```
 *
 * ```typescript
 * // Injected in a field: a method has no injection context.
 * readonly #recorder = inject(LynxAudioRecorder);
 * readonly recording = signal<AudioRecording | undefined>(undefined);
 *
 * async record() {
 *   this.recording.set(await this.#recorder.start({ maxDuration: 120_000 }));
 * }
 *
 * async send() {
 *   const clip = await this.recording()!.stop();
 *   // A Blob body is sent with its type, audio/mp4. Lynx has no FormData.
 *   await fetch(`https://example.com/notes/${clip.name}`, {
 *     method: 'PUT',
 *     body: await clip.blob(),
 *   });
 * }
 * ```
 */
@Injectable({ providedIn: 'root' })
export class LynxAudioRecorder {
  readonly #host: RecorderHost;
  readonly #permission = signal<MicrophonePermission>('undetermined');
  /**
   * Whether the app may record, kept up to date each time the app comes back
   * to the foreground, since the person can change it in Settings
   * meanwhile. Reading it never asks.
   */
  readonly permission: Signal<MicrophonePermission> =
    this.#permission.asReadonly();

  /**
   * How many requests and starts have asked the person, so a read of the
   * permission that started before one doesn't overwrite its answer.
   */
  #asked = 0;

  /** The recording that's open, which a second start() refuses. */
  #open?: Recording;
  #recordings = 0;

  constructor() {
    const destroyRef = inject(DestroyRef);
    const web: WebRecorderHost | undefined = webRecorderHost(destroyRef);
    this.#host =
      web ??
      nativeHost(
        inject(LynxNativeModule).getJSModule<GlobalEventEmitter>(
          'GlobalEventEmitter',
        ),
        destroyRef,
      );
    const appState = inject(LynxAppState);
    effect(() => {
      if (appState.active()) untracked(() => void this.#refreshPermission());
    });
  }

  async #refreshPermission(): Promise<void> {
    const asked = this.#asked;
    let permission: MicrophonePermission;
    try {
      permission = await this.#host.permission();
    } catch {
      permission = 'unsupported';
    }
    if (asked === this.#asked) this.#permission.set(permission);
  }

  /**
   * Sets what asking found out. A read that started before, even while this
   * asked, can't overwrite it.
   */
  #decide(permission: MicrophonePermission): void {
    this.#asked++;
    this.#permission.set(permission);
  }

  /**
   * Asks the person for the microphone, if they haven't been asked, and
   * resolves with the {@link permission} after they answer. Once they've
   * refused, the system doesn't ask again: it stays `denied` until they
   * allow it in Settings.
   *
   * {@link start} asks by itself. Call this first to ask at a moment of the
   * app's choosing, such as after a screen that says what the microphone is
   * for.
   */
  async requestPermission(): Promise<MicrophonePermission> {
    this.#asked++;
    try {
      this.#decide(await this.#host.requestPermission());
    } catch {
      this.#decide('unsupported');
    }
    return this.#permission();
  }

  /**
   * Starts recording from the microphone, asking the person for it first if
   * they haven't been asked, and resolves once it records. One recording is
   * open at a time: a second start() while one is rejects with `busy`.
   * Rejects with `denied` when the person refuses, and `unavailable` where
   * the host can't record.
   *
   * @throws RangeError - When `maxDuration` isn't a positive number of
   *   milliseconds.
   */
  async start(options: AudioRecordingOptions = {}): Promise<AudioRecording> {
    const { maxDuration } = options;
    if (
      maxDuration !== undefined &&
      !(Number.isFinite(maxDuration) && maxDuration > 0)
    ) {
      throw new RangeError(
        `maxDuration must be a positive number of milliseconds, not ${maxDuration}.`,
      );
    }
    if (this.#open) {
      throw new AudioRecorderError('busy', DEFAULT_MESSAGES.busy);
    }
    this.#asked++;
    const recording = new Recording(this.#host, () => {
      this.#open = undefined;
    });
    this.#open = recording;
    try {
      await this.#host.start(
        ++this.#recordings,
        maxDuration === undefined
          ? {}
          : { maxDuration: Math.ceil(maxDuration) },
        recording.sink,
      );
    } catch (error) {
      this.#open = undefined;
      if (error instanceof AudioRecorderError && error.code === 'denied') {
        this.#decide('denied');
      }
      if (error instanceof AudioRecorderError && error.code === 'unavailable') {
        this.#decide('unsupported');
      }
      throw error;
    }
    this.#decide('granted');
    return recording.handle;
  }
}

/**
 * A recording, with the host calls behind its handle.
 */
class Recording {
  readonly #host: RecorderHost;
  readonly #closed: () => void;
  readonly #state = signal<AudioRecordingState>('recording');
  readonly #level = signal(0);
  readonly #durationMs = signal(0);
  readonly #error = signal<AudioRecorderError | undefined>(undefined);
  /** The clip once it has ended, which every later stop() resolves with. */
  #clip?: Promise<AudioClip>;
  #canceled = false;
  /** The host call under way, so pause, resume and stop take turns. */
  #queue: Promise<unknown> = Promise.resolve();

  constructor(host: RecorderHost, closed: () => void) {
    this.#host = host;
    this.#closed = closed;
  }

  readonly sink: RecordingSink = {
    level: (level, durationMs) => {
      if (this.#state() !== 'recording') return;
      this.#level.set(Math.min(1, Math.max(0, level)));
      this.#durationMs.set(durationMs);
    },
    paused: () => {
      if (this.#state() !== 'recording') return;
      this.#state.set('paused');
      this.#level.set(0);
    },
    // Only an open recording hears its end: the hosts let go of one as it
    // stops or is canceled.
    ended: (result) => {
      this.#end();
      if ('clip' in result) {
        this.#durationMs.set(result.clip.durationMs);
        this.#clip = Promise.resolve(this.#toClip(result.clip));
      } else {
        this.#error.set(result.error);
        this.#clip = Promise.reject(result.error);
        // stop() hands it on; the recording's error signal says it too.
        this.#clip.catch(() => {});
      }
    },
  };

  readonly handle: AudioRecording = {
    state: this.#state.asReadonly(),
    level: this.#level.asReadonly(),
    durationMs: this.#durationMs.asReadonly(),
    error: this.#error.asReadonly(),
    pause: () =>
      this.#turn(async () => {
        if (this.#state() !== 'recording') return;
        await this.#host.pause();
        if (this.#state() !== 'recording') return;
        this.#state.set('paused');
        this.#level.set(0);
      }),
    resume: () =>
      this.#turn(async () => {
        if (this.#state() !== 'paused') return;
        await this.#host.resume();
        if (this.#state() === 'paused') this.#state.set('recording');
      }),
    stop: () =>
      this.#turn(async () => {
        if (this.#canceled) {
          throw new AudioRecorderError(
            'failed',
            'The recording was canceled, so it has no clip.',
          );
        }
        if (!this.#clip) {
          const clip = this.#host.stop().then((raw) => {
            this.#durationMs.set(raw.durationMs);
            return this.#toClip(raw);
          });
          this.#clip = clip;
          // Ended whether the host answers or not: the next start() opens
          // a new one.
          this.#end();
          clip.catch((error: unknown) =>
            this.#error.set(error as AudioRecorderError),
          );
        }
        return this.#clip;
      }),
    cancel: () =>
      this.#turn(async () => {
        if (this.#state() === 'stopped') return;
        this.#canceled = true;
        this.#end();
        await this.#host.cancel();
      }),
  };

  #end(): void {
    this.#state.set('stopped');
    this.#level.set(0);
    this.#closed();
  }

  #toClip(raw: RawClip): AudioClip {
    const host = this.#host;
    return {
      uri: raw.uri,
      name: raw.name,
      durationMs: raw.durationMs,
      mimeType: raw.mimeType,
      size: raw.size,
      blob: () => host.blob(raw),
    };
  }

  /**
   * Runs `call` once the call before it has settled.
   */
  #turn<T>(call: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(call, call);
    this.#queue = next.catch(() => {});
    return next;
  }
}
