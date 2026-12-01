import { describe, expect, it } from 'vitest';
import { LynxDOMException } from '../network/dom-exception';
import { lynxStructuredClone as clone } from './structured-clone';

/**
 * Each case is also run through Node's own structuredClone, the HTML
 * algorithm as V8 implements it, so the expectations are the platform's and
 * not this file's idea of them.
 */
const both = (run: (fn: typeof structuredClone) => void): void => {
  run(structuredClone);
  run(clone as typeof structuredClone);
};

const dataCloneError = (fn: () => unknown): void => {
  let thrown: unknown;
  try {
    fn();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toMatchObject({ name: 'DataCloneError', code: 25 });
};

describe('lynxStructuredClone', () => {
  it('returns primitives as they are', () => {
    both((fn) => {
      for (const value of [undefined, null, true, 0, -0, NaN, 1n, 'text']) {
        expect(Object.is(fn(value), value)).toBe(true);
      }
    });
  });

  it('copies plain objects and arrays deeply, as new objects', () => {
    both((fn) => {
      const source = { a: 1, nested: { b: [1, { c: 'd' }] } };
      const copy = fn(source);
      expect(copy).toEqual(source);
      expect(copy).not.toBe(source);
      expect(copy.nested).not.toBe(source.nested);
      expect(copy.nested.b[1]).not.toBe(source.nested.b[1]);
    });
  });

  it('keeps cycles and shared references', () => {
    both((fn) => {
      const shared = { name: 'shared' };
      const source: Record<string, unknown> = { one: shared, two: shared };
      source['self'] = source;
      const copy = fn(source);
      expect(copy['self']).toBe(copy);
      expect(copy['one']).toBe(copy['two']);
      expect(copy['one']).not.toBe(shared);
    });
  });

  it('copies own enumerable string keys only, reading getters, and drops the prototype', () => {
    both((fn) => {
      class Point {
        x = 1;
        get double() {
          return this.x * 2;
        }
      }
      const source = Object.create(
        { inherited: true },
        {
          own: { value: 1, enumerable: true },
          hidden: { value: 2, enumerable: false },
          computed: { get: () => 3, enumerable: true },
        },
      );
      source[Symbol('key')] = 4;
      const copy = fn(source);
      expect(Object.getPrototypeOf(copy)).toBe(Object.prototype);
      expect(Object.keys(copy)).toEqual(['own', 'computed']);
      expect(Object.getOwnPropertyDescriptor(copy, 'computed')).toEqual({
        value: 3,
        writable: true,
        enumerable: true,
        configurable: true,
      });
      expect(Object.getOwnPropertySymbols(copy)).toEqual([]);

      const point = fn(new Point());
      expect(point).not.toBeInstanceOf(Point);
      expect(point).toEqual({ x: 1 });
    });
  });

  it('skips a key an earlier getter deleted', () => {
    both((fn) => {
      const source: Record<string, unknown> = {
        get first() {
          delete source['second'];
          return 1;
        },
        second: 2,
      };
      expect(fn(source)).toEqual({ first: 1 });
    });
  });

  it("defines a key named __proto__ as its own property, not the copy's prototype", () => {
    both((fn) => {
      const source = JSON.parse('{"__proto__": {"polluted": true}}');
      const copy = fn(source);
      expect(Object.getPrototypeOf(copy)).toBe(Object.prototype);
      expect(Object.keys(copy)).toEqual(['__proto__']);
      expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    });
  });

  it("keeps an array's length, holes and other own keys", () => {
    both((fn) => {
      const source: unknown[] & { extra?: string } = [1, 2, 3];
      delete source[1];
      source.length = 5;
      source.extra = 'kept';
      const copy = fn(source);
      expect(Array.isArray(copy)).toBe(true);
      expect(copy.length).toBe(5);
      expect(1 in copy).toBe(false);
      expect(copy[2]).toBe(3);
      expect(copy.extra).toBe('kept');
    });
  });

  it('copies Date, RegExp and the primitive wrappers', () => {
    both((fn) => {
      const date = new Date(1_700_000_000_000);
      const copiedDate = fn(date);
      expect(copiedDate).toBeInstanceOf(Date);
      expect(copiedDate).not.toBe(date);
      expect(copiedDate.getTime()).toBe(date.getTime());

      const regexp = /a+b/gi;
      regexp.lastIndex = 3;
      const copiedRegExp = fn(regexp);
      expect(copiedRegExp).toBeInstanceOf(RegExp);
      expect(copiedRegExp.source).toBe('a+b');
      expect(copiedRegExp.flags).toBe('gi');
      // The spec copies the source and flags only.
      expect(copiedRegExp.lastIndex).toBe(0);

      const wrapped = fn([
        Object(true),
        Object(2),
        Object('three'),
        Object(4n),
      ]) as object[];
      expect(wrapped.map((value) => typeof value)).toEqual([
        'object',
        'object',
        'object',
        'object',
      ]);
      expect(wrapped.map((value) => value.valueOf())).toEqual([
        true,
        2,
        'three',
        4n,
      ]);
    });
  });

  it('copies Map and Set, with their keys and values cloned', () => {
    both((fn) => {
      const key = { k: 1 };
      const map = new Map<unknown, unknown>([
        [key, { v: 1 }],
        ['b', 2],
      ]);
      const set = new Set<unknown>([key, 'x']);
      const copy = fn({ map, set });
      expect(copy.map).toBeInstanceOf(Map);
      expect(copy.set).toBeInstanceOf(Set);
      const [copiedKey] = [...copy.map.keys()];
      expect(copiedKey).toEqual(key);
      expect(copiedKey).not.toBe(key);
      // The same object in both is one object in the copy.
      expect([...copy.set][0]).toBe(copiedKey);
      expect(copy.map.get(copiedKey)).toEqual({ v: 1 });
      expect(copy.map.get('b')).toBe(2);
    });
  });

  it('tells a built-in object by its slots, not by its tag', () => {
    both((fn) => {
      const relabel = <T extends object>(value: T): T =>
        Object.defineProperty(value, Symbol.toStringTag, { value: 'Thing' });
      const copy = fn({
        map: relabel(new Map([[1, 2]])),
        set: relabel(new Set([3])),
        date: relabel(new Date(4)),
      });
      expect(copy.map).toBeInstanceOf(Map);
      expect(copy.map.get(1)).toBe(2);
      expect(copy.set).toBeInstanceOf(Set);
      expect(copy.set.has(3)).toBe(true);
      expect(copy.date).toBeInstanceOf(Date);
      expect(copy.date.getTime()).toBe(4);

      // Not even the tag of an error, which has no brand check.
      const errorTagged = fn(
        Object.defineProperty(new Map([[1, 2]]), Symbol.toStringTag, {
          value: 'Error',
        }),
      );
      expect(errorTagged).toBeInstanceOf(Map);
      expect(errorTagged.get(1)).toBe(2);
    });
  });

  it('copies ArrayBuffers, typed arrays and DataViews, and keeps views of one buffer sharing it', () => {
    both((fn) => {
      const buffer = new ArrayBuffer(8);
      const bytes = new Uint8Array(buffer, 2, 4);
      bytes.set([1, 2, 3, 4]);
      const view = new DataView(buffer, 1, 3);
      const words = new Float64Array([1.5, -2]);
      const big = new BigInt64Array([1n, -1n]);
      const copy = fn({ buffer, bytes, view, words, big });

      expect(copy.buffer).toBeInstanceOf(ArrayBuffer);
      expect(copy.buffer).not.toBe(buffer);
      expect(copy.bytes).toBeInstanceOf(Uint8Array);
      expect(copy.bytes.byteOffset).toBe(2);
      expect([...copy.bytes]).toEqual([1, 2, 3, 4]);
      expect(copy.bytes.buffer).toBe(copy.buffer);
      expect(copy.view).toBeInstanceOf(DataView);
      expect(copy.view.buffer).toBe(copy.buffer);
      expect([copy.view.byteOffset, copy.view.byteLength]).toEqual([1, 3]);
      expect([...copy.words]).toEqual([1.5, -2]);
      expect([...copy.big]).toEqual([1n, -1n]);

      copy.bytes[0] = 9;
      expect(bytes[0]).toBe(1);
    });
  });

  it('keeps a resizable buffer resizable, and refuses a detached or shared one', () => {
    both((fn) => {
      const resizable = new ArrayBuffer(2, { maxByteLength: 8 });
      new Uint8Array(resizable).set([5, 6]);
      const copy = fn(resizable);
      expect(copy.resizable).toBe(true);
      expect(copy.maxByteLength).toBe(8);
      expect([...new Uint8Array(copy)]).toEqual([5, 6]);

      const detached = new ArrayBuffer(1);
      detached.transfer();
      dataCloneError(() => fn(detached));
    });
    // As a browser page that isn't cross-origin isolated refuses one (Node
    // shares it).
    dataCloneError(() => clone(new SharedArrayBuffer(1)));
  });

  it('copies errors by their name, message and stack', () => {
    both((fn) => {
      const error = new RangeError('out of range');
      const copy = fn(error);
      expect(copy).toBeInstanceOf(RangeError);
      expect(copy).not.toBe(error);
      expect(copy.message).toBe('out of range');
      expect(copy.stack).toBe(error.stack);
      expect(Object.keys(copy)).toEqual([]);

      /**
       * A name that isn't one of the built-in errors' comes back as Error.
       */
      class CustomError extends Error {
        override name = 'CustomError';
      }
      const custom = fn(new CustomError('custom'));
      expect(custom.constructor).toBe(Error);
      expect(custom.name).toBe('Error');
      expect(custom.message).toBe('custom');

      const noMessage = fn(new TypeError());
      expect(Object.hasOwn(noMessage, 'message')).toBe(false);
    });
    // An error whose stack isn't a string keeps the copy's own.
    const noStack = new Error('no stack');
    noStack.stack = undefined;
    expect(clone(noStack).message).toBe('no stack');
  });

  it('throws a DataCloneError for functions, symbols and objects with hidden state', () => {
    both((fn) => {
      dataCloneError(() => fn(() => {}));
      dataCloneError(() => fn({ nested: { method() {} } }));
      dataCloneError(() => fn(Symbol('s')));
      dataCloneError(() => fn([Symbol.iterator]));
      dataCloneError(() => fn(Object(Symbol('wrapped'))));
      dataCloneError(() => fn(new WeakMap()));
      dataCloneError(() => fn(new WeakSet()));
      dataCloneError(() => fn(new WeakRef({})));
      dataCloneError(() => fn(Promise.resolve()));
      dataCloneError(() => fn(new Map().keys()));
      dataCloneError(() => fn((function* generate() {})()));
    });
  });

  it("throws the realm's DOMException where there is one", () => {
    const realm = globalThis as unknown as Record<string, unknown>;
    const saved = realm['DOMException'];
    realm['DOMException'] = LynxDOMException;
    try {
      expect(() => clone(() => {})).toThrow(LynxDOMException);
    } finally {
      realm['DOMException'] = saved;
    }
  });

  it('needs a value, as the platform does', () => {
    both((fn) => {
      expect(() => (fn as () => unknown)()).toThrow(TypeError);
    });
  });

  it('moves a transferred buffer to the copy', () => {
    both((fn) => {
      const buffer = new Uint8Array([1, 2, 3]).buffer;
      const copy = fn({ buffer }, { transfer: [buffer] });
      expect([...new Uint8Array(copy.buffer)]).toEqual([1, 2, 3]);
      expect(copy.buffer).not.toBe(buffer);
      expect(buffer.byteLength).toBe(0);

      // Views read before the buffer is detached, whichever comes first.
      const shared = new Uint8Array([1, 2, 3, 4]).buffer;
      const views = fn(
        {
          first: new Uint8Array(shared, 1, 2),
          shared,
          second: new Uint16Array(shared, 2, 1),
        },
        { transfer: [shared] },
      );
      expect([...views.first]).toEqual([2, 3]);
      expect(views.first.buffer).toBe(views.shared);
      expect(views.second.length).toBe(1);
      expect(views.second.buffer).toBe(views.shared);

      // A listed buffer the value doesn't hold is detached too.
      const unused = new ArrayBuffer(2);
      fn(1, { transfer: [unused] });
      expect(unused.byteLength).toBe(0);
    });
  });

  it('copies a buffer to transfer where the engine has no ArrayBuffer.prototype.transfer', () => {
    const descriptor = Object.getOwnPropertyDescriptor(
      ArrayBuffer.prototype,
      'transfer',
    );
    delete (ArrayBuffer.prototype as { transfer?: unknown }).transfer;
    try {
      const buffer = new Uint8Array([1, 2, 3]).buffer;
      const copy = clone(buffer, { transfer: [buffer] });
      expect([...new Uint8Array(copy)]).toEqual([1, 2, 3]);
      // PrimJS can't detach a buffer, so the original keeps its bytes.
      expect(buffer.byteLength).toBe(3);
    } finally {
      if (descriptor) {
        Object.defineProperty(ArrayBuffer.prototype, 'transfer', descriptor);
      }
    }
  });

  it('refuses a transfer list with something other than buffers in it, or a buffer twice', () => {
    both((fn) => {
      const buffer = new ArrayBuffer(1);
      dataCloneError(() => fn(1, { transfer: [{}] as never }));
      dataCloneError(() => fn(1, { transfer: [buffer, buffer] }));
      expect(() => fn(1, { transfer: 1 as never })).toThrow(TypeError);
    });
  });

  it('refuses a detached buffer in the transfer list before it detaches any other', () => {
    both((fn) => {
      const kept = new ArrayBuffer(2);
      const detached = new ArrayBuffer(1);
      detached.transfer();
      dataCloneError(() => fn(1, { transfer: [kept, detached] }));
      expect(kept.byteLength).toBe(2);
    });
  });

  it("reads a buffer's state from the buffer, not from its own properties", () => {
    both((fn) => {
      const claimsDetached = Object.defineProperties(new ArrayBuffer(2), {
        detached: { value: true },
        resizable: { value: true },
        maxByteLength: { value: 8 },
      });
      const copy = fn(claimsDetached);
      expect(copy.byteLength).toBe(2);
      expect(copy.resizable).toBe(false);
      fn(1, { transfer: [claimsDetached] });
      expect(claimsDetached.byteLength).toBe(0);

      const claimsAttached = new ArrayBuffer(1);
      claimsAttached.transfer();
      Object.defineProperty(claimsAttached, 'detached', { value: false });
      dataCloneError(() => fn(claimsAttached));
      dataCloneError(() => fn(1, { transfer: [claimsAttached] }));
    });
  });

  it('takes no options, or options without a transfer list', () => {
    both((fn) => {
      expect(fn(1, undefined)).toBe(1);
      expect(fn(1, {})).toBe(1);
    });
  });
});
