import { createDOMException } from '../network/dom-exception';
import { fromWords, numbersFrom } from '../network/words';

/**
 * `crypto.getRandomValues()` for Lynx's main thread, from the operating
 * system's secure random generator.
 *
 * Lynx has no secure random source on either thread: PrimJS has only
 * `Math.random()`, and neither thread has `crypto`'s methods (measured on
 * Lynx 4.1, iOS and Android; the runtime's own `crypto.randomUUID()` is
 * built on `Math.random()`). The apps `ng build --platform` makes have the
 * shells' `AngularLynxCrypto` module (`CryptoModule.swift`,
 * `CryptoModule.kt`), which main-thread code can call synchronously, as
 * the shells turn on Lynx's main-thread modules. Its
 * `getRandomValues(byteLength)` answers from `SecRandomCopyBytes` on iOS and
 * `java.security.SecureRandom` on Android.
 *
 * A host without that module (Lynx Explorer, an app embedding Lynx itself,
 * or a shell from before it) has nothing secure to give. There
 * `getRandomValues` stays missing, as it was, so a library that needs real
 * randomness finds none and says so, rather than finding `Math.random()`
 * under the name of a secure generator.
 *
 * The module is asked for `POOL_SIZE` bytes at a time, and the small
 * requests that most code makes (a UUID's 16 bytes, an id's 21) are served
 * from them, each byte once, zeroed as it's handed out: one module call
 * then serves many ids, where a call costs a few microseconds on Android
 * and more on iOS (see webgl-bridge.ts).
 */

/**
 * The most bytes one call may fill, as the Web Crypto spec says.
 */
export const MAX_RANDOM_BYTES = 65536;

/**
 * How many bytes are asked for to serve small requests.
 */
export const POOL_SIZE = 512;

/**
 * The shells' module with the method (see the description).
 */
export const CRYPTO_MODULE = 'AngularLynxCrypto';

/**
 * Fills a new array of `byteLength` bytes from a secure source.
 */
export type RandomSource = (byteLength: number) => Uint8Array;

/**
 * A module as main-thread code sees it (`lynx.module(name)`).
 */
type MainThreadModule = { invoke(method: string, ...args: unknown[]): unknown };

const INTEGER_ARRAYS: ReadonlySet<string> = new Set([
  'Int8Array',
  'Uint8Array',
  'Uint8ClampedArray',
  'Int16Array',
  'Uint16Array',
  'Int32Array',
  'Uint32Array',
  'BigInt64Array',
  'BigUint64Array',
]);

const typedArrayName = Object.getOwnPropertyDescriptor(
  Object.getPrototypeOf(Uint8Array.prototype),
  Symbol.toStringTag,
)?.get as (this: unknown) => string | undefined;

/**
 * The shells' secure source, or null where the host has none: no
 * main-thread modules, no `AngularLynxCrypto`, or one whose
 * `getRandomValues` doesn't answer with the bytes asked for.
 */
export const cryptoModuleSource = (): RandomSource | null => {
  const lynxGlobal = (globalThis as { lynx?: { module?: unknown } }).lynx;
  if (typeof lynxGlobal?.module !== 'function') return null;
  let module: Partial<MainThreadModule> | undefined;
  try {
    module = (lynxGlobal.module as (name: string) => unknown)(CRYPTO_MODULE) as
      | Partial<MainThreadModule>
      | undefined;
  } catch {
    return null;
  }
  if (typeof module?.invoke !== 'function') return null;
  const crypto = module as MainThreadModule;
  return (byteLength) => {
    const words = numbersFrom(crypto.invoke('getRandomValues', byteLength));
    // Exactly the words that many bytes take, then their count: never fewer
    // bytes than asked for, which would leave zeros where the caller expects
    // randomness, and never the count word itself, which fromWords keeps in
    // its buffer, read as entropy.
    if (
      words.at(-1) !== byteLength ||
      words.length !== Math.ceil(byteLength / 4) + 1
    ) {
      throw createDOMException(
        'The secure random source returned no bytes.',
        'OperationError',
      );
    }
    return fromWords(words);
  };
};

/**
 * Serves small requests from bytes asked for `POOL_SIZE` at a time, and
 * larger ones straight from `source`.
 */
const pooled = (source: RandomSource): RandomSource => {
  let pool: Uint8Array = new Uint8Array(0);
  let used = 0;
  return (byteLength) => {
    if (byteLength > POOL_SIZE / 2) return source(byteLength);
    if (used + byteLength > pool.byteLength) {
      pool = source(POOL_SIZE);
      used = 0;
    }
    const bytes = pool.slice(used, used + byteLength);
    pool.fill(0, used, used + byteLength);
    used += byteLength;
    return bytes;
  };
};

/**
 * `crypto.getRandomValues()` over `source`: fills an integer typed array
 * with random bytes and returns it, with the Web Crypto spec's checks
 * (a TypeMismatchError for another kind of array, a QuotaExceededError for
 * more than 65,536 bytes).
 *
 * @param source - The secure source, asked for bytes as they're needed.
 * @returns The method.
 */
export const createGetRandomValues = (
  source: RandomSource,
): (<T extends ArrayBufferView | null>(array: T) => T) => {
  const take = pooled(source);
  // A rest parameter, as the platform's counts its arguments.
  return <T extends ArrayBufferView | null>(...args: [array?: T]): T => {
    if (args.length === 0) {
      throw new TypeError(
        "Failed to execute 'getRandomValues' on 'Crypto': 1 argument required, but only 0 present.",
      );
    }
    const [array] = args;
    if (!ArrayBuffer.isView(array)) {
      throw new TypeError(
        "Failed to execute 'getRandomValues' on 'Crypto': parameter 1 is not of type 'ArrayBufferView'.",
      );
    }
    const name = typedArrayName.call(array);
    if (name === undefined || !INTEGER_ARRAYS.has(name)) {
      throw createDOMException(
        `The provided ArrayBufferView is of type '${name ?? 'DataView'}', which is not an integer array type.`,
        'TypeMismatchError',
      );
    }
    if (array.byteLength > MAX_RANDOM_BYTES) {
      throw createDOMException(
        `The ArrayBufferView's byte length (${array.byteLength}) exceeds the number of bytes of entropy available via this API (${MAX_RANDOM_BYTES}).`,
        'QuotaExceededError',
      );
    }
    if (array.byteLength > 0) {
      new Uint8Array(array.buffer, array.byteOffset, array.byteLength).set(
        take(array.byteLength),
      );
    }
    return array as T;
  };
};
