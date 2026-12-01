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

  const encoded: string = btoa('hi');
  const decoded: string = atob(encoded);
  const exception = new DOMException('Stopped', 'AbortError');
  const code: number = exception.code;

  const encoder = new TextEncoder();
  const bytes: Uint8Array = encoder.encode('hi');
  const progress = encoder.encodeInto('hi', new Uint8Array(4));
  const text: string = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  // The DOM types each encoding as a string, so code may too.
  let encoding = encoder.encoding;
  encoding = new TextDecoder().encoding.toUpperCase();
  parts.push(encoding);
  const id: string = crypto.randomUUID();

  const blob = new Blob(['a', bytes, new ArrayBuffer(1)], {
    type: 'text/plain',
  });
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
  const chunk = await reader.read();
  // The DOM lets a finished read carry a value, typed as the chunk's.
  let rest = chunk.done ? chunk.value : undefined;
  rest = bytes;
  parts.push(String(rest.length));
  reader.releaseLock();
  for await (const piece of right) parts.push(String(piece.length));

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
    parts,
    canParse,
    parsed,
    size,
    all,
    has,
    one,
    entries,
    keys,
    decoded,
    code,
    progress,
    text,
    id,
    blobText,
    chunk,
    cookies,
    header,
    hasHeader,
    headerEntries,
    body,
    responseParts,
  ];
};
