// @vitest-environment jsdom
//
// Angular's `animate.enter` and `animate.leave`, through the real renderer,
// against the installed @angular/core. They depend on Angular's private
// behavior (see lynx-element/animation-events.ts): the gate it reads when
// it loads, `instanceof AnimationEvent`, `getAnimations()`, the
// `getComputedStyle()` values it reads, `classList.contains()` and the
// development build's check of `nodeType`. An Angular release that changes
// any of them fails here.
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

// The build's stand-in for the document has this when @angular/core loads
// (see the build plugin's polyfills.js), and Angular reads it only then.
// jsdom has no getAnimations(), so the test gives it one first.
vi.hoisted(() => {
  Object.assign(document.documentElement, { getAnimations: () => [] });
});

import '@angular/compiler';
import {
  type AnimationCallbackEvent,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  provideZonelessChangeDetection,
  RendererFactory2,
  signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  BrowserTestingModule,
  platformBrowserTesting,
} from '@angular/platform-browser/testing';
import { provideAnimateEnterLeaveDisabled } from '../animation/animate-enter-leave';
import { installCanvasGlobals } from '../canvas/dom-globals';
import type { LynxElement } from '../lynx-element';
import { installAnimationEventClasses } from '../lynx-element/animation-events';
import { resetStyleIndex } from '../lynx-element/text-flow';
import { LynxDocument } from '../lynx-document';
import { setPageElementRef } from '../lynx-document/page-ref';
import { markFirstRenderComplete } from '../lynx-render-lifecycle';
import type { FakeNativeGlobal } from '../testing/fake-native-global';
import { LynxRendererFactory2 } from './lynx-renderer-factory2';
import { LYNX_DOCUMENT } from './token';

type FakeEl = {
  id: number;
  tag: string;
  parent: FakeEl | null;
  children: FakeEl[];
  classes: string[];
  /** The handler native holds for each event, by its name. */
  events: Map<string, (event: unknown) => unknown>;
};

let nextId = 1;
let pageRoot: FakeEl;
const elements = new Map<number, FakeEl>();

const makeEl = (tag: string): FakeEl => {
  const el = {
    id: nextId++,
    tag,
    parent: null,
    children: [],
    classes: [],
    events: new Map(),
  };
  elements.set(el.id, el);
  return el;
};

const detach = (child: FakeEl): void => {
  const p = child.parent;
  if (!p) return;
  p.children.splice(p.children.indexOf(child), 1);
  child.parent = null;
};

const installNativeFakes = (): void => {
  nextId = 1;
  elements.clear();
  pageRoot = makeEl('page');
  const g = globalThis as unknown as FakeNativeGlobal<FakeEl> &
    Record<string, unknown>;
  g.__CreatePage = () => pageRoot;
  g.__CreateView = () => makeEl('view');
  g.__CreateText = () => makeEl('text');
  g.__CreateScrollView = () => makeEl('scroll-view');
  g.__CreateImage = () => makeEl('image');
  g.__CreateRawText = () => makeEl('raw-text');
  g.__CreateElement = (tag: string) => makeEl(tag);
  g.__CreateWrapperElement = () => makeEl('wrapper');
  g.__GetElementUniqueID = (n: FakeEl) => n.id;
  g.__GetTag = (n: FakeEl) => n.tag;
  g.__AppendElement = (parent: FakeEl, child: FakeEl) => {
    detach(child);
    parent.children.push(child);
    child.parent = parent;
    return child;
  };
  g.__InsertElementBefore = (parent: FakeEl, child: FakeEl, ref: FakeEl) => {
    detach(child);
    const i = parent.children.indexOf(ref);
    parent.children.splice(i < 0 ? parent.children.length : i, 0, child);
    child.parent = parent;
    return child;
  };
  g.__RemoveElement = (_parent: FakeEl, child: FakeEl) => {
    detach(child);
    return child;
  };
  g.__GetParent = (n: FakeEl) => n.parent;
  g.__GetChildren = (n: FakeEl) => n.children.slice();
  g.__FirstElement = (n: FakeEl) => n.children[0] ?? null;
  g.__LastElement = (n: FakeEl) => n.children[n.children.length - 1] ?? null;
  g.__NextElement = (n: FakeEl) =>
    n.parent?.children[n.parent.children.indexOf(n) + 1] ?? null;
  g.__AddClass = (n: FakeEl, name: string) => {
    n.classes.push(name);
  };
  g.__SetClasses = (n: FakeEl, s: string | undefined) => {
    n.classes = (s ?? '').split(' ').filter(Boolean);
  };
  g.__GetClasses = (n: FakeEl) => n.classes.slice();
  g.__SetAttribute = () => {};
  g.__GetAttributeByName = () => undefined;
  g.__SetID = () => {};
  g.__SetDataset = () => {};
  g.__SetConfig = () => {};
  g.__AddInlineStyle = () => {};
  g.__SetInlineStyles = () => {};
  (g as Record<string, unknown>)['__AddEvent'] = (
    n: FakeEl,
    _type: string,
    name: string,
    handler: { value: (event: unknown) => unknown } | undefined,
  ) => {
    if (handler) n.events.set(name, handler.value);
    else n.events.delete(name);
  };
  g.__FlushElementTree = () => {};
  g.__ElementAnimate = () => {};
  setPageElementRef(pageRoot as unknown as never);
};

/**
 * Sends `el` an animation or transition event as iOS and Android do: the
 * name in `params.animation_name`, the element by its uid in `target`.
 */
const fire = (
  el: FakeEl,
  name: string,
  animationName: string,
  target: object | undefined = { uid: el.id, dataset: {} },
): void => {
  el.events.get(name)?.({
    type: name,
    target,
    params: {
      animation_type: 'keyframe-animation',
      animation_name: animationName,
    },
  });
};

/**
 * The fake element of the first view with `marker` among its classes.
 */
const find = (marker: string): FakeEl | undefined =>
  [...elements.values()].find((el) => el.classes.includes(marker));

/**
 * Whether `el` is in the page's native tree.
 */
const attached = (el: FakeEl): boolean => {
  for (let at: FakeEl | null = el; at; at = at.parent) {
    if (at === pageRoot) return true;
  }
  return false;
};

/**
 * A frame, and the timers it lets run.
 */
const frame = (): Promise<void> =>
  new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));

/**
 * The style index the build would give for these rules (see the build
 * plugin's style-index.ts): [class, property, value].
 */
const setIndex = (rules: [string, number, string | null][]): void => {
  (globalThis as Record<string, unknown>)['__angularLynxStyleIndex'] = {
    rules: [],
    animations: rules.map(([token, property, value], order) => [
      [token],
      [],
      property,
      value,
      10,
      0,
      order,
    ]),
  };
  resetStyleIndex();
};

const show = signal(false);
const calls: string[] = [];

@Component({
  selector: 'test-classes',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `@if (show()) {
    <view class="box" animate.enter="fade-in" animate.leave="fade-out">
      <view class="inner"></view>
    </view>
  }`,
})
class TestClasses {
  readonly show = show;
}

@Component({
  selector: 'test-functions',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `@if (show()) {
    <view
      class="box"
      (animate.enter)="enter($event)"
      (animate.leave)="leave($event)"
    ></view>
  }`,
})
class TestFunctions {
  readonly show = show;
  completes: (() => void)[] | undefined;

  enter(event: AnimationCallbackEvent): void {
    calls.push(`enter ${(event.target as unknown as LynxElement).tagName}`);
    event.animationComplete();
  }

  leave(event: AnimationCallbackEvent): void {
    calls.push('leave');
    (this.completes ??= []).push(event.animationComplete);
  }
}

describe('animate.enter and animate.leave', () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    show.set(false);
    calls.length = 0;
    vi.stubGlobal('__MAIN_THREAD__', true);
    vi.stubGlobal('__PROFILE__', false);
    // What the runtime installs on iOS and Android, which have neither.
    const lynxGlobals: Record<string, unknown> = {};
    installCanvasGlobals(lynxGlobals);
    installAnimationEventClasses(lynxGlobals);
    vi.stubGlobal('getComputedStyle', lynxGlobals['getComputedStyle']);
    vi.stubGlobal('AnimationEvent', lynxGlobals['AnimationEvent']);
    vi.stubGlobal('TransitionEvent', lynxGlobals['TransitionEvent']);
    installNativeFakes();
    markFirstRenderComplete();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      // TestBed turns them off unless asked.
      animationsEnabled: true,
      providers: [
        provideZonelessChangeDetection(),
        { provide: LYNX_DOCUMENT, useValue: new LynxDocument() },
        LynxRendererFactory2,
        { provide: RendererFactory2, useExisting: LynxRendererFactory2 },
      ],
    });
  });

  afterEach(() => {
    delete (globalThis as Record<string, unknown>)['__angularLynxStyleIndex'];
    resetStyleIndex();
    vi.unstubAllGlobals();
  });

  describe('with classes', () => {
    it("keep an enter class until its animation's end", async () => {
      setIndex([
        ['fade-in', 0, 'fade-in-kf'],
        ['fade-in', 1, '300ms'],
      ]);
      const fixture = TestBed.createComponent(TestClasses);
      await fixture.whenStable();
      show.set(true);
      await fixture.whenStable();
      await frame();
      const box = find('box')!;
      expect(box.classes).toContain('fade-in');

      // Another animation's end, a child's, and its start leave it on.
      fire(box, 'animationstart', 'fade-in-kf');
      fire(box, 'animationend', 'other-kf');
      await frame();
      expect(box.classes).toContain('fade-in');

      // A child's animation of the same name, bubbling up, leaves it on too.
      fire(box, 'animationend', 'fade-in-kf', { uid: find('inner')!.id });
      await frame();
      expect(box.classes).toContain('fade-in');

      // An event that names no element the runtime knows is the element's
      // own.
      fire(box, 'animationend', 'fade-in-kf', { uid: 999 });
      await frame();
      expect(box.classes).not.toContain('fade-in');
    });

    it('take an enter class off a frame later when no rule animates it', async () => {
      setIndex([]);
      const fixture = TestBed.createComponent(TestClasses);
      await fixture.whenStable();
      show.set(true);
      await fixture.whenStable();
      await frame();
      await frame();
      expect(find('box')!.classes).not.toContain('fade-in');
    });

    it("keep a leaving element until its animation's end", async () => {
      setIndex([
        ['fade-out', 0, 'fade-out-kf'],
        ['fade-out', 1, '0.3s'],
      ]);
      const fixture = TestBed.createComponent(TestClasses);
      show.set(true);
      await fixture.whenStable();
      const box = find('box')!;

      show.set(false);
      await fixture.whenStable();
      await frame();
      expect(box.classes).toContain('fade-out');
      expect(attached(box)).toBe(true);

      fire(box, 'animationend', 'fade-out-kf');
      await frame();
      expect(attached(box)).toBe(false);
    });

    it("remove a leaving element after its transition's end", async () => {
      setIndex([
        ['box', 4, 'opacity'],
        ['box', 5, '200ms'],
      ]);
      const fixture = TestBed.createComponent(TestClasses);
      show.set(true);
      await fixture.whenStable();
      const box = find('box')!;

      show.set(false);
      await fixture.whenStable();
      await frame();
      expect(attached(box)).toBe(true);
      // A transition of another property doesn't end it.
      fire(box, 'transitionend', 'transform');
      await frame();
      expect(attached(box)).toBe(true);

      // A target without a uid, as Lynx for Web's can be.
      fire(box, 'transitionend', 'opacity', {});
      await frame();
      expect(attached(box)).toBe(false);
    });

    it('remove a leaving element after its duration when no end comes', async () => {
      setIndex([
        ['fade-out', 0, 'fade-out-kf'],
        ['fade-out', 1, '20ms'],
      ]);
      const fixture = TestBed.createComponent(TestClasses);
      show.set(true);
      await fixture.whenStable();
      const box = find('box')!;

      show.set(false);
      await fixture.whenStable();
      await frame();
      expect(attached(box)).toBe(true);
      // Angular's fallback: the duration and 50 ms.
      await new Promise((resolve) => setTimeout(resolve, 100));
      await fixture.whenStable();
      expect(attached(box)).toBe(false);
    });

    it('remove a leaving element at once when its timing is unknown', async () => {
      setIndex([
        ['fade-out', 0, 'fade-out-kf'],
        ['fade-out', 1, null],
      ]);
      const fixture = TestBed.createComponent(TestClasses);
      show.set(true);
      await fixture.whenStable();
      const box = find('box')!;

      show.set(false);
      await fixture.whenStable();
      await frame();
      await fixture.whenStable();
      expect(attached(box)).toBe(false);
    });
  });

  describe('with functions', () => {
    it('call the enter function with the element', async () => {
      const fixture = TestBed.createComponent(TestFunctions);
      await fixture.whenStable();
      show.set(true);
      await fixture.whenStable();
      expect(calls).toEqual(['enter view']);
    });

    it('keep a leaving element until animationComplete()', async () => {
      const fixture = TestBed.createComponent(TestFunctions);
      show.set(true);
      await fixture.whenStable();
      const box = find('box')!;

      show.set(false);
      await fixture.whenStable();
      // Angular runs a view's leave animations when it's detached, and again
      // when it's destroyed if the renderer has destroyNode(), as this one
      // does and Angular's DOM renderer doesn't (destroyLView in
      // @angular/core). So the function runs twice, each with an
      // animationComplete() of its own (see guide/animations).
      expect(calls).toEqual(['enter view', 'leave', 'leave']);
      expect(attached(box)).toBe(true);

      for (const done of fixture.componentInstance.completes!) done();
      await frame();
      expect(attached(box)).toBe(false);
    });
  });

  describe('turned off with provideAnimateEnterLeaveDisabled()', () => {
    beforeEach(() => {
      TestBed.configureTestingModule({
        providers: [provideAnimateEnterLeaveDisabled()],
      });
      setIndex([
        ['fade-in', 0, 'fade-in-kf'],
        ['fade-in', 1, '300ms'],
        ['fade-out', 0, 'fade-out-kf'],
        ['fade-out', 1, '300ms'],
      ]);
    });

    it('add no classes and remove a leaving element at once', async () => {
      const fixture = TestBed.createComponent(TestClasses);
      show.set(true);
      await fixture.whenStable();
      await frame();
      const box = find('box')!;
      expect(box.classes).not.toContain('fade-in');

      show.set(false);
      await fixture.whenStable();
      expect(box.classes).not.toContain('fade-out');
      expect(attached(box)).toBe(false);
    });

    it('call no functions', async () => {
      const fixture = TestBed.createComponent(TestFunctions);
      show.set(true);
      await fixture.whenStable();
      const box = find('box')!;
      show.set(false);
      await fixture.whenStable();
      expect(calls).toEqual([]);
      expect(attached(box)).toBe(false);
    });
  });
});
