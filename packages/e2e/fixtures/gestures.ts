import { Component, input, signal } from '@angular/core';
import {
  FlingGesture,
  Gesture,
  LYNX_ELEMENTS,
  LynxGestureDetector,
  PanGesture,
} from '@blotch/angular-lynx';

/** How far the pan must move before it activates. */
const MIN_DISTANCE = 20;

/**
 * Shows what's projected into it only while `shown` is true. Angular keeps
 * the projected elements while it's false, and puts the same ones back.
 */
@Component({
  selector: 'app-gesture-slot',
  imports: [LYNX_ELEMENTS],
  template: `
    @if (shown()) {
      <ng-content />
    }
  `,
})
export class GestureSlot {
  readonly shown = input(true);
}

/**
 * E2E fixture loaded through `loadComponent`, for native/gestures.yaml and,
 * on Lynx for Web (whose gestures the runtime recognizes itself, since
 * web-core's `__SetGestureDetector` does nothing), playwright/render.test.ts.
 *
 * One swipe across "Swipe here" runs a pan and a fling together (issue #56):
 * - "Pan from touch" says whether the pan's `translationX` at `onStart`
 *   includes the distance moved before it activated. The translation used to
 *   restart at `onStart`, so it read 0 there.
 * - "Fling ended" says whether the fling's `onEnd` ran. Lynx fires a fling's
 *   `onEnd` only after its `onBegin`, and only when an `onBegin` is
 *   registered; neither gesture registers one here, so LynxGestureDetector
 *   must. The fling shares the element with the pan because Lynx flings only
 *   the element that won the touch, and a fling alone ignores the touch until
 *   the finger lifts.
 *
 *
 * "Remount" takes the swipe area out and puts it back (issue #1133). It's
 * projected into an `@if`, so Angular puts the same elements back, and the
 * runtime gives them new native elements: they must get the gestures again,
 * and on Android the `flatten: false` that gives the area a view to take
 * them on. It clears both results once the area is back, for a second swipe.
 *
 * The page renders where the lazy page does, below the counter page, so it's
 * one row: on CI's 320x640 Android emulator, a second row would be off the
 * screen. The row has no top margin, so "Remount" under the results doesn't
 * make it taller. The texts aren't flattened, so Maestro can see them on
 * Android (see counter.ts).
 */
@Component({
  selector: 'app-gestures',
  imports: [LYNX_ELEMENTS, LynxGestureDetector, GestureSlot],
  template: `
    <view style="display: flex; flex-direction: row;">
      <app-gesture-slot [shown]="shown()">
        <view
          [lynxGesture]="swipe"
          style="width: 100px; padding: 12px; background-color: #e0e0e0;"
        >
          <text flatten="false">Swipe here</text>
        </view>
      </app-gesture-slot>
      <view style="margin-left: 16px;">
        <text flatten="false"
          >Pan from touch: {{ panFromTouch() ? 'yes' : 'no' }}</text
        >
        <text flatten="false"
          >Fling ended: {{ flingEnded() ? 'yes' : 'no' }}</text
        >
        <text flatten="false" (bindtap)="remount()">Remount</text>
      </view>
    </view>
  `,
})
export class GesturesRoute {
  readonly panFromTouch = signal(false);
  readonly flingEnded = signal(false);
  readonly shown = signal(true);

  readonly swipe = Gesture.Simultaneous(
    new PanGesture()
      .minDistance(MIN_DISTANCE)
      .onStart((event) =>
        this.panFromTouch.set(Math.abs(event.translationX) >= MIN_DISTANCE),
      ),
    new FlingGesture().onEnd(() => this.flingEnded.set(true)),
  );

  /**
   * Takes the swipe area out, and puts it back in a later cycle, after the
   * flush that destroyed its native elements: put back in the same one, it
   * would only have moved. Its results clear as it comes back, so "Fling
   * ended: no" says it's there to swipe again.
   */
  remount(): void {
    this.shown.set(false);
    setTimeout(() => {
      this.shown.set(true);
      this.panFromTouch.set(false);
      this.flingEnded.set(false);
    }, 300);
  }
}
