import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { callOnBackground } from '../background-call';
import { fetchForMainThread, type RelayedRequest } from './background-fetch';
import { LynxFile } from './file';
import { LynxFormData } from './form-data';
import { installXMLHttpRequest } from './index';

vi.mock('../background-call', () => ({ callOnBackground: vi.fn() }));

/**
 * A FormData upload from Lynx's main thread, through `fetch` and
 * `XMLHttpRequest`: the main thread's `fetch` encodes the form, sends it as
 * JSON to the background thread, and that thread's `fetch`, here Node's,
 * sends it to a real HTTP server, which reads it with Node's own multipart
 * parser.
 */

type Recorded = { method: string; headers: IncomingHttpHeaders; body: Buffer };

let server: Server;
let origin: string;
const requests: Recorded[] = [];

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));

beforeAll(async () => {
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      requests.push({
        method: request.method!,
        headers: request.headers,
        body: Buffer.concat(chunks),
      });
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

/**
 * The main thread's globals, as the runtime puts them on Lynx's in an app that
 * uses XMLHttpRequest.
 */
let main: Record<string, any>;

beforeEach(() => {
  requests.length = 0;
  main = {};
  installXMLHttpRequest(main);
  const nodeFetch = globalThis.fetch;
  // XHR calls `globalThis.fetch`, which is the relayed one on the main thread.
  vi.stubGlobal('fetch', main['fetch']);
  vi.mocked(callOnBackground).mockImplementation(((
    _name: string,
    id: number,
    request: RelayedRequest,
  ) => {
    // The background thread's own fetch, only while it starts the request.
    vi.stubGlobal('fetch', nodeFetch);
    try {
      return fetchForMainThread(id, copy(request)).then(copy);
    } finally {
      vi.stubGlobal('fetch', main['fetch']);
    }
  }) as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * What the server read: the form, as Node's multipart parser reads it.
 */
const received = (index = 0): Promise<FormData> => {
  const { headers, body } = requests[index]!;
  return new Request(origin, {
    method: 'POST',
    headers: { 'content-type': headers['content-type']! },
    body,
  }).formData();
};

/**
 * A file of `size` bytes that aren't all the same, nor valid UTF-8.
 */
const fileOf = (size: number): Uint8Array =>
  new Uint8Array(size).map((_, index) => (index * 131 + (index >> 8)) & 0xff);

const form = (bytes: Uint8Array): LynxFormData => {
  const data = new LynxFormData();
  data.append('title', 'Ada ✓');
  data.append(
    'photo',
    new LynxFile([bytes], 'photo.jpg', { type: 'image/jpeg' }),
  );
  return data;
};

describe('a FormData sent from the main thread', () => {
  it('arrives with fetch as multipart/form-data, a several-MB file byte for byte', async () => {
    const bytes = fileOf(5 * 1024 * 1024 + 7);

    const response = await main['fetch'](`${origin}/upload`, {
      method: 'POST',
      body: form(bytes),
    });

    expect(response.status).toBe(200);
    expect(requests[0]!.headers['content-type']).toMatch(
      /^multipart\/form-data; boundary=----AngularLynxFormBoundary\w{16}$/,
    );
    expect(Number(requests[0]!.headers['content-length'])).toBe(
      requests[0]!.body.byteLength,
    );
    const server = await received();
    expect(server.get('title')).toBe('Ada ✓');
    const photo = server.get('photo') as File;
    expect(photo.name).toBe('photo.jpg');
    expect(photo.type).toBe('image/jpeg');
    expect(
      Buffer.from(await photo.arrayBuffer()).equals(Buffer.from(bytes)),
    ).toBe(true);
  });

  it('arrives with XMLHttpRequest, which reports the whole body as uploaded', async () => {
    const bytes = fileOf(70_000);
    const data = form(bytes);

    const uploaded = await new Promise<number[]>((resolve, reject) => {
      const xhr = new main['XMLHttpRequest']();
      const loaded: number[] = [];
      xhr.upload.addEventListener('progress', (event: { loaded: number }) =>
        loaded.push(event.loaded),
      );
      xhr.addEventListener('load', () => resolve(loaded));
      xhr.addEventListener('error', () => reject(new Error('XHR failed')));
      xhr.open('POST', `${origin}/upload`);
      xhr.send(data);
    });

    expect(uploaded).toEqual([requests[0]!.body.byteLength]);
    const photo = (await received()).get('photo') as File;
    expect(
      Buffer.from(await photo.arrayBuffer()).equals(Buffer.from(bytes)),
    ).toBe(true);
  });

  it('keeps a Content-Type the request sets', async () => {
    const data = new LynxFormData();
    data.append('a', '1');
    await main['fetch'](`${origin}/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: data,
    });
    expect(requests[0]!.headers['content-type']).toBe('text/plain');
    expect(requests[0]!.body.toString()).toMatch(/name="a"\r\n\r\n1\r\n/);
  });
});
