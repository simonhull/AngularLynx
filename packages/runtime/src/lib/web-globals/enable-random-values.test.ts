import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toWords } from '../network/words';
import {
  resetRandomSourceForTesting,
  ɵenableGetRandomValues,
} from './enable-random-values';
import { CRYPTO_MODULE } from './random-values';

beforeEach(() => {
  resetRandomSourceForTesting();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/**
 * Lynx's main thread, whose crypto is the runtime's, with only randomUUID
 * (dom-globals.ts).
 */
const mainThread = (): void => {
  vi.stubGlobal('__MAIN_THREAD__', true);
  vi.stubGlobal('__WEB__', false);
  vi.stubGlobal('crypto', { randomUUID: () => 'uuid' });
};

/**
 * A shell whose crypto module answers getRandomValues with 7s.
 */
const shell = () => {
  const invoke = vi.fn((_method: string, byteLength: number) =>
    toWords(new Uint8Array(byteLength).fill(7)),
  );
  const module = vi.fn(() => ({ invoke }));
  vi.stubGlobal('lynx', { module });
  return Object.assign(invoke, { module });
};

describe('ɵenableGetRandomValues', () => {
  it("adds getRandomValues to the main thread's crypto, from the crypto module", () => {
    mainThread();
    const invoke = shell();
    ɵenableGetRandomValues();
    expect(invoke.module).toHaveBeenCalledWith(CRYPTO_MODULE);
    const bytes = crypto.getRandomValues(new Uint8Array(4));
    expect([...bytes]).toEqual([7, 7, 7, 7]);
    // The pool was filled as it was installed, and served this.
    expect(invoke).toHaveBeenCalledTimes(1);
    // The runtime's randomUUID stays.
    expect(crypto.randomUUID()).toBe('uuid');
    // An app can still put its own in place.
    const own = vi.fn();
    (crypto as { getRandomValues: unknown }).getRandomValues = own;
    expect(crypto.getRandomValues).toBe(own);
  });

  it('makes crypto where there is none', () => {
    mainThread();
    vi.stubGlobal('crypto', undefined);
    shell();
    ɵenableGetRandomValues();
    expect(typeof crypto.getRandomValues).toBe('function');
  });

  it('installs nothing, and says why once, without a secure source', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mainThread();
    vi.stubGlobal('lynx', {});
    ɵenableGetRandomValues();
    ɵenableGetRandomValues();
    expect(
      (globalThis.crypto as { getRandomValues?: unknown }).getRandomValues,
    ).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('no secure random source');
  });

  it('installs nothing for a module that answers with nothing', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mainThread();
    vi.stubGlobal('lynx', { module: () => ({ invoke: () => undefined }) });
    ɵenableGetRandomValues();
    expect(
      (globalThis.crypto as { getRandomValues?: unknown }).getRandomValues,
    ).toBeUndefined();
  });

  it('leaves an engine its own, the background thread and the web preview alone', () => {
    const own = vi.fn();
    mainThread();
    vi.stubGlobal('crypto', { getRandomValues: own });
    const invoke = shell();
    ɵenableGetRandomValues();
    expect(crypto.getRandomValues).toBe(own);

    mainThread();
    vi.stubGlobal('__MAIN_THREAD__', false);
    ɵenableGetRandomValues();
    mainThread();
    vi.stubGlobal('__WEB__', true);
    ɵenableGetRandomValues();
    expect(
      (globalThis.crypto as { getRandomValues?: unknown }).getRandomValues,
    ).toBeUndefined();
    expect(invoke).not.toHaveBeenCalled();
  });
});
