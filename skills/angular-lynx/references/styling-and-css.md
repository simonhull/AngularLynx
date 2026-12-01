# Styling & CSS

## Key Differences from Web CSS

Lynx uses a subset of CSS with fundamentally different defaults. Read this before writing any styles.

### Layout Model

- **Default display is `linear`** (not `block`). Lynx's linear layout is inspired by Android's LinearLayout.
- Supported `display` values: `linear`, `flex`, `grid`, `relative`, `none`
- **`display: block` becomes `linear`.** Lynx has no block layout and would lay a `block` element out as a row, so a child with no width would shrink to nothing. The build rewrites it in every stylesheet (component styles, a library's included, and global ones), and the runtime in inline styles (`[style.display]`, `style="..."`), so `:host { display: block }` works as on the web
- The other values Lynx lacks become the value that lays the children out the same way: `inline` and `inline-block` become `linear`, `inline-flex` becomes `flex`, `inline-grid` becomes `grid`. Lynx can't place elements inline, so such an element still stretches across its parent; add `align-self: flex-start` (`self-start`) to make it hug its content
- `scroll-view` is always forced to `linear`, regardless of CSS

### Linear Layout Properties

```css
.container {
  display: linear; /* default, can be omitted */
  linear-direction: column; /* column (default), row, column-reverse, row-reverse */
}

.child {
  linear-weight: 1; /* distributes remaining space, like flex-grow */
}
```

### Box Model

- **Default `box-sizing` is `border-box`** (not `content-box`)
- **No margin collapsing** — both margins are always applied in full
- Default `border-style` is `solid` (not `none`)
- `border-style: none` does NOT collapse border width — also set `border-width: 0`

### No CSS Inheritance

CSS properties do **not** inherit from parent to child (except nested `<text>` inherits `color` and `font-family` from the `<text>` directly around it; a `<view>` in between stops it, and the inner text draws in the default black). Every element must declare its own styles, apart from `font-size`: the build turns on Lynx's `enableCSSInheritance` with `customCSSInheritanceList: ['font-size']` by default, so a `<text>` with no size of its own takes its parent's (through `<view>`s and from an outer `<text>`), as on the web, and an `em` size is of the parent's. The build plugin's `enableCSSInheritance: true` inherits Lynx's whole list (`color`, `font-*`, `line-height`…) instead; `false` inherits nothing, and an unsized `<text>` takes the page's size (`text { font-size: 1rem }`). CSS variables (`--x`) are the exception: they inherit, so a variable set on a parent reaches everything inside it.

On the web, Lynx sets no font, so text would take the font of the page around the `<lynx-view>` (the browser's default serif in `ng serve`'s preview). The build adds `page { font-family: <the system font stack> }` to the web bundle only, before the app's styles, so web text matches the phones' system font. An app's own font still wins: a `page` rule of its own, a `font-*` class, or a style on the element. On iOS and Android, text is in the system font already.

HTML text tags (`<p>`, `<span>`, `<h1>`…) and loose text do inherit text styles, through such variables: the build copies each `color`, `font-*`, `line-height`, `letter-spacing`, `text-align`, `text-decoration`, `text-shadow` and `direction` declaration to `--angular-lynx-<property>`, and those elements read the ones their own rules don't set. A rule naming `text`, such as the UI theme's `view > text`, isn't a `<p>`'s own, as on the web, so the `<p>` takes its nearest ancestor's color over it (with the theme, at least the page's). An inline `style` or `[style.x]` binding passes them down too: the runtime copies its text styles to the same variables. A Lynx `<text>` reads none, so the example below still holds for it, except for `font-size`, which it inherits with the build's default settings above. An HTML inline tag inside a Lynx `<text>` reads only the variables for what that `<text>`'s rules or inline style set (or those of an HTML tag between them), so `<text style="font-size: 18px">Total: <b>12</b></text>` draws both "Total:" and the `<b>` at 18px. A relative size (`2em`, `150%`) is copied as `1em`, the size of the reading tag's parent, so `<p style="font-size: 2em">Total: <b>12</b></p>` draws the `<b>` at the `<p>`'s size, as on the web (it relies on the build's `font-size` inheritance; with it off, `em` is relative to 14px). That holds below a relative size on a `<view>` too: in `<div class="text-[2em]">a <small>b <b>c</b></small></div>` the `<b>` draws at the `<small>`'s size. A property the tag's own rules set stays its own: the build makes `<b>` and `<strong>` bold, so `<text style="font-weight: 300">plain <b>bold</b></text>` still draws the `<b>` bold. A property that none of them sets (the tag, an HTML tag between it and the `<text>`, or the `<text>`) draws as the `<text>` draws it: at the size it inherits (or the page's, with that inheritance off), at the `color` and `font-family` a `<text>` around it passes down, and at Lynx's default for the rest. So `<text>Total: <b>{{ sum }}</b></text>` stays one size. A rule that needs an ancestor (`.card .total`, a component's `:host .total`) counts only where the `<text>` has it. One for `:active` counts nowhere: while a finger is on a `<text>` whose `:active` rule sets its size, the tag in it stays at the default, so the two don't match. The same goes for an HTML text tag's own rules: `.card b { font-size: 24px }` sizes only a `<b>` inside `.card`, and a `<b>` elsewhere takes the size of the text around it. There an `:active` rule does count, so `b:active { color: red }` keeps every `<b>` from inheriting its color.

```css
/* Web: children inherit color. Lynx: they don't (font-size does). */
.container {
  color: #333;
}
.container text {
  color: #333;
} /* Must repeat on every text element */
```

### Position

- Default `position` is `relative` (not `static`)
- `position: fixed` = `position: absolute` relative to root (does NOT stay fixed during scroll)
- `position: sticky` only works inside `<scroll-view>`

## Style Scoping

Component styles are scoped as in Angular on the web. `ViewEncapsulation.Emulated` (the default) applies a component's rules only to its own template, with `:host`, `:host-context()` and `::ng-deep`. Lynx's CSS engine can't match attribute selectors, so elements carry `_ngcontent-<id>` and `_nghost-<id>` classes instead of attributes. `ViewEncapsulation.None` makes rules global. `ViewEncapsulation.ShadowDom` falls back to `None` with a warning. Component stylesheets must be plain CSS.

Type selectors match the tag the template wrote, as on the web: `app-card { height: 100%; }` styles a component's host, `div { … }` a `<div>` and `p { … }` a `<p>`, though the first two render as a `<view>` and the `<p>` as a `<text>`. The renderer gives such an element a `_ngtag-<tag>` class, and the build rewrites type selectors naming a tag that isn't a Lynx element to that class, in component and global styles. Selectors naming Lynx elements (`view`, `text`, `page`) are left as they are. A class outranks a type selector, so `app-card { color: red }` ties with `.title { color: blue }` on the same element, and the later rule wins. The root component's host is the page, which `app-root { … }` doesn't match: style it with `page`, or with `:host` in its own styles.

Components from prebuilt libraries (a package from npm, or a workspace library consumed from its `dist`, whether ng-packagr compiled it partially or in full) get the same scoping and type selectors: the build takes their styles out of their compiled definitions after Angular's linker. Importing the component is enough, as on the web. Lynx compiles CSS into the bundle ahead of time, so the styles of every component in a library file ship, even for the ones the app doesn't use. Their code is still tree-shaken.

## Attribute selectors

Attribute selectors work as on the web, in global and component styles: `.btn[disabled]`, `[data-variant='primary']`, `[aria-expanded='true'] > .icon`, `:root[data-theme='dark'] .card`, every operator (`=`, `~=`, `|=`, `^=`, `$=`, `*=`) and the `i` flag, inside a `:not()` of compounds (`:not([disabled])`) too, and Tailwind's `data-*`/`aria-*` variants. Lynx's CSS engine matches none of them (it drops each such selector from its list silently), so the build rewrites each to a class (`.btn._ngattr_disabled`), lists the conditions in the style index, and `LynxElement.setAttribute` gives an element the class while its attribute matches; static elements the build folds get theirs when they're built. `:root` and `html` in such a compound become `page`, the root component's host: theme with `host: { '[attr.data-theme]': 'theme()' }` on the root component (there's no `document.documentElement`). A property binding of `false` (`[disabled]="false"`) counts as no attribute; any other value is compared as its string. A selector with an attribute selector the build can't rewrite stays as written, with a build warning naming it and the file: inside `:is()`, `:where()` or `:has()`, inside a `:not()` with a combinator in any argument, a namespace, `[class]`, `[style]`, `[id]`. The `i` flag folds ASCII letters only, as in CSS. The build lower-cases the attribute name a selector names, so write attribute names in lower case.

## Responsive Units

- `rpx` — responsive pixels. `750rpx` = the app window's width, whatever the device
- `px`, `%`, `vw`, `vh` all work as expected
- No `em`, `rem` support on non-text elements

## Adapting to the window's size

The apps `ng build --platform` makes tell Lynx when the window changes size (a foldable phone folding or unfolding, a rotation with `"orientation": "all"`, Android's split screen, and on Android the keyboard, which shortens the page), and Lynx lays the page out again: `%`, `vw`, `vh` and `rpx` follow, `px` and `rem` don't. `rpx` measures the window, so `32rpx` of padding doubles when a phone unfolds; keep it for shares of the window. The app keeps running through all of these.

To change the layout itself, inject `LynxViewport`: `width()` and `height()` are the page's size and `screenWidth()` and `screenHeight()` the window's, as signals in CSS pixels, and `orientation()` is `'portrait'` or `'landscape'` by the page's shape (an unfolded phone held upright can be landscape). They come from the host's `viewportWidth`, `viewportHeight`, `screenWidth` and `screenHeight` global props, which the generated apps send before Lynx lays the page out; elsewhere (Lynx Explorer, the web preview) `width()` and `height()` follow the window's `resize` event.

```typescript
readonly #viewport = inject(LynxViewport);
readonly twoPane = computed(() => this.#viewport.width() >= 600);
```

`@media` width rules and Tailwind's `md:` apply too, against the page's size, but don't toggle `display` with one (see "`@media` measures the page" in [lynx-gotchas.md](lynx-gotchas.md)): use `@if` on `LynxViewport`.

## Safe Area

Pad for the notch, the status bar and the home indicator with `env(safe-area-inset-top|right|bottom|left)`, as on the web. It works inside `calc()`, in stylesheets, inline styles and `[style.x]` bindings:

```angular-html
<scroll-view scroll-orientation="vertical" class="flex-1">
  <view
    style="padding-top: calc(12px + env(safe-area-inset-top)); padding-bottom: calc(96px + env(safe-area-inset-bottom));"
  >
    <!-- the first row starts below the status bar, and scrolls under it -->
  </view>
</scroll-view>
```

- **Apps from `ng build --platform` draw edge to edge**, under the status bar and the home indicator, as Safari does with `viewport-fit=cover`, and `env()` gives the window's insets on iOS and Android, following rotation. Pad the content, not the screen, so it scrolls under the bars. On Android the keyboard pushes the page up, and the bottom inset is 0 while it's open.
- **An `<overlay>` covers the whole screen too**, under the bars, so a bottom sheet or a dialog reaches the screen's edges on iOS and Android. Pad what sits at its edges with `env()`, as dolan's bottom sheet does with `pb-safe`.
- **`"edgeToEdge": false`** in the build target's options keeps the page inside the safe area instead; `env()` is then 0.
- **Lynx Explorer** gives the window's insets, though its page sits below its own nav bar unless the URL has `?fullscreen=true`. The **web preview** gives 0, and so does your own Android host app unless it sends the insets as the generated apps do (`edgeToEdge: true` with `safeAreaTop`, `safeAreaRight`, `safeAreaBottom` and `safeAreaLeft` global props).
- **Don't define a CSS variable from an inset in a stylesheet.** In `--gap: calc(env(safe-area-inset-top) + 8px)` the build leaves `env()` to Lynx, which is 0 in the generated apps. Write `env()` where the value is used, or set the variable inline (`[style.--gap]`).
- `LynxSafeArea.isNotchScreen()` tells TypeScript whether the screen has a notch or cutout, and `SAFE_AREA_INSET_TOP` (and the other three) are the `env()` strings for bindings.
- With the `@blotch/ui` theme, `pt-safe`, `pb-safe-4` and the other `*-safe` utilities pad by an inset, or a spacing value plus one.

## Not Supported

| Feature                | Alternative                           |
| ---------------------- | ------------------------------------- |
| `::before` / `::after` | Explicit `<view>` elements            |
| `:hover` / `:focus`    | Signal-driven class toggling          |
| `:active`              | Touch events and a signal (see below) |
| `pointer-events`       | DOM ordering (sibling stacking)       |
| `float` / `clear`      | Flex or linear layout                 |
| `outline`              | Use `border`                          |
| `!important`           | Specificity-based overrides           |
| `will-change`          | Lynx manages layer promotion natively |
| `currentColor`         | Explicit color values                 |

A `prefers-color-scheme` query on its own is the exception: see "Dark Mode" below.

## CSS Property Restrictions

- **`overflow`**: Only `visible` (default) and `hidden`. No `auto` or `scroll` (use `<scroll-view>`).
- **`filter`**: Only one function at a time. Supported: `blur`, `grayscale`, `brightness`, `contrast`, `saturate`.
- **`box-shadow`**: No `inset` keyword.
- **`text-shadow`**: One layer only, all 4 params required (`offset-x offset-y blur-radius color`).
- **`font-weight`**: No `lighter`/`bolder`. Use `normal`, `bold`, or numeric `100`–`1000`.
- **`font-size`**: Default is `14px` (not `16px`), which is also what `1rem` is, so Tailwind's sizes come out an eighth smaller than in a browser (`h-12` is 42px). `page { font-size: 16px; }` in the global stylesheet makes `1rem` 16px, and the text of HTML text tags, loose text and a `<text>` with no font size of its own, which inherits it (the build has Lynx inherit `font-size`); the dolan UI theme sets it. Inside a `<view class="text-xl">` or a sized `<text>`, such a `<text>` takes that size instead, as on the web. In the `ng build --platform` apps that root grows with the phone's text size, and with it every `rem` (the build writes it in `sp`), while `px` sizes stay as written (see [lynx-gotchas.md](lynx-gotchas.md)). No keyword sizes (`small`, `large`, etc.). An `em` size is of the parent's size (`text-[1.5em]` in a 30px `<view>` is 45px). A percentage was of Lynx's 14px default when nothing inherited, and hasn't been measured since. For a size relative to the text around an HTML text tag, divide its variable, `font-size: calc(var(--angular-lynx-font-size, 14px) / 1.2)`, as the build's `<small>` rule does. A declaration that reads its own variable isn't copied to it, so text inside keeps the size from above (the build's own `/ 1.2` is the exception: the runtime makes the text inside a `<small>` smaller too).
- **`vertical-align`** (inline text in a `<text>`): a single length or `em` (the element's own size) works, but a value with a `var()` or a `calc()` in it is dropped (a `calc()` of lengths only works in a stylesheet, where the minifier folds it to one length first), and the `sub`/`super` keywords barely move the text. On iOS it moves only that `<text>`'s own text, not the `<text>`s inside it, and on iOS and Android an inner `<text>`'s offset replaces the outer's instead of adding to it (the runtime makes up for both for HTML text tags, inside the build's `<sub>` and `<sup>` and a tag the app moves by an `em` or `px` length, see [lynx-elements.md](lynx-elements.md)).
- **`text-decoration` styles**: Android draws no line for `dotted`, `dashed` or `wavy`, only `solid`. iOS and the web draw them.
- **`font-family`**: each platform takes the first family in the list it finds. iOS finds installed fonts by name (`Menlo`), and `monospace` or `serif` isn't one, so put a named font first (`Menlo, monospace`). Android finds `@font-face` families and, in an app `ng build --platform android` builds, its own families: `serif`, `sans-serif`, `monospace`, `cursive`, `system-ui`, the `sans-serif` aliases `arial`, `helvetica`, `tahoma` and `verdana`, and on Android 9+ any family in the system's fonts.xml (`sans-serif-condensed`, `serif-monospace`). Lynx Explorer on Android finds only `@font-face` families. A `@font-face` named after one of Android's families loses to it there.
- **`white-space`**: Only `normal` and `nowrap`.
- **`line-height`**: Only works directly on `<text>` elements.
- **`text-align`**: No `justify`.
- **`aspect-ratio`**: No `auto` keyword.
- **`clip-path`**: Only on `<view>`, no `polygon()`.
- **`background-image: url()`**: A `url()` in a stylesheet draws nothing on iOS (the web preview draws it). Import the image in TypeScript and bind it on the element instead: `[style.background-image]="'url(' + wood + ')'"`, keeping size, borders and a fallback `background-color` in the stylesheet.

## Colors

- **`hsl()` only with commas.** `hsl(240, 5.9%, 10%)` works; space-separated `hsl(240 5.9% 10%)` is dropped silently (the element draws transparent). `rgb()`/`rgba()` take both forms, and hex and named colors work.
- **`var()` inside a color function works.** Lynx substitutes the variable's text before it parses the color, so channels kept comma-separated in one variable fill three arguments:

```css
page {
  --primary: rgba(24, 24, 27, 1);
  --primary-rgb: 24, 24, 27;
}
.scrim {
  background-color: rgba(var(--primary-rgb), 0.5);
}
```

- **`[style.--x]` bindings set CSS variables.** `<view [style.--accent]="accent()">` gives the element `--accent`, which its descendants read with `var(--accent)`: CSS variables inherit, unlike other properties. A binding wins over the same variable in `style="..."` and in a class on the same element, as on the web, and it works in the web preview too. Don't call Angular's `provideCssVarNamespacing()`: Lynx CSS is compiled ahead of time, so stylesheets and bindings keep the variables' own names, and nothing applies the namespace.
- **A main-thread script's `setStyleProperty()` is a binding's equal.** On an element in a template, `setStyleProperty()` and `setStyleProperties()` on a `main-thread:` handler's `event.currentTarget` share the element's `[style.x]` styles: whichever was set last wins, as an `element.style` write and a binding do on the web. A script can set a CSS variable (`setStyleProperty('--offset', '12px')`), and an empty value removes a style, as `style.setProperty()` does.
- **Set variables where they're shared, not on every element.** Each time Lynx draws an element, it resolves the custom properties the element sets itself and checks them for cycles, whether or not anything reads them. Variables an element only inherits cost nothing. A rule like `* { --gap: 8px; }` or `view { ... }` with two dozen variables cost 18 µs an element on an iPhone 14 Pro, 90 ms for a screen of 5,000 views. Put them on `page` or a screen's container, and let them inherit.
- **Don't wrap raw HSL channels** (`--x: 240 5.9% 10%` in `hsl(var(--x))`, the shadcn/ui pattern): that expands to the space-separated form Lynx drops.
- **Pressed states:** `:active` rules (and Tailwind's `active:`) didn't apply in these builds when measured on Android. Set a signal on `(bindtouchstart)` and `(bindmousedown)` (the web preview sends no touches for a cursor), clear it on `(bindtouchend)`, `(bindtouchcancel)`, `(bindmouseup)` and `(bindmouseleave)`, and bind a class to it.
- **A touch target wider than the element:** `hit-slop="8px"` takes touches around an element without changing its layout, so a 36px control can have a 48px target.
- **The dolan UI theme** stores each color whole (`--primary`) and as channels (`--primary-rgb`). Its Tailwind plugin maps `bg-primary` to `var(--primary)` and `bg-primary/50` to `rgba(var(--primary-rgb), 0.5)`, so opacity modifiers work on every theme color. Keep each pair the same color when editing a theme; `npx @blotch/dolan doctor` reports a mismatch or a missing `-rgb` variable. A plain `border` (or `border-t`, `border-2`, …) draws in `--border`; on Tailwind 3 so does every other width class; on Tailwind 4, another width (`border-3`, `border-[1.5px]`) or a prefixed one (`dark:border`) needs a color class (see [lynx-gotchas.md](lynx-gotchas.md)).
- **`cn()` (`@blotch/dolan/utils/cn`) merges only the kinds of class the dolan components use.** A class passed to a component's `class` input replaces a conflicting default, as `twMerge()` would, and so do margins, sizes and text styles (`mr-2`, `size-4`, `italic`). Two classes of another kind both stay: `cn('rotate-45', 'rotate-90')` returns both. This keeps most of tailwind-merge's config out of the main-thread script. Where an app needs every kind merged, add `tailwind-merge` to its dependencies and call `twMerge()`.

## Dark Mode and Wallpaper Colors

The runtime follows the phone's appearance, from the host's `theme` global prop (the browser's `prefers-color-scheme` in the web preview): while the app is drawn dark, the `page` element has the `dark` class.

```css
/* The global stylesheet. */
page {
  --surface: #ffffff;
  --text: #1a1a1a;
  background-color: var(--surface);
}
page.dark {
  --surface: #1a1a1a;
  --text: #f0f0f0;
}
```

```typescript
import { LynxTheme, provideColorScheme } from '@blotch/angular-lynx';

const theme = inject(LynxTheme);
theme.appearance(); // 'light' | 'dark': what the app is drawn in
theme.setColorScheme('dark'); // 'system' (the default), 'light' or 'dark'
theme.isDarkMode(); // the phone's own appearance, whatever the app chose

// app.config.ts: an app with no dark design stays light on every phone.
providers: [provideColorScheme('light')];
```

- **Define the colors as variables twice:** light values on `page`, dark ones under `page.dark`. Because variables inherit, every element switches with the class, with no code in the app, and the first frame is already in the right theme.
- **Give text a color.** A `<text>` with no color draws black, which vanishes on a dark background.
- **`@media (prefers-color-scheme: dark)` and Tailwind's `dark:` work.** Lynx answers `prefers-color-scheme` from its own setting, which doesn't follow the app's appearance, so the build turns each query for the color scheme alone into rules under `page.dark` (`:root { … }` becomes `page.dark { … }`, `.card { … }` becomes `page.dark .card { … }`), and `(prefers-color-scheme: light)` into rules under `page:not(.dark)`, in global and component styles, with Tailwind 3 and 4. So `class="bg-white dark:bg-zinc-900"` follows the app's appearance, `setColorScheme()` included. A query with any other condition (`(prefers-color-scheme: dark) and (min-width: 640px)`) is left to Lynx, which answers its color scheme from what the host gives it: the generated apps' shells give it the app's appearance (`setColorScheme()` included) with `updateColorScheme`, so it follows too. Keep Tailwind's own `dark` variant: a `@custom-variant dark (&:where(.dark, .dark *))` copied from a web app writes selectors Lynx can't match.
- **Rules under `page.dark`, such as `page.dark .card`, restyle when the class changes**, because the build plugin's `enableCSSInvalidation` is on by default. Setting it to `false` saves Lynx some work on each class change, but then a combinator matches only when an element's own classes are set, and `dark:` classes keep the appearance the screen first rendered in.
- **`setColorScheme()` lasts until the app closes.** Store the user's choice (`LynxLocalStorage`) and set it again at the next start.
- **The dolan UI theme does all of this:** its `default.css` and `dark.css` (under `page.dark`) switch every component, icon and chart with the appearance, and give `page` a background and unstyled text the foreground color. Import both files.
- **`theme.dynamicColors()`** gives the colors Android 12 and later take from the user's wallpaper (Material You), as Material 3's color roles (`primary`, `onPrimary`, `surface` and the rest, listed in `DYNAMIC_COLOR_ROLES`) for both `light` and `dark`. Each is a hex color, such as `#6750a4`. It's `null` where the host sends none: iOS, the web preview and Lynx Explorer. The Android app `ng build --platform android` makes sends them, and new ones when the wallpaper changes. Apply them with `[style.--x]` bindings on the root view. `npx @blotch/dolan add dynamic-color` does this for the dolan theme.

## Complete Example

```typescript
@Component({
  selector: 'app-card',
  imports: [LYNX_ELEMENTS],
  template: `
    <view class="card" [class.card-active]="isActive()" (bindtap)="toggle()">
      <image [src]="imageUrl" mode="aspectFill" class="card-image" />
      <view class="card-body">
        <text class="card-title">{{ title }}</text>
        <text class="card-description">{{ description }}</text>
      </view>
    </view>
  `,
  styles: [`
    .card {
      display: flex;
      flex-direction: row;
      padding: 12px;
      border-radius: 8px;
      background-color: #ffffff;
    }
    .card-active {
      background-color: #e8f0fe;
    }
    .card-image {
      width: 60px;
      height: 60px;
      border-radius: 8px;
    }
    .card-body {
      margin-left: 12px;
      flex: 1;
    }
    .card-title {
      font-size: 16px;
      font-weight: bold;
      color: #1a1a1a;
    }
    .card-description {
      font-size: 14px;
      color: #666666;
      margin-top: 4px;
    }
  `],
})
```
