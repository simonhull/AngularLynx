import { Component, input, signal } from '@angular/core';
import {
  LYNX_ELEMENTS,
  LynxGestureDetector,
  LynxMainThreadEvent,
  TapGesture,
  mainThreadFn,
  type MainThread,
} from '@blotch/angular-lynx';

/** A main-thread script that clamps the tapped text to one line. */
const clamp = mainThreadFn((event: MainThread.TouchEvent) => {
  event.currentTarget.setAttribute('text-maxline', '1');
});

/** Projected content in an @if, as an accordion holds it. */
@Component({
  selector: 'app-collapse',
  imports: [LYNX_ELEMENTS],
  template: `@if (open()) {
    <view style="padding: 8px; background-color: #eeeeee;"><ng-content /></view>
  }`,
})
export class Collapse {
  readonly open = input(true);
}

@Component({
  selector: 'app-root',
  imports: [LYNX_ELEMENTS, LynxGestureDetector, LynxMainThreadEvent, Collapse],
  template: `
    <view style="padding-top: 80px; padding-left: 16px; padding-right: 16px; height: 100%; background-color: #ffffff;">
      <text flatten="false" style="font-size: 18px; color: #000;">Recreate probe</text>
      <view style="display: flex; flex-direction: row; margin-top: 12px; margin-bottom: 12px;">
        <text flatten="false" (bindtap)="open.set(false)" style="padding: 10px; background-color: #ffcccc; color: #000;">Hide</text>
        <text flatten="false" (bindtap)="open.set(true)" style="padding: 10px; margin-left: 12px; background-color: #ccffcc; color: #000;">Show</text>
        <text flatten="false" style="padding: 10px; margin-left: 12px; color: #000;">Open: {{ open() ? 'yes' : 'no' }}</text>
      </view>
      <text flatten="false" style="color: #000;">Gesture taps: {{ taps() }}</text>
      <app-collapse [open]="open()">
        <view [lynxGesture]="tap" style="height: 60px; background-color: #3b82f6; justify-content: center; align-items: center;">
          <text style="color: #fff;">Tap gesture here</text>
        </view>
        <text
          [mainThreadBindtap]="clamp"
          style="margin-top: 12px; color: #000; font-size: 16px;"
        >Script text: tap to clamp to one line. Line two of the text goes on here. Line three keeps going so it wraps for certain on any phone.</text>
      </app-collapse>
    </view>
  `,
})
export class App {
  readonly open = signal(true);
  readonly taps = signal(0);
  readonly clamp = clamp;
  readonly tap = new TapGesture().onEnd(() => this.taps.update((n) => n + 1));
}
