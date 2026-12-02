/**
 * ARIA attributes in a template, which the renderer gives as Lynx's
 * accessibility attributes on iOS and Android, found as a screen reader
 * finds them.
 */

import { Component, signal } from '@angular/core';
import { LYNX_ELEMENTS } from '@blotch/angular-lynx';
import { beforeEach, describe, expect, it } from 'vitest';
import { render, waitForUpdate } from './index.js';

/**
 * What AriaStatesTemplate shows, which a test changes from outside (plain
 * Vitest compiles just in time, where input() isn't an input).
 */
const state = {
  remember: signal(true),
  bold: signal(false),
  open: signal(false),
  uploaded: signal(50),
  title: signal('Delete photo?'),
};

@Component({
  selector: 'test-aria-states',
  imports: [LYNX_ELEMENTS],
  template: `
    <view
      role="checkbox"
      aria-label="Remember me"
      [aria-checked]="remember()"
    ></view>
    <view role="button" aria-label="Bold" [aria-pressed]="bold()"></view>
    <view role="button" aria-label="Details" [aria-expanded]="open()"></view>
    <view
      role="progressbar"
      aria-label="Upload"
      aria-valuemin="0"
      aria-valuemax="200"
      [aria-valuenow]="uploaded()"
    ></view>
    <view role="dialog" aria-modal="true" aria-labelledby="dialog-title">
      <text id="dialog-title">{{ title() }}</text>
    </view>
    <view role="tab" aria-label="Home"></view>
  `,
})
class AriaStatesTemplate {
  readonly remember = state.remember;
  readonly bold = state.bold;
  readonly open = state.open;
  readonly uploaded = state.uploaded;
  readonly title = state.title;
}

@Component({
  selector: 'test-aria',
  imports: [LYNX_ELEMENTS],
  template: `
    <view role="tablist">
      @for (tab of tabs; track tab) {
        <view
          role="tab button"
          [aria-label]="tab"
          [aria-selected]="tab === current()"
        ></view>
      }
    </view>
    <view role="button" aria-label="Close"></view>
    <view aria-hidden="true">
      <view role="button" aria-label="Decoration"></view>
    </view>
    <view role="heading" aria-label="Settings"></view>
    <view role="switch" aria-label="Wi-Fi" aria-valuetext="On"></view>
  `,
})
class AriaTemplate {
  readonly tabs = ['Home', 'Search'];
  readonly current = signal('Home');
}

describe('ARIA attributes', () => {
  it('gives a role="button" with an aria-label what VoiceOver and TalkBack read', async () => {
    // Testing Library reads role and aria-label itself, so the query alone
    // found it before a device did.
    const { getByRole } = await render(AriaTemplate);
    const button = getByRole('button', { name: 'Close' });

    expect(button.getAttribute('accessibility-label')).toBe('Close');
    expect(button.getAttribute('accessibility-traits')).toBe('button');
    expect(button.getAttribute('accessibility-element')).toBe('true');
  });

  it('reads aria-selected as the selected state', async () => {
    const { getByRole, getAllByRole } = await render(AriaTemplate);

    expect(
      getByRole('button', { selected: true }).getAttribute('aria-label'),
    ).toBe('Home');
    expect(getAllByRole('tablist')).toHaveLength(1);
  });

  it('hides what aria-hidden hides', async () => {
    const { queryByRole } = await render(AriaTemplate);

    expect(queryByRole('button', { name: 'Decoration' })).toBeNull();
    expect(
      queryByRole('button', {
        name: 'Decoration',
        hidden: true,
      })!.parentElement!.getAttribute('accessibility-elements-hidden'),
    ).toBe('true');
  });

  it('gives a heading and a switch their roles, and the switch its value', async () => {
    const { getByRole } = await render(AriaTemplate);

    expect(getByRole('heading', { name: 'Settings' })).toBeTruthy();
    expect(
      getByRole('switch', { name: 'Wi-Fi', value: { text: 'On' } }),
    ).toBeTruthy();
  });
});

describe('ARIA states', () => {
  beforeEach(() => {
    state.remember.set(true);
    state.bold.set(false);
    state.open.set(false);
    state.uploaded.set(50);
    state.title.set('Delete photo?');
  });

  it('says checked, pressed and expanded as the value, and follows them', async () => {
    const { getByRole } = await render(AriaStatesTemplate);
    const value = (role: string, name: string) =>
      getByRole(role, { name }).getAttribute('accessibility-value');

    expect(value('checkbox', 'Remember me')).toBe('Checked');
    expect(value('button', 'Bold')).toBe('Not pressed');
    expect(value('button', 'Details')).toBe('Collapsed');

    state.remember.set(false);
    state.bold.set(true);
    state.open.set(true);
    await waitForUpdate();

    expect(value('checkbox', 'Remember me')).toBe('Unchecked');
    expect(value('button', 'Bold')).toBe('Pressed');
    expect(value('button', 'Details')).toBe('Expanded');
    expect(
      getByRole('button', { name: 'Bold' }).getAttribute(
        'accessibility-traits',
      ),
    ).toBe('button,selected');
  });

  it("says a progress bar's value as a percentage of its range", async () => {
    const { getByRole } = await render(AriaStatesTemplate);
    const bar = getByRole('progressbar', { name: 'Upload' });
    expect(bar.getAttribute('accessibility-value')).toBe('25%');

    state.uploaded.set(150);
    await waitForUpdate();
    expect(bar.getAttribute('accessibility-value')).toBe('75%');
  });

  it('labels a modal dialog with its title, and keeps it to the title', async () => {
    const { getByRole } = await render(AriaStatesTemplate);
    const dialog = getByRole('dialog');

    expect(dialog.getAttribute('accessibility-label')).toBe('Delete photo?');
    expect(dialog.getAttribute('accessibility-exclusive-focus')).toBe('true');

    state.title.set('Delete 3 photos?');
    await waitForUpdate();
    expect(dialog.getAttribute('accessibility-label')).toBe('Delete 3 photos?');
  });

  it('names a tab for TalkBack and makes it a button for VoiceOver', async () => {
    const { getByRole } = await render(AriaStatesTemplate);
    const tab = getByRole('tab', { name: 'Home' });

    expect(tab.getAttribute('accessibility-role-description')).toBe('Tab');
    expect(tab.getAttribute('accessibility-traits')).toBe('button');
  });
});
