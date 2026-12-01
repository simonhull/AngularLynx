import { afterEach, describe, expect, it, vi } from 'vitest';
import { LynxCustomEvent, LynxEvent } from './event';
import { LynxEventTarget } from './lynx-event-target';

afterEach(() => {
  vi.unstubAllGlobals();
});

type Implementation = {
  name: string;
  Target: typeof EventTarget;
  Event: typeof Event;
  CustomEvent: typeof CustomEvent;
};

/**
 * Each case runs against Node's own EventTarget, Event and CustomEvent too,
 * so the expectations are the platform's.
 */
const IMPLEMENTATIONS: Implementation[] = [
  { name: 'Node', Target: EventTarget, Event, CustomEvent },
  {
    name: 'Lynx',
    Target: LynxEventTarget as unknown as typeof EventTarget,
    Event: LynxEvent as unknown as typeof Event,
    CustomEvent: LynxCustomEvent as unknown as typeof CustomEvent,
  },
];

describe.each(IMPLEMENTATIONS)(
  'LynxEventTarget, as $name has it',
  ({ Target, Event: EventClass, CustomEvent: CustomEventClass }) => {
    it('can be made and listened on', () => {
      const target = new Target();
      const heard: unknown[] = [];
      target.addEventListener('ping', (event) => {
        heard.push([event.type, event.target, event.currentTarget]);
      });
      expect(target.dispatchEvent(new EventClass('ping'))).toBe(true);
      expect(heard).toEqual([['ping', target, target]]);
    });

    it('is a base class for an app’s own classes', () => {
      class Store extends Target {
        value = 0;
        set(value: number): void {
          this.value = value;
          this.dispatchEvent(new CustomEventClass('change', { detail: value }));
        }
      }
      const store = new Store();
      const seen: unknown[] = [];
      store.addEventListener('change', function (this: unknown, event) {
        seen.push(this, (event as CustomEvent).detail);
      });
      store.set(3);
      expect(seen).toEqual([store, 3]);
      expect(store).toBeInstanceOf(Target);
      expect(store.value).toBe(3);
    });

    it('runs a listener added twice once, and stops running a removed one', () => {
      const target = new Target();
      const listener = vi.fn();
      target.addEventListener('x', listener);
      target.addEventListener('x', listener);
      target.dispatchEvent(new EventClass('x'));
      expect(listener).toHaveBeenCalledTimes(1);
      target.removeEventListener('x', listener);
      target.dispatchEvent(new EventClass('x'));
      expect(listener).toHaveBeenCalledTimes(1);
    });

    it('takes capture as part of a listener’s identity', () => {
      const target = new Target();
      const listener = vi.fn();
      target.addEventListener('x', listener, true);
      target.removeEventListener('x', listener);
      target.dispatchEvent(new EventClass('x'));
      expect(listener).toHaveBeenCalledTimes(1);
      target.removeEventListener('x', listener, { capture: true });
      target.dispatchEvent(new EventClass('x'));
      expect(listener).toHaveBeenCalledTimes(1);
    });

    it('runs a listener added with and without capture once for each', () => {
      const target = new Target();
      const listener = vi.fn();
      target.addEventListener('x', listener);
      target.addEventListener('x', listener, { capture: true });
      target.addEventListener('x', listener, true);
      target.dispatchEvent(new EventClass('x'));
      expect(listener).toHaveBeenCalledTimes(2);
    });

    it('removes a once listener after it runs', () => {
      const target = new Target();
      const listener = vi.fn();
      target.addEventListener('x', listener, { once: true });
      target.dispatchEvent(new EventClass('x'));
      target.dispatchEvent(new EventClass('x'));
      expect(listener).toHaveBeenCalledTimes(1);
    });

    it('removes a listener when its signal aborts, and skips one whose signal has', () => {
      const target = new Target();
      const controller = new AbortController();
      const listener = vi.fn();
      target.addEventListener('x', listener, { signal: controller.signal });
      target.dispatchEvent(new EventClass('x'));
      controller.abort();
      target.dispatchEvent(new EventClass('x'));
      expect(listener).toHaveBeenCalledTimes(1);

      const late = vi.fn();
      target.addEventListener('x', late, { signal: controller.signal });
      target.dispatchEvent(new EventClass('x'));
      expect(late).not.toHaveBeenCalled();
    });

    it('calls an object’s handleEvent', () => {
      const target = new Target();
      const handler = { handleEvent: vi.fn() };
      target.addEventListener('x', handler);
      const event = new EventClass('x');
      target.dispatchEvent(event);
      expect(handler.handleEvent).toHaveBeenCalledWith(event);
    });

    it('returns false when a listener cancels a cancelable event', () => {
      const target = new Target();
      target.addEventListener('x', (event) => event.preventDefault());
      expect(target.dispatchEvent(new EventClass('x'))).toBe(true);
      expect(
        target.dispatchEvent(new EventClass('x', { cancelable: true })),
      ).toBe(false);
    });

    it('stops at stopImmediatePropagation', () => {
      const target = new Target();
      const second = vi.fn();
      target.addEventListener('x', (event) => event.stopImmediatePropagation());
      target.addEventListener('x', second);
      target.dispatchEvent(new EventClass('x'));
      expect(second).not.toHaveBeenCalled();
    });

    it('leaves the event with its target and no current target after', () => {
      const target = new Target();
      let phase = -1;
      target.addEventListener('x', (event) => {
        phase = event.eventPhase;
      });
      const event = new EventClass('x');
      target.dispatchEvent(event);
      expect(phase).toBe(2);
      expect(event.target).toBe(target);
      expect(event.currentTarget).toBeNull();
      expect(event.eventPhase).toBe(0);
    });

    it('ignores a null listener', () => {
      const target = new Target();
      expect(() => target.addEventListener('x', null)).not.toThrow();
      expect(() => target.removeEventListener('x', null)).not.toThrow();
    });

    it('needs an event to dispatch', () => {
      const target = new Target();
      expect(() => target.dispatchEvent(undefined as unknown as Event)).toThrow(
        TypeError,
      );
    });

    it('takes null options as no options', () => {
      const target = new Target();
      const listener = vi.fn();
      target.addEventListener('x', listener, null as never);
      target.dispatchEvent(new EventClass('x'));
      target.removeEventListener('x', listener, null as never);
      target.dispatchEvent(new EventClass('x'));
      expect(listener).toHaveBeenCalledTimes(1);
    });

    it('lets a passive listener not cancel the event, and a later one still cancel it', () => {
      const target = new Target();
      let preventedInPassive: boolean | undefined;
      target.addEventListener(
        'x',
        (event) => {
          event.preventDefault();
          preventedInPassive = event.defaultPrevented;
        },
        { passive: true },
      );
      expect(
        target.dispatchEvent(new EventClass('x', { cancelable: true })),
      ).toBe(true);
      expect(preventedInPassive).toBe(false);

      target.addEventListener('x', (event) => event.preventDefault());
      expect(
        target.dispatchEvent(new EventClass('x', { cancelable: true })),
      ).toBe(false);
    });

    it('keeps its listeners apart from another target’s', () => {
      const one = new Target();
      const other = new Target();
      const listener = vi.fn();
      one.addEventListener('x', listener);
      other.dispatchEvent(new EventClass('x'));
      expect(listener).not.toHaveBeenCalled();
    });
  },
);

describe('LynxEventTarget', () => {
  it('reports what a listener throws, and runs the next one', () => {
    const reports: (() => void)[] = [];
    vi.stubGlobal('queueMicrotask', (report: () => void) =>
      reports.push(report),
    );
    const target = new LynxEventTarget();
    const error = new Error('listener failed');
    const next = vi.fn();
    target.addEventListener('x', () => {
      throw error;
    });
    target.addEventListener('x', next);
    expect(target.dispatchEvent(new LynxEvent('x'))).toBe(true);
    expect(next).toHaveBeenCalled();
    // Thrown again outside the dispatch, as an uncaught error.
    expect(reports).toHaveLength(1);
    expect(() => reports[0]?.()).toThrow(error);
  });

  it('refuses to dispatch an event already being dispatched, and dispatches it again after', () => {
    const first = new LynxEventTarget();
    const second = new LynxEventTarget();
    const event = new LynxEvent('x');
    let thrown: unknown;
    let targetAfter: unknown;
    first.addEventListener('x', () => {
      try {
        second.dispatchEvent(event);
      } catch (error) {
        thrown = error;
      }
      targetAfter = event.target;
    });
    first.dispatchEvent(event);
    expect(thrown).toMatchObject({ name: 'InvalidStateError', code: 11 });
    // The refused dispatch left the event's target alone.
    expect(targetAfter).toBe(first);

    const heard = vi.fn();
    second.addEventListener('x', heard);
    expect(second.dispatchEvent(event)).toBe(true);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(event.target).toBe(second);
  });

  it('ends a dispatch whose listener throws, so the event can be dispatched again', () => {
    vi.stubGlobal('queueMicrotask', () => {});
    const target = new LynxEventTarget();
    const event = new LynxEvent('x');
    target.addEventListener('x', () => {
      throw new Error('listener failed');
    });
    target.dispatchEvent(event);
    expect(() => target.dispatchEvent(event)).not.toThrow();
  });

  it('has only the three methods of the DOM’s, so a subclass’s names are its own', () => {
    expect(
      Object.getOwnPropertyNames(LynxEventTarget.prototype).sort(),
    ).toEqual(
      [
        'addEventListener',
        'constructor',
        'dispatchEvent',
        'removeEventListener',
      ].sort(),
    );
    expect(Object.keys(new LynxEventTarget())).toEqual([]);
  });
});
