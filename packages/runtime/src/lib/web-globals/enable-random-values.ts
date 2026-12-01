import { isMainThread } from '../background-call';
import { createGetRandomValues, cryptoModuleSource } from './random-values';

/**
 * Whether ɵenableGetRandomValues() has looked for a source already.
 */
let lookedForRandomSource = false;

/**
 * Gives Lynx's main thread `crypto.getRandomValues()`, from the shells'
 * `AngularLynxCrypto` module, where the host has it (random-values.ts).
 *
 * Apps don't call this: the build plugin calls it at the top of every
 * main-thread module that names `getRandomValues`, so it's in the bundle
 * only when something can call it (see network/enable.ts's ɵenableFetch()).
 * On Lynx for Web the main thread is a browser frame, which has its own, so
 * there it does nothing. It asks the module for its first bytes as it
 * installs the method, so a host without the source is found out then: there
 * it warns once on the console and installs nothing, rather than install a
 * method that would throw, or answer from `Math.random()`.
 */
export const ɵenableGetRandomValues = (): void => {
  if (__WEB__ || !isMainThread()) return;
  const target = globalThis as unknown as {
    crypto?: { getRandomValues?: unknown };
  };
  if (typeof target.crypto?.getRandomValues === 'function') return;
  if (lookedForRandomSource) return;
  lookedForRandomSource = true;
  const source = cryptoModuleSource();
  let getRandomValues: ReturnType<typeof createGetRandomValues> | null = null;
  if (source) {
    try {
      getRandomValues = createGetRandomValues(source);
      // Fills the pool, and proves the module answers.
      getRandomValues(new Uint8Array(1));
    } catch {
      getRandomValues = null;
    }
  }
  if (!getRandomValues) {
    console.warn(
      '[angular-lynx] crypto.getRandomValues() is not available: this host ' +
        "has no secure random source on Lynx's main thread. Apps built " +
        'with `ng build --platform` (or served with `ng serve --platform`) ' +
        "have one, the shell's AngularLynxCrypto module; Lynx Explorer and " +
        'other hosts do not.',
    );
    return;
  }
  target.crypto ??= {};
  Object.defineProperty(target.crypto, 'getRandomValues', {
    value: getRandomValues,
    writable: true,
    enumerable: true,
    configurable: true,
  });
};

/**
 * Lets a test look for the random source again, as a new app does.
 */
export const resetRandomSourceForTesting = (): void => {
  lookedForRandomSource = false;
};
