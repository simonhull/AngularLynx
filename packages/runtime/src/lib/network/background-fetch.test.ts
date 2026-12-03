import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  abortFetchForMainThread,
  fetchForMainThread,
  streamFetchForMainThread,
  type RelayedRequest,
} from './background-fetch';

const request = (overrides: Partial<RelayedRequest> = {}): RelayedRequest => ({
  url: 'https://example.com/data',
  method: 'GET',
  headers: [],
  body: null,
  options: {},
  ...overrides,
});

/**
 * A stand-in for Lynx's background `fetch`, answering with `response`.
 */
const stubFetch = (response: Partial<Response> & { headers?: Headers }) => {
  const fetch = vi.fn(
    async (_url: string, _init: RequestInit): Promise<Response> =>
      ({
        status: 200,
        statusText: 'OK',
        url: '',
        headers: new Headers(),
        text: async () => 'text body',
        arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
        ...response,
      }) as Response,
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
};

describe('fetchForMainThread', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('rejects when the thread has no fetch', async () => {
    vi.stubGlobal('fetch', undefined);
    await expect(fetchForMainThread(1, request())).rejects.toThrow(TypeError);
  });

  it('sends the method, headers, options and a signal', async () => {
    const fetch = stubFetch({});
    await fetchForMainThread(
      1,
      request({
        method: 'PUT',
        headers: [['x-a', '1']],
        body: { text: '{"a":1}' },
        options: { credentials: 'include' },
      }),
    );

    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://example.com/data');
    expect(init).toMatchObject({
      method: 'PUT',
      headers: { 'X-A': '1' },
      body: '{"a":1}',
      credentials: 'include',
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("sends header names in canonical case, since Lynx's Request looks for `Content-Type` by its exact spelling", async () => {
    const fetch = stubFetch({});
    await fetchForMainThread(
      1,
      request({
        method: 'POST',
        // As the main thread's Headers lists them: lowercase.
        headers: [
          ['authorization', 'Bearer t'],
          ['content-type', 'application/json'],
          ['x-api-key', 'k'],
          ['x-ms-client-request-id', 'id'],
        ],
        body: { text: '{}' },
      }),
    );

    // Each name once, so Lynx adds no text/plain type of its own beside it.
    expect(fetch.mock.calls[0]![1].headers).toEqual({
      Authorization: 'Bearer t',
      'Content-Type': 'application/json',
      'X-Api-Key': 'k',
      'X-Ms-Client-Request-Id': 'id',
    });
  });

  it('sends a base64 body as an ArrayBuffer holding only the body', async () => {
    const fetch = stubFetch({});
    await fetchForMainThread(
      1,
      request({ method: 'POST', body: { base64: 'AQL6' } }),
    );

    const body = fetch.mock.calls[0]![1].body as ArrayBuffer;
    expect(body).toBeInstanceOf(ArrayBuffer);
    expect([...new Uint8Array(body)]).toEqual([1, 2, 250]);
  });

  it('sends a UTF-8 textual body back as text', async () => {
    for (const type of [
      'application/json',
      'application/problem+json; charset=utf-8',
      'text/html;charset="UTF-8"',
      'application/xml',
    ]) {
      stubFetch({ headers: new Headers({ 'content-type': type }) });
      const response = await fetchForMainThread(1, request());
      expect(response.body).toEqual({ text: 'text body' });
    }
  });

  it("reads the response's type whatever case its name is in, since Lynx's get() matches names by exact spelling", async () => {
    for (const name of ['Content-Type', 'content-type']) {
      // Lynx's Headers through 4.2: a Map keyed by the name as given.
      const entries = new Map([[name, 'application/json']]);
      stubFetch({
        headers: {
          forEach: (callback: (value: string, name: string) => void) =>
            entries.forEach(callback),
          get: (key: string) => entries.get(key) ?? null,
        } as unknown as Headers,
      });
      const response = await fetchForMainThread(1, request());
      expect(response.body).toEqual({ text: 'text body' });
    }
  });

  it('sends other bodies back as base64', async () => {
    for (const headers of [
      new Headers({ 'content-type': 'image/png' }),
      new Headers({ 'content-type': 'text/plain; charset=iso-8859-1' }),
      new Headers(),
    ]) {
      stubFetch({ headers });
      const response = await fetchForMainThread(1, request());
      expect(response.body).toEqual({
        base64: Buffer.from([1, 2, 3]).toString('base64'),
      });
    }
  });

  it('sends no body for a status that has none', async () => {
    stubFetch({ status: 204, headers: new Headers({ 'x-a': '1' }) });
    const response = await fetchForMainThread(1, request());
    expect(response.body).toBeNull();
  });

  it('sends back the status, headers, url and redirect', async () => {
    stubFetch({
      status: 404,
      statusText: 'Not Found',
      url: 'https://example.com/moved',
      redirected: true,
      headers: new Headers({ 'X-A': '1', 'content-type': 'text/plain' }),
    });
    const response = await fetchForMainThread(1, request());
    expect(response).toEqual({
      status: 404,
      statusText: 'Not Found',
      url: 'https://example.com/moved',
      redirected: true,
      headers: [
        ['content-type', 'text/plain'],
        ['x-a', '1'],
      ],
      body: { text: 'text body' },
    });
  });

  it("falls back to the request's URL, and to not redirected, where Lynx leaves them out", async () => {
    stubFetch({ redirected: undefined });
    const response = await fetchForMainThread(1, request());
    expect(response.url).toBe('https://example.com/data');
    expect(response.redirected).toBe(false);
  });

  it("rejects Lynx's 499 failure response with its status text, as fetch rejects a failed request", async () => {
    stubFetch({ status: 499, statusText: 'Could not connect to the server.' });
    await expect(fetchForMainThread(1, request())).rejects.toThrow(
      new TypeError('Could not connect to the server.'),
    );
    stubFetch({ status: 499, statusText: '' });
    await expect(fetchForMainThread(1, request())).rejects.toThrow(
      'Network request failed',
    );
  });

  it('keeps a 499 that a server sent, which has headers', async () => {
    stubFetch({ status: 499, headers: new Headers({ server: 'nginx' }) });
    const response = await fetchForMainThread(1, request());
    expect(response.status).toBe(499);
  });

  it('rejects when the fetch rejects', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('offline');
      }),
    );
    await expect(fetchForMainThread(1, request())).rejects.toThrow('offline');
  });
});

describe('abortFetchForMainThread', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('aborts the request in flight with that ID', async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            signal = init.signal!;
            signal.addEventListener('abort', () => reject(signal!.reason));
          }),
      ),
    );
    const pending = fetchForMainThread(7, request());
    abortFetchForMainThread(8);
    expect(signal!.aborted).toBe(false);
    abortFetchForMainThread(7);
    expect(signal!.aborted).toBe(true);
    await expect(pending).rejects.toBeDefined();
    // Done, so there's nothing left to abort.
    abortFetchForMainThread(7);
  });
});

/**
 * A stand-in for Lynx's fetch module and the global event emitter its
 * streamed chunks arrive on.
 */
const stubFetchModule = () => {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const emitter = {
    addListener: vi.fn((name: string, listener: (event: unknown) => void) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(listener);
    }),
    removeListener: vi.fn(
      (name: string, listener: (event: unknown) => void) => {
        listeners.get(name)?.delete(listener);
      },
    ),
  };
  const calls: {
    request: any;
    resolve: (response: unknown) => void;
    reject: (error: unknown) => void;
  }[] = [];
  const module = {
    fetch: vi.fn(
      (
        request: unknown,
        resolve: (response: unknown) => void,
        reject: (error: unknown) => void,
      ) => {
        calls.push({ request, resolve, reject });
      },
    ),
  };
  vi.stubGlobal('NativeModules', { LynxFetchModule: module });
  vi.stubGlobal('lynx', {
    getJSModule: (name: string) =>
      name === 'GlobalEventEmitter' ? emitter : undefined,
    getNativeApp: () => ({ __pageUrl: 'file://main.lynx.bundle' }),
  });
  const emit = (name: string, event: unknown) => {
    for (const listener of Array.from(listeners.get(name) ?? [])) {
      listener(event);
    }
  };
  return { module, emitter, calls, emit, listeners };
};

const bytes = (text: string) => new TextEncoder().encode(text).buffer;

describe('streamFetchForMainThread', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('calls Lynx’s fetch module with the standard streaming flag for this request alone', async () => {
    const { calls } = stubFetchModule();
    const send = vi.fn();
    void streamFetchForMainThread(
      1,
      request({
        method: 'POST',
        headers: [['content-type', 'application/json']],
        body: { text: '{"é":1}' },
      }),
      send,
    );

    const sent = calls[0]!.request;
    expect(sent).toMatchObject({
      method: 'POST',
      url: 'https://example.com/data',
      origin: 'file://main.lynx.bundle',
      headers: { 'Content-Type': 'application/json' },
      lynxExtension: { enableFetchAPIStandardStreaming: true },
    });
    expect(new TextDecoder().decode(sent.body)).toBe('{"é":1}');
    expect(sent.body.byteLength).toBe(8);
  });

  it('tells the main thread, before it calls the fetch module, that the head will come before the body ends', () => {
    const { module } = stubFetchModule();
    const send = vi.fn();
    void streamFetchForMainThread(1, request(), send);

    expect(send.mock.calls.map(([message]) => message)).toEqual([
      { id: 1, live: true },
    ]);
    expect(send.mock.invocationCallOrder[0]).toBeLessThan(
      module.fetch.mock.invocationCallOrder[0]!,
    );
  });

  it('resolves with the head, then sends each chunk as it arrives, and the end', async () => {
    const { calls, emit, listeners } = stubFetchModule();
    const send = vi.fn();
    const pending = streamFetchForMainThread(1, request(), send);
    calls[0]!.resolve({
      url: 'https://example.com/data',
      status: 200,
      statusText: 'OK',
      headers: { 'Content-Type': 'text/event-stream' },
      body: new ArrayBuffer(0),
      lynxExtension: { streamingId: 'LynxFetchModuleStreamingEvent0' },
    });

    expect(await pending).toEqual({
      status: 200,
      statusText: 'OK',
      url: 'https://example.com/data',
      redirected: false,
      headers: [['Content-Type', 'text/event-stream']],
      body: null,
    });
    emit('LynxFetchModuleStreamingEvent0', {
      event: 'onData',
      data: bytes('data: 1\n\n'),
    });
    expect(send).toHaveBeenLastCalledWith({ id: 1, text: 'data: 1\n\n' });
    emit('LynxFetchModuleStreamingEvent0', { event: 'onEnd' });
    expect(send).toHaveBeenLastCalledWith({ id: 1, end: true });
    expect(listeners.get('LynxFetchModuleStreamingEvent0')!.size).toBe(0);
  });

  it('keeps a character a chunk cuts in two for the next chunk', async () => {
    const { calls, emit } = stubFetchModule();
    const send = vi.fn();
    const pending = streamFetchForMainThread(1, request(), send);
    calls[0]!.resolve({
      status: 200,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
      lynxExtension: { streamingId: 's' },
    });
    await pending;
    const all = new TextEncoder().encode('aé');
    emit('s', { event: 'onData', data: all.slice(0, 2).buffer });
    emit('s', { event: 'onData', data: all.slice(2).buffer });
    emit('s', { event: 'onEnd' });

    expect(send.mock.calls.map(([message]) => message)).toEqual([
      { id: 1, live: true },
      { id: 1, text: 'a' },
      { id: 1, text: 'é' },
      { id: 1, end: true },
    ]);
  });

  it('sends a body that isn’t UTF-8 text as base64', async () => {
    const { calls, emit } = stubFetchModule();
    const send = vi.fn();
    const pending = streamFetchForMainThread(1, request(), send);
    calls[0]!.resolve({
      status: 200,
      headers: { 'content-type': 'application/octet-stream' },
      lynxExtension: { streamingId: 's' },
    });
    await pending;
    emit('s', { event: 'onData', data: new Uint8Array([0, 255]).buffer });

    expect(send).toHaveBeenLastCalledWith({ id: 1, base64: 'AP8=' });
  });

  it('sends the error that ends a stream, and nothing after it', async () => {
    const { calls, emit } = stubFetchModule();
    const send = vi.fn();
    const pending = streamFetchForMainThread(1, request(), send);
    calls[0]!.resolve({
      status: 200,
      headers: { 'content-type': 'text/plain' },
      lynxExtension: { streamingId: 's' },
    });
    await pending;
    emit('s', { event: 'onError', error: 'The network connection was lost.' });
    // iOS sends onEnd after onError.
    emit('s', { event: 'onEnd' });

    expect(send.mock.calls.map(([message]) => message)).toEqual([
      { id: 1, live: true },
      { id: 1, error: 'The network connection was lost.' },
    ]);
  });

  it('rejects with a TypeError when the HTTP service fails the request (status 499, no headers)', async () => {
    const { calls } = stubFetchModule();
    const pending = streamFetchForMainThread(1, request(), vi.fn());
    calls[0]!.resolve({
      status: 499,
      statusText: 'java.net.ConnectException: Failed to connect',
      headers: '',
      lynxExtension: { streamingId: 's' },
    });
    await expect(pending).rejects.toThrow(
      new TypeError('java.net.ConnectException: Failed to connect'),
    );
  });

  it('rejects with a TypeError when the fetch module rejects', async () => {
    const { calls } = stubFetchModule();
    const pending = streamFetchForMainThread(1, request(), vi.fn());
    calls[0]!.reject({ message: 'Lynx Http Service not registered' });
    await expect(pending).rejects.toThrow(
      new TypeError('Lynx Http Service not registered'),
    );
  });

  it('stops sending when the main thread aborts, before or after the head', async () => {
    const { calls, emit, listeners } = stubFetchModule();
    const send = vi.fn();
    const early = streamFetchForMainThread(1, request(), send);
    abortFetchForMainThread(1);
    // The main thread waits for a reply to every call, which it ignores.
    await expect(early).rejects.toThrow(TypeError);
    calls[0]!.resolve({
      status: 200,
      headers: { 'content-type': 'text/plain' },
      lynxExtension: { streamingId: 'a' },
    });
    expect(listeners.has('a')).toBe(false);

    const late = streamFetchForMainThread(2, request(), send);
    calls[1]!.resolve({
      status: 200,
      headers: { 'content-type': 'text/plain' },
      lynxExtension: { streamingId: 'b' },
    });
    await late;
    abortFetchForMainThread(2);
    emit('b', { event: 'onData', data: bytes('x') });
    expect(listeners.get('b')!.size).toBe(0);
    // Only that each was live, sent before the fetch module was called.
    expect(send.mock.calls.map(([message]) => message)).toEqual([
      { id: 1, live: true },
      { id: 2, live: true },
    ]);
  });

  it('sends the body of an HTTP service that answers in one piece as one chunk', async () => {
    const { calls } = stubFetchModule();
    const send = vi.fn();
    const pending = streamFetchForMainThread(1, request(), send);
    calls[0]!.resolve({
      status: 200,
      headers: { 'content-type': 'text/plain' },
      body: bytes('all at once'),
      lynxExtension: {},
    });
    await pending;
    expect(send.mock.calls.map(([message]) => message)).toEqual([
      { id: 1, live: true },
      { id: 1, text: 'all at once' },
      { id: 1, end: true },
    ]);
  });

  it('sends a base64 body, and an empty one, as bytes that fill their buffer', async () => {
    const { calls } = stubFetchModule();
    void streamFetchForMainThread(
      1,
      request({ method: 'POST', body: { base64: 'AP8=' } }),
      vi.fn(),
    );
    void streamFetchForMainThread(2, request(), vi.fn());

    expect([...new Uint8Array(calls[0]!.request.body)]).toEqual([0, 255]);
    expect(calls[0]!.request.body.byteLength).toBe(2);
    expect(calls[1]!.request.body.byteLength).toBe(0);
  });

  it('sends an empty origin where the page has no URL to give', async () => {
    const { calls } = stubFetchModule();
    for (const getNativeApp of [
      undefined,
      () => ({}),
      () => {
        throw new Error('no native app');
      },
    ]) {
      vi.stubGlobal('lynx', {
        ...(globalThis as any).lynx,
        getNativeApp,
      });
      void streamFetchForMainThread(1, request(), vi.fn());
    }
    expect(calls.map(({ request }) => request.origin)).toEqual(['', '', '']);
  });

  it('falls back to the thread’s fetch when looking for the fetch module throws', async () => {
    vi.stubGlobal(
      'NativeModules',
      new Proxy(
        {},
        {
          get: () => {
            throw new Error('no native modules');
          },
        },
      ),
    );
    stubFetch({
      headers: new Headers({ 'content-type': 'text/plain' }),
      text: async () => 'buffered',
    });
    const send = vi.fn();
    await streamFetchForMainThread(1, request(), send);
    expect(send).toHaveBeenLastCalledWith({ id: 1, end: true });
  });

  it('falls back with a base64 body as one chunk, and with no chunk for a response that has no body', async () => {
    stubFetch({ headers: new Headers({ 'content-type': 'image/png' }) });
    const send = vi.fn();
    await streamFetchForMainThread(1, request(), send);
    stubFetch({ status: 204 });
    await streamFetchForMainThread(2, request(), send);

    expect(send.mock.calls.map(([message]) => message)).toEqual([
      { id: 1, base64: Buffer.from([1, 2, 3]).toString('base64') },
      { id: 1, end: true },
      { id: 2, end: true },
    ]);
  });

  it('sends nothing for an empty chunk, or one that ends inside a character, and ends a cut character as a replacement', async () => {
    const { calls, emit } = stubFetchModule();
    const send = vi.fn();
    const pending = streamFetchForMainThread(1, request(), send);
    calls[0]!.resolve({
      status: 200,
      headers: { 'X-Request-Id': '7', 'Content-Type': 'text/plain' },
      lynxExtension: { streamingId: 's' },
    });
    await pending;
    emit('s', { event: 'onData', data: new ArrayBuffer(0) });
    emit('s', {
      event: 'onData',
      data: new TextEncoder().encode('é').slice(0, 1).buffer,
    });
    emit('s', { event: 'onEnd' });

    expect(send.mock.calls.map(([message]) => message)).toEqual([
      { id: 1, live: true },
      { id: 1, text: '\uFFFD' },
      { id: 1, end: true },
    ]);
  });

  it('sends nothing for an empty chunk of a body that isn’t text, nor for its end', async () => {
    const { calls, emit } = stubFetchModule();
    const send = vi.fn();
    const pending = streamFetchForMainThread(1, request(), send);
    calls[0]!.resolve({
      status: 200,
      headers: {},
      lynxExtension: { streamingId: 's' },
    });
    await pending;
    emit('s', { event: 'onData', data: new ArrayBuffer(0) });
    emit('s', { event: 'onEnd' });

    expect(send.mock.calls.map(([message]) => message)).toEqual([
      { id: 1, live: true },
      { id: 1, end: true },
    ]);
  });

  it('ignores what the emitter delivers once the stream has stopped', async () => {
    const { calls, emitter, emit } = stubFetchModule();
    // An emitter that still delivers to a listener it was asked to remove.
    emitter.removeListener.mockImplementation(() => {});
    const send = vi.fn();
    const pending = streamFetchForMainThread(1, request(), send);
    calls[0]!.resolve({
      status: 200,
      headers: { 'content-type': 'text/plain' },
      lynxExtension: { streamingId: 's' },
    });
    await pending;
    emit('s', { event: 'onError', error: '' });
    emit('s', { event: 'onData', data: bytes('late') });

    expect(send.mock.calls.map(([message]) => message)).toEqual([
      { id: 1, live: true },
      { id: 1, error: 'Network request failed' },
    ]);
  });

  it('fails a request with a generic message when the HTTP service or the fetch module gives none', async () => {
    const { calls } = stubFetchModule();
    const failed = streamFetchForMainThread(1, request(), vi.fn());
    calls[0]!.resolve({ status: 499, headers: null });
    await expect(failed).rejects.toThrow(
      new TypeError('Network request failed'),
    );

    const rejected = streamFetchForMainThread(2, request(), vi.fn());
    calls[1]!.reject(undefined);
    await expect(rejected).rejects.toThrow(
      new TypeError('Network request failed'),
    );
  });

  it('ignores the fetch module’s failure after the main thread aborts', async () => {
    const { calls } = stubFetchModule();
    const pending = streamFetchForMainThread(1, request(), vi.fn());
    abortFetchForMainThread(1);
    calls[0]!.reject({ message: 'too late' });
    await expect(pending).rejects.toThrow(
      new TypeError('The request was aborted'),
    );
  });

  it('ends at once the response of an HTTP service that answers in one piece with no body', async () => {
    const { calls } = stubFetchModule();
    const send = vi.fn();
    const pending = streamFetchForMainThread(1, request(), send);
    calls[0]!.resolve({ status: 200, headers: {} });
    expect(await pending).toMatchObject({
      status: 200,
      statusText: '',
      url: 'https://example.com/data',
    });
    expect(send.mock.calls.map(([message]) => message)).toEqual([
      { id: 1, live: true },
      { id: 1, end: true },
    ]);
  });

  it('gives the fetch module what Lynx’s own fetch gives it, and the thread’s fetch the request’s options', async () => {
    // Lynx's own fetch drops a RequestInit's other options before it calls
    // the fetch module (its Request keeps none), so they mean nothing to the
    // module either way. Where there's no module, as in Lynx for Web's
    // worker, the thread's fetch gets them, as a buffered request's does.
    const options = { cache: 'no-store', credentials: 'include' };
    const { calls } = stubFetchModule();
    void streamFetchForMainThread(1, request({ options }), vi.fn());
    expect(Object.keys(calls[0]!.request).sort()).toEqual([
      'body',
      'headers',
      'lynxExtension',
      'method',
      'origin',
      'url',
    ]);

    vi.unstubAllGlobals();
    const fetch = stubFetch({});
    await streamFetchForMainThread(2, request({ options }), vi.fn());
    expect(fetch.mock.calls[0]![1]).toMatchObject(options);
  });

  it('falls back to the thread’s fetch, with the body as one chunk, where there’s no fetch module', async () => {
    stubFetch({
      headers: new Headers({ 'content-type': 'text/plain' }),
      text: async () => 'buffered',
    });
    const send = vi.fn();
    const response = await streamFetchForMainThread(1, request(), send);

    expect(response.body).toBeNull();
    expect(response.headers).toEqual([['content-type', 'text/plain']]);
    expect(send.mock.calls.map(([message]) => message)).toEqual([
      { id: 1, text: 'buffered' },
      { id: 1, end: true },
    ]);
  });
});
