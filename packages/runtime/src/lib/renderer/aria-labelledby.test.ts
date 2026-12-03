// @vitest-environment jsdom
//
// aria-labelledby: an element's label is the text of the elements its
// aria-labelledby names, which the renderer keeps current at the end of each
// cycle (see LynxElement.commitPendingLabels). Drives the REAL main-thread
// renderer against loose-text.test.ts's fake of the native tree, with Lynx's
// __QuerySelector for ids, so Angular's own creates, updates and removals
// reach it as they do on a device.
import '@angular/compiler';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import {
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  Directive,
  ElementRef,
  inject,
  Injector,
  provideZonelessChangeDetection,
  RendererFactory2,
  runInInjectionContext,
  signal,
  ViewEncapsulation,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  BrowserTestingModule,
  platformBrowserTesting,
} from '@angular/platform-browser/testing';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { LynxDocument } from '../lynx-document';
import { setPageElementRef } from '../lynx-document/page-ref';
import {
  LynxElement,
  markLabelTargetsMoved,
  markTreeFlushed,
  needsTreeFlush,
  processPendingAttributeRemovals,
  processPendingLabels,
  processPendingRemovals,
  setBoundListItem,
  settleAfterListItems,
} from '../lynx-element';
import {
  ENGLISH_ACCESSIBILITY_WORDS,
  setAccessibilityWords,
} from '../lynx-element/aria-words';
import { bindListItemElement } from '../lynx-element/lynx-element';
import {
  bindListItem,
  markFirstRenderComplete,
  setInsideChangeDetection,
} from '../lynx-render-lifecycle';
import { LynxHydrateDocument } from '../ssr/hydrate-document';
import type { FakeNativeGlobal } from '../testing/fake-native-global';
import { LynxRendererFactory2 } from './lynx-renderer-factory2';
import { LYNX_DOCUMENT } from './token';

type FakeEl = {
  id: number;
  tag: string;
  parent: FakeEl | null;
  children: FakeEl[];
  text?: string;
  attrs: Map<string, unknown>;
  classes: Set<string>;
  hasPaintingNode: boolean;
};

let nextId = 1;
let pageRoot: FakeEl;
const pendingRemovedSinceFlush = new Set<FakeEl>();

const makeEl = (tag: string, text?: string): FakeEl => ({
  id: nextId++,
  tag,
  parent: null,
  children: [],
  text,
  attrs: new Map(),
  classes: new Set(),
  hasPaintingNode: true,
});

const detach = (child: FakeEl): void => {
  const p = child.parent;
  if (!p) return;
  const i = p.children.indexOf(child);
  if (i >= 0) p.children.splice(i, 1);
  child.parent = null;
};

const installNativeFakes = (): void => {
  nextId = 1;
  pageRoot = makeEl('page');
  pendingRemovedSinceFlush.clear();

  const g = globalThis as unknown as FakeNativeGlobal<FakeEl>;

  g.__CreatePage = () => pageRoot;
  g.__CreateView = () => makeEl('view');
  g.__CreateText = () => makeEl('text');
  g.__CreateScrollView = () => makeEl('scroll-view');
  g.__CreateImage = () => makeEl('image');
  g.__CreateRawText = (text: string) => makeEl('raw-text', text);
  g.__CreateElement = (tag: string) => makeEl(tag);
  g.__CreateWrapperElement = () => makeEl('wrapper');

  g.__GetElementUniqueID = (n: FakeEl) => n.id;
  g.__GetTag = (n: FakeEl) => n.tag;

  g.__AppendElement = (parent: FakeEl, child: FakeEl) => {
    detach(child);
    parent.children.push(child);
    child.parent = parent;
    pendingRemovedSinceFlush.delete(child);
    return child;
  };
  g.__InsertElementBefore = (parent: FakeEl, child: FakeEl, ref: FakeEl) => {
    detach(child);
    const i = parent.children.indexOf(ref);
    parent.children.splice(i < 0 ? parent.children.length : i, 0, child);
    child.parent = parent;
    pendingRemovedSinceFlush.delete(child);
    return child;
  };
  g.__RemoveElement = (parent: FakeEl, child: FakeEl) => {
    const i = parent.children.indexOf(child);
    if (i >= 0) parent.children.splice(i, 1);
    child.parent = null;
    pendingRemovedSinceFlush.add(child);
    return child;
  };

  g.__GetParent = (n: FakeEl) => n.parent ?? null;
  g.__GetChildren = (n: FakeEl) => n.children.slice();
  g.__FirstElement = (n: FakeEl) => n.children[0] ?? null;
  g.__LastElement = (n: FakeEl) => n.children[n.children.length - 1] ?? null;
  g.__NextElement = (n: FakeEl) => {
    const p = n.parent;
    if (!p) return null;
    const i = p.children.indexOf(n);
    return p.children[i + 1] ?? null;
  };

  g.__SetClasses = (n: FakeEl, s: string | undefined) => {
    n.classes = new Set((s ?? '').split(/\s+/).filter(Boolean));
  };
  g.__GetClasses = (n: FakeEl) => [...n.classes];
  g.__AddClass = (n: FakeEl, name: string) => n.classes.add(name);
  g.__SetAttribute = (n: FakeEl, name: string, value: unknown) =>
    n.attrs.set(name, value);
  g.__GetAttributeByName = (n: FakeEl, name: string) => n.attrs.get(name);
  g.__SetID = (n: FakeEl, id: string) => n.attrs.set('id', id);
  g.__SetDataset = () => {};
  // Records display, so shape() can leave out Angular's comment anchors,
  // which are views with display: none (see createCommentElement).
  g.__AddInlineStyle = (n: FakeEl, key: string, value: unknown) => {
    if (key === 'display') n.attrs.set('display', value);
  };
  // Records the whole inline style, so a test can see a hidden element.
  g.__SetInlineStyles = (n: FakeEl, value: unknown) => {
    n.attrs.set('style', value);
  };
  g.__AddEvent = () => {};
  g.__FlushElementTree = () => {
    const killSubtree = (n: FakeEl): void => {
      n.hasPaintingNode = false;
      for (const c of n.children) killSubtree(c);
    };
    for (const node of pendingRemovedSinceFlush) killSubtree(node);
    pendingRemovedSinceFlush.clear();
  };
  g.__ElementAnimate = () => {};
  // `#id` among the elements under `root`, as Lynx's __QuerySelector finds
  // an id selector.
  (g as unknown as { __QuerySelector: unknown }).__QuerySelector = (
    root: FakeEl,
    selector: string,
  ) => {
    const walk = (n: FakeEl): FakeEl | null => {
      for (const c of n.children) {
        if (`#${String(c.attrs.get('id'))}` === selector) return c;
        const found = walk(c);
        if (found) return found;
      }
      return null;
    };
    return walk(root);
  };

  setPageElementRef(pageRoot as unknown as never);
};

const flush = (): Promise<void> =>
  new Promise<void>((resolve) => setTimeout(resolve));

/**
 * The fake native element with `role`, under the page.
 */
const byRole = (role: string): FakeEl => {
  const walk = (n: FakeEl): FakeEl | undefined => {
    for (const c of n.children) {
      if (c.attrs.get('role') === role) return c;
      const found = walk(c);
      if (found) return found;
    }
    return undefined;
  };
  const found = walk(pageRoot);
  if (!found) throw new Error(`no element with role ${role}`);
  return found;
};

/**
 * The label a screen reader reads for the element with `role`: a removed
 * attribute is written as null.
 */
const labelOf = (role: string): unknown =>
  byRole(role).attrs.get('accessibility-label') ?? undefined;

@Component({
  selector: 'labeled-host',
  encapsulation: ViewEncapsulation.None,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <text id="title">{{ title() }}</text>
    <view id="hint"><text>Tap to</text><text>edit</text></view>
    <text id="named" aria-label="Own name">Ignored</text>
    <text id="runs">Hello <text>world</text></text>
    @if (later()) {
      <text id="later">Later</text>
    }
    <view role="dialog" [attr.aria-labelledby]="ids()"></view>
    <view role="button" aria-label="Close" aria-labelledby="title"></view>
    <view role="link" aria-label="Back" aria-labelledby="missing"></view>
    @if (showLabeled()) {
      <view role="group" aria-labelledby="title"></view>
    }
  `,
})
class LabeledHost {
  readonly title = signal('Settings');
  readonly ids = signal<string | null>('title');
  readonly later = signal(false);
  readonly showLabeled = signal(true);
}

describe('aria-labelledby', () => {
  let fixture: ReturnType<typeof TestBed.createComponent<LabeledHost>>;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    vi.stubGlobal('__MAIN_THREAD__', true);
    installNativeFakes();
    markFirstRenderComplete();
    const doc = new LynxDocument();
    // The page the ids are looked up under (see LynxElement.usePage).
    doc.createRootElement();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: LYNX_DOCUMENT, useValue: doc },
        LynxRendererFactory2,
        { provide: RendererFactory2, useExisting: LynxRendererFactory2 },
      ],
    });
    fixture = TestBed.createComponent(LabeledHost);
    fixture.detectChanges();
  });

  it('labels the element with the text of the element it names', () => {
    expect(labelOf('dialog')).toBe('Settings');
  });

  it('follows the text as it changes', async () => {
    fixture.componentInstance.title.set('Privacy');
    fixture.detectChanges();
    await flush();

    expect(labelOf('dialog')).toBe('Privacy');
  });

  it('follows the attribute, joining the texts of the ids in turn', async () => {
    fixture.componentInstance.ids.set('hint missing title');
    fixture.detectChanges();
    await flush();
    expect(labelOf('dialog')).toBe('Tap to edit Settings');

    fixture.componentInstance.ids.set('named runs');
    fixture.detectChanges();
    await flush();
    expect(labelOf('dialog')).toBe('Own name Hello world');
  });

  it('finds an element that appears after the attribute', async () => {
    fixture.componentInstance.ids.set('later');
    fixture.detectChanges();
    await flush();
    expect(labelOf('dialog')).toBeUndefined();

    fixture.componentInstance.later.set(true);
    fixture.detectChanges();
    await flush();
    expect(labelOf('dialog')).toBe('Later');

    fixture.componentInstance.later.set(false);
    fixture.detectChanges();
    await flush();
    expect(labelOf('dialog')).toBeUndefined();
  });

  it('takes the label away with the attribute', async () => {
    fixture.componentInstance.ids.set(null);
    fixture.detectChanges();
    await flush();

    expect(labelOf('dialog')).toBeUndefined();
  });

  it('comes before an aria-label, as on the web, which it leaves when it names no text', () => {
    expect(labelOf('button')).toBe('Settings');
    expect(labelOf('link')).toBe('Back');
  });

  it('reads nothing for a removed element, and again when one is put back', async () => {
    fixture.componentInstance.showLabeled.set(false);
    fixture.detectChanges();
    await flush();
    fixture.componentInstance.title.set('Account');
    fixture.detectChanges();
    await flush();

    fixture.componentInstance.showLabeled.set(true);
    fixture.detectChanges();
    await flush();
    expect(labelOf('group')).toBe('Account');
  });

  it('changes nothing when nothing it names changed', () => {
    const calls = vi.fn();
    const set = (globalThis as unknown as FakeNativeGlobal<FakeEl>)
      .__SetAttribute;
    (globalThis as unknown as FakeNativeGlobal<FakeEl>).__SetAttribute = (
      n,
      name,
      value,
    ) => {
      if (name === 'accessibility-label') calls();
      set(n, name, value);
    };
    processPendingLabels();
    fixture.detectChanges();

    expect(calls).not.toHaveBeenCalled();
  });
});

@Component({
  selector: 'hydrated-host',
  encapsulation: ViewEncapsulation.None,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <text id="title">Settings</text>
    <view role="button" aria-labelledby="title"></view>
  `,
})
class HydratedHost {}

// A server render's snapshot: the elements Angular asks for are the
// snapshot's own, already in the tree (see LynxHydrateDocument).
describe('aria-labelledby, hydrated from a server render', () => {
  beforeAll(() => {
    TestBed.resetTestEnvironment();
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete (globalThis as { __LYNX_IS_HYDRATING__?: boolean })
      .__LYNX_IS_HYDRATING__;
  });

  /**
   * Renders HydratedHost on the server, then hydrates it from the server
   * render's snapshot, with Angular asking for the snapshot's elements, and
   * with the hydrating flag set when `hydrating` is, as ssrHydrate sets it.
   */
  const hydrate = (hydrating: boolean): void => {
    vi.stubGlobal('__MAIN_THREAD__', true);
    installNativeFakes();
    markFirstRenderComplete();
    // The server render, with the elements made in the order Angular asked.
    const server = new LynxDocument();
    server.createRootElement();
    const made: FakeEl[] = [];
    for (const name of [
      'createElement',
      'createText',
      'createComment',
    ] as const) {
      const original = server[name].bind(server) as (
        ...args: unknown[]
      ) => LynxElement;
      vi.spyOn(server, name).mockImplementation(((...args: unknown[]) => {
        const el = original(...args);
        made.push(el.element as unknown as FakeEl);
        return el;
      }) as never);
    }
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: LYNX_DOCUMENT, useValue: server },
        LynxRendererFactory2,
        { provide: RendererFactory2, useExisting: LynxRendererFactory2 },
      ],
    });
    TestBed.createComponent(HydratedHost).detectChanges();
    const copies = new Map<FakeEl, FakeEl>();
    const copy = (n: FakeEl): FakeEl => {
      const c = makeEl(n.tag, n.text);
      c.attrs = new Map(n.attrs);
      c.classes = new Set(n.classes);
      copies.set(n, c);
      for (const child of n.children) {
        const cc = copy(child);
        cc.parent = c;
        c.children.push(cc);
      }
      return c;
    };
    const page = copy(pageRoot);
    /**
     * Takes out the labels the server render wrote, so what's read after is
     * what the hydrated app resolves.
     */
    const visit = (n: FakeEl): void => {
      n.attrs.delete('accessibility-label');
      n.children.forEach(visit);
    };
    visit(page);
    const queue = made.map((n) => copies.get(n)!);
    // The server render's tree is gone on the device.
    pageRoot.children = [];
    pageRoot = page;
    setPageElementRef(page as never);

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: LYNX_DOCUMENT,
          useValue: new LynxHydrateDocument(page as never, queue as never),
        },
        LynxRendererFactory2,
        { provide: RendererFactory2, useExisting: LynxRendererFactory2 },
      ],
    });
    if (hydrating) {
      vi.stubGlobal('__ENABLE_SSR__', true);
      (
        globalThis as { __LYNX_IS_HYDRATING__?: boolean }
      ).__LYNX_IS_HYDRATING__ = true;
    }
    TestBed.createComponent(HydratedHost).detectChanges();
  };

  it("labels the element with the snapshot's text", async () => {
    hydrate(false);
    await flush();

    expect(labelOf('button')).toBe('Settings');
  });

  it('labels the element in the cycle that hydrates it', () => {
    hydrate(true);

    expect(labelOf('button')).toBe('Settings');
  });
});

describe('aria-labelledby, element by element', () => {
  let doc: LynxDocument;
  let page: LynxElement;

  /**
   * The fake native element a wrapper drives.
   */
  const native = (el: LynxElement): FakeEl => el.element as unknown as FakeEl;

  /**
   * A `<view role="dialog">` on the page, labeled by `ids`.
   */
  const labeled = (ids: string): LynxElement => {
    const dialog = doc.createElement('view');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-labelledby', ids);
    page.appendChild(dialog);
    return dialog;
  };

  /**
   * An element on the page with `id`.
   */
  const withId = (tag: string, id: string): LynxElement => {
    const element = doc.createElement(tag);
    element.setAttribute('id', id);
    page.appendChild(element);
    return element;
  };

  beforeEach(() => {
    vi.stubGlobal('__MAIN_THREAD__', true);
    installNativeFakes();
    doc = new LynxDocument();
    page = doc.createRootElement();
  });

  it("reads a <text>'s lone text, which has no run", () => {
    withId('text', 'title').setLoneText('Lone');
    const dialog = labeled('title');
    processPendingLabels();

    expect(native(dialog).attrs.get('accessibility-label')).toBe('Lone');
  });

  it("reads a childless <text>'s text attribute", () => {
    withId('text', 'title').setAttribute('text', 'Settings');
    const dialog = labeled('title');
    processPendingLabels();

    expect(native(dialog).attrs.get('accessibility-label')).toBe('Settings');
  });

  it('reads an empty <text> as no text', () => {
    withId('text', 'empty');
    const dialog = labeled('empty');
    processPendingLabels();

    expect(native(dialog).attrs.get('accessibility-label') ?? null).toBeNull();
  });

  it("reads a <text>'s runs, not its text attribute, once it has them", () => {
    const title = withId('text', 'title');
    title.setAttribute('text', 'Attribute');
    title.appendChild(doc.createText('Run'));
    const dialog = labeled('title');
    processPendingLabels();

    expect(native(dialog).attrs.get('accessibility-label')).toBe('Run');
  });

  it("reads a static block's texts, which have no wrappers", () => {
    withId('view', 'block').setStaticBlock(
      [
        ['text', '', '', [], ['Static', ['text', '', '', [], [' text']]]],
        'more',
      ],
      '',
      false,
    );
    const dialog = labeled('block');
    processPendingLabels();

    expect(native(dialog).attrs.get('accessibility-label')).toBe(
      'Static text more',
    );
  });

  it("reads a static block's childless <text> by its text attribute", () => {
    withId('view', 'block').setStaticBlock(
      [
        ['text', '', '', ['text', 'Settings'], []],
        ['text', '', '', ['class', 'text'], []],
        ['text', '', '', ['text', 'Ignored'], ['Run']],
      ],
      '',
      false,
    );
    const dialog = labeled('block');
    processPendingLabels();

    expect(native(dialog).attrs.get('accessibility-label')).toBe(
      'Settings Run',
    );
  });

  it('reads a run whose text was taken away as no text', () => {
    const title = withId('text', 'emptied');
    const run = doc.createText('Gone');
    title.appendChild(run);
    run.setAttribute('text', null);
    const dialog = labeled('emptied');
    processPendingLabels();

    expect(native(dialog).attrs.get('accessibility-label') ?? null).toBeNull();
  });

  it("reads an image's alt", () => {
    withId('image', 'photo').setAttribute('alt', 'A harbor');
    const dialog = labeled('photo');
    processPendingLabels();

    expect(native(dialog).attrs.get('accessibility-label')).toBe('A harbor');
  });

  it("reads a descendant's aria-label or alt in place of its content", () => {
    const title = withId('view', 'title');
    const icon = doc.createElement('image');
    icon.setAttribute('alt', 'Gear');
    title.appendChild(icon);
    const named = doc.createElement('text');
    named.setAttribute('aria-label', 'Settings');
    named.appendChild(doc.createText('Ignored'));
    title.appendChild(named);
    const plain = doc.createElement('text');
    plain.appendChild(doc.createText('page'));
    title.appendChild(plain);
    const dialog = labeled('title');
    processPendingLabels();

    expect(native(dialog).attrs.get('accessibility-label')).toBe(
      'Gear Settings page',
    );
  });

  it('reads the text in place of a blank aria-label', () => {
    const empty = withId('text', 'empty');
    empty.setAttribute('aria-label', '');
    empty.appendChild(doc.createText('Settings'));
    const blank = withId('text', 'blank');
    blank.setAttribute('aria-label', '  ');
    blank.appendChild(doc.createText('page'));
    const dialog = labeled('empty blank');
    processPendingLabels();

    expect(native(dialog).attrs.get('accessibility-label')).toBe(
      'Settings page',
    );
  });

  it("reads an image's empty alt as no text", () => {
    const title = withId('view', 'title');
    const icon = doc.createElement('image');
    icon.setAttribute('alt', '');
    title.appendChild(icon);
    const text = doc.createElement('text');
    text.appendChild(doc.createText('Settings'));
    title.appendChild(text);
    const dialog = labeled('title');
    processPendingLabels();

    expect(native(dialog).attrs.get('accessibility-label')).toBe('Settings');
  });

  it('skips each aria-hidden descendant on its own', () => {
    const title = withId('view', 'title');
    const shown = doc.createElement('text');
    shown.appendChild(doc.createText('Settings'));
    title.appendChild(shown);
    const hidden = doc.createElement('text');
    hidden.setAttribute('aria-hidden', 'true');
    hidden.appendChild(doc.createText('Debug'));
    title.appendChild(hidden);
    const unhidden = doc.createElement('text');
    unhidden.setAttribute('aria-hidden', 'false');
    unhidden.appendChild(doc.createText('page'));
    title.appendChild(unhidden);
    const dialog = labeled('title');
    processPendingLabels();

    expect(native(dialog).attrs.get('accessibility-label')).toBe(
      'Settings page',
    );
  });

  it('reads a hidden element an id names, and the hidden ones inside it', () => {
    const title = withId('view', 'title');
    title.setAttribute('aria-hidden', 'true');
    const text = doc.createElement('text');
    text.appendChild(doc.createText('Settings'));
    title.appendChild(text);
    const inner = doc.createElement('text');
    inner.setAttribute('aria-hidden', 'true');
    inner.appendChild(doc.createText('Debug'));
    title.appendChild(inner);
    const dialog = labeled('title');
    processPendingLabels();

    expect(native(dialog).attrs.get('accessibility-label')).toBe(
      'Settings Debug',
    );
  });

  it("reads a descendant's own text, not the ids its aria-labelledby names", () => {
    withId('text', 'other').appendChild(doc.createText('Other'));
    const title = withId('view', 'title');
    const inner = doc.createElement('text');
    inner.setAttribute('aria-labelledby', 'other');
    inner.appendChild(doc.createText('Inner'));
    title.appendChild(inner);
    const dialog = labeled('title');
    processPendingLabels();

    expect(native(dialog).attrs.get('accessibility-label')).toBe('Inner');
  });

  it("leaves a flush for a label outside a list item that the item's binding changed", () => {
    const item = doc.createElement('list-item');
    page.appendChild(item);
    const title = doc.createElement('text');
    title.setAttribute('id', 'title');
    title.setLoneText('Old');
    item.appendChild(title);
    const dialog = labeled('title');
    processPendingLabels();
    markTreeFlushed();

    // componentAtIndex rebinding the item: its cycle changes the text, and
    // its end() reads the label, which is on the page, outside the item.
    bindListItemElement(() => {
      setBoundListItem(item);
      setInsideChangeDetection(true);
      title.setLoneText('New');
      processPendingLabels();
      setInsideChangeDetection(false);
    });
    settleAfterListItems();

    expect(native(dialog).attrs.get('accessibility-label')).toBe('New');
    // The item's flush doesn't commit it: the next cycle or event flushes.
    expect(needsTreeFlush()).toBe(true);
  });

  it('skips an id Lynx can’t find, and an element with no wrapper', () => {
    const bare = makeEl('text');
    // An id no wrapper was registered under, in this test or an earlier one.
    bare.id = 1e9;
    bare.attrs.set('id', 'bare');
    pageRoot.children.push(bare);
    bare.parent = pageRoot;
    const dialog = labeled('a.b  bare');
    processPendingLabels();

    expect(native(dialog).attrs.get('accessibility-label') ?? null).toBeNull();
  });

  it('drops an element that was collected', () => {
    /**
     * A WeakRef whose element has gone, as a collected one's has.
     */
    class Collected {
      deref(): undefined {
        return undefined;
      }
    }
    const query = vi.fn(() => null);
    vi.stubGlobal('__QuerySelector', query);
    vi.stubGlobal('WeakRef', Collected);
    try {
      labeled('gone');
      processPendingLabels();
      processPendingLabels();
      expect(query).not.toHaveBeenCalledWith(expect.anything(), '#gone', {});
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

// A label is read again only when a cycle may have changed it: something it
// was read from, or which elements its ids find (see LynxElement's
// #staleLabels). The rest keep the label they have, without a lookup.
describe('aria-labelledby, reading only the labels that may have changed', () => {
  let doc: LynxDocument;
  let page: LynxElement;
  let lookups: string[];

  /**
   * The fake native element a wrapper drives.
   */
  const native = (el: LynxElement): FakeEl => el.element as unknown as FakeEl;

  /**
   * The label a screen reader reads for `el`.
   */
  const labelOf = (el: LynxElement): unknown =>
    native(el).attrs.get('accessibility-label') ?? null;

  /**
   * A `<view role="dialog">` on the page, labeled by `ids`.
   */
  const labeled = (ids: string): LynxElement => {
    const dialog = doc.createElement('view');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-labelledby', ids);
    page.appendChild(dialog);
    return dialog;
  };

  /**
   * A `<text>` in `parent` with a run of `value`, and the run.
   */
  const textIn = (parent: LynxElement, value: string): LynxElement => {
    const text = doc.createElement('text');
    const run = doc.createText(value);
    text.appendChild(run);
    parent.appendChild(text);
    return run;
  };

  /**
   * A `<view>` on the page with `id`.
   */
  const viewWithId = (id: string): LynxElement => {
    const view = doc.createElement('view');
    view.setAttribute('id', id);
    page.appendChild(view);
    return view;
  };

  beforeEach(() => {
    vi.stubGlobal('__MAIN_THREAD__', true);
    installNativeFakes();
    doc = new LynxDocument();
    page = doc.createRootElement();
    lookups = [];
    const g = globalThis as unknown as { __QuerySelector: Function };
    const query = g.__QuerySelector;
    g.__QuerySelector = (root: FakeEl, selector: string) => {
      lookups.push(selector);
      return query(root, selector);
    };
  });

  it('reads no label again when nothing it was read from changed', () => {
    const title = viewWithId('title');
    textIn(title, 'Settings');
    const row = textIn(page, 'Row 1');
    const dialog = labeled('title');
    processPendingLabels();
    expect(labelOf(dialog)).toBe('Settings');
    lookups = [];

    row.setAttribute('text', 'Row 2');
    processPendingLabels();
    processPendingLabels();

    expect(lookups).toEqual([]);
    expect(labelOf(dialog)).toBe('Settings');
  });

  it('reads it again when text deep in an element it names changes', () => {
    const title = viewWithId('title');
    const inner = doc.createElement('view');
    title.appendChild(inner);
    const run = textIn(inner, 'Settings');
    const dialog = labeled('title');
    processPendingLabels();

    run.setAttribute('text', 'Privacy');
    processPendingLabels();

    expect(labelOf(dialog)).toBe('Privacy');
  });

  it('reads it again when an element goes in or out of one it names', () => {
    const title = viewWithId('title');
    textIn(title, 'Settings');
    const dialog = labeled('title');
    processPendingLabels();

    const more = doc.createElement('text');
    more.appendChild(doc.createText('page'));
    title.appendChild(more);
    processPendingLabels();
    expect(labelOf(dialog)).toBe('Settings page');

    more.remove();
    processPendingRemovals();
    processPendingLabels();
    expect(labelOf(dialog)).toBe('Settings');
  });

  it('reads it again when an element moves out of one it names', () => {
    const title = viewWithId('title');
    textIn(title, 'Settings');
    const more = doc.createElement('view');
    textIn(more, 'page');
    title.appendChild(more);
    const elsewhere = doc.createElement('view');
    page.appendChild(elsewhere);
    const dialog = labeled('title');
    processPendingLabels();
    expect(labelOf(dialog)).toBe('Settings page');

    elsewhere.appendChild(more);
    processPendingLabels();

    expect(labelOf(dialog)).toBe('Settings');
  });

  it('reads it again when a lone text or a static block changes', () => {
    const lone = doc.createElement('text');
    lone.setAttribute('id', 'lone');
    page.appendChild(lone);
    lone.setLoneText('Old');
    const block = viewWithId('block');
    const dialog = labeled('lone block');
    processPendingLabels();
    expect(labelOf(dialog)).toBe('Old');

    lone.setLoneText('New');
    block.setStaticBlock(['Static'], '', false);
    processPendingLabels();

    expect(labelOf(dialog)).toBe('New Static');
  });

  it('reads it again when a descendant is shown or given an aria-label', () => {
    const title = viewWithId('title');
    textIn(title, 'Settings');
    const hidden = doc.createElement('text');
    hidden.setAttribute('aria-hidden', 'true');
    hidden.appendChild(doc.createText('Debug'));
    title.appendChild(hidden);
    const dialog = labeled('title');
    processPendingLabels();
    expect(labelOf(dialog)).toBe('Settings');

    hidden.setAttribute('aria-hidden', null);
    processPendingLabels();
    expect(labelOf(dialog)).toBe('Settings Debug');

    title.setAttribute('aria-label', 'Preferences');
    processPendingLabels();
    expect(labelOf(dialog)).toBe('Preferences');
  });

  it('follows an id that moves to another element', () => {
    const first = viewWithId('title');
    textIn(first, 'First');
    const second = doc.createElement('view');
    page.appendChild(second);
    textIn(second, 'Second');
    const dialog = labeled('title');
    processPendingLabels();
    expect(labelOf(dialog)).toBe('First');

    first.setAttribute('id', 'other');
    second.setAttribute('id', 'title');
    processPendingLabels();

    expect(labelOf(dialog)).toBe('Second');
  });

  it('reads a removed element’s label when it’s put back, if its text changed meanwhile', () => {
    const title = viewWithId('title');
    const run = textIn(title, 'Settings');
    const dialog = labeled('title');
    processPendingLabels();

    dialog.remove();
    processPendingRemovals();
    run.setAttribute('text', 'Privacy');
    processPendingLabels();
    page.appendChild(dialog);
    processPendingLabels();

    expect(labelOf(dialog)).toBe('Privacy');
  });

  it('looks the ids up again once a list’s items may have changed', () => {
    const title = doc.createElement('text');
    title.setAttribute('id', 'title');
    title.setLoneText('Item');
    const dialog = labeled('title');
    processPendingLabels();
    expect(labelOf(dialog)).toBeNull();

    // A list puts an item's element in the native list itself, not through
    // its wrapper (see create-list-element.ts).
    pageRoot.children.push(native(title));
    native(title).parent = pageRoot;
    processPendingLabels();
    expect(labelOf(dialog)).toBeNull();

    markLabelTargetsMoved();
    processPendingLabels();
    expect(labelOf(dialog)).toBe('Item');
  });

  it('looks the ids up again once native lets go of a list’s item, and shows it again', () => {
    type Enqueue = (list: FakeEl, listId: number, sign: number) => void;
    type Show = (
      list: FakeEl,
      listId: number,
      index: number,
      opId: number,
    ) => number | undefined;
    let show: Show | undefined;
    let enqueue: Enqueue | undefined;
    vi.stubGlobal(
      '__CreateList',
      (_page: number, atIndex: Show, letGo: Enqueue) => {
        show = atIndex;
        enqueue = letGo;
        return makeEl('list');
      },
    );
    vi.stubGlobal('__UpdateListCallbacks', () => {});
    markFirstRenderComplete();
    const list = doc.createElement('list');
    page.appendChild(list);
    const item = doc.createElement('list-item');
    const title = doc.createElement('text');
    title.setAttribute('id', 'title');
    title.setLoneText('Item');
    item.appendChild(title);
    list.appendChild(item);
    const dialog = labeled('title');
    (list as unknown as { _processUpdate(): boolean })._processUpdate();
    const sign = show!(native(list), 1, 0, 1);
    processPendingLabels();
    expect(labelOf(dialog)).toBe('Item');

    // Native recycles the item that scrolled away, and its element leaves
    // the page.
    enqueue!(native(list), 1, sign!);
    detach(native(item));
    processPendingLabels();
    processPendingAttributeRemovals();
    expect(labelOf(dialog)).toBeNull();

    // Native asks for it again, and puts the element it kept back itself.
    native(list).children.push(native(item));
    native(item).parent = native(list);
    show!(native(list), 1, 0, 2);
    processPendingLabels();
    expect(labelOf(dialog)).toBe('Item');
  });

  it('looks the ids up again once an element with no JS parent is removed', () => {
    // A wrapper for an element already in the tree, as LynxHydrateDocument
    // makes for a server render's: no runtime insert put it in its parent.
    const box = makeEl('view');
    box.attrs.set('id', 'box');
    pageRoot.children.push(box);
    box.parent = pageRoot;
    const hydrated = new LynxElement(box as never);
    hydrated.setAttribute('aria-label', 'Box');
    const dialog = labeled('box');
    processPendingLabels();
    expect(labelOf(dialog)).toBe('Box');

    hydrated.remove();
    processPendingRemovals();
    processPendingLabels();
    processPendingAttributeRemovals();

    expect(labelOf(dialog)).toBeNull();
  });

  /**
   * Makes the page's lookup of `selector` throw the next time it's asked.
   */
  const failNextLookupOf = (selector: string): void => {
    const g = globalThis as unknown as { __QuerySelector: Function };
    const query = g.__QuerySelector;
    g.__QuerySelector = (root: FakeEl, asked: string) => {
      if (asked !== selector) return query(root, asked);
      g.__QuerySelector = query;
      throw new Error('lookup');
    };
  };

  it('reads a label again in a quiet cycle when its read threw', () => {
    const heading = viewWithId('heading');
    const run = textIn(heading, 'Settings');
    const dialog = labeled('heading');
    processPendingLabels();

    run.setAttribute('text', 'Privacy');
    failNextLookupOf('#heading');
    expect(() => processPendingLabels()).toThrow('lookup');
    processPendingLabels();

    expect(labelOf(dialog)).toBe('Privacy');
  });

  it('looks the ids up again in a quiet cycle when a lookup threw', () => {
    // Two elements with the id, the first of which the id finds, so taking
    // it away changes nothing the label was read from.
    const first = viewWithId('caption');
    textIn(first, 'First');
    textIn(viewWithId('caption'), 'Second');
    const dialog = labeled('caption');
    processPendingLabels();
    expect(labelOf(dialog)).toBe('First');

    first.remove();
    processPendingRemovals();
    failNextLookupOf('#caption');
    expect(() => processPendingLabels()).toThrow('lookup');
    processPendingLabels();

    expect(labelOf(dialog)).toBe('Second');
  });

  it('reads a label again once the element its id found is gone and collected', () => {
    /**
     * A WeakRef whose element can be let go of, as a collector would.
     */
    class Collectable<T extends object> {
      static made: Collectable<object>[] = [];
      #target: T | undefined;
      constructor(target: T) {
        this.#target = target;
        Collectable.made.push(this);
      }
      deref(): T | undefined {
        return this.#target;
      }
      collect(): void {
        this.#target = undefined;
      }
    }
    vi.stubGlobal('WeakRef', Collectable);
    try {
      const title = viewWithId('title');
      textIn(title, 'Settings');
      const dialog = labeled('title');
      processPendingLabels();
      expect(labelOf(dialog)).toBe('Settings');

      // Out of the page with no removal of the runtime's, as a list's item
      // native lets go of, and then collected.
      detach(native(title));
      for (const made of Collectable.made) {
        if (made.deref() === title) made.collect();
      }
      markLabelTargetsMoved();
      processPendingLabels();
      processPendingAttributeRemovals();

      expect(labelOf(dialog)).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    [
      'whose attribute was taken away',
      (dialog: LynxElement) => dialog.removeAttribute('aria-labelledby'),
    ],
    [
      'that was removed',
      (dialog: LynxElement) => {
        dialog.remove();
        processPendingRemovals();
      },
    ],
  ])('looks up no id for a label %s', (_, drop) => {
    viewWithId('old');
    const dialog = labeled('old');
    processPendingLabels();
    // Read again, so the removed one's label is stale no longer.
    processPendingLabels();

    drop(dialog);
    markLabelTargetsMoved();
    lookups = [];
    failNextLookupOf('#old');

    expect(() => processPendingLabels()).not.toThrow();
    expect(lookups).not.toContain('#old');
  });

  it.each([
    [
      'a change to what it read',
      (run: LynxElement) => run.setAttribute('text', 'Dropped'),
    ],
    ['a lookup of the ids', () => markLabelTargetsMoved()],
  ])(
    'stops visiting a collected label once %s drops it, however often what it read changes',
    (_, drop) => {
      /**
       * A WeakRef whose element can be let go of, as a collector would, and
       * that counts the times it's asked for it.
       */
      class Collectable<T extends object> {
        static made: Collectable<object>[] = [];
        asks = 0;
        #target: T | undefined;
        constructor(target: T) {
          this.#target = target;
          Collectable.made.push(this);
        }
        deref(): T | undefined {
          this.asks++;
          return this.#target;
        }
        collect(): void {
          this.#target = undefined;
        }
      }
      const original = globalThis.WeakRef;
      globalThis.WeakRef = Collectable as unknown as WeakRefConstructor;
      try {
        const title = viewWithId('long-lived');
        const run = textIn(title, 'Settings');
        Collectable.made = [];
        const dialog = labeled('long-lived');
        processPendingLabels();
        expect(labelOf(dialog)).toBe('Settings');
        const ref = Collectable.made.find((made) => made.deref() === dialog)!;
        ref.collect();
        drop(run);
        processPendingLabels();
        ref.asks = 0;

        for (const text of ['One', 'Two', 'Three']) {
          run.setAttribute('text', text);
          processPendingLabels();
        }

        expect(ref.asks).toBe(0);
      } finally {
        globalThis.WeakRef = original;
      }
    },
  );
});

@Component({
  selector: 'rows-host',
  encapsulation: ViewEncapsulation.None,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <view role="dialog" aria-labelledby="second"></view>
    <view>
      @for (row of rows(); track row) {
        <view [attr.id]="row" [attr.aria-label]="row"></view>
      }
    </view>
  `,
})
class RowsHost {
  readonly rows = signal(['first']);
}

describe('aria-labelledby, with rows that @for adds', () => {
  beforeEach(() => {
    vi.stubGlobal('__MAIN_THREAD__', true);
    installNativeFakes();
    markFirstRenderComplete();
    const doc = new LynxDocument();
    doc.createRootElement();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: LYNX_DOCUMENT, useValue: doc },
        LynxRendererFactory2,
        { provide: RendererFactory2, useExisting: LynxRendererFactory2 },
      ],
    });
  });

  it('finds the element a row added, which an id names', () => {
    const fixture = TestBed.createComponent(RowsHost);
    fixture.detectChanges();
    expect(labelOf('dialog')).toBeUndefined();

    // The second row is appended natively before the @for's anchor, which
    // goes back after it (see LynxElement's #appendRow).
    fixture.componentInstance.rows.set(['first', 'next', 'second']);
    fixture.detectChanges();

    expect(labelOf('dialog')).toBe('second');
  });
});

/**
 * WeakRefs to the elements `[probed]` was put on, to see whether the
 * collector has let them go.
 */
const probes: WeakRef<object>[] = [];

@Directive({ selector: '[probed]' })
class Probed {
  constructor() {
    probes.push(new WeakRef(inject(ElementRef).nativeElement as object));
  }
}

@Component({
  selector: 'dialog-host',
  imports: [Probed],
  encapsulation: ViewEncapsulation.None,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    @if (open()) {
      <view probed role="dialog" aria-labelledby="heading">
        <text id="heading">Settings</text>
      </view>
    }
  `,
})
class DialogHost {
  readonly open = signal(true);
}

/**
 * Collects garbage, as the engine would. A WeakRef's target stays alive
 * until the task that made or read it ends, so it waits a task first.
 */
const collectGarbage = async (): Promise<void> => {
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc') as () => void;
  await flush();
  gc();
};

// What a label was read from mustn't keep the elements it names alive, nor
// through them the labeled element: a dialog named by a heading inside it
// reaches itself through the heading's parent.
describe('aria-labelledby, once Angular destroys the labeled element', () => {
  beforeEach(() => {
    vi.stubGlobal('__MAIN_THREAD__', true);
    installNativeFakes();
    markFirstRenderComplete();
    const doc = new LynxDocument();
    doc.createRootElement();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: LYNX_DOCUMENT, useValue: doc },
        LynxRendererFactory2,
        { provide: RendererFactory2, useExisting: LynxRendererFactory2 },
      ],
    });
    probes.length = 0;
  });

  it('lets the collector have a dialog that a heading inside it names', async () => {
    const fixture = TestBed.createComponent(DialogHost);
    fixture.detectChanges();
    expect(labelOf('dialog')).toBe('Settings');

    for (const open of [false, true, false]) {
      fixture.componentInstance.open.set(open);
      fixture.detectChanges();
      await flush();
    }
    await collectGarbage();

    expect(probes).toHaveLength(2);
    expect(probes.map((probe) => probe.deref())).toEqual([
      undefined,
      undefined,
    ]);
  });
});

// The app's percentage formatter (provideAccessibilityWords) runs with a
// range's other ARIA whenever its label changes. One that throws keeps that
// element's label, and its error is thrown once the cycle has done the rest.
describe("aria-labelledby, when the app's words throw", () => {
  let doc: LynxDocument;
  let page: LynxElement;
  let failing = false;
  let flushes = 0;

  /**
   * A `<view>` on the page with `role`, labeled by the element `title`.
   */
  const labeled = (role: string): LynxElement => {
    const element = doc.createElement('view');
    element.setAttribute('role', role);
    if (role === 'progressbar') element.setAttribute('aria-valuenow', '50');
    element.setAttribute('aria-labelledby', 'title');
    page.appendChild(element);
    return element;
  };

  /**
   * The label native has for `element`.
   */
  const labelOf = (element: LynxElement): unknown =>
    (element.element as unknown as FakeEl).attrs.get('accessibility-label');

  beforeEach(() => {
    vi.stubGlobal('__MAIN_THREAD__', true);
    installNativeFakes();
    markFirstRenderComplete();
    doc = new LynxDocument();
    page = doc.createRootElement();
    const fakes = globalThis as unknown as FakeNativeGlobal<FakeEl>;
    const flushTree = fakes.__FlushElementTree;
    flushes = 0;
    fakes.__FlushElementTree = (...args) => {
      flushes++;
      flushTree(...args);
    };
  });

  afterEach(() => {
    setAccessibilityWords(ENGLISH_ACCESSIBILITY_WORDS);
    vi.unstubAllGlobals();
  });

  /**
   * The text `title`, which both labels name, and an unrelated element,
   * once the labels have been read and flushed.
   */
  const setUp = async (): Promise<{
    title: LynxElement;
    range: LynxElement;
    dialog: LynxElement;
    other: LynxElement;
  }> => {
    // After the factory, which sets the app's words.
    failing = false;
    setAccessibilityWords({
      ...ENGLISH_ACCESSIBILITY_WORDS,
      percent: (percent) => {
        if (failing) throw new Error('formatter');
        return `${percent}%`;
      },
    });
    const title = doc.createElement('text');
    title.setAttribute('id', 'title');
    title.setLoneText('Old');
    page.appendChild(title);
    const range = labeled('progressbar');
    const dialog = labeled('dialog');
    const other = doc.createElement('view');
    other.setAttribute('accessibility-hint', 'Hint');
    page.appendChild(other);
    await flush();
    failing = true;
    flushes = 0;
    return { title, range, dialog, other };
  };

  /**
   * A renderer factory, as Angular has one for the app.
   */
  const factory = (): LynxRendererFactory2 =>
    runInInjectionContext(
      Injector.create({
        providers: [{ provide: LYNX_DOCUMENT, useValue: doc }],
      }),
      () => new LynxRendererFactory2(),
    );

  it("labels the others, removes the cycle's attributes and flushes, then throws", async () => {
    const renderer = factory();
    const { title, range, dialog, other } = await setUp();
    renderer.begin!();
    title.setLoneText('New');
    other.removeAttribute('accessibility-hint');

    expect(() => renderer.end!()).toThrow('formatter');
    expect(labelOf(range)).toBe('Old');
    expect(labelOf(dialog)).toBe('New');
    expect(
      (other.element as unknown as FakeEl).attrs.get('accessibility-hint'),
    ).toBeNull();
    expect(flushes).toBe(1);
  });

  it("throws once a list item's cycle has done the rest", async () => {
    const renderer = factory();
    const { title, dialog } = await setUp();

    expect(() =>
      bindListItem(() => {
        renderer.begin!();
        title.setLoneText('New');
        renderer.end!();
      }),
    ).toThrow('formatter');
    expect(labelOf(dialog)).toBe('New');
  });

  it('throws once the settle flush has flushed', async () => {
    const thrown: unknown[] = [];
    const queue = globalThis.queueMicrotask;
    vi.stubGlobal('queueMicrotask', (callback: () => void) =>
      queue(() => {
        try {
          callback();
        } catch (error) {
          thrown.push(error);
        }
      }),
    );
    const { title, dialog } = await setUp();
    title.setLoneText('New');
    await flush();

    expect(thrown).toEqual([new Error('formatter')]);
    expect(labelOf(dialog)).toBe('New');
    expect(flushes).toBeGreaterThan(0);
  });

  it('reads each label once a cycle, even when the words change what it read', async () => {
    const renderer = factory();
    const { title, range } = await setUp();
    let calls = 0;
    setAccessibilityWords({
      ...ENGLISH_ACCESSIBILITY_WORDS,
      percent: (percent) => {
        calls++;
        if (calls < 100) title.setLoneText(`Text ${calls}`);
        return `${percent}%`;
      },
    });
    renderer.begin!();
    title.setLoneText('New');
    renderer.end!();

    // As it was read, before the words changed it.
    expect(labelOf(range)).toBe('New');
    // Stale, and read at the next commit.
    await flush();
    expect(labelOf(range)).toMatch(/^Text \d+$/);
  });
});
