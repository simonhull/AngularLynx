import { describe, expect, it } from 'vitest';
import {
  animationEventOf,
  installAnimationEventClasses,
  LynxAnimationEvent,
  LynxTransitionEvent,
} from './animation-events';

describe('LynxAnimationEvent and LynxTransitionEvent', () => {
  it("have the DOM events' fields", () => {
    const animation = new LynxAnimationEvent('animationend', {
      animationName: 'fade',
      elapsedTime: 0.3,
      pseudoElement: '::before',
      bubbles: true,
    });
    expect(animation).toMatchObject({
      type: 'animationend',
      animationName: 'fade',
      elapsedTime: 0.3,
      pseudoElement: '::before',
      bubbles: true,
    });
    expect(new LynxAnimationEvent('animationstart')).toMatchObject({
      animationName: '',
      elapsedTime: 0,
      pseudoElement: '',
    });
    expect(
      new LynxTransitionEvent('transitionend', {
        propertyName: 'opacity',
        elapsedTime: 0.2,
        pseudoElement: '::after',
      }),
    ).toMatchObject({
      propertyName: 'opacity',
      elapsedTime: 0.2,
      pseudoElement: '::after',
    });
    expect(new LynxTransitionEvent('transitionstart')).toMatchObject({
      propertyName: '',
      elapsedTime: 0,
      pseudoElement: '',
    });
  });

  it('are the classes of their own instances only', () => {
    const animation = new LynxAnimationEvent('animationend');
    expect(animation).toBeInstanceOf(LynxAnimationEvent);
    expect(animation instanceof LynxTransitionEvent).toBe(false);
    expect({} instanceof LynxAnimationEvent).toBe(false);
    expect(null instanceof LynxTransitionEvent).toBe(false);
    expect(
      new LynxTransitionEvent('transitionend') instanceof LynxTransitionEvent,
    ).toBe(true);
  });
});

describe('animationEventOf', () => {
  const origin = { tagName: 'view' };

  it("gives a Lynx animation event the DOM's fields from its params", () => {
    const event: Record<string, unknown> = {
      type: 'animationend',
      target: { uid: 3 },
      params: { animation_type: 'keyframe-animation', animation_name: 'fade' },
    };
    expect(animationEventOf('animationend', event, origin)).toBe(event);
    expect(event).toMatchObject({
      animationName: 'fade',
      elapsedTime: 0,
      pseudoElement: '',
      target: { uid: 3 },
    });
    expect((event['composedPath'] as () => unknown[])()).toEqual([origin]);
    expect(event instanceof LynxAnimationEvent).toBe(true);
    expect(event instanceof LynxTransitionEvent).toBe(false);
  });

  it("reads Lynx for Web's detail, for a transition's property", () => {
    const event: Record<string, unknown> = {
      type: 'transitionend',
      detail: { animation_name: 'opacity' },
    };
    animationEventOf('transitionend', event, origin);
    expect(event['propertyName']).toBe('opacity');
    expect(event instanceof LynxTransitionEvent).toBe(true);
  });

  it('keeps what the event has already, and gives it the fields once', () => {
    const composedPath = () => ['own'];
    const event: Record<string, unknown> = {
      animationName: 'own',
      elapsedTime: 1,
      pseudoElement: '::after',
      composedPath,
    };
    animationEventOf('animationstart', event, origin);
    expect(event).toMatchObject({
      animationName: 'own',
      elapsedTime: 1,
      pseudoElement: '::after',
      composedPath,
    });
    event['animationName'] = 'changed';
    animationEventOf('animationstart', event, origin);
    expect(event['animationName']).toBe('changed');
  });

  it('names no animation for an event without one', () => {
    const event: Record<string, unknown> = { params: { animation_name: 4 } };
    animationEventOf('animationcancel', event, origin);
    expect(event['animationName']).toBe('');
    const bare: Record<string, unknown> = {};
    animationEventOf('transitioncancel', bare, origin);
    expect(bare['propertyName']).toBe('');
  });
});

describe('installAnimationEventClasses', () => {
  it('installs the runtime classes where there are none, once', () => {
    const target: Record<string | symbol, unknown> = {};
    installAnimationEventClasses(target);
    expect(target['AnimationEvent']).toBe(LynxAnimationEvent);
    expect(target['TransitionEvent']).toBe(LynxTransitionEvent);
    target['AnimationEvent'] = 'kept';
    installAnimationEventClasses(target);
    expect(target['AnimationEvent']).toBe('kept');
  });

  it("subclasses a browser's, whose instances a Lynx event joins", () => {
    class BrowserAnimationEvent {
      constructor(readonly type: string) {}
    }
    class BrowserTransitionEvent {}
    const target: Record<string | symbol, unknown> = {
      AnimationEvent: BrowserAnimationEvent,
      TransitionEvent: BrowserTransitionEvent,
    };
    installAnimationEventClasses(target);
    const Installed = target['AnimationEvent'] as typeof BrowserAnimationEvent;
    expect(Installed).not.toBe(BrowserAnimationEvent);
    expect(Installed.name).toBe('AnimationEvent');

    // The browser's events are still instances, and new ones are its own.
    expect(new BrowserAnimationEvent('a') instanceof Installed).toBe(true);
    const made = new Installed('animationend');
    expect(made).toBeInstanceOf(BrowserAnimationEvent);
    expect(made.type).toBe('animationend');

    const lynx: Record<string, unknown> = {};
    expect(lynx instanceof Installed).toBe(false);
    animationEventOf('animationend', lynx, {});
    expect(lynx instanceof Installed).toBe(true);
    expect(lynx instanceof (target['TransitionEvent'] as never)).toBe(false);
    expect(null instanceof Installed).toBe(false);
  });
});
