import { afterEach, describe, expect, it, vi } from 'vitest';
import { LynxEventTarget } from '../global-events/lynx-event-target';
import { ɵenableEventTarget, ɵenableStructuredClone } from './enable';
import { lynxStructuredClone } from './structured-clone';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/**
 * Lynx's main thread, which has neither.
 */
const mainThread = (): void => {
  vi.stubGlobal('__MAIN_THREAD__', true);
  vi.stubGlobal('__WEB__', false);
  vi.stubGlobal('structuredClone', undefined);
  vi.stubGlobal('EventTarget', undefined);
};

describe('ɵenableStructuredClone', () => {
  it('gives the main thread structuredClone', () => {
    mainThread();
    ɵenableStructuredClone();
    expect(globalThis.structuredClone).toBe(lynxStructuredClone);
  });

  it('leaves an engine its own, the background thread and the web preview alone', () => {
    const own = () => 'own';
    mainThread();
    vi.stubGlobal('structuredClone', own);
    ɵenableStructuredClone();
    expect(globalThis.structuredClone).toBe(own);

    mainThread();
    vi.stubGlobal('__MAIN_THREAD__', false);
    ɵenableStructuredClone();
    expect(globalThis.structuredClone).toBeUndefined();

    mainThread();
    vi.stubGlobal('__WEB__', true);
    ɵenableStructuredClone();
    expect(globalThis.structuredClone).toBeUndefined();
  });
});

describe('ɵenableEventTarget', () => {
  it('gives the main thread EventTarget', () => {
    mainThread();
    ɵenableEventTarget();
    // Each module that names it calls it again.
    ɵenableEventTarget();
    expect(globalThis.EventTarget).toBe(LynxEventTarget);
    expect(Object.prototype.toString.call(new LynxEventTarget())).toBe(
      '[object EventTarget]',
    );
  });

  it('leaves an engine its own, the background thread and the web preview alone', () => {
    class Own {}
    mainThread();
    vi.stubGlobal('EventTarget', Own);
    ɵenableEventTarget();
    expect(globalThis.EventTarget).toBe(Own);

    mainThread();
    vi.stubGlobal('__MAIN_THREAD__', false);
    ɵenableEventTarget();
    expect(globalThis.EventTarget).toBeUndefined();

    mainThread();
    vi.stubGlobal('__WEB__', true);
    ɵenableEventTarget();
    expect(globalThis.EventTarget).toBeUndefined();
  });
});

describe('ɵenableEventTarget, in a realm that loses its EventTarget', () => {
  it('installs it again, tagged once', () => {
    mainThread();
    ɵenableEventTarget();
    vi.stubGlobal('EventTarget', undefined);
    ɵenableEventTarget();
    expect(globalThis.EventTarget).toBe(LynxEventTarget);
    expect(Object.getOwnPropertySymbols(LynxEventTarget.prototype)).toEqual([
      Symbol.toStringTag,
    ]);
  });
});
