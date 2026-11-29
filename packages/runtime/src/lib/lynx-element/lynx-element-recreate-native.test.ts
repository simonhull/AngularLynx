// What an element is rebuilt with where native keeps its attributes, as iOS
// and Android do (see KEEPS_ATTRIBUTES in lynx-element.ts): no copy, and the
// old native element's attributes, read back with __GetAttributes. The copy
// is kept where __GetAttributes is missing when the runtime loads, as in the
// other tests, so this file gives it one first.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { androidBlurMaterialStyle } from '../lynx-document/android-blur-material';
import type { ElementRef } from '../types/lynx';
import { LynxElement } from './lynx-element';

type FakeEl = {
  id: number;
  parent: FakeEl | null;
  children: FakeEl[];
  classes: string[];
  attrs: Record<string, unknown>;
  tag?: string;
};

const getAttributes = (n: FakeEl): Record<string, unknown> => ({ ...n.attrs });

vi.hoisted(() => {
  // Before the runtime is imported, which decides then whether to keep
  // the copy.
  (globalThis as Record<string, unknown>)['__GetAttributes'] = (n: {
    attrs: Record<string, unknown>;
  }) => ({ ...n.attrs });
});

let nextId = 1;
/** The writes native got, in order: [call, element id, ...arguments]. */
let log: unknown[][] = [];

const makeEl = (attrs: Record<string, unknown> = {}): FakeEl => ({
  id: nextId++,
  parent: null,
  children: [],
  classes: [],
  attrs,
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
  const write =
    (call: string) =>
    (n: FakeEl, ...args: unknown[]): void => {
      log.push([call, n.id, ...args]);
    };
  const g = globalThis as Record<string, unknown>;
  g['__GetAttributes'] = getAttributes;
  g['__GetElementUniqueID'] = (n: FakeEl) => n.id;
  g['__GetParent'] = (n: FakeEl) => n.parent;
  g['__FirstElement'] = (n: FakeEl) => n.children[0] ?? null;
  g['__NextElement'] = (n: FakeEl) =>
    n.parent?.children[n.parent.children.indexOf(n) + 1] ?? null;
  g['__GetTag'] = (n: FakeEl) => n.tag ?? 'view';
  g['__CreateView'] = () => makeEl();
  g['__CreateText'] = () => makeEl();
  g['__CreateImage'] = () => makeEl();
  g['__CreateElement'] = () => makeEl();
  g['__CreateRawText'] = (text: string) => makeEl({ text });
  g['__AppendElement'] = (parent: FakeEl, child: FakeEl) => {
    detach(child);
    parent.children.push(child);
    child.parent = parent;
  };
  g['__RemoveElement'] = (_parent: FakeEl, child: FakeEl) => detach(child);
  g['__AddClass'] = (n: FakeEl, name: string) => n.classes.push(name);
  g['__GetClasses'] = (n: FakeEl) => n.classes.slice();
  g['__SetClasses'] = write('__SetClasses');
  // Native lists an element's id among its attributes, as `idSelector`.
  g['__SetID'] = (n: FakeEl, id: string | null) => {
    log.push(['__SetID', n.id, id]);
    if (id == null) delete n.attrs['idSelector'];
    else n.attrs['idSelector'] = id;
  };
  g['__SetDataset'] = write('__SetDataset');
  g['__SetAttribute'] = (n: FakeEl, name: string, value: unknown) => {
    log.push(['__SetAttribute', n.id, name, value]);
    if (value == null) delete n.attrs[name];
    else n.attrs[name] = value;
  };
  g['__SetInlineStyles'] = write('__SetInlineStyles');
  g['__AddInlineStyle'] = write('__AddInlineStyle');
};

const element = (tag: string): LynxElement => {
  const el = new LynxElement({ ...makeEl(), tag } as unknown as ElementRef);
  el.tagName = tag;
  return el;
};

const native = (el: LynxElement): FakeEl => el.element as unknown as FakeEl;

/**
 * Removes `el` for good, at the flush, as #doRemove does.
 */
const removeForGood = (el: LynxElement): void => {
  el.remove();
  LynxElement.commitPendingRemovals();
};

/**
 * Counts the Maps made while `run` runs.
 *
 * @returns How many were made.
 */
const mapsMadeBy = (run: () => void): number => {
  const RealMap = Map;
  let made = 0;
  globalThis.Map = class extends RealMap<unknown, unknown> {
    constructor(entries?: Iterable<readonly [unknown, unknown]> | null) {
      super(entries);
      made++;
    }
  } as MapConstructor;
  try {
    run();
  } finally {
    globalThis.Map = RealMap;
  }
  return made;
};

describe('LynxElement rebuilt from its native attributes', () => {
  let parent: LynxElement;

  beforeEach(() => {
    vi.stubGlobal('__PROFILE__', false);
    vi.stubGlobal('SystemInfo', { platform: 'iOS' });
    installNativeFakes();
    parent = element('view');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps no copy of the attributes it writes', () => {
    const images = Array.from({ length: 100 }, () => element('image'));
    const views = Array.from({ length: 100 }, () => element('view'));

    const made = mapsMadeBy(() => {
      for (const image of images) {
        image.setAttribute('mode', 'aspectFit');
        image.setAttribute('src', 'https://example.com/a.png');
      }
      for (const view of views) {
        // A special name, which takes the long way to native.
        view.setAttribute('accessibility-traits', 'button');
      }
    });

    expect(made).toBe(0);
    expect(native(images[0]!).attrs).toEqual({
      mode: 'aspectFit',
      src: 'https://example.com/a.png',
    });
  });

  it('keeps a copy for the tags that draw from their own attributes', () => {
    const blur = element('blur-view');
    const button = element('apple-sign-in-button');

    const made = mapsMadeBy(() => {
      blur.setAttribute('blur-effect', 'glass');
      button.setAttribute('type', 'continue');
    });

    expect(made).toBe(2);
  });

  it("draws an Android blur-view's material from its attributes", () => {
    vi.stubGlobal('SystemInfo', { platform: 'Android' });
    const blur = element('blur-view');

    blur.setAttribute('blur-effect', 'glass');

    const glass = androidBlurMaterialStyle(new Map([['blur-effect', 'glass']]));
    expect(JSON.stringify(log)).toContain(JSON.stringify(glass).slice(1, -1));
  });

  it('gives a rebuilt element what its old one has, of every type', () => {
    const image = element('image');
    parent.appendChild(image);
    image.setAttribute('id', 'hero');
    image.setAttribute('mode', 'aspectFit');
    image.setAttribute('src', 'https://example.com/a.png');
    image.setAttribute('accessibility-label', 'A');
    image.setAttribute('x-number', 3);
    image.setAttribute('x-float', 1.5);
    image.setAttribute('x-bool', false);
    image.setAttribute('x-object', { a: 1, b: [1, 'x'] });
    image.setAttribute('x-empty', '');
    image.setAttribute('enable-new-animator', true);
    // Written to native without setAttribute, as a gesture's is.
    __SetAttribute(image.element, 'flatten', false);
    removeForGood(image);
    // And while it's out.
    image.setAttribute('src', 'https://example.com/b.png');
    image.setAttribute('x-number', null);
    LynxElement.commitPendingAttributeRemovals();
    const old = native(image);
    log = [];

    parent.appendChild(image);

    expect(native(image)).not.toBe(old);
    expect(native(image).attrs).toEqual({
      idSelector: 'hero',
      mode: 'aspectFit',
      src: 'https://example.com/b.png',
      'accessibility-label': 'A',
      'x-float': 1.5,
      'x-bool': false,
      'x-object': { a: 1, b: [1, 'x'] },
      'x-empty': '',
      'enable-new-animator': true,
      flatten: false,
    });
    // The id goes as an id, not as an attribute named for it.
    expect(log).toContainEqual(['__SetID', native(image).id, 'hero']);
    expect(log.filter((call) => call[2] === 'idSelector')).toEqual([]);
  });

  it('gives a rebuilt <text> the text an app wrote as its attribute', () => {
    const text = element('text');
    parent.appendChild(text);
    text.setAttribute('text', 'Hi');
    removeForGood(text);

    parent.appendChild(text);

    expect(native(text).attrs).toEqual({ text: 'Hi' });
  });

  it("writes a rebuilt <text>'s lone text once, its own way", () => {
    const text = element('text');
    parent.appendChild(text);
    text.setLoneText('Hello');
    LynxElement.commitPendingTextNormalization();
    removeForGood(text);
    log = [];

    parent.appendChild(text);
    LynxElement.commitPendingTextNormalization();

    const textWrites = log.filter(
      (call) =>
        call[0] === '__SetAttribute' &&
        call[1] === native(text).id &&
        call[2] === 'text',
    );
    expect(textWrites).toEqual([
      ['__SetAttribute', native(text).id, 'text', 'Hello'],
    ]);
  });

  it("makes a rebuilt raw-text with its text rather than its old one's", () => {
    const run = LynxElement.rawText('hi');
    parent.appendChild(run);
    // A raw-text of a view is given a native element of its own.
    expect(native(run).attrs).toEqual({ text: 'hi' });
    removeForGood(parent);
    log = [];
    const holder = element('view');

    holder.appendChild(parent);

    expect(native(run).attrs).toEqual({ text: 'hi' });
    expect(log.filter((call) => call[2] === 'text')).toEqual([]);
  });

  it("rebuilds a <text> whose run was folded into it, with the run's own element", () => {
    const text = element('text');
    parent.appendChild(text);
    const run = LynxElement.rawText('hi');
    text.appendChild(run);
    removeForGood(text);
    log = [];

    parent.appendChild(text);

    expect(native(text).attrs).toEqual({});
    expect(native(text).children).toEqual([native(run)]);
    expect(native(run).attrs).toEqual({ text: 'hi' });
  });
});
