// cspell:words Développé
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { globalEvents } from '../global-events';
import { LynxBlob } from '../network/blob';
import { createObjectURL, revokeObjectURL } from '../network/blob-urls';
import type { ElementRef } from '../types/lynx';
import {
  ENGLISH_ACCESSIBILITY_WORDS,
  setAccessibilityWords,
} from './aria-words';
import { LynxElement } from './lynx-element';
import { setSafeAreaInsets } from './safe-area-insets';

/** What a generated app's shell sends on an iPhone with a Dynamic Island. */
const PHONE = {
  edgeToEdge: true,
  safeAreaTop: 62,
  safeAreaRight: 0,
  safeAreaBottom: 34,
  safeAreaLeft: 0,
};

/**
 * What a removed handler is replaced with natively: native Lynx keeps a
 * worklet handler that `undefined` would remove (see removeNativeHandler).
 */
const NO_HANDLER = { type: 'worklet', value: { _workletType: 'main-thread' } };

describe('LynxElement', () => {
  let element: LynxElement;
  let fakeRef: ElementRef;

  beforeEach(() => {
    fakeRef = {} as ElementRef;

    // LynxElement's constructor registers itself in a native-id → wrapper map
    // (see #byNativeId), so every construction needs a unique id. Hand out a
    // stable id per ref object.
    const uidByRef = new WeakMap<object, number>();
    let nextUid = 1;
    globalThis.__GetElementUniqueID = vi.fn((ref: object) => {
      let id = uidByRef.get(ref);
      if (id == null) {
        id = nextUid++;
        uidByRef.set(ref, id);
      }
      return id;
    });
    globalThis.__AddClass = vi.fn();
    globalThis.__SetClasses = vi.fn();
    globalThis.__GetClasses = vi.fn(() => []);
    globalThis.__AddEvent = vi.fn();
    globalThis.__SetDataset = vi.fn();
    globalThis.__GetEvents = vi.fn(() => ({}));
    globalThis.__SetEvents = vi.fn();
  });

  describe('setAttribute("class", ...)', () => {
    it('calls __SetClasses with a single class name', () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('class', 'text-white');
      expect(globalThis.__SetClasses).toHaveBeenCalledWith(
        fakeRef,
        'text-white',
      );
      expect(globalThis.__AddClass).not.toHaveBeenCalled();
    });

    it('calls __SetClasses with a space-separated class list', () => {
      // Regression: __AddClass treats its argument as a single class name, so
      // passing 'bg-blue-500 p-4 rounded-lg' would set one literal class
      // 'bg-blue-500 p-4 rounded-lg' and no CSS rule would ever match.
      element = new LynxElement(fakeRef);
      element.setAttribute('class', 'bg-blue-500 p-4 rounded-lg');
      expect(globalThis.__SetClasses).toHaveBeenCalledWith(
        fakeRef,
        'bg-blue-500 p-4 rounded-lg',
      );
      expect(globalThis.__AddClass).not.toHaveBeenCalled();
    });

    it('calls __SetClasses with empty string when value is null', () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('class', null);
      expect(globalThis.__SetClasses).toHaveBeenCalledWith(fakeRef, '');
    });
  });

  describe('addScopeClass', () => {
    it('adds the class', () => {
      element = new LynxElement(fakeRef);
      element.addScopeClass('_ngcontent-l1');
      expect(globalThis.__AddClass).toHaveBeenCalledWith(
        fakeRef,
        '_ngcontent-l1',
      );
    });

    it('adds each scope class once', () => {
      element = new LynxElement(fakeRef);
      element.addScopeClass('_ngcontent-l1');
      element.addScopeClass('_ngcontent-l1');
      expect(globalThis.__AddClass).toHaveBeenCalledOnce();
    });

    it('keeps scope classes when Angular replaces the class list', () => {
      // Angular writes static and bound classes as one string through
      // setAttribute('class'), which would otherwise drop the scope classes.
      element = new LynxElement(fakeRef);
      element.addScopeClass('_ngcontent-l1');
      element.addScopeClass('_nghost-l2');

      element.setAttribute('class', 'title  big');
      element.setAttribute('class', null);

      expect(vi.mocked(globalThis.__SetClasses).mock.calls).toEqual([
        [fakeRef, 'title big _ngcontent-l1 _nghost-l2'],
        [fakeRef, '_ngcontent-l1 _nghost-l2'],
      ]);
    });

    it('does not repeat a scope class the new class list already has', () => {
      element = new LynxElement(fakeRef);
      element.addScopeClass('_ngcontent-l1');

      element.setAttribute('class', 'title _ngcontent-l1');

      expect(globalThis.__SetClasses).toHaveBeenCalledWith(
        fakeRef,
        'title _ngcontent-l1',
      );
    });
  });

  // The page's `dark` class (see followColorScheme).
  describe('setRuntimeClass', () => {
    it('adds the class, and says it changed', () => {
      element = new LynxElement(fakeRef);

      expect(element.setRuntimeClass('dark', true)).toBe(true);

      expect(globalThis.__AddClass).toHaveBeenCalledWith(fakeRef, 'dark');
    });

    it('removes the class, and says it changed', () => {
      element = new LynxElement(fakeRef);
      element.setRuntimeClass('dark', true);
      vi.mocked(globalThis.__GetClasses).mockReturnValue(['app', 'dark']);

      expect(element.setRuntimeClass('dark', false)).toBe(true);

      expect(globalThis.__SetClasses).toHaveBeenLastCalledWith(fakeRef, 'app');
    });

    it('does nothing when the class is already as asked', () => {
      element = new LynxElement(fakeRef);

      expect(element.setRuntimeClass('dark', false)).toBe(false);
      element.setRuntimeClass('dark', true);
      vi.mocked(globalThis.__AddClass).mockClear();
      expect(element.setRuntimeClass('dark', true)).toBe(false);

      expect(globalThis.__AddClass).not.toHaveBeenCalled();
      expect(globalThis.__SetClasses).not.toHaveBeenCalled();
    });

    // Angular writes an app's own <page class="…"> as one class string.
    it('keeps the class when Angular replaces the class list, until it is removed', () => {
      element = new LynxElement(fakeRef);
      element.setRuntimeClass('dark', true);

      element.setAttribute('class', 'app');
      expect(globalThis.__SetClasses).toHaveBeenLastCalledWith(
        fakeRef,
        'app dark',
      );

      vi.mocked(globalThis.__GetClasses).mockReturnValue(['app', 'dark']);
      element.setRuntimeClass('dark', false);
      element.setAttribute('class', 'app');
      expect(globalThis.__SetClasses).toHaveBeenLastCalledWith(fakeRef, 'app');
    });
  });

  describe('addClass', () => {
    it('calls __AddClass with the class name', () => {
      element = new LynxElement(fakeRef);
      element.addClass('active');
      expect(globalThis.__AddClass).toHaveBeenCalledWith(fakeRef, 'active');
    });
  });

  describe('setStyle', () => {
    it('calls __AddInlineStyle with the key and value', () => {
      globalThis.__AddInlineStyle = vi.fn();
      element = new LynxElement(fakeRef);

      element.setStyle('background-color', 'red');

      expect(globalThis.__AddInlineStyle).toHaveBeenCalledWith(
        fakeRef,
        'background-color',
        'red',
      );
    });

    it('passes dash-case keys through unchanged', () => {
      globalThis.__AddInlineStyle = vi.fn();
      element = new LynxElement(fakeRef);

      element.setStyle('margin-top', '10px');

      expect(globalThis.__AddInlineStyle).toHaveBeenCalledWith(
        fakeRef,
        'margin-top',
        '10px',
      );
    });

    it('passes values with !important suffix through unchanged', () => {
      globalThis.__AddInlineStyle = vi.fn();
      element = new LynxElement(fakeRef);

      element.setStyle('color', 'blue !important');

      expect(globalThis.__AddInlineStyle).toHaveBeenCalledWith(
        fakeRef,
        'color',
        'blue !important',
      );
    });

    it("gives display: block Lynx's linear, which lays out as a block does", () => {
      // Lynx lays `block` out as a row (see display.ts).
      globalThis.__AddInlineStyle = vi.fn();
      element = new LynxElement(fakeRef);

      element.setStyle('display', 'block');
      element.setStyle('display', 'inline-flex !important');
      element.setStyle('display', 'none');

      expect(vi.mocked(globalThis.__AddInlineStyle).mock.calls).toEqual([
        [fakeRef, 'display', 'linear'],
        [fakeRef, 'display', 'flex !important'],
        [fakeRef, 'display', 'none'],
      ]);
    });

    it("gives env(safe-area-inset-*) the shell's inset", () => {
      // Lynx's own env() is 0 in a generated app (see safe-area-insets.ts).
      globalThis.__AddInlineStyle = vi.fn();
      setSafeAreaInsets(PHONE);
      element = new LynxElement(fakeRef);

      element.setStyle(
        'padding-bottom',
        'calc(49px + env(safe-area-inset-bottom))',
      );
      element.setStyle('opacity', 0.5);
      setSafeAreaInsets(undefined);

      expect(vi.mocked(globalThis.__AddInlineStyle).mock.calls).toEqual([
        [fakeRef, 'padding-bottom', 'calc(49px + 34px)'],
        [fakeRef, 'opacity', 0.5],
      ]);
    });

    it('writes a calc() inside another as a group, which Lynx reads', () => {
      // Lynx drops a nested calc() (see nested-calc.ts).
      globalThis.__AddInlineStyle = vi.fn();
      element = new LynxElement(fakeRef);

      element.setStyle('width', 'calc(calc(100% - 16px) / 2)');

      expect(globalThis.__AddInlineStyle).toHaveBeenCalledWith(
        fakeRef,
        'width',
        'calc((100% - 16px) / 2)',
      );
    });
  });

  describe('removeStyle', () => {
    it('calls __AddInlineStyle with null to clear the style', () => {
      globalThis.__AddInlineStyle = vi.fn();
      element = new LynxElement(fakeRef);

      element.removeStyle('background-color');

      expect(globalThis.__AddInlineStyle).toHaveBeenCalledWith(
        fakeRef,
        'background-color',
        null,
      );
    });
  });

  describe('setInlineStyles', () => {
    it('calls __SetInlineStyles with the raw style string', () => {
      globalThis.__SetInlineStyles = vi.fn();
      element = new LynxElement(fakeRef);

      element.setInlineStyles('color: red; font-size: 16px');

      expect(globalThis.__SetInlineStyles).toHaveBeenCalledWith(
        fakeRef,
        'color: red; font-size: 16px',
      );
    });

    // Review of #735: __SetInlineStyles replaces them natively, while the
    // runtime still read them, as for how far the tags inside move.
    it('writes the [style.x] styles again after the string', () => {
      const calls: string[] = [];
      globalThis.__SetInlineStyles = vi.fn((_: unknown, style: unknown) => {
        calls.push(`set ${String(style)}`);
      });
      globalThis.__AddInlineStyle = vi.fn(
        (_: unknown, key: string | number, value: unknown) => {
          calls.push(`add ${key}: ${String(value)}`);
        },
      );
      element = new LynxElement(fakeRef);
      element.setStyle('vertical-align', '8px');
      calls.length = 0;

      element.setInlineStyles('vertical-align: 4px; color: red');

      expect(calls).toEqual([
        'set vertical-align: 4px; color: red',
        'add vertical-align: 8px',
      ]);
    });

    it("gives display: block Lynx's linear, which lays out as a block does", () => {
      globalThis.__SetInlineStyles = vi.fn();
      element = new LynxElement(fakeRef);

      element.setInlineStyles('width: 100%; display: block');

      expect(globalThis.__SetInlineStyles).toHaveBeenCalledWith(
        fakeRef,
        'width: 100%; display: linear',
      );
    });

    it("gives env(safe-area-inset-*) the shell's inset", () => {
      globalThis.__SetInlineStyles = vi.fn();
      setSafeAreaInsets(PHONE);
      element = new LynxElement(fakeRef);

      element.setInlineStyles(
        'top: env(safe-area-inset-top); --gap: calc(env(safe-area-inset-top) + 8px)',
      );
      setSafeAreaInsets(undefined);

      expect(globalThis.__SetInlineStyles).toHaveBeenCalledWith(
        fakeRef,
        'top: 62px; --gap: calc(62px + 8px)',
      );
    });

    it('writes a calc() inside another as a group, which Lynx reads', () => {
      globalThis.__SetInlineStyles = vi.fn();
      element = new LynxElement(fakeRef);

      element.setInlineStyles(
        'width: calc(calc(100% - 16px) / 2); height: calc(8px + 4px)',
      );

      expect(globalThis.__SetInlineStyles).toHaveBeenCalledWith(
        fakeRef,
        'width: calc((100% - 16px) / 2); height: calc(8px + 4px)',
      );
    });

    it('passes null through, when Angular removes the style attribute', () => {
      globalThis.__SetInlineStyles = vi.fn();
      element = new LynxElement(fakeRef);

      element.setAttribute('style', null);

      expect(globalThis.__SetInlineStyles).toHaveBeenCalledWith(fakeRef, null);
    });
  });

  describe('safe-area insets', () => {
    const VARIABLES = [
      '--angular-lynx-safe-area-inset-top: 62px',
      '--angular-lynx-safe-area-inset-right: 0px',
      '--angular-lynx-safe-area-inset-bottom: 34px',
      '--angular-lynx-safe-area-inset-left: 0px',
    ].join('; ');

    beforeEach(() => {
      globalThis.__SetInlineStyles = vi.fn();
      globalThis.__AddInlineStyle = vi.fn();
    });

    afterEach(() => setSafeAreaInsets(undefined));

    describe('updateSafeAreaInsets', () => {
      it("gives the page the stylesheets' variables, ahead of the app's own style", () => {
        const page = new LynxElement(fakeRef);
        page.setInlineStyles('background-color: red');

        setSafeAreaInsets(PHONE);
        page.updateSafeAreaInsets();
        expect(globalThis.__SetInlineStyles).toHaveBeenLastCalledWith(
          fakeRef,
          `${VARIABLES}; background-color: red`,
        );

        // The app replacing its style keeps them.
        page.setInlineStyles('background-color: blue');
        expect(globalThis.__SetInlineStyles).toHaveBeenLastCalledWith(
          fakeRef,
          `${VARIABLES}; background-color: blue`,
        );
      });

      it('writes nothing while the insets stay the same, or for a host that sends none', () => {
        const page = new LynxElement(fakeRef);
        page.updateSafeAreaInsets();
        expect(globalThis.__SetInlineStyles).not.toHaveBeenCalled();

        setSafeAreaInsets(PHONE);
        page.updateSafeAreaInsets();
        vi.mocked(globalThis.__SetInlineStyles).mockClear();
        page.updateSafeAreaInsets();
        expect(globalThis.__SetInlineStyles).not.toHaveBeenCalled();
      });
    });

    describe('refreshSafeAreaInsets', () => {
      // The phone rotates: what an inline style read has to follow, as Lynx
      // resolves no var() in an inline calc().
      it('writes the inline styles that read an inset again, with the new insets', () => {
        setSafeAreaInsets(PHONE);
        const bar = new LynxElement(fakeRef);
        bar.setInlineStyles(
          'position: absolute; bottom: env(safe-area-inset-bottom)',
        );
        bar.setStyle('height', 'calc(49px + env(safe-area-inset-bottom))');
        bar.setStyle('--gap', 'env(safe-area-inset-top)');
        bar.setStyle('opacity', 0.5);
        const plain = new LynxElement({} as ElementRef);
        plain.setInlineStyles('width: 10px');
        vi.mocked(globalThis.__SetInlineStyles).mockClear();
        vi.mocked(globalThis.__AddInlineStyle).mockClear();

        setSafeAreaInsets({ ...PHONE, safeAreaTop: 0, safeAreaBottom: 21 });
        LynxElement.refreshSafeAreaInsets();

        // The bar sets a variable, so its [style.x] styles are in the string
        // (see "[style.x] styles beside a variable" below).
        expect(vi.mocked(globalThis.__SetInlineStyles).mock.calls).toEqual([
          [
            fakeRef,
            'position: absolute; bottom: 21px; --gap: 0px; ' +
              'height: calc(49px + 21px); opacity: 0.5',
          ],
        ]);
        expect(globalThis.__AddInlineStyle).not.toHaveBeenCalled();
      });
    });
  });

  describe('CSS variables from [style.--x] bindings', () => {
    beforeEach(() => {
      globalThis.__SetInlineStyles = vi.fn();
      globalThis.__AddInlineStyle = vi.fn();
    });

    it('sets them in the inline style string, after the app’s style attribute', () => {
      element = new LynxElement(fakeRef);
      element.setInlineStyles('width: 10px;');
      element.setStyle('--primary', 'rgba(103, 80, 164, 1)');
      expect(globalThis.__SetInlineStyles).toHaveBeenLastCalledWith(
        fakeRef,
        'width: 10px; --primary: rgba(103, 80, 164, 1)',
      );

      element.setStyle('--primary-rgb', '103, 80, 164');
      expect(globalThis.__SetInlineStyles).toHaveBeenLastCalledWith(
        fakeRef,
        'width: 10px; --primary: rgba(103, 80, 164, 1); --primary-rgb: 103, 80, 164',
      );

      element.setInlineStyles('width: 20px');
      expect(globalThis.__SetInlineStyles).toHaveBeenLastCalledWith(
        fakeRef,
        'width: 20px; --primary: rgba(103, 80, 164, 1); --primary-rgb: 103, 80, 164',
      );
      expect(globalThis.__AddInlineStyle).not.toHaveBeenCalled();
    });

    it('takes them out when the binding is removed or empty', () => {
      element = new LynxElement(fakeRef);
      element.setStyle('--a', 'red');
      element.setStyle('--b', 'blue');

      element.removeStyle('--a');
      expect(globalThis.__SetInlineStyles).toHaveBeenLastCalledWith(
        fakeRef,
        '--b: blue',
      );
      element.setStyle('--b', '');
      expect(globalThis.__SetInlineStyles).toHaveBeenLastCalledWith(
        fakeRef,
        null,
      );
      element.setStyle('--b', 'blue');
      element.setStyle('--b', null);
      expect(globalThis.__SetInlineStyles).toHaveBeenLastCalledWith(
        fakeRef,
        null,
      );
    });

    it('writes nothing while a variable keeps its value, or one that was never set is removed', () => {
      element = new LynxElement(fakeRef);
      element.setStyle('--a', 'red');
      vi.mocked(globalThis.__SetInlineStyles).mockClear();

      element.setStyle('--a', 'red');
      element.removeStyle('--never-set');

      expect(globalThis.__SetInlineStyles).not.toHaveBeenCalled();
    });

    it('puts [style.x] styles back after replacing the inline style', () => {
      element = new LynxElement(fakeRef);
      element.setStyle('opacity', 0.5);
      vi.mocked(globalThis.__AddInlineStyle).mockClear();

      element.setStyle('--a', 'red');

      expect(globalThis.__SetInlineStyles).toHaveBeenLastCalledWith(
        fakeRef,
        '--a: red; opacity: 0.5',
      );
      expect(globalThis.__AddInlineStyle).not.toHaveBeenCalled();
    });

    // Native Lynx parses an inline style string waiting for the flush as soon
    // as __AddInlineStyle reaches the element, and parsed there it doesn't
    // note which variables changed: the descendants already drawn kept the
    // old values (issue #446).
    describe('[style.x] styles beside a variable', () => {
      it('go into the string rather than through __AddInlineStyle', () => {
        element = new LynxElement(fakeRef);
        element.setStyle('--primary', 'red');
        element.setStyle('transform', 'translateY(0%)');
        element.setStyle('opacity', 0.5);

        expect(globalThis.__SetInlineStyles).toHaveBeenLastCalledWith(
          fakeRef,
          '--primary: red; transform: translateY(0%); opacity: 0.5',
        );

        element.removeStyle('transform');
        expect(globalThis.__SetInlineStyles).toHaveBeenLastCalledWith(
          fakeRef,
          '--primary: red; opacity: 0.5',
        );

        element.setStyle('--primary', 'blue');
        expect(globalThis.__SetInlineStyles).toHaveBeenLastCalledWith(
          fakeRef,
          '--primary: blue; opacity: 0.5',
        );
        expect(globalThis.__AddInlineStyle).not.toHaveBeenCalled();
      });

      it('do so beside a variable in the style attribute too', () => {
        element = new LynxElement(fakeRef);
        element.setInlineStyles('--primary: red;');
        // Written as native gets it (see forNative).
        element.setStyle('padding-bottom', 'calc(calc(1px + 2px) * 3)');

        expect(globalThis.__SetInlineStyles).toHaveBeenLastCalledWith(
          fakeRef,
          '--primary: red; padding-bottom: calc((1px + 2px) * 3)',
        );
        expect(globalThis.__AddInlineStyle).not.toHaveBeenCalled();
      });

      it('stay in the string once the variable is gone, which the descendants need to see too', () => {
        element = new LynxElement(fakeRef);
        element.setStyle('--primary', 'red');
        element.setStyle('opacity', 0.5);

        element.removeStyle('--primary');
        expect(globalThis.__SetInlineStyles).toHaveBeenLastCalledWith(
          fakeRef,
          'opacity: 0.5',
        );
        element.removeStyle('opacity');
        expect(globalThis.__SetInlineStyles).toHaveBeenLastCalledWith(
          fakeRef,
          null,
        );
        expect(globalThis.__AddInlineStyle).not.toHaveBeenCalled();
      });

      it('leave an element that never set a variable on __AddInlineStyle', () => {
        element = new LynxElement(fakeRef);
        element.setInlineStyles('color: var(--primary)');
        element.setStyle('opacity', 0.5);

        expect(globalThis.__AddInlineStyle).toHaveBeenCalledWith(
          fakeRef,
          'opacity',
          0.5,
        );
      });
    });
  });

  describe('svg content', () => {
    const svg = () => {
      const el = new LynxElement(fakeRef);
      el.tagName = 'svg';
      return el;
    };
    const HANGS = '<svg><rect stroke-dasharray="none"/></svg>';

    beforeEach(() => {
      globalThis.__SetAttribute = vi.fn();
    });

    it('drops a stroke-dasharray the native SVG engine would hang on', () => {
      svg().setAttribute('content', HANGS);
      expect(globalThis.__SetAttribute).toHaveBeenCalledWith(
        fakeRef,
        'content',
        '<svg><rect/></svg>',
      );
    });

    it('passes other svg attributes and other elements through', () => {
      svg().setAttribute('src', HANGS);
      const view = new LynxElement(fakeRef);
      view.tagName = 'view';
      view.setAttribute('content', HANGS);
      expect(globalThis.__SetAttribute).toHaveBeenNthCalledWith(
        1,
        fakeRef,
        'src',
        HANGS,
      );
      expect(globalThis.__SetAttribute).toHaveBeenNthCalledWith(
        2,
        fakeRef,
        'content',
        HANGS,
      );
    });
  });

  describe('the HTML hidden attribute', () => {
    beforeEach(() => {
      globalThis.__SetInlineStyles = vi.fn();
      globalThis.__AddInlineStyle = vi.fn();
      globalThis.__SetAttribute = vi.fn();
    });

    const lastInlineStyle = () =>
      (globalThis.__SetInlineStyles as ReturnType<typeof vi.fn>).mock.calls.at(
        -1,
      )?.[1];

    it('hides the element, as [hidden] and a bare hidden do', () => {
      element = new LynxElement(fakeRef);

      element.setProperty('hidden', true);
      // Clipped too: on iOS a hidden <text> still draws from its corner.
      expect(lastInlineStyle()).toBe('display: none; overflow: hidden');

      element.setProperty('hidden', false);
      expect(lastInlineStyle()).toBeNull();

      // A bare `hidden` attribute is an empty string: there, so hidden.
      element.setAttribute('hidden', '');
      expect(lastInlineStyle()).toBe('display: none; overflow: hidden');
      element.removeAttribute('hidden');
      expect(lastInlineStyle()).toBeNull();
      // Lynx has no hidden attribute to pass it to.
      expect(globalThis.__SetAttribute).not.toHaveBeenCalled();
    });

    it('puts [style.x] styles back after hiding it', () => {
      element = new LynxElement(fakeRef);
      element.setStyle('opacity', 0.5);
      vi.mocked(globalThis.__AddInlineStyle).mockClear();

      element.setAttribute('hidden', '');

      expect(lastInlineStyle()).toBe('display: none; overflow: hidden');
      expect(globalThis.__AddInlineStyle).toHaveBeenCalledWith(
        fakeRef,
        'opacity',
        0.5,
      );
    });

    it("lets the app's own inline display win, as an author style does", () => {
      element = new LynxElement(fakeRef);
      element.setInlineStyles('display: flex; color: red');

      element.setAttribute('hidden', '');

      expect(lastInlineStyle()).toBe(
        'display: none; overflow: hidden; display: flex; color: red',
      );
    });

    // Removing a [style.display] binding natively would remove the hiding
    // `display: none` with it.
    it('stays hidden when a [style.display] binding goes', () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('hidden', '');
      element.setStyle('display', 'flex');
      vi.mocked(globalThis.__AddInlineStyle).mockClear();

      element.removeStyle('display');

      expect(globalThis.__AddInlineStyle).not.toHaveBeenCalledWith(
        fakeRef,
        'display',
        null,
      );
      expect(lastInlineStyle()).toBe('display: none; overflow: hidden');
    });

    it('writes nothing again when it doesn’t change', () => {
      element = new LynxElement(fakeRef);
      element.setProperty('hidden', true);
      element.setProperty('hidden', true);

      expect(globalThis.__SetInlineStyles).toHaveBeenCalledTimes(1);
    });
  });

  describe('alt on an image', () => {
    beforeEach(() => {
      globalThis.__SetAttribute = vi.fn();
    });

    it('is what a screen reader says, its accessibility-label', () => {
      element = new LynxElement(fakeRef);
      element.tagName = 'image';

      element.setAttribute('alt', 'The team at the summit');

      expect(globalThis.__SetAttribute).toHaveBeenCalledWith(
        fakeRef,
        'accessibility-label',
        'The team at the summit',
      );
    });

    it('is its accessibility-label on Lynx for Web too', () => {
      vi.stubGlobal('__WEB__', true);
      element = new LynxElement(fakeRef);
      element.tagName = 'image';

      element.setAttribute('alt', 'The team at the summit');
      vi.unstubAllGlobals();

      expect(globalThis.__SetAttribute).toHaveBeenCalledWith(
        fakeRef,
        'accessibility-label',
        'The team at the summit',
      );
    });

    it('stays alt on another element, which has none', () => {
      element = new LynxElement(fakeRef);
      element.tagName = 'view';

      element.setAttribute('alt', 'Ignored');

      expect(globalThis.__SetAttribute).toHaveBeenCalledWith(
        fakeRef,
        'alt',
        'Ignored',
      );
    });
  });

  describe('ARIA attributes', () => {
    /**
     * What the element has natively, by name, after every write.
     */
    const native = (): Record<string, unknown> => {
      LynxElement.commitPendingAttributeRemovals();
      const attributes: Record<string, unknown> = {};
      for (const [, name, value] of (
        globalThis.__SetAttribute as ReturnType<typeof vi.fn>
      ).mock.calls) {
        if (value == null) delete attributes[name];
        else attributes[name] = value;
      }
      return attributes;
    };

    beforeEach(() => {
      globalThis.__SetAttribute = vi.fn();
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("gives aria-label as Lynx's accessibility-label, and keeps it", () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('aria-label', 'Close');

      expect(native()).toEqual({
        'aria-label': 'Close',
        'accessibility-label': 'Close',
      });
    });

    it('makes a role="button" a button the screen reader stops at', () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('role', 'button');

      expect(native()).toEqual({
        role: 'button',
        'accessibility-element': true,
        'accessibility-traits': 'button',
      });
    });

    it('adds aria-selected and aria-disabled to the traits, and takes them away', () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('role', 'tab button');
      element.setAttribute('aria-selected', 'true');
      element.setAttribute('aria-disabled', true);
      expect(native()['accessibility-traits']).toBe('button,selected,disabled');

      element.setAttribute('aria-selected', 'false');
      element.removeAttribute('aria-disabled');
      expect(native()['accessibility-traits']).toBe('button');
    });

    it("adds the ARIA states to the app's own traits, which replace the role's", () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('aria-selected', 'true');
      expect(native()['accessibility-traits']).toBe('selected');

      element.setAttribute('role', 'button');
      element.setAttribute('accessibility-traits', 'link');
      expect(native()['accessibility-traits']).toBe('link,selected');
    });

    it("leaves Android's one trait alone, as it reads no list", () => {
      vi.stubGlobal('SystemInfo', { platform: 'Android' });
      element = new LynxElement(fakeRef);
      element.setAttribute('role', 'button');
      element.setAttribute('aria-selected', 'true');

      expect(native()['accessibility-traits']).toBe('button');
    });

    it('hides an aria-hidden element and its children, and shows it again', () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('aria-hidden', true);
      expect(native()['accessibility-elements-hidden']).toBe(true);

      element.setAttribute('aria-hidden', 'false');
      expect(native()).not.toHaveProperty('accessibility-elements-hidden');
    });

    it('reads aria-valuetext as the value', () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('aria-valuetext', '3 of 5');

      expect(native()['accessibility-value']).toBe('3 of 5');
    });

    it('makes a heading one for both screen readers', () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('role', 'heading');

      expect(native()).toMatchObject({
        'accessibility-traits': 'header',
        'accessibility-heading': true,
        'accessibility-element': true,
      });
    });

    it("names a switch's kind for TalkBack", () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('role', 'switch');

      expect(native()).toMatchObject({
        'accessibility-traits': 'button',
        'accessibility-role-description': 'switch',
      });
    });

    it('takes a role="presentation" element out of the stops', () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('role', 'presentation');

      expect(native()['accessibility-element']).toBe(false);
    });

    it('takes away what a role gave when it goes, and gives nothing for an unknown one', () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('role', 'button');
      element.setAttribute('role', 'listbox');

      expect(native()).toEqual({ role: 'listbox' });
    });

    it("keeps the app's own Lynx attribute, set before or after", () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('accessibility-label', 'Own');
      element.setAttribute('aria-label', 'From ARIA');
      expect(native()['accessibility-label']).toBe('Own');

      const other = new LynxElement({} as ElementRef);
      const before = (globalThis.__SetAttribute as ReturnType<typeof vi.fn>)
        .mock.calls.length;
      other.setAttribute('aria-label', 'From ARIA');
      other.setAttribute('accessibility-label', 'Own');
      other.setAttribute('aria-label', 'Changed');
      const labels = (
        globalThis.__SetAttribute as ReturnType<typeof vi.fn>
      ).mock.calls
        .slice(before)
        .filter((call) => call[1] === 'accessibility-label')
        .map((call) => call[2]);
      expect(labels).toEqual(['From ARIA', 'Own']);
    });

    it("keeps the app's own Lynx attribute when ARIA once gave the same value", () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('accessibility-label', 'Fixed');
      element.setAttribute('aria-label', 'Fixed');
      element.setAttribute('aria-label', 'Changed');

      expect(native()['accessibility-label']).toBe('Fixed');
    });

    it("gives ARIA's back when the app takes its own away", () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('aria-label', 'From ARIA');
      element.setAttribute('accessibility-label', 'Own');
      element.removeAttribute('accessibility-label');

      expect(native()['accessibility-label']).toBe('From ARIA');
    });

    it("prefers an image's aria-label to its alt, as a browser does", () => {
      element = new LynxElement(fakeRef);
      element.tagName = 'image';
      element.setAttribute('alt', 'Alt');
      expect(native()['accessibility-label']).toBe('Alt');

      element.setAttribute('aria-label', 'Label');
      expect(native()['accessibility-label']).toBe('Label');

      element.removeAttribute('aria-label');
      element.removeAttribute('alt');
      expect(native()).toEqual({});
    });

    it('changes nothing for an ARIA attribute taken away before any was set', () => {
      element = new LynxElement(fakeRef);
      element.tagName = 'image';
      element.removeAttribute('aria-label');
      element.removeAttribute('alt');

      expect(native()).toEqual({});
    });

    it('leaves ARIA to the browser on Lynx for Web', () => {
      vi.stubGlobal('__WEB__', true);
      element = new LynxElement(fakeRef);
      element.setAttribute('aria-label', 'Close');
      element.setAttribute('role', 'button');

      expect(native()).toEqual({ 'aria-label': 'Close', role: 'button' });
    });

    it('says a checkbox’s state as its value, and follows it', () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('role', 'checkbox');
      element.setAttribute('aria-checked', true);
      expect(native()['accessibility-value']).toBe('Checked');

      element.setAttribute('aria-checked', false);
      expect(native()['accessibility-value']).toBe('Unchecked');

      element.removeAttribute('aria-checked');
      expect(native()).not.toHaveProperty('accessibility-value');
    });

    it("keeps the app's own accessibility-value over a state's", () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('accessibility-value', 'Own');
      element.setAttribute('aria-expanded', 'true');

      expect(native()['accessibility-value']).toBe('Own');
    });

    it("gives back today's output where the app sets the Lynx attributes itself", () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('accessibility-value', '');
      element.setAttribute('accessibility-exclusive-focus', false);
      element.setAttribute('accessibility-role-description', 'Own');
      element.setAttribute('role', 'tab');
      element.setAttribute('aria-expanded', 'true');
      element.setAttribute('aria-modal', 'true');

      expect(native()).toMatchObject({
        'accessibility-value': '',
        'accessibility-exclusive-focus': false,
        'accessibility-role-description': 'Own',
      });
    });

    it('makes a pressed toggle selected on iOS, and says it on both', () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('role', 'button');
      element.setAttribute('aria-pressed', 'true');

      expect(native()).toMatchObject({
        'accessibility-traits': 'button,selected',
        'accessibility-value': 'Pressed',
      });
    });

    it('says aria-selected on Android, which drops the trait', () => {
      vi.stubGlobal('SystemInfo', { platform: 'Android' });
      element = new LynxElement(fakeRef);
      element.setAttribute('role', 'tab');
      element.setAttribute('aria-selected', 'true');

      expect(native()).toMatchObject({
        'accessibility-traits': 'button',
        'accessibility-role-description': 'Tab',
        'accessibility-value': 'Selected',
      });
    });

    it('keeps the screen reader in an aria-modal dialog', () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('role', 'dialog');
      element.setAttribute('aria-modal', 'true');

      expect(native()['accessibility-exclusive-focus']).toBe(true);
    });

    it("says the app's words", () => {
      setAccessibilityWords({
        ...ENGLISH_ACCESSIBILITY_WORDS,
        expanded: 'Développé',
      });
      try {
        element = new LynxElement(fakeRef);
        element.setAttribute('aria-expanded', 'true');

        expect(native()['accessibility-value']).toBe('Développé');
      } finally {
        setAccessibilityWords(ENGLISH_ACCESSIBILITY_WORDS);
      }
    });

    it('labels nothing from aria-labelledby with no page to find ids in', () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('aria-labelledby', 'title');
      LynxElement.commitPendingLabels();

      expect(native()).toEqual({ 'aria-labelledby': 'title' });
    });
  });

  describe('an object URL on an image', () => {
    beforeEach(() => {
      globalThis.__SetAttribute = vi.fn();
    });

    it('shows the Blob it names, as a data: URL the native <image> loads', () => {
      const url = createObjectURL(
        new LynxBlob([new Uint8Array([0xff, 0xd8])], { type: 'image/jpeg' }),
      );
      element = new LynxElement(fakeRef);
      element.tagName = 'image';

      element.setAttribute('src', url);
      element.setAttribute('placeholder', url);
      revokeObjectURL(url);

      expect(globalThis.__SetAttribute).toHaveBeenCalledWith(
        fakeRef,
        'src',
        'data:image/jpeg;base64,/9g=',
      );
      expect(globalThis.__SetAttribute).toHaveBeenCalledWith(
        fakeRef,
        'placeholder',
        'data:image/jpeg;base64,/9g=',
      );
    });

    it('leaves other URLs, a revoked one, and other elements alone', () => {
      const url = createObjectURL(new LynxBlob(['x']));
      element = new LynxElement(fakeRef);
      element.tagName = 'image';
      element.setAttribute('src', 'https://example.com/a.png');
      element.setAttribute('src', 'blob:lynx/unknown');
      element.setAttribute('mode', 'aspectFit');
      const view = new LynxElement(fakeRef);
      view.tagName = 'view';
      view.setAttribute('src', url);
      revokeObjectURL(url);

      expect(
        (globalThis.__SetAttribute as ReturnType<typeof vi.fn>).mock.calls.map(
          (call) => call[2],
        ),
      ).toEqual([
        'https://example.com/a.png',
        'blob:lynx/unknown',
        'aspectFit',
        url,
      ]);
    });
  });

  describe('accessibility traits the runtime adds', () => {
    const traits = () =>
      (globalThis.__SetAttribute as ReturnType<typeof vi.fn>).mock.calls
        .filter((call) => call[1] === 'accessibility-traits')
        .map((call) => call[2]);

    beforeEach(() => {
      globalThis.__SetAttribute = vi.fn();
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('adds a trait to the element’s own, as the comma list iOS reads', () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('accessibility-traits', 'button');
      element.setAccessibilityTrait('selected', true);

      // No space after the comma: iOS compares each part exactly.
      expect(traits()).toEqual(['button', 'button,selected']);
    });

    it('keeps the trait when the app sets its own traits afterwards', () => {
      element = new LynxElement(fakeRef);
      element.setAccessibilityTrait('selected', true);
      element.setAttribute('accessibility-traits', ' link , header ');
      element.removeAttribute('accessibility-traits');

      expect(traits()).toEqual([
        'selected',
        'link,header,selected',
        'selected',
      ]);
    });

    it('restores the app’s traits when the trait is taken away', () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('accessibility-traits', 'button');
      element.setAccessibilityTrait('selected', true);
      element.setAccessibilityTrait('selected', false);

      expect(traits()).toEqual(['button', 'button,selected', 'button']);
    });

    it('adds a second trait after the first, and takes either away', () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('accessibility-traits', 'button');
      element.setAccessibilityTrait('selected', true);
      element.setAccessibilityTrait('header', true);
      element.setAccessibilityTrait('selected', false);

      expect(traits()).toEqual([
        'button',
        'button,selected',
        'button,selected,header',
        'button,header',
      ]);
    });

    it('resets the attribute when neither the app nor the runtime sets one', () => {
      element = new LynxElement(fakeRef);
      element.setAccessibilityTrait('selected', true);
      element.setAccessibilityTrait('selected', false);
      LynxElement.commitPendingAttributeRemovals();

      expect(traits()).toEqual(['selected', null]);
    });

    it('replaces none, and doesn’t repeat a trait the app already has', () => {
      element = new LynxElement(fakeRef);
      element.setAttribute('accessibility-traits', 'none');
      element.setAccessibilityTrait('selected', true);
      element.setAttribute('accessibility-traits', 'selected,button');

      expect(traits()).toEqual(['none', 'selected', 'selected,button']);
    });

    it('does nothing when the trait is already in that state', () => {
      element = new LynxElement(fakeRef);
      element.setAccessibilityTrait('selected', false);
      element.setAccessibilityTrait('selected', true);
      element.setAccessibilityTrait('selected', true);

      expect(traits()).toEqual(['selected']);
    });

    it('leaves the app’s traits alone on Android, which reads only one', () => {
      // Android matches the whole value against none/image/button, so
      // "button,selected" would read as none and lose the button role.
      vi.stubGlobal('SystemInfo', { platform: 'Android' });
      element = new LynxElement(fakeRef);
      element.setAttribute('accessibility-traits', 'button');
      element.setAccessibilityTrait('selected', true);

      expect(traits()).toEqual(['button', 'button']);
    });
  });

  describe('blur-view materials on Android', () => {
    const material = (background: string) =>
      `--angular-lynx-blur-background: ${background}; ` +
      '--angular-lynx-blur-background-image: none; ' +
      '--angular-lynx-blur-box-shadow: none';
    const NONE = material('transparent');
    const DARK = material('rgba(0, 0, 0, 0.6)');

    const blurView = () => {
      const el = new LynxElement(fakeRef);
      el.tagName = 'blur-view';
      return el;
    };

    beforeEach(() => {
      globalThis.__SetAttribute = vi.fn();
      globalThis.__SetInlineStyles = vi.fn();
      globalThis.__AddInlineStyle = vi.fn();
      vi.stubGlobal('__WEB__', false);
      vi.stubGlobal('SystemInfo', { platform: 'Android' });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('sets the material’s CSS variables as its attributes change', () => {
      element = blurView();
      element.updateBlurMaterial();
      expect(globalThis.__SetInlineStyles).toHaveBeenLastCalledWith(
        fakeRef,
        NONE,
      );

      element.setAttribute('blur-effect', 'dark');
      element.setAttribute('blur-radius', '16px');
      expect(globalThis.__SetInlineStyles).toHaveBeenLastCalledWith(
        fakeRef,
        DARK,
      );

      element.removeAttribute('blur-radius');
      expect(globalThis.__SetInlineStyles).toHaveBeenLastCalledWith(
        fakeRef,
        NONE,
      );
    });

    it('writes nothing while the material stays the same', () => {
      element = blurView();
      element.setAttribute('blur-effect', 'dark');
      vi.mocked(globalThis.__SetInlineStyles).mockClear();
      element.setAttribute('blur-effect', 'dark');
      element.setAttribute('glass-style', 'clear');
      expect(globalThis.__SetInlineStyles).not.toHaveBeenCalled();
    });

    it('ignores attributes the material doesn’t depend on', () => {
      element = blurView();
      element.setAttribute('blur-sampling', 4);
      expect(globalThis.__SetInlineStyles).not.toHaveBeenCalled();
    });

    it('puts the app’s own inline style after its variables', () => {
      element = blurView();
      element.setInlineStyles('width: 10px');
      expect(globalThis.__SetInlineStyles).toHaveBeenLastCalledWith(
        fakeRef,
        'width: 10px',
      );

      element.setAttribute('blur-effect', 'dark');
      element.setAttribute('blur-radius', '16px');
      expect(globalThis.__SetInlineStyles).toHaveBeenLastCalledWith(
        fakeRef,
        `${DARK}; width: 10px`,
      );

      element.setInlineStyles('width: 20px');
      expect(globalThis.__SetInlineStyles).toHaveBeenLastCalledWith(
        fakeRef,
        `${DARK}; width: 20px`,
      );

      // Removing the style attribute keeps the variables.
      element.setInlineStyles(null as unknown as string);
      expect(globalThis.__SetInlineStyles).toHaveBeenLastCalledWith(
        fakeRef,
        DARK,
      );
    });

    it('puts [style.x] styles back after replacing the inline style', () => {
      element = blurView();
      element.setStyle('opacity', 0.5);
      vi.mocked(globalThis.__AddInlineStyle).mockClear();

      element.setAttribute('blur-effect', 'dark');

      // In the string, after the material's variables (see #setsVariables).
      expect(globalThis.__SetInlineStyles).toHaveBeenLastCalledWith(
        fakeRef,
        expect.stringMatching(/^--angular-lynx-blur-.*; opacity: 0\.5$/),
      );
      expect(globalThis.__AddInlineStyle).not.toHaveBeenCalled();
    });

    it('leaves iOS’s blur-views alone', () => {
      vi.stubGlobal('SystemInfo', { platform: 'iOS' });
      element = blurView();
      element.updateBlurMaterial();
      element.setAttribute('blur-effect', 'dark');
      expect(globalThis.__SetInlineStyles).not.toHaveBeenCalled();
    });

    it('leaves other elements alone', () => {
      element = new LynxElement(fakeRef);
      element.tagName = 'view';
      element.setAttribute('blur-effect', 'dark');
      expect(globalThis.__SetInlineStyles).not.toHaveBeenCalled();
    });
  });

  it('addEventListener with bindtap calls __AddEvent with bindEvent', () => {
    element = new LynxElement(fakeRef);
    const cb = vi.fn();

    element.addEventListener('bindtap', cb);

    expect(globalThis.__AddEvent).toHaveBeenCalledWith(
      fakeRef,
      'bindEvent',
      'tap',
      // value is the internal wrapper around cb (see event-method shim), not
      // cb itself — assert its shape rather than identity.
      { type: 'worklet', value: expect.any(Function) },
    );
  });

  it('addEventListener with catchtap calls __AddEvent with catchEvent', () => {
    element = new LynxElement(fakeRef);
    const cb = vi.fn();

    element.addEventListener('catchtap', cb);

    expect(globalThis.__AddEvent).toHaveBeenCalledWith(
      fakeRef,
      'catchEvent',
      'tap',
      { type: 'worklet', value: expect.any(Function) },
    );
  });

  it('addEventListener with capture-bindtap calls __AddEvent with capture-bindEvent', () => {
    element = new LynxElement(fakeRef);
    const cb = vi.fn();

    element.addEventListener('capture-bindtap', cb);

    expect(globalThis.__AddEvent).toHaveBeenCalledWith(
      fakeRef,
      'capture-bindEvent',
      'tap',
      { type: 'worklet', value: expect.any(Function) },
    );
  });

  it('addEventListener with capture-catchtap calls __AddEvent with capture-catchEvent', () => {
    element = new LynxElement(fakeRef);
    const cb = vi.fn();

    element.addEventListener('capture-catchtap', cb);

    expect(globalThis.__AddEvent).toHaveBeenCalledWith(
      fakeRef,
      'capture-catchEvent',
      'tap',
      { type: 'worklet', value: expect.any(Function) },
    );
  });

  it('addEventListener with global-bindtap calls __AddEvent with global-bindEvent', () => {
    element = new LynxElement(fakeRef);
    const cb = vi.fn();

    element.addEventListener('global-bindtap', cb);

    expect(globalThis.__AddEvent).toHaveBeenCalledWith(
      fakeRef,
      'global-bindEvent',
      'tap',
      { type: 'worklet', value: expect.any(Function) },
    );
  });

  // The document's listener on the page (see global-events/native-source.ts).
  it('runs a trailing listener after the others, whenever they were added', () => {
    element = new LynxElement(fakeRef);
    const order: string[] = [];
    const removeTrailing = element.addTrailingEventListener('bindtap', () =>
      order.push('trailing'),
    );
    element.addEventListener('bindtap', () => order.push('first'));
    element.addEventListener('click', () => order.push('second'));

    const [, , , handler] = vi.mocked(globalThis.__AddEvent).mock.calls.at(-1)!;
    (handler as { value: (event: object) => void }).value({});
    expect(order).toEqual(['first', 'second', 'trailing']);

    removeTrailing();
    order.length = 0;
    (handler as { value: (event: object) => void }).value({});
    expect(order).toEqual(['first', 'second']);
  });

  // Angular resolves document:, window: and body: listeners from it.
  it('is in the document stand-in, whose window is the global', () => {
    element = new LynxElement(fakeRef);
    expect(element.ownerDocument).toBe(globalEvents().document);
    expect(element.ownerDocument.defaultView).toBe(globalThis);
  });

  it('is found by its unique id, the way a touch names it', () => {
    element = new LynxElement(fakeRef);
    expect(LynxElement.byUniqueId(__GetElementUniqueID(fakeRef))).toBe(element);
    expect(LynxElement.byUniqueId(-1)).toBeUndefined();
  });

  describe('its registry, once an element is collected', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    /**
     * Loads LynxElement again under WeakRefs whose targets the test can
     * collect, as the engine would once nothing else holds them, and which
     * count how often they're read.
     */
    const withCollection = async () => {
      const collected = new Set<object>();
      const reads = { count: 0 };
      const made = { count: 0 };
      vi.stubGlobal(
        'WeakRef',
        class<T extends object> {
          readonly #target: T;
          constructor(target: T) {
            made.count++;
            this.#target = target;
          }
          deref(): T | undefined {
            reads.count++;
            return collected.has(this.#target) ? undefined : this.#target;
          }
        },
      );
      vi.resetModules();
      const fresh = await import('./lynx-element');
      /**
       * Collects `target`, as the engine would.
       */
      const collect = (target: object): void => {
        collected.add(target);
      };
      return {
        LynxElement: fresh.LynxElement,
        // The end of a cycle, which holds weakly what isn't in the page.
        settle: fresh.processPendingRemovals,
        collect,
        reads,
        made,
      };
    };

    it('no longer finds it', async () => {
      const { LynxElement: Fresh, collect, settle } = await withCollection();
      const collectedElement = new Fresh(fakeRef);
      const id = __GetElementUniqueID(fakeRef);
      expect(Fresh.byUniqueId(id)).toBe(collectedElement);
      settle();

      collect(collectedElement);
      expect(Fresh.byUniqueId(id)).toBeUndefined();
      // A new wrapper for the native element is the canonical one.
      const next = new Fresh(fakeRef);
      expect(Fresh.byUniqueId(id)).toBe(next);
    });

    it('keeps the entry of a newer element with the same id', async () => {
      const { LynxElement: Fresh, collect, settle } = await withCollection();
      const older = new Fresh(fakeRef);
      const id = __GetElementUniqueID(fakeRef);
      // Native ids are reused: a newer element is registered under the id
      // before the older one is collected.
      const newer = new Fresh(fakeRef);
      settle();

      collect(older);
      expect(Fresh.byUniqueId(id)).toBe(newer);
    });

    // Without a FinalizationRegistry, the collected wrappers' entries are
    // swept out as the registry grows, so it doesn't keep one for every
    // element the app ever made.
    it('sweeps out the entries of collected elements as it grows', async () => {
      const {
        LynxElement: Fresh,
        collect,
        reads,
        settle,
      } = await withCollection();
      const elements = Array.from(
        { length: 1024 },
        () => new Fresh({} as ElementRef),
      );
      settle();
      for (const dropped of elements.slice(0, 1000)) collect(dropped);
      // Not swept yet: refreshSafeAreaInsets reads every entry.
      reads.count = 0;
      Fresh.refreshSafeAreaInsets();
      expect(reads.count).toBe(1024);

      // One more is past what it holds before sweeping, which the end of
      // the cycle does.
      const added = new Fresh({} as ElementRef);
      settle();
      reads.count = 0;
      Fresh.refreshSafeAreaInsets();
      expect(reads.count).toBe(25);
      expect(Fresh.byUniqueId(__GetElementUniqueID(added.element))).toBe(added);
      expect(
        Fresh.byUniqueId(__GetElementUniqueID(elements[1023]!.element)),
      ).toBe(elements[1023]);
    });
  });

  it('addEventListener with unrecognized event does not call __AddEvent', () => {
    element = new LynxElement(fakeRef);
    const cb = vi.fn();

    const cleanup = element.addEventListener('mousedown', cb);

    expect(globalThis.__AddEvent).not.toHaveBeenCalled();
    expect(typeof cleanup).toBe('function');
    cleanup();
  });

  it('cleanup function replaces the native handler with one that does nothing', () => {
    element = new LynxElement(fakeRef);
    const cb = vi.fn();

    const cleanup = element.addEventListener('bindtap', cb);
    (globalThis.__AddEvent as ReturnType<typeof vi.fn>).mockClear();
    cleanup();

    expect(globalThis.__AddEvent).toHaveBeenCalledWith(
      fakeRef,
      'bindEvent',
      'tap',
      NO_HANDLER,
    );
  });

  it('cleanup function removes a global-bind handler with undefined', () => {
    // Lynx keeps global-bind handlers apart, where undefined removes them.
    element = new LynxElement(fakeRef);

    const cleanup = element.addEventListener('global-bindtap', vi.fn());
    (globalThis.__AddEvent as ReturnType<typeof vi.fn>).mockClear();
    cleanup();

    expect(globalThis.__AddEvent).toHaveBeenCalledWith(
      fakeRef,
      'global-bindEvent',
      'tap',
      undefined,
    );
  });

  describe('click listeners', () => {
    it('hear a tap, bubbling, as Lynx for Web maps them', () => {
      // Angular's RouterLink listens for `click` on its host. A Lynx element
      // fires `tap` instead, so without the alias a routerLink did nothing.
      element = new LynxElement(fakeRef);
      element.addEventListener('click', vi.fn());

      expect(globalThis.__AddEvent).toHaveBeenCalledWith(
        fakeRef,
        'bindEvent',
        'tap',
        { type: 'worklet', value: expect.any(Function) },
      );
    });
  });

  describe('DOM event names', () => {
    const addEvent = () => globalThis.__AddEvent as ReturnType<typeof vi.fn>;
    const nativeHandler = (): ((event: unknown) => unknown) =>
      (addEvent().mock.calls.at(-1)![3] as { value: (e: unknown) => unknown })
        .value;

    it('hear the Lynx event of the same name, bubbling, as bind does', () => {
      element = new LynxElement(fakeRef);
      for (const name of ['input', 'focus', 'blur', 'load', 'error']) {
        element.addEventListener(name, vi.fn());
        expect(addEvent()).toHaveBeenLastCalledWith(
          fakeRef,
          'bindEvent',
          name,
          expect.anything(),
        );
      }
    });

    it('hear the return key for an Enter key event', () => {
      element = new LynxElement(fakeRef);
      element.addEventListener('keyup.enter', vi.fn());

      expect(addEvent()).toHaveBeenLastCalledWith(
        fakeRef,
        'bindEvent',
        'confirm',
        expect.anything(),
      );
    });

    it('ignore a name a phone never sends, which the web preview would', () => {
      element = new LynxElement(fakeRef);
      element.addEventListener('mousedown', vi.fn());
      element.addEventListener('keydown', vi.fn());

      expect(addEvent()).not.toHaveBeenCalled();
    });

    it("give a text field's event its text in target.value, as on the web", () => {
      element = new LynxElement(fakeRef);
      const onInput = vi.fn((event: any) => event.target.value);
      element.addEventListener('input', onInput);

      nativeHandler()({
        type: 'input',
        detail: { value: 'Ada' },
        target: { uid: 1 },
      });

      expect(onInput).toHaveReturnedWith('Ada');
    });

    it('leave a target’s own value, and an event with no target, alone', () => {
      element = new LynxElement(fakeRef);
      const onInput = vi.fn((event: any) => event.target?.value);
      element.addEventListener('bindinput', onInput);

      nativeHandler()({
        type: 'input',
        detail: { value: 'typed' },
        target: { value: 'own' },
      });
      nativeHandler()({ type: 'input', detail: { value: 'typed' } });
      nativeHandler()({
        type: 'input',
        detail: { value: 'typed' },
        target: Object.freeze({ uid: 1 }),
      });

      expect(onInput.mock.results.map((r) => r.value)).toEqual([
        'own',
        undefined,
        undefined,
      ]);
    });
  });

  describe('several listeners for one event', () => {
    const addEvent = () => globalThis.__AddEvent as ReturnType<typeof vi.fn>;
    /**
     * The handler most recently registered natively, as Lynx would call it.
     */
    const nativeHandler = (): ((event: unknown) => unknown) =>
      (addEvent().mock.calls.at(-1)![3] as { value: (e: unknown) => unknown })
        .value;

    it('registers one native handler that runs them all, in order', () => {
      // Native Lynx keeps one handler per event name, so a routerLink's click
      // listener next to a template's (bindtap) used to replace it.
      element = new LynxElement(fakeRef);
      const calls: string[] = [];
      element.addEventListener('bindtap', () => calls.push('template'));
      element.addEventListener('click', () => calls.push('routerLink'));

      expect(addEvent()).toHaveBeenCalledTimes(1);
      nativeHandler()({ type: 'tap' });
      expect(calls).toEqual(['template', 'routerLink']);
    });

    it('runs the other listeners when one throws, then throws its error to native', () => {
      element = new LynxElement(fakeRef);
      const ran: string[] = [];
      element.addEventListener('bindscroll', () => {
        throw new Error('script failed');
      });
      element.addEventListener('bindscroll', () => ran.push('template'));
      element.addEventListener('bindscroll', () => {
        throw new Error('observer failed');
      });
      element.addEventListener('bindscroll', () => ran.push('observer'));

      // The first error, as when it was the only handler.
      expect(() => nativeHandler()({ type: 'scroll' })).toThrow(
        'script failed',
      );
      expect(ran).toEqual(['template', 'observer']);
    });

    it('keeps the stop bits a listener returns for native, whatever the listeners after it return', () => {
      element = new LynxElement(fakeRef);
      // A main-thread script stopping the event (Lynx's EventResult bits),
      // then the template's listener and an observer's.
      element.addEventListener('bindtap', () => ({ eventReturnResult: 1 }));
      element.addEventListener('bindtap', () => undefined);
      element.addEventListener('bindtap', () => ({ eventReturnResult: 2 }));
      element.addEventListener('bindtap', () => 'last');

      expect(nativeHandler()({ type: 'tap' })).toEqual({
        eventReturnResult: 3,
      });
    });

    it("returns the last listener's result when it already has every stop bit", () => {
      element = new LynxElement(fakeRef);
      const last = { eventReturnResult: 1 };
      element.addEventListener('bindtap', () => ({ eventReturnResult: 1 }));
      element.addEventListener('bindtap', () => last);

      expect(nativeHandler()({ type: 'tap' })).toBe(last);
    });

    it('keeps the handler while a listener is left, and removes it after the last', () => {
      element = new LynxElement(fakeRef);
      const first = vi.fn();
      const second = vi.fn();
      const removeFirst = element.addEventListener('bindtap', first);
      const removeSecond = element.addEventListener('bindtap', second);
      const handler = nativeHandler();

      removeFirst();
      expect(addEvent()).toHaveBeenCalledTimes(1);
      handler({ type: 'tap' });
      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledTimes(1);

      removeSecond();
      expect(addEvent()).toHaveBeenLastCalledWith(
        fakeRef,
        'bindEvent',
        'tap',
        NO_HANDLER,
      );
    });

    it('does nothing when a listener is removed twice', () => {
      element = new LynxElement(fakeRef);
      const remove = element.addEventListener('bindtap', vi.fn());
      remove();
      addEvent().mockClear();

      remove();

      expect(addEvent()).not.toHaveBeenCalled();
    });

    it('registers catch when any listener catches, and bind again once it goes', () => {
      element = new LynxElement(fakeRef);
      element.addEventListener('click', vi.fn());
      const removeCatch = element.addEventListener('catchtap', vi.fn());

      // The old registration is removed before the new one replaces it.
      expect(
        addEvent()
          .mock.calls.slice(1)
          .map((call) => call[1]),
      ).toEqual(['bindEvent', 'catchEvent']);
      expect(addEvent().mock.calls[1]![3]).toEqual(NO_HANDLER);

      removeCatch();
      expect(addEvent()).toHaveBeenLastCalledWith(fakeRef, 'bindEvent', 'tap', {
        type: 'worklet',
        value: expect.any(Function),
      });
    });

    it('registers capture only when every listener captures', () => {
      element = new LynxElement(fakeRef);
      element.addEventListener('capture-bindtap', vi.fn());
      element.addEventListener('capture-catchtap', vi.fn());
      expect(addEvent()).toHaveBeenLastCalledWith(
        fakeRef,
        'capture-catchEvent',
        'tap',
        expect.anything(),
      );

      element.addEventListener('bindtap', vi.fn());
      expect(addEvent()).toHaveBeenLastCalledWith(
        fakeRef,
        'catchEvent',
        'tap',
        expect.anything(),
      );
    });

    it('keeps capture-bind for capture listeners that only bind', () => {
      element = new LynxElement(fakeRef);
      element.addEventListener('capture-bindtap', vi.fn());
      element.addEventListener('capture-bindtap', vi.fn());

      expect(addEvent()).toHaveBeenCalledTimes(1);
      expect(addEvent()).toHaveBeenLastCalledWith(
        fakeRef,
        'capture-bindEvent',
        'tap',
        expect.anything(),
      );
    });

    it('keeps global events apart from the element’s own', () => {
      // Lynx stores global-bind handlers in a map of their own.
      element = new LynxElement(fakeRef);
      element.addEventListener('bindtap', vi.fn());
      element.addEventListener('global-bindtap', vi.fn());

      expect(addEvent().mock.calls.map((call) => call[1])).toEqual([
        'bindEvent',
        'global-bindEvent',
      ]);
    });

    it('removes a listener through removeEventListener, as the DOM does', () => {
      // Angular's @defer triggers add their listeners to the element
      // directly, and remove them this way.
      element = new LynxElement(fakeRef);
      const onClick = vi.fn();
      const onTap = vi.fn();
      element.addEventListener('click', onClick);
      element.addEventListener('bindtap', onTap);

      element.removeEventListener('click', onClick);
      // Names Lynx has no event for, and listeners never added, are ignored.
      element.removeEventListener('keydown', onClick);
      element.removeEventListener('bindtap', vi.fn());
      nativeHandler()({ type: 'tap' });

      expect(onClick).not.toHaveBeenCalled();
      expect(onTap).toHaveBeenCalledTimes(1);

      element.removeEventListener('bindtap', onTap);
      expect(addEvent()).toHaveBeenLastCalledWith(
        fakeRef,
        'bindEvent',
        'tap',
        NO_HANDLER,
      );
    });

    it('skips a listener that an earlier one removed, as the DOM does', () => {
      element = new LynxElement(fakeRef);
      const second = vi.fn();
      let removeSecond = () => {};
      element.addEventListener('bindtap', () => removeSecond());
      removeSecond = element.addEventListener('bindtap', second);

      nativeHandler()({ type: 'tap' });

      expect(second).not.toHaveBeenCalled();
    });

    it('still runs the next listener when one removes itself', () => {
      element = new LynxElement(fakeRef);
      const second = vi.fn();
      let removeFirst = () => {};
      removeFirst = element.addEventListener('bindtap', () => removeFirst());
      element.addEventListener('bindtap', second);

      nativeHandler()({ type: 'tap' });

      expect(second).toHaveBeenCalledTimes(1);
    });
  });

  describe('addEventListener event-method shims', () => {
    /**
     * Grabs the wrapper function LynxElement registered with __AddEvent — this
     * is what the native engine invokes when the event fires.
     */
    const registeredListener = (): ((event: unknown) => unknown) => {
      const calls = (globalThis.__AddEvent as ReturnType<typeof vi.fn>).mock
        .calls;
      const lastArg = calls[calls.length - 1]![3] as { value: unknown };
      return lastArg.value as (event: unknown) => unknown;
    };

    it('does not throw when a handler calls stopPropagation() on a bare Lynx event', () => {
      // Regression: Lynx background-thread event objects have no
      // stopPropagation(), so `$event.stopPropagation()` used to throw
      // "not a function" — the crash reported for the nav-drawer catchtap.
      element = new LynxElement(fakeRef);
      const cb = vi.fn((event: any) => event.stopPropagation());

      element.addEventListener('catchtap', cb);
      const lynxEvent = { type: 'tap' }; // bare native event, no methods

      expect(() => registeredListener()(lynxEvent)).not.toThrow();
      expect(cb).toHaveBeenCalledWith(lynxEvent);
    });

    it('injects callable stopPropagation/preventDefault/stopImmediatePropagation shims', () => {
      element = new LynxElement(fakeRef);
      let received: any;
      const cb = vi.fn((event: any) => {
        received = event;
      });

      element.addEventListener('bindtap', cb);
      registeredListener()({ type: 'tap' });

      expect(typeof received.stopPropagation).toBe('function');
      expect(typeof received.preventDefault).toBe('function');
      expect(typeof received.stopImmediatePropagation).toBe('function');
      // preventDefault() has nothing to prevent; none of them throws.
      expect(() => received.preventDefault()).not.toThrow();
      expect(() => received.stopImmediatePropagation()).not.toThrow();
    });

    it('does not clobber event methods that already exist', () => {
      // An event with a stopPropagation() of its own still has it called,
      // beside the one that stops the event for the elements above.
      element = new LynxElement(fakeRef);
      const realStop = vi.fn();
      const cb = vi.fn((event: any) => event.stopPropagation());

      element.addEventListener('catchtap', cb);
      registeredListener()({ type: 'tap', stopPropagation: realStop });

      expect(realStop).toHaveBeenCalledTimes(1);
    });

    it('does not clobber preventDefault or stopImmediatePropagation when they already exist', () => {
      // Same rationale as stopPropagation: main-thread-script contexts expose
      // real preventDefault / stopImmediatePropagation implementations that
      // the shim must not overwrite.
      element = new LynxElement(fakeRef);
      const realPrevent = vi.fn();
      const realStopImmediate = vi.fn();
      const cb = vi.fn((event: any) => {
        event.preventDefault();
        event.stopImmediatePropagation();
      });

      element.addEventListener('bindtap', cb);
      registeredListener()({
        type: 'tap',
        stopPropagation: () => {},
        preventDefault: realPrevent,
        stopImmediatePropagation: realStopImmediate,
      });

      expect(realPrevent).toHaveBeenCalledTimes(1);
      expect(realStopImmediate).toHaveBeenCalledTimes(1);
    });

    it('stops an event whose own stopPropagation() it kept', () => {
      element = new LynxElement(fakeRef);
      const realStop = vi.fn();
      element.addEventListener('bindtap', (event: any) =>
        event.stopPropagation(),
      );
      const event = { type: 'tap', stopPropagation: realStop };

      expect(registeredListener()(event)).toEqual({ eventReturnResult: 1 });
      expect(realStop).toHaveBeenCalledTimes(1);
      // Heard again, as on Lynx for Web by the next element, it isn't
      // wrapped twice.
      const kept = event.stopPropagation;
      registeredListener()(event);
      expect(event.stopPropagation).toBe(kept);
    });

    it('returns the handler return value (Angular return-false path)', () => {
      element = new LynxElement(fakeRef);
      const cb = vi.fn(() => false);

      element.addEventListener('bindtap', cb);

      expect(registeredListener()({ type: 'tap' })).toBe(false);
    });

    it('tolerates non-object event payloads', () => {
      element = new LynxElement(fakeRef);
      const cb = vi.fn();

      element.addEventListener('bindtap', cb);

      expect(() => registeredListener()(undefined)).not.toThrow();
      expect(cb).toHaveBeenCalledWith(undefined);
    });
  });
  describe('stopPropagation()', () => {
    const addEvent = () => globalThis.__AddEvent as ReturnType<typeof vi.fn>;
    /**
     * The handler registered natively for `target`'s event `name`, as Lynx
     * would call it.
     */
    const handlerOf = (
      target: ElementRef,
      name = 'tap',
    ): ((event: unknown) => unknown) =>
      (
        addEvent()
          .mock.calls.filter((call) => call[0] === target && call[2] === name)
          .at(-1)![3] as { value: (e: unknown) => unknown }
      ).value;

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("asks native to stop the event, and still runs the element's other listeners", () => {
      // Lynx skips every other element's handler when a worklet handler
      // returns kStopPropagationBit (TouchEventHandler::HandleEventOperations).
      element = new LynxElement(fakeRef);
      const after = vi.fn();
      element.addEventListener('click', (event: any) =>
        event.stopPropagation(),
      );
      element.addEventListener('bindtap', after);

      expect(handlerOf(fakeRef)({ type: 'tap' })).toEqual({
        eventReturnResult: 1,
      });
      expect(after).toHaveBeenCalledTimes(1);
    });

    it("stopImmediatePropagation() skips the element's other listeners too", () => {
      element = new LynxElement(fakeRef);
      const after = vi.fn();
      element.addEventListener('bindtap', (event: any) =>
        event.stopImmediatePropagation(),
      );
      element.addEventListener('bindtap', after);

      expect(handlerOf(fakeRef)({ type: 'tap' })).toEqual({
        eventReturnResult: 3,
      });
      expect(after).not.toHaveBeenCalled();
    });

    it('stops nothing from a listener that returned false', () => {
      // Angular's wrapper calls preventDefault() for it, which stops nothing.
      element = new LynxElement(fakeRef);
      element.addEventListener('bindtap', () => false);

      expect(handlerOf(fakeRef)({ type: 'tap' })).toBe(false);
    });

    it('does nothing once the listeners have run', async () => {
      // As a DOM event's, after its dispatch.
      element = new LynxElement(fakeRef);
      let later: Promise<void> = Promise.resolve();
      element.addEventListener('bindtap', (event: any) => {
        later = Promise.resolve().then(() => event.stopPropagation());
      });
      const event = { type: 'tap' };

      expect(handlerOf(fakeRef)(event)).toBeUndefined();
      await later;
      expect(handlerOf(fakeRef)(event)).toBeUndefined();
    });

    it('stops the event at the element whose listener asked, inside another dispatch', () => {
      // A listener that makes another element's listeners run, then stops
      // its own event.
      element = new LynxElement(fakeRef);
      const innerRef = {} as ElementRef;
      const inner = new LynxElement(innerRef);
      inner.addEventListener('bindtap', () => undefined);
      element.addEventListener('bindtap', (event: any) => {
        handlerOf(innerRef)({ type: 'tap' });
        event.stopPropagation();
      });

      expect(handlerOf(fakeRef)({ type: 'tap' })).toEqual({
        eventReturnResult: 1,
      });
    });

    it("keeps the document's bubbling listeners from hearing it", () => {
      element = new LynxElement(fakeRef);
      const stopBubbling = vi.spyOn(globalEvents(), 'stopBubbling');
      element.addEventListener('click', (event: any) =>
        event.stopPropagation(),
      );
      element.addEventListener('bindtouchstart', (event: any) =>
        event.stopPropagation(),
      );

      handlerOf(fakeRef)({ type: 'tap' });
      expect(stopBubbling).toHaveBeenLastCalledWith('click');
      handlerOf(fakeRef, 'touchstart')({ type: 'touchstart' });
      expect(stopBubbling).toHaveBeenLastCalledWith('touchstart');
      stopBubbling.mockRestore();
    });

    it("stops the document's listeners before a later listener of the element runs, once", () => {
      // The page's own last listener is the one that delivers the event to
      // the document and the window (GlobalEvents.late): a page or `body:`
      // listener before it that stops the event keeps them from hearing it.
      element = new LynxElement(fakeRef);
      const order: string[] = [];
      const stopBubbling = vi
        .spyOn(globalEvents(), 'stopBubbling')
        .mockImplementation(() => order.push('stop'));
      element.addEventListener('click', (event: any) => {
        order.push('first');
        event.stopPropagation();
        event.stopPropagation();
      });
      element.addEventListener('bindtap', (event: any) => {
        order.push('late');
        event.stopPropagation();
      });

      handlerOf(fakeRef)({ type: 'tap' });

      expect(order).toEqual(['first', 'stop', 'late']);
      stopBubbling.mockRestore();
    });

    it("leaves the document hearing an event a global-bind listener's stop or a catch alone stopped", () => {
      element = new LynxElement(fakeRef);
      const stopBubbling = vi.spyOn(globalEvents(), 'stopBubbling');
      element.addEventListener('global-bindtap', (event: any) =>
        event.stopPropagation(),
      );
      handlerOf(fakeRef)({ type: 'tap' });

      const otherRef = {} as ElementRef;
      new LynxElement(otherRef).addEventListener('catchtap', () => undefined);
      handlerOf(otherRef)({ type: 'tap' });

      expect(stopBubbling).not.toHaveBeenCalled();
      stopBubbling.mockRestore();
    });

    describe('on Lynx for Web', () => {
      beforeEach(() => {
        // web-core ignores what a handler returns, and hands each element on
        // the path the same event object (dispatch_event_by_path).
        vi.stubGlobal('__WEB__', true);
        globalThis.__GetParent = vi.fn(() => null);
      });

      it('keeps the event from the elements after the one that stopped it, but not from a global-bind listener', () => {
        const childRef = {} as ElementRef;
        const parentRef = {} as ElementRef;
        const pageRef = {} as ElementRef;
        const log: string[] = [];
        const child = new LynxElement(childRef);
        const parent = new LynxElement(parentRef);
        const page = new LynxElement(pageRef);
        child.addEventListener('click', (event: any) => {
          log.push('child');
          event.stopPropagation();
        });
        child.addEventListener('bindtap', () => log.push('child again'));
        parent.addEventListener('click', () => log.push('parent'));
        page.addEventListener('global-bindtap', () => log.push('global'));
        const event = { type: 'tap' };

        handlerOf(childRef)(event);
        expect(handlerOf(parentRef)(event)).toBeUndefined();
        handlerOf(pageRef)(event);

        expect(log).toEqual(['child', 'child again', 'global']);
      });

      it('lets the element that stopped an event hear it again', () => {
        // Its capture and bubbling halves, were they registered apart.
        const listener = vi.fn((event: any) => event.stopPropagation());
        new LynxElement(fakeRef).addEventListener('click', listener);
        const event = { type: 'tap' };

        handlerOf(fakeRef)(event);
        handlerOf(fakeRef)(event);

        expect(listener).toHaveBeenCalledTimes(2);
      });

      it('runs the listeners for an event that came without an object', () => {
        const listener = vi.fn();
        new LynxElement(fakeRef).addEventListener('click', listener);

        handlerOf(fakeRef)(undefined);

        expect(listener).toHaveBeenCalledWith(undefined);
      });

      it('lets an event nothing stopped reach every element', () => {
        const childRef = {} as ElementRef;
        const parentRef = {} as ElementRef;
        const log: string[] = [];
        new LynxElement(childRef).addEventListener('click', () =>
          log.push('child'),
        );
        new LynxElement(parentRef).addEventListener('click', () =>
          log.push('parent'),
        );
        const event = { type: 'tap' };

        handlerOf(childRef)(event);
        handlerOf(parentRef)(event);

        expect(log).toEqual(['child', 'parent']);
      });
    });
  });
});
