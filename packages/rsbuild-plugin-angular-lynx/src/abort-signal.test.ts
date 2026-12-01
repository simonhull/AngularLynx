import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext, type Context } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The tests run abort-signal.js in a fresh `node:vm` realm, which has
 * ECMAScript's built-ins and none of the web's or Node's globals, as Lynx's
 * main thread doesn't: no AbortController, and no Event or DOMException
 * until a test gives it the runtime's (here, stand-ins of the same shape).
 *
 * The module runs in a function, as a module's own scope: as a plain
 * script, its classes would be the realm's global bindings.
 *
 * Where the standard decides a behavior, a test runs the same code against
 * Node's own AbortController in another realm, and expects the same result:
 * the expected values come from a real implementation, not just this one.
 */
const source = `(() => {${readFileSync(
  new URL('./abort-signal.js', import.meta.url),
  'utf8',
)}\n})();`;

/**
 * The runtime's DOMException: an Error with the DOM's name and legacy code.
 */
class RuntimeDOMException extends Error {
  readonly code: number;

  constructor(message = '', name = 'Error') {
    super(message);
    this.name = name;
    this.code =
      ({ AbortError: 20, TimeoutError: 23 } as const)[name as 'AbortError'] ??
      0;
  }
}

/**
 * The runtime's Event: `target` and `currentTarget` are plain fields.
 */
class RuntimeEvent {
  readonly type: string;
  readonly cancelable: boolean;
  readonly isTrusted = false;
  target: object | null = null;
  currentTarget: object | null = null;
  eventPhase = 0;
  defaultPrevented = false;

  constructor(type: string, init: { cancelable?: boolean } = {}) {
    this.type = type;
    this.cancelable = !!init.cancelable;
  }

  preventDefault(): void {
    if (this.cancelable) this.defaultPrevented = true;
  }

  stopImmediatePropagation(): void {}
}

/**
 * Errors the realm's listeners threw, reported through queueMicrotask.
 */
let reported: unknown[] = [];

/**
 * A realm with abort-signal.js run in it, as Lynx's main thread is once the
 * runtime has installed DOMException and Event.
 */
const lynxRealm = (globals: object = {}): Context => {
  const context = createContext({
    setTimeout,
    clearTimeout,
    queueMicrotask: (callback: () => void) => {
      try {
        callback();
      } catch (error) {
        reported.push(error);
      }
    },
    DOMException: RuntimeDOMException,
    Event: RuntimeEvent,
    ...globals,
  });
  runInContext(source, context);
  return context;
};

/**
 * A realm with Node's own AbortController, the reference.
 */
const nodeRealm = (): Context =>
  createContext({
    AbortController,
    AbortSignal,
    DOMException,
    Event,
    EventTarget,
    setTimeout,
    clearTimeout,
  });

/**
 * The result of `code` in a realm with abort-signal.js, and in Node's.
 */
const both = (code: string): [unknown, unknown] => [
  runInContext(code, lynxRealm()),
  runInContext(code, nodeRealm()),
];

/**
 * Like both(), for code that ends in a promise.
 */
const bothAsync = async (code: string): Promise<[unknown, unknown]> => [
  await runInContext(code, lynxRealm()),
  await runInContext(code, nodeRealm()),
];

/**
 * A description of a reason that both realms can compare.
 */
const DESCRIBE = `
  const describe = (reason) =>
    typeof reason === 'object' && reason !== null
      ? {
          name: reason.name,
          code: reason.code,
          isDOMException: reason instanceof DOMException,
        }
      : reason;
`;

afterEach(() => {
  reported = [];
  vi.useRealTimers();
});

describe('abort-signal.js', () => {
  describe('installing', () => {
    it('installs AbortController and AbortSignal where the engine has none', () => {
      expect(
        runInContext(
          `({
            controller: typeof AbortController,
            signal: typeof AbortSignal,
            isSignal: new AbortController().signal instanceof AbortSignal,
            names: [AbortController.name, AbortSignal.name],
            tags: [
              Object.prototype.toString.call(new AbortController()),
              Object.prototype.toString.call(new AbortController().signal),
            ],
          })`,
          lynxRealm(),
        ),
      ).toEqual({
        controller: 'function',
        signal: 'function',
        isSignal: true,
        names: ['AbortController', 'AbortSignal'],
        tags: ['[object AbortController]', '[object AbortSignal]'],
      });
    });

    it('keeps an AbortController the engine has, and its AbortSignal', () => {
      class EngineAbortController {}
      class EngineAbortSignal {}
      const context = lynxRealm({
        AbortController: EngineAbortController,
        AbortSignal: EngineAbortSignal,
      });
      expect(runInContext('AbortController', context)).toBe(
        EngineAbortController,
      );
      expect(runInContext('AbortSignal', context)).toBe(EngineAbortSignal);
    });

    it('installs nothing on the background thread or in the web preview, which keep their own', () => {
      for (const defines of [
        { __MAIN_THREAD__: false },
        { __MAIN_THREAD__: true, __WEB__: true },
      ]) {
        expect(runInContext('typeof AbortController', lynxRealm(defines))).toBe(
          'undefined',
        );
      }
      expect(
        runInContext(
          'typeof AbortController',
          lynxRealm({ __MAIN_THREAD__: true, __WEB__: false }),
        ),
      ).toBe('function');
    });

    it('lets an app put its own in place afterwards, as a polyfill in angular.json does', () => {
      expect(
        runInContext(
          `
            class OwnAbortController {}
            globalThis.AbortController = OwnAbortController;
            AbortController === OwnAbortController;
          `,
          lynxRealm(),
        ),
      ).toBe(true);
    });
  });

  describe('AbortController', () => {
    it('aborts its signal once, with an AbortError DOMException by default', () => {
      const [lynx, node] = both(`
        ${DESCRIBE}
        const controller = new AbortController();
        const { signal } = controller;
        const heard = [];
        signal.addEventListener('abort', () => heard.push(signal.aborted));
        const before = signal.aborted;
        signal.throwIfAborted();
        controller.abort();
        const reason = signal.reason;
        controller.abort('ignored');
        let thrown;
        try {
          signal.throwIfAborted();
        } catch (error) {
          thrown = error;
        }
        ({
          before,
          heard,
          aborted: signal.aborted,
          reason: describe(signal.reason),
          kept: signal.reason === reason,
          thrown: thrown === reason,
          message: reason.message,
        });
      `);
      expect(lynx).toEqual({
        ...(node as object),
        // Node's message is the same; Chrome's differs ("signal is aborted
        // without reason"), and nothing should rely on either.
        message: 'This operation was aborted',
      });
      expect(lynx).toMatchObject({
        before: false,
        heard: [true],
        aborted: true,
        reason: { name: 'AbortError', code: 20, isDOMException: true },
      });
    });

    it('keeps the reason abort() is given, whatever it is', () => {
      const [lynx, node] = both(`
        const reasons = ['custom', 0, null, { why: 'object' }];
        reasons.map((reason) => {
          const controller = new AbortController();
          controller.abort(reason);
          return controller.signal.reason === reason;
        });
      `);
      expect(lynx).toEqual(node);
      expect(lynx).toEqual([true, true, true, true]);
    });

    it('falls back to an Error named AbortError where the realm has no DOMException yet', () => {
      expect(
        runInContext(
          `
            const controller = new AbortController();
            controller.abort();
            const { reason } = controller.signal;
            [reason instanceof Error, reason.name, reason.message, reason.code];
          `,
          lynxRealm({ DOMException: undefined }),
        ),
      ).toEqual([true, 'AbortError', 'This operation was aborted', 20]);
    });

    it('gives a signal whose aborted and reason are read-only', () => {
      const [lynx, node] = both(`
        'use strict';
        const { signal } = new AbortController();
        const attempts = ['aborted', 'reason'].map((name) => {
          try {
            signal[name] = true;
            return 'assigned';
          } catch (error) {
            return error.name === 'TypeError';
          }
        });
        [attempts, signal.aborted, signal.reason];
      `);
      expect(lynx).toEqual(node);
      expect(lynx).toEqual([[true, true], false, undefined]);
    });
  });

  describe('listeners', () => {
    it('runs a listener added twice once, and keeps capture as part of its identity', () => {
      const [lynx, node] = both(`
        const controller = new AbortController();
        const { signal } = controller;
        const heard = [];
        const twice = () => heard.push('twice');
        const captured = () => heard.push('captured');
        signal.addEventListener('abort', twice);
        signal.addEventListener('abort', twice);
        signal.addEventListener('abort', captured, true);
        signal.addEventListener('abort', captured, { capture: true });
        signal.addEventListener('abort', captured);
        // Removing without capture leaves the captured one.
        signal.removeEventListener('abort', captured);
        controller.abort();
        heard;
      `);
      expect(lynx).toEqual(node);
      expect(lynx).toEqual(['twice', 'captured']);
    });

    it('honors once', () => {
      const [lynx, node] = both(`
        const { signal } = new AbortController();
        let count = 0;
        signal.addEventListener('abort', () => count++, { once: true });
        signal.dispatchEvent(new Event('abort'));
        signal.dispatchEvent(new Event('abort'));
        count;
      `);
      expect(lynx).toEqual(node);
      expect(lynx).toBe(1);
    });

    it("removes a listener when its options' signal aborts, and adds none with an aborted one", () => {
      const [lynx, node] = both(`
        const controller = new AbortController();
        const remover = new AbortController();
        const heard = [];
        controller.signal.addEventListener('abort', () => heard.push('removed'), {
          signal: remover.signal,
        });
        controller.signal.addEventListener('abort', () => heard.push('kept'));
        remover.abort();
        controller.signal.addEventListener('abort', () => heard.push('never'), {
          signal: remover.signal,
        });
        controller.abort();
        heard;
      `);
      expect(lynx).toEqual(node);
      expect(lynx).toEqual(['kept']);
    });

    it("rejects a listener's signal that isn't one", () => {
      const [lynx, node] = both(`
        const { signal } = new AbortController();
        [null, 1, {}].map((value) => {
          try {
            signal.addEventListener('abort', () => {}, { signal: value });
            return 'added';
          } catch (error) {
            return error.name === 'TypeError';
          }
        });
      `);
      expect(lynx).toEqual(node);
      expect(lynx).toEqual([true, true, true]);
    });

    it("calls an object's handleEvent(), and a function with the signal as this", () => {
      const [lynx, node] = both(`
        const controller = new AbortController();
        const { signal } = controller;
        const heard = [];
        signal.addEventListener('abort', { handleEvent: (event) => heard.push(event.type) });
        signal.addEventListener('abort', function () {
          heard.push(this === signal);
        });
        signal.addEventListener('abort', null);
        controller.abort();
        heard;
      `);
      expect(lynx).toEqual(node);
      expect(lynx).toEqual(['abort', true]);
    });

    it('gives each listener the abort event, with the signal as its target', () => {
      const [lynx, node] = both(`
        const controller = new AbortController();
        const { signal } = controller;
        let seen;
        signal.addEventListener('abort', (event) => {
          seen = {
            type: event.type,
            isEvent: event instanceof Event,
            target: event.target === signal,
            currentTarget: event.currentTarget === signal,
            phase: event.eventPhase,
            trusted: event.isTrusted,
            cancelable: event.cancelable,
          };
          seen.event = event;
        });
        controller.abort();
        const { event, ...rest } = seen;
        ({ ...rest, after: [event.target === signal, event.currentTarget, event.eventPhase] });
      `);
      expect(lynx).toEqual(node);
      expect(lynx).toEqual({
        type: 'abort',
        isEvent: true,
        target: true,
        currentTarget: true,
        phase: 2,
        trusted: true,
        cancelable: false,
        after: [true, null, 0],
      });
    });

    it('gives a plain event of the same shape where the realm has no Event', () => {
      expect(
        runInContext(
          `
            const controller = new AbortController();
            let seen;
            controller.signal.addEventListener('abort', (event) => {
              seen = [event.type, event.target === controller.signal, event.isTrusted];
            });
            controller.abort();
            seen;
          `,
          lynxRealm({ Event: undefined }),
        ),
      ).toEqual(['abort', true, true]);
    });

    it("doesn't run a listener an earlier one removed, or one added after the abort", () => {
      const [lynx, node] = both(`
        const controller = new AbortController();
        const { signal } = controller;
        const heard = [];
        const second = () => heard.push('second');
        signal.addEventListener('abort', () => {
          heard.push('first');
          signal.removeEventListener('abort', second);
          signal.addEventListener('abort', () => heard.push('added during'));
        });
        signal.addEventListener('abort', second);
        controller.abort();
        signal.addEventListener('abort', () => heard.push('added after'));
        heard;
      `);
      expect(lynx).toEqual(node);
      expect(lynx).toEqual(['first']);
    });

    it('stops at stopImmediatePropagation()', () => {
      const [lynx, node] = both(`
        const controller = new AbortController();
        const heard = [];
        controller.signal.addEventListener('abort', (event) => {
          heard.push('first');
          event.stopImmediatePropagation();
        });
        controller.signal.addEventListener('abort', () => heard.push('second'));
        controller.abort();
        heard;
      `);
      expect(lynx).toEqual(node);
      expect(lynx).toEqual(['first']);
    });

    it('returns false from dispatchEvent() when a listener cancels, unless it is passive', () => {
      const [lynx, node] = both(`
        const { signal } = new AbortController();
        signal.addEventListener('poke', (event) => event.preventDefault(), { passive: true });
        const passive = signal.dispatchEvent(new Event('poke', { cancelable: true }));
        signal.addEventListener('poke', (event) => event.preventDefault());
        const canceled = signal.dispatchEvent(new Event('poke', { cancelable: true }));
        [passive, canceled];
      `);
      expect(lynx).toEqual(node);
      expect(lynx).toEqual([true, false]);
    });

    it('reports a listener that throws, and still runs the next one and finishes abort()', () => {
      const context = lynxRealm();
      expect(
        runInContext(
          `
            const controller = new AbortController();
            const heard = [];
            controller.signal.addEventListener('abort', () => {
              throw new Error('boom');
            });
            controller.signal.addEventListener('abort', () => heard.push('next'));
            controller.abort();
            heard;
          `,
          context,
        ),
      ).toEqual(['next']);
      expect(reported).toHaveLength(1);
      expect((reported[0] as Error).message).toBe('boom');
    });
  });

  describe('onabort', () => {
    it('runs where it was first set among the listeners, and stops when set to null', () => {
      const [lynx, node] = both(`
        const run = (clear) => {
          const controller = new AbortController();
          const { signal } = controller;
          const heard = [];
          const before = signal.onabort;
          signal.addEventListener('abort', () => heard.push('first'));
          signal.onabort = () => heard.push('handler');
          signal.addEventListener('abort', () => heard.push('last'));
          // Replacing the handler keeps its place.
          signal.onabort = function (event) {
            heard.push(this === signal && event.type);
          };
          if (clear) signal.onabort = null;
          controller.abort();
          return [before, typeof signal.onabort, heard];
        };
        [run(false), run(true)];
      `);
      expect(lynx).toEqual(node);
      expect(lynx).toEqual([
        [null, 'function', ['first', 'abort', 'last']],
        [null, 'object', ['first', 'last']],
      ]);
    });

    it('ignores a value that is neither a function nor an object', () => {
      // Web IDL's [LegacyTreatNonObjectAsNull], as browsers have it. Node
      // keeps the string.
      expect(
        runInContext(
          `
            const { signal } = new AbortController();
            signal.onabort = 'not a handler';
            signal.onabort;
          `,
          lynxRealm(),
        ),
      ).toBeNull();
    });
  });

  describe('AbortSignal.abort()', () => {
    it('gives a signal that has aborted, with the reason or an AbortError', () => {
      const [lynx, node] = both(`
        ${DESCRIBE}
        const plain = AbortSignal.abort();
        const given = AbortSignal.abort('why');
        [plain.aborted, describe(plain.reason), given.aborted, given.reason];
      `);
      expect(lynx).toEqual(node);
      expect(lynx).toEqual([
        true,
        { name: 'AbortError', code: 20, isDOMException: true },
        true,
        'why',
      ]);
    });
  });

  describe('AbortSignal.timeout()', () => {
    it('aborts with a TimeoutError DOMException after the time, and fires its event', async () => {
      const [lynx, node] = await bothAsync(`
        ${DESCRIBE}
        const signal = AbortSignal.timeout(20);
        const before = signal.aborted;
        new Promise((resolve) => {
          signal.onabort = (event) =>
            resolve({ before, type: event.type, reason: describe(signal.reason) });
        });
      `);
      expect(lynx).toEqual(node);
      expect(lynx).toEqual({
        before: false,
        type: 'abort',
        reason: {
          name: 'TimeoutError',
          code: 23,
          isDOMException: true,
        },
      });
    });

    it('waits no less than the time', async () => {
      vi.useFakeTimers();
      const context = lynxRealm({ setTimeout, clearTimeout });
      runInContext('globalThis.signal = AbortSignal.timeout(100);', context);
      await vi.advanceTimersByTimeAsync(99);
      expect(runInContext('signal.aborted', context)).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(runInContext('signal.aborted', context)).toBe(true);
    });

    it("waits in steps for a time longer than setTimeout()'s limit", async () => {
      vi.useFakeTimers();
      const context = lynxRealm({ setTimeout, clearTimeout });
      runInContext(
        'globalThis.signal = AbortSignal.timeout(2 ** 31 + 5);',
        context,
      );
      await vi.advanceTimersByTimeAsync(2 ** 31 - 1);
      expect(runInContext('signal.aborted', context)).toBe(false);
      await vi.advanceTimersByTimeAsync(6);
      expect(runInContext('signal.aborted', context)).toBe(true);
    });

    it('takes milliseconds as Web IDL reads them', () => {
      // An [EnforceRange] unsigned long long, as browsers read it: truncated,
      // and a TypeError outside the range. Node refuses fractions and
      // strings too, with errors of its own.
      expect(
        runInContext(
          `
            [0, 1.9, '5', -0.5, -1, NaN, Infinity, 2 ** 53].map((value) => {
              try {
                AbortSignal.timeout(value);
                return 'ok';
              } catch (error) {
                return error.name;
              }
            });
          `,
          lynxRealm(),
        ),
      ).toEqual([
        'ok',
        'ok',
        'ok',
        'ok',
        'TypeError',
        'TypeError',
        'TypeError',
        'TypeError',
      ]);
    });
  });

  describe('AbortSignal.any()', () => {
    it('aborts with the reason of the first of its signals to abort', () => {
      const [lynx, node] = both(`
        const a = new AbortController();
        const b = new AbortController();
        const any = AbortSignal.any([a.signal, b.signal]);
        const heard = [];
        any.addEventListener('abort', () => heard.push(any.reason));
        const before = any.aborted;
        b.abort('b');
        a.abort('a');
        [before, any.aborted, any.reason, heard];
      `);
      expect(lynx).toEqual(node);
      expect(lynx).toEqual([false, true, 'b', ['b']]);
    });

    it('has aborted already when one of its signals has, with the first such reason', () => {
      const [lynx, node] = both(`
        const any = AbortSignal.any([
          new AbortController().signal,
          AbortSignal.abort('first'),
          AbortSignal.abort('second'),
        ]);
        [any.aborted, any.reason, AbortSignal.any([]).aborted];
      `);
      expect(lynx).toEqual(node);
      expect(lynx).toEqual([true, 'first', false]);
    });

    it('takes any iterable, and refuses what is not a signal', () => {
      const [lynx, node] = both(`
        const controller = new AbortController();
        const any = AbortSignal.any(new Set([controller.signal]));
        controller.abort('set');
        const refused = [[{}], [null], 5, {}].map((value) => {
          try {
            AbortSignal.any(value);
            return 'ok';
          } catch (error) {
            return error.name === 'TypeError';
          }
        });
        [any.reason, refused];
      `);
      expect(lynx).toEqual(node);
      expect(lynx).toEqual(['set', [true, true, true, true]]);
    });

    it('marks every signal that follows a source aborted before any abort event runs', () => {
      const [lynx, node] = both(`
        const controller = new AbortController();
        const first = AbortSignal.any([controller.signal]);
        const second = AbortSignal.any([controller.signal]);
        const seen = [];
        controller.signal.onabort = () => seen.push(['source', first.aborted, second.reason]);
        first.onabort = () => seen.push(['first', second.aborted]);
        second.onabort = () => seen.push(['second']);
        controller.abort('why');
        seen;
      `);
      expect(lynx).toEqual(node);
      expect(lynx).toEqual([
        ['source', true, 'why'],
        ['first', true],
        ['second'],
      ]);
    });

    it('follows the sources of a signal from any(), so a chain aborts with them', () => {
      const [lynx, node] = both(`
        const controller = new AbortController();
        const inner = AbortSignal.any([controller.signal]);
        const outer = AbortSignal.any([inner, new AbortController().signal]);
        controller.abort('deep');
        [inner.reason, outer.aborted, outer.reason];
      `);
      expect(lynx).toEqual(node);
      expect(lynx).toEqual(['deep', true, 'deep']);
    });

    it('aborts with a timeout among its signals', async () => {
      const [lynx, node] = await bothAsync(`
        const controller = new AbortController();
        const any = AbortSignal.any([controller.signal, AbortSignal.timeout(10)]);
        new Promise((resolve) => {
          any.onabort = () => resolve([any.reason.name, controller.signal.aborted]);
        });
      `);
      expect(lynx).toEqual(node);
      expect(lynx).toEqual(['TimeoutError', false]);
    });

    it('lets go of a signal nothing observes, and keeps one with a listener until its source aborts', () => {
      // Collection needs a real collector: Node with --expose-gc, in a
      // process of its own. 1000 signals from any() on a source that lives
      // on, with nothing listening, are collected; 10 with a listener aren't,
      // and each hears its source abort.
      const script = `
        import { readFileSync } from 'node:fs';
        import vm from 'node:vm';
        const context = vm.createContext({ setTimeout, queueMicrotask, gc });
        vm.runInContext('(() => {' + readFileSync(process.argv[1], 'utf8') + '\\n})();', context);
        const result = await vm.runInContext(\`(async () => {
          const source = new AbortController();
          let collected = 0;
          const registry = new FinalizationRegistry(() => collected++);
          let heard = 0;
          for (let i = 0; i < 1000; i++) {
            registry.register(AbortSignal.any([source.signal]), i);
          }
          for (let i = 0; i < 10; i++) {
            const signal = AbortSignal.any([source.signal]);
            signal.addEventListener('abort', () => heard++);
            registry.register(signal, i);
          }
          for (let i = 0; i < 5; i++) {
            gc();
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          const before = collected;
          source.abort();
          return { collected: before, heard };
        })()\`, context);
        console.log(JSON.stringify(result));
      `;
      const run = spawnSync(
        process.execPath,
        [
          '--expose-gc',
          '--input-type=module',
          '--eval',
          script,
          fileURLToPath(new URL('./abort-signal.js', import.meta.url)),
        ],
        { encoding: 'utf8' },
      );
      expect(run.stderr).toBe('');
      expect(JSON.parse(run.stdout)).toEqual({ collected: 1000, heard: 10 });
    });

    it('works where the engine has no WeakRef or FinalizationRegistry', () => {
      expect(
        runInContext(
          `
            const controller = new AbortController();
            const any = AbortSignal.any([controller.signal]);
            controller.abort('strong');
            any.reason;
          `,
          lynxRealm({ WeakRef: undefined, FinalizationRegistry: undefined }),
        ),
      ).toBe('strong');
    });
  });

  describe('existing code', () => {
    it('still constructs a signal with new AbortSignal(), which never aborts', () => {
      // The standard throws ("Illegal constructor"); the stand-in this
      // replaces allowed it.
      expect(
        runInContext(
          `
            const signal = new AbortSignal();
            [signal.aborted, signal instanceof AbortSignal, typeof signal.addEventListener];
          `,
          lynxRealm(),
        ),
      ).toEqual([false, true, 'function']);
    });

    it('keeps its state off the enumerable keys, as a browser signal has none', () => {
      // On the signal itself, not in a WeakMap: see the module's comment on
      // PrimJS and WeakMaps.
      const [lynx, node] = both(`
        const controller = new AbortController();
        controller.signal.addEventListener('abort', () => {});
        [
          Object.keys(controller),
          Object.keys(controller.signal),
          JSON.stringify(controller.signal),
          Object.getOwnPropertyNames(controller.signal),
        ];
      `);
      expect(lynx).toEqual(node);
      expect(lynx).toEqual([[], [], '{}', []]);
    });

    it("refuses a getter or method called on something that isn't a signal", () => {
      const [lynx, node] = both(`
        const getter = Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'aborted').get;
        const calls = [
          () => getter.call({}),
          () => AbortSignal.prototype.throwIfAborted.call({}),
          () => AbortController.prototype.abort.call({}),
        ];
        calls.map((call) => {
          try {
            call();
            return 'ran';
          } catch (error) {
            return error.name === 'TypeError';
          }
        });
      `);
      expect(lynx).toEqual(node);
      expect(lynx).toEqual([true, true, true]);
    });
  });
});
