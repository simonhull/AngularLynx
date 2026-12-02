import type { DestroyRef } from '@angular/core';
import type { PlatformType } from '../system-info/system-info';
import {
  AudioRecorderError,
  type MicrophonePermission,
  type RawClip,
  type RecorderHost,
  type RecordingSink,
} from './audio-recorder';

/**
 * Ignores a rejection someone else hands on. Not Promise.allSettled(), which
 * is ES2020: Lynx's main thread runs ES2019.
 */
const ignore = (): void => {};

/** How often the web preview measures the level, as the shells send it. */
const LEVEL_INTERVAL = 100;

/** The quietest level a meter shows, in dBFS: 0 below it, as in the shells. */
const LEVEL_FLOOR_DB = -60;

/**
 * The parts of the browser the web preview's recorder uses. The runtime
 * builds without the DOM's types, since Lynx has no DOM.
 */
type WebMediaStream = {
  getTracks(): readonly { stop(): void }[];
};

type WebMediaRecorder = {
  readonly mimeType: string;
  readonly state: 'inactive' | 'recording' | 'paused';
  ondataavailable: ((event: { readonly data: Blob }) => void) | null;
  onstop: (() => void) | null;
  onerror: ((event: { readonly error?: { message?: string } }) => void) | null;
  start(): void;
  pause(): void;
  resume(): void;
  stop(): void;
};

type WebAnalyzer = {
  readonly fftSize: number;
  getFloatTimeDomainData(array: Float32Array): void;
};

type WebAudioContext = {
  createMediaStreamSource(stream: WebMediaStream): {
    connect(node: WebAnalyzer): void;
  };
  createAnalyser(): WebAnalyzer;
  close(): Promise<void>;
};

type WebWindow = {
  readonly navigator: {
    readonly mediaDevices?: {
      getUserMedia(constraints: { audio: boolean }): Promise<WebMediaStream>;
    };
    readonly permissions?: {
      query(descriptor: { name: string }): Promise<{ readonly state: string }>;
    };
  };
  readonly MediaRecorder?: {
    new (
      stream: WebMediaStream,
      options?: { mimeType?: string },
    ): WebMediaRecorder;
    isTypeSupported?(type: string): boolean;
  };
  readonly AudioContext?: new () => WebAudioContext;
  readonly URL: { createObjectURL(blob: Blob): string };
  /** The page's own document, whose visibility pauses a recording. */
  readonly document?: {
    readonly hidden: boolean;
    addEventListener(type: 'visibilitychange', listener: () => void): void;
    removeEventListener(type: 'visibilitychange', listener: () => void): void;
  };
  /** A clock the system's time changes can't move, for a recording's length. */
  readonly performance: { now(): number };
  setInterval(handler: () => void, ms: number): number;
  clearInterval(id: number): void;
};

type WebGlobal = {
  readonly frameElement?: {
    readonly ownerDocument: { readonly defaultView: WebWindow | null };
  } | null;
  readonly document?: { readonly defaultView: WebWindow | null };
};

/**
 * The window of the page showing the app in Lynx for Web, or undefined
 * elsewhere.
 *
 * Web-core runs the main thread, where Angular runs, in a hidden iframe of
 * the page's origin. The microphone prompt and the recorder belong to the
 * page the person sees, so the recorder records there, as the image picker
 * opens its dialog there. Elsewhere it's left alone even where a document
 * exists, such as in unit tests under jsdom, which stand in for a native host.
 */
const webWindow = (): WebWindow | undefined => {
  if (
    typeof SystemInfo === 'undefined' ||
    // `@lynx-js/types`' PlatformType leaves out the 'web' web-core reports.
    (SystemInfo.platform as PlatformType) !== 'web'
  ) {
    return undefined;
  }
  const web = globalThis as unknown as WebGlobal;
  try {
    return (
      web.frameElement?.ownerDocument.defaultView ??
      web.document?.defaultView ??
      undefined
    );
  } catch {
    // A page of another origin, which the iframe can't reach.
    return web.document?.defaultView ?? undefined;
  }
};

/**
 * The formats to ask for, best first: the shells' AAC in MPEG-4, which every
 * platform plays, before Chrome's and Firefox's WebM.
 */
const PREFERRED_TYPES = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'];

/**
 * `audio/webm;codecs=opus` → `audio/webm`.
 */
const baseType = (type: string): string =>
  type.split(';')[0]!.trim() || 'audio/webm';

const EXTENSIONS: Record<string, string> = {
  'audio/mp4': 'm4a',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
};

/**
 * Loudness on the shells' scale: the decibels of `rms` (1 is full scale),
 * from {@link LEVEL_FLOOR_DB} to 0, as 0..1.
 */
export const levelOf = (rms: number): number => {
  if (!(rms > 0)) return 0;
  const db = 20 * Math.log10(rms);
  return Math.min(1, Math.max(0, (db - LEVEL_FLOOR_DB) / -LEVEL_FLOOR_DB));
};

/** The type of the {@link RecorderHost} the web preview records with. */
export type WebRecorderHost = RecorderHost;

/**
 * The web preview's recorder, with the browser's `MediaRecorder`, or
 * undefined outside the web preview. It lets go of the page once
 * `destroyRef` is destroyed (see {@link browserHost}).
 */
export const webRecorderHost = (
  destroyRef: Pick<DestroyRef, 'onDestroy'>,
): WebRecorderHost | undefined => {
  const web = webWindow();
  return web ? browserHost(web, destroyRef) : undefined;
};

/** A recording in the page, from its microphone to its clip. */
type Session = {
  readonly recorder: WebMediaRecorder;
  readonly stream: WebMediaStream;
  readonly context: WebAudioContext | undefined;
  readonly chunks: Blob[];
  readonly sink: RecordingSink;
  readonly maxDuration: number | undefined;
  timer: number | undefined;
  /** How long it recorded before its latest start or resume. */
  recorded: number;
  /** When it last started or resumed, or undefined while paused. */
  since: number | undefined;
  /** Whether the recorder has been asked to stop, and its stop event is due. */
  ending: boolean;
  /** Whether stop() or cancel() asked it to end, rather than it ending itself. */
  requested: boolean;
  canceled: boolean;
  /** Why the browser ended it, once its recorder failed. */
  error?: AudioRecorderError;
  /** Settles with the clip once the recorder has stopped, for any reason. */
  readonly done: Promise<RawClip>;
  settled: boolean;
  settle(result: { clip: RawClip } | { error: AudioRecorderError }): void;
  readonly hidden: () => void;
};

/**
 * The recorder of the page `web` is, exported for its tests.
 *
 * Once `destroyRef` is destroyed, such as when the testing library renders
 * another app, or a host starts the app again in the same LynxView, it stops
 * watching the page's visibility and tells the old app's recording nothing
 * more. The recording itself carries on until its maxDuration, as the
 * shells' does: only the app ends what it started.
 */
export const browserHost = (
  web: WebWindow,
  destroyRef: Pick<DestroyRef, 'onDestroy'>,
): RecorderHost => {
  const unavailable = () =>
    new AudioRecorderError(
      'unavailable',
      "This browser can't record audio: it has no MediaRecorder or microphone.",
    );
  const supported = () =>
    web.MediaRecorder !== undefined && web.navigator.mediaDevices !== undefined;
  /**
   * Whether the person refused when this page asked, for a browser that
   * can't say (Firefox has no microphone permission to query).
   */
  let refused = false;
  let session: Session | undefined;
  /** Set once the injector that made this recorder is destroyed. */
  let destroyed = false;
  destroyRef.onDestroy(() => {
    destroyed = true;
    if (session) {
      web.document?.removeEventListener('visibilitychange', session.hidden);
    }
  });

  /** The clips' bytes, by their blob: URL. */
  const blobs = new Map<string, Blob>();

  const now = () => web.performance.now();

  const elapsed = (s: Session): number =>
    s.recorded + (s.since === undefined ? 0 : now() - s.since);

  /**
   * Lets go of the microphone, the meter and the visibility listener.
   */
  const release = (s: Session) => {
    if (s.timer !== undefined) web.clearInterval(s.timer);
    s.timer = undefined;
    web.document?.removeEventListener('visibilitychange', s.hidden);
    for (const track of s.stream.getTracks()) track.stop();
    void s.context?.close().catch(ignore);
  };

  /**
   * Pauses the recording, and says whether it did. At its maxDuration
   * already, before the tick that would have ended it, it ends instead of
   * pausing past its limit: `ending`, which settles once the recorder stops.
   */
  const pause = (s: Session): 'paused' | 'ending' | 'not recording' => {
    // Already ending at its maxDuration, the tick or a hidden page having
    // got there first: the caller waits for the end as well.
    if (s.ending && !s.settled) return 'ending';
    if (s.since === undefined || s.requested || s.settled) {
      return 'not recording';
    }
    if (s.maxDuration !== undefined && elapsed(s) >= s.maxDuration) {
      void finish(s);
      return 'ending';
    }
    s.recorder.pause();
    s.recorded = elapsed(s);
    s.since = undefined;
    return 'paused';
  };

  /**
   * Asks the recorder to stop, and resolves with the clip it made.
   */
  const finish = (s: Session): Promise<RawClip> => {
    if (!s.settled && s.recorder.state !== 'inactive') {
      s.recorded = elapsed(s);
      s.since = undefined;
      s.ending = true;
      s.recorder.stop();
    }
    return s.done;
  };

  /**
   * Microphone access the person refused, as getUserMedia() names it.
   */
  const isRefusal = (error: unknown) => {
    const name = (error as { name?: string } | undefined)?.name;
    return name === 'NotAllowedError' || name === 'SecurityError';
  };

  const permission = async (): Promise<MicrophonePermission> => {
    if (!supported()) return 'unsupported';
    try {
      // The browser's answer first: the person can change it in the
      // browser's settings after refusing here.
      const status = await web.navigator.permissions?.query({
        name: 'microphone',
      });
      if (status?.state === 'granted') return 'granted';
      if (status?.state === 'denied') return 'denied';
      if (status?.state === 'prompt') return 'undetermined';
    } catch {
      // Firefox doesn't know the microphone's permission name.
    }
    return refused ? 'denied' : 'undetermined';
  };

  /**
   * Starts `recorder`, after which the session is the page's.
   */
  const begin = (
    stream: WebMediaStream,
    maxDuration: number | undefined,
    sink: RecordingSink,
  ): Session => {
    const Recorder = web.MediaRecorder!;
    const mimeType = PREFERRED_TYPES.find(
      (type) => Recorder.isTypeSupported?.(type) ?? false,
    );
    const recorder = new Recorder(stream, mimeType ? { mimeType } : {});
    // The level, from the loudness of the microphone's latest samples.
    let context: WebAudioContext | undefined;
    let analyzer: WebAnalyzer | undefined;
    try {
      context = web.AudioContext ? new web.AudioContext() : undefined;
      analyzer = context?.createAnalyser();
      if (context && analyzer) {
        context.createMediaStreamSource(stream).connect(analyzer);
      }
    } catch {
      // A meter that stays at 0 is better than no recording.
    }
    const samples = new Float32Array(analyzer?.fftSize ?? 0);
    let settle!: Session['settle'];
    const done = new Promise<RawClip>((resolve, reject) => {
      // Only the recorder's one stop event settles it.
      settle = (result) => {
        s.settled = true;
        release(s);
        if ('clip' in result) resolve(result.clip);
        else reject(result.error);
        // A recording that ended by itself (its maxDuration, the browser
        // ending the microphone's track, or an error) tells its handle; a
        // canceled one tells nobody, and keeps no clip.
        if (!s.requested) s.sink.ended(result);
      };
    });
    // stop() and cancel() hand the rejection on; nobody else waits on it.
    done.catch(ignore);
    const s: Session = {
      recorder,
      stream,
      context,
      chunks: [],
      // Nothing reaches the old app's recording once it's destroyed. Only
      // hidden() says it paused, and it checks that itself.
      sink: {
        level: (level, durationMs) => {
          if (!destroyed) sink.level(level, durationMs);
        },
        paused: () => sink.paused(),
        ended: (result) => {
          if (!destroyed) sink.ended(result);
        },
      },
      maxDuration,
      timer: undefined,
      recorded: 0,
      since: now(),
      ending: false,
      requested: false,
      canceled: false,
      done,
      settled: false,
      settle: (result) => settle(result),
      // The page going to the background, as the app does on a phone: the
      // recording pauses, and the person resumes it.
      hidden: () => {
        if (destroyed || !web.document?.hidden) return;
        // A recording that ends instead tells its handle through ended.
        if (pause(s) === 'paused') s.sink.paused();
      },
    };
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) s.chunks.push(event.data);
    };
    recorder.onerror = (event) => {
      s.error = new AudioRecorderError(
        'failed',
        event.error?.message ?? "The browser couldn't record.",
      );
    };
    // From the start, so a recording the browser ends by itself (its
    // microphone unplugged, an encoder error) ends its handle too.
    recorder.onstop = () => {
      if (s.canceled) {
        s.settle({
          error: new AudioRecorderError(
            'failed',
            'The recording was canceled.',
          ),
        });
        return;
      }
      if (s.error) {
        s.settle({ error: s.error });
        return;
      }
      const type = baseType(recorder.mimeType || s.chunks[0]?.type || '');
      const blob = new Blob(s.chunks, { type });
      const uri = web.URL.createObjectURL(blob);
      // blob() hands back the bytes themselves: they're the page's already.
      blobs.set(uri, blob);
      s.settle({
        clip: {
          uri,
          name: `recording-${Date.now()}.${EXTENSIONS[type] ?? 'webm'}`,
          durationMs: Math.round(elapsed(s)),
          mimeType: type,
          size: blob.size,
        },
      });
    };
    try {
      recorder.start();
    } catch (error) {
      // The caller stops the stream's tracks; the meter's context is this one's.
      void context?.close().catch(ignore);
      throw error;
    }
    // Each tick reads its own session, so a recording that's ending can't
    // send its level to the next one.
    s.timer = web.setInterval(() => {
      if (s.settled || s.since === undefined) return;
      const durationMs = Math.round(elapsed(s));
      if (s.maxDuration !== undefined && durationMs >= s.maxDuration) {
        void finish(s);
        return;
      }
      let level = 0;
      if (analyzer) {
        analyzer.getFloatTimeDomainData(samples);
        let sum = 0;
        for (const sample of samples) sum += sample * sample;
        level = levelOf(Math.sqrt(sum / samples.length));
      }
      s.sink.level(level, durationMs);
    }, LEVEL_INTERVAL);
    // Started as its app was destroyed: there's no app left to resume it.
    if (!destroyed) {
      web.document?.addEventListener('visibilitychange', s.hidden);
    }
    return s;
  };

  return {
    permission,
    requestPermission: async (): Promise<MicrophonePermission> => {
      if (!supported()) return 'unsupported';
      try {
        const stream = await web.navigator.mediaDevices!.getUserMedia({
          audio: true,
        });
        for (const track of stream.getTracks()) track.stop();
        // Allowed after all, such as in the browser's settings.
        refused = false;
        return 'granted';
      } catch (error) {
        if (isRefusal(error)) {
          refused = true;
          return 'denied';
        }
        // The microphone in use elsewhere, or none plugged in: the person
        // hasn't refused anything.
        return permission();
      }
    },
    start: async (_id, { maxDuration }, sink) => {
      if (!supported()) throw unavailable();
      if (session && !session.settled && !session.requested) {
        throw new AudioRecorderError('busy', 'Another recording is open.');
      }
      let stream: WebMediaStream;
      try {
        stream = await web.navigator.mediaDevices!.getUserMedia({
          audio: true,
        });
      } catch (error) {
        if (isRefusal(error)) {
          refused = true;
          throw new AudioRecorderError(
            'denied',
            "The person didn't allow the microphone.",
          );
        }
        throw new AudioRecorderError(
          'failed',
          (error as { message?: string } | undefined)?.message ??
            "The browser couldn't open the microphone.",
        );
      }
      refused = false;
      try {
        session = begin(stream, maxDuration, sink);
      } catch (error) {
        // The recorder refused this stream: let go of the microphone.
        for (const track of stream.getTracks()) track.stop();
        throw new AudioRecorderError(
          'failed',
          (error as { message?: string } | undefined)?.message ??
            "The browser couldn't start recording.",
        );
      }
      // Started while the page was in the background, as a slow prompt
      // allows: paused at once, as the phones would.
      session.hidden();
    },
    pause: async () => {
      // The runtime pauses only the recording it has open.
      const s = session!;
      // One that ends instead has told its handle it ended by the time this
      // resolves, so the handle doesn't report it paused.
      if (pause(s) === 'ending') await s.done.catch(ignore);
    },
    resume: async () => {
      const s = session;
      if (!s || s.settled || s.requested || s.since !== undefined) return;
      // A phone can't record in the background either: it stays paused.
      if (web.document?.hidden) {
        throw new AudioRecorderError(
          'failed',
          "The page is in the background, where the recording can't carry on.",
        );
      }
      s.recorder.resume();
      s.since = now();
    },
    stop: async () => {
      const s = session;
      if (!s) throw new AudioRecorderError('failed', 'Nothing is recording.');
      s.requested = true;
      return finish(s);
    },
    cancel: async () => {
      const s = session;
      if (!s) return;
      session = undefined;
      s.requested = true;
      s.canceled = true;
      if (s.settled) return;
      // Running until it settles, which it hasn't.
      web.clearInterval(s.timer!);
      s.timer = undefined;
      // Settled once the recorder has let go of the microphone.
      await finish(s).catch(ignore);
    },
    blob: async (clip) => {
      const blob = blobs.get(clip.uri);
      if (!blob) {
        throw new AudioRecorderError(
          'failed',
          `${clip.name} isn't one of this page's recordings.`,
        );
      }
      return blob;
    },
  };
};
