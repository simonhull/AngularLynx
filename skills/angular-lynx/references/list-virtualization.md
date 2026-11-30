# List Virtualization

## Overview

`<list>` is Lynx's native virtualized list: it draws only the items near the screen. Use it for any list with more than a handful of items, with `@for` for a few dozen, and for hundreds or more a `@for` in a `<list recycle>` or `*lynxListFor`, which build an item's Angular view only when the list asks for it and reuse the views of items scrolled away.

## Basic Usage

```html
<list
  class="item-list"
  list-type="single"
  scroll-orientation="vertical"
  span-count="1"
>
  @for (item of items(); track item.id) {
  <list-item [item-key]="item.id" class="item">
    <text class="item-text">{{ item.name }}</text>
  </list-item>
  }
</list>
```

### Required Attributes

- **`item-key`** on every `<list-item>` — a unique, stable key, the `@for`'s `track` value: `[item-key]="item.id"` (a number reaches Lynx as a string). The native list keeps each cell by it. Without one the renderer keys the item by its element's unique id, so nothing crashes, but an item Angular makes again (a new object for the same data) is a new item to native: its cell is made again, not kept. Two items with the same key confuse the list
- **`list-type`** — `"single"` for standard lists, `"flow"` for waterfall/masonry layouts
- **`scroll-orientation`** — `"vertical"` or `"horizontal"`

### Optional Attributes

- **`span-count`** — number of columns (for grid/flow layouts). Default is `1`.
- **`upper-threshold-item-count`** / **`lower-threshold-item-count`** — `(bindscrolltoupper)` / `(bindscrolltolower)` fire when fewer than this many items remain above or below the screen (`upper-threshold` and `lower-threshold`, in px, are `<scroll-view>`'s). Bind them typed (`[lower-threshold-item-count]="5"`); written as a static attribute or `[attr.…]`, the renderer still hands them to Lynx as numbers: Android's list ignores a string there
- **`initial-scroll-index`** — the item to start at
- **`need-visible-item-info`** — adds `attachedCells` to the scroll events
- **On a `<list-item>`:** `full-span` (a whole row of a `flow` list, such as a section header), `sticky-top`/`sticky-bottom` (with `sticky` on the list), `estimated-main-axis-size-px` and `recyclable`. Native reads them from `update-list-info`, which the renderer fills in from the `<list-item>`s an `@for` or the template writes (and updates when a binding changes them); `*lynxListFor` takes them from `itemAttributes`

## How It Works

1. The renderer tells the native list which items exist (their `item-key`s, in order) with `update-list-info`, at the end of each change detection
2. When an item scrolls into view, the list asks for it by index (`componentAtIndex`)
3. When an item scrolls away, past `preload-buffer-count`, the list lets go of its element (`enqueueComponent`)

With `@for`, Angular builds every item's view (and its elements) up front, the list only draws the ones near the screen, and every view stays. With `*lynxListFor`, step 2 builds the item's view, or gives it the view of an item from step 3: a list of 1,000 rows builds about as many views as fit on the screen (measured: 14 instead of 1,000, and a third of the memory).

## `<list recycle>`: a `@for` That Recycles

Add a plain `recycle` attribute to the `<list>`, and the build rewrites each `@for` directly inside it as a `*lynxListFor` row before Angular compiles it (the build plugin's `list-recycle.ts`). It's opt-in because a recycled row keeps its own state for the next item.

```html
<list recycle list-type="single" class="h-full">
  @for (contact of contacts(); track contact.id; let i = $index) {
  <list-item [estimated-main-axis-size-px]="64">
    <app-contact-row [contact]="contact" [position]="i" />
  </list-item>
  } @empty {
  <list-item><text>No contacts</text></list-item>
  }
</list>
```

- **`track` becomes `trackBy`** (an arrow function in the template, which Angular keeps between checks); `track contact` needs none. Don't write `item-key`: it's dropped.
- **Layout attributes on the `<list-item>`** (`estimated-main-axis-size-px`, `full-span`, `sticky-top`, `sticky-bottom`, `recyclable`, `reuse-identifier`), static or bound, become `itemAttributes`. A binding must read only the item and its index (or nothing).
- **`$index`, `$count`, `$first`, `$last`, `$even`, `$odd`** and aliases work in the row. **`@empty`** becomes an `@if` beside the row; make its content a `<list-item>`. The collection is read once (a `@let`), so `| async` subscribes once.
- **Left as a plain `@for`, with a build warning saying why**: a body that isn't exactly one `<list-item>` (two roots, an `@if` around it, a component as the row), a `@for` not directly in the list (inside an `@if` in it, or projected into a component's list: use `*lynxListFor`, which handles projection), an `i18n` block around the list, a layout binding that reads component state (`[estimated-main-axis-size-px]="rowHeight()"`), a `track` reading `$count`/`$first`/…, or a component with `standalone: false`.
- **The row-state caveat is `*lynxListFor`'s** (below): a reused row's signals, a field's text, a nested scroll position go on to the next item. Derive what a row shows from its item.
- **`recycle` is build-time only**: write it as a plain attribute (`[recycle]` does nothing); the runtime never sends it to native. Needs an AOT build. `"listRecycle": false` in angular.json (or `pluginAngularLynx({ listRecycle: false })`) turns the rewrite off everywhere. `ng test` and the language service see the `@for` as written.
- Measured on `examples/element-list` (1,000 rows): 12–13 rows built at launch and 17 after flinging to the end on a Pixel, as `*lynxListFor`; a plain `@for` builds 1,000.

## `*lynxListFor` for Long Lists

Put it on the `<list-item>`, directly in the `<list>` (or in content a component such as `ui-list` projects into one). It's in `LYNX_ELEMENTS`.

```typescript
@Component({
  selector: 'app-contacts',
  imports: [LYNX_ELEMENTS],
  template: `
    <list list-type="single" class="h-full">
      <list-item
        *lynxListFor="
          let contact of contacts();
          trackBy: byId;
          itemAttributes: layout;
          let i = index
        "
      >
        <app-contact-row [contact]="contact" [position]="i" />
      </list-item>
    </list>
  `,
})
export class Contacts {
  readonly contacts = signal<Contact[]>([]);
  readonly byId = (_: number, contact: Contact) => contact.id;
  readonly layout = (contact: Contact): LynxListItemAttributes => ({
    'estimated-main-axis-size-px': 64,
    'reuse-identifier': contact.pinned ? 'pinned' : 'row',
  });
}
```

- **The key and layout come from the data, not the `<list-item>`**: the list needs them before the item has a view. `trackBy` gives the `item-key` (as a string; without it items are keyed by identity, and a repeated key is made unique with a warning). `itemAttributes` gives `estimated-main-axis-size-px`, `full-span`, `sticky-top`, `sticky-bottom`, `recyclable` and `reuse-identifier`; written on the `<list-item>` itself they aren't read until it's built.
- **The context is `@for`'s**: `let item`, `index`, `count`, `first`, `last`, `even`, `odd` (`LynxListForContext`).
- **A reused view keeps what isn't bound to its item**: a child component's own signals, a field's text and focus, a nested scroll position. Derive what a row shows from its item (`input()`, `computed()`, `linkedSignal()`), keep what the user changes in the parent by key, and give an item whose view must stay its own `recyclable: false` (it gets its own view back each time).
- **Different layouts, different `reuse-identifier`s**: an item only reuses the view of an item with the same one, such as a header and a row.
- **A row's cost is mostly Angular checking its views**, each time it shows another item. While the list scrolls, the runtime checks the next row ahead, once the list's layout pass is over, with the view of a row scrolled away, so the list's layout only waits for a row it didn't guess. The check costs the same either way, on the same thread as layout and Lynx's animations. The biggest cost is an `@for` inside the row whose keys change from item to item, such as a Pokémon's type dots tracked by type. A reused row then destroys those views and builds new ones, since `@for` never gives a view to another key. That was 30% of a row's bind in a benchmark. Track such values by `$index` when nothing in their views keeps state (tags, dots, stars): −22%. Or write out a short list with a known maximum, hidden with `display: none`: −45%. An `@if` that stays true costs almost nothing, and a small stateless child component about 5% (see `investigations/list.md`).
- **A row can be checked before it's on screen**: the row bound ahead, above, shows the next item while the list scrolls, so its `input()`s, `computed()`s and `effect()`s run for that item a moment early, and for one that never scrolls in if the list stops or turns back. Don't take a row's check as the item being seen (for analytics, or marking it read): use the list's `(bindscroll)` with `need-visible-item-info`, or `exposure-id` on the `<list-item>`.
- **Data changes work as with `@for`**: inserts, removals and moves update the native list, and the views on screen show new values. An array changed in place (`push()`) shows too.
- **Tests and the web preview**: native asks for a list's items, `@for`'s or `*lynxListFor`'s, and nothing plays native's part in `ng test`, so a test doesn't see them: test the item's component on its own. Lynx for Web's `<list>` asks for every item at once and never lets one go, so every item gets a view there.

## Styling

```css
.item-list {
  height: 400px; /* explicit height required, same as scroll-view */
  width: 100%;
}

.item {
  padding: 12px;
  border-bottom-width: 1px;
  border-bottom-color: #e0e0e0;
}
```

## Flow Layout (Waterfall/Masonry)

```html
<list
  list-type="flow"
  span-count="2"
  scroll-orientation="vertical"
  class="grid"
>
  @for (item of items(); track item.id) {
  <list-item [item-key]="item.id" class="grid-item">
    <image [src]="item.imageUrl" mode="aspectFit" />
    <text>{{ item.title }}</text>
  </list-item>
  }
</list>
```

## Scrolling From Code

`scrollToPosition` takes **`position`**, the item's index (`index` is ignored, and the call does nothing):

```typescript
this.list().nativeElement.invoke?.('scrollToPosition', {
  position: this.items().length - 1,
  alignTo: 'bottom', // 'top' (default), 'middle' or 'bottom'
  offset: 0, // px further, after aligning
  smooth: true,
});
```

On iOS and Android, a call made in the same change detection that changes the list's items goes to the list with the flush that sends them, after them, as in React Lynx.

In the web preview the list scrolls to the item's top plus `offset` and ignores `alignTo` and `itemKey`, and it can't scroll to items Angular has just added until they're in the page, a frame or two later, with no event to say so (`bindlayoutcomplete` isn't sent there): retry each frame for a few frames.

## Loading Older Items Above (a Chat)

A chat opens on its newest message and loads older ones as the person scrolls up: `[upper-threshold-item-count]="4"` and `(bindscrolltoupper)` to fetch a page, prepended to the items.

- **Nothing keeps the person's place.** Items inserted above the visible ones push them down, so the new page slides into view (measured in the web preview). Put the list back yourself: give the rows above the first item fixed heights, so where that item sits is their sum less the `scrollTop` from `(bindscroll)`; after the page renders, `scrollToPosition` to that item with `alignTo: 'top'` and `offset` minus that distance, from `(bindlayoutcomplete)` on iOS and Android and retried each frame in the web preview.
- **Opening at the end:** on iOS, `initial-scroll-index` and a `scrollToPosition` in the first frames don't land while a `<lynx-stack-outlet>` screen slides in. Scroll to the last item each frame for the first ~40 frames, and stop when the person drags (`(bindscrollstatechange)` state `2`, or a `(bindscroll)` with `eventSource` `2` in the web preview).
- **`attachedCells`** (with `need-visible-item-info`) in the web preview lists every item the list has rendered, not only those on screen, with `top` relative to the list's top: filter it before taking the first one as the topmost visible item.

`examples/chat` (Par Avion) does all of this.

## Important Rules

1. **Never use `<view>` for long lists** — it creates all elements upfront, exhausting the element pool. `@for` in a `<list>` does too, on the Angular side: use `<list recycle>` or `*lynxListFor` for hundreds of items or more. Lynx places each element inserted before a sibling by walking the container's children, so 5,000 rows inserted that way take about 12.5 million steps. Angular puts every `@for` row before its anchor, but the runtime appends the rows when what follows the `@for` in its container is anchors and up to four elements, such as a footer, built in the same render. Under a footer already on the screen, it appends a cycle's rows past the first 32 when the footer holds only views, texts and images, and moves the footer back after them (a field or a native view in it would lose its focus or state as its view moved). Otherwise rows added later each cost more with each row already there: give a long `@for` that grows a container of its own
2. **Give every `item-key`** — without it the item is keyed by its element, and a re-created item loses its cell. `*lynxListFor` sets it from `trackBy`
3. **`<list-item>` must be a direct child of `<list>`** — wrapping it in other elements breaks recycling
4. **Don't set `z-index` on `<list-item>`** — it interferes with the recycling mechanism. Set z-index on content inside the list item instead
5. **Explicit height required** — same as `<scroll-view>`, the list needs a bounded height to scroll
6. **Check a footer at the end of a flow list on iOS** — a `full-span="true"` item at the end of a `list-type="flow"` list once opened the list scrolled to its end (measured once, Lynx 4.4, before a template's `full-span` reached native). Since then, `ui-bar-scroll`'s full-span spacer at the end of a flow list opened at the top (iOS 27 Simulator). Clear floating bars with `ui-bar-scroll` on the list (see routing.md), or `padding-bottom` on the list

## List vs Scroll-View

|                     | `<list>`                         | `<scroll-view>`                    |
| ------------------- | -------------------------------- | ---------------------------------- |
| Virtualization      | Yes — only visible items exist   | No — all items created upfront     |
| Element pool impact | Minimal — recycles elements      | High — one element per item        |
| Use for             | 10+ items, dynamic content       | Small fixed content, mixed layouts |
| Recycling           | Views reused with `*lynxListFor` | None                               |
