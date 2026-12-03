/**
 * When the main thread's `fetch` streams a response's body as it arrives,
 * rather than in one piece once the whole body has come.
 *
 * Lynx's own `fetch` streams only through its fetch module's standard
 * streaming flag (background-fetch.ts), and a streamed request costs more
 * than a buffered one: a message from the background thread for each chunk,
 * and on iOS an `NSURLSession` of its own (no shared connections). Most
 * requests read their whole body anyway, as `HttpClient`'s JSON calls do. So
 * a request streams only when something wants its chunks, and that has to be
 * known when it's sent, since a request can't switch once it's running:
 *
 * - `HttpClient` asks for download progress (`reportProgress`, or
 *   `reportDownloadProgress`), which `httpResource`'s `progress` reads too;
 * - an `XMLHttpRequest` has a `progress` listener when it's sent;
 * - the request accepts `text/event-stream`, as `EventSource` and the
 *   libraries that read server-sent events over `fetch` send;
 * - the request sets Lynx's own flag,
 *   `lynxExtension: { enableFetchAPIStandardStreaming: true }`;
 * - or the app says so with provideFetchStreaming().
 *
 * Every other request goes as it always has, in one message.
 */

/** A rule for which requests stream, besides those that always do. */
export type FetchStreamingRule = (request: {
  readonly url: string;
  readonly method: string;
  readonly headers: { get(name: string): string | null };
}) => boolean;

/** What provideFetchStreaming() takes. */
export type FetchStreaming = 'auto' | 'always' | 'never' | FetchStreamingRule;

/** Which requests stream while no registerFetchStreaming() is in force. */
let base: FetchStreaming = 'auto';

/**
 * The registerFetchStreaming() settings in force, oldest first. The newest
 * holds, and each stays until its own registration ends, whatever order they
 * end in.
 */
const registered: { readonly streaming: FetchStreaming }[] = [];

const mode = (): FetchStreaming => registered.at(-1)?.streaming ?? base;

/** How many streaming scopes the current call runs in (streamingScope()). */
let scopes = 0;

/**
 * Sets which requests stream while no registerFetchStreaming() is in force
 * (provideFetchStreaming() documents the values).
 *
 * @param streaming - Which requests stream.
 * @returns What it replaces.
 */
export const setFetchStreaming = (
  streaming: FetchStreaming,
): FetchStreaming => {
  const replaced = base;
  base = streaming;
  return replaced;
};

/**
 * Puts a setting in force until the returned function ends it, for
 * provideFetchStreaming(), which ends it when its injector is destroyed. The
 * newest setting in force holds. Ending one that isn't the newest leaves the
 * newest in force, and once the last ends, setFetchStreaming()'s holds again.
 *
 * @param streaming - Which requests stream.
 * @returns What ends it; calling it again does nothing.
 */
export const registerFetchStreaming = (
  streaming: FetchStreaming,
): (() => void) => {
  const registration = { streaming };
  registered.push(registration);
  return () => {
    const index = registered.indexOf(registration);
    if (index !== -1) registered.splice(index, 1);
  };
};

/**
 * Runs `run` so that the main thread's `fetch` streams the requests it sends
 * during the call (synchronously). `HttpClient`'s relay wraps `FetchBackend`
 * in one for a request with download progress, since `FetchBackend` gives
 * `fetch` nothing to tell such a request by, and `XMLHttpRequest` does the
 * same when it has a `progress` listener.
 *
 * @param run - What sends the request.
 * @returns What `run` returns.
 */
export const streamingScope = <T>(run: () => T): T => {
  scopes++;
  try {
    return run();
  } finally {
    scopes--;
  }
};

/** Whether provideFetchStreaming() turned streaming off. */
export const streamingDisabled = (): boolean => mode() === 'never';

/**
 * What each request's signal calls once its stream is live (onLiveStream()).
 */
const liveWatchers = new WeakMap<AbortSignal, () => void>();

/**
 * Calls `onLive` once the main thread's `fetch` hears that the request sent
 * with `signal` is a live stream: it went to Lynx's fetch module with
 * streaming on, so its head comes as soon as the server answers, and not
 * only once the whole body has come. That isn't so for a request that
 * doesn't stream (provideFetchStreaming('never'), or one nothing marks), nor
 * for one whose background thread has no fetch module to stream through,
 * which goes through the thread's `fetch` and answers with the whole body;
 * for those `onLive` is never called. It's called before the head arrives,
 * if at all, and before the fetch module is called, so a host whose HTTP
 * service ignores the streaming flag and answers in one piece still counts
 * as live.
 *
 * @param signal - The signal the request is sent with.
 * @param onLive - What to call.
 */
export const onLiveStream = (signal: AbortSignal, onLive: () => void): void => {
  liveWatchers.set(signal, onLive);
};

/**
 * Tells onLiveStream()'s watcher of `signal`, if any, that its request is a
 * live stream; it's told once.
 *
 * @param signal - The request's signal.
 */
export const announceLiveStream = (signal: AbortSignal): void => {
  const onLive = liveWatchers.get(signal);
  liveWatchers.delete(signal);
  onLive?.();
};

const EVENT_STREAM = 'text/event-stream';

/**
 * Whether a request the main thread's `fetch` is sending should stream its
 * response.
 *
 * @param request - The request.
 * @param lynxExtension - The `lynxExtension` of its `RequestInit`, if any.
 * @returns Whether it streams.
 */
export const shouldStream = (
  request: Parameters<FetchStreamingRule>[0],
  lynxExtension: unknown,
): boolean => {
  const streaming = mode();
  if (streaming === 'never') return false;
  if (streaming === 'always' || scopes > 0) return true;
  if (
    typeof lynxExtension === 'object' &&
    lynxExtension !== null &&
    (lynxExtension as { enableFetchAPIStandardStreaming?: unknown })
      .enableFetchAPIStandardStreaming === true
  ) {
    return true;
  }
  const accept = request.headers.get('accept');
  if (accept !== null && accept.toLowerCase().includes(EVENT_STREAM)) {
    return true;
  }
  return typeof streaming === 'function' && streaming(request);
};
