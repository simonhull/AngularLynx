import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { callOnBackground } from '../background-call';
import type { RelayedResponse, StreamMessage } from './background-fetch';
import { relayFetch } from './fetch';
import { onLiveStream, setFetchStreaming, streamingScope } from './streaming';

const listeners = vi.hoisted(
  () => new Map<number, (message: StreamMessage) => void>(),
);

vi.mock('../background-call', () => ({
  callOnBackground: vi.fn(),
  listenToFetchStream: vi.fn(
    (id: number, listener: (message: StreamMessage) => void) => {
      listeners.set(id, listener);
      return () => listeners.delete(id);
    },
  ),
}));

const call = vi.mocked(callOnBackground);

const URL_ = 'https://example.com/stream';

const head = (overrides: Partial<RelayedResponse> = {}): RelayedResponse => ({
  status: 200,
  statusText: 'OK',
  url: URL_,
  redirected: false,
  headers: [['content-type', 'text/event-stream']],
  body: null,
  ...overrides,
});

/**
 * The ID of the streamed request the main thread sent last.
 */
const lastStreamId = (): number => {
  const calls = call.mock.calls.filter(([name]) => name === 'fetchStream');
  return calls[calls.length - 1]![1] as number;
};

/**
 * Sends the main thread a message for the last streamed request.
 */
const push = (message: Omit<StreamMessage, 'id'>) => {
  const id = lastStreamId();
  listeners.get(id)?.({ id, ...message } as StreamMessage);
};

const decode = (bytes: Uint8Array | undefined) =>
  new TextDecoder().decode(bytes);

/**
 * Answers a streamed request's call with `response`, and every other call.
 */
const answerWith = (response: RelayedResponse | Promise<RelayedResponse>) =>
  call.mockImplementation(((name: string) =>
    name === 'fetchStream'
      ? Promise.resolve(response)
      : name === 'fetch'
        ? Promise.resolve({ ...head(), body: { text: 'whole' } })
        : Promise.resolve()) as typeof callOnBackground);

describe('the main thread’s fetch, streaming', () => {
  beforeEach(() => {
    call.mockReset();
    listeners.clear();
    answerWith(head());
  });

  afterEach(() => {
    setFetchStreaming('auto');
  });

  it('sends an ordinary request in one message, as it always has', async () => {
    const response = await relayFetch(URL_);

    expect(call).toHaveBeenCalledTimes(1);
    expect(call.mock.calls[0]![0]).toBe('fetch');
    expect(call.mock.calls[0]![2]).toEqual({
      url: URL_,
      method: 'GET',
      headers: [],
      body: null,
      options: {},
    });
    expect(await response.text()).toBe('whole');
  });

  it('streams a request that accepts text/event-stream, chunk by chunk as they arrive', async () => {
    const response = await relayFetch(URL_, {
      headers: { accept: 'text/event-stream' },
    });
    expect(call.mock.calls[0]![0]).toBe('fetchStream');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/event-stream');

    const reader = response.body!.getReader();
    push({ text: 'data: one\n\n' });
    expect(decode((await reader.read()).value)).toBe('data: one\n\n');
    push({ base64: btoa('data: two\n\n') });
    expect(decode((await reader.read()).value)).toBe('data: two\n\n');
    push({ end: true });
    expect(await reader.read()).toEqual({ done: true, value: undefined });
  });

  it('tells whoever watches the request’s signal when the background thread says the stream is live, before the head', async () => {
    let resolveHead!: (value: RelayedResponse) => void;
    answerWith(new Promise((resolve) => (resolveHead = resolve)));
    const controller = new AbortController();
    const onLive = vi.fn();
    onLiveStream(controller.signal, onLive);
    const pending = relayFetch(URL_, {
      headers: { accept: 'text/event-stream' },
      signal: controller.signal,
    });
    expect(onLive).not.toHaveBeenCalled();
    push({ live: true });
    expect(onLive).toHaveBeenCalledTimes(1);
    // Once is enough.
    push({ live: true });
    expect(onLive).toHaveBeenCalledTimes(1);
    resolveHead(head());
    const reader = (await pending).body!.getReader();
    push({ text: 'data: a\n\n' });
    expect(decode((await reader.read()).value)).toBe('data: a\n\n');
  });

  it('tells no one the stream is live once the head has come', async () => {
    const controller = new AbortController();
    const onLive = vi.fn();
    onLiveStream(controller.signal, onLive);
    await relayFetch(URL_, {
      headers: { accept: 'text/event-stream' },
      signal: controller.signal,
    });
    push({ live: true });
    expect(onLive).not.toHaveBeenCalled();
  });

  it('takes chunks that arrive before the head', async () => {
    let resolveHead!: (value: RelayedResponse) => void;
    answerWith(new Promise((resolve) => (resolveHead = resolve)));
    const pending = relayFetch(URL_, {
      lynxExtension: { enableFetchAPIStandardStreaming: true },
    });
    push({ text: 'early ' });
    push({ text: 'bird' });
    push({ end: true });
    resolveHead(head({ headers: [['content-type', 'text/plain']] }));

    expect(await (await pending).text()).toBe('early bird');
  });

  it('streams with Lynx’s own per-request flag', async () => {
    await relayFetch(URL_, {
      lynxExtension: { enableFetchAPIStandardStreaming: true },
    });
    expect(call.mock.calls[0]![0]).toBe('fetchStream');
  });

  it('streams what a streaming scope sends, and only that', async () => {
    await streamingScope(() => relayFetch(URL_));
    await relayFetch(URL_);
    expect(call.mock.calls.map(([name]) => name)).toEqual([
      'fetchStream',
      'fetch',
    ]);
  });

  it('streams every request with setFetchStreaming("always"), and those a rule picks with a function', async () => {
    setFetchStreaming('always');
    await relayFetch(URL_);
    setFetchStreaming((request) => request.url.endsWith('/live'));
    await relayFetch('https://example.com/live');
    await relayFetch(URL_);
    expect(call.mock.calls.map(([name]) => name)).toEqual([
      'fetchStream',
      'fetchStream',
      'fetch',
    ]);
  });

  it('streams nothing with setFetchStreaming("never"), the way back to bodies in one piece', async () => {
    setFetchStreaming('never');
    await relayFetch(URL_, { headers: { accept: 'text/event-stream' } });
    await relayFetch(URL_, {
      lynxExtension: { enableFetchAPIStandardStreaming: true },
    });
    await streamingScope(() => relayFetch(URL_));
    expect(call.mock.calls.map(([name]) => name)).toEqual([
      'fetch',
      'fetch',
      'fetch',
    ]);
  });

  it('joins the chunks for text() and arrayBuffer()', async () => {
    const response = await relayFetch(URL_, {
      headers: { accept: 'text/event-stream' },
    });
    const text = response.text();
    push({ text: 'é' });
    push({ base64: btoa(' and more') });
    push({ end: true });
    expect(await text).toBe('é and more');
  });

  it('errors the body with a TypeError when the connection fails mid-stream', async () => {
    const response = await relayFetch(URL_, {
      headers: { accept: 'text/event-stream' },
    });
    const reader = response.body!.getReader();
    push({ text: 'partial' });
    expect(decode((await reader.read()).value)).toBe('partial');
    push({ error: 'The network connection was lost.' });
    await expect(reader.read()).rejects.toThrow(
      new TypeError('The network connection was lost.'),
    );
  });

  it('rejects with a TypeError when the request fails before its head', async () => {
    call.mockImplementation((() =>
      Promise.reject(
        new Error('Could not connect to the server.'),
      )) as typeof callOnBackground);
    await expect(
      relayFetch(URL_, { headers: { accept: 'text/event-stream' } }),
    ).rejects.toThrow(new TypeError('Could not connect to the server.'));
    expect(listeners.size).toBe(0);
  });

  it('rejects with the signal’s reason when aborted before the head, and stops the background thread', async () => {
    answerWith(new Promise(() => {}));
    const controller = new AbortController();
    const pending = relayFetch(URL_, {
      headers: { accept: 'text/event-stream' },
      signal: controller.signal,
    });
    const id = lastStreamId();
    controller.abort();

    await expect(pending).rejects.toBe(controller.signal.reason);
    expect(call).toHaveBeenCalledWith('abortFetch', id);
    expect(listeners.size).toBe(0);
  });

  it('rejects when aborted after the body’s end but before the head, as a body in one piece arrives', async () => {
    let resolveHead!: (value: RelayedResponse) => void;
    answerWith(new Promise((resolve) => (resolveHead = resolve)));
    const controller = new AbortController();
    const pending = relayFetch(URL_, {
      headers: { accept: 'text/event-stream' },
      signal: controller.signal,
    });
    // The background thread's fallback sends the whole body, and its end,
    // before it answers with the head.
    push({ text: 'whole' });
    push({ end: true });
    controller.abort();
    resolveHead(head());

    await expect(pending).rejects.toBe(controller.signal.reason);
  });

  it('ignores an abort once the head has come and the body has ended', async () => {
    const controller = new AbortController();
    const response = await relayFetch(URL_, {
      headers: { accept: 'text/event-stream' },
      signal: controller.signal,
    });
    push({ text: 'all' });
    push({ end: true });
    controller.abort();

    expect(await response.text()).toBe('all');
  });

  it('errors the body with the signal’s reason when aborted mid-stream, and stops the background thread', async () => {
    const controller = new AbortController();
    const response = await relayFetch(URL_, {
      headers: { accept: 'text/event-stream' },
      signal: controller.signal,
    });
    const id = lastStreamId();
    const reader = response.body!.getReader();
    push({ text: 'one' });
    expect(decode((await reader.read()).value)).toBe('one');
    controller.abort();
    push({ text: 'ignored' });

    await expect(reader.read()).rejects.toBe(controller.signal.reason);
    expect(call).toHaveBeenCalledWith('abortFetch', id);
    expect(listeners.size).toBe(0);
  });

  it('stops the background thread when the body is canceled', async () => {
    const response = await relayFetch(URL_, {
      headers: { accept: 'text/event-stream' },
    });
    const id = lastStreamId();
    const reader = response.body!.getReader();
    await reader.cancel();

    // Canceled, the body ends rather than errors, as the Streams Standard says.
    expect(await reader.read()).toEqual({ done: true, value: undefined });
    expect(call).toHaveBeenCalledWith('abortFetch', id);
    expect(listeners.size).toBe(0);
  });

  it('ignores the head, or the failure, that arrives after an abort', async () => {
    for (const settle of ['resolve', 'reject'] as const) {
      let answer!: {
        resolve: (head: RelayedResponse) => void;
        reject: (error: Error) => void;
      };
      answerWith(
        new Promise<RelayedResponse>((resolve, reject) => {
          answer = { resolve, reject };
        }),
      );
      const controller = new AbortController();
      const pending = relayFetch(URL_, {
        headers: { accept: 'text/event-stream' },
        signal: controller.signal,
      });
      controller.abort();
      if (settle === 'resolve') answer.resolve(head());
      else answer.reject(new Error('The request was aborted'));

      await expect(pending).rejects.toBe(controller.signal.reason);
    }
  });

  it('carries on when the background thread can’t be told to stop', async () => {
    call.mockImplementation(((name: string) =>
      name === 'fetchStream'
        ? Promise.resolve(head())
        : Promise.reject(
            new Error('No background thread'),
          )) as typeof callOnBackground);
    const canceled = await relayFetch(URL_, {
      headers: { accept: 'text/event-stream' },
    });
    await canceled.body!.cancel();

    const controller = new AbortController();
    const aborted = await relayFetch(URL_, {
      headers: { accept: 'text/event-stream' },
      signal: controller.signal,
    });
    const reader = aborted.body!.getReader();
    controller.abort();
    await expect(reader.read()).rejects.toBe(controller.signal.reason);
    expect(listeners.size).toBe(0);
  });

  it('gives a response with no body content (204, HEAD) a null body', async () => {
    answerWith(head({ status: 204, statusText: 'No Content' }));
    const noContent = await relayFetch(URL_, {
      headers: { accept: 'text/event-stream' },
    });
    expect(noContent.body).toBeNull();
    answerWith(head());
    const headResponse = await relayFetch(URL_, {
      method: 'HEAD',
      headers: { accept: 'text/event-stream' },
    });
    expect(headResponse.body).toBeNull();
    expect(listeners.size).toBe(0);
  });

  it('clones a streamed response, each copy getting every chunk', async () => {
    const response = await relayFetch(URL_, {
      headers: { accept: 'text/event-stream' },
    });
    const copy = response.clone();
    expect(copy.status).toBe(200);
    expect(copy.url).toBe(URL_);
    push({ text: 'a' });
    push({ text: 'b' });
    push({ end: true });
    expect(await Promise.all([response.text(), copy.text()])).toEqual([
      'ab',
      'ab',
    ]);
  });
});
