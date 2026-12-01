/**
 * Angular directive stubs for every Lynx native element.
 *
 * Import LYNX_ELEMENTS into any component that uses Lynx elements in its template
 * for IDE autocomplete and zero red squiggles:
 *
 *   @Component({
 *     imports: [LYNX_ELEMENTS],
 *     template: `<view><text>Hello</text></view>`,
 *   })
 *   export class My {}
 *
 * The build accepts Lynx's elements and the attributes these directives
 * declare in a component that doesn't import LYNX_ELEMENTS: the rsbuild plugin
 * reads them from this package's type declarations and leaves out the
 * unknown-element and unknown-property errors Angular reports for them (its
 * element-checks.ts). `ng test` and the editor need the import.
 *
 * Implementation notes:
 * - These are @Directive, NOT @Component. Using @Component causes Angular to treat
 *   the element's children as projected content. Any directive inside projected
 *   content that injects ViewContainerRef (e.g. RouterOutlet) crashes at runtime
 *   because insertAnchorNode calls renderer.insertBefore(null, anchor) — the parent
 *   is not yet resolved while Angular is collecting projected nodes. @Directive has
 *   no template, so children are direct element children as expected — identical
 *   rendering behavior to not importing LYNX_ELEMENTS at all.
 * - Properties use their Lynx attribute name (kebab-case) so IDE hover shows the
 *   exact attribute to use in templates (e.g. 'scroll-orientation').
 * - Properties are declared as inputs (via @Directive({ inputs: [...] })) so
 *   Angular's template checker accepts property bindings like [src]="url".
 *   Angular intercepts these bindings and sets them on the directive instance.
 *   LynxElementBase.ngOnChanges forwards every input change to the native Lynx
 *   element via BaseLynxElement.setAttribute() → __SetAttribute().
 * - Under the Lynx renderer, the directives that do no more than that match
 *   no element (see declaration-only.ts): the template checker still reads
 *   them, and the renderer sets their bindings itself, so Angular makes no
 *   directive for each `<view>` and `<text>` of a screen. LynxInput,
 *   LynxTextarea and the directives that add behavior still match.
 * - The properties are `declare`d: they give the inputs their types, for the
 *   template checker and the .d.ts, without a class field. Angular sets an
 *   input on the instance only when a template binds it. A field would define
 *   every property on every directive, as undefined, when it's made: 33 for a
 *   `<view>`, 47 for an `<image>`, each a helper call once the main thread's
 *   build lowers the fields to ES2019, for every element of every screen, on
 *   an engine without a JIT. directives.test.ts checks every directive.
 * - Events (bindtap, catchtap, bindinput, bindscroll, …) are NOT declared as
 *   outputs, which would make DebugElement.triggerEventHandler() run each
 *   handler twice (see base.ts). They reach handlers through renderer.listen(),
 *   and their `$event` types come from types/element-events.ts.
 */
export { LynxElementBase } from './base';
export { LynxAppleSignInButton } from './apple-sign-in-button';
export { LynxBlurView } from './blur-view';
export { LynxCoverView } from './cover-view';
export {
  LYNX_FORM_ACCESSORS,
  LynxFieldValueAccessor,
  type LynxFieldParseError,
  type LynxFieldValue,
  LynxInputValueAccessor,
  LynxTextareaValueAccessor,
} from '../forms';
export { LynxFrame } from './frame';
export { LynxImage } from './image';
export { LynxInput, LynxTextarea } from './input';
export { LynxList, LynxListItem } from './list';
export { LynxBlock, LynxFor, LynxIf } from './misc';
export { LynxOverlay } from './overlay';
export { LynxRefresh, LynxRefreshHeader } from './refresh';
export {
  LynxScrollCoordinator,
  LynxScrollCoordinatorHeader,
  LynxScrollCoordinatorSlot,
  LynxScrollCoordinatorSlotDrag,
  LynxScrollCoordinatorToolbar,
} from './scroll-coordinator';
export { LynxScrollView } from './scroll-view';
export { LynxSvg } from './svg';
export { LynxInlineTruncation, LynxText } from './text';
export { LynxTitleBarView } from './title-bar-view';
export { LynxVideo } from './video';
export { LynxView } from './view';
export { LynxViewPager, LynxViewPagerItem } from './viewpager';
export { LynxWebView } from './webview';
export { LynxRouterLinkActive } from '../router/lynx-router-link-active';
export { LynxAccessibilityTraits } from '../accessibility/accessibility-traits';
export { LynxListFor } from '../list-for/list-for';

import { LynxInputValueAccessor, LynxTextareaValueAccessor } from '../forms';
import { LynxAppleSignInButton } from './apple-sign-in-button';
import { LynxBlurView } from './blur-view';
import { LynxCoverView } from './cover-view';
import { LynxFrame } from './frame';
import { LynxImage } from './image';
import { LynxInput, LynxTextarea } from './input';
import { LynxList, LynxListItem } from './list';
import { LynxBlock, LynxFor, LynxIf } from './misc';
import { LynxOverlay } from './overlay';
import { LynxRefresh, LynxRefreshHeader } from './refresh';
import {
  LynxScrollCoordinator,
  LynxScrollCoordinatorHeader,
  LynxScrollCoordinatorSlot,
  LynxScrollCoordinatorSlotDrag,
  LynxScrollCoordinatorToolbar,
} from './scroll-coordinator';
import { LynxScrollView } from './scroll-view';
import { LynxSvg } from './svg';
import { LynxInlineTruncation, LynxText } from './text';
import { LynxTitleBarView } from './title-bar-view';
import { LynxVideo } from './video';
import { LynxView } from './view';
import { LynxViewPager, LynxViewPagerItem } from './viewpager';
import { LynxWebView } from './webview';
import { LynxRouterLinkActive } from '../router/lynx-router-link-active';
import { LynxAccessibilityTraits } from '../accessibility/accessibility-traits';
import { LynxListFor } from '../list-for/list-for';

/**
 * All Lynx native element directives as a single importable array.
 * Add to the `imports` of any component whose template uses Lynx elements.
 */
export const LYNX_ELEMENTS = [
  LynxView,
  LynxText,
  LynxInlineTruncation,
  LynxImage,
  LynxScrollView,
  LynxList,
  LynxListItem,
  LynxBlock,
  LynxIf,
  LynxFor,
  LynxFrame,
  LynxInput,
  LynxTextarea,
  // CVA directives — activate on top of LynxInput/LynxTextarea when form attributes
  // (formControl, formControlName, ngModel, formField) are present on the element.
  // The same pair as LYNX_FORM_ACCESSORS, listed rather than spread: a minifier
  // keeps an array with a spread in it even when nothing uses the array, since
  // the spread runs the array's iterator. That kept every directive here, and
  // Angular with them, in the background bundle, which uses none of them.
  LynxInputValueAccessor,
  LynxTextareaValueAccessor,
  LynxOverlay,
  LynxRefresh,
  LynxRefreshHeader,
  LynxScrollCoordinator,
  LynxScrollCoordinatorHeader,
  LynxScrollCoordinatorSlot,
  LynxScrollCoordinatorSlotDrag,
  LynxScrollCoordinatorToolbar,
  LynxSvg,
  LynxViewPager,
  LynxViewPagerItem,
  LynxBlurView,
  LynxVideo,
  LynxWebView,
  LynxCoverView,
  LynxTitleBarView,
  LynxAppleSignInButton,
  // Activates on top of Angular's RouterLinkActive, like the CVA directives
  // on form attributes above: marks the active link `selected` for screen
  // readers. It doesn't import the router (see the file).
  LynxRouterLinkActive,
  // Adds accessibility traits, such as `selected`, from a binding, on any
  // element that binds `lynxAccessibilityTraits`.
  LynxAccessibilityTraits,
  // `*lynxListFor`: a <list>'s items built when the list asks for them, and
  // their views reused, as `@for` beside it builds them all.
  LynxListFor,
] as const;
