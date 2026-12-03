import {
  DestroyRef,
  type EnvironmentProviders,
  inject,
  makeEnvironmentProviders,
  provideEnvironmentInitializer,
} from '@angular/core';
import { type FetchStreaming, registerFetchStreaming } from './streaming';

/**
 * Sets which of the main thread's `fetch` requests stream their response
 * body as it arrives, on iOS and Android. On the web the browser's own
 * `fetch` streams every response, and this changes nothing.
 *
 * - `'auto'` (the default, as without it): the requests that ask for their
 *   chunks, which are `HttpClient`'s with download progress,
 *   `XMLHttpRequest`s with a `progress` listener, requests that accept
 *   `text/event-stream` (so `EventSource`), and requests with
 *   `lynxExtension: { enableFetchAPIStandardStreaming: true }`.
 * - `'always'`: every request, for a library that reads `response.body` as a
 *   stream without asking for it in any of those ways. Each costs a message
 *   per chunk, and on iOS a URL session of its own.
 * - a function: the requests `'auto'` streams, and those it returns true
 *   for, such as a streaming API's URL.
 * - `'never'`: none. Every body arrives in one piece, as it did before
 *   responses could stream, and progress is reported once, at the end.
 *   That includes `text/event-stream` responses, so an `EventSource`
 *   receives nothing until the server ends the stream, and waits for that
 *   however long it takes; an app that needs live events keeps `'auto'`.
 *
 * It holds from when the app's injector is created until it's destroyed, so
 * a `TestBed` spec's setting ends with the spec. While several injectors
 * set it, the newest still alive holds, whatever order they're destroyed
 * in, and once the last is destroyed requests stream as they did before.
 *
 * @usageNotes
 * ```ts
 * export const appConfig: ApplicationConfig = {
 *   providers: [
 *     provideHttpClient(withFetch()),
 *     provideFetchStreaming((request) =>
 *       request.url.startsWith('https://llm.example.com/'),
 *     ),
 *   ],
 * };
 * ```
 *
 * @param streaming - Which requests stream.
 */
export const provideFetchStreaming = (
  streaming: FetchStreaming,
): EnvironmentProviders =>
  makeEnvironmentProviders([
    provideEnvironmentInitializer(() => {
      const destroyRef = inject(DestroyRef);
      destroyRef.onDestroy(registerFetchStreaming(streaming));
    }),
  ]);
