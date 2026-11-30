import { Component, signal } from '@angular/core';
import { LYNX_ELEMENTS } from '@blotch/angular-lynx';

type Row = { id: number; name: string };
const rows = (n: number, from = 0): Row[] =>
  Array.from({ length: n }, (_, i) => ({ id: from + i, name: `Row ${from + i}` }));

/** item-key probe: no key, and a number key. Not committed. */
@Component({
  selector: 'app-root',
  template: `
    <view class="h-full flex flex-col bg-zinc-50 pt-[calc(1rem+env(safe-area-inset-top))]">
      <view class="flex flex-row gap-2 px-4">
        <view class="rounded-lg bg-zinc-300 p-3" (click)="renew()"><text>New objects</text></view>
        <view class="rounded-lg bg-zinc-300 p-3" (click)="prepend()"><text>Prepend</text></view>
        <text>{{ status() }}</text>
      </view>
      <view class="flex flex-1 flex-row">
        <list class="flex-1" list-type="single" scroll-orientation="vertical">
          @for (row of noKey(); track row.id) {
            <list-item><text class="p-2">no key {{ row.name }}</text></list-item>
          }
        </list>
        <list class="flex-1" list-type="single" scroll-orientation="vertical">
          @for (row of numberKey(); track row.id) {
            <list-item [item-key]="row.id"><text class="p-2">key {{ row.name }}</text></list-item>
          }
        </list>
      </view>
    </view>
  `,
  imports: [LYNX_ELEMENTS],
})
export class App {
  readonly noKey = signal(rows(40));
  readonly numberKey = signal(rows(40));
  readonly status = signal('start');
  #next = -1;

  renew(): void {
    this.noKey.update((r) => r.map((x) => ({ ...x })));
    this.numberKey.update((r) => r.map((x) => ({ ...x })));
    this.status.set('renewed');
  }

  prepend(): void {
    const row = { id: this.#next, name: `Row ${this.#next}` };
    this.#next--;
    this.noKey.update((r) => [row, ...r]);
    this.numberKey.update((r) => [row, ...r]);
    this.status.set(`prepended ${row.id}`);
  }
}
