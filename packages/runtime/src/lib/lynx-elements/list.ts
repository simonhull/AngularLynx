import { Directive } from '@angular/core';
import { LynxElementBase, itemCountInput, itemKeyInput } from './base';

/**
 * High-performance virtualized list, equivalent to RecyclerView / UITableView.
 *
 * Gaps between items aren't attributes: `list-main-axis-gap` and
 * `list-cross-axis-gap` are CSS properties, which Lynx's list reads from its
 * computed style, so set them in `style` (`[style.list-main-axis-gap]`).
 */
@Directive({
  selector: 'list',
  inputs: [
    'list-type',
    'span-count',
    'scroll-orientation',
    'enable-scroll',
    'enable-nested-scroll',
    'bounces',
    'sticky',
    'sticky-offset',
    'scroll-bar-enable',
    'initial-scroll-index',
    { name: 'upper-threshold-item-count', transform: itemCountInput },
    { name: 'lower-threshold-item-count', transform: itemCountInput },
    'scroll-event-throttle',
    'need-visible-item-info',
    'need-layout-complete-info',
    'preload-buffer-count',
    'item-snap',
    'update-animation',
    'enable-async-list',
    'enable-insert-platform-view-operation',
    'experimental-search-ref-anchor-strategy',
    'harmony-scroll-edge-effect',
    'recycle',
  ],
})
export class LynxList extends LynxElementBase {
  /**
   * Layout algorithm.
   * - `'single'`    — one item per row/column
   * - `'flow'`      — fixed column count, items fill left-to-right
   * - `'waterfall'` — Pinterest-style varying-height columns
   */
  declare 'list-type'?: 'single' | 'flow' | 'waterfall';
  /**
   * Number of columns (flow/waterfall) or rows (horizontal single).
   */
  declare 'span-count'?: number;
  /**
   * Scroll axis. @default 'vertical'
   */
  declare 'scroll-orientation'?: 'vertical' | 'horizontal';
  declare 'enable-scroll'?: boolean;
  declare 'enable-nested-scroll'?: boolean;
  declare bounces?: boolean;
  declare sticky?: boolean;
  /**
   * Offset in px for sticky items.
   */
  declare 'sticky-offset'?: number;
  declare 'scroll-bar-enable'?: boolean;
  /**
   * Scroll to this item index on first render.
   */
  declare 'initial-scroll-index'?: number;
  /**
   * Number of items from the top that triggers bindscrolltoupper.
   */
  declare 'upper-threshold-item-count'?: number;
  /**
   * Number of items from the bottom that triggers bindscrolltolower.
   */
  declare 'lower-threshold-item-count'?: number;
  /**
   * Minimum interval in ms between scroll events.
   */
  declare 'scroll-event-throttle'?: number;
  /**
   * Include visible item info in scroll event payloads.
   */
  declare 'need-visible-item-info'?: boolean;
  /**
   * Include layout completion info in events.
   */
  declare 'need-layout-complete-info'?: boolean;
  /**
   * Number of items to preload beyond the visible area.
   */
  declare 'preload-buffer-count'?: number;
  /**
   * Snap behavior: `{ factor: 0–1, offset: px }`.
   */
  declare 'item-snap'?: { factor: number; offset: number };
  /**
   * Insert/remove animation style.
   */
  declare 'update-animation'?: 'default' | 'none';
  /**
   * Required by Lynx's native list UI whenever the app uses the standard
   * dual-thread engine strategy (always true for AngularLynx) — without it
   * the native list silently never applies its data source, so
   * `componentAtIndex` is never called and no items render. The renderer
   * sets this to `true` by default at element creation; bind it explicitly
   * only to opt back into the sync (all-on-UI) engine strategy.
   * @default true
   */
  declare 'enable-async-list'?: boolean;
  /**
   * Insert list-item platform views via the C++ list's operations. Recommended
   * with multi-thread engine strategies. @default false
   */
  declare 'enable-insert-platform-view-operation'?: boolean;
  /**
   * How the list picks a reference anchor when on-screen items are removed:
   * 0 = none, 1 = toward start, 2 = toward end (experimental). @default 0
   */
  declare 'experimental-search-ref-anchor-strategy'?: 0 | 1 | 2;
  /**
   * Allow scrolling when the content is smaller than the list (Harmony). @default false
   */
  declare 'harmony-scroll-edge-effect'?: boolean;
  /**
   * Recycle the rows of a `@for` directly inside this list, as
   * `*lynxListFor` does: the build rewrites the `@for` as a `*lynxListFor`
   * row before Angular compiles it. Read by the build, as a plain attribute
   * (`<list recycle>`), and never sent to native; a binding (`[recycle]`)
   * does nothing. A reused row keeps its own state for the next item, so
   * derive what a row shows from its item. The `listRecycle` build option
   * turns the rewrite off.
   */
  declare recycle?: boolean | '';
}

/**
 * Child of `<list>`; represents a single virtualized cell.
 */
@Directive({
  selector: 'list-item',
  inputs: [
    { name: 'item-key', transform: itemKeyInput },
    'full-span',
    'sticky-top',
    'sticky-bottom',
    'recyclable',
    'reuse-identifier',
    'estimated-main-axis-size-px',
  ],
})
export class LynxListItem extends LynxElementBase {
  /**
   * Stable unique key for this item — used for diffing and recycling.
   * Must be unique within the list. A number is handed to Lynx as a string.
   */
  declare 'item-key'?: string | number;
  /**
   * Whether this item spans all columns (full-width in flow/waterfall).
   */
  declare 'full-span'?: boolean;
  /**
   * Stick this item to the top of the list while scrolling.
   */
  declare 'sticky-top'?: boolean;
  /**
   * Stick this item to the bottom of the list while scrolling.
   */
  declare 'sticky-bottom'?: boolean;
  /**
   * Whether this item's view can be recycled. @default true
   */
  declare recyclable?: boolean;
  /**
   * Reuse pool identifier — items with the same identifier share views.
   */
  declare 'reuse-identifier'?: string;
  /**
   * Estimated item size in px for layout pre-calculation.
   */
  declare 'estimated-main-axis-size-px'?: number;
}
