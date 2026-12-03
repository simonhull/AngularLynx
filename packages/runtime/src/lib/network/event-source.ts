import {
  AT_TARGET,
  GlobalEventTarget,
  setEventProperty,
} from '../global-events/event-target';
import { LynxDOMException } from './dom-exception';
import { onLiveStream } from './streaming';

/**
 * `EventSource` for Lynx's main thread, which has none, built on the main
 * thread's `fetch`, whose response streams because the request accepts
 * `text/event-stream` (streaming.ts).
 *
 * Lynx's own `lynx.EventSource`, on the background thread, can't be used: it
 * asks Lynx's fetch module for its deprecated streaming mode, which expects
 * the body itself to carry HTTP chunked framing, so against an ordinary
 * server it fails on Android (`errorStreamingMalformedResponse`) and delivers
 * nothing on iOS. It also reads each chunk as a whole event, and has no
 * reconnection, `retry`, `Last-Event-ID` or `readyState`.
 *
 * This follows the HTML Standard's server-sent events: the stream is decoded
 * as UTF-8 and parsed line by line across chunks (CRLF, LF or CR), with the
 * `event`, `data`, `id` and `retry` fields; it reconnects after the
 * reconnection time when the connection drops or the stream ends, sending
 * the last event ID as `Last-Event-ID`; and it fails for good, with no
 * reconnection, when the response isn't a 200 `text/event-stream`. Each
 * message, and the `error` that announces a reconnection, is dispatched in
 * a task of its own, as the standard queues them, so a close that a
 * listener queues stops the next message whichever chunk carried it.
 */

const CONNECTING = 0;
const OPEN = 1;
const CLOSED = 2;

/**
 * The reconnection time before a stream sets one with `retry`. The HTML
 * Standard leaves it to the browser: Chrome and Safari wait 3 s, Firefox
 * 5 s.
 */
const DEFAULT_RECONNECTION_TIME = 3000;

/**
 * The shortest reconnection time a `retry` field can set. The HTML Standard
 * takes any number, but a server that sends `retry: 0` and ends each stream
 * at once would have the main thread reconnecting in a loop, so a shorter
 * one waits this long, as Firefox's does (`MIN_RECONNECTION_TIME_VALUE`).
 */
const MIN_RECONNECTION_TIME = 500;

/**
 * How long a connection waits for its response before it gives up and
 * reconnects. A browser's network stack ends a request it gets no answer to
 * (Firefox after 5 minutes, `network.http.response.timeout`), and the
 * EventSource then reconnects; Lynx's can leave one pending for good (on
 * iOS, a streamed request that can't connect never settles), which would
 * leave the source connecting forever. Once the response has come, a
 * stream may stay quiet as long as it likes, as in a browser.
 *
 * The deadline applies only to a live stream, one that goes to Lynx's fetch
 * module with streaming on, and it runs from when the background thread
 * says so (onLiveStream()). Any other response comes only once the whole
 * stream has ended, so a deadline would cut off every stream that lasts
 * longer: under provideFetchStreaming('never'), and where the background
 * thread has no fetch module to stream through, there's none.
 *
 * Giving up stops only the main thread's wait: Lynx's HTTP service has no
 * way to cancel a request. With Lynx's own services, nothing is still
 * running by then. On iOS, the request that never settles is one that
 * failed before its head: `URLSession` ends one that can't connect, or that
 * gets nothing for 60 s, and Lynx sends the error under a streaming ID the
 * background thread only learns from the head. On Android, OkHttp gives up
 * after 10 s and Lynx reports it, so the fetch fails first. A host's own
 * HTTP service that answers a streamed request with its head and body
 * together still counts as live, so there a stream that ends after more
 * than 5 minutes is abandoned; provideFetchStreaming('never') turns
 * streaming, and the deadline, off.
 */
const RESPONSE_TIMEOUT = 300_000;

/** A `retry` field's value: ASCII digits only. */
const DIGITS = /^[0-9]+$/;

/**
 * An event an EventSource dispatches: `open`, `error` or a message.
 */
class SourceEvent {
  readonly bubbles = false;
  readonly cancelable = false;
  readonly composed = false;
  readonly isTrusted = true;
  readonly timeStamp = Date.now();
  defaultPrevented = false;
  /** `NONE` outside a dispatch. */
  eventPhase = 0;
  target: unknown = undefined;
  currentTarget: unknown = undefined;

  constructor(readonly type: string) {}

  preventDefault(): void {}
  stopPropagation(): void {}
  stopImmediatePropagation(): void {}
  composedPath(): unknown[] {
    return this.target ? [this.target] : [];
  }
}

/**
 * A message from the stream, as `MessageEvent` has it.
 */
class SourceMessageEvent extends SourceEvent {
  readonly ports: readonly unknown[] = [];
  readonly source = null;

  constructor(
    type: string,
    readonly data: string,
    readonly origin: string,
    readonly lastEventId: string,
  ) {
    super(type);
  }
}

type Listener =
  | ((event: any) => unknown)
  | { handleEvent(event: any): unknown };

/**
 * A URL's origin, serialized: `https://example.com:8443`.
 */
const originOf = (url: string): string => {
  try {
    return new URL(url).origin;
  } catch {
    return 'null';
  }
};

/**
 * A `Content-Type`'s essence: its type and subtype, lowercase.
 */
const essence = (contentType: string | null): string =>
  (contentType ?? '').split(';')[0]!.trim().toLowerCase();

export class LynxEventSource {
  static readonly CONNECTING = CONNECTING;
  static readonly OPEN = OPEN;
  static readonly CLOSED = CLOSED;
  readonly CONNECTING = CONNECTING;
  readonly OPEN = OPEN;
  readonly CLOSED = CLOSED;

  readonly url: string;
  readonly withCredentials: boolean;
  readyState: number = CONNECTING;
  onopen: ((event: SourceEvent) => unknown) | null = null;
  onmessage: ((event: SourceMessageEvent) => unknown) | null = null;
  onerror: ((event: SourceEvent) => unknown) | null = null;

  readonly #target = new GlobalEventTarget(this);
  #reconnectionTime = DEFAULT_RECONNECTION_TIME;
  /** The last event ID string, sent as `Last-Event-ID` when it reconnects. */
  #lastEventId = '';
  #controller: AbortController | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** Gives up on the connection in progress if its response doesn't come. */
  #responseTimer: ReturnType<typeof setTimeout> | undefined;
  #origin = '';

  // The parser's state, for the connection in progress.
  #line = '';
  /** Whether the last chunk ended with a CR, so an LF that starts the next ends nothing. */
  #afterCR = false;
  #data = '';
  #eventType = '';
  #idBuffer = '';

  constructor(url: string | URL, init: { withCredentials?: boolean } = {}) {
    let parsed: string;
    try {
      parsed = new URL(String(url)).href;
    } catch {
      throw new LynxDOMException(
        `Failed to construct 'EventSource': Cannot open an EventSource to '${String(url)}'. The URL is invalid. Lynx has no page URL to resolve a relative URL against, so this needs an absolute URL.`,
        'SyntaxError',
      );
    }
    this.url = parsed;
    this.withCredentials = !!init.withCredentials;
    this.#origin = originOf(parsed);
    // A browser connects as the constructor returns, from a task, so a
    // listener added right after it sees `open`.
    this.#connect();
  }

  addEventListener(
    type: string,
    listener: Listener | null,
    options?: boolean | { once?: boolean; signal?: AbortSignal },
  ): void {
    this.#target.addEventListener(type, listener, options as never);
  }

  removeEventListener(
    type: string,
    listener: Listener | null,
    options?: boolean,
  ): void {
    this.#target.removeEventListener(type, listener, options);
  }

  dispatchEvent(event: { type: string }): boolean {
    // The listeners' dispatch sets these too, but `on<type>` runs first. A
    // platform Event has them as getters, which only a definition shadows.
    // Nothing propagates to an EventSource, so each dispatch is its own
    // target's, as the DOM sets it, even for an event dispatched before.
    // What a dispatch it's nested in set (the same event, dispatched again
    // from a handler), put back once `on<type>` is done, as the listeners'
    // dispatch puts back what it found (see GlobalEventTarget).
    const currentTarget = Object.getOwnPropertyDescriptor(
      event,
      'currentTarget',
    );
    const phase = Object.getOwnPropertyDescriptor(event, 'eventPhase');
    setEventProperty(event, 'target', this);
    setEventProperty(event, 'currentTarget', this);
    setEventProperty(event, 'eventPhase', AT_TARGET);
    try {
      const handler = (this as any)[`on${event.type}`];
      // `on<type>` runs among the listeners, in the order it was set; set
      // before any listener, as it nearly always is, it runs first.
      if (typeof handler === 'function') {
        try {
          handler.call(this, event);
        } catch (error) {
          queueMicrotask(() => {
            throw error;
          });
        }
      }
    } finally {
      // The listeners' dispatch sets its own, and leaves what it found. A
      // platform Event's come back to its prototype's getters.
      if (currentTarget) {
        Object.defineProperty(event, 'currentTarget', currentTarget);
      } else {
        delete (event as { currentTarget?: unknown }).currentTarget;
      }
      if (phase) {
        Object.defineProperty(event, 'eventPhase', phase);
      } else {
        delete (event as { eventPhase?: unknown }).eventPhase;
      }
    }
    return this.#target.dispatchEvent(event);
  }

  /**
   * Closes the connection, and stops it reconnecting. No event fires.
   */
  close(): void {
    this.readyState = CLOSED;
    this.#stop();
  }

  #stop(): void {
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#clearResponseTimer();
    this.#controller?.abort();
    this.#controller = undefined;
  }

  #connect(): void {
    const controller = new AbortController();
    this.#controller = controller;
    const headers: Record<string, string> = { accept: 'text/event-stream' };
    if (this.#lastEventId !== '') headers['last-event-id'] = this.#lastEventId;
    const live = () =>
      this.#controller === controller && this.readyState !== CLOSED;
    // From a task, as a browser fetches: the constructor returns first.
    Promise.resolve()
      .then(() => {
        // Only a live stream's response comes as soon as the server
        // answers; any other comes once the whole stream has ended, however
        // long that takes, so it has no deadline. Aborting makes the fetch
        // reject, and the catch below reconnects.
        onLiveStream(controller.signal, () => {
          if (!live()) return;
          this.#responseTimer = setTimeout(() => {
            this.#responseTimer = undefined;
            controller.abort();
          }, RESPONSE_TIMEOUT);
        });
        return globalThis.fetch(this.url, {
          headers,
          cache: 'no-store',
          credentials: this.withCredentials ? 'include' : 'same-origin',
          signal: controller.signal,
        });
      })
      .then(async (response) => {
        if (!live()) return;
        this.#clearResponseTimer();
        if (
          response.status !== 200 ||
          essence(response.headers.get('content-type')) !== 'text/event-stream'
        ) {
          this.#fail();
          void response.body?.cancel().catch(() => {});
          return;
        }
        this.#origin = originOf(response.url || this.url);
        this.#resetParser();
        this.readyState = OPEN;
        this.dispatchEvent(new SourceEvent('open'));
        const reader = response.body?.getReader();
        const Decoder = (globalThis as any).TextDecoder as typeof TextDecoder;
        // A byte order mark at the start of the stream is dropped, as the
        // decoder does.
        const decoder = new Decoder();
        while (reader) {
          const { done, value } = await reader.read();
          if (!live()) {
            void reader.cancel().catch(() => {});
            return;
          }
          if (done) break;
          this.#parse(decoder.decode(value, { stream: true }));
        }
        this.#parse(decoder.decode());
        // An event the stream ended before it finished is dropped.
        if (live()) this.#reconnect();
      })
      .catch(() => {
        if (!live()) return;
        this.#clearResponseTimer();
        this.#reconnect();
      });
  }

  #clearResponseTimer(): void {
    if (this.#responseTimer !== undefined) clearTimeout(this.#responseTimer);
    this.#responseTimer = undefined;
  }

  /**
   * Fails the connection: the response wasn't a stream of events, so it
   * doesn't reconnect.
   */
  #fail(): void {
    this.readyState = CLOSED;
    this.#controller = undefined;
    this.dispatchEvent(new SourceEvent('error'));
  }

  /**
   * Reestablishes the connection after the reconnection time, announced in
   * a task after the messages already queued.
   */
  #reconnect(): void {
    this.#controller = undefined;
    setTimeout(() => {
      if (this.readyState === CLOSED) return;
      this.readyState = CONNECTING;
      this.dispatchEvent(new SourceEvent('error'));
      // A listener may have closed it.
      if (this.readyState !== CONNECTING) return;
      // close() clears the timer, so it fires only while still connecting.
      this.#timer = setTimeout(() => {
        this.#timer = undefined;
        this.#connect();
      }, this.#reconnectionTime);
    }, 0);
  }

  /**
   * Each stream starts with empty buffers, the last event ID's included (the
   * HTML Standard's "last event ID buffer"); the last event ID string it
   * sent as `Last-Event-ID` stays until an event of the new stream sets it.
   */
  #resetParser(): void {
    this.#line = '';
    this.#afterCR = false;
    this.#data = '';
    this.#eventType = '';
    this.#idBuffer = '';
  }

  /**
   * Splits decoded text into lines, which may span chunks, and handles each
   * complete one.
   */
  #parse(text: string): void {
    let start = 0;
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code !== 0x0a && code !== 0x0d) continue;
      if (code === 0x0a && this.#afterCR && i === start) {
        // The LF of a CRLF the previous chunk cut after its CR.
        this.#afterCR = false;
        start = i + 1;
        continue;
      }
      this.#afterCR = false;
      this.#handleLine(this.#line + text.slice(start, i));
      this.#line = '';
      if (code === 0x0d) {
        if (i + 1 < text.length) {
          if (text.charCodeAt(i + 1) === 0x0a) i++;
        } else {
          this.#afterCR = true;
        }
      }
      start = i + 1;
    }
    if (start < text.length) {
      this.#afterCR = false;
      this.#line += text.slice(start);
    }
  }

  #handleLine(line: string): void {
    if (line === '') {
      this.#dispatchMessage();
      return;
    }
    if (line.charCodeAt(0) === 0x3a) return; // A comment.
    const colon = line.indexOf(':');
    let field = line;
    let value = '';
    if (colon >= 0) {
      field = line.slice(0, colon);
      value = line.slice(colon + 1);
      if (value.charCodeAt(0) === 0x20) value = value.slice(1);
    }
    switch (field) {
      case 'event':
        this.#eventType = value;
        break;
      case 'data':
        this.#data += `${value}\n`;
        break;
      case 'id':
        if (!value.includes('\0')) this.#idBuffer = value;
        break;
      case 'retry':
        if (DIGITS.test(value)) {
          this.#reconnectionTime = Math.max(
            Number(value),
            MIN_RECONNECTION_TIME,
          );
        }
        break;
      default:
      // Other fields are ignored.
    }
  }

  #dispatchMessage(): void {
    this.#lastEventId = this.#idBuffer;
    if (this.#data === '') {
      this.#eventType = '';
      return;
    }
    const data = this.#data.slice(0, -1);
    const type = this.#eventType || 'message';
    this.#data = '';
    this.#eventType = '';
    const event = new SourceMessageEvent(
      type,
      data,
      this.#origin,
      this.#lastEventId,
    );
    // In a task, as the standard queues it: a close queued before it runs
    // stops it.
    setTimeout(() => {
      if (this.readyState !== CLOSED) this.dispatchEvent(event);
    }, 0);
  }
}
