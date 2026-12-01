/**
 * Tells the runtime's `FormData` (form-data.ts) from other bodies, for the
 * main thread's `fetch` (fetch.ts) and `XMLHttpRequest` (xhr.ts).
 *
 * Apart from the class because every app that makes requests runs fetch.ts,
 * and `instanceof LynxFormData` there would bring the class, its multipart
 * encoder and `File` into all of them, which PrimJS reads whole as it loads
 * the script (as blob-urls.ts does for Blob, #760). `FormData` comes only into
 * the apps that name it (enable.ts), and only its forms are in this set.
 */

/** What fetch.ts and xhr.ts need of a `FormData`: its body, encoded. */
export type HeldFormData = {
  /** The form as a `multipart/form-data` body, and its `Content-Type`. */
  multipart(): { bytes: Uint8Array; type: string };
  /** The size of that body in bytes, without encoding it. */
  multipartSize(): number;
};

/** Weak, so a form still goes when nothing holds it. */
const heldForms = new WeakSet<object>();

/** @internal Called by each `LynxFormData` as it's made. */
export const registerHeldFormData = (form: HeldFormData): void => {
  heldForms.add(form);
};

/** Whether a value is one of the runtime's `FormData`s. */
export const isHeldFormData = (value: unknown): value is HeldFormData =>
  typeof value === 'object' && value !== null && heldForms.has(value);
