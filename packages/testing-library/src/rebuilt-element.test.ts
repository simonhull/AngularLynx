/**
 * An element that's put back after a removal gets a new native element: Lynx
 * destroys the old one at the flush, and the runtime builds the new one from
 * what the element's LynxElement kept (its #recreateSubtree). Projected
 * content in an `@if` that's toggled off and on again is the commonest case.
 *
 * What went to native without its LynxElement was lost there: a gesture
 * LynxGestureDetector registered, the `flatten: false` it set so Android gives
 * the element a view of its own, and an attribute a main-thread script set.
 */

import { Component, signal } from '@angular/core';
import {
  LYNX_ELEMENTS,
  LynxGestureDetector,
  MainThreadElement,
  PanGesture,
  TapGesture,
} from '@blotch/angular-lynx';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, waitForUpdate } from './index.js';

/**
 * The gesture the testing environment's __SetGestureDetector keeps on a
 * native element (one at a time).
 */
type Registered = { id: number; type: number } | undefined;

const gestureOf = (element: Element | null): Registered =>
  (element as unknown as { gesture?: Registered } | null)?.gesture;

const shown = signal(true);

/**
 * Shows what's projected into it only while `shown` is true: Angular keeps
 * the projected elements while it's false, and puts the same ones back.
 */
@Component({
  selector: 'test-toggled-slot',
  imports: [LYNX_ELEMENTS],
  template: `
    <view class="slot">
      @if (shown()) {
        <ng-content />
      }
    </view>
  `,
})
class ToggledSlot {
  readonly shown = shown;
}

const tap = new TapGesture();
const pan = new PanGesture();

@Component({
  selector: 'test-projected-gesture',
  imports: [LYNX_ELEMENTS, ToggledSlot, LynxGestureDetector],
  template: `
    <test-toggled-slot>
      <view class="target" [lynxGesture]="gestures()"></view>
    </test-toggled-slot>
  `,
})
class ProjectedGesture {
  readonly gestures = signal<TapGesture | PanGesture | never[]>(tap);
}

@Component({
  selector: 'test-projected-view',
  imports: [LYNX_ELEMENTS, ToggledSlot],
  template: `
    <test-toggled-slot>
      <view class="target"></view>
    </test-toggled-slot>
  `,
})
class ProjectedView {}

/**
 * Takes the projected content away, then puts it back.
 */
const toggle = async (): Promise<void> => {
  shown.set(false);
  await waitForUpdate();
  shown.set(true);
  await waitForUpdate();
};

beforeEach(() => {
  shown.set(true);
  // test-toggled-slot and test-projected-* are no Lynx elements: each falls
  // back to a view, with a warning.
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a rebuilt element', () => {
  it('keeps its gesture', async () => {
    const { container } = await render(ProjectedGesture);
    const before = container.querySelector('.target');
    expect(gestureOf(before)?.id).toBe(tap.id);

    await toggle();

    const after = container.querySelector('.target');
    // A new native element, or nothing here was rebuilt.
    expect(after).not.toBe(before);
    expect(gestureOf(after)?.id).toBe(tap.id);
  });

  it('stays non-flatten, so Android gives it a view to take its gestures', async () => {
    const { container } = await render(ProjectedGesture);
    expect(container.querySelector('.target')!.getAttribute('flatten')).toBe(
      'false',
    );

    await toggle();

    expect(container.querySelector('.target')!.getAttribute('flatten')).toBe(
      'false',
    );
  });

  it('takes a new gesture in place of the old, and lets go of it, after it was rebuilt', async () => {
    const { container, componentRef } = await render(ProjectedGesture);
    await toggle();

    componentRef.instance.gestures.set(pan);
    await waitForUpdate();
    expect(gestureOf(container.querySelector('.target'))?.id).toBe(pan.id);

    componentRef.instance.gestures.set([]);
    await waitForUpdate();
    expect(gestureOf(container.querySelector('.target'))).toBeUndefined();
  });

  it('keeps the attribute a main-thread script set', async () => {
    const { container } = await render(ProjectedView);
    // What a script's `event.currentTarget` is: the testing environment's
    // native elements are the DOM's.
    const script = new MainThreadElement(
      container.querySelector('.target') as never,
    );
    script.setAttribute('accessibility-label', 'Tapped');
    await waitForUpdate();
    expect(
      container.querySelector('.target')!.getAttribute('accessibility-label'),
    ).toBe('Tapped');

    await toggle();

    expect(
      container.querySelector('.target')!.getAttribute('accessibility-label'),
    ).toBe('Tapped');
  });
});
