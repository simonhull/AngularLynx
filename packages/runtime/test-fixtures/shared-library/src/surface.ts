// Every global main-thread-globals.d.ts declares, used once in each of its
// forms. The test type-checks this file against the preset and against the
// DOM, so the preset never accepts a call the web app's compile rejects.

export const surface = async (signal: AbortSignal): Promise<unknown[]> => {
  console.log('log');
  console.info('info');
  console.warn('warn');
  console.error('error');
  console.debug('debug');
  console.time('t');
  console.timeEnd('t');
  console.group('g');
  console.groupEnd();
  console.table([{ a: 1 }], ['a']);
  console.count('c');

  const timeout: number = setTimeout(() => {}, 10);
  const interval: number = setInterval(() => {});
  clearTimeout(timeout);
  clearTimeout(undefined);
  clearInterval(interval);
  const frame: number = requestAnimationFrame((time) => time);
  cancelAnimationFrame(frame);
  const idle: number = requestIdleCallback((deadline) => {
    const left: number = deadline.timeRemaining();
    return deadline.didTimeout || left > 0;
  });
  cancelIdleCallback(idle);
  queueMicrotask(() => {});
  const elapsed: number = performance.now() - performance.timeOrigin;

  const controller = new AbortController();
  const onAbort = () => {};
  controller.signal.addEventListener('abort', onAbort, { once: true });
  controller.signal.removeEventListener('abort', onAbort);
  const events: string[] = [];
  controller.signal.addEventListener('abort', (event) => {
    // The DOM types an event's type as a string, so a listener may too.
    let type = event.type;
    type = type.toUpperCase();
    events.push(type);
  });
  controller.abort('reason');
  signal.throwIfAborted();
  const aborted: boolean = signal.aborted;
  const reason: unknown = signal.reason;

  class Store extends EventTarget {
    readonly items: string[] = [];
    add(item: string): boolean {
      this.items.push(item);
      return this.dispatchEvent(
        new CustomEvent<string>('added', { detail: item, cancelable: true }),
      );
    }
  }
  const store = new Store();
  const onAdded: EventListener = (event) => {
    if (event.cancelable && !event.defaultPrevented) event.preventDefault();
    events.push(event.type, String(event.timeStamp), String(event.eventPhase));
  };
  const listener: EventListenerObject = {
    handleEvent: (event) => {
      if (event instanceof CustomEvent) events.push(String(event.detail));
      event.stopPropagation();
      event.stopImmediatePropagation();
    },
  };
  store.addEventListener('added', onAdded, { once: true, passive: false });
  store.addEventListener('added', listener, { signal: controller.signal });
  store.addEventListener('added', null, true);
  const added: boolean = store.add('milk');
  store.removeEventListener('added', onAdded, { capture: false });
  store.removeEventListener('added', listener, false);
  const plain = new EventTarget();
  const event = new Event('ping', { bubbles: false, composed: false });
  const dispatched: boolean = plain.dispatchEvent(event);
  const eventParts = [
    event.bubbles,
    event.composed,
    event.isTrusted,
    event.target === plain,
    event.currentTarget,
    Event.NONE,
    Event.CAPTURING_PHASE,
    Event.AT_TARGET,
    Event.BUBBLING_PHASE,
  ];

  const buffer = new ArrayBuffer(8);
  const cloned: { at: Date; bytes: Uint8Array; tags: Set<string> } =
    structuredClone({
      at: new Date(),
      bytes: new Uint8Array(buffer),
      tags: new Set(['a']),
    });
  const moved: ArrayBuffer = structuredClone(buffer, { transfer: [buffer] });

  const url = new URL('/todos?q=1#top', 'https://example.com');
  url.hash = '';
  url.pathname = '/items';
  const parts: string[] = [
    url.href,
    url.origin,
    url.protocol,
    url.username,
    url.password,
    url.host,
    url.hostname,
    url.port,
    url.search,
    url.toString(),
    url.toJSON(),
  ];
  const canParse: boolean = URL.canParse('/x', url);
  const parsed: URL | null = URL.parse('https://example.com');

  const params = new URLSearchParams(url.search);
  new URLSearchParams({ a: '1' });
  new URLSearchParams([['a', '1']]);
  new URLSearchParams(params);
  params.append('a', '1');
  params.set('b', '2');
  params.delete('b');
  params.sort();
  params.forEach((value, key) => parts.push(key, value));
  const size: number = params.size;
  const all: string[] = params.getAll('a');
  const has: boolean = params.has('a');
  const one: string | null = params.get('a');
  const entries = [...params, ...params.entries()];
  const keys = [...params.keys(), ...params.values()];
  // An iterator that has finished has no value.
  const firstKey: string | undefined = params.keys().next().value;

  const encoded: string = btoa('hi');
  const decoded: string = atob(encoded);
  const exception = new DOMException('Stopped', 'AbortError');
  const code: number = exception.code;

  const encoder = new TextEncoder();
  // A Blob part or a request body is a view of an ArrayBuffer in the DOM's
  // types, not of any buffer, which a bare Uint8Array may be.
  const bytes: Uint8Array<ArrayBuffer> = encoder.encode('hi');
  const progress = encoder.encodeInto('hi', new Uint8Array(4));
  const text: string = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  // The DOM types each encoding as a string, so code may too.
  let encoding = encoder.encoding;
  encoding = new TextDecoder().encoding.toUpperCase();
  parts.push(encoding);
  const id: string = crypto.randomUUID();
  const random: Uint8Array = crypto.getRandomValues(new Uint8Array(16));
  const words: BigUint64Array = crypto.getRandomValues(new BigUint64Array(2));

  const blob = new Blob(['a', bytes, new ArrayBuffer(1)], {
    type: 'text/plain',
  });
  new Request(url, { method: 'PUT', body: bytes });
  const objectUrl: string = URL.createObjectURL(blob);
  URL.revokeObjectURL(objectUrl);
  const blobText: string = await blob.slice(0, 1, 'text/plain').text();
  await blob.arrayBuffer();
  await blob.bytes();

  const stream = new ReadableStream<Uint8Array>({
    start(streamController) {
      streamController.enqueue(bytes);
      streamController.close();
    },
  });
  const [left, right] = stream.tee();
  const reader = left.getReader();
  const closed: Promise<void> = reader.closed;
  const chunk = await reader.read();
  // The DOM lets a finished read carry a value, typed as the chunk's.
  let rest = chunk.done ? chunk.value : undefined;
  rest = bytes;
  parts.push(String(rest.length));
  reader.releaseLock();
  for await (const piece of right) parts.push(String(piece.length));
  // A finished stream's iterator has no value.
  const closedStream = new ReadableStream<string>({
    start: (closing) => closing.close(),
  });
  const nextPiece: string | undefined = (await closedStream.values().next())
    .value;

  const headers = new Headers({ Accept: 'application/json' });
  new Headers([['Accept', 'text/plain']]);
  new Headers(headers);
  headers.append('X-A', '1');
  headers.set('X-B', '2');
  headers.delete('X-B');
  headers.forEach((value, key) => parts.push(key, value));
  const cookies: string[] = headers.getSetCookie();
  const header: string | null = headers.get('accept');
  const hasHeader: boolean = headers.has('accept');
  const headerEntries = [
    ...headers,
    ...headers.entries(),
    ...headers.keys(),
    ...headers.values(),
  ];

  const request = new Request(url, {
    method: 'POST',
    body: JSON.stringify({ a: 1 }),
    headers,
    signal,
    cache: 'no-store',
    credentials: 'include',
    mode: 'cors',
    redirect: 'follow',
    referrerPolicy: 'no-referrer',
  });
  const copy: Request = request.clone();
  // The DOM types a request's destination as every kind it has.
  let destination = request.destination;
  destination = 'image';
  parts.push(destination);
  const response: Response = await fetch(copy, {
    method: 'POST',
    body: params,
  });
  await fetch('https://example.com', { method: 'PUT', body: blob });
  await fetch(url.href, { method: 'POST', body: bytes });
  const body = response.ok ? await response.json() : await response.text();

  const source = new EventSource(url, { withCredentials: true });
  const sourceParts: unknown[] = [
    source.url,
    source.withCredentials,
    source.readyState === EventSource.OPEN,
    source.readyState === source.CONNECTING,
    EventSource.CLOSED,
  ];
  source.onopen = (event: Event) => sourceParts.push(event.type);
  source.onmessage = (event: MessageEvent) =>
    sourceParts.push(event.data, event.origin, event.lastEventId);
  source.onerror = () => source.close();
  const onUpdate = (event: MessageEvent<string>) =>
    sourceParts.push(event.data.length);
  source.addEventListener('update', onUpdate);
  source.addEventListener('message', (event) => sourceParts.push(event.data));
  source.addEventListener('error', (event) => sourceParts.push(event.type), {
    once: true,
    signal,
  });
  source.removeEventListener('update', onUpdate);
  source.dispatchEvent(new Event('open'));
  source.close();
  await response.clone().arrayBuffer();
  await response.clone().blob();
  await response.clone().bytes();
  const responseParts = [
    response.status,
    response.statusText,
    response.url,
    response.redirected,
    response.type,
    response.bodyUsed,
    response.body,
    response.headers.get('content-type'),
    Response.error(),
    Response.json({ a: 1 }, { status: 201 }),
    Response.redirect('https://example.com', 302),
    new Response('text', { status: 200, headers: { A: '1' } }),
  ];

  return [
    elapsed,
    aborted,
    reason,
    events,
    added,
    dispatched,
    eventParts,
    cloned,
    moved,
    parts,
    canParse,
    parsed,
    size,
    all,
    has,
    one,
    entries,
    keys,
    firstKey,
    closed,
    nextPiece,
    decoded,
    code,
    progress,
    text,
    id,
    random,
    words,
    blobText,
    chunk,
    cookies,
    header,
    hasHeader,
    headerEntries,
    body,
    responseParts,
    sourceParts,
  ];
};
