import { base64ToBytes, bytesToBase64 } from './base64';
import { LynxTextDecoder, LynxTextEncoder } from './text-codec';

/**
 * The background thread's half of the main thread's `fetch` (see fetch.ts).
 * Lynx has `fetch` on the background thread only, and Angular runs on the
 * main thread, so the main thread's `fetch` sends each request here, where
 * background-call.ts's relay runs it, and this sends the response back.
 *
 * Everything crosses as JSON. A body is text when it can be, and base64
 * otherwise, since JSON can't carry bytes.
 */

/** A request or response body as it crosses threads. */
export type RelayedBody = { text: string } | { base64: string } | null;

/** A request as the main thread sends it. */
export type RelayedRequest = {
  url: string;
  method: string;
  /** Unique names, since the main thread's Headers joins repeated ones. */
  headers: [string, string][];
  body: RelayedBody;
  /** The rest of `RequestInit`, for hosts that use it (Lynx for Web's worker). */
  options: {
    cache?: string;
    credentials?: string;
    integrity?: string;
    keepalive?: boolean;
    mode?: string;
    priority?: string;
    redirect?: string;
    referrer?: string;
    referrerPolicy?: string;
  };
};

/** A response as the background thread sends it back. */
export type RelayedResponse = {
  status: number;
  statusText: string;
  url: string;
  redirected: boolean;
  headers: [string, string][];
  body: RelayedBody;
};

/**
 * Lynx's HTTP services don't reject when a request fails: they resolve with
 * status 499, the failure as its status text, and no headers
 * (`SDK_ERROR_STATUS_CODE` in LynxHttpService.m, `CODE_FAILED_INTERNALLY` in
 * LynxHttpService.kt). That covers a refused connection, a bad host, a
 * relative URL ("unsupported URL") and Android's cleartext block.
 */
const LYNX_FAILURE_STATUS = 499;

/** Statuses whose responses have no body (the Fetch Standard's null body statuses). */
const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304]);

/**
 * Media types sent as text. Others go as base64, since text would lose bytes
 * that aren't valid UTF-8.
 */
const TEXT_TYPE =
  /^(text\/|application\/([\w.+-]*\+)?(json|xml|javascript|ecmascript|x-www-form-urlencoded|graphql)\b)/;

/**
 * Whether a body of this `Content-Type` is safe to send as text: a textual
 * type in UTF-8. Lynx decodes `response.text()` as UTF-8 whatever the
 * charset, so another charset goes as bytes, for the main thread to decode.
 */
const isUtf8Text = (contentType: string | null): boolean => {
  if (!contentType) return false;
  const type = contentType.toLowerCase();
  const charset = /;\s*charset="?([^";]+)/.exec(type)?.[1];
  return (
    TEXT_TYPE.test(type) && (charset === undefined || /^utf-?8$/.test(charset))
  );
};

/**
 * A header name in the case HTTP/1.1 clients send it: `content-type` →
 * `Content-Type`, `x-api-key` → `X-Api-Key`.
 *
 * The main thread's Headers lowercases names, as the standard's does, but
 * Lynx's background `Headers` (through 4.2) matches them by exact spelling.
 * Its `Request` looks for `Content-Type`, and when that misses it adds
 * `Content-Type: text/plain;charset=UTF-8` beside the request's own. iOS
 * then sends whichever of the two it sets last (dictionary order), and
 * Android sends both. HTTP names are case-insensitive, so every name goes
 * in this case, not only that one, for a host's own HTTP service that looks
 * others up by their usual spelling.
 */
const canonicalName = (name: string): string =>
  name
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join('-');

const decodeBody = (body: RelayedBody): string | ArrayBuffer | undefined => {
  if (body === null) return undefined;
  if ('text' in body) return body.text;
  const bytes = base64ToBytes(body.base64);
  // Lynx's Request copies `body.buffer` whole, so it must hold only the body.
  return bytes.buffer;
};

/**
 * The thread's own `fetch`, by name rather than from `globalThis`: Lynx's
 * background thread passes it into the bundle's wrapper function as a
 * parameter, so `globalThis.fetch` is undefined there.
 */
const backgroundFetch = (): typeof fetch | undefined =>
  typeof fetch === 'function' ? fetch : undefined;

/** The controller for each request in flight, by the main thread's ID. */
const controllers = new Map<number, AbortController>();

/**
 * Runs a request for the main thread and resolves with the response, body
 * included. It rejects with a TypeError when the request fails, as `fetch`
 * does.
 *
 * @param id - The main thread's ID for the request, to abort it by.
 * @param request - The request.
 * @returns The response.
 */
export const fetchForMainThread = async (
  id: number,
  request: RelayedRequest,
): Promise<RelayedResponse> => {
  const fetchImpl = backgroundFetch();
  if (!fetchImpl) {
    throw new TypeError(
      "fetch isn't available on the background thread in this environment",
    );
  }
  const controller = new AbortController();
  controllers.set(id, controller);
  try {
    const response = await fetchImpl(request.url, {
      ...(request.options as RequestInit),
      method: request.method,
      headers: Object.fromEntries(
        request.headers.map(([name, value]) => [canonicalName(name), value]),
      ),
      body: decodeBody(request.body),
      signal: controller.signal,
    });
    const headers: [string, string][] = [];
    response.headers.forEach((value, name) => headers.push([name, value]));
    if (response.status === LYNX_FAILURE_STATUS && headers.length === 0) {
      throw new TypeError(response.statusText || 'Network request failed');
    }
    // Looked up by hand, since Lynx's `get()` matches names by exact spelling,
    // and a response's names come lowercase on Android but capitalized on
    // iOS (`Content-Type`).
    const contentType =
      headers.find(([name]) => name.toLowerCase() === 'content-type')?.[1] ??
      null;
    let body: RelayedBody = null;
    if (!NULL_BODY_STATUSES.has(response.status)) {
      body = isUtf8Text(contentType)
        ? { text: await response.text() }
        : {
            base64: bytesToBase64(new Uint8Array(await response.arrayBuffer())),
          };
    }
    return {
      status: response.status,
      statusText: response.statusText,
      // Lynx leaves out `redirected`, and on iOS and Android `url` is the request's.
      url: response.url || request.url,
      redirected: response.redirected === true,
      headers,
      body,
    };
  } finally {
    controllers.delete(id);
  }
};

/**
 * Aborts a request the main thread sent, when its signal aborts. The main
 * thread has already rejected its own promise; this stops the work here.
 *
 * @param id - The main thread's ID for the request.
 */
export const abortFetchForMainThread = (id: number): void => {
  controllers.get(id)?.abort();
  streams.get(id)?.();
};

/**
 * What the background thread sends the main thread for a streamed response:
 * that it's live, when the request goes to Lynx's fetch module, whose head
 * comes before the body has ended; then each chunk of the body (text or
 * base64, as a buffered body goes), then its end or the error that cut it
 * short.
 */
export type StreamMessage =
  | { id: number; live: true }
  | { id: number; text: string }
  | { id: number; base64: string }
  | { id: number; end: true }
  | { id: number; error: string };

/** Lynx's fetch module (`LynxFetchModule.java`, `LynxFetchModule.m`). */
type NativeFetchModule = {
  fetch(
    request: {
      method: string;
      url: string;
      origin: string;
      headers: Record<string, string>;
      body: ArrayBuffer;
      lynxExtension: Record<string, unknown>;
    },
    resolve: (response: NativeResponse) => void,
    reject: (error: { message?: string }) => void,
  ): void;
};

/** What the fetch module resolves with: the head, for a streamed request. */
type NativeResponse = {
  url?: string;
  status: number;
  statusText?: string;
  /** An empty string, not an object, when Android's service has none. */
  headers?: Record<string, string> | string;
  body?: ArrayBuffer;
  lynxExtension?: { streamingId?: string };
};

/** One of the fetch module's events for a streamed body. */
type StreamingEvent =
  | { event: 'onData'; data: ArrayBuffer }
  | { event: 'onEnd' }
  | { event: 'onError'; error?: string };

type Emitter = {
  addListener(name: string, listener: (event: StreamingEvent) => void): void;
  removeListener(name: string, listener: (event: StreamingEvent) => void): void;
};

/**
 * The fetch module and the emitter its streamed chunks arrive on, or
 * undefined where there are none: Lynx for Web's worker, the testing
 * library's background thread, or a host that doesn't register them.
 */
const nativeStreaming = ():
  | { module: NativeFetchModule; emitter: Emitter }
  | undefined => {
  try {
    const module =
      typeof NativeModules !== 'undefined' && NativeModules != null
        ? (NativeModules as Record<string, unknown>)['LynxFetchModule']
        : undefined;
    const emitter =
      typeof lynx !== 'undefined' &&
      typeof (lynx as any).getJSModule === 'function'
        ? (lynx as any).getJSModule('GlobalEventEmitter')
        : undefined;
    if (
      typeof (module as NativeFetchModule | undefined)?.fetch !== 'function' ||
      typeof emitter?.addListener !== 'function'
    ) {
      return undefined;
    }
    return { module: module as NativeFetchModule, emitter: emitter as Emitter };
  } catch {
    return undefined;
  }
};

/**
 * The page's URL, which Lynx's own `fetch` sends the fetch module as the
 * request's origin, for a host's HTTP service that reads it.
 */
const pageUrl = (): string => {
  try {
    return String((lynx as any).getNativeApp?.().__pageUrl ?? '');
  } catch {
    return '';
  }
};

/**
 * A request body's bytes, in a buffer that holds only them: LynxTextEncoder
 * and base64ToBytes() both return bytes that fill their buffer.
 */
const bodyBytes = (body: RelayedBody): ArrayBuffer => {
  if (body === null) return new ArrayBuffer(0);
  const bytes =
    'text' in body
      ? new LynxTextEncoder().encode(body.text)
      : base64ToBytes(body.base64);
  return bytes.buffer as ArrayBuffer;
};

/** Stops each streamed request in flight, by the main thread's ID. */
const streams = new Map<number, () => void>();

/**
 * Runs a request for the main thread with its response streamed: resolves
 * with the head (status and headers, `body` null), then hands `send` each
 * chunk of the body as it arrives, and its end or error.
 *
 * Lynx's own `fetch` streams only when the page config turns on
 * `enableFetchAPIStandardStreaming`, which it copies over whatever the
 * request asks (lynx.ts), and then streams every request. So this calls
 * Lynx's fetch module itself, with the flag set for this request alone, and
 * listens for the chunks the module sends as global events under the
 * response's `streamingId`, as Lynx's `fetch` does. It sends the module
 * what Lynx's `fetch` sends it, and so not the request's other options
 * (`cache`, `credentials`, `redirect` and the rest): Lynx's `Request` keeps
 * none of them, so a buffered request's reach the module no more than these.
 *
 * It first tells the main thread the stream is live: its head comes as soon
 * as the server answers. Where there's no fetch module (Lynx for Web's
 * worker, a test), the request goes through the thread's `fetch`, which
 * answers only once the whole body has come, so the stream isn't live: its
 * body follows as one chunk.
 *
 * @param id - The main thread's ID for the request, to abort it by.
 * @param request - The request.
 * @param send - Sends a message to the main thread.
 * @returns The response's head.
 */
export const streamFetchForMainThread = async (
  id: number,
  request: RelayedRequest,
  send: (message: StreamMessage) => void,
): Promise<RelayedResponse> => {
  const native = nativeStreaming();
  if (!native) {
    const response = await fetchForMainThread(id, request);
    const { body } = response;
    if (body !== null) {
      send(
        'text' in body ? { id, text: body.text } : { id, base64: body.base64 },
      );
    }
    send({ id, end: true });
    return { ...response, body: null };
  }
  const { module, emitter } = native;
  return new Promise((resolve, reject) => {
    let stopped = false;
    let streamingId: string | undefined;
    let decoder: LynxTextDecoder | undefined;
    let headSent = false;
    const stop = () => {
      stopped = true;
      streams.delete(id);
      if (streamingId !== undefined) {
        emitter.removeListener(streamingId, listener);
      }
      // The main thread waits for a reply to every call, so one aborted
      // before its head still gets one, which it ignores.
      if (!headSent) {
        headSent = true;
        reject(new TypeError('The request was aborted'));
      }
    };
    const listener = (event: StreamingEvent) => {
      if (stopped) return;
      if (event.event === 'onData') {
        const bytes = new Uint8Array(event.data);
        if (decoder) {
          const text = decoder.decode(bytes, { stream: true });
          if (text !== '') send({ id, text });
        } else if (bytes.byteLength > 0) {
          send({ id, base64: bytesToBase64(bytes) });
        }
      } else if (event.event === 'onEnd') {
        const rest = decoder?.decode() ?? '';
        if (rest !== '') send({ id, text: rest });
        stop();
        send({ id, end: true });
      } else {
        // iOS sends onEnd after onError; the stream has already ended.
        stop();
        send({ id, error: event.error || 'Network request failed' });
      }
    };
    // Aborted before the head arrives: the promise is the main thread's to
    // forget, and nothing more is sent. The fetch module has no way to
    // cancel a request (neither platform's HTTP service has one), so the
    // download carries on, unread.
    streams.set(id, stop);
    send({ id, live: true });
    module.fetch(
      {
        method: request.method,
        url: request.url,
        origin: pageUrl(),
        headers: Object.fromEntries(
          request.headers.map(([name, value]) => [canonicalName(name), value]),
        ),
        body: bodyBytes(request.body),
        lynxExtension: { enableFetchAPIStandardStreaming: true },
      },
      (response) => {
        if (stopped) return;
        const headers: [string, string][] =
          typeof response.headers === 'object' && response.headers !== null
            ? Object.entries(response.headers).map(([name, value]) => [
                name,
                String(value),
              ])
            : [];
        if (response.status === LYNX_FAILURE_STATUS && headers.length === 0) {
          headSent = true;
          stop();
          reject(
            new TypeError(response.statusText || 'Network request failed'),
          );
          return;
        }
        const contentType =
          headers.find(
            ([name]) => name.toLowerCase() === 'content-type',
          )?.[1] ?? null;
        if (isUtf8Text(contentType)) {
          // A chunk can end inside a character, which the decoder keeps
          // for the next. A byte order mark stays, as it does in a
          // buffered body's text: the main thread's decoder drops it.
          decoder = new LynxTextDecoder('utf-8', { ignoreBOM: true });
        }
        headSent = true;
        streamingId = response.lynxExtension?.streamingId;
        if (streamingId === undefined) {
          // A host's HTTP service that answers in one piece: the body is
          // in the response.
          const body = response.body;
          if (body && body.byteLength > 0) {
            listener({ event: 'onData', data: body });
          }
          listener({ event: 'onEnd' });
        } else {
          emitter.addListener(streamingId, listener);
        }
        resolve({
          status: response.status,
          statusText: response.statusText ?? '',
          url: response.url || request.url,
          // Lynx leaves out `redirected`, and its streamed responses carry
          // the request's URL.
          redirected: false,
          headers,
          body: null,
        });
      },
      (error) => {
        if (stopped) return;
        headSent = true;
        stop();
        reject(new TypeError(error?.message || 'Network request failed'));
      },
    );
  });
};
