// cspell:words Diminuer
import {
  Component,
  type EnvironmentProviders,
  type Provider,
  signal,
} from '@angular/core';
import { FormControl, FormsModule, ReactiveFormsModule } from '@angular/forms';
import { FormField, form } from '@angular/forms/signals';
import {
  fireEvent,
  render,
  waitForUpdate,
} from '@blotch/angular-lynx-testing-library';
import {
  LYNX_ELEMENTS,
  LynxAccessibilitySettings,
  LynxHaptics,
  provideAccessibilityWords,
} from '@blotch/angular-lynx';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireLynxEvent } from '../../../test-utils/fire-lynx-event';
import { provideGlass } from '../glass/glass-design';
import { provideIconTheme } from '../icon/icon-theme';
import { UiSlider, type SliderVariant } from './slider';

@Component({
  imports: [LYNX_ELEMENTS, UiSlider],
  template: `
    <view>
      <ui-slider
        [(value)]="value"
        [min]="min()"
        [max]="max()"
        [step]="step()"
        [disabled]="disabled()"
        [variant]="variant()"
        [valueText]="valueText()"
        accessibility-label="Volume"
        class="mt-2"
        (changed)="changes.push($event)"
        (touch)="touches = touches + 1"
      />
    </view>
  `,
})
class SliderHost {
  readonly value = signal(50);
  readonly min = signal<number | undefined>(0);
  readonly max = signal<number | undefined>(100);
  readonly step = signal(1);
  readonly disabled = signal(false);
  readonly variant = signal<SliderVariant>('default');
  readonly valueText = signal<((value: number) => string) | undefined>(
    undefined,
  );
  readonly changes: number[] = [];
  touches = 0;
}

/**
 * A screen with a slider whose value it takes once a drag ends, which counts
 * how often Angular checks it: its template calls `check()` each time.
 */
@Component({
  imports: [LYNX_ELEMENTS, UiSlider],
  template: `
    <view>
      <text>{{ check() }}</text>
      <ui-slider
        [value]="volume()"
        (changed)="volume.set($event)"
        accessibility-label="Volume"
      />
    </view>
  `,
})
class CountingHost {
  readonly volume = signal(50);
  checks = 0;

  check(): string {
    this.checks++;
    return 'Sound';
  }
}

/** Accessibility settings a test can change, as the host app would. */
const settings = {
  reduceMotion: signal(false),
  reduceTransparency: signal(false),
  increaseContrast: signal(false),
};

const IOS_26 = { platform: 'iOS', osVersion: '26.0' };
const IOS_18 = { platform: 'iOS', osVersion: '18.5' };
const ANDROID = { platform: 'Android', osVersion: '15' };
const WEB = { platform: 'web', osVersion: '' };

/** The width the slider is laid out at. */
const WIDTH = 300;

/**
 * The Lynx function that runs an element's UI methods, such as measuring it
 * (`boundingClientRect`). The testing library defines it on the global
 * object.
 */
type InvokeUIMethod = {
  __InvokeUIMethod: (
    element: Element,
    method: string,
    params: Record<string, unknown>,
    callback: (result: { code: number; data?: unknown }) => void,
  ) => void;
};

const style = (element: Element, name: string) =>
  (element as HTMLElement).style.getPropertyValue(name);

/**
 * Renders the slider on a platform (none for no SystemInfo) and lays it out
 * at WIDTH, as Lynx reports its size after the first frame.
 */
const renderSlider = async (
  platform?: { platform: string; osVersion: string },
  providers: (Provider | EnvironmentProviders)[] = [],
) => {
  vi.stubGlobal('SystemInfo', platform);
  const result = await render(SliderHost, {
    providers: [
      { provide: LynxAccessibilitySettings, useValue: settings },
      ...providers,
    ],
  });
  const host = result.componentRef.instance as SliderHost;
  const slider = result.getByRole('slider', { name: 'Volume' });
  const [track, fill] = Array.from(slider.children);
  const thumb = slider.lastElementChild!;
  fireEvent.layoutchange(slider, { detail: { width: WIDTH, height: 20 } });
  await waitForUpdate();
  const update = async (change: () => void) => {
    change();
    await waitForUpdate();
  };
  /**
   * Touches the slider at x (from its left edge, as Lynx gives it).
   */
  const touch = async (kind: 'touchstart' | 'touchmove', x: number, y = 10) => {
    fireEvent[kind](slider, { touches: [{ x, y }] });
    await waitForUpdate();
  };
  const lift = async (kind: 'touchend' | 'touchcancel' = 'touchend') => {
    fireEvent[kind](slider);
    await waitForUpdate();
  };
  const tap = async () => {
    fireEvent.tap(slider);
    await waitForUpdate();
  };
  return {
    ...result,
    host,
    slider,
    track: track!,
    fill: fill!,
    thumb,
    update,
    touch,
    lift,
    tap,
  };
};

describe('UiSlider', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    settings.reduceMotion.set(false);
    settings.reduceTransparency.set(false);
  });

  // Static attributes land on a component's host too (issue #181): the
  // margin applies once, and only the slider itself is named Volume.
  it('puts its class and accessibility label on one element each', async () => {
    const { container, slider, getAllByAccessibilityLabel } =
      await renderSlider();
    expect([...container.querySelectorAll('.mt-2')]).toEqual([
      slider.parentElement,
    ]);
    expect(getAllByAccessibilityLabel('Volume')).toEqual([slider]);
  });

  it('shows its value on a track in the theme colors', async () => {
    const { slider, track, fill, thumb } = await renderSlider();

    expect(slider.parentElement!.classList).toContain('mt-2');
    expect(slider.classList).toContain('w-full');
    expect(style(slider, 'height')).toBe('20px');
    expect(track.classList).toContain('bg-secondary');
    expect(fill.classList).toContain('bg-primary');
    expect(thumb.classList).toContain('border-primary');
    // The thumb's 20px travel inset: 10 + 0.5 × (300 − 20).
    expect(style(thumb, 'transform')).toBe('translateX(150px)');
    expect(style(fill, 'width')).toBe('150px');
  });

  it('reads as an adjustable element with its value and actions', async () => {
    const { slider } = await renderSlider();

    expect(slider.getAttribute('accessibility-traits')).toBe('adjustable');
    expect(slider.getAttribute('accessibility-role-description')).toBe(
      'slider',
    );
    expect(slider.getAttribute('accessibility-value')).toBe('50%');
    expect(slider.getAttribute('accessibility-actions')).toBe(
      JSON.stringify(['Increase', 'Decrease']),
    );
    // Sideways swipes are the slider's, not the scroll view's.
    expect(slider.getAttribute('consume-slide-event')).toBe(
      JSON.stringify([
        [-45, 45],
        [135, 180],
        [-180, -135],
      ]),
    );
  });

  it('follows a drag of the thumb, keeping where the finger holds it', async () => {
    const { host, thumb, touch, lift, tap } = await renderSlider();

    // Picked up 4px right of its center, at 150.
    await touch('touchstart', 154);
    // Not yet a drag: the finger has to move past the slop.
    await touch('touchmove', 157);
    expect(host.value()).toBe(50);

    await touch('touchmove', 200);
    await touch('touchmove', 182);
    // The center goes to 178: (178 − 10) / 280 = 60%.
    expect(host.value()).toBe(60);
    expect(style(thumb, 'transform')).toBe('translateX(178px)');
    expect(style(thumb, 'transition')).not.toContain('transform');
    expect(host.changes).toEqual([]);

    await lift();
    expect(host.changes).toEqual([60]);
    expect(host.touches).toBe(1);

    // Lynx may send a tap after a short drag: it doesn't move the thumb.
    await tap();
    expect(host.changes).toEqual([60]);
  });

  it('ticks through the steps of a coarse slider as it drags, and taps at its ends', async () => {
    const haptics = {
      impact: vi.fn(),
      selection: vi.fn(),
      notification: vi.fn(),
    };
    const { host, update, touch, lift, tap } = await renderSlider(undefined, [
      { provide: LynxHaptics, useValue: haptics },
    ]);
    await update(() => host.step.set(25));

    // Picked up 4px right of its center, at 150 (50).
    await touch('touchstart', 154);
    await touch('touchmove', 160);
    expect(haptics.selection).not.toHaveBeenCalled();
    // The center at 220: (220 − 10) / 280 = 75%, the next step.
    await touch('touchmove', 224);
    expect(haptics.selection).toHaveBeenCalledTimes(1);
    // Past the end: 100, the slider's end, taps instead.
    await touch('touchmove', 320);
    expect(haptics.impact.mock.calls).toEqual([['light']]);
    // Still at the end, so nothing more.
    await touch('touchmove', 300);
    await lift();
    expect(haptics.selection).toHaveBeenCalledTimes(1);
    expect(haptics.impact).toHaveBeenCalledTimes(1);

    // A tap on the track glides the thumb there without feedback.
    await touch('touchstart', 40);
    await lift();
    await tap();
    expect(host.value()).toBe(0);
    expect(haptics.impact).toHaveBeenCalledTimes(1);
  });

  it("doesn't tick when a drag only snaps a value between steps onto the one it shows at", async () => {
    const haptics = {
      impact: vi.fn(),
      selection: vi.fn(),
      notification: vi.fn(),
    };
    const { host, update, touch } = await renderSlider(undefined, [
      { provide: LynxHaptics, useValue: haptics },
    ]);
    // 51 shows at 50, with the thumb's center at 150.
    await update(() => {
      host.step.set(25);
      host.value.set(51);
    });

    await touch('touchstart', 150);
    await touch('touchmove', 160);
    expect(host.value()).toBe(50);
    expect(haptics.selection).not.toHaveBeenCalled();

    // The next step does tick.
    await touch('touchmove', 220);
    expect(host.value()).toBe(75);
    expect(haptics.selection).toHaveBeenCalledTimes(1);
  });

  it('taps only at the ends of a slider with many steps', async () => {
    const haptics = {
      impact: vi.fn(),
      selection: vi.fn(),
      notification: vi.fn(),
    };
    const { host, touch, lift } = await renderSlider(undefined, [
      { provide: LynxHaptics, useValue: haptics },
    ]);

    await touch('touchstart', 150);
    await touch('touchmove', 200);
    await touch('touchmove', 100);
    expect(host.value()).toBe(32);
    expect(haptics.selection).not.toHaveBeenCalled();
    await touch('touchmove', -20);
    await lift();
    expect(host.value()).toBe(0);
    expect(haptics.impact.mock.calls).toEqual([['light']]);
  });

  // A finger sends a move for every frame it moves, and the mouse on the web
  // one for every pixel it passes over the slider. Each one had Angular check
  // the screen around the slider too, as it does for a template listener.
  it('moves without Angular checking the screen around it', async () => {
    vi.stubGlobal('SystemInfo', undefined);
    const result = await render(CountingHost, {
      providers: [{ provide: LynxAccessibilitySettings, useValue: settings }],
    });
    const host = result.componentRef.instance as CountingHost;
    const slider = result.getByRole('slider', { name: 'Volume' });
    fireEvent.layoutchange(slider, { detail: { width: WIDTH, height: 20 } });
    await waitForUpdate();
    const moveBy = async (send: (x: number) => void, xs: number[]) => {
      for (const x of xs) {
        send(x);
        await waitForUpdate();
      }
    };

    // The mouse passing over it, its button up, changes nothing.
    const before = host.checks;
    await moveBy(
      (x) => fireEvent.mousemove(slider, { x, y: 10, buttons: 0 }),
      [100, 120, 140, 160, 180],
    );
    expect(host.checks).toBe(before);

    fireEvent.touchstart(slider, { touches: [{ x: 150, y: 10 }] });
    await waitForUpdate();
    const pressed = host.checks;
    await moveBy(
      (x) => fireEvent.touchmove(slider, { touches: [{ x, y: 10 }] }),
      [160, 170, 178],
    );
    // The slider still draws its thumb under the finger.
    expect(style(slider.lastElementChild!, 'transform')).toBe(
      'translateX(178px)',
    );
    expect(slider.getAttribute('accessibility-value')).toBe('60%');
    expect(host.checks).toBe(pressed);

    // Let go, the screen takes the value.
    fireEvent.touchend(slider);
    await waitForUpdate();
    expect(host.volume()).toBe(60);
    expect(host.checks).toBeGreaterThan(pressed);
  });

  it('pulls the thumb under a finger that drags beside it', async () => {
    const { host, touch, lift } = await renderSlider();

    await touch('touchstart', 220);
    await touch('touchmove', 234);
    expect(host.value()).toBe(80);
    await lift();
    expect(host.changes).toEqual([80]);
  });

  it('moves to a tap on the track, but not to one on the thumb', async () => {
    const { host, slider, thumb, touch, lift, tap } = await renderSlider();

    await touch('touchstart', 150);
    await lift();
    await tap();
    expect(host.changes).toEqual([]);

    await touch('touchstart', 38);
    await lift();
    await tap();
    expect(host.value()).toBe(10);
    // It glides there, where a drag or a new layout moves it at once.
    expect(style(thumb, 'transition')).toContain('transform');
    fireEvent.layoutchange(slider, { detail: { width: WIDTH } });
    await waitForUpdate();
    expect(style(thumb, 'transition')).not.toContain('transform');
    expect(host.changes).toEqual([10]);
    expect(host.touches).toBe(1);
  });

  it('leaves a press that moves up or down to the scroll view', async () => {
    const { host, touch, lift, tap } = await renderSlider();

    await touch('touchstart', 220, 10);
    await touch('touchmove', 222, 30);
    await touch('touchmove', 260, 30);
    expect(host.value()).toBe(50);
    await lift();
    await tap();
    expect(host.value()).toBe(50);
    expect(host.changes).toEqual([]);
  });

  it('keeps the value a drag reached when a scroll takes the touch', async () => {
    const { host, touch, lift, tap } = await renderSlider();

    await touch('touchstart', 150);
    await touch('touchmove', 94);
    expect(host.value()).toBe(30);
    await lift('touchcancel');
    expect(host.changes).toEqual([30]);

    // A canceled press is no tap, even beside the thumb.
    await touch('touchstart', 250);
    await lift('touchcancel');
    await tap();
    expect(host.value()).toBe(30);
  });

  it('ignores events without a position, and moves with no press', async () => {
    const { host, slider, touch } = await renderSlider();

    fireEvent.touchstart(slider, { touches: [] });
    await touch('touchmove', 250);
    fireEvent.touchend(slider);
    fireEvent.mousemove(slider, { buttons: 0 });
    await waitForUpdate();
    expect(host.value()).toBe(50);

    await touch('touchstart', 150);
    fireEvent.touchmove(slider, { touches: [{}] });
    await waitForUpdate();
    expect(host.value()).toBe(50);
  });

  it("says the app's words for its value and actions, and takes only them", async () => {
    const { host, slider } = await renderSlider(undefined, [
      provideAccessibilityWords({
        percent: (percent) => `${percent} %`,
        increase: 'Augmenter',
        decrease: 'Diminuer',
      }),
    ]);
    expect(slider.getAttribute('accessibility-value')).toBe('50 %');
    expect(slider.getAttribute('accessibility-actions')).toBe(
      JSON.stringify(['Augmenter', 'Diminuer']),
    );

    fireLynxEvent(slider, 'accessibilityaction', {
      detail: { name: 'Augmenter' },
    });
    // The English name is no action of this slider's any more: it's ignored.
    fireLynxEvent(slider, 'accessibilityaction', {
      detail: { name: 'Increase' },
    });
    await waitForUpdate();
    expect(host.value()).toBe(60);
    expect(slider.getAttribute('accessibility-value')).toBe('60 %');

    fireLynxEvent(slider, 'accessibilityaction', {
      detail: { name: 'Diminuer' },
    });
    await waitForUpdate();
    expect(host.value()).toBe(50);
  });

  it('steps by a tenth of its range for a screen reader', async () => {
    const { host, slider, tap } = await renderSlider();

    fireLynxEvent(slider, 'accessibilityaction', {
      detail: { name: 'Increase' },
    });
    await waitForUpdate();
    expect(host.value()).toBe(60);
    expect(slider.getAttribute('accessibility-value')).toBe('60%');

    fireLynxEvent(slider, 'accessibilityaction', {
      detail: { name: 'Decrease' },
    });
    fireLynxEvent(slider, 'accessibilityaction', { detail: {} });
    await waitForUpdate();
    expect(host.value()).toBe(50);
    expect(host.changes).toEqual([60, 50]);

    // At the end of the range, it stays there.
    host.value.set(0);
    await waitForUpdate();
    fireLynxEvent(slider, 'accessibilityaction', {
      detail: { name: 'Decrease' },
    });
    await waitForUpdate();
    expect(host.value()).toBe(0);
    host.value.set(50);
    await waitForUpdate();

    // A screen reader's double tap has no press before it.
    await tap();
    expect(host.value()).toBe(50);
  });

  it('keeps to its range and steps', async () => {
    const { host, slider, thumb, update } = await renderSlider();

    await update(() => host.value.set(140));
    expect(style(thumb, 'transform')).toBe('translateX(290px)');
    expect(slider.getAttribute('accessibility-value')).toBe('100%');

    await update(() => {
      host.min.set(0);
      host.max.set(1);
      host.step.set(0.05);
      host.value.set(0.33);
    });
    expect(slider.getAttribute('accessibility-value')).toBe('35%');
    fireLynxEvent(slider, 'accessibilityaction', {
      detail: { name: 'Increase' },
    });
    await waitForUpdate();
    expect(host.value()).toBe(0.45);

    // A range of four steps moves one at a time.
    await update(() => {
      host.max.set(4);
      host.step.set(1);
      host.value.set(2);
    });
    fireLynxEvent(slider, 'accessibilityaction', {
      detail: { name: 'Increase' },
    });
    await waitForUpdate();
    expect(host.value()).toBe(3);

    // No range, no step, or no min and max: all still draw.
    await update(() => {
      host.min.set(undefined);
      host.max.set(undefined);
      host.step.set(0);
      host.value.set(42);
    });
    expect(slider.getAttribute('accessibility-value')).toBe('42%');
    await update(() => {
      host.min.set(10);
      host.max.set(5);
    });
    expect(style(thumb, 'transform')).toBe('translateX(10px)');
    expect(slider.getAttribute('accessibility-value')).toBe('0%');
  });

  it('says a value the way it is given', async () => {
    const { host, slider, update } = await renderSlider();

    await update(() => host.valueText.set((value) => `${value} dB`));
    expect(slider.getAttribute('accessibility-value')).toBe('50 dB');
  });

  it('dims and ignores the user while disabled', async () => {
    const { host, slider, touch, lift, tap, update } = await renderSlider();

    await update(() => host.disabled.set(true));
    expect(style(slider, 'opacity')).toBe('0.5');
    expect(slider.getAttribute('accessibility-traits')).toBe(
      'adjustable,disabled',
    );

    await touch('touchstart', 250);
    await touch('touchmove', 280);
    await lift();
    await tap();
    fireLynxEvent(slider, 'accessibilityaction', {
      detail: { name: 'Increase' },
    });
    await waitForUpdate();
    expect(host.value()).toBe(50);
    expect(host.changes).toEqual([]);
  });

  it('reads a layout from older Android, and waits for one with a width', async () => {
    const { slider, thumb } = await renderSlider();

    fireEvent.layoutchange(slider, { params: { width: 200 } });
    await waitForUpdate();
    expect(style(thumb, 'transform')).toBe('translateX(100px)');
    fireEvent.layoutchange(slider, { detail: {} });
    await waitForUpdate();
    expect(style(thumb, 'transform')).toBe('translateX(100px)');
  });

  it('goes to its start when it is narrower than its thumb', async () => {
    const { host, slider, thumb, touch, lift, tap } = await renderSlider();

    fireEvent.layoutchange(slider, { detail: { width: 12 } });
    await waitForUpdate();
    expect(style(thumb, 'transform')).toBe('translateX(10px)');
    await touch('touchstart', 40);
    await lift();
    await tap();
    expect(host.value()).toBe(0);
  });

  it('drags with the mouse on the web, measuring where the slider is', async () => {
    let left = 16;
    const invoke = vi
      .spyOn(globalThis as unknown as InvokeUIMethod, '__InvokeUIMethod')
      .mockImplementation((_element, method, _params, callback) => {
        callback({
          code: 0,
          data: method === 'boundingClientRect' ? { left, width: WIDTH } : {},
        });
      });
    const { host, slider, tap } = await renderSlider(WEB);
    const mouse = async (
      kind: 'mousedown' | 'mousemove' | 'mouseup',
      x: number,
      buttons = 1,
    ) => {
      fireEvent[kind](slider, { x, y: 10, buttons });
      await waitForUpdate();
    };

    // Lynx for Web gives x from the <lynx-view>, where the slider starts 16px
    // in: the thumb's center, 150 in the slider, is at 166.
    await mouse('mousedown', 166);
    expect(invoke).toHaveBeenCalledWith(
      slider,
      'boundingClientRect',
      {},
      expect.any(Function),
    );
    await mouse('mousemove', 194);
    expect(host.value()).toBe(60);
    // A move with no button held: the button came up outside the slider.
    await mouse('mousemove', 250, 0);
    expect(host.changes).toEqual([60]);
    await mouse('mousemove', 250);
    expect(host.value()).toBe(60);

    // The browser's click after a mouse press beside the thumb moves it.
    await mouse('mousedown', 54);
    await mouse('mouseup', 54);
    await tap();
    expect(host.value()).toBe(10);

    // In a scaled preview, the measurement is in screen pixels.
    left = 8;
    invoke.mockImplementation((_element, _method, _params, callback) => {
      callback({ code: 0, data: { left, width: WIDTH / 2 } });
    });
    await mouse('mousedown', 16 + 150);
    await mouse('mouseup', 16 + 150);
    await tap();
    expect(host.value()).toBe(50);
  });

  it('waits for the measurement on the web before it follows a drag', async () => {
    let answer: (() => void) | undefined;
    vi.spyOn(
      globalThis as unknown as InvokeUIMethod,
      '__InvokeUIMethod',
    ).mockImplementation((_element, _method, _params, callback) => {
      answer = () => callback({ code: 0, data: { left: 0, width: 0 } });
    });
    const { host, touch, lift } = await renderSlider(WEB);

    await touch('touchstart', 150);
    await touch('touchmove', 178);
    expect(host.value()).toBe(50);
    answer!();
    await waitForUpdate();
    expect(host.value()).toBe(60);
    await lift();

    // A measurement that comes after its press has ended is dropped.
    await touch('touchstart', 220);
    await lift();
    answer!();
    await waitForUpdate();
    expect(host.value()).toBe(60);
  });

  describe('glass', () => {
    const renderGlass = async (
      platform: { platform: string; osVersion: string },
      providers: (Provider | EnvironmentProviders)[] = [],
    ) => {
      const rendered = await renderSlider(platform, providers);
      await rendered.update(() => rendered.host.variant.set('glass'));
      const lens = rendered.slider.querySelector('blur-view');
      return { ...rendered, lens };
    };

    it("draws iOS 26's slider, whose thumb turns to glass while it's held", async () => {
      const { slider, track, fill, thumb, lens, touch, lift } =
        await renderGlass(IOS_26);

      expect(style(slider, 'height')).toBe('34px');
      expect(style(track, 'height')).toBe('6px');
      expect(style(fill, 'background-color')).toBe('rgb(0, 136, 255)');
      expect(style(thumb, 'width')).toBe('37px');
      expect(style(thumb, 'box-shadow')).not.toBe('');
      // The lens hides under the thumb, a little smaller.
      expect(lens?.getAttribute('blur-effect')).toBe('glass');
      expect(lens?.getAttribute('glass-style')).toBe('clear');
      expect(style(lens!, 'width')).toBe('33px');

      await touch('touchstart', 150);
      expect(style(lens!, 'width')).toBe('59px');
      expect(style(lens!, 'height')).toBe('38px');
      expect(style(lens!, 'left')).toBe('-29.5px');
      expect(style(thumb, 'opacity')).toBe('0');

      await lift();
      expect(style(thumb, 'width')).toBe('37px');
      expect(style(thumb, 'opacity')).toBe('1');
    });

    it("takes iOS's dark colors in a dark app", async () => {
      const { track, fill } = await renderGlass(IOS_26, [
        provideIconTheme({ colorScheme: 'dark' }),
      ]);

      expect(style(fill, 'background-color')).toBe('rgb(0, 145, 255)');
      expect(style(track, 'background-color')).toBe('rgba(255, 255, 255, 0.1)');
    });

    it('grows a solid thumb instead under Reduce Transparency on the web', async () => {
      settings.reduceTransparency.set(true);
      const { thumb, lens, touch } = await renderGlass(WEB);

      await touch('touchstart', 150);
      expect(style(thumb, 'width')).toBe('59px');
      expect(style(thumb, 'opacity')).toBe('1');
      expect(style(lens!, 'width')).toBe('33px');
    });

    it("draws iOS 15 to 25's slider before iOS 26", async () => {
      const { slider, track, fill, thumb, lens, touch } =
        await renderGlass(IOS_18);

      expect(lens).toBeNull();
      expect(style(slider, 'height')).toBe('31px');
      expect(style(track, 'height')).toBe('4px');
      expect(style(fill, 'background-color')).toBe('rgb(0, 122, 255)');
      expect(style(thumb, 'width')).toBe('28px');
      await touch('touchstart', 150);
      expect(style(thumb, 'width')).toBe('28px');
    });

    it("draws Material 3 Expressive's slider on Android", async () => {
      const { host, slider, track, fill, thumb, touch, lift, update } =
        await renderGlass(ANDROID);

      expect(slider.querySelector('blur-view')).toBeNull();
      expect(style(slider, 'height')).toBe('44px');
      expect(fill.classList).toContain('bg-primary');
      expect(track.classList).toContain('bg-secondary');
      // The handle at 150, with 2 + 6px clear each side of it.
      expect(style(thumb, 'width')).toBe('4px');
      expect(style(fill, 'width')).toBe('142px');
      expect(style(track, 'left')).toBe('158px');
      expect(style(track, 'width')).toBe('142px');
      const stop = slider.children[2]!;
      expect(style(stop, 'opacity')).toBe('1');

      // Held, the handle narrows, and the track follows a drag at once.
      await touch('touchstart', 150);
      expect(style(thumb, 'width')).toBe('2px');
      await touch('touchmove', 164);
      expect(style(track, 'transition')).toBe('none');
      await lift();
      fireLynxEvent(slider, 'accessibilityaction', {
        detail: { name: 'Decrease' },
      });
      await waitForUpdate();
      expect(style(track, 'transition')).toContain('left');

      // Near the end, the stop goes under the handle's gap.
      await update(() => host.value.set(98));
      expect(style(stop, 'opacity')).toBe('0');
      await update(() => host.disabled.set(true));
      expect(style(slider, 'opacity')).toBe('0.38');
    });

    it('draws glass on Android when the app opts in', async () => {
      const { lens } = await renderGlass(ANDROID, [
        provideGlass({ android: 'glass' }),
      ]);

      expect(lens).not.toBeNull();
    });

    it('moves without animating under Reduce Motion', async () => {
      settings.reduceMotion.set(true);
      const { thumb, fill, touch } = await renderGlass(IOS_26);

      expect(style(thumb, 'transition')).toBe('none');
      expect(style(fill, 'transition')).toBe('none');
      await touch('touchstart', 150);
      expect(style(thumb, 'transition')).toBe('none');
    });
  });

  describe('forms', () => {
    it('binds to a reactive form control', async () => {
      @Component({
        imports: [ReactiveFormsModule, UiSlider],
        template: `<ui-slider
          [formControl]="volume"
          accessibility-label="Volume"
        />`,
      })
      class ReactiveHost {
        readonly volume = new FormControl(20, { nonNullable: true });
      }
      const { componentRef, getByRole } = await render(ReactiveHost);
      const host = componentRef.instance as ReactiveHost;
      const slider = getByRole('slider', { name: 'Volume' });

      expect(slider.getAttribute('accessibility-value')).toBe('20%');
      fireLynxEvent(slider, 'accessibilityaction', {
        detail: { name: 'Increase' },
      });
      await waitForUpdate();
      expect(host.volume.value).toBe(30);
      expect(host.volume.touched).toBe(true);

      host.volume.disable();
      await waitForUpdate();
      expect(slider.getAttribute('accessibility-traits')).toBe(
        'adjustable,disabled',
      );
    });

    it('binds to ngModel', async () => {
      @Component({
        imports: [FormsModule, UiSlider],
        template: `<ui-slider
          [(ngModel)]="volume"
          accessibility-label="Volume"
        />`,
      })
      class ModelHost {
        volume = 40;
      }
      const { componentRef, getByRole } = await render(ModelHost);
      const host = componentRef.instance as ModelHost;

      fireLynxEvent(
        getByRole('slider', { name: 'Volume' }),
        'accessibilityaction',
        {
          detail: { name: 'Increase' },
        },
      );
      await waitForUpdate();
      expect(host.volume).toBe(50);
    });

    it('binds to a Signal Forms field', async () => {
      @Component({
        imports: [FormField, UiSlider],
        template: `<ui-slider
          [formField]="settings.volume"
          accessibility-label="Volume"
        />`,
      })
      class SignalHost {
        readonly model = signal({ volume: 70 });
        readonly settings = form(this.model);
      }
      const { componentRef, getByRole } = await render(SignalHost);
      const host = componentRef.instance as SignalHost;
      const slider = getByRole('slider', { name: 'Volume' });

      expect(slider.getAttribute('accessibility-value')).toBe('70%');
      fireLynxEvent(slider, 'accessibilityaction', {
        detail: { name: 'Decrease' },
      });
      await waitForUpdate();
      expect(host.model().volume).toBe(60);
    });
  });
});
