import {
  type OnDestroy,
  ApplicationRef,
  Component,
  Directive,
  ElementRef,
  Injector,
  Renderer2,
  ViewEncapsulation,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  LYNX_ELEMENTS,
  LynxAccessibilitySettings,
  LynxSystemInfo,
  MainThreadElement,
  afterFrame,
} from '@blotch/angular-lynx';

import { DURATION, EASING } from '@blotch/dolan/utils/animate';
import { cn } from '@blotch/dolan/utils/cn';
import { concentricRadius } from '../glass/concentric-radius';
import { UiGlass } from '../glass/glass';
import { type GlassDesign, injectGlassDesign } from '../glass/glass-design';

/**
 * `'default'` is the sheet's own look, the same on every platform. `'glass'`
 * is the platform's sheet: Liquid Glass on iOS 26 and later (and in the web
 * preview, and on Android with `provideGlass({ android: 'glass' })`), the
 * opaque sheet of iOS 15 to 25, and Material 3's bottom sheet on Android.
 */
export type BottomSheetVariant = 'default' | 'glass';

/**
 * A height the sheet rests at, as iOS calls them:
 *
 * - `'fit'`: its content's height (the default).
 * - `'medium'`: half the screen.
 * - `'large'`: the whole screen below the status bar.
 */
export type SheetDetent = 'fit' | 'medium' | 'large';

/** What the sheet draws: its own default look, or a glass design's. */
type SheetLook = 'default' | GlassDesign;

/**
 * Where the sheet is going: nowhere, after the finger, up as it opens, down
 * as it closes, back up after a short drag, to a detent (`'prepare'` draws
 * it where it was, laid out at a taller detent, for `'settle'` to move it
 * there), out of the control that presents it, or back into it (see
 * UiSheetSource).
 */
type SheetMotion =
  | 'rest'
  | 'drag'
  | 'open'
  | 'close'
  | 'snap'
  | 'prepare'
  | 'settle'
  | 'grow'
  | 'shrink';

/**
 * AngularLynx's element, which an `ElementRef` to a Lynx element holds: the
 * control a sheet grows out of.
 */
type SourceElement = { readonly element: unknown };

/**
 * The panel's place on the screen, as its style sets it: how far it is from
 * the left, right and bottom edges, and its height, in px.
 */
type PanelFrame = {
  readonly left: number;
  readonly right: number;
  readonly bottom: number;
  readonly height: number;
};

/**
 * A sheet a control presents (see UiSheetSource): `ui-bottom-sheet`, or
 * `ui-sheet`, which hands the control on to its own.
 */
export type SheetSourceTarget = {
  /** Whether the sheet covers the control now, which hides meanwhile. */
  coversSource(): boolean;
  /** @internal Called by the `uiSheetSource` directive. */
  setSource(source: SourceElement | null, glass: UiGlass | null): void;
};

/** How many sheets there have been, for their glass ids. */
let sheetCount = 0;

/**
 * An element's box on the screen, or null where it can't be measured. Lynx
 * gives a script an element's position only through `boundingClientRect`,
 * which answers later.
 */
const measure = async (element: SourceElement) => {
  try {
    return await new MainThreadElement(
      element.element as ConstructorParameters<typeof MainThreadElement>[0],
    ).getBoundingClientRect({ relativeTo: 'screen' });
  } catch {
    return null;
  }
};

// Drag-to-dismiss tuning for the handle strip at the top of the sheet.
//
// Minimum downward travel (px) before releasing dismisses the sheet instead of
// snapping it back — small enough to feel responsive, large enough that a stray
// tap or tiny movement doesn't accidentally close it.
const DISMISS_THRESHOLD = 100;
// Off-screen translateY target (px) for the dismiss slide. Deliberately larger
// than any realistic sheet height so the panel fully clears the viewport. Kept
// in px, like the drag's offset it carries on from. Once the screen's height
// is known, a taller screen uses that instead.
const DISMISS_TRANSLATE = 600;

// Backdrop dim tuning. The scrim sits at the look's dim (see BACKDROP_DIM)
// when the sheet is fully open and lightens toward transparent as the handle is
// dragged down, so the dimming reads as coupled to how much of the sheet is
// still on screen.
//
// Drag distance (px) over which the backdrop fades from full dim to fully clear.
// Ideally this would be the panel's own height, but measuring it on the drag's
// background thread isn't cheap (getBoundingClientRect is main-thread/async), so
// we approximate a full reveal with a fixed travel that stays within the
// DISMISS_TRANSLATE off-screen distance. The dim reduces linearly across it.
const BACKDROP_CLEAR_DISTANCE = 500;

/**
 * How dark the backdrop gets behind each look: the default's own, iOS's
 * dimming view (black at 20%, measured on the iOS 27 Simulator, which iOS 15
 * to 25 share) and Material 3's scrim (black at 32%).
 */
const BACKDROP_DIM: Readonly<Record<SheetLook, number>> = {
  default: 0.5,
  glass: 0.2,
  frosted: 0.2,
  material: 0.32,
};

/**
 * How far a drag between detents has to go before the sheet moves on to the
 * next detent rather than settling back. Lynx reports no velocity, so a short
 * flick can't be told from a nudge: the distance decides.
 */
const DETENT_THRESHOLD = 50;

/**
 * How far iOS 26 insets a partial-height sheet from the sides and bottom of
 * the screen (measured on the iOS 27 Simulator: 8pt), so content shows around
 * it.
 */
const GLASS_INSET = 8;

/**
 * The corner radius of the display iOS 26 sheets nest in: the iPhone 16 Pro's
 * and later (62pt on the iOS 27 Simulator's iPhone 18 Pro). Lynx can't read a
 * phone's own, and earlier iPhones round less, so their inset sheets sit a
 * little rounder than their screens.
 */
const DISPLAY_RADIUS = 62;

/**
 * The glass sheet's corner radius: concentric with the display's corners, so
 * the gap around the inset sheet stays 8px wide round them. One radius for
 * all four corners, because Lynx's iOS glass ignores per-corner radii (it
 * draws a square shape with them) and can't animate a radius, so it never
 * changes either: at full height the bottom corners sit under the display's
 * own, which round more.
 */
const GLASS_RADIUS = concentricRadius(DISPLAY_RADIUS, GLASS_INSET);

/**
 * Material 3's level 1 elevation, as an inline style: Tailwind's shadow
 * classes draw nothing on Lynx.
 */
const MATERIAL_ELEVATION =
  '0 1px 2px rgba(0, 0, 0, 0.3), 0 1px 3px 1px rgba(0, 0, 0, 0.15)';

/**
 * How many frames the sheet waits for the screen to be laid out (see
 * #present) before it opens anyway, at its content's height.
 */
const LAYOUT_TRIES = 10;

/** One frame, for waiting on layout. */
const FRAME = 16;

/**
 * How long after the first sheet in an app is drawn the sheet draws itself
 * once, unseen, on Android (see UiBottomSheet's #warmUp): long enough to
 * leave the app's start, and the screen the sheet is on, to themselves.
 */
const WARM_UP_DELAY = 1000;

/**
 * The backdrop's opacity while the sheet is drawn unseen (see #warmUp): low
 * enough not to show over the page, and above 0, which Android doesn't draw
 * at all. The backdrop fades in as the sheet opens, so Android draws it, and
 * the panel in it, into a layer the size of the screen, as here.
 */
const WARM_UP_OPACITY = '0.01';

/**
 * The apps a sheet has drawn itself unseen in (see #warmUp). Once an app is
 * enough: what the first opening paid for is the process's, not the
 * sheet's.
 */
const warmedUp = new WeakSet<ApplicationRef>();

/**
 * The sheet waiting to draw itself unseen in each app (see WARM_UP_DELAY),
 * or drawing itself, so that no other schedules it meanwhile. One destroyed
 * before its draw is done hands the claim to another of the app's drawn
 * sheets (see `drawnSheets`), or, with none, gives it up, and the next sheet
 * drawn schedules it instead.
 */
const warmingUp = new WeakMap<ApplicationRef, UiBottomSheet>();

/**
 * The sheets drawn in each app on Android while it hasn't warmed up yet, in
 * the order they were drawn: those a claim can be handed to (see
 * `warmingUp`). Emptied once the app has warmed up.
 */
const drawnSheets = new WeakMap<ApplicationRef, Set<UiBottomSheet>>();

/**
 * The platform, as SystemInfo names it, or undefined where there's no
 * SystemInfo to read, such as in unit tests, where LynxSystemInfo throws.
 */
const platformOf = (injector: Injector): string | undefined => {
  try {
    return injector.get(LynxSystemInfo).platform;
  } catch {
    return undefined;
  }
};

/** The panel's own classes in each look. */
const PANEL_CLASS: Readonly<Record<SheetLook, string>> = {
  // On the card color: a tone above the page in the dark, which with the
  // backdrop's dimming is its edge. No border on top: Android draws a border
  // on one side of a rounded element as a straight strip, which sat across
  // the top of the sheet, clear of its corners, instead of following them.
  default: 'w-full rounded-t-2xl bg-card',
  // The glass, drawn by the layers in the template, is the panel's surface.
  glass: '',
  // iOS 15 to 25: the system background, with 10pt corners on top.
  frosted: 'w-full rounded-t-[10px] bg-background',
  // Material 3: the surface container, with 28dp corners on top.
  material: 'w-full rounded-t-[28px] bg-secondary',
};

/** The handle strip's padding, which places the grabber, in each look. */
const HANDLE_CLASS: Readonly<Record<SheetLook, string>> = {
  default: 'pb-3 pt-2',
  glass: 'pb-[14px] pt-[6px]',
  frosted: 'pb-[14px] pt-[5px]',
  // Material's drag handle sits in a 48dp touch target.
  material: 'py-[22px]',
};

/**
 * The grabber in each look: the sheet's own is 36×5, iOS 26's 60×4 and iOS
 * 15 to 25's 36×5, each a faint gray that reads on glass and on the opaque
 * sheet alike, and Material's drag handle 32×4 in on-surface-variant at
 * 40%. The sheet's own was the muted color, which barely showed on white.
 */
const GRABBER_CLASS: Readonly<Record<SheetLook, string>> = {
  default: 'h-[5px] w-[36px] bg-foreground opacity-20',
  glass: 'h-[4px] w-[60px] bg-foreground opacity-25',
  frosted: 'h-[5px] w-[36px] bg-foreground opacity-25',
  material: 'h-[4px] w-[32px] bg-muted-foreground opacity-40',
};

/**
 * The height a `layoutchange` event reports. Its template type is the DOM's
 * `Event`, which has no `detail`.
 */
const layoutHeight = (event: unknown): number =>
  (event as { readonly detail: { readonly height: number } }).detail.height;

/**
 * The width a `layoutchange` event reports; see layoutHeight.
 */
const layoutWidth = (event: unknown): number =>
  (event as { readonly detail: { readonly width: number } }).detail.width;

/**
 * Low-level bottom-sheet primitive: a full-screen `<overlay>` with a dimmed
 * backdrop and a panel docked to the bottom that slides up on open, slides
 * down on close, and can be dragged by its handle between its detents or
 * down to dismiss.
 *
 * It owns none of the content — consumers project whatever they want via
 * `<ng-content>` (a scrollable item list for `select`, arbitrary content for
 * `sheet`). This is the shared engine both those components build on, so the
 * overlay/animation/drag behavior lives in exactly one place.
 *
 * `variant="glass"` draws the platform's sheet. On iOS 26 and later a sheet
 * below full height is Liquid Glass, inset from the screen's sides and bottom
 * with corners concentric to the display's. As it's dragged up to full height
 * it meets the edges and turns opaque. Lynx can't animate `border-radius`, so
 * that transition never changes one: it animates the glass's frame, which
 * iOS's glass follows frame by frame, and fades an opaque layer in over it.
 *
 * Mark the control that presents it with `uiSheetSource`, and the Liquid
 * Glass sheet grows out of that control rather than sliding up, and shrinks
 * back into it as it closes, as iOS 26 grows a sheet out of its button.
 *
 * It moves by CSS transitions the platform runs (`enable-new-animator`
 * false): Core Animation on iOS, so it keeps moving while Angular works, as
 * a UIKit sheet does, and Android's animators. Core Animation can't change a
 * Lynx element's size along the way (its background and the glass in it
 * take the new size at once), so the sheet moves between detents by a
 * `transform`: laid out at the taller of the two, and moved up or down. Only
 * growing out of a control changes its size frame by frame, which Lynx's
 * own animator does for that sheet.
 */
@Component({
  selector: 'ui-bottom-sheet',
  imports: [LYNX_ELEMENTS, UiGlass],
  encapsulation: ViewEncapsulation.None,
  // The sheet's class is its panel's, inside the overlay. Angular also gives
  // the host every static attribute the app writes on <ui-bottom-sheet>, and
  // the host sits in the page's layout where the sheet is written, so a
  // `class="px-8"` padded the page there too. The host drops it.
  host: { '[attr.class]': 'null' },
  template: `
    <!-- Android's back button closes the sheet: while an overlay shows, it
         takes the press and fires requestclose. -->
    <!-- While the sheet draws itself unseen (see #warmUp), its window
         takes neither touches nor focus, which would hide the keyboard. -->
    <overlay
      [attr.visible]="overlayVisible()"
      [attr.events-pass-through]="warming() || null"
      [attr.ignore-focus]="warming() || null"
      [style]="overlayStyle()"
      (bindrequestclose)="open.set(false)"
    >
      <!--
        The mouse drag's move/up listeners sit on the full-screen backdrop
        (the move listener in code, see #listen), not the handle: a touch keeps targeting the element it started on, but
        a mouse event targets whatever is under the cursor, so a cursor that
        outruns the thin handle strip (or drags up off the panel) would stop
        driving the drag. Mouse events bubble here from anywhere in the sheet,
        including the handle and the panel. There's no mouseleave: like a
        touch, the drag carries on until release, and Chrome doesn't deliver
        mouseleave to Lynx web anyway (see #onMouseDragMove for a release
        outside the view).
      -->
      <view
        #backdrop
        enable-new-animator="false"
        flatten="false"
        class="h-full w-full"
        [style]="backdropStyle()"
        (bindtap)="onBackdropTap()"
        (bindmousedown)="onBackdropMouseDown()"
        (bindmouseup)="onDragEnd()"
        (bindlayoutchange)="onScreenLayout($event)"
      >
        <!-- The screen below the status bar, which the large detent fills. -->
        <view
          class="absolute bottom-0 left-0 w-0"
          style="top: env(safe-area-inset-top);"
          (bindlayoutchange)="onLargeLayout($event)"
        ></view>
        <view
          #panel
          flatten="false"
          [attr.enable-new-animator]="panelAnimator()"
          [class]="panelClass()"
          [style]="panelStyle()"
          [accessibility-exclusive-focus]="overlayVisible() && !warming()"
          (catchtap)="onPanelTap()"
        >
          @if (look() === 'glass') {
            <!-- Behind the handle and the content: Lynx paints in source
                 order. The opaque layer overlaps the glass by 1px all round,
                 so at full height the glass's rim doesn't show at its
                 edge. -->
            <blur-view
              ui-glass
              shape="rounded"
              [radius]="glassRadius"
              [glassId]="glassId"
              class="absolute top-0 left-0 h-full w-full"
              [style.visibility]="glassVisibility()"
            ></blur-view>
            <view
              #opaque
              enable-new-animator="false"
              flatten="false"
              class="absolute bg-background"
              [style]="opaqueStyle()"
            ></view>
          }
          <!-- The handle and the content, which fade in as the sheet grows
               out of the control that presents it. -->
          <view
            enable-new-animator="false"
            flatten="false"
            class="flex grow flex-col"
            [style]="contentStyle()"
          >
            <!-- Its touchmove is listened for in code (see #listen). -->
            <view
              #handle
              [class]="handleClass()"
              [accessibility-element]="resizable()"
              [attr.accessibility-traits]="resizable() ? 'button' : null"
              [attr.accessibility-label]="resizable() ? 'Sheet grabber' : null"
              (catchtouchstart)="onHandleTouchStart($event)"
              (catchtouchend)="onDragEnd()"
              (catchtouchcancel)="onDragEnd()"
              (catchmousedown)="onHandleMouseDown($event)"
              (catchtap)="onHandleTap()"
            >
              <view [class]="grabberClass()" />
            </view>
            <ng-content />
          </view>
        </view>
      </view>
    </overlay>
  `,
})
export class UiBottomSheet implements OnDestroy {
  readonly open = model(false);
  readonly userClass = input<string>('', { alias: 'class' });
  /** `'default'` or `'glass'`; see BottomSheetVariant. */
  readonly variant = input<BottomSheetVariant>('default');
  /**
   * The heights the sheet rests at (see SheetDetent). It opens at the first,
   * and drags between them. With more than one, a tap on the grabber moves
   * to the next.
   */
  readonly detents = input<readonly SheetDetent[]>(['fit']);
  /**
   * The detent the sheet rests at while it's open, and undefined while it's
   * closed. Set it before opening to open at another detent than the first,
   * or while open to move the sheet there.
   */
  readonly detent = model<SheetDetent>();

  readonly closed = output<void>();

  readonly #settings = inject(LynxAccessibilitySettings);
  readonly #app = inject(ApplicationRef);
  readonly #platform = platformOf(inject(Injector));
  readonly #design = injectGlassDesign();

  /** The look on this platform: the default, or the glass variant's design. */
  protected readonly look = computed<SheetLook>(() =>
    this.variant() === 'glass' ? this.#design() : 'default',
  );

  protected readonly glassRadius = GLASS_RADIUS;

  /**
   * The id the sheet's glass and a glass control that presents it share
   * (see UiGlass's `glassId`), unique to the sheet, so the sheet takes over
   * the control's glass as it grows out of it.
   */
  readonly glassId = `ui-sheet-${++sheetCount}`;

  protected readonly overlayVisible = signal(false);
  /**
   * Whether the sheet is drawing itself once, unseen, ahead of its first
   * opening (see #warmUp).
   */
  protected readonly warming = signal(false);
  /**
   * `width`/`height`/`top`/`left` are web-only necessities: on web
   * `<overlay>` has no intrinsic full-screen sizing (unlike native), so
   * without them it collapses to 0x0 and nothing renders. `z-index` keeps it
   * above sibling content that would otherwise occasionally paint on top.
   */
  protected readonly overlayStyle = computed(() =>
    this.overlayVisible()
      ? 'position: fixed; overflow: visible; width: 100vw; height: 100vh; top: 0; left: 0; z-index: 999;'
      : 'position: fixed; overflow: visible; width: 100vw; height: 100vh; top: 0; left: 0; z-index: 999; display: none;',
  );

  // Required: both are always in the template (the overlay is hidden, never
  // removed), and nothing reads them before the first render.
  readonly backdropRef = viewChild.required<ElementRef>('backdrop');
  readonly panelRef = viewChild.required<ElementRef>('panel');
  readonly handleRef = viewChild.required<ElementRef>('handle');
  // Only a glass sheet has the opaque layer.
  readonly opaqueRef = viewChild<ElementRef>('opaque');
  readonly #renderer = inject(Renderer2);
  #hasBeenOpen = false;
  // The open and close sequences' pending timers, and what cancels each
  // wait for a frame, so ngOnDestroy can stop them.
  readonly #timers = new Set<ReturnType<typeof setTimeout>>();
  readonly #frames = new Set<() => void>();

  // --- Layout, from `layoutchange` ---
  // The screen's height, the large detent's (the screen below the status
  // bar), and the panel's at its content's height. 0 until laid out.
  readonly #screenHeight = signal(0);
  readonly #screenWidth = signal(0);
  readonly #largeHeight = signal(0);
  readonly #fitHeight = signal(0);

  // --- Height ---
  // The sheet's height, from the bottom of the screen to its top, in px, or
  // null to fit its content. A glass sheet's inset comes off it (see
  // panelStyle), so a detent puts the top in the same place in every look.
  readonly #height = signal<number | null>(null);
  // While the sheet moves to a detent, the height it's drawn at (see
  // #transformAt), which #height, its layout's, is the taller of; null
  // otherwise.
  readonly #visibleHeight = signal<number | null>(null);
  readonly #motion = signal<SheetMotion>('rest');
  // Set from the moment the sheet starts to close until it's gone: it slides
  // away, and the backdrop fades.
  readonly #leaving = signal(false);
  // Which way the backdrop is fading, while it does.
  readonly #fade = signal<'in' | 'out' | null>(null);
  // Whether the panel's transitions run on the platform's animators, which
  // keep them moving while Angular works, or Lynx's own (see panelAnimator).
  readonly #onPlatform = signal(true);
  // Whether the open sequence has started showing the sheet. Until then it's
  // laid out below the screen over a clear backdrop, so it doesn't flash at
  // its resting place while the screen is measured. Not `visibility: hidden`:
  // on iOS, glass that an ancestor hides as it's set up draws nothing once
  // shown.
  readonly #presented = signal(false);

  // --- The control that presents it (see UiSheetSource) ---
  readonly #source = signal<SourceElement | null>(null);
  // The control's own glass, which shares the sheet's glass id.
  #sourceGlass: UiGlass | null = null;
  // The control's frame while the sheet grows out of it or shrinks back
  // into it, which the panel takes instead of its own; null otherwise.
  readonly #sourceFrame = signal<PanelFrame | null>(null);
  // Increases with every open and close, so a step of one that the other
  // interrupts doesn't run.
  #sequence = 0;
  // The detent the sheet last came to rest at, to tell an app's change of
  // `detent` from the sheet's own.
  #restingAt?: SheetDetent;
  // Increases with every settle and drag, so a settle that a drag interrupts
  // doesn't end the drag when its timer fires.
  #settleRun = 0;

  // --- Drag-to-dismiss state ---
  // Downward drag distance (px) past the smallest detent, applied to the
  // panel as a translateY (see #panelFrame).
  protected readonly dragOffset = signal(0);
  // The height and drag offset while the finger moves, which the sheet draws
  // itself on every move (see #moveDrag), and which #height and dragOffset
  // take once it lets go, with the height it's drawn at while it's laid out
  // taller (see #startDrag), which #visibleHeight takes. Null outside a drag.
  #live: {
    readonly height: number | null;
    readonly offset: number;
    readonly visible: number | null;
  } | null = null;
  // While a drag can resize the sheet, the height it's laid out at: the
  // tallest detent's (see #startDrag). Null otherwise.
  #dragLayout: number | null = null;
  // The styles #paint last wrote on each element, which it alone writes.
  readonly #painted = new WeakMap<object, Map<string, string>>();
  // Screen Y where the current drag began; the delta from here drives the
  // drag.
  #dragStartY = 0;
  // The sheet's height when the current drag began.
  #dragFrom = 0;
  // True only between touchstart and touchend on the handle, so unrelated move
  // events can't shift the sheet.
  #isDragging = false;
  // Set when a mouse drag that actually moved is released. The browser follows
  // that mouseup with a click on the nearest element under both the mousedown
  // and the mouseup: the backdrop whenever the cursor ended up off the panel,
  // or the handle when it ended up back on it. Lynx web maps that click to
  // that element's tap. Without this, a drag released above the panel (where
  // the sheet snaps back) would close it, and one released on the handle
  // would move it on to the next detent.
  #ignoreNextTap = false;
  // Whether the current drag is a mouse drag that has moved: only those are
  // followed by a click. A moved touch produces no tap.
  #mouseDragMoved = false;

  /**
   * Opens or closes the sheet as `open` changes. A field rather than a
   * constructor: Angular's test build keeps a function for a constructor that
   * nothing calls, which an app's coverage report would show as uncovered.
   *
   * `#hasBeenOpen` prevents the close animation from running on the initial
   * effect evaluation when `open` starts as false. Without this guard, the
   * first run would call #doClose() and emit `closed` before the sheet
   * has ever been opened.
   */
  protected readonly openOrClose = effect(() => {
    const isOpen = this.open();
    if (isOpen) {
      this.#hasBeenOpen = true;
      this.#doOpen();
    } else if (this.#hasBeenOpen) {
      this.#doClose();
    }
  });

  /**
   * Moves an open sheet to the detent an app sets. The sheet's own moves set
   * `detent` too, to where it already is.
   */
  protected readonly followDetent = effect(() => {
    const detent = this.detent();
    untracked(() => {
      if (
        detent === undefined ||
        detent === this.#restingAt ||
        !this.#presented() ||
        this.#isDragging ||
        !this.#detentList().includes(detent)
      ) {
        return;
      }
      this.#settle(detent);
    });
  });

  /** The detents, or `fit` alone for an empty list. */
  readonly #detentList = computed<readonly SheetDetent[]>(() => {
    const detents = this.detents();
    return detents.length > 0 ? detents : ['fit'];
  });

  /** Whether the sheet has more than one height to rest at. */
  protected readonly resizable = computed(() => this.#detentList().length > 1);

  /** The detents from shortest to tallest. */
  readonly #ordered = computed(() =>
    [...this.#detentList()].sort(
      (a, b) => this.#detentHeight(a) - this.#detentHeight(b),
    ),
  );

  /**
   * How far a glass sheet is from partial height (0) to full height (1):
   * from the tallest detent below the large one to the large one. It sets
   * the glass sheet's inset and how opaque it is, so both follow a drag.
   */
  protected readonly progress = computed(() =>
    this.#progressAt(this.#height()),
  );

  /**
   * The progress (see `progress`) at a height, null for the content's: a
   * drag's as well as the sheet's at rest.
   */
  #progressAt(height: number | null): number {
    const large = this.#largeHeight();
    if (large <= 0) return 0;
    const current = height ?? this.#detentHeight('fit');
    if (current >= large) return 1;
    const partial = Math.max(
      0,
      ...this.#detentList()
        .filter((detent) => detent !== 'large')
        .map((detent) => this.#detentHeight(detent)),
    );
    return Math.max(0, (current - partial) / (large - partial));
  }

  /**
   * A glass sheet's inset from the screen's sides and bottom, at a progress.
   */
  #insetAt(progress: number): number {
    return this.look() === 'glass' ? GLASS_INSET * (1 - progress) : 0;
  }

  readonly #reduceMotion = computed(() => this.#settings.reduceMotion());

  /**
   * Whether the glass variant's own motion (its slide in and out, and the
   * snap back after a drag) gives way to Reduce Motion. The default variant
   * keeps the motion it always had.
   */
  readonly #calm = computed(
    () => this.look() !== 'default' && this.#reduceMotion(),
  );

  /**
   * Whether the sheet grows out of the control that presents it, and back
   * into it, as iOS 26 grows a sheet out of its button: the Liquid Glass
   * sheet, with a control marked `uiSheetSource`, unless Reduce Motion is on.
   */
  readonly #grows = computed(
    () => this.look() === 'glass' && !this.#calm() && this.#source() !== null,
  );

  /** Whether the sheet covers its control now, which hides meanwhile. */
  readonly coversSource = computed(() => this.#grows() && this.#presented());

  /**
   * A sheet that grows out of its control shows its glass in the same update
   * that hides the control, and hides it in the one that shows the control
   * again. On iOS 26 and later the shell pairs the two across those changes
   * (see glassId): the sheet takes over a glass control's corners, and the
   * control's content fades out in it, and back in as the sheet closes.
   */
  protected readonly glassVisibility = computed(() =>
    this.#grows() && !this.#presented() ? 'hidden' : null,
  );

  /**
   * The handle and content fade in once the sheet growing out of its
   * control has room for them, and out as it shrinks back.
   */
  protected readonly contentStyle = computed(() => {
    if (!this.#grows()) return null;
    return this.#presented() && this.#sourceFrame() === null
      ? `opacity: 1; transition: opacity ${DURATION.normal}ms ${EASING.decelerate} ${DURATION.fast}ms;`
      : `opacity: 0; transition: opacity ${DURATION.fast}ms ${EASING.accelerate};`;
  });

  protected readonly panelClass = computed(() =>
    cn(
      'flex flex-col',
      PANEL_CLASS[this.look()],
      // The panel docks at bottom: 0 (see panelStyle), so its lower edge
      // sits behind the home indicator. `pb-safe` pads the bottom by
      // env(safe-area-inset-bottom), lifting the projected content clear of it
      // while the panel background still fills to the screen edge. Degrades to no
      // padding where there's no bottom inset (web/older devices). Mirrors how
      // the toast bakes the safe area into its own docked positioning.
      'pb-safe',
      this.userClass(),
    ),
  );

  protected readonly handleClass = computed(() =>
    cn('flex items-center justify-center', HANDLE_CLASS[this.look()]),
  );

  protected readonly grabberClass = computed(() =>
    cn('rounded-full', GRABBER_CLASS[this.look()]),
  );

  /**
   * The panel's `enable-new-animator`: false hands its transitions to the
   * platform, which keeps them moving while Angular works. Core Animation
   * can't grow a Lynx element out of a control (the glass and the panel's
   * background take the new size at once), so a sheet that grows out of
   * one moves on Lynx's own animator. Lynx reads it as the transitions are
   * set, so it changes only as the sheet opens, with none running.
   */
  protected readonly panelAnimator = computed(() =>
    this.#onPlatform() ? 'false' : 'true',
  );

  // The panel's styles other than its frame, which the sheet sets itself
  // (see #panelFrame), and the transition that moves it there.
  protected readonly panelStyle = computed(() => {
    const source = this.#sourceFrame();
    const styles = ['position: absolute;'];
    if (this.look() === 'material') {
      styles.push(`box-shadow: ${MATERIAL_ELEVATION};`);
    }
    const transition = this.#panelTransition();
    if (transition) styles.push(`transition: ${transition};`);
    // The content, laid out at the sheet's size, stays inside the glass
    // while it's smaller.
    const motion = this.#motion();
    if (motion === 'grow' || motion === 'shrink' || source) {
      styles.push('overflow: hidden;');
    }
    return styles.join(' ');
  });

  /**
   * How the panel moves to the frame #panelFrame gives it, or null for at
   * once. It slides up on the sheet's curve and down quicker, fading a
   * little unless it's glass (iOS draws glass under a fading parent as a
   * washed-out patch), springs back after a short drag, and moves to a
   * detent by its transform. Out of the control that presents it, it
   * changes its frame, a little slower for the way it travels (a spring
   * that starts as quickly as the menus' covers most of it in the first
   * frame), and back into it quicker.
   */
  readonly #panelTransition = computed((): string | null => {
    const slide = (timing: string): string =>
      this.look() === 'glass'
        ? `transform ${timing}`
        : `transform ${timing}, opacity ${timing}`;
    const frame = (timing: string): string =>
      `height ${timing}, left ${timing}, right ${timing}, bottom ${timing}`;
    switch (this.#motion()) {
      case 'open':
        return slide(`${DURATION.slow}ms ${EASING.sheet}`);
      case 'close':
        return slide(`${DURATION.normal}ms ${EASING.accelerate}`);
      case 'snap':
        return `transform ${DURATION.fast}ms ${EASING.spring}`;
      case 'settle':
        return `transform ${DURATION.slow}ms ${EASING.sheet}`;
      case 'grow':
        return frame(`${DURATION.slow + 100}ms ${EASING.sheet}`);
      case 'shrink':
        return frame(`${DURATION.normal}ms ${EASING.standard}`);
      default:
        return null;
    }
  });

  /**
   * The opaque layer a glass sheet turns into as it reaches full height: it
   * fades in over the glass with the sheet's progress (its opacity, which the
   * sheet sets itself, see #paintFrame). Its bottom corners square off once
   * the sheet rests at full height, where it meets the screen's bottom edge:
   * Lynx can't animate a radius, and on an iPhone the display's rounder
   * corners hide the change.
   */
  protected readonly opaqueStyle = computed(() => {
    const progress = this.progress();
    const radius = GLASS_RADIUS + 1;
    const bottom = progress === 1 && this.#motion() === 'rest' ? 0 : radius;
    const transition =
      this.#motion() === 'settle'
        ? `opacity ${DURATION.slow}ms ${EASING.standard}`
        : 'none';
    return [
      'left: -1px; right: -1px; top: -1px; bottom: -1px;',
      `border-top-left-radius: ${radius}px; border-top-right-radius: ${radius}px;`,
      `border-bottom-left-radius: ${bottom}px; border-bottom-right-radius: ${bottom}px;`,
      `transition: ${transition};`,
    ].join(' ');
  });

  // The backdrop fades in as the sheet opens and out as it closes, panel and
  // all. A glass sheet's dims through its color (see #backdropColor) rather
  // than fading the backdrop itself in and out, and so does one growing out
  // of its control, or shrinking back into it: the panel is in the backdrop,
  // and glass under a fading parent would vanish with it, or draw washed
  // out, and glass set up under a parent that's clear draws nothing at all.
  protected readonly backdropStyle = computed(() => {
    const motion = this.#motion();
    if (this.#sourceFrame() || motion === 'grow' || motion === 'shrink') {
      return `transition: background-color ${DURATION.normal}ms ${EASING.standard};`;
    }
    const fade = this.#fade();
    if (fade === null) return '';
    const easing = fade === 'in' ? EASING.decelerate : EASING.accelerate;
    const property = this.#dimsByColor() ? 'background-color' : 'opacity';
    return `transition: ${property} ${DURATION.normal}ms ${easing};`;
  });

  /**
   * Whether the backdrop dims and clears through its color alone, never
   * fading its opacity: a glass sheet's (see backdropStyle).
   */
  readonly #dimsByColor = computed(
    () => this.look() === 'glass' || this.#grows(),
  );

  /**
   * Draws the sheet's frame where its height and drag offset put it: the
   * panel's place, size and transform, the backdrop's dim and fade, and a
   * glass sheet's opaque layer. The sheet sets these styles itself, not
   * through `[style]`, so that a drag can set them on every move without
   * Angular checking the sheet each time (see #moveDrag). Angular only
   * knows the values it set itself, so with a binding on them too, a drag
   * ending where it began would have left the panel wherever the finger
   * last was. The transitions that move them are in the `[style]` bindings,
   * which change in the same update.
   *
   * It reads both signals first, so it runs again when they change, and
   * draws the drag's values while a drag has them.
   */
  protected readonly paintFrame = effect(() => {
    const height = this.#height();
    const offset = this.dragOffset();
    const visible = this.#visibleHeight();
    const live = this.#live;
    if (live) {
      this.#paintFrame(live.height, live.offset, live.visible);
    } else {
      this.#paintFrame(height, offset, visible);
    }
  });

  /**
   * Draws the panel laid out at `height`, `offset` below its place, and at
   * `visible` when that's set (see #transformAt); the backdrop's dim; and a
   * glass sheet's opaque layer.
   */
  #paintFrame(
    height: number | null,
    offset: number,
    visible: number | null,
  ): void {
    this.#paint(
      this.panelRef().nativeElement,
      this.#panelFrame(height, offset, visible),
    );
    this.#paint(this.backdropRef().nativeElement, {
      'background-color': this.#backdropColor(offset),
      opacity: this.#backdropOpacity(),
    });
    const opaque = this.opaqueRef()?.nativeElement;
    if (opaque) {
      const shown = visible ?? height;
      this.#paint(opaque, { opacity: String(this.#progressAt(shown)) });
    }
  }

  /**
   * Docked at the bottom, full width (a glass sheet inset from both); its
   * height, when it's at a detent other than its content's or being
   * dragged; and its transform (see #transformAt). Growing out of the
   * control that presents it, or shrinking back into it, the sheet starts
   * from the control's frame, or ends at it.
   */
  #panelFrame(
    height: number | null,
    offset: number,
    visible: number | null,
  ): Record<string, string | null> {
    const source = this.#sourceFrame();
    if (source) {
      return {
        bottom: `${source.bottom}px`,
        left: `${source.left}px`,
        right: `${source.right}px`,
        transform: 'translateY(0px)',
        height: `${source.height}px`,
        opacity: '1',
      };
    }
    const inset = this.#insetAt(this.#progressAt(height));
    return {
      bottom: `${inset}px`,
      left: `${inset}px`,
      right: `${inset}px`,
      transform: this.#transformAt(height, offset, visible),
      height: height === null ? null : `${height - inset}px`,
      opacity: this.#panelOpacity(),
    };
  }

  /**
   * The panel's transform: below the screen until it's presented and once
   * it's leaving (on from the finger, if a drag took it down), or
   * `translateY(offset)`, which layers the dismiss drag on top so the sheet
   * follows the finger.
   *
   * On its way to a detent, laid out at `height` (the taller of the two),
   * it's drawn at #visibleHeight instead: moved down by the difference, and
   * a glass sheet narrowed to that height's inset. Core Animation moves a
   * transform without laying anything out, where changing the height would
   * size the panel's background and its glass at once, and the content
   * stays laid out to the bottom of the screen as it goes.
   */
  #transformAt(
    height: number | null,
    offset: number,
    visible: number | null,
  ): string {
    if (!this.#presented()) {
      return this.warming() ? 'translateY(0px)' : 'translateY(110%)';
    }
    if (this.#leaving() && !this.#calm()) {
      return offset > 0
        ? `translateY(${Math.max(DISMISS_TRANSLATE, this.#screenHeight())}px)`
        : 'translateY(110%)';
    }
    if (visible === null || height === null) return `translateY(${offset}px)`;
    const moved = `translateY(${height - visible + offset}px)`;
    const width = this.#screenWidth();
    const layoutInset = this.#insetAt(this.#progressAt(height));
    const visibleInset = this.#insetAt(this.#progressAt(visible));
    if (!(width > 0) || layoutInset === visibleInset) return moved;
    const scale = (width - 2 * visibleInset) / (width - 2 * layoutInset);
    return `${moved} scaleX(${Math.round(scale * 10000) / 10000})`;
  }

  /**
   * The panel's opacity: a sheet that isn't glass fades a little as it
   * slides in and out, unless Reduce Motion keeps it from sliding.
   */
  #panelOpacity(): string {
    const sliding =
      this.look() !== 'glass' &&
      !this.#calm() &&
      (!this.#presented() || this.#leaving());
    return sliding ? '0.8' : '1';
  }

  /**
   * The backdrop's dim, in tandem with the sheet's reveal: full while docked
   * (offset 0), lightening as the handle is dragged down so the content
   * behind shows through progressively. The alpha lives in the
   * background-color rather than the element's opacity so it composes
   * cleanly with the fade (see #backdropOpacity) without the two fighting
   * over the same property. Clear until the sheet is presented.
   */
  #backdropColor(offset: number): string {
    const clearing =
      this.#motion() === 'shrink' || (this.#dimsByColor() && this.#leaving());
    const revealed =
      (this.#presented() || this.warming()) && !clearing
        ? Math.max(0, 1 - offset / BACKDROP_CLEAR_DISTANCE)
        : 0;
    return `rgba(0, 0, 0, ${BACKDROP_DIM[this.look()] * revealed})`;
  }

  /**
   * The backdrop's opacity, which fades it, and the panel with it, in as
   * the sheet opens and out as it leaves. A glass sheet's dims through its
   * color instead (see backdropStyle).
   */
  #backdropOpacity(): string {
    if (this.warming()) return WARM_UP_OPACITY;
    const hidden =
      !this.#dimsByColor() && (this.#leaving() || !this.#presented());
    return hidden ? '0' : '1';
  }

  /**
   * Sets the styles of `element` that changed since it last set them, and
   * removes those that are now null.
   */
  #paint(element: object, styles: Record<string, string | null>): void {
    let painted = this.#painted.get(element);
    if (!painted) {
      painted = new Map();
      this.#painted.set(element, painted);
    }
    for (const [name, value] of Object.entries(styles)) {
      if (value === null) {
        if (painted.delete(name)) this.#renderer.removeStyle(element, name);
      } else if (painted.get(name) !== value) {
        painted.set(name, value);
        this.#renderer.setStyle(element, name, value);
      }
    }
  }

  /**
   * Listens for a drag's moves, and the panel's layout, in code rather than
   * in the template. Angular checks a component after every event a template
   * listens for, and a drag sends one for every frame the finger moves (and
   * the panel a layout change, as its height follows the finger). The sheet
   * draws a move itself (see #moveDrag), and Angular hears of the drag once
   * the finger lets go.
   */
  protected readonly listen = effect((onCleanup) => {
    const removers = [
      this.#renderer.listen(
        this.handleRef().nativeElement,
        'catchtouchmove',
        (event: { touches?: ReadonlyArray<{ clientY: number }> }) =>
          this.#onHandleTouchMove(event),
      ),
      this.#renderer.listen(
        this.backdropRef().nativeElement,
        'bindmousemove',
        (event: { y: number; buttons: number }) => this.#onMouseDragMove(event),
      ),
      this.#renderer.listen(
        this.panelRef().nativeElement,
        'bindlayoutchange',
        (event: unknown) => this.#onPanelLayout(event),
      ),
    ];
    onCleanup(() => {
      for (const remove of removers) remove();
    });
  });

  protected onScreenLayout(event: unknown): void {
    this.#screenHeight.set(layoutHeight(event));
    this.#screenWidth.set(layoutWidth(event));
  }

  protected onLargeLayout(event: unknown): void {
    this.#largeHeight.set(layoutHeight(event));
  }

  /**
   * The panel's height at its content's height, the fit detent. Ignored
   * while the panel has a height of its own.
   */
  #onPanelLayout(event: unknown): void {
    const height = this.#live ? this.#live.height : this.#height();
    if (height === null && this.#sourceFrame() === null) {
      this.#fitHeight.set(layoutHeight(event));
    }
  }

  /**
   * @internal Called by the `uiSheetSource` directive: the control that
   * presents the sheet, and its glass, which pairs with the sheet's.
   */
  setSource(source: SourceElement | null, glass: UiGlass | null): void {
    this.#sourceGlass?.pair(null);
    this.#source.set(source);
    this.#sourceGlass = glass;
    glass?.pair(this.glassId);
  }

  protected onBackdropTap(): void {
    if (this.#ignoreNextTap) {
      this.#ignoreNextTap = false;
      return;
    }
    this.open.set(false);
  }

  /**
   * A fresh press starts a fresh click, so drop any ignore left over from a
   * drag whose release didn't produce a backdrop click (one released over the
   * panel, whose `catchtap` swallows it). Otherwise the next real backdrop tap
   * would be ignored. The handle catches its own mousedown, which is fine: it
   * starts a new drag that resets the flag on release.
   */
  protected onBackdropMouseDown(): void {
    this.#ignoreNextTap = false;
  }

  /**
   * No-op tap handler for the panel. Its `catchtap` (rather than `bindtap`)
   * is what stops a tap on the panel at the panel, natively, so it never
   * reaches the backdrop's handler, which closes it.
   */
  protected onPanelTap(): void {}

  /**
   * A tap on the grabber moves a resizable sheet to its next detent, and from
   * the tallest back to the shortest, as iOS's grabber does. It's how
   * VoiceOver and TalkBack users resize it too.
   */
  protected onHandleTap(): void {
    if (this.#ignoreNextTap) {
      this.#ignoreNextTap = false;
      return;
    }
    if (!this.resizable()) return;
    const ordered = this.#ordered();
    const at = ordered.findIndex((detent) => detent === this.detent());
    this.#settle(ordered[(at + 1) % ordered.length]);
  }

  /**
   * Begin a drag on the handle strip.
   */
  protected onHandleTouchStart(e: {
    touches?: ReadonlyArray<{ clientY: number }>;
  }): void {
    const y = e.touches?.[0]?.clientY;
    if (y == null) return;
    this.#startDrag(y);
  }

  #onHandleTouchMove(e: {
    touches?: ReadonlyArray<{ clientY: number }>;
  }): void {
    if (!this.#isDragging) return;
    const y = e.touches?.[0]?.clientY;
    if (y == null) return;
    this.#moveDrag(y);
  }

  /**
   * The mouse twin of onHandleTouchStart, so the handle drags on web. A
   * desktop browser fires no touch events for a mouse, and Lynx web passes
   * DOM events straight through rather than turning mouse input into touches.
   * On a touch-only device no mouse events fire, so touch keeps driving it.
   *
   * Reads `y`, not `clientY`: Lynx PC reports a mouse event's clientY relative
   * to the element under the cursor, which changes as the cursor moves across
   * the sheet, while `y` is relative to the Lynx view on PC and web alike.
   */
  protected onHandleMouseDown(e: { y: number }): void {
    this.#startDrag(e.y);
  }

  /**
   * Listened for on the backdrop (see #listen), so it also sees every move the
   * cursor makes over an open sheet. Only those during a drag count.
   */
  #onMouseDragMove(e: { y: number; buttons: number }): void {
    if (!this.#isDragging) return;
    // No button held means the mouseup happened where the sheet couldn't see
    // it: a release outside the Lynx view (past the edge of a docs preview, or
    // outside the browser window) goes to the page, and web-core only listens
    // inside the view. Treat the first move back as the release, or the panel
    // would stay mid-drag.
    if (e.buttons === 0) {
      this.onDragEnd();
      return;
    }
    this.#mouseDragMoved = true;
    this.#moveDrag(e.y);
  }

  /**
   * Release the drag, from a touchend, touchcancel or mouseup, or a mouse
   * move with no button held. Dragged down past the threshold below the
   * shortest detent, we set `open` to false and let the effect drive teardown
   * (#doClose → drag-aware #animateOut), which keeps the two-way `open`
   * binding in sync and reuses the `closed` emit. Short of it, the sheet
   * springs back up to its shortest detent. Released between detents, it
   * settles at one (see #detentAfterDrag).
   */
  protected onDragEnd(): void {
    if (!this.#isDragging) return;
    this.#isDragging = false;
    this.#commitDrag();
    this.#ignoreNextTap = this.#mouseDragMoved;
    const offset = this.dragOffset();
    if (offset > DISMISS_THRESHOLD) {
      this.open.set(false);
    } else if (offset > 0) {
      this.#settle(this.#ordered()[0]);
      this.#snapBack();
    } else {
      this.#settle(this.#detentAfterDrag());
    }
  }

  /**
   * Takes the sheet from wherever it was going, from where it's drawn. The
   * drag has no transition, so one under way (the open slide, or a move to
   * a detent) ends where it was going, and the drag moves the panel from
   * there: one moving to a detent is laid out at that detent's height.
   */
  #startDrag(y: number): void {
    // A drag whose release never came hands its place on first.
    this.#commitDrag();
    this.#isDragging = true;
    this.#mouseDragMoved = false;
    this.#dragStartY = y;
    this.#dragFrom = this.#currentHeight();
    const visible = this.#visibleHeight();
    if (visible !== null) {
      this.#height.set(visible);
      this.#visibleHeight.set(null);
    }
    this.#settleRun++;
    this.#motion.set('drag');
    // A drag that can resize the sheet is laid out once, at the tallest
    // detent, from its first move, and follows the finger by its transform,
    // as #settle moves it: following it by its height laid the panel, its
    // content and its glass out again on every move.
    const ordered = this.#ordered();
    const tallest = this.#detentHeight(ordered[ordered.length - 1]);
    this.#dragLayout =
      tallest > this.#detentHeight(ordered[0]) ? tallest : null;
  }

  /**
   * Between the shortest and the tallest detent the sheet's top follows
   * the finger. Below the shortest it rests there and moves down instead,
   * toward dismissal. It doesn't go above the tallest.
   */
  #moveDrag(y: number): void {
    const ordered = this.#ordered();
    const shortest = this.#detentHeight(ordered[0]);
    const tallest = this.#detentHeight(ordered[ordered.length - 1]);
    const target = this.#dragFrom - (y - this.#dragStartY);
    const layout = this.#dragLayout;
    if (layout !== null) {
      // Laid out at the tallest detent (see #startDrag): only the
      // transform follows the finger. The tallest detent is read again on
      // each move, and grows if the screen does during the drag (a
      // rotation, split screen, a foldable's window): the panel isn't laid
      // out taller until it lets go, so it goes no higher than its layout,
      // which would move it up off the bottom of the screen.
      this.#live = {
        height: layout,
        offset: Math.max(0, shortest - target),
        visible: Math.min(Math.max(target, shortest), tallest, layout),
      };
    } else {
      // A sheet with one height: it rests there and only moves down,
      // toward dismissal.
      this.#live = {
        height: this.#restingHeight(ordered[0]),
        offset: Math.max(0, shortest - target),
        visible: null,
      };
    }
    // Drawn now, in this move's frame, rather than through #height and
    // dragOffset: Angular would check the sheet for every move, a task later.
    this.#paintFrame(this.#live.height, this.#live.offset, this.#live.visible);
  }

  /**
   * Hands the drag's height and offset to #height and dragOffset, which
   * everything else reads, as the finger lets go. The sheet already shows
   * them, so this draws nothing new.
   */
  #commitDrag(): void {
    const live = this.#live;
    const layout = this.#dragLayout;
    this.#dragLayout = null;
    if (!live) return;
    this.#live = null;
    if (layout !== null && live.offset > 0) {
      // Below the shortest detent, toward dismissal: laid out at that
      // detent again, as the sheet is when it springs back or slides away.
      this.#height.set(this.#restingHeight(this.#ordered()[0]));
      this.#visibleHeight.set(null);
    } else {
      this.#height.set(live.height);
      // At the tallest detent it's drawn where it's laid out.
      this.#visibleHeight.set(live.visible === layout ? null : live.visible);
    }
    this.dragOffset.set(live.offset);
  }

  /**
   * The detent a drag that ended between detents settles at: the nearest one
   * past where it began, in the direction it went, once it has gone further
   * than DETENT_THRESHOLD; otherwise the nearest one, which is where it
   * began.
   */
  #detentAfterDrag(): SheetDetent {
    const height = this.#currentHeight();
    const moved = height - this.#dragFrom;
    const all = this.#detentList();
    const onward =
      Math.abs(moved) < DETENT_THRESHOLD
        ? []
        : all.filter(
            (detent) =>
              (this.#detentHeight(detent) - this.#dragFrom) * moved > 0,
          );
    return (onward.length > 0 ? onward : all).reduce((nearest, detent) =>
      Math.abs(this.#detentHeight(detent) - height) <
      Math.abs(this.#detentHeight(nearest) - height)
        ? detent
        : nearest,
    );
  }

  /**
   * A detent's height, from the bottom of the screen to the sheet's top.
   * The fit detent's is its content's, with a glass sheet's inset, and no
   * taller than the large detent.
   */
  #detentHeight(detent: SheetDetent): number {
    switch (detent) {
      case 'medium':
        return this.#screenHeight() / 2;
      case 'large':
        return this.#largeHeight();
      default: {
        const fit =
          this.#fitHeight() + (this.look() === 'glass' ? GLASS_INSET : 0);
        const large = this.#largeHeight();
        return large > 0 ? Math.min(fit, large) : fit;
      }
    }
  }

  /**
   * The sheet's height at rest at a detent: null fits its content.
   */
  #restingHeight(detent: SheetDetent): number | null {
    return detent === 'fit' ? null : this.#detentHeight(detent);
  }

  /**
   * The sheet's height now, as it's drawn.
   */
  #currentHeight(): number {
    return this.#visibleHeight() ?? this.#height() ?? this.#detentHeight('fit');
  }

  /**
   * Comes to rest at a detent, moving the sheet there by its transform (see
   * #transformAt), and a glass sheet's opaque layer's fade. It's laid out at
   * the taller of the two heights, drawn where it is, and moves once that's
   * drawn (see #afterFrame); at a shorter detent, it's laid out at its
   * height once there. A sheet fitting its content takes its content's
   * height at rest. Under Reduce Motion it moves at once.
   */
  #settle(detent: SheetDetent): void {
    this.#restingAt = detent;
    this.detent.set(detent);
    const target = this.#restingHeight(detent);
    const run = ++this.#settleRun;
    // At once only when it's drawn there already: a drag up to the tallest
    // detent leaves it laid out there, but drawn lower (#visibleHeight).
    if (
      this.#reduceMotion() ||
      (this.#height() === target && this.#visibleHeight() === null)
    ) {
      this.#height.set(target);
      this.#visibleHeight.set(null);
      this.#motion.set('rest');
      return;
    }
    const from = this.#currentHeight();
    const to = this.#detentHeight(detent);
    this.#height.set(Math.max(from, to));
    this.#visibleHeight.set(from);
    this.#motion.set('prepare');
    this.#afterFrame(() => {
      if (run === this.#settleRun) this.#moveTo(to, target, run);
    });
  }

  /**
   * Moves the sheet, laid out where #settle left it, to be drawn at
   * `visible`, then lays it out at `target` there.
   */
  #moveTo(visible: number, target: number | null, run: number): void {
    this.#motion.set('settle');
    this.#visibleHeight.set(visible);
    // +20ms: Lynx's timers can fire a little early (see #doClose).
    this.#later(() => {
      if (run !== this.#settleRun) return;
      this.#height.set(target);
      this.#visibleHeight.set(null);
      this.#motion.set('rest');
    }, DURATION.slow + 20);
  }

  /**
   * The sheet can be destroyed while its open or close sequence is still
   * running, for example by an `@if` around it or a route change right after
   * closing it. The rest of the sequence then ran on the destroyed component:
   * it animated detached elements and emitted `closed` from a destroyed
   * output, which Angular warns about in dev builds (NG0953).
   */
  ngOnDestroy(): void {
    for (const timer of this.#timers) clearTimeout(timer);
    for (const cancel of this.#frames) cancel();
    const drawn = drawnSheets.get(this.#app);
    drawn?.delete(this);
    if (!drawn || warmingUp.get(this.#app) !== this) return;
    // Its warm-up won't happen here: another drawn sheet takes it over, or,
    // with none, the next sheet drawn schedules it.
    warmingUp.delete(this.#app);
    const [heir] = drawn;
    if (heir) heir.#claimWarmUp();
  }

  /**
   * `setTimeout`, tracked so that ngOnDestroy can cancel it.
   */
  #later(callback: () => void, ms: number): void {
    const timer = setTimeout(() => {
      this.#timers.delete(timer);
      callback();
    }, ms);
    this.#timers.add(timer);
  }

  /**
   * `afterFrame`, tracked so that ngOnDestroy can cancel it. The sheet
   * starts each move that follows work (laying the sheet out, the app's
   * own after a tap) from it: on iOS, Core Animation begins a transition at
   * the time of the last frame the thread saw, so one started straight
   * after a busy turn is partway through by the time it's drawn.
   */
  #afterFrame(callback: () => void): void {
    const cancel = afterFrame(() => {
      this.#frames.delete(cancel);
      callback();
    });
    this.#frames.add(cancel);
  }

  /**
   * Two-phase open: make the overlay visible first, with the panel below the
   * screen, then move it up once that's drawn (see #afterFrame). A
   * transition needs a value to move from, and the panel has none until
   * it's been drawn there.
   */
  #doOpen(): void {
    // Opened while it draws itself unseen: the opening draws it instead.
    // Untracked: #doOpen runs inside openOrClose's effect, and clearing
    // warming below must not run that effect, and so open, a second time.
    if (untracked(this.warming)) this.#warmedUp();
    const sequence = ++this.#sequence;
    this.#later(() => {
      // Opened while it draws itself unseen: from below the screen, as
      // ever (see #warmUp).
      this.warming.set(false);
      this.overlayVisible.set(true);
      // Nothing moves the panel now: it can change animators (see
      // panelAnimator).
      this.#onPlatform.set(!this.#grows());
      this.#afterFrame(() => this.#present(LAYOUT_TRIES, sequence));
    }, 0);
  }

  /**
   * On Android, a while after the first sheet in the app is drawn (see
   * WARM_UP_DELAY), draws it once where it opens, unseen. The first time a
   * process draws the fading backdrop's layer, the size of the screen, with
   * the panel's rounded corners and shadow in it, Android's RenderThread
   * takes 20 to 25ms over one frame, and the first frames of the slide were
   * late; a sheet opened again in the same process is on time. Paid here,
   * the first opening costs what any other does.
   */
  protected readonly scheduleWarmUp = afterNextRender(() => {
    if (warmedUp.has(this.#app) || this.#platform !== 'Android') return;
    const drawn = drawnSheets.get(this.#app) ?? new Set<UiBottomSheet>();
    drawnSheets.set(this.#app, drawn.add(this));
    if (!warmingUp.has(this.#app)) this.#claimWarmUp();
  });

  /**
   * Takes the app's claim to draw a sheet unseen (see `warmingUp`), and
   * draws this one WARM_UP_DELAY from now. The claim is kept until the draw
   * is done (see #warmedUp).
   */
  #claimWarmUp(): void {
    warmingUp.set(this.#app, this);
    this.#later(() => this.#warmUp(), WARM_UP_DELAY);
  }

  /**
   * Marks the app warmed up, once a sheet has been drawn in it, unseen or
   * opened, and lets go of its claim and its drawn sheets.
   */
  #warmedUp(): void {
    warmingUp.delete(this.#app);
    drawnSheets.delete(this.#app);
    warmedUp.add(this.#app);
  }

  /**
   * Shows the overlay with the panel at its first detent, in a backdrop
   * faded nearly out (see WARM_UP_OPACITY) and taking no touches, until it's
   * been drawn, then hides it.
   * An opening that comes meanwhile takes over (see #doOpen).
   */
  #warmUp(): void {
    // A sheet has opened meanwhile, this one or another (see #present), or
    // this one is opening: its opening draws what this would.
    if (warmedUp.has(this.#app) || this.open() || this.overlayVisible()) {
      this.#warmedUp();
      return;
    }
    const sequence = ++this.#sequence;
    this.warming.set(true);
    this.overlayVisible.set(true);
    this.#afterFrame(() => this.#drawWarm(LAYOUT_TRIES, sequence));
  }

  /**
   * Once the screen's laid out (or after `tries` frames without it), draws
   * the warming panel at its first detent for a frame, then hides it.
   */
  #drawWarm(tries: number, sequence: number): void {
    const laidOut = this.#screenHeight() > 0 && this.#largeHeight() > 0;
    if (!laidOut && tries > 0) {
      this.#later(
        () =>
          this.#inSequence(sequence, () => this.#drawWarm(tries - 1, sequence)),
        FRAME,
      );
      return;
    }
    this.#inSequence(sequence, () => {
      if (laidOut) this.#height.set(this.#restingHeight(this.#detentList()[0]));
      // Two frames: the one that draws it, and the one after, as the
      // opening's slide draws it again.
      this.#afterFrame(() =>
        this.#afterFrame(() =>
          this.#inSequence(sequence, () => {
            this.warming.set(false);
            this.overlayVisible.set(false);
            this.#height.set(null);
            this.#warmedUp();
          }),
        ),
      );
    });
  }

  /**
   * Shows the sheet at its first detent, or at `detent` when the app chose
   * one. A detent other than the content's height needs the screen's: if it
   * hasn't been laid out yet (the first time the overlay shows), wait for it,
   * a frame at a time, then open at the content's height if it still isn't.
   */
  #present(tries: number, sequence: number): void {
    const detents = this.#detentList();
    const laidOut = this.#screenHeight() > 0 && this.#largeHeight() > 0;
    // Growing out of its control needs the screen's size, as other detents
    // than the content's height do.
    const needsLayout =
      this.#grows() || detents.some((detent) => detent !== 'fit');
    if (needsLayout && !laidOut && tries > 0) {
      this.#later(() => this.#present(tries - 1, sequence), FRAME);
      return;
    }
    const chosen = this.detent();
    const detent =
      chosen !== undefined && detents.includes(chosen) ? chosen : detents[0];
    this.#restingAt = detent;
    this.detent.set(detent);
    this.#height.set(laidOut ? this.#restingHeight(detent) : null);
    this.#motion.set('rest');
    // This opening draws a sheet, as the warm-up would have (see #warmUp):
    // the process has paid for its first one, and another sheet's warm-up
    // still to come has nothing left to do.
    this.#warmedUp();
    const source = this.#grows() ? this.#source() : null;
    if (source && laidOut) {
      void this.#growIn(source, detent, sequence);
      return;
    }
    this.#presented.set(true);
    this.#animateIn();
  }

  /**
   * Grows the sheet out of the control that presents it: the panel shows at
   * the control's frame, in the same update that hides the control, then
   * moves and resizes to its detent, which iOS's glass follows frame by
   * frame. A control that can't be measured gets the slide instead.
   */
  async #growIn(
    source: SourceElement,
    detent: SheetDetent,
    sequence: number,
  ): Promise<void> {
    const frame = await this.#measureSource(source);
    this.#inSequence(sequence, () => {
      this.#sourceFrame.set(frame);
      this.#presented.set(true);
      if (!frame) {
        this.#animateIn();
        return;
      }
      // The backdrop dims through its color (see backdropStyle). See
      // #animateIn.
      this.panelRef().nativeElement.invoke?.('requestAccessibilityFocus');
      // A frame at the control's place, so the native side draws it there,
      // then on to the detent, with a height to transition to (one that
      // fits the content is `auto`, which a transition jumps to), which the
      // content's own takes over at rest.
      this.#later(
        () =>
          this.#inSequence(sequence, () => {
            this.#height.set(this.#detentHeight(detent));
            this.#motion.set('grow');
            this.#sourceFrame.set(null);
            // +20ms: Lynx's timers can fire a little early (see #doClose).
            this.#later(
              () =>
                this.#inSequence(sequence, () => {
                  // A drag that began meanwhile has the sheet now.
                  if (this.#motion() !== 'grow') return;
                  this.#height.set(this.#restingHeight(detent));
                  this.#motion.set('rest');
                }),
              DURATION.slow + 120,
            );
          }),
        FRAME,
      );
    });
  }

  /**
   * Runs `step` of the open or close sequence numbered `sequence`, unless
   * another has started since.
   */
  #inSequence(sequence: number, step: () => void): void {
    if (sequence === this.#sequence) step();
  }

  /**
   * The control's frame, as the panel's style places it, or null when it
   * can't be measured. Measured boxes are in the screen's pixels, which the
   * docs' web previews scale down: the backdrop's measured width against its
   * laid out one undoes that (see UiMenuPopup, which does the same).
   */
  async #measureSource(source: SourceElement): Promise<PanelFrame | null> {
    const [box, screen] = await Promise.all([
      measure(source),
      measure(this.backdropRef().nativeElement),
    ]);
    const width = this.#screenWidth();
    // Gone, or nowhere: a control removed, or hidden with `display: none`.
    if (!box || !screen || !box.width || !width) return null;
    const scale = screen.width / width;
    const left = (box.left - screen.left) / scale;
    const top = (box.top - screen.top) / scale;
    const height = box.height / scale;
    return {
      left,
      right: width - left - box.width / scale,
      bottom: this.#screenHeight() - top - height,
      height,
    };
  }

  /**
   * Reverse: animate out first, then hide the overlay once the animation
   * completes. The +20ms buffer absorbs timer imprecision in the Lynx
   * runtime — hiding the overlay mid-animation causes elements to vanish
   * before the fade finishes.
   */
  #doClose(): void {
    // Closed mid-drag (by Android's back button, say): from where the finger
    // has it.
    this.#commitDrag();
    const sequence = ++this.#sequence;
    // After the app's own work for what closed it (a choice made in it).
    this.#afterFrame(() =>
      this.#inSequence(sequence, () => {
        // A sheet dragged down goes on down, from the finger.
        const source =
          this.#grows() && this.#presented() && this.dragOffset() === 0
            ? this.#source()
            : null;
        if (source) {
          void this.#shrinkOut(source, sequence);
          return;
        }
        this.#animateOut();
        this.#later(() => this.#finishClose(), DURATION.normal + 20);
      }),
    );
  }

  /**
   * Shrinks the sheet back into the control that presented it, wherever the
   * control is now, or slides it down if it can't be measured.
   */
  async #shrinkOut(source: SourceElement, sequence: number): Promise<void> {
    const frame = await this.#measureSource(source);
    this.#inSequence(sequence, () => {
      if (!frame) {
        this.#animateOut();
        this.#later(() => this.#finishClose(), DURATION.normal + 20);
        return;
      }
      // The backdrop clears through its color (see backdropStyle). A height
      // to transition from (see #growIn) for a frame, then into the
      // control.
      this.#settleRun++;
      this.#height.set(this.#currentHeight());
      this.#visibleHeight.set(null);
      this.#motion.set('shrink');
      this.#later(
        () =>
          this.#inSequence(sequence, () => {
            this.#sourceFrame.set(frame);
            this.#later(() => this.#finishClose(), DURATION.normal + 20);
          }),
        FRAME,
      );
    });
  }

  /**
   * Hides the overlay once the sheet has gone. A sheet that grew out of its
   * control hides its glass here too, in the update that shows the control.
   */
  #finishClose(): void {
    this.overlayVisible.set(false);
    this.#presented.set(false);
    this.#sourceFrame.set(null);
    this.#motion.set('rest');
    this.#leaving.set(false);
    this.#fade.set(null);
    this.#visibleHeight.set(null);
    this.closed.emit();
    // Reset for the next open: the sheet returns to its docked position
    // while hidden, so a fresh open animates cleanly from off-screen,
    // at its first detent unless the app sets another.
    this.dragOffset.set(0);
    this.#restingAt = undefined;
    this.detent.set(undefined);
  }

  /**
   * Slides the panel up from below the screen, and fades the backdrop in.
   * Glass slides without fading on its own: iOS draws glass under a fading
   * parent as a washed-out patch, so it only fades with the backdrop it sits
   * on, which the slide outruns. Under Reduce Motion the glass variant
   * doesn't slide: it fades in with the backdrop where it rests.
   */
  #animateIn(): void {
    // Move a screen reader into the panel. It would otherwise stay on whatever
    // opened it, which is now behind the overlay. With the panel's
    // accessibility-exclusive-focus (see the template), it then can't leave
    // the panel until it closes.
    this.panelRef().nativeElement.invoke?.('requestAccessibilityFocus');
    this.#fade.set('in');
    this.#motion.set(this.#calm() ? 'rest' : 'open');
    const sequence = this.#sequence;
    // +20ms: Lynx's timers can fire a little early (see #doClose).
    this.#later(
      () =>
        this.#inSequence(sequence, () => {
          this.#fade.set(null);
          // A drag that began meanwhile has the sheet now.
          if (this.#motion() === 'open') this.#motion.set('rest');
        }),
      DURATION.slow + 20,
    );
  }

  /**
   * The reverse of #animateIn, quicker. A sheet dragged down goes on from
   * the finger (see #transformAt). Under Reduce Motion the glass variant
   * fades out with the backdrop where it rests.
   */
  #animateOut(): void {
    // A move to a detent under way stops where it's drawn.
    this.#settleRun++;
    this.#leaving.set(true);
    this.#fade.set('out');
    this.#motion.set(this.#calm() ? 'rest' : 'close');
  }

  /**
   * Release below the dismiss threshold: spring the sheet back to fully
   * open, continuing smoothly from wherever the finger let go. Under Reduce
   * Motion the glass variant goes straight back.
   */
  #snapBack(): void {
    this.dragOffset.set(0);
    if (this.#calm()) return;
    this.#motion.set('snap');
    const run = this.#settleRun;
    // A drag, a settle or a close that came meanwhile has the sheet now.
    this.#later(() => {
      if (run === this.#settleRun) this.#motion.set('rest');
    }, DURATION.fast + 20);
  }
}

/**
 * Marks the control that presents a sheet, which then grows out of it, as
 * iOS 26 grows a sheet out of the button that presents it, and shrinks back
 * into it as it closes.
 *
 * ```html
 * <blur-view
 *   ui-glass
 *   shape="circle"
 *   class="h-11 w-11 items-center flex justify-center"
 *   [uiSheetSource]="sheet"
 *   (bindtap)="open.set(true)"
 * >
 *   <ui-icon name="plus" />
 * </blur-view>
 * <ui-sheet #sheet variant="glass" [(open)]="open">…</ui-sheet>
 * ```
 *
 * It only says where the sheet comes from: open it as before. The Liquid
 * Glass sheet (`variant="glass"` on iOS 26 and later, in the web preview,
 * and on Android with `provideGlass({ android: 'glass' })`) grows out of the
 * control, which hides meanwhile. A control that's glass itself shares the
 * sheet's glass id, so on iOS the sheet takes its glass over (see UiGlass's
 * `glassId`). Elsewhere, and under Reduce Motion, the sheet slides up as it
 * does without one.
 */
@Directive({
  selector: '[uiSheetSource]',
  host: {
    '[style.visibility]': 'sheet().coversSource() ? "hidden" : null',
  },
})
export class UiSheetSource {
  /** The sheet this control presents: a `ui-sheet` or `ui-bottom-sheet`. */
  readonly sheet = input.required<SheetSourceTarget>({
    alias: 'uiSheetSource',
  });

  readonly #element =
    inject<ElementRef<SourceElement>>(ElementRef).nativeElement;
  readonly #glass = inject(UiGlass, { self: true, optional: true });

  /**
   * Points the sheet at this control, and away from it when the directive
   * is destroyed or points at another sheet.
   */
  protected readonly register = effect((onCleanup) => {
    const sheet = this.sheet();
    sheet.setSource(this.#element, this.#glass);
    onCleanup(() => sheet.setSource(null, null));
  });
}
