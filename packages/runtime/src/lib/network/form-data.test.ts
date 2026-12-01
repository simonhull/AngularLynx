import { describe, expect, it } from 'vitest';
import { LynxBlob } from './blob';
import { LynxFile } from './file';
import { LynxFormData } from './form-data';
import { isHeldFormData } from './held-form-data';

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/**
 * The form as a server reads it: Node's own multipart parser (undici's,
 * behind `Request.formData()`), given the bytes and the `Content-Type` the
 * runtime sends.
 */
const parsed = (form: LynxFormData): Promise<FormData> => {
  const { bytes, type } = form.multipart();
  return new Request('http://localhost/', {
    method: 'POST',
    headers: { 'content-type': type },
    body: bytes,
  }).formData();
};

describe('LynxFormData', () => {
  it('appends, gets and lists entries in order', () => {
    const form = new LynxFormData();
    form.append('a', '1');
    form.append('b', '2');
    form.append('a', '3');
    expect(form.get('a')).toBe('1');
    expect(form.getAll('a')).toEqual(['1', '3']);
    expect(form.get('missing')).toBeNull();
    expect(form.getAll('missing')).toEqual([]);
    expect(form.has('b')).toBe(true);
    expect(form.has('missing')).toBe(false);
    expect([...form]).toEqual([
      ['a', '1'],
      ['b', '2'],
      ['a', '3'],
    ]);
    expect([...form.entries()]).toEqual([...form]);
    expect([...form.keys()]).toEqual(['a', 'b', 'a']);
    expect([...form.values()]).toEqual(['1', '2', '3']);
  });

  it('sets a name in the place of its first entry, removing the rest', () => {
    const form = new LynxFormData();
    form.append('a', '1');
    form.append('b', '2');
    form.append('a', '3');
    form.set('a', '4');
    expect([...form]).toEqual([
      ['a', '4'],
      ['b', '2'],
    ]);
    form.set('c', '5');
    expect([...form.keys()]).toEqual(['a', 'b', 'c']);
  });

  it('deletes every entry of a name', () => {
    const form = new LynxFormData();
    form.append('a', '1');
    form.append('b', '2');
    form.append('a', '3');
    form.delete('a');
    expect([...form]).toEqual([['b', '2']]);
  });

  it('converts names and values that aren’t Blobs to strings', () => {
    const form = new LynxFormData();
    form.append(1 as unknown as string, 2 as unknown as string);
    form.set('n', null as unknown as string);
    form.append('o', { toString: () => 'object' } as unknown as string);
    expect([...form]).toEqual([
      ['1', '2'],
      ['n', 'null'],
      ['o', 'object'],
    ]);
  });

  it('holds a Blob as a File named blob, or the name it’s given', async () => {
    const form = new LynxFormData();
    const blob = new LynxBlob(['hi'], { type: 'text/plain' });
    form.append('a', blob);
    form.append('b', blob, 'greeting.txt');
    const a = form.get('a') as LynxFile;
    const b = form.get('b') as LynxFile;
    expect(a).toBeInstanceOf(LynxFile);
    expect(a.name).toBe('blob');
    expect(a.type).toBe('text/plain');
    expect(await a.text()).toBe('hi');
    expect(b.name).toBe('greeting.txt');
  });

  it('keeps a File as it is, or renames a copy of it', () => {
    const form = new LynxFormData();
    const file = new LynxFile(['x'], 'x.bin', {
      type: 'application/x-test',
      lastModified: 7,
    });
    form.append('same', file);
    form.set('renamed', file, 'y.bin');
    expect(form.get('same')).toBe(file);
    const renamed = form.get('renamed') as LynxFile;
    expect(renamed).not.toBe(file);
    expect(renamed.name).toBe('y.bin');
    expect(renamed.type).toBe('application/x-test');
    expect(renamed.lastModified).toBe(7);
    expect(renamed.size).toBe(1);
  });

  it('refuses a file name for a value that isn’t a Blob', () => {
    const form = new LynxFormData();
    expect(() => form.append('a', 'b', 'c.txt')).toThrow(
      "Failed to execute 'append' on 'FormData': parameter 2 is not of type 'Blob'.",
    );
    expect(() => form.set('a', 'b', 'c.txt')).toThrow(
      "Failed to execute 'set' on 'FormData': parameter 2 is not of type 'Blob'.",
    );
  });

  it('needs a name and a value, as a browser’s does', () => {
    const form = new LynxFormData() as any;
    expect(() => form.append('a')).toThrow(
      /'append' on 'FormData': 2 arguments required, but only 1 present/,
    );
    expect(() => form.set()).toThrow(
      /'set' on 'FormData': 2 arguments required, but only 0 present/,
    );
  });

  it('refuses a form element, which Lynx doesn’t have', () => {
    expect(() => new (LynxFormData as any)({})).toThrow(
      "Failed to construct 'FormData': parameter 1 is not of type 'HTMLFormElement'. Lynx has no form elements: append each field instead.",
    );
    expect([...new (LynxFormData as any)(undefined)]).toEqual([]);
  });

  it('calls forEach with each value, name and the form', () => {
    const form = new LynxFormData();
    form.append('a', '1');
    form.append('b', '2');
    const seen: unknown[] = [];
    const self = {};
    form.forEach(function (this: unknown, value, name, parent) {
      seen.push([value, name, parent === form, this === self]);
    }, self);
    expect(seen).toEqual([
      ['1', 'a', true, true],
      ['2', 'b', true, true],
    ]);
  });

  it('iterates live, as a browser’s does', () => {
    const form = new LynxFormData();
    form.append('a', '1');
    const names: string[] = [];
    for (const name of form.keys()) {
      names.push(name);
      if (name === 'a') form.append('b', '2');
    }
    expect(names).toEqual(['a', 'b']);
  });

  it('is a FormData to Object.prototype.toString, and one the relay knows', () => {
    const form = new LynxFormData();
    expect(Object.prototype.toString.call(form)).toBe('[object FormData]');
    expect(isHeldFormData(form)).toBe(true);
    expect(isHeldFormData({})).toBe(false);
    expect(isHeldFormData(null)).toBe(false);
    expect(isHeldFormData('form')).toBe(false);
  });
});

describe('LynxFormData#multipart', () => {
  it('encodes the form as multipart/form-data, as a browser does', () => {
    const form = new LynxFormData();
    form.append('name', 'Ada');
    form.append(
      'photo',
      new LynxFile([new Uint8Array([0xff, 0xd8])], 'a.jpg', {
        type: 'image/jpeg',
      }),
    );
    const { bytes, type } = form.multipart();
    const boundary = /^multipart\/form-data; boundary=(.+)$/.exec(type)![1]!;
    expect(boundary).toMatch(/^----AngularLynxFormBoundary[0-9A-Za-z]{16}$/);
    const expected = [
      `--${boundary}\r\n`,
      'Content-Disposition: form-data; name="name"\r\n\r\n',
      'Ada\r\n',
      `--${boundary}\r\n`,
      'Content-Disposition: form-data; name="photo"; filename="a.jpg"\r\n',
      'Content-Type: image/jpeg\r\n\r\n',
    ].join('');
    expect(text(bytes.subarray(0, expected.length))).toBe(expected);
    expect([...bytes.subarray(expected.length, expected.length + 2)]).toEqual([
      0xff, 0xd8,
    ]);
    expect(text(bytes.subarray(expected.length + 2))).toBe(
      `\r\n--${boundary}--\r\n`,
    );
  });

  it('picks a new boundary each time', () => {
    const form = new LynxFormData();
    expect(form.multipart().type).not.toBe(form.multipart().type);
  });

  it('encodes an empty form as its closing boundary alone', () => {
    const { bytes, type } = new LynxFormData().multipart();
    const boundary = type.split('boundary=')[1];
    expect(text(bytes)).toBe(`--${boundary}--\r\n`);
  });

  it('is read back by a real multipart parser, text and files alike', async () => {
    const binary = new Uint8Array(256).map((_, index) => index);
    const form = new LynxFormData();
    form.append('greeting', 'é ✓ 👋');
    form.append('greeting', 'second');
    form.append('file', new LynxBlob([binary], { type: 'image/png' }), 'b.png');
    form.append('untyped', new LynxBlob(['raw']));
    form.append('empty', new LynxFile([], 'empty.txt'));

    const server = await parsed(form);

    expect(server.getAll('greeting')).toEqual(['é ✓ 👋', 'second']);
    const file = server.get('file') as File;
    expect(file.name).toBe('b.png');
    expect(file.type).toBe('image/png');
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(binary);
    const untyped = server.get('untyped') as File;
    expect(untyped.name).toBe('blob');
    // A Blob with no type goes as bytes, as a browser sends it.
    expect(untyped.type).toBe('application/octet-stream');
    expect(await untyped.text()).toBe('raw');
    expect((server.get('empty') as File).size).toBe(0);
  });

  it('normalizes line breaks in names and text to CRLF, and escapes names and file names', async () => {
    const form = new LynxFormData();
    form.append('a\nb', 'one\ntwo\rthree\r\nfour');
    form.append('quote"d', new LynxBlob(['x']), 'say "hi"\n.txt');
    const { bytes } = form.multipart();
    const body = text(bytes);
    // The HTML standard's multipart/form-data encoding algorithm.
    expect(body).toContain(
      'name="a%0D%0Ab"\r\n\r\none\r\ntwo\r\nthree\r\nfour\r\n',
    );
    expect(body).toContain('name="quote%22d"; filename="say %22hi%22%0A.txt"');

    const server = await parsed(form);
    expect(server.get('a\r\nb')).toBe('one\r\ntwo\r\nthree\r\nfour');
  });

  it('measures the body it encodes, without encoding it', () => {
    const form = new LynxFormData();
    form.append('a', 'é');
    form.append('b', new LynxBlob([new Uint8Array(1000)]), 'b.bin');
    expect(form.multipartSize()).toBe(form.multipart().bytes.byteLength);
    expect(new LynxFormData().multipartSize()).toBe(
      new LynxFormData().multipart().bytes.byteLength,
    );
  });

  it('copies the files’ bytes, so a change to one later doesn’t change the body', () => {
    const form = new LynxFormData();
    const blob = new LynxBlob(['a']);
    form.append('f', blob);
    const { bytes } = form.multipart();
    blob.bytesSync()[0] = 0x62;
    expect(text(bytes)).toContain('\r\n\r\na\r\n');
  });
});
