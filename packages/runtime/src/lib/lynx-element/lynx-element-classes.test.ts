// An element's classes: what reaches native, and the class string it keeps
// to write again when it's rebuilt (see #recreateSubtree). The element keeps
// a set of its class names beside that string (#classNames), so that adding
// a class doesn't split and join the whole string; neither what native gets
// nor the string may change for it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ElementRef } from '../types/lynx';
import { LynxElement } from './lynx-element';
import { resetStyleIndex } from './text-flow';

type FakeEl = {
  id: number;
  parent: FakeEl | null;
  children: FakeEl[];
  classes: string[];
};

let nextId = 1;
/** The class calls native got, in order: [call, element id, argument]. */
let log: unknown[][] = [];

const makeEl = (): FakeEl => ({
  id: nextId++,
  parent: null,
  children: [],
  classes: [],
});

const installNativeFakes = (): void => {
  nextId = 1;
  log = [];
  const detach = (child: FakeEl): void => {
    const parent = child.parent;
    if (!parent) return;
    parent.children.splice(parent.children.indexOf(child), 1);
    child.parent = null;
  };
  const g = globalThis as Record<string, unknown>;
  g['__GetElementUniqueID'] = (n: FakeEl) => n.id;
  g['__GetParent'] = (n: FakeEl) => n.parent;
  g['__FirstElement'] = (n: FakeEl) => n.children[0] ?? null;
  g['__CreateView'] = () => makeEl();
  g['__AppendElement'] = (parent: FakeEl, child: FakeEl) => {
    detach(child);
    parent.children.push(child);
    child.parent = parent;
  };
  g['__RemoveElement'] = (_parent: FakeEl, child: FakeEl) => detach(child);
  // Native keeps each name once, as an element's class list does.
  g['__AddClass'] = (n: FakeEl, name: string) => {
    log.push(['add', n.id, name]);
    if (!n.classes.includes(name)) n.classes.push(name);
  };
  g['__SetClasses'] = (n: FakeEl, classes: string) => {
    log.push(['set', n.id, classes]);
    n.classes = classes.split(/\s+/).filter(Boolean);
  };
  g['__GetClasses'] = (n: FakeEl) => {
    log.push(['get', n.id]);
    return n.classes.slice();
  };
};

const view = (): LynxElement => {
  const el = new LynxElement(makeEl() as unknown as ElementRef);
  el.tagName = 'view';
  return el;
};

/**
 * The class string `el` is rebuilt with: it's removed for good, then put
 * back, which makes it a new native element (see #recreateIfDead).
 */
const rebuiltClasses = (el: LynxElement, parent: LynxElement): unknown => {
  parent.appendChild(el);
  el.remove();
  LynxElement.commitPendingRemovals();
  log = [];
  parent.appendChild(el);
  expect(log).toHaveLength(1);
  return log[0]![2];
};

describe('LynxElement classes', () => {
  let parent: LynxElement;

  beforeEach(() => {
    vi.stubGlobal('__PROFILE__', false);
    installNativeFakes();
    parent = view();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('writes the same calls to native, and keeps the same class string', () => {
    const el = view();
    const id = (el.element as unknown as FakeEl).id;

    el.addScopeClass('_ngcontent-x');
    el.setAttribute('class', 'a  b a');
    el.addClass('c');
    el.addClass('c');
    el.addClass('a');
    el.removeClass('b');
    el.addClass('d');
    el.addClass('x y');
    el.addClass('e');

    expect(log).toEqual([
      ['add', id, '_ngcontent-x'],
      ['set', id, 'a b _ngcontent-x'],
      ['add', id, 'c'],
      ['add', id, 'c'],
      ['add', id, 'a'],
      ['get', id],
      ['set', id, 'a _ngcontent-x c'],
      ['add', id, 'd'],
      ['add', id, 'x y'],
      ['add', id, 'e'],
    ]);
    // A name with a space in it is split, as it always was.
    expect(rebuiltClasses(el, parent)).toBe('a _ngcontent-x c d x y e');
  });

  it('keeps a class native holds twice as native has it, until the next one', () => {
    // Native's list is the truth for a removal (see removeClass).
    (globalThis as Record<string, unknown>)['__AddClass'] = (
      n: FakeEl,
      name: string,
    ) => n.classes.push(name);
    const twice = view();
    twice.addClass('a');
    twice.addClass('a');
    twice.addClass('b');
    twice.removeClass('b');
    expect(rebuiltClasses(twice, parent)).toBe('a a');

    const next = view();
    next.addClass('a');
    next.addClass('a');
    next.removeClass('b');
    next.addClass('c');
    expect(rebuiltClasses(next, parent)).toBe('a c');
  });

  it("keeps one element's runtime classes off the others with the same scope classes", () => {
    // Elements with the same scope classes share one list of them (see
    // withScopeClass), which a change to one must not reach the others by.
    const first = view();
    const second = view();
    const third = view();
    for (const el of [first, second, third]) el.addScopeClass('_ngcontent-x');
    first.setRuntimeClass('dark', true);
    second.setRuntimeClass('dark', true);
    second.setRuntimeClass('dark', false);
    second.setRuntimeClass('wide', true);
    for (const el of [first, second, third]) el.setAttribute('class', 'a');

    expect(rebuiltClasses(first, parent)).toBe('a _ngcontent-x dark');
    expect(rebuiltClasses(second, parent)).toBe('a _ngcontent-x wide');
    expect(rebuiltClasses(third, parent)).toBe('a _ngcontent-x');
  });

  it('adds a class after Angular cleared them', () => {
    const el = view();
    el.setAttribute('class', null);
    el.addClass('a');

    expect(rebuiltClasses(el, parent)).toBe('a');
  });

  it('keeps an odd runtime class with the classes Angular writes', () => {
    const el = view();
    el.setRuntimeClass('odd name', true);
    el.setAttribute('class', 'a');
    el.addClass('b');

    expect(rebuiltClasses(el, parent)).toBe('a odd name b');
  });

  it('writes one static class as it writes a class string, with the scope classes after it', () => {
    // A static `class="box"` takes a path of its own (issue #909), which
    // must give native what a string of names gives it.
    const one = view();
    one.addScopeClass('_ngcontent-x');
    one.addScopeClass('_nghost-y');
    // Native's own split isn't the element's.
    (globalThis as Record<string, unknown>)['__SetClasses'] = (
      n: FakeEl,
      classes: string,
    ) => log.push(['set', n.id, classes]);
    const split = vi.spyOn(String.prototype, 'split');
    one.setAttribute('class', 'box');
    const splits = split.mock.calls.length;
    split.mockRestore();
    const spaced = view();
    spaced.addScopeClass('_ngcontent-x');
    spaced.addScopeClass('_nghost-y');
    spaced.setAttribute('class', ' box ');

    expect(splits).toBe(0);
    expect(log.filter(([call]) => call === 'set').map(([, , c]) => c)).toEqual([
      'box _ngcontent-x _nghost-y',
      'box _ngcontent-x _nghost-y',
    ]);
    expect(rebuiltClasses(one, parent)).toBe('box _ngcontent-x _nghost-y');
  });

  it('writes the same class string for each element of a component, past the strings it keeps too', () => {
    // The string is shared by every element given the same name with the
    // same scope classes (issue #949): native keeps a copy of each string.
    // A bound name can be new for every element; those must come out right
    // once the list keeps no more strings.
    const names = [
      'box',
      'box',
      ...Array.from({ length: 300 }, (_, i) => `row-${i}`),
      'box',
      'row-299',
    ];
    for (const name of names) {
      const el = view();
      el.addScopeClass('_ngcontent-x');
      el.setAttribute('class', name);
    }

    expect(log.filter(([call]) => call === 'set').map(([, , c]) => c)).toEqual(
      names.map((name) => `${name} _ngcontent-x`),
    );
  });

  it('writes a static class that is also a scope class once', () => {
    const el = view();
    el.addScopeClass('a');
    el.addScopeClass('b');
    el.setAttribute('class', 'b');
    el.addClass('c');

    expect(log.at(-2)).toEqual([
      'set',
      (el.element as unknown as FakeEl).id,
      'b a',
    ]);
    expect(rebuiltClasses(el, parent)).toBe('b a c');
  });

  it('adds classes without splitting the class string again', () => {
    // Angular adds a [class] binding's classes one at a time.
    const el = view();
    el.setAttribute('class', 'static');
    const split = vi.spyOn(String.prototype, 'split');

    for (let i = 0; i < 12; i++) el.addClass(`bound-${i}`);
    const splits = split.mock.calls.length;
    split.mockRestore();

    expect(splits).toBe(0);
    expect(rebuiltClasses(el, parent)).toBe(
      ['static', ...Array.from({ length: 12 }, (_, i) => `bound-${i}`)].join(
        ' ',
      ),
    );
  });

  // Angular's animate.leave asks it of an element (see animate-enter-leave.test.ts).
  describe('classList', () => {
    it('tells which classes the element has', () => {
      const el = view();
      el.addScopeClass('_ngcontent-x');
      el.addClass('a');
      expect(el.classList.contains('a')).toBe(true);
      expect(el.classList.contains('_ngcontent-x')).toBe(true);
      expect(el.classList.contains('b')).toBe(false);
      expect(el.classList.contains('_ngcontent')).toBe(false);
    });

    it('reads a class string that is not a plain list of names', () => {
      const el = view();
      el.setAttribute('class', 'a  b');
      expect(el.classList.contains('b')).toBe(true);
      expect(el.classList.contains('c')).toBe(false);
    });

    it("reads native's classes while the element doesn't know them", () => {
      // A wrapper for a native element the element tree made, as for a
      // server render's snapshot: native has classes the wrapper never set.
      const native = makeEl();
      native.classes = ['fade', 'card'];
      const el = new LynxElement(native as unknown as ElementRef);
      el.tagName = 'view';
      expect(el.classList.contains('fade')).toBe(true);
      expect(el.classList.toggle('fade')).toBe(false);
      expect(native.classes).toEqual(['card']);
    });

    it('adds, removes and toggles classes as addClass and removeClass do', () => {
      const el = view();
      const native = el.element as unknown as FakeEl;
      el.classList.add('a', 'b');
      el.classList.remove('a');
      expect(native.classes).toEqual(['b']);
      expect(el.classList.toggle('c')).toBe(true);
      expect(el.classList.toggle('b')).toBe(false);
      expect(el.classList.toggle('c', true)).toBe(true);
      expect(el.classList.toggle('d', false)).toBe(false);
      expect(native.classes).toEqual(['c']);
    });
  });

  it('is an element node, and raw text a text node', () => {
    const el = view();
    expect(el.nodeType).toBe(1);
    el.tagName = 'raw-text';
    expect(el.nodeType).toBe(3);
  });

  it('has no Web Animations API animations', () => {
    expect(view().getAnimations()).toEqual([]);
  });

  // A server render's snapshot gives its elements native parents but no
  // runtime ones (see LynxHydrateDocument), and Lynx matches `.card > .fade`
  // by the native tree.
  it('reads an animation timing that requires an ancestor from the native tree', () => {
    (globalThis as Record<string, unknown>)['__angularLynxStyleIndex'] = {
      rules: [],
      animations: [[['fade'], [['>', ['card']]], 1, '300ms', 2000, 0, 0]],
    };
    resetStyleIndex();
    try {
      const card = view();
      card.addClass('card');
      const fade = view();
      fade.addClass('fade');
      const g = globalThis as Record<string, (...args: unknown[]) => void>;
      g['__AppendElement']!(card.element, fade.element);
      expect(fade.animationTiming('animation-duration')).toBe('300ms');
      // And once the runtime knows the parent, from it.
      const other = view();
      other.appendChild(fade);
      expect(fade.animationTiming('animation-duration')).toBeUndefined();
    } finally {
      delete (globalThis as Record<string, unknown>)['__angularLynxStyleIndex'];
      resetStyleIndex();
    }
  });
});
