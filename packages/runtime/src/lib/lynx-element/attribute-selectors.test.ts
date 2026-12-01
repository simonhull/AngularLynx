// cspell:ignoreRegExp /_ngattr_[A-Za-z0-9_-]+/g
// Attribute selectors: Lynx matches none, so the build plugin turns each into
// a class (its attribute-selectors.ts) and lists the conditions in the style
// index, and an element has the class while its attribute matches. The index
// is set before the first element is made, as the build prepends it to the
// main-thread script: setAttribute reads which names it lists once each.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LynxBlob } from '../network/blob';
import { createObjectURL, revokeObjectURL } from '../network/blob-urls';
import type { ElementRef } from '../types/lynx';
import {
  type AttributeSelectorEntry,
  attributeSelectorClasses,
  attributeSelectorsOf,
  matchesAttributeSelector,
  resetAttributeSelectors,
} from './attribute-selectors';
import { LynxElement } from './lynx-element';

type FakeEl = {
  id: number;
  parent: FakeEl | null;
  children: FakeEl[];
  classes: string[];
  attrs: Map<string, unknown>;
};

let nextId = 1;
/** The attribute and class calls native got, in order. */
let log: unknown[][] = [];

const makeEl = (): FakeEl => ({
  id: nextId++,
  parent: null,
  children: [],
  classes: [],
  attrs: new Map(),
});

const installNativeFakes = (): void => {
  const g = globalThis as Record<string, unknown>;
  g['__GetElementUniqueID'] = (n: FakeEl) => n.id;
  g['__GetParent'] = (n: FakeEl) => n.parent;
  g['__FirstElement'] = (n: FakeEl) => n.children[0] ?? null;
  g['__CreateView'] = () => makeEl();
  g['__AddClass'] = (n: FakeEl, name: string) => {
    log.push(['addClass', name]);
    if (!n.classes.includes(name)) n.classes.push(name);
  };
  g['__SetClasses'] = (n: FakeEl, classes: string) => {
    log.push(['setClasses', classes]);
    n.classes = classes.split(/\s+/).filter(Boolean);
  };
  g['__GetClasses'] = (n: FakeEl) => n.classes.slice();
  g['__SetAttribute'] = (n: FakeEl, name: string, value: unknown) => {
    log.push(['setAttribute', name, value]);
    if (value == null) n.attrs.delete(name);
    else n.attrs.set(name, value);
  };
  g['__SetDataset'] = (n: FakeEl, dataset: Record<string, unknown>) => {
    log.push(['setDataset', dataset]);
  };
  g['__SetInlineStyles'] = () => {};
  g['__AddInlineStyle'] = () => {};
  g['__FlushElementTree'] = () => {};
};

const INDEX: Record<string, AttributeSelectorEntry[]> = {
  disabled: [['_ngattr_disabled']],
  hidden: [['_ngattr_hidden']],
  'aria-expanded': [['_ngattr_aria-expanded_Etrue', '=', 'true']],
  'data-state': [
    ['_ngattr_data-state'],
    ['_ngattr_data-state_Eopen', '=', 'open'],
  ],
  'data-tone': [['_ngattr_data-tone_Pwarn_I', '^=', 'warn', 1]],
  src: [['_ngattr_src']],
  placeholder: [['_ngattr_placeholder']],
};

const view = (): LynxElement => {
  const el = new LynxElement(makeEl() as unknown as ElementRef);
  el.tagName = 'view';
  return el;
};

const classesOf = (el: LynxElement): string[] =>
  (el.element as unknown as FakeEl).classes;

beforeAll(() => {
  (
    globalThis as { __angularLynxStyleIndex?: unknown }
  ).__angularLynxStyleIndex = { rules: [], attributes: INDEX };
  resetAttributeSelectors();
});

afterAll(() => {
  delete (globalThis as { __angularLynxStyleIndex?: unknown })
    .__angularLynxStyleIndex;
  resetAttributeSelectors();
});

beforeEach(() => {
  nextId = 1;
  log = [];
  installNativeFakes();
});

describe('attributeSelectorsOf', () => {
  it("reads the style index's conditions by name", () => {
    expect(attributeSelectorsOf('disabled')).toEqual([['_ngattr_disabled']]);
    expect(attributeSelectorsOf('title')).toBeUndefined();
    // Only the index's own keys.
    expect(attributeSelectorsOf('constructor')).toBeUndefined();
  });
});

describe('matchesAttributeSelector', () => {
  const match = (entry: AttributeSelectorEntry, value: unknown) =>
    matchesAttributeSelector(entry, value);

  it('takes a bare attribute as there, with any value but false', () => {
    expect(match(['c'], '')).toBe(true);
    expect(match(['c'], 'x')).toBe(true);
    expect(match(['c'], true)).toBe(true);
    expect(match(['c'], 0)).toBe(true);
    expect(match(['c'], null)).toBe(false);
    expect(match(['c'], undefined)).toBe(false);
    expect(match(['c'], false)).toBe(false);
  });

  it('compares a value as a browser does for each operator', () => {
    expect(match(['c', '=', 'open'], 'open')).toBe(true);
    expect(match(['c', '=', 'open'], 'Open')).toBe(false);
    expect(match(['c', '=', 'true'], true)).toBe(true);
    expect(match(['c', '=', ''], '')).toBe(true);
    expect(match(['c', '~=', 'b'], 'a b  c')).toBe(true);
    expect(match(['c', '~=', 'b'], 'ab')).toBe(false);
    expect(match(['c', '~=', ''], '')).toBe(false);
    expect(match(['c', '~=', 'a b'], 'a b')).toBe(false);
    expect(match(['c', '|=', 'en'], 'en')).toBe(true);
    expect(match(['c', '|=', 'en'], 'en-GB')).toBe(true);
    expect(match(['c', '|=', 'en'], 'english')).toBe(false);
    expect(match(['c', '^=', 'http'], 'https://x')).toBe(true);
    expect(match(['c', '^=', ''], 'x')).toBe(false);
    expect(match(['c', '$=', '.pdf'], 'a.pdf')).toBe(true);
    expect(match(['c', '$=', ''], 'x')).toBe(false);
    expect(match(['c', '*=', 'mid'], 'amidst')).toBe(true);
    expect(match(['c', '*=', ''], 'x')).toBe(false);
  });

  it('compares in any case with the i flag', () => {
    expect(match(['c', '=', 'open', 1], 'OPEN')).toBe(true);
    expect(match(['c', '^=', 'WARN', 1], 'warning')).toBe(true);
  });

  it('folds only ASCII letters with the i flag, as CSS does', () => {
    expect(match(['c', '=', 'É', 1], 'é')).toBe(false);
    expect(match(['c', '=', 'Éa', 1], 'ÉA')).toBe(true);
    // A Unicode-aware lower-casing would fold the Kelvin sign into `k`.
    expect(match(['c', '=', 'k', 1], '\u212a')).toBe(false);
  });

  it('lists the classes of the conditions a value meets', () => {
    expect(attributeSelectorClasses(INDEX['data-state']!, 'open')).toEqual([
      '_ngattr_data-state',
      '_ngattr_data-state_Eopen',
    ]);
    expect(attributeSelectorClasses(INDEX['data-state']!, 'closed')).toEqual([
      '_ngattr_data-state',
    ]);
  });
});

describe('LynxElement.setAttribute', () => {
  it('gives the element the class while it has the attribute', () => {
    const el = view();
    el.setAttribute('disabled', '');
    expect(classesOf(el)).toEqual(['_ngattr_disabled']);
    // The attribute still reaches native, where getAttribute reads it.
    expect(log).toContainEqual(['setAttribute', 'disabled', '']);

    el.removeAttribute('disabled');
    expect(classesOf(el)).toEqual([]);
  });

  it('follows the value of an attribute selector with one', () => {
    const el = view();
    el.setAttribute('aria-expanded', 'false');
    expect(classesOf(el)).toEqual([]);
    el.setAttribute('aria-expanded', 'true');
    expect(classesOf(el)).toEqual(['_ngattr_aria-expanded_Etrue']);
    el.setAttribute('aria-expanded', 'false');
    expect(classesOf(el)).toEqual([]);
  });

  it('gives each condition a data-* attribute meets, and keeps its dataset', () => {
    const el = view();
    el.setAttribute('data-state', 'open');
    expect(classesOf(el)).toEqual([
      '_ngattr_data-state',
      '_ngattr_data-state_Eopen',
    ]);
    expect(log).toContainEqual(['setDataset', { state: 'open' }]);
    el.setAttribute('data-state', 'closed');
    expect(classesOf(el)).toEqual(['_ngattr_data-state']);
    el.setAttribute('data-tone', 'WARNING');
    expect(classesOf(el)).toEqual([
      '_ngattr_data-state',
      '_ngattr_data-tone_Pwarn_I',
    ]);
  });

  it('matches `hidden`, which hides the element too', () => {
    const el = view();
    el.setAttribute('hidden', '');
    expect(classesOf(el)).toEqual(['_ngattr_hidden']);
    el.setAttribute('hidden', false);
    expect(classesOf(el)).toEqual([]);
  });

  it('keeps the classes when Angular writes the whole class string', () => {
    const el = view();
    el.setAttribute('disabled', '');
    el.setAttribute('class', 'btn primary');
    expect(classesOf(el)).toEqual(['btn', 'primary', '_ngattr_disabled']);
    el.removeAttribute('disabled');
    expect(classesOf(el)).toEqual(['btn', 'primary']);
  });

  it("still gives an <image> an object URL's Blob when a selector names `src`", () => {
    const url = createObjectURL(
      new LynxBlob([new Uint8Array([0xff, 0xd8])], { type: 'image/jpeg' }),
    );
    const el = view();
    el.tagName = 'image';
    el.setAttribute('src', url);
    revokeObjectURL(url);
    expect(log).toContainEqual([
      'setAttribute',
      'src',
      'data:image/jpeg;base64,/9g=',
    ]);
    expect(classesOf(el)).toEqual(['_ngattr_src']);

    // Its placeholder too, and only an <image>'s, and only an object URL.
    const placeholder = createObjectURL(
      new LynxBlob([new Uint8Array([0xff, 0xd8])], { type: 'image/jpeg' }),
    );
    el.setAttribute('placeholder', placeholder);
    el.setAttribute('src', 'https://example.com/a.png');
    el.setAttribute('src', 'blob:lynx/unknown');
    const other = view();
    other.setAttribute('src', placeholder);
    revokeObjectURL(placeholder);
    expect(log.filter(([call]) => call === 'setAttribute').slice(1)).toEqual([
      ['setAttribute', 'placeholder', 'data:image/jpeg;base64,/9g='],
      ['setAttribute', 'src', 'https://example.com/a.png'],
      ['setAttribute', 'src', 'blob:lynx/unknown'],
      ['setAttribute', 'src', placeholder],
    ]);
  });

  it('takes a class off an element whose wrapper never gave it, as a static block’s', () => {
    // A static block builds its elements with their classes and no wrapper;
    // querySelector() later makes one, which doesn't know native's classes.
    const native = makeEl();
    native.classes = ['box', '_ngattr_aria-expanded_Etrue'];
    const el = new LynxElement(native as unknown as ElementRef);
    el.tagName = 'view';
    el.setAttribute('aria-expanded', 'false');
    expect(native.classes).toEqual(['box']);
    el.setAttribute('aria-expanded', 'true');
    expect(native.classes).toEqual(['box', '_ngattr_aria-expanded_Etrue']);
  });

  it('takes every class of a removed attribute off such an element, and leaves its others', () => {
    // Taking the first off reads native's list, after which the wrapper
    // knows it: the second is in that list, not in its scope classes.
    const native = makeEl();
    native.classes = [
      'box',
      '_ngattr_data-state',
      '_ngattr_data-state_Eopen',
      'card',
    ];
    const el = new LynxElement(native as unknown as ElementRef);
    el.tagName = 'view';
    el.removeAttribute('data-state');
    expect(native.classes).toEqual(['box', 'card']);
  });

  it('takes off a selector’s class the element has from elsewhere, once its attribute stops matching', () => {
    const el = view();
    el.markNew();
    el.addClass('box');
    el.addClass('_ngattr_data-state_Eopen');
    el.setAttribute('data-state', 'closed');
    expect(classesOf(el)).toEqual(['box', '_ngattr_data-state']);
  });

  it('adds no class for an attribute no selector names', () => {
    const el = view();
    el.setAttribute('mode', 'aspectFill');
    el.setAttribute('data-index', '3');
    el.setAttribute('aria-label', 'Close');
    expect(classesOf(el)).toEqual([]);
    expect(log.filter(([call]) => call === 'addClass')).toEqual([]);
  });
});
