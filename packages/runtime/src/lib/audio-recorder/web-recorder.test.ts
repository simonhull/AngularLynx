import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecordingSink } from './audio-recorder';
import { browserHost, levelOf, webRecorderHost } from './web-recorder';

type Recorder = {
  mimeType: string;
  state: string;
  options?: { mimeType?: string };
  ondataavailable: ((event: { data: Blob }) => void) | null;
  onstop: (() => void) | null;
  onerror: ((event: { error?: { message?: string } }) => void) | null;
  start(): void;
  pause(): void;
  resume(): void;
  stop(): void;
};

let recorders: Recorder[];
let tracksStopped: number;
let contextsClosed: number;
let intervals: Map<number, () => void>;
let nextInterval: number;
let urls: number;
/** What the analyzer hands back as the microphone's samples. */
let sample: number;

/** What stop() does: by default, the last chunk and then onstop. */
let stopRecorder: (recorder: Recorder) => void;

const stream = () => ({
  getTracks: () => [{ stop: () => void tracksStopped++ }],
});

const fakeWindow = (
  overrides: {
    getUserMedia?: () => Promise<unknown>;
    permission?: () => Promise<{ state: string }>;
    supported?: readonly string[];
    noIsTypeSupported?: boolean;
    noAudioContext?: boolean;
    brokenAudioContext?: boolean;
    failingClose?: boolean;
    noPermissions?: boolean;
    noMediaRecorder?: boolean;
    noDocument?: boolean;
    brokenRecorder?: 'constructor' | 'start' | 'silent';
  } = {},
) => {
  class FakeMediaRecorder implements Recorder {
    mimeType: string;
    state = 'inactive';
    ondataavailable: Recorder['ondataavailable'] = null;
    onstop: Recorder['onstop'] = null;
    onerror: Recorder['onerror'] = null;
    constructor(
      _stream: unknown,
      readonly options?: { mimeType?: string },
    ) {
      if (overrides.brokenRecorder === 'constructor') {
        throw new Error('Not this stream');
      }
      this.mimeType = options?.mimeType ?? '';
      recorders.push(this);
    }
    static isTypeSupported = overrides.noIsTypeSupported
      ? undefined
      : (type: string) => (overrides.supported ?? ['audio/mp4']).includes(type);
    start() {
      if (overrides.brokenRecorder === 'start') throw new Error('No encoder');
      // oxlint-disable-next-line no-throw-literal -- a browser can throw anything
      if (overrides.brokenRecorder === 'silent') throw undefined;
      this.state = 'recording';
    }
    pause() {
      this.state = 'paused';
    }
    resume() {
      this.state = 'recording';
    }
    stop() {
      this.state = 'inactive';
      stopRecorder(this);
    }
  }
  class FakeAudioContext {
    constructor() {
      if (overrides.brokenAudioContext) throw new Error('No audio');
    }
    createAnalyser() {
      return {
        fftSize: 4,
        getFloatTimeDomainData: (array: Float32Array) => array.fill(sample),
      };
    }
    createMediaStreamSource() {
      return { connect: () => {} };
    }
    close() {
      contextsClosed++;
      return overrides.failingClose
        ? Promise.reject(new Error('closed already'))
        : Promise.resolve();
    }
  }
  return {
    navigator: {
      mediaDevices: {
        getUserMedia: overrides.getUserMedia ?? (async () => stream()),
      },
      ...(!overrides.noPermissions && {
        permissions: {
          query: overrides.permission ?? (async () => ({ state: 'prompt' })),
        },
      }),
    },
    ...(!overrides.noMediaRecorder && { MediaRecorder: FakeMediaRecorder }),
    ...(!overrides.noAudioContext && { AudioContext: FakeAudioContext }),
    URL: { createObjectURL: () => `blob:recording-${++urls}` },
    performance: { now: () => Date.now() },
    ...(!overrides.noDocument && { document: page }),
    setInterval: (handler: () => void) => {
      const id = ++nextInterval;
      intervals.set(id, handler);
      return id;
    },
    clearInterval: (id: number) => void intervals.delete(id),
  };
};

/** The injector that made the recorder a spec uses, unless it makes its own. */
let app: ReturnType<typeof destroyable>;

/** The page's document, whose visibility a spec changes with hide(). */
let page: {
  hidden: boolean;
  listeners: Set<() => void>;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
};

const hide = () => {
  page.hidden = true;
  for (const listener of page.listeners) listener();
};

const tick = () => {
  for (const handler of intervals.values()) handler();
};

/**
 * A stand-in for the DestroyRef of the injector that made the recorder, which
 * a spec destroys with destroy().
 */
const destroyable = () => {
  const callbacks: (() => void)[] = [];
  return {
    ref: {
      onDestroy: (callback: () => void) => {
        callbacks.push(callback);
        return () => {};
      },
    },
    destroy: () => {
      for (const callback of callbacks) callback();
    },
  };
};

const sink = () => {
  const events: unknown[] = [];
  const value: RecordingSink = {
    level: (level, durationMs) => events.push({ level, durationMs }),
    paused: () => events.push('paused'),
    ended: (result) => events.push(result),
  };
  return { sink: value, events };
};

beforeEach(() => {
  app = destroyable();
  page = {
    hidden: false,
    listeners: new Set(),
    addEventListener: (_type, listener) => page.listeners.add(listener),
    removeEventListener: (_type, listener) => page.listeners.delete(listener),
  };
  recorders = [];
  tracksStopped = 0;
  contextsClosed = 0;
  intervals = new Map();
  nextInterval = 0;
  urls = 0;
  sample = 0.1;
  stopRecorder = (recorder) => {
    recorder.ondataavailable?.({
      data: new Blob([new Uint8Array([1, 2])], { type: 'audio/mp4' }),
    });
    recorder.ondataavailable?.({ data: new Blob([]) });
    recorder.onstop?.();
  };
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(0);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('levelOf', () => {
  it('scales -60 dBFS to 0 dBFS onto 0..1', () => {
    expect(levelOf(1)).toBe(1);
    expect(levelOf(0.001)).toBeCloseTo(0);
    expect(levelOf(0.0001)).toBe(0);
    expect(levelOf(0)).toBe(0);
    expect(levelOf(Number.NaN)).toBe(0);
    expect(levelOf(Math.SQRT1_2 / 10 ** 1.5)).toBeCloseTo(0.45, 1);
  });
});

describe('webRecorderHost', () => {
  it('is only for the web preview', () => {
    expect(webRecorderHost(app.ref)).toBeUndefined();
    vi.stubGlobal('SystemInfo', { platform: 'iOS' });
    expect(webRecorderHost(app.ref)).toBeUndefined();
  });

  it("records in the page's window, through the iframe's frameElement", () => {
    vi.stubGlobal('SystemInfo', { platform: 'web' });
    vi.stubGlobal('frameElement', {
      ownerDocument: { defaultView: fakeWindow() },
    });
    expect(webRecorderHost(app.ref)).toBeDefined();
  });

  it('lets go of the page once the injector that made it is destroyed', async () => {
    vi.stubGlobal('SystemInfo', { platform: 'web' });
    vi.stubGlobal('frameElement', {
      ownerDocument: { defaultView: fakeWindow() },
    });
    const injector = destroyable();
    const host = webRecorderHost(injector.ref)!;
    await host.start(1, {}, sink().sink);
    expect(page.listeners.size).toBe(1);

    injector.destroy();

    expect(page.listeners.size).toBe(0);
  });

  it("falls back on the iframe's own window", () => {
    vi.stubGlobal('SystemInfo', { platform: 'web' });
    vi.stubGlobal('frameElement', null);
    vi.stubGlobal('document', { defaultView: fakeWindow() });
    expect(webRecorderHost(app.ref)).toBeDefined();
    vi.stubGlobal('document', { defaultView: null });
    expect(webRecorderHost(app.ref)).toBeUndefined();
  });

  it("falls back on the iframe's own window for a page of another origin", () => {
    vi.stubGlobal('SystemInfo', { platform: 'web' });
    Object.defineProperty(globalThis, 'frameElement', {
      configurable: true,
      get: () => {
        throw new Error('cross-origin');
      },
    });
    try {
      vi.stubGlobal('document', { defaultView: fakeWindow() });
      expect(webRecorderHost(app.ref)).toBeDefined();
      vi.stubGlobal('document', undefined);
      expect(webRecorderHost(app.ref)).toBeUndefined();
    } finally {
      delete (globalThis as { frameElement?: unknown }).frameElement;
    }
  });
});

describe('the web preview recorder', () => {
  it('records, follows the level, and stops into a clip', async () => {
    const host = browserHost(fakeWindow() as never, app.ref);
    const { sink: s, events } = sink();
    await host.start(1, {}, s);
    expect(recorders[0]!.options).toEqual({ mimeType: 'audio/mp4' });
    vi.setSystemTime(250);
    tick();
    expect(events).toEqual([
      { level: expect.closeTo(0.67, 1), durationMs: 250 },
    ]);
    vi.setSystemTime(1000);
    const clip = await host.stop();
    expect(clip).toEqual({
      uri: 'blob:recording-1',
      name: 'recording-1000.m4a',
      durationMs: 1000,
      mimeType: 'audio/mp4',
      size: 2,
    });
    expect(tracksStopped).toBe(1);
    expect(intervals.size).toBe(0);
    // A second stop is the same clip.
    expect(await host.stop()).toEqual(clip);
    const blob = await host.blob(clip);
    expect(blob.size).toBe(2);
    await expect(
      host.blob({ ...clip, uri: 'blob:somewhere-else' }),
    ).rejects.toMatchObject({ code: 'failed' });
  });

  it('leaves the pauses out of the length', async () => {
    const host = browserHost(fakeWindow() as never, app.ref);
    const { sink: s, events } = sink();
    await host.start(1, {}, s);
    vi.setSystemTime(400);
    await host.pause();
    expect(recorders[0]!.state).toBe('paused');
    // No level while paused, and a second pause does nothing.
    tick();
    await host.pause();
    vi.setSystemTime(5000);
    await host.resume();
    await host.resume();
    vi.setSystemTime(5600);
    tick();
    expect(events).toEqual([{ level: expect.any(Number), durationMs: 1000 }]);
    expect((await host.stop()).durationMs).toBe(1000);
    // Nothing to pause or resume once it's stopped.
    await host.pause();
    await host.resume();
  });

  it('stops while paused, at the length it had', async () => {
    const host = browserHost(fakeWindow() as never, app.ref);
    await host.start(1, {}, sink().sink);
    vi.setSystemTime(700);
    await host.pause();
    vi.setSystemTime(9000);
    expect((await host.stop()).durationMs).toBe(700);
  });

  it('ends by itself at maxDuration', async () => {
    const host = browserHost(fakeWindow() as never, app.ref);
    const { sink: s, events } = sink();
    await host.start(1, { maxDuration: 500 }, s);
    vi.setSystemTime(600);
    tick();
    await Promise.resolve();
    await Promise.resolve();
    expect(events).toEqual([
      { clip: expect.objectContaining({ durationMs: 600 }) },
    ]);
    // Its stop() is the same clip.
    expect((await host.stop()).durationMs).toBe(600);
    // The next one can start.
    await host.start(2, {}, sink().sink);
  });

  it('says so when the recorder fails as it stops', async () => {
    stopRecorder = (recorder) => {
      recorder.onerror?.({});
      recorder.onstop?.();
    };
    const host = browserHost(fakeWindow() as never, app.ref);
    const { sink: s, events } = sink();
    await host.start(1, { maxDuration: 100 }, s);
    vi.setSystemTime(200);
    tick();
    await Promise.resolve();
    await Promise.resolve();
    expect(events).toEqual([
      {
        error: expect.objectContaining({
          code: 'failed',
          message: "The browser couldn't record.",
        }),
      },
    ]);
    stopRecorder = (recorder) => {
      recorder.onerror?.({ error: { message: 'Disk full' } });
      recorder.onstop?.();
    };
    const other = browserHost(fakeWindow() as never, app.ref);
    await other.start(1, {}, sink().sink);
    await expect(other.stop()).rejects.toMatchObject({ message: 'Disk full' });
  });

  it('takes the type the browser chose, and its own extension', async () => {
    const host = browserHost(
      fakeWindow({ supported: ['audio/webm;codecs=opus'] }) as never,
      app.ref,
    );
    stopRecorder = (recorder) => recorder.onstop?.();
    await host.start(1, {}, sink().sink);
    expect(await host.stop()).toMatchObject({
      mimeType: 'audio/webm',
      name: expect.stringMatching(/\.webm$/),
      size: 0,
    });
  });

  it("takes the chunks' type when the recorder has none", async () => {
    const host = browserHost(
      fakeWindow({ noIsTypeSupported: true }) as never,
      app.ref,
    );
    stopRecorder = (recorder) => {
      recorder.ondataavailable?.({
        data: new Blob([new Uint8Array([1])], { type: 'audio/ogg' }),
      });
      recorder.onstop?.();
    };
    await host.start(1, {}, sink().sink);
    expect(recorders[0]!.options).toEqual({});
    expect(await host.stop()).toMatchObject({
      mimeType: 'audio/ogg',
      name: expect.stringMatching(/\.ogg$/),
    });
  });

  it('names a clip of an unknown type as WebM, and records WebM without any type', async () => {
    const host = browserHost(fakeWindow({ supported: [] }) as never, app.ref);
    stopRecorder = (recorder) => {
      recorder.ondataavailable?.({
        data: new Blob([new Uint8Array([1])], { type: 'audio/x-odd' }),
      });
      recorder.onstop?.();
    };
    await host.start(1, {}, sink().sink);
    expect(await host.stop()).toMatchObject({
      mimeType: 'audio/x-odd',
      name: expect.stringMatching(/\.webm$/),
    });
    stopRecorder = (recorder) => recorder.onstop?.();
    await host.start(2, {}, sink().sink);
    expect((await host.stop()).mimeType).toBe('audio/webm');
  });

  it('records with a meter at 0 where there is no audio context', async () => {
    for (const overrides of [
      { noAudioContext: true },
      { brokenAudioContext: true },
      { failingClose: true },
    ]) {
      const host = browserHost(fakeWindow(overrides) as never, app.ref);
      const { sink: s, events } = sink();
      await host.start(1, {}, s);
      tick();
      expect(events).toEqual([
        {
          level: overrides.failingClose ? expect.any(Number) : 0,
          durationMs: 0,
        },
      ]);
      await host.stop();
    }
  });

  it('refuses a second recording while one is open', async () => {
    const host = browserHost(fakeWindow() as never, app.ref);
    await host.start(1, {}, sink().sink);
    await expect(host.start(2, {}, sink().sink)).rejects.toMatchObject({
      code: 'busy',
    });
  });

  it('cancels, letting go of the microphone', async () => {
    const host = browserHost(fakeWindow() as never, app.ref);
    await host.start(1, {}, sink().sink);
    await host.cancel();
    expect(tracksStopped).toBe(1);
    expect(intervals.size).toBe(0);
    await host.cancel();
    await expect(host.stop()).rejects.toMatchObject({ code: 'failed' });
    // Canceling one that has stopped lets it go too.
    await host.start(2, {}, sink().sink);
    await host.stop();
    await host.cancel();
  });

  it('is unsupported without MediaRecorder or a microphone', async () => {
    const host = browserHost(
      fakeWindow({ noMediaRecorder: true }) as never,
      app.ref,
    );
    expect(await host.permission()).toBe('unsupported');
    expect(await host.requestPermission()).toBe('unsupported');
    await expect(host.start(1, {}, sink().sink)).rejects.toMatchObject({
      code: 'unavailable',
    });
  });

  it("reads the browser's permission", async () => {
    for (const [state, permission] of [
      ['granted', 'granted'],
      ['denied', 'denied'],
      ['prompt', 'undetermined'],
    ]) {
      const host = browserHost(
        fakeWindow({ permission: async () => ({ state: state! }) }) as never,
        app.ref,
      );
      expect(await host.permission()).toBe(permission);
    }
    const firefox = browserHost(
      fakeWindow({
        permission: () => Promise.reject(new TypeError('microphone?')),
      }) as never,
      app.ref,
    );
    expect(await firefox.permission()).toBe('undetermined');
    const old = browserHost(
      fakeWindow({ noPermissions: true }) as never,
      app.ref,
    );
    expect(await old.permission()).toBe('undetermined');
  });

  it('asks for the microphone, and remembers a refusal', async () => {
    const granted = browserHost(fakeWindow() as never, app.ref);
    expect(await granted.requestPermission()).toBe('granted');
    expect(tracksStopped).toBe(1);
    const refused = browserHost(
      fakeWindow({
        getUserMedia: () =>
          Promise.reject(
            Object.assign(new Error('no'), { name: 'NotAllowedError' }),
          ),
      }) as never,
      app.ref,
    );
    expect(await refused.requestPermission()).toBe('denied');
    // The browser's own answer wins, since the person can change it there.
    expect(await refused.permission()).toBe('undetermined');
    const firefox = browserHost(
      fakeWindow({
        noPermissions: true,
        getUserMedia: () =>
          Promise.reject(
            Object.assign(new Error('no'), { name: 'NotAllowedError' }),
          ),
      }) as never,
      app.ref,
    );
    expect(await firefox.requestPermission()).toBe('denied');
    expect(await firefox.permission()).toBe('denied');
  });

  it('forgets a refusal once the microphone opens', async () => {
    let allow = false;
    const getUserMedia = async () => {
      if (!allow) {
        throw Object.assign(new Error('no'), { name: 'NotAllowedError' });
      }
      return stream();
    };
    for (const via of ['requestPermission', 'start'] as const) {
      allow = false;
      const host = browserHost(
        fakeWindow({ noPermissions: true, getUserMedia }) as never,
        app.ref,
      );
      expect(await host.requestPermission()).toBe('denied');
      allow = true;
      if (via === 'start') await host.start(1, {}, sink().sink);
      else await host.requestPermission();
      expect(await host.permission()).toBe('undetermined');
    }
  });

  it("doesn't take a microphone in use for a refusal", async () => {
    const host = browserHost(
      fakeWindow({
        noPermissions: true,
        getUserMedia: () =>
          Promise.reject(
            Object.assign(new Error('In use'), { name: 'NotReadableError' }),
          ),
      }) as never,
      app.ref,
    );
    expect(await host.requestPermission()).toBe('undetermined');
    await expect(host.start(1, {}, sink().sink)).rejects.toMatchObject({
      code: 'failed',
    });
    expect(await host.permission()).toBe('undetermined');
  });

  it("lets go of the microphone when the recorder can't start", async () => {
    for (const brokenRecorder of ['constructor', 'start'] as const) {
      tracksStopped = 0;
      contextsClosed = 0;
      const host = browserHost(
        fakeWindow({ brokenRecorder }) as never,
        app.ref,
      );
      await expect(host.start(1, {}, sink().sink)).rejects.toMatchObject({
        code: 'failed',
        message: brokenRecorder === 'start' ? 'No encoder' : 'Not this stream',
      });
      expect(tracksStopped).toBe(1);
      expect(intervals.size).toBe(0);
      expect(page.listeners.size).toBe(0);
      // Only start() comes after the meter's context is made.
      expect(contextsClosed).toBe(brokenRecorder === 'start' ? 1 : 0);
    }
    const silent = browserHost(
      fakeWindow({ brokenRecorder: 'silent' }) as never,
      app.ref,
    );
    await expect(silent.start(1, {}, sink().sink)).rejects.toMatchObject({
      message: "The browser couldn't start recording.",
    });
  });

  it("rejects with the recorder's error when its context won't close either", async () => {
    const host = browserHost(
      fakeWindow({ brokenRecorder: 'start', failingClose: true }) as never,
      app.ref,
    );
    await expect(host.start(1, {}, sink().sink)).rejects.toMatchObject({
      message: 'No encoder',
    });
    expect(contextsClosed).toBe(1);
  });

  it('pauses when the page goes to the background, and resumes when asked', async () => {
    const host = browserHost(fakeWindow() as never, app.ref);
    const { sink: s, events } = sink();
    await host.start(1, {}, s);
    vi.setSystemTime(300);
    hide();
    expect(events).toEqual(['paused']);
    expect(recorders[0]!.state).toBe('paused');
    // Hidden again while paused tells nobody.
    hide();
    expect(events).toEqual(['paused']);
    page.hidden = false;
    for (const listener of page.listeners) listener();
    vi.setSystemTime(5000);
    await host.resume();
    vi.setSystemTime(5200);
    expect((await host.stop()).durationMs).toBe(500);
    expect(page.listeners.size).toBe(0);
  });

  it("doesn't resume while the page is in the background", async () => {
    const host = browserHost(fakeWindow() as never, app.ref);
    await host.start(1, {}, sink().sink);
    hide();
    await expect(host.resume()).rejects.toMatchObject({ code: 'failed' });
    expect(recorders[0]!.state).toBe('paused');
    page.hidden = false;
    await host.resume();
    expect(recorders[0]!.state).toBe('recording');
  });

  it('ends a recording paused past its maxDuration, rather than pausing it', async () => {
    const host = browserHost(fakeWindow() as never, app.ref);
    const { sink: s, events } = sink();
    await host.start(1, { maxDuration: 500 }, s);
    vi.setSystemTime(520);
    // Asynchronous, as a browser's stop event is: pause() waits for it.
    const stop = stopRecorder;
    stopRecorder = (recorder) =>
      void Promise.resolve().then(() => stop(recorder));
    await host.pause();
    expect(events).toEqual([
      { clip: expect.objectContaining({ durationMs: 520 }) },
    ]);
  });

  it('waits for a recording the tick began ending before a pause came', async () => {
    const host = browserHost(fakeWindow() as never, app.ref);
    const { sink: s, events } = sink();
    await host.start(1, { maxDuration: 500 }, s);
    let stopNow: (() => void) | undefined;
    const stop = stopRecorder;
    stopRecorder = (recorder) => {
      stopNow = () => stop(recorder);
    };
    vi.setSystemTime(600);
    tick();
    let paused = false;
    const pausing = host.pause().then(() => {
      paused = true;
    });
    await Promise.resolve();
    expect(paused).toBe(false);
    stopNow!();
    await pausing;
    expect(events).toEqual([
      { clip: expect.objectContaining({ durationMs: 600 }) },
    ]);
  });

  it("ends a recording hidden past its maxDuration, without saying it's paused", async () => {
    const host = browserHost(fakeWindow() as never, app.ref);
    const { sink: s, events } = sink();
    await host.start(1, { maxDuration: 500 }, s);
    vi.setSystemTime(520);
    hide();
    await Promise.resolve();
    expect(events).toEqual([
      { clip: expect.objectContaining({ durationMs: 520 }) },
    ]);
  });

  it('starts paused in a page that went to the background meanwhile', async () => {
    page.hidden = true;
    const host = browserHost(fakeWindow() as never, app.ref);
    const { sink: s, events } = sink();
    await host.start(1, {}, s);
    expect(events).toEqual(['paused']);
    expect(recorders[0]!.state).toBe('paused');
  });

  it('records without a page document to watch', async () => {
    const host = browserHost(
      fakeWindow({ noDocument: true }) as never,
      app.ref,
    );
    await host.start(1, {}, sink().sink);
    expect((await host.stop()).mimeType).toBe('audio/mp4');
  });

  it('ends when the browser stops the recorder by itself', async () => {
    const host = browserHost(fakeWindow() as never, app.ref);
    const { sink: s, events } = sink();
    await host.start(1, {}, s);
    vi.setSystemTime(700);
    // The microphone's track ending, as unplugging it does.
    recorders[0]!.state = 'inactive';
    stopRecorder(recorders[0]!);
    expect(events).toEqual([
      { clip: expect.objectContaining({ durationMs: 700, size: 2 }) },
    ]);
    expect(tracksStopped).toBe(1);
    expect((await host.stop()).durationMs).toBe(700);
    // A late tick sends nothing.
    tick();
    expect(events).toHaveLength(1);
  });

  it('ends with the error the recorder gave, whether asked to stop or not', async () => {
    const host = browserHost(fakeWindow() as never, app.ref);
    const { sink: s, events } = sink();
    await host.start(1, {}, s);
    recorders[0]!.onerror?.({ error: { message: 'Encoder failed' } });
    recorders[0]!.state = 'inactive';
    recorders[0]!.onstop?.();
    expect(events).toEqual([
      { error: expect.objectContaining({ message: 'Encoder failed' }) },
    ]);
    await expect(host.stop()).rejects.toMatchObject({
      message: 'Encoder failed',
    });
  });

  it('keeps no clip of a recording canceled while it stopped at maxDuration', async () => {
    let stopNow: (() => void) | undefined;
    stopRecorder = (recorder) => {
      stopNow = () => {
        recorder.ondataavailable?.({ data: new Blob([new Uint8Array([1])]) });
        recorder.onstop?.();
      };
    };
    const host = browserHost(fakeWindow() as never, app.ref);
    const { sink: s, events } = sink();
    await host.start(1, { maxDuration: 100 }, s);
    vi.setSystemTime(200);
    tick();
    const canceled = host.cancel();
    stopNow!();
    await canceled;
    expect(events).toEqual([]);
    expect(urls).toBe(0);
    // The next recording hears none of the canceled one's ticks.
    const next = sink();
    stopRecorder = (recorder) => recorder.onstop?.();
    await host.start(2, {}, next.sink);
    vi.setSystemTime(300);
    tick();
    expect(next.events).toEqual([
      { level: expect.any(Number), durationMs: 100 },
    ]);
  });

  it('rejects a start the person refuses with denied', async () => {
    for (const name of ['NotAllowedError', 'SecurityError']) {
      const host = browserHost(
        fakeWindow({
          noPermissions: true,
          getUserMedia: () =>
            Promise.reject(Object.assign(new Error('no'), { name })),
        }) as never,
        app.ref,
      );
      await expect(host.start(1, {}, sink().sink)).rejects.toMatchObject({
        code: 'denied',
      });
      expect(await host.permission()).toBe('denied');
    }
  });

  it("rejects a start whose microphone won't open with failed", async () => {
    const host = browserHost(
      fakeWindow({
        getUserMedia: () =>
          Promise.reject(
            Object.assign(new Error('In use'), { name: 'NotReadableError' }),
          ),
      }) as never,
      app.ref,
    );
    await expect(host.start(1, {}, sink().sink)).rejects.toMatchObject({
      code: 'failed',
      message: 'In use',
    });
    const silent = browserHost(
      fakeWindow({ getUserMedia: () => Promise.reject(undefined) }) as never,
      app.ref,
    );
    await expect(silent.start(1, {}, sink().sink)).rejects.toMatchObject({
      message: "The browser couldn't open the microphone.",
    });
  });

  it("lets go of the page's visibility once its injector is destroyed, and keeps recording", async () => {
    const injector = destroyable();
    const host = browserHost(fakeWindow() as never, injector.ref);
    const { sink: s, events } = sink();
    await host.start(1, {}, s);

    injector.destroy();

    expect(page.listeners.size).toBe(0);
    // The app started it: going away doesn't end it.
    hide();
    expect(recorders[0]!.state).toBe('recording');
    expect(tracksStopped).toBe(0);
    expect(events).toEqual([]);
  });

  it('watches no page for a recording started once its injector is destroyed', async () => {
    const injector = destroyable();
    const host = browserHost(fakeWindow() as never, injector.ref);
    injector.destroy();
    page.hidden = true;

    await host.start(1, {}, sink().sink);

    expect(page.listeners.size).toBe(0);
    expect(recorders[0]!.state).toBe('recording');
  });

  it("tells a destroyed app's recording nothing more", async () => {
    const injector = destroyable();
    const host = browserHost(fakeWindow() as never, injector.ref);
    const { sink: s, events } = sink();
    await host.start(1, { maxDuration: 500 }, s);

    injector.destroy();
    vi.setSystemTime(250);
    tick();
    // Its maxDuration still ends it, as the shells' does.
    vi.setSystemTime(600);
    tick();
    await Promise.resolve();

    expect(recorders[0]!.state).toBe('inactive');
    expect(tracksStopped).toBe(1);
    expect(events).toEqual([]);
  });

  it('watches no page for a recording whose injector is destroyed as it starts', async () => {
    let open!: () => void;
    const injector = destroyable();
    const host = browserHost(
      fakeWindow({
        getUserMedia: () =>
          new Promise((resolve) => {
            open = () => resolve(stream());
          }),
      }) as never,
      injector.ref,
    );
    const { sink: s, events } = sink();
    const starting = host.start(1, {}, s);
    await Promise.resolve();
    injector.destroy();
    page.hidden = true;
    open();
    await starting;

    expect(page.listeners.size).toBe(0);
    expect(recorders[0]!.state).toBe('recording');
    expect(events).toEqual([]);
  });
});
