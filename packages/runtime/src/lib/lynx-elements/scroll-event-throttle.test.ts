// @vitest-environment jsdom
//
// A scroll-view's and a list's `scroll-event-throttle` as the Lynx renderer
// hands it to native: a static attribute is a string in the template, and
// Lynx reads a number. Drives the real renderer against a fake native tree
// that records each attribute it's given.
import '@angular/compiler';
import {
  Component,
  provideZonelessChangeDetection,
  RendererFactory2,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  BrowserTestingModule,
  platformBrowserTesting,
} from '@angular/platform-browser/testing';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LynxDocument } from '../lynx-document';
import { setPageElementRef } from '../lynx-document/page-ref';
import { markFirstRenderComplete } from '../lynx-render-lifecycle';
import { LynxRendererFactory2 } from '../renderer/lynx-renderer-factory2';
import { LYNX_DOCUMENT } from '../renderer/token';
import type { FakeNativeGlobal } from '../testing/fake-native-global';
import { LynxList } from './list';
import { LynxScrollView } from './scroll-view';

type FakeEl = {
  id: number;
  tag: string;
  parent: FakeEl | null;
  children: FakeEl[];
  attributes: Map<string, unknown>;
};

let nextId = 1;
let pageRoot: FakeEl;

const makeEl = (tag: string): FakeEl => ({
  id: nextId++,
  tag,
  parent: null,
  children: [],
  attributes: new Map(),
});

const detach = (child: FakeEl): void => {
  const p = child.parent;
  if (!p) return;
  p.children.splice(p.children.indexOf(child), 1);
  child.parent = null;
};

const installNativeFakes = (): void => {
  nextId = 1;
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
  g.__AddClass = () => {};
  g.__SetClasses = () => {};
  g.__GetClasses = () => [];
  g.__SetAttribute = (n: FakeEl, name: string, value: unknown) => {
    n.attributes.set(name, value);
  };
  g.__GetAttributeByName = (n: FakeEl, name: string) => n.attributes.get(name);
  g.__SetID = () => {};
  g.__SetDataset = () => {};
  g.__SetConfig = () => {};
  g.__AddInlineStyle = () => {};
  g.__SetInlineStyles = () => {};
  g.__AddEvent = () => {};
  g.__FlushElementTree = () => {};
  g.__ElementAnimate = () => {};
  // A list's callbacks aren't needed: it has no items here.
  g['__CreateList'] = () => makeEl('list');
  g['__UpdateListCallbacks'] = () => {};
  setPageElementRef(pageRoot as unknown as never);
};

/**
 * The first element of the fake native tree with `tag`.
 */
const find = (tag: string, n: FakeEl = pageRoot): FakeEl | undefined =>
  n.tag === tag ? n : n.children.map((child) => find(tag, child)).find(Boolean);

@Component({
  imports: [LynxScrollView, LynxList],
  template: `
    <scroll-view scroll-event-throttle="50"></scroll-view>
    <list [scroll-event-throttle]="16"></list>
  `,
})
class Host {}

describe('scroll-event-throttle', () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    vi.stubGlobal('__MAIN_THREAD__', true);
    vi.stubGlobal('__PROFILE__', false);
    installNativeFakes();
    markFirstRenderComplete();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: LYNX_DOCUMENT, useValue: new LynxDocument() },
        LynxRendererFactory2,
        { provide: RendererFactory2, useExisting: LynxRendererFactory2 },
      ],
    });
  });

  it('reaches native as a number, written as a static attribute or bound', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();

    expect(find('scroll-view')?.attributes.get('scroll-event-throttle')).toBe(
      50,
    );
    expect(find('list')?.attributes.get('scroll-event-throttle')).toBe(16);
  });
});
