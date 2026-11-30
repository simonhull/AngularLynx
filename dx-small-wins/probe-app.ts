import { Component, signal } from '@angular/core';
import { LYNX_ELEMENTS } from '@blotch/angular-lynx';

/**
 * A probe for $event.stopPropagation() on nested taps and for ARIA on
 * VoiceOver and TalkBack. Not committed.
 */
@Component({
  selector: 'app-root',
  host: { '(document:click)': 'note("document")' },
  template: `
    <view
      class="h-full bg-zinc-50 px-4 pt-[calc(1rem+env(safe-area-inset-top))]"
    >
      <view
        class="rounded-xl bg-indigo-100 p-3"
        (click)="note('outer')"
        aria-label="Outer"
      >
        <text class="mb-2 text-[13px]">Outer (click)</text>
        <view class="flex flex-row gap-2">
          <view class="flex-1 rounded-lg bg-indigo-500 p-3" (click)="note('plain')">
            <text class="text-[13px] text-white">Plain</text>
          </view>
          <view
            class="flex-1 rounded-lg bg-indigo-500 p-3"
            (click)="note('stop'); $event.stopPropagation()"
          >
            <text class="text-[13px] text-white">Stop</text>
          </view>
          <view class="flex-1 rounded-lg bg-indigo-500 p-3" (catchtap)="note('catch')">
            <text class="text-[13px] text-white">Catch</text>
          </view>
          <view
            class="flex-1 rounded-lg bg-indigo-500 p-3"
            (click)="note('immediate'); $event.stopImmediatePropagation()"
            (bindtap)="note('immediate-second')"
          >
            <text class="text-[13px] text-white">Imm</text>
          </view>
        </view>
      </view>
      <view class="mt-2 flex flex-row gap-2">
        <view class="rounded-lg bg-zinc-300 p-3" (click)="clear()">
          <text class="text-[13px]">Clear</text>
        </view>
        <text class="flex-1 text-[13px]" id="log">{{ log().join(' > ') }}</text>
      </view>

      <text class="mt-4 text-[15px] font-bold">ARIA</text>
      <view
        class="mt-2 rounded-lg bg-white p-3"
        role="button"
        aria-label="Probe button"
      >
        <text class="text-[13px]">role=button aria-label</text>
      </view>
      <view class="mt-2 rounded-lg bg-white p-3" role="heading" aria-label="Probe heading">
        <text class="text-[13px]">role=heading</text>
      </view>
      <view
        class="mt-2 rounded-lg bg-white p-3"
        role="switch"
        aria-label="Probe switch"
        aria-valuetext="On"
      >
        <text class="text-[13px]">role=switch valuetext=On</text>
      </view>
      <view
        class="mt-2 rounded-lg bg-white p-3"
        role="button"
        [aria-label]="selectedLabel()"
        [aria-selected]="true"
        [aria-disabled]="true"
      >
        <text class="text-[13px]">bound, selected, disabled</text>
      </view>
      <view class="mt-2 rounded-lg bg-white p-3" aria-hidden="true">
        <view role="button" aria-label="Probe hidden">
          <text class="text-[13px]">inside aria-hidden</text>
        </view>
      </view>
      <view class="mt-2 rounded-lg bg-white p-3" aria-hidden="true" flatten="false">
        <view role="button" aria-label="Probe hidden unflattened">
          <text class="text-[13px]">inside aria-hidden, flatten=false</text>
        </view>
      </view>
      <view class="mt-2 rounded-lg bg-white p-3" [accessibility-elements-hidden]="true">
        <view role="button" aria-label="Probe hidden by Lynx attribute">
          <text class="text-[13px]">inside accessibility-elements-hidden</text>
        </view>
      </view>
      <view
        class="mt-2 rounded-lg bg-white p-3"
        role="button"
        aria-label="From ARIA"
        accessibility-label="Own label"
      >
        <text class="text-[13px]">own accessibility-label wins</text>
      </view>
      <view class="mt-2 rounded-lg bg-white p-3" role="img" aria-label="Probe image"></view>
      <text class="mt-2 text-[13px]" role="presentation">Presentation text</text>
    </view>
  `,
  imports: [LYNX_ELEMENTS],
})
export class App {
  readonly log = signal<string[]>([]);
  readonly selectedLabel = signal('Probe selected');

  note(name: string): void {
    console.log(`DXPROBE ${name}`);
    this.log.update((entries) => [...entries, name]);
  }

  clear(): void {
    console.log('DXPROBE clear');
    this.log.set([]);
  }
}
