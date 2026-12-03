import { Location, LocationStrategy } from '@angular/common';
import { MockLocationStrategy } from '@angular/common/testing';
import { Component, type Provider, signal, viewChild } from '@angular/core';
import { Router, RouterOutlet, type Routes } from '@angular/router';
import {
  fireEvent,
  render,
  waitForUpdate,
} from '@blotch/angular-lynx-testing-library';
import {
  LYNX_ELEMENTS,
  LynxAccessibilitySettings,
  LynxSystemInfo,
  provideRouter,
} from '@blotch/angular-lynx';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireLynxEvent } from '../../../test-utils/fire-lynx-event';
import { provideGlass } from '../glass/glass-design';
import { UiBarScroll, UiBarState } from '../toolbar/bar-scroll';
import { UiToolbarItem } from '../toolbar/toolbar';
import { UiNavigationBar } from './navigation-bar';
import { plusIcon } from '../icon/icon-set';
import { provideIcons } from '../icon/icons';

// The icons these specs draw by name, registered as an app registers its own.
const TEST_ICONS = provideIcons({ plusIcon });

@Component({
  selector: 'notes-page',
  imports: [LYNX_ELEMENTS],
  template: `<text>Notes page</text>`,
})
class NotesPage {}

@Component({
  selector: 'note-page',
  imports: [LYNX_ELEMENTS],
  template: `<text>Note page</text>`,
})
class NotePage {}

const routes: Routes = [
  { path: '', component: NotesPage },
  { path: 'note', component: NotePage },
];

@Component({
  providers: [TEST_ICONS],
  imports: [
    LYNX_ELEMENTS,
    RouterOutlet,
    UiBarScroll,
    UiNavigationBar,
    UiToolbarItem,
  ],
  template: `
    @if (scroll()) {
      <scroll-view ui-bar-scroll id="scroll" scroll-orientation="vertical">
        <view style="height: 2000px"></view>
      </scroll-view>
    }
    <ui-navigation-bar
      id="bar"
      [title]="title()"
      [largeTitle]="largeTitle()"
      [titleCentered]="titleCentered()"
      [titleMenu]="titleMenu()"
      (titlePressed)="titlePressed()"
      [backLabel]="backLabel()"
      [backRoute]="backRoute()"
      [backButtonHidden]="backButtonHidden()"
      [class]="barClass()"
    >
      <ui-toolbar-item leading label="Edit" />
      <ui-toolbar-item icon="plus" label="New note" />
    </ui-navigation-bar>
    <router-outlet />
  `,
})
class BarHost {
  readonly title = signal('Notes');
  readonly largeTitle = signal(false);
  readonly titleCentered = signal(false);
  readonly titleMenu = signal(false);
  /** How many times the title's menu was asked for. */
  readonly titlePresses = signal(0);
  readonly backLabel = signal('Back');
  readonly backRoute = signal<string | undefined>(undefined);
  readonly backButtonHidden = signal(false);
  readonly barClass = signal('');
  readonly scroll = signal(false);
  readonly bar = viewChild.required(UiNavigationBar);

  titlePressed(): void {
    this.titlePresses.update((presses) => presses + 1);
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

/** The theme's light foreground, as icon-theme.ts resolves it for an SVG. */
const FOREGROUND = 'rgba(9, 9, 11, 1)';

/**
 * Runs change detection until `done` holds: a navigation takes a few ticks.
 */
const until = async (done: () => boolean): Promise<void> => {
  for (let i = 0; i < 20 && !done(); i++) {
    await waitForUpdate();
  }
  expect(done()).toBe(true);
};

/**
 * Renders the bar on a platform, with the router unless `router` is false.
 * The platform is provided rather than stubbed as a global: the router's
 * setup switches the testing library's threads, which puts back its own
 * SystemInfo before the bar reads it.
 */
const renderBar = async (
  platform: { platform: string; osVersion: string },
  providers: Provider[] = [],
) => {
  const result = await render(BarHost, {
    providers: [
      provideRouter(routes),
      { provide: LynxSystemInfo, useValue: platform },
      { provide: LynxAccessibilitySettings, useValue: settings },
      ...providers,
    ],
  });
  const host = result.componentRef.instance as BarHost;
  const injector = result.componentRef.injector;
  const state = injector.get(UiBarState);
  const { container } = result;
  const bar = () => container.querySelector<HTMLElement>('#bar')!;
  const row = () =>
    Array.from(bar().children).find((child) =>
      child.className.includes('justify-between'),
    ) as HTMLElement;
  /**
   * The bar's two ends: the views holding Edit and New note.
   */
  const leading = () =>
    result.getByRole('button', { name: 'Edit' }).parentElement!;
  const trailing = () =>
    result.getByRole('button', { name: 'New note' }).parentElement!;
  const title = () => result.queryByRole('heading', { name: host.title() });
  /**
   * The view holding the bar's title, not the copy that measures it.
   */
  const titleBox = () =>
    Array.from(row().children).find(
      (child) =>
        child.className.includes('flex-1') ||
        child.className.includes('bottom-0'),
    ) as HTMLElement;
  const back = () => result.queryByRole('button', { name: host.backLabel() });
  const page = () =>
    Array.from(container.querySelectorAll('text'))
      .map((text) => text.textContent ?? '')
      .find((text) => text.endsWith(' page'));
  const update = async (change: () => void) => {
    change();
    await waitForUpdate();
  };
  await until(() => page() === 'Notes page');
  return {
    ...result,
    host,
    injector,
    state,
    bar,
    row,
    leading,
    trailing,
    title,
    titleBox,
    back,
    page,
    update,
  };
};

const style = (element: HTMLElement, name: string) =>
  element.style.getPropertyValue(name);

// The components' selectors aren't Lynx elements, so the renderer falls back
// to a <view> for each and warns.
beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  settings.reduceMotion.set(false);
});

describe('UiNavigationBar on iOS 26 and later', () => {
  it('floats over the top of the content below the status bar, with no background', async () => {
    const { bar, state, row } = await renderBar(IOS_26);
    expect(bar().classList).toContain('absolute');
    expect(bar().classList).toContain('top-0');
    expect(bar().classList).toContain('pt-safe');
    expect(bar().classList).not.toContain('bg-background');
    expect(bar().querySelector('[shape="rounded"]')).toBeNull();
    expect(row().className).toContain('h-[44px]');
    expect(style(row(), 'padding-left')).toBe('16px');
    // It tells the scroll view under it how much room it takes.
    expect(state.topBar()?.height()).toBe(44);
    expect(state.topBar()?.largeTitle()).toBeNull();
  });

  it('shows the title as a heading, with the leading items after the Back button and the rest at the end', async () => {
    const { title, leading, trailing, row, host, update } =
      await renderBar(IOS_26);
    expect(title()?.className).toContain('font-semibold');
    expect(title()?.className).toContain('text-center');
    // One line, ending with "…" (issue #437).
    expect(title()?.getAttribute('text-maxline')).toBe('1');
    expect(title()?.className).toContain('text-ellipsis');
    // A heading on Android too, which reads one trait, so TalkBack's
    // headings navigation finds it.
    expect(title()?.getAttribute('accessibility-heading')).toBe('true');
    const ends = Array.from(row().children);
    expect(ends.indexOf(leading())).toBeLessThan(ends.indexOf(trailing()));

    await update(() => host.title.set('Inbox'));
    expect(title()?.textContent).toBe('Inbox');
  });

  it('centers the title on the screen when it fits, or between the ends when it doesn’t', async () => {
    const { row, leading, trailing, titleBox, container } =
      await renderBar(IOS_26);
    const copy = () =>
      container.querySelector<HTMLElement>(
        '[accessibility-elements-hidden="true"] text',
      )!;
    const lay = async (element: Element, width: number) => {
      fireEvent.layoutchange(element, { detail: { width, height: 44 } });
      await waitForUpdate();
    };
    await lay(row(), 402);
    await lay(leading(), 44);
    await lay(trailing(), 100);
    await lay(copy(), 80);
    // Clear of the wider end on both sides: 16 + 100 + 8.
    expect(style(titleBox(), 'left')).toBe('124px');
    expect(style(titleBox(), 'right')).toBe('124px');

    // Too wide for that: between the ends.
    await lay(copy(), 200);
    expect(style(titleBox(), 'left')).toBe('68px');
    expect(style(titleBox(), 'right')).toBe('124px');
  });

  it('shows a Back button while there’s a screen to go back to, and goes back through the router', async () => {
    const { back, injector, page, host, update } = await renderBar(IOS_26);
    expect(back()).toBeNull();

    await injector.get(Router).navigateByUrl('/note');
    await until(() => page() === 'Note page');
    await update(() => host.backLabel.set('Notes'));
    expect(back()).not.toBeNull();
    expect(host.bar().canGoBack()).toBe(true);

    fireEvent.tap(back()!);
    await until(() => page() === 'Notes page');
    expect(back()).toBeNull();
  });

  it('hides the Back button on a screen that asks', async () => {
    const { back, injector, page, host, update } = await renderBar(IOS_26);
    await injector.get(Router).navigateByUrl('/note');
    await until(() => page() === 'Note page');
    await update(() => host.backButtonHidden.set(true));
    expect(back()).toBeNull();
  });

  it('goes to backRoute in place of the screen when there’s no history', async () => {
    const { back, injector, page, host, update } = await renderBar(IOS_26);
    await injector.get(Router).navigateByUrl('/note', { replaceUrl: true });
    await until(() => page() === 'Note page');
    expect(back()).toBeNull();

    await update(() => host.backRoute.set('/'));
    fireEvent.tap(back()!);
    await until(() => page() === 'Notes page');
    // It replaced the note: there's still nothing to go back to.
    expect(host.bar().canGoBack()).toBe(false);
    expect(injector.get(Location).path()).toBe('');
  });

  it('does nothing on goBack() with nowhere to go', async () => {
    const { host, page } = await renderBar(IOS_26);
    host.bar().goBack();
    await waitForUpdate();
    expect(page()).toBe('Notes page');
  });

  it('starts the title large at the top of the content, and shows it once it has scrolled under', async () => {
    const { host, state, update, title, titleBox, getAllByRole } =
      await renderBar(IOS_26);
    await update(() => host.largeTitle.set(true));
    // Without a scroll view there's no large title, so the bar keeps it.
    expect(title()).not.toBeNull();
    expect(state.topBar()?.largeTitle()).toBe('Notes');

    await update(() => host.scroll.set(true));
    // The scroll view draws the large title; the bar's hides.
    expect(getAllByRole('heading', { name: 'Notes' })).toHaveLength(1);
    expect(style(titleBox(), 'opacity')).toBe('0');
    expect(style(titleBox(), 'transition')).toContain('opacity');
    /**
     * The bar's own title, which isn't Android's heading meanwhile: hiding
     * its box hides the box alone there, and TalkBack's headings navigation
     * would stop on it.
     */
    const inline = () => titleBox().querySelector('text')!;
    expect(inline().getAttribute('accessibility-heading')).toBe('false');

    await update(() => state.largeTitleUnder.set(true));
    expect(getAllByRole('heading', { name: 'Notes' })).toHaveLength(2);
    expect(style(titleBox(), 'opacity')).toBe('1');
    expect(inline().getAttribute('accessibility-heading')).toBe('true');
  });

  it('shows the title at once under Reduce Motion', async () => {
    const { host, update, titleBox } = await renderBar(IOS_26);
    await update(() => {
      host.largeTitle.set(true);
      host.scroll.set(true);
      settings.reduceMotion.set(true);
    });
    expect(style(titleBox(), 'transition')).toBe('none');
  });

  it('takes extra classes', async () => {
    const { host, update, bar } = await renderBar(IOS_26);
    await update(() => host.barClass.set('z-10'));
    expect(bar().classList).toContain('z-10');
  });
});

describe('UiNavigationBar before iOS 26', () => {
  it("is clear at the top of the content, and on the bars' chrome material with a hairline once content scrolls under it", async () => {
    const { bar, state, update, row } = await renderBar(IOS_18);
    const material = () => bar().querySelector('[shape="rounded"]');
    expect(material()).toBeNull();
    expect(style(row(), 'padding-left')).toBe('8px');

    await update(() => state.scrolledUnderTop.set(true));
    expect(material()?.getAttribute('blur-material')).toBe('chrome');
    expect(material()?.getAttribute('blur-effect')).toBe('extra-light');
    expect(bar().querySelector('.h-\\[0\\.5px\\]')).not.toBeNull();
  });

  it('shows the previous screen’s title beside the Back button’s chevron', async () => {
    const { back, injector, page, host, update } = await renderBar(IOS_18);
    await injector.get(Router).navigateByUrl('/note');
    await until(() => page() === 'Note page');
    await update(() => host.backLabel.set('Notes'));
    expect(back()?.querySelector('text')?.textContent).toBe('Notes');
  });
});

describe('UiNavigationBar on Android', () => {
  it('is Material 3’s small top app bar, the title at the start', async () => {
    const { bar, row, state, title, titleBox, leading, trailing, container } =
      await renderBar(ANDROID);
    expect(row().className).toContain('h-[64px]');
    expect(state.topBar()?.height()).toBe(64);
    expect(bar().classList).toContain('bg-background');
    expect(title()?.className).toContain('text-[22px]');
    expect(title()?.className).not.toContain('text-center');
    expect(titleBox().className).toContain('flex-1');
    expect(leading().className).toContain('min-w-[12px]');
    expect(trailing().className).toContain('pr-[4px]');
    // Laid out in the row, so it measures no copy.
    expect(
      container.querySelector('[accessibility-elements-hidden="true"]'),
    ).toBeNull();
  });

  it('centers the title in the center-aligned app bar', async () => {
    const { host, update, title, titleBox, leading } = await renderBar(ANDROID);
    await update(() => host.titleCentered.set(true));
    expect(title()?.className).toContain('text-center');
    expect(titleBox().className).toContain('top-0');
    expect(leading().className).not.toContain('min-w-[12px]');
  });

  it('turns to the surface container color as content scrolls under it', async () => {
    const { bar, state, update } = await renderBar(ANDROID);
    expect(style(bar(), 'transition')).toContain('background-color');
    await update(() => state.scrolledUnderTop.set(true));
    expect(bar().classList).toContain('bg-secondary');

    await update(() => settings.reduceMotion.set(true));
    expect(style(bar(), 'transition')).toBe('');
  });
});

describe('UiNavigationBar with a title that opens a menu', () => {
  it('makes the title a button with a chevron after it, and says when it’s tapped', async () => {
    const { host, update, title, getByRole, queryByRole } =
      await renderBar(IOS_26);
    // A plain title is no button, and a tap on it says nothing.
    expect(queryByRole('button', { name: 'Notes' })).toBeNull();
    fireEvent.tap(title()!);
    expect(host.titlePresses()).toBe(0);

    await update(() => host.titleMenu.set(true));
    const button = getByRole('button', { name: 'Notes' });
    // One element for screen readers, still the screen's heading.
    expect(title()).toBe(button);
    // As tall as the bar, for a finger.
    expect(button.className).toContain('h-[44px]');
    const [text, chevron] = Array.from(button.children) as HTMLElement[];
    expect(text?.textContent).toBe('Notes');
    expect(text?.className).toContain('text-[17px]');
    // The title shortens with "…", and the chevron keeps its width after it.
    expect(text?.getAttribute('text-maxline')).toBe('1');
    expect(text?.className).toContain('text-ellipsis');
    expect(chevron?.localName).toBe('svg');
    expect(chevron?.classList).toContain('shrink-0');
    // A chevron pointing down, in the title's color.
    expect(chevron?.getAttribute('content')).toContain('m6 9 6 6 6-6');
    expect(chevron?.getAttribute('content')).toContain(FOREGROUND);
    expect(style(chevron!, 'width')).toBe('18px');
    expect(style(chevron!, 'height')).toBe('18px');

    fireEvent.tap(button);
    expect(host.titlePresses()).toBe(1);
  });

  it('dims the title under a finger, and fades it back when the finger lifts', async () => {
    const { host, update, getByRole } = await renderBar(IOS_26);
    await update(() => host.titleMenu.set(true));
    const button = getByRole('button', { name: 'Notes' });
    const after = async (act: () => void) => {
      act();
      await waitForUpdate();
      return [style(button, 'opacity'), style(button, 'transition')];
    };
    // Dimmed at once, as a control answers the touch.
    expect(await after(() => fireEvent.touchstart(button))).toEqual([
      '0.4',
      'none',
    ]);
    const [opacity, transition] = await after(() => fireEvent.touchend(button));
    expect(opacity).toBe('1');
    expect(transition).toContain('opacity');

    // A touch the scroll took, and a mouse in the web preview, release it too.
    await after(() => fireEvent.touchstart(button));
    expect((await after(() => fireEvent.touchcancel(button)))[0]).toBe('1');
    expect((await after(() => fireLynxEvent(button, 'mousedown')))[0]).toBe(
      '0.4',
    );
    expect((await after(() => fireLynxEvent(button, 'mouseleave')))[0]).toBe(
      '1',
    );
    await after(() => fireLynxEvent(button, 'mousedown'));
    expect((await after(() => fireLynxEvent(button, 'mouseup')))[0]).toBe('1');

    // Under Reduce Motion it comes back at once.
    expect(await after(() => settings.reduceMotion.set(true))).toEqual([
      '1',
      'none',
    ]);
  });

  it('counts the chevron in the room the title needs between the bar’s ends', async () => {
    const { row, leading, trailing, titleBox, container, host, update } =
      await renderBar(IOS_26);
    const copy = container.querySelector<HTMLElement>(
      '[accessibility-elements-hidden="true"] text',
    )!;
    const lay = async (element: Element, width: number) => {
      fireEvent.layoutchange(element, { detail: { width, height: 44 } });
      await waitForUpdate();
    };
    await lay(row(), 402);
    await lay(leading(), 44);
    await lay(trailing(), 100);
    // A plain title this wide fits in the 154px clear of the wider end.
    await lay(copy, 140);
    expect(style(titleBox(), 'left')).toBe('124px');
    expect(style(titleBox(), 'right')).toBe('124px');

    // With its chevron it doesn't, so it takes the room between the ends.
    await update(() => host.titleMenu.set(true));
    expect(style(titleBox(), 'left')).toBe('68px');
    expect(style(titleBox(), 'right')).toBe('124px');
  });

  it('opens the menu from the large title, and not from the bar’s own while it’s hidden', async () => {
    const { host, state, update, titleBox, getByRole } =
      await renderBar(IOS_26);
    await update(() => {
      host.titleMenu.set(true);
      host.largeTitle.set(true);
      host.scroll.set(true);
    });
    /**
     * The bar's own title, which screen readers skip while it's hidden.
     */
    const inline = () =>
      titleBox().querySelector<HTMLElement>('[accessibility-label="Notes"]')!;
    // The scroll view draws the large title, a button too.
    const large = getByRole('button', { name: 'Notes' });
    expect(large).not.toBe(inline());
    expect(large.querySelector('text')?.className).toContain('text-[34px]');
    fireEvent.tap(large);
    expect(host.titlePresses()).toBe(1);

    // The bar's own is faded out: a touch there isn't one on the title.
    fireEvent.touchstart(inline());
    await waitForUpdate();
    expect(style(inline(), 'opacity')).toBe('1');
    fireEvent.tap(inline());
    expect(host.titlePresses()).toBe(1);
    // Nor is it Android's heading while hidden, beside the large one.
    expect(inline().getAttribute('accessibility-heading')).toBe('false');

    await update(() => state.largeTitleUnder.set(true));
    fireEvent.tap(inline());
    expect(host.titlePresses()).toBe(2);
    expect(inline().getAttribute('accessibility-heading')).toBe('true');
  });

  it('follows the title with the chevron at the start of Material’s small top app bar', async () => {
    const { host, update, titleBox, getByRole } = await renderBar(ANDROID);
    await update(() => host.titleMenu.set(true));
    const button = getByRole('button', { name: 'Notes' });
    expect(titleBox().className).toContain('flex-1');
    expect(button.parentElement).toBe(titleBox());
    // Material's touch target, in the taller bar.
    expect(button.className).toContain('h-[48px]');
    const chevron = button.querySelector<HTMLElement>('svg')!;
    expect(button.lastElementChild).toBe(chevron);
    expect(button.firstElementChild?.className).toContain('text-[22px]');
    // Material's icon size.
    expect(style(chevron, 'width')).toBe('24px');
  });
});

/**
 * A bar in an app without the router.
 */
@Component({
  imports: [LYNX_ELEMENTS, UiNavigationBar],
  template: `<ui-navigation-bar title="Settings" backRoute="/" />`,
})
class PlainBarHost {
  readonly bar = viewChild.required(UiNavigationBar);
}

describe('UiNavigationBar with glass on Android', () => {
  it('fades the content beneath it itself, as Android’s scroll view takes no mask', async () => {
    const { bar } = await renderBar(ANDROID, [
      provideGlass({ android: 'glass' }),
    ]);
    const fade = style(bar(), 'background-image');
    expect(fade).toContain('linear-gradient(to bottom');
    expect(fade).toContain('var(--background-rgb)');
    // It isn't Material's bar.
    expect(bar().classList).not.toContain('bg-background');
  });
});

describe('UiNavigationBar without the Lynx router', () => {
  it('has no history to go back through without the router', async () => {
    const result = await render(PlainBarHost, {
      providers: [
        { provide: LynxSystemInfo, useValue: IOS_26 },
        { provide: LynxAccessibilitySettings, useValue: settings },
      ],
    });
    const host = result.componentRef.instance as PlainBarHost;
    expect(host.bar().canGoBack()).toBe(false);
    // backRoute still shows the button, for an app with routes of its own.
    expect(result.getByRole('button', { name: 'Back' })).toBeTruthy();
  });

  // Angular gives a component's host every static attribute written on it:
  // the title was a tooltip over the bar in the web preview (issue #181).
  it('shows a title written as an attribute only in the bar', async () => {
    const result = await render(PlainBarHost, {
      providers: [
        { provide: LynxSystemInfo, useValue: IOS_26 },
        { provide: LynxAccessibilitySettings, useValue: settings },
      ],
    });
    expect(result.container.querySelectorAll('[title]')).toHaveLength(0);
    expect(result.getByRole('heading', { name: 'Settings' })).toBeTruthy();
  });

  it('has no Back button with a LocationStrategy of the app’s own', async () => {
    const { back, host } = await renderBar(IOS_26, [
      { provide: LocationStrategy, useClass: MockLocationStrategy },
    ]);
    expect(back()).toBeNull();
    expect(host.bar().canGoBack()).toBe(false);
  });
});
