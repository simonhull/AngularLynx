import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LynxEventSource } from './event-source';
import { LynxReadableStream } from './readable-stream';
import { announceLiveStream } from './streaming';
import { LynxTextDecoder } from './text-codec';

const URL_ = 'https://example.com/events';

/** A connection the fake server holds open, which a test writes to. */
type Connection = {
  url: string;
  init: RequestInit;
  write(text: string | Uint8Array): void;
  end(): void;
  fail(): void;
  aborted(): boolean;
};

let connections: Connection[];
/** What the next connection's response is, before its body. */
let nextResponse: { status: number; contentType?: string; url?: string };

/**
 * Runs what's pending: the reads' microtasks and the dispatches' tasks.
 */
const flush = async () => {
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < 10; i++) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

const fakeFetch = vi.fn(async (url: string, init: RequestInit) => {
  let controller!: {
    enqueue(c: Uint8Array): void;
    close(): void;
    error(e: unknown): void;
  };
  const body = new LynxReadableStream<Uint8Array>({
    start: (c) => {
      controller = c;
    },
  });
  const connection: Connection = {
    url,
    init,
    write: (text) =>
      controller.enqueue(
        typeof text === 'string' ? new TextEncoder().encode(text) : text,
      ),
    end: () => controller.close(),
    fail: () => controller.error(new TypeError('connection lost')),
    aborted: () => !!init.signal?.aborted,
  };
  connections.push(connection);
  init.signal?.addEventListener('abort', () => {
    try {
      controller.error(init.signal!.reason);
    } catch {
      // Already closed.
    }
  });
  return {
    status: nextResponse.status,
    url: nextResponse.url ?? url,
    headers: new Headers(
      nextResponse.contentType === undefined
        ? {}
        : { 'content-type': nextResponse.contentType },
    ),
    body,
  } as unknown as Response;
});

/**
 * Collects the events of `source`, as `type: data` strings.
 */
const record = (source: LynxEventSource, ...types: string[]) => {
  const seen: string[] = [];
  for (const type of ['open', 'error', 'message', ...types]) {
    source.addEventListener(type, (event: any) =>
      seen.push(event.data === undefined ? type : `${type}: ${event.data}`),
    );
  }
  return seen;
};

/**
 * A response whose body a test reads chunk by chunk, and whose `cancel()`
 * rejects, as a stream that has already failed can.
 */
const scriptedResponse = (
  status: number,
  chunks: string[],
): { response: Response; cancel: ReturnType<typeof vi.fn> } => {
  const cancel = vi.fn(() => Promise.reject(new TypeError('already failed')));
  const reads = chunks.map((text) => ({
    done: false,
    value: new TextEncoder().encode(text),
  }));
  const response = {
    status,
    url: URL_,
    headers: new Headers({ 'content-type': 'text/event-stream' }),
    body: {
      cancel,
      getReader: () => ({
        // Each chunk a task after the last, as the network delivers them.
        read: async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
          return reads.shift() ?? { done: true, value: undefined };
        },
        cancel,
      }),
    },
  } as unknown as Response;
  return { response, cancel };
};

describe('LynxEventSource', () => {
  beforeEach(() => {
    connections = [];
    nextResponse = { status: 200, contentType: 'text/event-stream' };
    fakeFetch.mockClear();
    vi.stubGlobal('fetch', fakeFetch);
    vi.stubGlobal('TextDecoder', LynxTextDecoder);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('connects with Accept: text/event-stream, and opens', async () => {
    const source = new LynxEventSource(URL_);
    expect(source.readyState).toBe(LynxEventSource.CONNECTING);
    expect(source.url).toBe(URL_);
    expect(source.withCredentials).toBe(false);
    const seen = record(source);
    await flush();

    expect(connections[0]!.init.headers).toEqual({
      accept: 'text/event-stream',
    });
    expect(connections[0]!.init.cache).toBe('no-store');
    expect(source.readyState).toBe(LynxEventSource.OPEN);
    expect(seen).toEqual(['open']);
    source.close();
  });

  it('dispatches messages, with data lines joined, across chunks and line endings', async () => {
    const source = new LynxEventSource(URL_);
    const seen = record(source);
    await flush();
    const connection = connections[0]!;
    connection.write('data: one\n\n');
    connection.write('data: two\r\ndata: lines\r');
    connection.write('\n\r\n');
    connection.write('da');
    connection.write('ta:no space\r\rdata\n\n');
    await flush();

    expect(seen).toEqual([
      'open',
      'message: one',
      'message: two\nlines',
      'message: no space',
      'message: ',
    ]);
    source.close();
  });

  it('reads named events, comments, ids and a character a chunk splits', async () => {
    const source = new LynxEventSource(URL_);
    const ticks: { data: string; lastEventId: string; origin: string }[] = [];
    source.addEventListener('tick', (event: any) => ticks.push(event));
    const messages: string[] = [];
    source.onmessage = (event) => messages.push(event.data);
    await flush();
    const connection = connections[0]!;
    const bytes = new TextEncoder().encode('é');
    connection.write(': a comment\nevent: tick\nid: 7\ndata: ');
    connection.write(bytes.slice(0, 1));
    connection.write(bytes.slice(1));
    connection.write('\n\nunknown: field\ndata: plain\n\n');
    await flush();

    expect(
      ticks.map(({ data, lastEventId, origin }) => ({
        data,
        lastEventId,
        origin,
      })),
    ).toEqual([{ data: 'é', lastEventId: '7', origin: 'https://example.com' }]);
    expect(messages).toEqual(['plain']);
    source.close();
  });

  it('drops a leading byte order mark, and an event the stream ends before finishing', async () => {
    vi.useFakeTimers();
    const source = new LynxEventSource(URL_);
    const seen = record(source);
    await vi.advanceTimersByTimeAsync(0);
    connections[0]!.write('﻿data: first\n\ndata: unfinished\n');
    connections[0]!.end();
    await vi.advanceTimersByTimeAsync(0);

    expect(seen).toEqual(['open', 'message: first', 'error']);
    expect(source.readyState).toBe(LynxEventSource.CONNECTING);
    source.close();
  });

  it('reconnects after the stream ends, with Last-Event-ID and the retry time it set', async () => {
    vi.useFakeTimers();
    const source = new LynxEventSource(URL_);
    const seen = record(source);
    await vi.advanceTimersByTimeAsync(0);
    connections[0]!.write('retry: 500\nid: 41\ndata: a\n\n');
    connections[0]!.end();
    await vi.advanceTimersByTimeAsync(0);
    expect(source.readyState).toBe(LynxEventSource.CONNECTING);

    await vi.advanceTimersByTimeAsync(499);
    expect(connections).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(connections).toHaveLength(2);
    expect(connections[1]!.init.headers).toEqual({
      accept: 'text/event-stream',
      'last-event-id': '41',
    });
    connections[1]!.write('data: b\n\n');
    await vi.advanceTimersByTimeAsync(0);

    expect(seen).toEqual(['open', 'message: a', 'error', 'open', 'message: b']);
    source.close();
  });

  it('reconnects after 3 seconds when the connection drops, or the request fails', async () => {
    vi.useFakeTimers();
    const source = new LynxEventSource(URL_);
    await vi.advanceTimersByTimeAsync(0);
    connections[0]!.fail();
    await vi.advanceTimersByTimeAsync(2999);
    expect(connections).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(connections).toHaveLength(2);

    fakeFetch.mockRejectedValueOnce(new TypeError('offline'));
    connections[1]!.end();
    await vi.advanceTimersByTimeAsync(3000);
    expect(fakeFetch).toHaveBeenCalledTimes(3);
    // The failure's error, in a task of its own (a 0 ms timer, which runs
    // after 1 ms, as Node's does), then the wait.
    await vi.advanceTimersByTimeAsync(1);
    expect(source.readyState).toBe(LynxEventSource.CONNECTING);
    await vi.advanceTimersByTimeAsync(2999);
    expect(fakeFetch).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(fakeFetch).toHaveBeenCalledTimes(4);
    source.close();
  });

  it('waits at least 500 ms to reconnect, however short a retry the stream sets, as Firefox does', async () => {
    vi.useFakeTimers();
    const source = new LynxEventSource(URL_);
    await vi.advanceTimersByTimeAsync(0);
    connections[0]!.write('retry: 0\n\n');
    connections[0]!.end();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(499);
    expect(connections).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(connections).toHaveLength(2);

    connections[1]!.write('retry: 499\n\n');
    connections[1]!.end();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(499);
    expect(connections).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(connections).toHaveLength(3);
    source.close();
  });

  it('gives up on a live stream whose response hasn’t come in 5 minutes, as Firefox does, and reconnects', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    fakeFetch.mockImplementationOnce(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          signal = init.signal ?? undefined;
          signal?.addEventListener('abort', () => reject(signal!.reason));
          // Sent through Lynx's fetch module, streaming.
          announceLiveStream(signal!);
        }),
    );
    const source = new LynxEventSource(URL_);
    const seen = record(source);
    await vi.advanceTimersByTimeAsync(299_999);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signal?.aborted).toBe(true);
    // The error's task, then the reconnection time.
    await vi.advanceTimersByTimeAsync(1);
    expect(seen).toEqual(['error']);
    expect(source.readyState).toBe(LynxEventSource.CONNECTING);
    await vi.advanceTimersByTimeAsync(3000);
    expect(fakeFetch).toHaveBeenCalledTimes(2);
    connections[0]!.write('data: a\n\n');
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual(['error', 'open', 'message: a']);
    source.close();
  });

  it('keeps a connection whose response came, however long it stays quiet', async () => {
    vi.useFakeTimers();
    const source = new LynxEventSource(URL_);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(connections[0]!.aborted()).toBe(false);
    expect(source.readyState).toBe(LynxEventSource.OPEN);
    source.close();
  });

  it('stops a live stream’s response deadline once its response comes', async () => {
    vi.useFakeTimers();
    const open = fakeFetch.getMockImplementation()!;
    let respond!: () => void;
    fakeFetch.mockImplementationOnce(async (url: string, init: RequestInit) => {
      announceLiveStream(init.signal!);
      await new Promise<void>((resolve) => (respond = resolve));
      return open(url, init);
    });
    const source = new LynxEventSource(URL_);
    const seen = record(source);
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(299_000);
    respond();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(connections[0]!.aborted()).toBe(false);
    expect(source.readyState).toBe(LynxEventSource.OPEN);
    expect(vi.getTimerCount()).toBe(0);
    expect(seen).toEqual(['open']);
    source.close();
  });

  it('sets no response deadline on a request that isn’t a live stream, whose response comes only once the stream ends', async () => {
    // Lynx for Web's background thread, which has no fetch module, and
    // provideFetchStreaming('never') both answer with the whole body.
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    let respond!: (response: Response) => void;
    fakeFetch.mockImplementationOnce(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          signal = init.signal ?? undefined;
          respond = resolve;
          signal?.addEventListener('abort', () => reject(signal!.reason));
        }),
    );
    const source = new LynxEventSource(URL_);
    const seen = record(source);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(signal?.aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    const { response } = scriptedResponse(200, ['data: a\n\n']);
    respond(response);
    await vi.advanceTimersByTimeAsync(2);
    expect(seen).toEqual(['open', 'message: a', 'error']);
    source.close();
  });

  it('stops waiting for the response when closed', async () => {
    vi.useFakeTimers();
    fakeFetch.mockImplementationOnce((_url: string, init: RequestInit) => {
      announceLiveStream(init.signal!);
      return new Promise<Response>(() => {});
    });
    const source = new LynxEventSource(URL_);
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);
    source.close();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('sets no deadline when it hears the stream is live after closing', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    fakeFetch.mockImplementationOnce((_url: string, init: RequestInit) => {
      signal = init.signal!;
      return new Promise<Response>(() => {});
    });
    const source = new LynxEventSource(URL_);
    await vi.advanceTimersByTimeAsync(0);
    source.close();
    announceLiveStream(signal!);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ignores a retry that isn’t digits, and an id with a NUL', async () => {
    vi.useFakeTimers();
    const source = new LynxEventSource(URL_);
    await vi.advanceTimersByTimeAsync(0);
    connections[0]!.write(
      'retry: 1e3\nid: 1\ndata: a\n\nid: a\0b\ndata: b\n\n',
    );
    connections[0]!.end();
    await vi.advanceTimersByTimeAsync(3000);
    expect(connections[1]!.init.headers).toEqual({
      accept: 'text/event-stream',
      'last-event-id': '1',
    });
    source.close();
  });

  it('fails for good, with no reconnection, when the response isn’t a 200 text/event-stream', async () => {
    vi.useFakeTimers();
    for (const response of [
      { status: 204, contentType: 'text/event-stream' },
      { status: 500, contentType: 'text/event-stream' },
      { status: 200, contentType: 'application/json' },
    ]) {
      nextResponse = response;
      fakeFetch.mockClear();
      const source = new LynxEventSource(URL_);
      const seen = record(source);
      await vi.advanceTimersByTimeAsync(0);
      expect(seen).toEqual(['error']);
      expect(source.readyState).toBe(LynxEventSource.CLOSED);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(fakeFetch).toHaveBeenCalledTimes(1);
    }
  });

  it('accepts a content type with parameters', async () => {
    nextResponse = {
      status: 200,
      contentType: 'Text/Event-Stream; charset=utf-8',
    };
    const source = new LynxEventSource(URL_);
    await flush();
    expect(source.readyState).toBe(LynxEventSource.OPEN);
    source.close();
  });

  it('closes: aborts the request, and neither dispatches nor reconnects', async () => {
    vi.useFakeTimers();
    const source = new LynxEventSource(URL_);
    const seen = record(source);
    await vi.advanceTimersByTimeAsync(0);
    source.close();
    expect(source.readyState).toBe(LynxEventSource.CLOSED);
    expect(connections[0]!.aborted()).toBe(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(seen).toEqual(['open']);
    expect(fakeFetch).toHaveBeenCalledTimes(1);
  });

  it('can be closed by an error listener, while it waits to reconnect', async () => {
    vi.useFakeTimers();
    const source = new LynxEventSource(URL_);
    source.onerror = () => source.close();
    await vi.advanceTimersByTimeAsync(0);
    connections[0]!.end();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fakeFetch).toHaveBeenCalledTimes(1);
    expect(source.readyState).toBe(LynxEventSource.CLOSED);
  });

  it('sends credentials with withCredentials', async () => {
    const source = new LynxEventSource(URL_, { withCredentials: true });
    await flush();
    expect(source.withCredentials).toBe(true);
    expect(connections[0]!.init.credentials).toBe('include');
    source.close();
  });

  it('takes its origin from the response’s URL after a redirect', async () => {
    nextResponse = {
      status: 200,
      contentType: 'text/event-stream',
      url: 'https://events.example.org:8443/stream',
    };
    const source = new LynxEventSource(URL_);
    const origins: string[] = [];
    source.onmessage = (event) => origins.push(event.origin);
    await flush();
    connections[0]!.write('data: x\n\n');
    await flush();
    expect(origins).toEqual(['https://events.example.org:8443']);
    source.close();
  });

  it('gives events itself as target, to on<type> handlers and listeners alike', async () => {
    const source = new LynxEventSource(URL_);
    const targets: unknown[] = [];
    source.onopen = (event) => targets.push(event.target);
    source.addEventListener('open', (event: any) =>
      targets.push(event.currentTarget),
    );
    await flush();
    expect(targets).toEqual([source, source]);
    source.close();
  });

  it('sends the ID of an event with no data as Last-Event-ID, and dispatches nothing for it', async () => {
    vi.useFakeTimers();
    const source = new LynxEventSource(URL_);
    const seen = record(source);
    await vi.advanceTimersByTimeAsync(0);
    connections[0]!.write('id: 5\n\n');
    connections[0]!.end();
    await vi.advanceTimersByTimeAsync(3000);
    expect(seen).toEqual(['open', 'error', 'open']);
    expect(connections[1]!.init.headers).toEqual({
      accept: 'text/event-stream',
      'last-event-id': '5',
    });
    source.close();
  });

  it('dispatches nothing more once a listener closes it, even of the same chunk', async () => {
    const source = new LynxEventSource(URL_);
    const seen = record(source);
    source.onmessage = () => source.close();
    await flush();
    connections[0]!.write('data: a\n\ndata: b\n\n');
    await flush();
    expect(seen).toEqual(['open', 'message: a']);
  });

  it('stops reading, and lets go of the body, once closed between chunks', async () => {
    const { response, cancel } = scriptedResponse(200, [
      'data: a\n\n',
      'data: b\n\n',
    ]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response),
    );
    const source = new LynxEventSource(URL_);
    const seen = record(source);
    source.onmessage = () => source.close();
    await flush();
    expect(seen).toEqual(['open', 'message: a']);
    expect(cancel).toHaveBeenCalled();
  });

  it('lets go of the body of a response that isn’t a stream of events, even when canceling it fails', async () => {
    const { response, cancel } = scriptedResponse(500, []);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response),
    );
    const source = new LynxEventSource(URL_);
    const seen = record(source);
    await flush();
    expect(seen).toEqual(['error']);
    expect(cancel).toHaveBeenCalled();
  });

  it('fails a response with no content type', async () => {
    nextResponse = { status: 200 };
    const source = new LynxEventSource(URL_);
    const seen = record(source);
    await flush();
    expect(seen).toEqual(['error']);
    expect(source.readyState).toBe(LynxEventSource.CLOSED);
  });

  it('ignores the response of a connection closed before it arrived', async () => {
    const source = new LynxEventSource(URL_);
    const seen = record(source);
    source.close();
    await flush();
    expect(seen).toEqual([]);
    expect(source.readyState).toBe(LynxEventSource.CLOSED);
  });

  it('does not reconnect when an open listener closes a response with no body', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          ({
            status: 200,
            url: URL_,
            headers: new Headers({ 'content-type': 'text/event-stream' }),
            body: null,
          }) as unknown as Response,
      ),
    );
    const source = new LynxEventSource(URL_);
    const seen = record(source);
    source.onopen = () => source.close();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(seen).toEqual(['open']);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('takes its origin from its own URL when the response has none, and is null for one it can’t parse', async () => {
    const origins: string[] = [];
    for (const url of ['', 'not a url']) {
      nextResponse = { status: 200, contentType: 'text/event-stream', url };
      connections = [];
      const source = new LynxEventSource(URL_);
      source.onmessage = (event) => origins.push(event.origin);
      await flush();
      connections[0]!.write('data: x\n\n');
      await flush();
      source.close();
    }
    expect(origins).toEqual(['https://example.com', 'null']);
  });

  it('stops calling a listener once it is removed', async () => {
    const source = new LynxEventSource(URL_);
    const listener = vi.fn();
    source.addEventListener('open', listener);
    source.removeEventListener('open', listener);
    await flush();
    expect(source.readyState).toBe(LynxEventSource.OPEN);
    expect(listener).not.toHaveBeenCalled();
    source.close();
  });

  it('reports an on<type> handler’s error, and still calls the listeners', async () => {
    const thrown: (() => void)[] = [];
    vi.stubGlobal('queueMicrotask', (callback: () => void) =>
      thrown.push(callback),
    );
    const source = new LynxEventSource(URL_);
    const failure = new Error('handler failed');
    source.onopen = () => {
      throw failure;
    };
    const listener = vi.fn();
    source.addEventListener('open', listener);
    await flush();
    expect(listener).toHaveBeenCalled();
    expect(thrown).toHaveLength(1);
    expect(thrown[0]!).toThrow(failure);
    source.close();
  });

  it('gives events the phase of the target, while it dispatches them, and none after', async () => {
    const source = new LynxEventSource(URL_);
    const phases: unknown[] = [];
    let event: any;
    source.onopen = (opened) => {
      event = opened;
      phases.push(opened.eventPhase);
    };
    source.addEventListener('open', (opened: any) =>
      phases.push(opened.eventPhase),
    );
    await flush();
    expect(phases).toEqual([2, 2]);
    expect(event.eventPhase).toBe(0);
    source.close();
  });

  it('keeps the phase and current target of a dispatch through a nested one of the same event', () => {
    const source = new LynxEventSource(URL_);
    const event = { type: 'ping' } as any;
    const seen: unknown[] = [];
    let depth = 0;
    (source as any)[`on${event.type}`] = (pinged: any) => {
      if (depth++ > 0) return;
      source.dispatchEvent(pinged);
      seen.push(pinged.eventPhase, pinged.currentTarget === source);
    };
    source.addEventListener('ping', (pinged: any) =>
      seen.push(pinged.eventPhase),
    );
    source.dispatchEvent(event);
    expect(seen).toEqual([2, 2, true, 2]);
    // It had no phase of its own, and ends with none, as GlobalEventTarget
    // leaves it.
    expect(Object.hasOwn(event, 'eventPhase')).toBe(false);
    source.close();
  });

  it('gives an event no phase after looking up its handler throws', () => {
    const source = new LynxEventSource(URL_);
    const event = { type: 'ping' } as any;
    Object.defineProperty(source, `on${event.type}`, {
      get: () => {
        throw new Error('lookup');
      },
    });
    expect(() => source.dispatchEvent(event)).toThrow('lookup');
    expect(Object.hasOwn(event, 'eventPhase')).toBe(false);
    source.close();
  });

  it('gives events the methods of an Event, which do nothing it can’t do', async () => {
    const source = new LynxEventSource(URL_);
    let event: any;
    source.onopen = (opened) => (event = opened);
    await flush();
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    expect(event.defaultPrevented).toBe(false);
    expect(event.composedPath()).toEqual([source]);
    expect(new event.constructor('open').composedPath()).toEqual([]);
    source.close();
  });

  it('dispatches an Event of the platform’s own, whose target and currentTarget are getters', async () => {
    const source = new LynxEventSource(URL_);
    const seen: unknown[] = [];
    source.onmessage = (event) => seen.push(event.target);
    source.addEventListener('message', (event: any) =>
      seen.push(event.currentTarget),
    );
    expect(
      source.dispatchEvent(new MessageEvent('message', { data: 'x' })),
    ).toBe(true);
    expect(seen).toEqual([source, source]);
    source.close();
  });

  it('leaves a platform Event’s eventPhase to its prototype’s getter after the dispatch', () => {
    const source = new LynxEventSource(URL_);
    const phases: unknown[] = [];
    source.onmessage = (event) => phases.push(event.eventPhase);
    const event = new MessageEvent('message', { data: 'x' });
    source.dispatchEvent(event);
    expect(phases).toEqual([2]);
    expect(Object.hasOwn(event, 'eventPhase')).toBe(false);
    expect(event.eventPhase).toBe(0);
    source.close();
  });

  it('keeps the eventPhase field of its own events as a field', async () => {
    const source = new LynxEventSource(URL_);
    let event: any;
    source.onopen = (opened) => (event = opened);
    await flush();
    expect(Object.getOwnPropertyDescriptor(event, 'eventPhase')).toEqual({
      value: 0,
      writable: true,
      enumerable: true,
      configurable: true,
    });
    source.close();
  });

  it('delivers each message in a task of its own, so a close queued by one stops the next whatever the chunks', async () => {
    const source = new LynxEventSource(URL_);
    const seen = record(source);
    source.onmessage = () => queueMicrotask(() => source.close());
    await flush();
    connections[0]!.write('data: a\n\ndata: b\n\n');
    await flush();
    expect(seen).toEqual(['open', 'message: a']);
  });

  it('makes each source the target of its own dispatch, as the DOM does', () => {
    const first = new LynxEventSource(URL_);
    const second = new LynxEventSource(URL_);
    const targets: unknown[] = [];
    first.onmessage = (event) => targets.push(event.target);
    second.onmessage = (event) => targets.push(event.target);
    const event = new MessageEvent('message', { data: 'x' });
    first.dispatchEvent(event);
    second.dispatchEvent(event);
    expect(targets).toEqual([first, second]);
    first.close();
    second.close();
  });

  it('neither announces nor reconnects when closed as the connection drops', async () => {
    vi.useFakeTimers();
    const source = new LynxEventSource(URL_);
    const seen = record(source);
    await vi.advanceTimersByTimeAsync(0);
    connections[0]!.fail();
    // The drop reaches it in a microtask; the error would follow in a task.
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    source.close();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(seen).toEqual(['open']);
    expect(fakeFetch).toHaveBeenCalledTimes(1);
  });

  it('throws a SyntaxError for a URL it can’t parse', () => {
    expect(() => new LynxEventSource('/relative')).toThrow(
      expect.objectContaining({ name: 'SyntaxError' }),
    );
  });

  it('has the standard ready-state constants', () => {
    expect([
      LynxEventSource.CONNECTING,
      LynxEventSource.OPEN,
      LynxEventSource.CLOSED,
    ]).toEqual([0, 1, 2]);
  });
});
