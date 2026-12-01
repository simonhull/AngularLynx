import { createDOMException } from '../network/dom-exception';

/**
 * `structuredClone()` for Lynx's main thread, which has none (nor has the
 * background thread). It follows the HTML standard's structured clone
 * (StructuredSerializeInternal, then StructuredDeserialize) for every type
 * Lynx's engine has, so code written for the web gets the copy it would get
 * there:
 *
 * - primitives as they are, and a symbol is a DataCloneError;
 * - `Boolean`, `Number`, `BigInt` and `String` objects, `Date` and `RegExp`
 *   (its source and flags; `lastIndex` starts at 0, as the spec's does);
 * - `ArrayBuffer`, every typed array and `DataView`, with views of one
 *   buffer still sharing one buffer in the copy;
 * - `Map` and `Set`, their keys and values cloned too;
 * - errors, as the built-in error their `name` names (any other name is
 *   `Error`), with their own `message` and, as browsers add, `stack`;
 * - arrays with their length, holes and other own keys, and every other
 *   object as a plain object of its own enumerable string keys, read
 *   through any getter: its prototype, symbol keys and non-enumerable keys
 *   are left behind;
 * - one object reached twice, cycles included, is one object in the copy.
 *
 * A function, and an object with state no key holds (`WeakMap`, `WeakSet`,
 * `WeakRef`, `FinalizationRegistry`, `Promise`, an iterator or generator, a
 * `Symbol` object), is a DataCloneError, the `DOMException` browsers throw.
 * So is a `SharedArrayBuffer`, as in a browser page that isn't cross-origin
 * isolated: a page can't share memory with itself through a copy.
 *
 * `{ transfer }` gives the copy each buffer it lists and detaches (empties)
 * the original with `ArrayBuffer.prototype.transfer()`, as the spec does.
 * PrimJS, the engine of Lynx's main thread, has no `transfer()` and no
 * other way to detach a buffer, so there the copy gets the bytes and the
 * original keeps them too.
 *
 * What it can't tell apart from the JavaScript side: a `Proxy` is cloned as
 * the object it stands for (the spec refuses one), and a platform object as
 * a plain object, since Lynx has none of the web's.
 */

type CloneOptions = { transfer?: Iterable<unknown> };

/**
 * The constructors of the errors the spec keeps by name.
 */
const ERROR_NAMES: ReadonlySet<string> = new Set([
  'Error',
  'EvalError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TypeError',
  'URIError',
]);

/**
 * What `Object.prototype.toString` calls the objects that hold state in
 * slots the spec doesn't serialize, and that have no brand check without
 * side effects: a promise's `then()` subscribes, an iterator's `next()`
 * advances it.
 */
const HIDDEN_STATE_TAGS: ReadonlySet<string> = new Set([
  'Promise',
  'Generator',
  'AsyncGenerator',
  'AsyncFunction',
  'Array Iterator',
  'Map Iterator',
  'Set Iterator',
  'String Iterator',
  'RegExp String Iterator',
  'Iterator Helper',
  'Async-from-Sync Iterator',
]);

const toStringTag = (value: object): string =>
  Object.prototype.toString.call(value).slice(8, -1);

/**
 * Calls `brand` with `value`, and says whether it went through: a built-in
 * method or getter called on an object without its internal slot throws,
 * which is how a class's own objects are told apart from imitations and
 * from subclass instances' prototypes alike.
 */
const branded = (brand: (value: object) => unknown, value: object): boolean => {
  try {
    brand(value);
    return true;
  } catch {
    return false;
  }
};

/**
 * A getter of a built-in prototype, unbound. Each one asked for is the
 * standard's, which every engine Lynx runs on has.
 */
const getter = (proto: object, name: string): ((this: unknown) => unknown) =>
  Object.getOwnPropertyDescriptor(proto, name)?.get as (
    this: unknown,
  ) => unknown;

const arrayBufferByteLength = getter(ArrayBuffer.prototype, 'byteLength');

/**
 * A getter of `ArrayBuffer.prototype` that an engine may lack, read once so a
 * buffer's own property of the name can't stand in for its state. Where the
 * engine has none, it answers `fallback`.
 *
 * @param name - The getter's name.
 * @param fallback - The state of every buffer of an engine without it.
 * @returns A function that reads the state of the buffer it's given.
 */
const arrayBufferState = <T>(
  name: string,
  fallback: T,
): ((buffer: ArrayBuffer) => T) => {
  const read = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, name)
    ?.get as ((this: ArrayBuffer) => T) | undefined;
  /* v8 ignore next 2 -- PrimJS has neither resizable buffers nor a way to
     detach one; Node, where this runs, has both. */
  return read ? (buffer) => read.call(buffer) : () => fallback;
};

/** Whether a buffer is detached: never, where the engine can't detach one. */
const isDetached = arrayBufferState('detached', false);
/** Whether a buffer is resizable: never, where the engine has no such buffer. */
const isResizable = arrayBufferState('resizable', false);
/** The size a resizable buffer can grow to. */
const maxByteLengthOf = arrayBufferState('maxByteLength', 0);
/* v8 ignore start -- a browser page that isn't cross-origin isolated has no
   SharedArrayBuffer; PrimJS and Node, where this runs, have one. */
const sharedArrayBufferByteLength =
  typeof SharedArrayBuffer === 'function'
    ? getter(SharedArrayBuffer.prototype, 'byteLength')
    : undefined;
/* v8 ignore stop */
const typedArrayPrototype = Object.getPrototypeOf(Uint8Array.prototype);
const typedArrayName = getter(typedArrayPrototype, Symbol.toStringTag as never);
const regExpSource = getter(RegExp.prototype, 'source');
const regExpFlags = getter(RegExp.prototype, 'flags');
const mapSize = getter(Map.prototype, 'size');
const setSize = getter(Set.prototype, 'size');
const typedArrayBuffer = getter(typedArrayPrototype, 'buffer');
const typedArrayByteOffset = getter(typedArrayPrototype, 'byteOffset');
const typedArrayLength = getter(typedArrayPrototype, 'length');
const dataViewBuffer = getter(DataView.prototype, 'buffer');
const dataViewByteOffset = getter(DataView.prototype, 'byteOffset');
const dataViewByteLength = getter(DataView.prototype, 'byteLength');

/**
 * Whether `value` is an object literal's kind of object, the common case,
 * which skips the brand checks: each throws for an object without the
 * class's slot, and PrimJS throws slowly. A built-in object's tag is its
 * class's (`Map`, `Date`, …) while its prototype is the class's.
 */
const isPlainObject = (value: object): boolean => {
  const proto: unknown = Object.getPrototypeOf(value);
  return (
    (proto === Object.prototype || proto === null) &&
    toStringTag(value) === 'Object'
  );
};

/**
 * The DataCloneError the spec throws, as the realm's own `DOMException`
 * (createDOMException()).
 */
const dataCloneError = (message: string): Error =>
  createDOMException(message, 'DataCloneError');

/**
 * The DataCloneError for a value of a kind that can't be cloned.
 */
const cannotClone = (value: unknown): Error =>
  dataCloneError(`${describe(value)} could not be cloned.`);

/**
 * How a value is named in a DataCloneError's message.
 */
const describe = (value: unknown): string => {
  if (typeof value === 'symbol') return value.toString();
  if (typeof value === 'function') return `function ${value.name || ''}`.trim();
  return `#<${toStringTag(value as object)}>`;
};

/**
 * Defines `key` on `target` as CreateDataProperty does: an own, writable,
 * enumerable, configurable property, whatever the prototype has, so a key
 * named `__proto__` is a key and not the copy's prototype.
 */
const define = (target: object, key: string, value: unknown): void => {
  Object.defineProperty(target, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
};

/**
 * The objects with no contents to clone after them, each with the tag
 * `Object.prototype.toString` gives it, its brand check and its copy.
 */
const LEAVES: readonly {
  tag: string;
  is: (value: object) => boolean;
  /**
   * None for the buffers, which the cloner copies or refuses.
   */
  copy?: (value: object) => object;
}[] = [
  {
    tag: 'Boolean',
    is: (value) => branded((v) => Boolean.prototype.valueOf.call(v), value),
    copy: (value) => Object(Boolean.prototype.valueOf.call(value)),
  },
  {
    tag: 'Number',
    is: (value) => branded((v) => Number.prototype.valueOf.call(v), value),
    copy: (value) => Object(Number.prototype.valueOf.call(value)),
  },
  {
    tag: 'BigInt',
    is: (value) =>
      typeof BigInt === 'function' &&
      branded((v) => BigInt.prototype.valueOf.call(v), value),
    copy: (value) => Object(BigInt.prototype.valueOf.call(value)),
  },
  {
    tag: 'String',
    is: (value) => branded((v) => String.prototype.valueOf.call(v), value),
    copy: (value) => Object(String.prototype.valueOf.call(value)),
  },
  {
    tag: 'Date',
    is: (value) => branded((v) => Date.prototype.getTime.call(v), value),
    copy: (value) => new Date(Date.prototype.getTime.call(value)),
  },
  {
    tag: 'RegExp',
    // RegExp.prototype's own source getter answers for the prototype too.
    is: (value) =>
      value !== RegExp.prototype && branded((v) => regExpSource.call(v), value),
    copy: (value) =>
      new RegExp(
        regExpSource.call(value) as string,
        regExpFlags.call(value) as string,
      ),
  },
  {
    tag: 'ArrayBuffer',
    is: (value) => branded((v) => arrayBufferByteLength.call(v), value),
  },
  {
    tag: 'SharedArrayBuffer',
    is: (value) =>
      sharedArrayBufferByteLength !== undefined &&
      branded((v) => sharedArrayBufferByteLength.call(v), value),
  },
];

/**
 * One clone: the objects seen so far and their copies (the spec's memory),
 * and the buffers to move rather than copy.
 */
class Cloner {
  readonly #memory = new Map<object, unknown>();
  readonly #transfer: ReadonlySet<ArrayBuffer>;

  constructor(transfer: ReadonlySet<ArrayBuffer>) {
    this.#transfer = transfer;
  }

  clone(value: unknown): unknown {
    if (typeof value === 'symbol') throw cannotClone(value);
    if (typeof value === 'function') throw cannotClone(value);
    if (typeof value !== 'object' || value === null) return value;
    if (this.#memory.has(value)) return this.#memory.get(value);
    return this.#cloneObject(value);
  }

  /**
   * Records `copy` as `source`'s before its contents are cloned, so a cycle
   * back to `source` finds it.
   */
  #remember<T>(source: object, copy: T): T {
    this.#memory.set(source, copy);
    return copy;
  }

  /**
   * Detaches the buffers of the transfer list, as the spec does once the
   * value is serialized, whether or not the value holds them: before then,
   * a view of one still needs its offset and length.
   */
  detachTransferred(): void {
    for (const buffer of this.#transfer) {
      const transfer = (buffer as { transfer?: () => ArrayBuffer }).transfer;
      if (typeof transfer === 'function') transfer.call(buffer);
    }
  }

  #cloneObject(value: object): unknown {
    if (Array.isArray(value) || isPlainObject(value)) {
      return this.#cloneProperties(value);
    }
    // Neither check throws, unlike the brand checks below.
    if (ArrayBuffer.isView(value)) return this.#cloneView(value);
    const tag = toStringTag(value);

    // The class the tag names is checked first, so a Date or a Map costs
    // one brand check rather than one for each class before it.
    if (tag === 'Map' && branded((v) => mapSize.call(v), value)) {
      return this.#cloneMap(value as Map<unknown, unknown>);
    }
    if (tag === 'Set' && branded((v) => setSize.call(v), value)) {
      return this.#cloneSet(value as Set<unknown>);
    }
    const copy = this.#cloneLeaf(value, tag);
    if (copy !== undefined) return this.#remember(value, copy);
    // A Map or a Set whose tag was changed.
    if (branded((v) => mapSize.call(v), value)) {
      return this.#cloneMap(value as Map<unknown, unknown>);
    }
    if (branded((v) => setSize.call(v), value)) {
      return this.#cloneSet(value as Set<unknown>);
    }
    // An error has no brand check, so its tag is trusted only once the
    // classes that have one are ruled out: a Map tagged 'Error' is a Map.
    if (tag === 'Error') {
      return this.#remember(value, cloneError(value as Error));
    }
    this.#refuseHidden(value);
    return this.#cloneProperties(value);
  }

  #cloneMap(value: Map<unknown, unknown>): Map<unknown, unknown> {
    const map = this.#remember(value, new Map());
    // The spec copies the entries first, then clones each, so a getter
    // that changes the map as it's cloned doesn't change what's copied.
    const entries: [unknown, unknown][] = [];
    Map.prototype.forEach.call(value, (v: unknown, k: unknown) =>
      entries.push([k, v]),
    );
    for (const [k, v] of entries) map.set(this.clone(k), this.clone(v));
    return map;
  }

  #cloneSet(value: Set<unknown>): Set<unknown> {
    const set = this.#remember(value, new Set());
    const members: unknown[] = [];
    Set.prototype.forEach.call(value, (v: unknown) => members.push(v));
    for (const v of members) set.add(this.clone(v));
    return set;
  }

  /**
   * An array, with its length, or a plain object, with the clones of the
   * source's own enumerable string keys.
   */
  #cloneProperties(value: object): object {
    let copy: object = {};
    if (Array.isArray(value)) {
      // As long as the source, holes and all.
      const array: unknown[] = [];
      array.length = value.length;
      copy = array;
    }
    const target = this.#remember(value, copy);
    for (const key of Object.keys(value)) {
      // An earlier key's getter may have deleted it.
      if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
      define(target, key, this.clone((value as Record<string, unknown>)[key]));
    }
    return target;
  }

  /**
   * The copy of an object with no contents to clone after it: a primitive
   * wrapper, a Date, a RegExp or a buffer. Undefined for any other. The
   * kind `tag` names is tried first.
   */
  #cloneLeaf(value: object, tag: string): object | undefined {
    const first = LEAVES.find((leaf) => leaf.tag === tag);
    for (const leaf of first ? [first, ...LEAVES] : LEAVES) {
      if (!leaf.is(value)) continue;
      if (leaf.copy) return leaf.copy(value);
      if (leaf.tag === 'ArrayBuffer')
        return this.#cloneBuffer(value as ArrayBuffer);
      // A page can't share memory with itself through a copy.
      throw cannotClone(value);
    }
    return undefined;
  }

  #cloneBuffer(buffer: ArrayBuffer): ArrayBuffer {
    if (isDetached(buffer))
      throw dataCloneError('A detached ArrayBuffer could not be cloned.');
    // A buffer of the transfer list is copied too, and detached at the end
    // (detachTransferred()).
    const bytes = ArrayBuffer.prototype.slice.call(buffer, 0);
    if (!isResizable(buffer)) return bytes;
    // A resizable buffer's copy is resizable to the same limit.
    const resizable = new (ArrayBuffer as unknown as new (
      length: number,
      options: { maxByteLength: number },
    ) => ArrayBuffer)(bytes.byteLength, {
      maxByteLength: maxByteLengthOf(buffer),
    });
    new Uint8Array(resizable).set(new Uint8Array(bytes));
    return resizable;
  }

  /**
   * A typed array or DataView, over the copy of its buffer, which other
   * views of the same buffer share (the spec serializes the buffer through
   * the same memory).
   */
  #cloneView(view: ArrayBufferView): ArrayBufferView {
    const name = typedArrayName.call(view) as string | undefined;
    if (name === undefined) {
      const buffer = this.clone(dataViewBuffer.call(view)) as ArrayBuffer;
      return this.#remember(
        view,
        new DataView(
          buffer,
          dataViewByteOffset.call(view) as number,
          dataViewByteLength.call(view) as number,
        ),
      );
    }
    const buffer = this.clone(typedArrayBuffer.call(view)) as ArrayBuffer;
    const Constructor = (globalThis as unknown as Record<string, unknown>)[
      name
    ] as new (
      buffer: ArrayBuffer,
      offset: number,
      length: number,
    ) => ArrayBufferView;
    return this.#remember(
      view,
      new Constructor(
        buffer,
        typedArrayByteOffset.call(view) as number,
        typedArrayLength.call(view) as number,
      ),
    );
  }

  /**
   * Throws the DataCloneError for an object whose state is in slots no key
   * shows, which a plain copy would silently lose.
   */
  #refuseHidden(value: object): void {
    const hidden =
      (typeof WeakMap === 'function' &&
        branded((v) => WeakMap.prototype.has.call(v, {}), value)) ||
      (typeof WeakSet === 'function' &&
        branded((v) => WeakSet.prototype.has.call(v, {}), value)) ||
      (typeof WeakRef === 'function' &&
        branded((v) => WeakRef.prototype.deref.call(v), value)) ||
      (typeof FinalizationRegistry === 'function' &&
        branded(
          (v) => FinalizationRegistry.prototype.unregister.call(v, {}),
          value,
        )) ||
      branded((v) => Symbol.prototype.valueOf.call(v), value) ||
      HIDDEN_STATE_TAGS.has(toStringTag(value));
    if (hidden) throw cannotClone(value);
  }
}

/**
 * An error's copy, as the spec makes it: the built-in error its `name`
 * names, or `Error`, with its own `message` if it has one as a data
 * property. Browsers add the `stack`, which the spec leaves to them.
 */
const cloneError = (error: Error): Error => {
  const name = String(error.name);
  const constructorName = ERROR_NAMES.has(name) ? name : 'Error';
  const ErrorClass = (
    globalThis as unknown as Record<string, ErrorConstructor>
  )[constructorName];
  const copy = new ErrorClass();
  const message = Object.getOwnPropertyDescriptor(error, 'message');
  if (message && 'value' in message) {
    Object.defineProperty(copy, 'message', {
      value: String(message.value),
      writable: true,
      enumerable: false,
      configurable: true,
    });
  }
  const stack = (error as { stack?: unknown }).stack;
  if (typeof stack === 'string') {
    Object.defineProperty(copy, 'stack', {
      value: stack,
      writable: true,
      enumerable: false,
      configurable: true,
    });
  }
  return copy;
};

/**
 * The buffers of `options.transfer`, checked as the spec checks a transfer
 * list: each is an ArrayBuffer, none twice, none detached.
 */
const transferList = (
  options: CloneOptions | null | undefined,
): ReadonlySet<ArrayBuffer> => {
  const list = options?.transfer;
  if (list === undefined) return new Set();
  if (
    list === null ||
    typeof (list as Iterable<unknown>)[Symbol.iterator] !== 'function'
  ) {
    throw new TypeError(
      "Failed to read the 'transfer' property: The provided value cannot be converted to a sequence.",
    );
  }
  const buffers = new Set<ArrayBuffer>();
  for (const item of list) {
    if (
      typeof item !== 'object' ||
      item === null ||
      !branded((v) => arrayBufferByteLength.call(v), item)
    ) {
      throw dataCloneError('Value in the transfer list is not an ArrayBuffer.');
    }
    if (buffers.has(item as ArrayBuffer)) {
      throw dataCloneError('An ArrayBuffer is in the transfer list twice.');
    }
    // Checked here, before any is detached, so a throw leaves every buffer
    // of the list as it was.
    if (isDetached(item as ArrayBuffer)) {
      throw dataCloneError('An ArrayBuffer in the transfer list is detached.');
    }
    buffers.add(item as ArrayBuffer);
  }
  return buffers;
};

/**
 * Deep-copies `value` as the web platform's `structuredClone()` does (see
 * the module's description).
 *
 * @param value - What to copy.
 * @param options - `transfer`: buffers to move to the copy.
 * @returns The copy.
 * @throws DataCloneError, as a `DOMException`, for a value that can't be
 *   cloned.
 */
export const lynxStructuredClone = <T>(
  ...args: [value?: T, options?: CloneOptions | null]
): T => {
  // A rest parameter, as the platform's counts its arguments: an explicit
  // undefined is a value, none at all is a TypeError.
  if (args.length === 0) {
    throw new TypeError(
      "Failed to execute 'structuredClone': 1 argument required, but only 0 present.",
    );
  }
  const [value, options] = args;
  const cloner = new Cloner(transferList(options));
  const copy = cloner.clone(value) as T;
  cloner.detachTransferred();
  return copy;
};
