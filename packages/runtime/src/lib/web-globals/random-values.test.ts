import { describe, expect, it, vi } from 'vitest';
import { toWords } from '../network/words';
import {
  createGetRandomValues,
  MAX_RANDOM_BYTES,
  POOL_SIZE,
  cryptoModuleSource,
  CRYPTO_MODULE,
} from './random-values';

/**
 * A source that counts its calls and hands out 1, 2, 3, ….
 */
const countingSource = () => {
  let next = 1;
  const source = vi.fn((byteLength: number) =>
    Uint8Array.from({ length: byteLength }, () => next++ % 256),
  );
  return source;
};

const domError = (fn: () => unknown, name: string, code: number): void => {
  let thrown: unknown;
  try {
    fn();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toMatchObject({ name, code });
};

/**
 * Each check runs against Node's own crypto.getRandomValues too, so the
 * errors are the platform's.
 */
const both = (run: (fn: Crypto['getRandomValues']) => void): void => {
  run(crypto.getRandomValues.bind(crypto));
  run(createGetRandomValues(countingSource()) as Crypto['getRandomValues']);
};

describe('createGetRandomValues', () => {
  /**
   * One of each integer typed array, 8 bytes long, freshly made.
   */
  const integerArrays = (): ArrayBufferView[] => [
    new Int8Array(8),
    new Uint8Array(8),
    new Uint8ClampedArray(8),
    new Int16Array(4),
    new Uint16Array(4),
    new Int32Array(2),
    new Uint32Array(2),
    new BigInt64Array(1),
    new BigUint64Array(1),
  ];

  it('fills every integer typed array and returns it', () => {
    both((getRandomValues) => {
      for (const array of integerArrays()) {
        expect(getRandomValues(array as never)).toBe(array);
      }
    });
  });

  it("writes the source's bytes into every integer typed array", () => {
    for (const array of integerArrays()) {
      const source = countingSource();
      createGetRandomValues(source)(array);
      // The first 8 bytes of the pool the source filled: 1 to 8.
      expect(
        [...new Uint8Array(array.buffer, array.byteOffset, array.byteLength)],
        array.constructor.name,
      ).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    }
  });

  it("fills only the view's own bytes", () => {
    const getRandomValues = createGetRandomValues(countingSource());
    const buffer = new Uint8Array(8);
    getRandomValues(new Uint8Array(buffer.buffer, 2, 4));
    expect([...buffer]).toEqual([0, 0, 1, 2, 3, 4, 0, 0]);
  });

  it('refuses float arrays and DataViews with a TypeMismatchError, and anything else with a TypeError', () => {
    both((getRandomValues) => {
      domError(
        () => getRandomValues(new Float32Array(1)),
        'TypeMismatchError',
        17,
      );
      domError(
        () => getRandomValues(new Float64Array(1)),
        'TypeMismatchError',
        17,
      );
      domError(
        () => getRandomValues(new DataView(new ArrayBuffer(1)) as never),
        'TypeMismatchError',
        17,
      );
      expect(() => (getRandomValues as () => unknown)()).toThrow(TypeError);
    });
    // Web IDL's conversion to ArrayBufferView throws a TypeError, as
    // browsers do (Node's throws a TypeMismatchError instead).
    const getRandomValues = createGetRandomValues(countingSource());
    expect(() => getRandomValues([1, 2] as never)).toThrow(TypeError);
  });

  it('refuses more than 65,536 bytes with a QuotaExceededError', () => {
    both((getRandomValues) => {
      expect(() =>
        getRandomValues(new Uint8Array(MAX_RANDOM_BYTES)),
      ).not.toThrow();
      domError(
        () => getRandomValues(new Uint8Array(MAX_RANDOM_BYTES + 1)),
        'QuotaExceededError',
        22,
      );
    });
  });

  it('serves small requests from one call, each byte once', () => {
    const source = countingSource();
    const getRandomValues = createGetRandomValues(source);
    const first = getRandomValues(new Uint8Array(16));
    const second = getRandomValues(new Uint8Array(16));
    expect(source).toHaveBeenCalledTimes(1);
    expect(source).toHaveBeenCalledWith(POOL_SIZE);
    expect([...first]).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    expect([...second]).toEqual(Array.from({ length: 16 }, (_, i) => i + 17));
  });

  it('asks again once the pool is used up', () => {
    const source = countingSource();
    const getRandomValues = createGetRandomValues(source);
    for (let i = 0; i < POOL_SIZE / 16 + 1; i++) {
      getRandomValues(new Uint8Array(16));
    }
    expect(source).toHaveBeenCalledTimes(2);
  });

  it('asks the source straight for a large request', () => {
    const source = countingSource();
    const getRandomValues = createGetRandomValues(source);
    getRandomValues(new Uint8Array(4096));
    expect(source).toHaveBeenCalledWith(4096);
  });

  it('asks nothing for an empty array', () => {
    const source = countingSource();
    createGetRandomValues(source)(new Uint8Array(0));
    expect(source).not.toHaveBeenCalled();
  });
});

describe('cryptoModuleSource', () => {
  const withLynx = (lynx: unknown, run: () => void): void => {
    vi.stubGlobal('lynx', lynx);
    try {
      run();
    } finally {
      vi.unstubAllGlobals();
    }
  };

  it("reads the crypto module's bytes, sent as words", () => {
    const invoke = vi.fn((_method: string, byteLength: number) =>
      toWords(Uint8Array.from({ length: byteLength }, (_, i) => i + 1)),
    );
    const module = vi.fn(() => ({ invoke }));
    withLynx({ module }, () => {
      const source = cryptoModuleSource();
      expect([...(source?.(5) ?? [])]).toEqual([1, 2, 3, 4, 5]);
      expect(module).toHaveBeenCalledWith(CRYPTO_MODULE);
      expect(invoke).toHaveBeenCalledWith('getRandomValues', 5);
    });
  });

  it('throws rather than hand out fewer bytes than asked for', () => {
    // A module that fails answers with nothing.
    withLynx({ module: () => ({ invoke: () => undefined }) }, () => {
      const source = cryptoModuleSource();
      expect(() => source?.(4)).toThrow(
        expect.objectContaining({ name: 'OperationError' }),
      );
    });
  });

  it.each([
    ['only the count word', [4]],
    ['a count past the words it sent', [0x04030201, 8]],
    ['a count past every word', [1, 2, 64]],
  ])(
    'throws rather than take the count word as entropy, for a reply with %s',
    (_name, reply) => {
      withLynx({ module: () => ({ invoke: () => reply }) }, () => {
        const source = cryptoModuleSource();
        const byteLength = reply[reply.length - 1] ?? 0;
        expect(() => source?.(byteLength)).toThrow(
          expect.objectContaining({ name: 'OperationError' }),
        );
      });
    },
  );

  it('is null in a host without main-thread modules or the crypto module', () => {
    withLynx({}, () => expect(cryptoModuleSource()).toBeNull());
    withLynx({ module: () => undefined }, () =>
      expect(cryptoModuleSource()).toBeNull(),
    );
    withLynx(
      {
        module: () => {
          throw new Error('no module');
        },
      },
      () => expect(cryptoModuleSource()).toBeNull(),
    );
  });
});
