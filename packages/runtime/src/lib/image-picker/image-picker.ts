import { Injectable } from '@angular/core';
import { callOnBackground } from '../background-call';
import { base64ToBytes } from '../network/base64';
import { installBlob } from '../network/index';
import type { PlatformType } from '../system-info/system-info';

/**
 * The native module of the apps `ng build --platform` makes
 * (`ImagePickerModule.swift` and `ImagePickerModule.kt` in
 * `packages/native/templates`).
 */
const IMAGE_PICKER_MODULE = 'AngularLynxImagePicker';

/**
 * The JPEG quality a re-encoded image gets when the caller doesn't choose one.
 * A browser's canvas uses 0.92; this is close, and a little smaller.
 */
const DEFAULT_QUALITY = 0.9;

/** What {@link LynxImagePicker.pick} sends the native module. */
type NativeRequest = {
  readonly maxDimension?: number;
  readonly quality?: number;
};

/**
 * What the native module calls back with: the image as base64, `{ canceled }`
 * when the person closed the picker, or `{ error, message }`.
 *
 * The bytes travel as base64 because each hop carries only what JSON can:
 * Lynx's module callback to the background thread, then the relay to the main
 * thread, where Angular runs (background-call.ts).
 */
type NativeResult = {
  readonly base64?: string;
  readonly name?: string;
  readonly type?: string;
  readonly canceled?: boolean;
  readonly error?: string;
  readonly message?: string;
};

/**
 * Why {@link LynxImagePicker.pick} gave no image (a person closing the picker
 * or the camera isn't an error: it resolves with `null`):
 * - `unavailable`: the host has no picker. Only the apps
 *   `ng build --platform` makes, and the web preview, have one; Lynx Explorer
 *   and tests don't. For `source: 'camera'`, also an app whose angular.json
 *   doesn't set `permissions.camera`, and a device without a camera, such as
 *   the iOS Simulator.
 * - `denied`: the person didn't let the app use the camera (`source:
 *   'camera'` only). They can change that in the app's settings.
 * - `failed`: the picker couldn't open, a picker was already open, or the
 *   picked image couldn't be read.
 */
export type ImagePickerErrorCode = 'unavailable' | 'denied' | 'failed';

/**
 * The codes the shells' module answers with, which the runtime passes on,
 * and the message each gets when the module gives none.
 */
const NATIVE_ERROR_MESSAGES: ReadonlyMap<string, string> = new Map<
  ImagePickerErrorCode,
  string
>([
  ['unavailable', 'This device has no camera.'],
  ['denied', "The app isn't allowed to use the camera."],
  ['failed', "The picked image couldn't be read."],
]);

/** The error a {@link LynxImagePicker} rejects with. */
export class ImagePickerError extends Error {
  constructor(
    readonly code: ImagePickerErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ImagePickerError';
  }
}

/**
 * Where {@link LynxImagePicker.pick} gets the image: the photo library, or a
 * new photo the person takes with the camera.
 */
export type ImagePickerSource = 'library' | 'camera';

/** Where {@link LynxImagePicker.pick} gets the image, and how it prepares it. */
export type ImagePickerOptions = {
  /**
   * `library` (the default) lets the person pick a photo they have.
   * `camera` opens the camera to take a new one, which needs angular.json's
   * `permissions.camera`: without it the app has no camera code, and
   * `pick()` rejects with `unavailable`. A photo from the camera always comes
   * back as a JPEG, upright and without the camera's metadata, such as where
   * it was taken.
   */
  readonly source?: ImagePickerSource;
  /**
   * Scales the image down, if it's larger, so its longest side has at most
   * this many pixels. The image is re-encoded as a JPEG.
   */
  readonly maxDimension?: number;
  /**
   * The JPEG quality of the re-encoded image, from 0 to 1. Setting it
   * re-encodes the image as a JPEG. Defaults to 0.9 when only `maxDimension`
   * is set, or when the image has to be re-encoded anyway.
   */
  readonly quality?: number;
};

/** The image the person picked. */
export type PickedImage = {
  /** The image's bytes, ready to upload or to read. */
  readonly blob: Blob;
  /**
   * A file name for it, such as `IMG_0042.jpg`, with the extension of
   * {@link type}. Android's Photo Picker doesn't share the file's own name,
   * so there it's the photo's number in the library, such as
   * `1000000020.jpg`. A photo from the camera is named for when it was
   * taken, such as `IMG_20261129_142305.jpg`.
   */
  readonly name: string;
  /** Its MIME type, such as `image/jpeg`: the same as `blob.type`. */
  readonly type: string;
};

// ─── The web preview ─────────────────────────────────────────────────────────

/**
 * The parts of the DOM the web preview's picker uses. The runtime builds
 * without the DOM's types, since Lynx has no DOM.
 */
type WebFile = Blob & { readonly name: string };

type WebInput = {
  type: string;
  accept: string;
  setAttribute(name: string, value: string): void;
  readonly style: { display: string };
  readonly files: ArrayLike<WebFile> | null;
  click(): void;
  remove(): void;
  addEventListener(type: string, listener: () => void): void;
};

type WebCanvas = {
  width: number;
  height: number;
  getContext(type: '2d'): {
    fillStyle: string;
    fillRect(x: number, y: number, width: number, height: number): void;
    drawImage(
      image: unknown,
      x: number,
      y: number,
      width: number,
      height: number,
    ): void;
  } | null;
  toBlob(
    callback: (blob: Blob | null) => void,
    type: string,
    quality: number,
  ): void;
};

type WebDocument = {
  readonly body: { appendChild(node: unknown): void };
  createElement(tag: 'input'): WebInput;
  createElement(tag: 'canvas'): WebCanvas;
};

type WebImageBitmap = {
  readonly width: number;
  readonly height: number;
  close(): void;
};

type WebGlobal = {
  readonly document?: WebDocument;
  readonly frameElement?: { readonly ownerDocument: WebDocument } | null;
  readonly createImageBitmap?: (image: Blob) => Promise<WebImageBitmap>;
};

/**
 * The document of the page showing the app in Lynx for Web, or undefined
 * elsewhere.
 *
 * Web-core runs the main thread, where Angular runs, in a hidden iframe of
 * the page's origin, and the app's elements live in the page itself. The
 * browser opens a file dialog only for the document the person just tapped
 * in, so the input goes into the page's document, which the iframe can reach
 * as its `frameElement`'s. Elsewhere it's left alone even where a document
 * exists, such as in unit tests under jsdom, which stand in for a native host.
 */
const webDocument = (): WebDocument | undefined => {
  if (
    typeof SystemInfo === 'undefined' ||
    // The global is typed by `@lynx-js/types`, whose PlatformType leaves out
    // the 'web' web-core reports; AngularLynx's own PlatformType has it.
    (SystemInfo.platform as PlatformType) !== 'web'
  ) {
    return undefined;
  }
  const web = globalThis as unknown as WebGlobal;
  try {
    return web.frameElement?.ownerDocument ?? web.document;
  } catch {
    // A page of another origin, which the iframe can't reach.
    return web.document;
  }
};

/** The formats every platform's browser and image views can show. */
const PORTABLE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
]);

/**
 * `photo.heic` → `photo.jpg`.
 */
const withExtension = (name: string, extension: string): string => {
  const dot = name.lastIndexOf('.');
  return `${dot > 0 ? name.slice(0, dot) : name}.${extension}`;
};

/**
 * Re-encodes a picked file as a JPEG, scaled down to `maxDimension`, as the
 * shells do. Browsers turn a photo the way its camera recorded when they
 * decode it, so the pixels come out upright. Transparent pixels become white, as a
 * JPEG has no transparency and would otherwise show them black.
 *
 * Resolves with null when the browser can't decode the file, such as a HEIC
 * photo in a browser other than Safari: the caller keeps the original then.
 */
const toJpeg = async (
  web: WebGlobal,
  document: WebDocument,
  file: Blob,
  maxDimension: number | undefined,
  quality: number,
): Promise<Blob | null> => {
  if (typeof web.createImageBitmap !== 'function') return null;
  let bitmap: WebImageBitmap;
  try {
    bitmap = await web.createImageBitmap(file);
  } catch {
    return null;
  }
  const longest = Math.max(bitmap.width, bitmap.height);
  const scale =
    maxDimension !== undefined && longest > maxDimension
      ? maxDimension / longest
      : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) {
    bitmap.close();
    return null;
  }
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', quality),
  );
};

/**
 * Ends the web preview's open picker, if any, with no image. A browser that
 * doesn't fire `cancel` never says the person closed its dialog, so the next
 * pick ends the last one instead of waiting behind it.
 */
let endOpenWebPick: (() => void) | undefined;

/**
 * The web preview's picker: an `<input type="file" accept="image/*">`, as a
 * web app would use, opened from the person's tap. For the camera it has
 * `capture="environment"`, which a phone's browser opens the back camera for;
 * a desktop browser has no camera to open, and shows its file dialog.
 */
const pickOnWeb = (
  document: WebDocument,
  source: ImagePickerSource,
  maxDimension: number | undefined,
  quality: number | undefined,
): Promise<PickedImage | null> =>
  new Promise((resolve, reject) => {
    const web = globalThis as unknown as WebGlobal;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    if (source === 'camera') input.setAttribute('capture', 'environment');
    input.style.display = 'none';
    let settled = false;
    const settle = (
      outcome: () => Promise<PickedImage | null>,
    ): Promise<void> | undefined => {
      if (settled) return undefined;
      settled = true;
      // A pick that started since has already ended this one, so the open
      // pick is this one.
      endOpenWebPick = undefined;
      input.remove();
      return outcome().then(resolve, (error: unknown) =>
        reject(
          new ImagePickerError(
            'failed',
            `The picked image couldn't be read: ${(error as Error).message}`,
          ),
        ),
      );
    };
    const cancel = (): void => {
      void settle(async () => null);
    };
    endOpenWebPick?.();
    endOpenWebPick = cancel;
    // Browsers fire `cancel` when the person closes the dialog without
    // choosing, and `change` once they've chosen.
    input.addEventListener('cancel', cancel);
    input.addEventListener('change', () => {
      void settle(async () => {
        const file = input.files?.[0];
        if (!file) return null;
        // A photo from the camera is always a JPEG without metadata, as the
        // shells hand it back.
        const camera = source === 'camera';
        const converting =
          camera ||
          maxDimension !== undefined ||
          quality !== undefined ||
          !PORTABLE_TYPES.has(file.type);
        const jpeg = converting
          ? await toJpeg(
              web,
              document,
              file,
              maxDimension,
              quality ?? DEFAULT_QUALITY,
            )
          : null;
        // Keeping the original here would break that promise, and hand back
        // where the photo was taken.
        if (camera && !jpeg) {
          throw new Error("the browser can't decode it");
        }
        const picked = jpeg ?? file;
        const type = jpeg ? 'image/jpeg' : file.type;
        // The input lives in the page's document, so its File belongs to the
        // page's realm, and Angular's realm, the iframe, wouldn't see it as
        // a Blob: `instanceof Blob`, which upload libraries such as Firebase
        // Storage check, would be false. A Blob of this realm holds the same
        // bytes.
        return {
          blob: new Blob([picked], { type }),
          name: jpeg ? withExtension(file.name, 'jpg') : file.name,
          type,
        };
      });
    });
    document.body.appendChild(input);
    try {
      input.click();
    } catch (error) {
      void settle(() => Promise.reject(error));
    }
  });

// ─── The shells ──────────────────────────────────────────────────────────────

/**
 * Lets the person pick a photo, or take one with the camera, and hands it
 * back as a `Blob`, ready for the upload libraries apps already use, such as
 * Firebase Storage's `uploadBytes`, which sends it through `XMLHttpRequest`.
 *
 * Lynx has no `<input type="file">`, so the picker is the platform's own:
 * - **iOS:** `PHPickerViewController`, which runs outside the app, so the app
 *   needs no photo library permission and sees only the photo picked. The
 *   camera is `UIImagePickerController`'s.
 * - **Android:** the Photo Picker (`PickVisualMedia`), which needs no
 *   permission either. Where a phone doesn't have it, Android opens its
 *   document picker instead. The camera is the phone's camera app
 *   (`ACTION_IMAGE_CAPTURE`), once the person has allowed the app the
 *   camera.
 * - **Web preview:** an `<input type="file" accept="image/*">`, with
 *   `capture="environment"` for the camera.
 *
 * The camera (`source: 'camera'`) is only in apps whose angular.json sets
 * `permissions.camera`, with the reason iOS shows when it asks: App Store
 * Connect turns away an app whose code uses the camera without one
 * (ITMS-90683), so the shells leave the camera code out of other apps.
 *
 * The image comes back as it was picked when it's a JPEG, PNG, GIF or WebP.
 * With `maxDimension` or `quality`, or when it's a format other platforms
 * can't show, such as an iPhone's HEIC photos, it's re-encoded as a JPEG:
 * upright, whichever way the camera stored it, scaled down to `maxDimension`,
 * and without the original's metadata, such as where it was taken.
 *
 * Only the apps `ng build --platform` makes have the native module behind
 * it, `AngularLynxImagePicker`. Elsewhere, such as in Lynx Explorer, `pick()`
 * rejects with `unavailable`. In specs, provide a stand-in that resolves with
 * the image the test needs (see the usage notes).
 *
 * @usageNotes
 * ```typescript
 * const picker = inject(LynxImagePicker);
 *
 * const picked = await picker.pick({ maxDimension: 1024, quality: 0.85 });
 * if (picked) {
 *   await uploadBytes(storageRef, picked.blob, { contentType: picked.type });
 * }
 * ```
 *
 * On Android, the photo can come back to an app that has started again:
 * Android may end the app's activity while the picker or the camera is in
 * front, and then starts the app afresh, so the `pick()` that opened it is
 * gone. Call `recover()` as the app starts to get that photo:
 *
 * ```typescript
 * const lost = await picker.recover();
 * if (lost) {
 *   await uploadBytes(storageRef, lost.blob, { contentType: lost.type });
 * }
 * ```
 *
 * In a spec, provide a stand-in that resolves with the image the test needs:
 *
 * ```typescript
 * await render(ProfilePicture, {
 *   providers: [
 *     {
 *       provide: LynxImagePicker,
 *       useValue: {
 *         pick: async () => ({
 *           blob: new Blob([bytes], { type: 'image/jpeg' }),
 *           name: 'me.jpg',
 *           type: 'image/jpeg',
 *         }),
 *       },
 *     },
 *   ],
 * });
 * ```
 */
@Injectable({ providedIn: 'root' })
export class LynxImagePicker {
  /**
   * Lets the person pick one image, or take one with `source: 'camera'`.
   * Resolves with it, or with `null` when they close the picker or the
   * camera without choosing. Rejects with an {@link ImagePickerError}.
   */
  async pick(options: ImagePickerOptions = {}): Promise<PickedImage | null> {
    const { source = 'library', maxDimension, quality } = options;
    if (source !== 'library' && source !== 'camera') {
      throw new RangeError(
        `source must be 'library' or 'camera', not ${String(source)}.`,
      );
    }
    if (
      maxDimension !== undefined &&
      !(Number.isFinite(maxDimension) && maxDimension >= 1)
    ) {
      throw new RangeError(
        `maxDimension must be a number of pixels, at least 1, not ${maxDimension}.`,
      );
    }
    if (quality !== undefined && !(quality >= 0 && quality <= 1)) {
      throw new RangeError(`quality must be between 0 and 1, not ${quality}.`);
    }
    const document = webDocument();
    if (document) return pickOnWeb(document, source, maxDimension, quality);
    // The shells answer a second pick while one is open with an error.
    return this.#pickNatively(source, {
      ...(maxDimension !== undefined && {
        maxDimension: Math.floor(maxDimension),
      }),
      ...(quality !== undefined && { quality }),
    });
  }

  /**
   * The photo the person picked or took while Android recreated the app,
   * which no `pick()` was left to resolve with. Resolves with it, once, or
   * with `null` when there's none, such as when they closed the picker or
   * the camera without choosing. Rejects with an {@link ImagePickerError}
   * when the photo couldn't be read.
   *
   * Android ends an activity in the background when it needs the memory,
   * which a camera app often does, and when the person turns on "Don't keep
   * activities". The app's activity then starts again when the picker or
   * the camera closes, and the app with it: the JavaScript that called
   * `pick()` has gone. The shell keeps what came back until the app calls
   * this, so call it as the app starts, such as from the component that
   * picks the photo. A photo nobody asks for is dropped when another
   * picker or camera opens, even if the person cancels it, when the person
   * closes the app, and when the app ends.
   *
   * iOS doesn't end an app's screen while a picker is open, so there, as in
   * the web preview, Lynx Explorer and tests, it resolves with `null`.
   */
  async recover(): Promise<PickedImage | null> {
    if (webDocument()) return null;
    let result: NativeResult | undefined;
    try {
      // Waits, in the shell, for a result that's on its way: the app may
      // ask before Android hands the recreated activity its result.
      result = (await callOnBackground(
        'callNativeModuleAsync',
        IMAGE_PICKER_MODULE,
        'recover',
        [],
      )) as NativeResult | undefined;
    } catch {
      // A shell without recover, such as iOS's, has nothing to recover.
      return null;
    }
    return toPickedImage(result);
  }

  async #pickNatively(
    source: ImagePickerSource,
    request: NativeRequest,
  ): Promise<PickedImage | null> {
    let result: NativeResult | undefined;
    try {
      // The module calls back on the background thread, where NativeModules
      // lives; callNativeModuleAsync keeps the callback there, so nothing
      // stays registered on either thread once it answers.
      //
      // The camera is a method of its own, takePhoto, rather than an option
      // of pick: an app without permissions.camera is built without it (the
      // generator takes its lines out of the module), so asking for it fails
      // here, as asking a host without the module does.
      result = (await callOnBackground(
        'callNativeModuleAsync',
        IMAGE_PICKER_MODULE,
        source === 'camera' ? 'takePhoto' : 'pick',
        [request],
      )) as NativeResult | undefined;
    } catch {
      throw new ImagePickerError(
        'unavailable',
        source === 'camera'
          ? "This app has no camera. Only the apps `ng build --platform` makes with angular.json's permissions.camera, and the web preview, have one."
          : 'This host has no image picker. Only the apps `ng build --platform` makes, and the web preview, have one.',
      );
    }
    return toPickedImage(result);
  }
}

/**
 * The image the shells' module answered with, `null` when the person closed
 * the picker, or the {@link ImagePickerError} its answer names.
 */
const toPickedImage = (
  result: NativeResult | undefined,
): PickedImage | null => {
  if (result?.canceled) return null;
  const { error: code, message }: NativeResult = result ?? {};
  const fallback =
    code === undefined ? undefined : NATIVE_ERROR_MESSAGES.get(code);
  if (fallback !== undefined) {
    throw new ImagePickerError(
      code as ImagePickerErrorCode,
      message ?? fallback,
    );
  }
  if (
    result?.base64 === undefined ||
    result.type === undefined ||
    result.name === undefined
  ) {
    throw new ImagePickerError(
      'failed',
      result?.message ?? "The picked image couldn't be read.",
    );
  }
  const type = result.type;
  // Not every app's main thread has a Blob (network/enable.ts), and an app
  // that picks photos needn't name it, so the picker brings it. It's only
  // installed where it's missing.
  installBlob(globalThis as unknown as Record<string, unknown>);
  return {
    blob: new Blob([base64ToBytes(result.base64)], { type }),
    name: result.name,
    type,
  };
};
