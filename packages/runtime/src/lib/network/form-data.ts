import { isHeldBlob } from './blob-urls';
import type { LynxBlob } from './blob';
import { LynxFile } from './file';
import { registerHeldFormData } from './held-form-data';
import { LynxTextEncoder } from './text-codec';

/**
 * `FormData` for Lynx's main thread, which has none, and the
 * `multipart/form-data` body the main thread's `fetch` sends it as.
 *
 * Neither of Lynx's threads has `FormData`, and Lynx's own `fetch`, on the
 * background thread, takes a string or bytes for a body: anything else it
 * sends as its `toString()`, `[object FormData]`. So the form is encoded
 * here, on the main thread, as the HTML standard's multipart/form-data
 * encoding algorithm says, and goes to the background thread as bytes, the
 * way a Blob does (fetch.ts), with `multipart/form-data; boundary=…` as its
 * `Content-Type` unless the request sets one.
 *
 * There are no form elements on Lynx, so it's built with `append()` and
 * `set()` alone.
 */

/** A form entry's value: text, or a file. */
export type FormDataEntryValue = string | LynxFile;

/**
 * The characters of a boundary: what browsers use, and what never needs
 * quoting in a `Content-Type` parameter.
 */
const BOUNDARY_CHARACTERS =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/**
 * Random characters after the prefix, as Chrome and Safari's
 * `----WebKitFormBoundary` has 16. A part that holds the boundary would end
 * early, and 16 of 62 characters make that as unlikely as it is in a browser.
 * It needn't be secret, so `Math.random()` does.
 */
const BOUNDARY_RANDOM_LENGTH = 16;

const BOUNDARY_PREFIX = '----AngularLynxFormBoundary';

const newBoundary = (): string => {
  let boundary = BOUNDARY_PREFIX;
  for (let i = 0; i < BOUNDARY_RANDOM_LENGTH; i++) {
    boundary += BOUNDARY_CHARACTERS.charAt(
      Math.floor(Math.random() * BOUNDARY_CHARACTERS.length),
    );
  }
  return boundary;
};

/** A lone CR, a lone LF, or a CRLF. */
const LINE_BREAK = /\r\n|\r|\n/g;

/**
 * Text with each line break as CRLF, as the standard's encoding writes names
 * and text values (not file names).
 */
const withCrlf = (text: string): string => text.replace(LINE_BREAK, '\r\n');

/** What can't appear as itself in a quoted name or file name. */
const NEEDS_ESCAPING = /[\n\r"]/g;

/**
 * A name or file name as the standard escapes it inside its quotes: LF as
 * `%0A`, CR as `%0D` and `"` as `%22`, which is what browsers send.
 */
const escapeQuoted = (text: string): string =>
  text.replace(NEEDS_ESCAPING, (character) =>
    character === '\n' ? '%0A' : character === '\r' ? '%0D' : '%22',
  );

/**
 * A browser's message when a method gets too few arguments.
 */
const tooFewArguments = (method: string, present: number): TypeError =>
  new TypeError(
    `Failed to execute '${method}' on 'FormData': 2 arguments required, but only ${present} present.`,
  );

export class LynxFormData {
  readonly #entries: [string, FormDataEntryValue][] = [];

  constructor(form?: undefined) {
    if (form !== undefined) {
      throw new TypeError(
        "Failed to construct 'FormData': parameter 1 is not of type 'HTMLFormElement'. Lynx has no form elements: append each field instead.",
      );
    }
    // So the main thread's fetch knows the form without importing this class
    // (held-form-data.ts).
    registerHeldFormData(this);
  }

  /**
   * Adds an entry, after those already there.
   *
   * @param name - The entry's name.
   * @param value - Text, or a Blob, which is held as a File.
   * @param filename - The file's name, for a Blob: `blob` for a Blob that
   * isn't a File, and the File's own name for one, when it's left out.
   */
  append(name: string, value: string | LynxBlob, filename?: string): void {
    if (arguments.length < 2) throw tooFewArguments('append', arguments.length);
    this.#entries.push(
      this.#entry('append', name, value, filename, arguments.length),
    );
  }

  /**
   * Sets the name's entry: in the place of its first, removing the rest, or
   * after the others when it has none.
   *
   * @param name - The entry's name.
   * @param value - Text, or a Blob, which is held as a File.
   * @param filename - The file's name, for a Blob (see append()).
   */
  set(name: string, value: string | LynxBlob, filename?: string): void {
    if (arguments.length < 2) throw tooFewArguments('set', arguments.length);
    const entry = this.#entry('set', name, value, filename, arguments.length);
    const index = this.#entries.findIndex(([listed]) => listed === entry[0]);
    if (index === -1) {
      this.#entries.push(entry);
      return;
    }
    this.#entries.splice(index, 1, entry);
    for (let i = this.#entries.length - 1; i > index; i--) {
      if ((this.#entries[i] as [string, unknown])[0] === entry[0]) {
        this.#entries.splice(i, 1);
      }
    }
  }

  get(name: string): FormDataEntryValue | null {
    const key = String(name);
    return this.#entries.find(([listed]) => listed === key)?.[1] ?? null;
  }

  getAll(name: string): FormDataEntryValue[] {
    const key = String(name);
    return this.#entries
      .filter(([listed]) => listed === key)
      .map(([, value]) => value);
  }

  has(name: string): boolean {
    const key = String(name);
    return this.#entries.some(([listed]) => listed === key);
  }

  delete(name: string): void {
    const key = String(name);
    for (let i = this.#entries.length - 1; i >= 0; i--) {
      if ((this.#entries[i] as [string, unknown])[0] === key) {
        this.#entries.splice(i, 1);
      }
    }
  }

  forEach(
    callback: (
      value: FormDataEntryValue,
      name: string,
      parent: LynxFormData,
    ) => void,
    thisArg?: unknown,
  ): void {
    for (const [name, value] of this.entries()) {
      callback.call(thisArg, value, name, this);
    }
  }

  /**
   * The entries in order. Live, as a browser's: an entry added while it
   * runs is reached too.
   */
  *entries(): IterableIterator<[string, FormDataEntryValue]> {
    for (let i = 0; i < this.#entries.length; i++) {
      const [name, value] = this.#entries[i] as [string, FormDataEntryValue];
      yield [name, value];
    }
  }

  *keys(): IterableIterator<string> {
    for (const [name] of this.entries()) yield name;
  }

  *values(): IterableIterator<FormDataEntryValue> {
    for (const [, value] of this.entries()) yield value;
  }

  [Symbol.iterator](): IterableIterator<[string, FormDataEntryValue]> {
    return this.entries();
  }

  get [Symbol.toStringTag](): string {
    return 'FormData';
  }

  /**
   * @internal The form as a `multipart/form-data` body, with a new boundary,
   * and the `Content-Type` that names it. The bytes are a copy, so changing
   * the form or a file's bytes later doesn't change the body.
   */
  multipart(): { bytes: Uint8Array; type: string } {
    const boundary = newBoundary();
    const chunks = this.#chunks(boundary);
    const bytes = new Uint8Array(
      chunks.reduce((total, chunk) => total + chunk.byteLength, 0),
    );
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { bytes, type: `multipart/form-data; boundary=${boundary}` };
  }

  /**
   * @internal The size of multipart()'s body, without copying any file's
   * bytes, for `XMLHttpRequest`'s upload progress.
   */
  multipartSize(): number {
    // Every boundary is as long as this one. Built here rather than at the
    // top of the module: the minifier keeps a call there in every app's
    // main-thread script, whether it has a FormData or not.
    const sizing = BOUNDARY_PREFIX + '0'.repeat(BOUNDARY_RANDOM_LENGTH);
    return this.#chunks(sizing).reduce(
      (total, chunk) => total + chunk.byteLength,
      0,
    );
  }

  /**
   * The entry the standard's "create an entry" makes: the name and text as
   * strings, and a Blob as a File.
   */
  #entry(
    method: string,
    name: string,
    value: string | LynxBlob,
    filename: string | undefined,
    argumentCount: number,
  ): [string, FormDataEntryValue] {
    if (!isHeldBlob(value)) {
      // Only the Blob overload takes a third argument.
      if (argumentCount > 2) {
        throw new TypeError(
          `Failed to execute '${method}' on 'FormData': parameter 2 is not of type 'Blob'.`,
        );
      }
      return [String(name), String(value)];
    }
    const blob = value as LynxBlob;
    if (blob instanceof LynxFile && filename === undefined) {
      return [String(name), blob];
    }
    return [
      String(name),
      new LynxFile(
        [blob],
        filename === undefined ? 'blob' : String(filename),
        blob instanceof LynxFile
          ? { type: blob.type, lastModified: blob.lastModified }
          : { type: blob.type },
      ),
    ];
  }

  /**
   * The body's pieces: each run of text encoded once, and each file's bytes
   * as they are, not copied.
   */
  #chunks(boundary: string): Uint8Array[] {
    const encoder = new LynxTextEncoder();
    const chunks: Uint8Array[] = [];
    let text = '';
    for (const [name, value] of this.#entries) {
      text += `--${boundary}\r\nContent-Disposition: form-data; name="${escapeQuoted(withCrlf(name))}"`;
      if (typeof value === 'string') {
        text += `\r\n\r\n${withCrlf(value)}\r\n`;
        continue;
      }
      // A Blob with no type goes as bytes, as browsers send it.
      text += `; filename="${escapeQuoted(value.name)}"\r\nContent-Type: ${value.type || 'application/octet-stream'}\r\n\r\n`;
      chunks.push(encoder.encode(text), value.bytesSync());
      text = '\r\n';
    }
    chunks.push(encoder.encode(`${text}--${boundary}--\r\n`));
    return chunks;
  }
}
