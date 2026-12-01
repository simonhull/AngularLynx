import { LynxBlob } from './blob';

/**
 * `File` for Lynx's main thread, which has none.
 *
 * A `FormData` holds each Blob it's given as a File (form-data.ts), whose
 * name becomes the part's file name, and code that builds an upload makes
 * one itself (`new File([bytes], 'photo.jpg', { type: 'image/jpeg' })`).
 * Like the runtime's Blob, which it extends, it holds its bytes in memory.
 */

type FilePropertyBag = { type?: string; lastModified?: number };

export class LynxFile extends LynxBlob {
  readonly name: string;
  readonly lastModified: number;
  /** Always empty: a File here never comes from a picked directory. */
  readonly webkitRelativePath = '';

  constructor(
    parts: ConstructorParameters<typeof LynxBlob>[0],
    name: string,
    options: FilePropertyBag = {},
  ) {
    // As a browser's does: both are required, even an empty list of parts.
    if (arguments.length < 2) {
      throw new TypeError(
        `Failed to construct 'File': 2 arguments required, but only ${arguments.length} present.`,
      );
    }
    super(parts, options);
    this.name = String(name);
    this.lastModified = options.lastModified ?? Date.now();
  }

  override get [Symbol.toStringTag](): string {
    return 'File';
  }
}
