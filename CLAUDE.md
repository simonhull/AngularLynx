# AngularLynx

Angular renderer for [Lynx](https://lynxjs.org/) — a cross-platform native UI framework (ByteDance). Write Angular, render to native mobile/web via Lynx runtime. **WIP proof of concept.**

## Architecture

Lynx runs JavaScript on two threads. The **main thread** owns the element tree: it creates and changes elements with global `__*` functions (`__CreateElement`, `__AppendElement`, `__SetAttribute`, `__AddInlineStyle`, `__AddEvent`, `__RemoveElement`, etc.) instead of a browser DOM. The **background thread** has the APIs the main thread lacks (`NativeModules`, `fetch`), and is where React Lynx runs React. Native elements: `view`, `text`, `image`, `scroll-view`, `list`, `block`, `if`, `for`.

**AngularLynx runs the whole Angular app on the main thread:** components, change detection, event handlers and the element calls. The background thread runs only module-level code and the bridges to its APIs (`callOnBackground()`, `backgroundFn()`). It used to boot a second copy of the app that nothing read, which ran every constructor and `effect()` twice, so issue #81 removed it. See `packages/runtime/CLAUDE.md` and the `lynx-architecture` skill.

The main thread's JavaScript runs on Lynx's engine thread, along with layout and Lynx's animator (`element.animate()` and CSS transitions). The app shells run that thread off the platform's UI thread (Lynx's `MostOnTASM` thread strategy, set in `LynxViewController.swift` and `MainActivity.kt`), so Angular's work can't take frames from UIKit's or Android's own scrolling, touches, native views and animations. It still shares its thread with layout and the animator: a frame Angular spends working is a frame those animations don't tick, and an animation can't run on while Angular builds a screen. Code there that touches the platform (the shells' main-thread modules, such as WebGL's) runs on the engine thread too, and a UI method (`__InvokeUIMethod`) reaches the UI only after the flush, which is why the build plugin turns on Lynx's pending invokes. Lynx Explorer runs Lynx's default, `AllOnUI`, where the engine thread is the UI thread.

## Monorepo Structure

- `packages/runtime` — Core Angular renderer for Lynx (published as `@blotch/angular-lynx`)
- `packages/build` — The Angular CLI builders (published as `@blotch/angular-lynx-build`): `ng build` / `ng serve` run rspeedy with the rsbuild plugin, and `ng build --platform ios|android` then runs the native app builder; `ng test` and `ng extract-i18n` run Angular's own unit-test and extract-i18n builders set up for Lynx. A thin layer over the next two packages and rspeedy, all its dependencies, so it's an app's only build dependency (like `@angular/build`); apps reference it in `angular.json` as `@blotch/angular-lynx-build:application` / `:dev-server` / `:unit-test` / `:extract-i18n`. Without a lynx.config.ts, the builders take the entry from angular.json's `browser` and build the `lynx` and `web` environments
- `packages/rsbuild-plugin-angular-lynx` — Rsbuild plugin that compiles Angular for Lynx (published as `@blotch/rsbuild-plugin-angular-lynx`). A dependency of `packages/build`, which adds it to rspeedy's config; also usable with plain rspeedy
- `packages/native` — Native app builder (published as `@blotch/angular-lynx-native`): the Swift and Kotlin shell templates and the generator behind `ng build --platform ios|android`. A dependency of `packages/build`, which loads it only for `--platform`. See its README and `investigations/native-app-builds.md`
- `packages/create-angular-lynx` — Zero-setup scaffolder: `npm create angular-lynx <name>` runs `ng new` then `ng add @blotch/angular-lynx` automatically
- `packages/e2e` — End-to-end tests (private): packs the publishable packages, installs them into a fresh `npm create angular-lynx` app from a local Verdaccio registry, builds it, and renders it in Chromium (and natively on the iOS Simulator). Run with `npm run e2e`; see its README
- `packages/release` — Release tooling (private): `src/packages.ts` is the single list of published packages, shared with the E2E tests, `publish.yml` and the `consistent-package-versions` lint rule, and the `ng update` package group (`NG_UPDATE_PACKAGE_GROUP`, which each grouped package lists as `ng-update.packageGroup`). `npm run set-version <version>` sets every published package's version before tagging a release; see its README
- `skills/angular-lynx` — Public [skills.sh](https://skills.sh) skill, installed with `npx skills add Blotch-Smart-Frames/AngularLynx`. It lives at the repo root because the skills CLI only searches root-level skill folders. The dev skills in `.claude/skills` and `.agents/skills` set `metadata.internal: true` so the CLI hides them; any new dev skill needs that flag too, or it gets listed on skills.sh under this repo
- `examples/kitchen-sink-app` — Kitchen sink Angular app running on Lynx (the `npm run demo` target; consumes `@blotch/dolan` UI components)

## Upstream Lynx Sources

These aren't vendored in this repo. Read them on GitHub, or clone one outside the repo when you need to search it.

- [`lynx-family/lynx-stack`](https://github.com/lynx-family/lynx-stack), `packages/react` — **React Lynx** (production-proven reference implementation). Always refer to how React Lynx does things — it's battle-tested and used in production. When unsure about renderer design, element handling, or Lynx API usage, check this reference first.
- [`lynx-family/lynx-website`](https://github.com/lynx-family/lynx-website) — **Lynx official documentation website** ([lynxjs.org](https://lynxjs.org/)). Contains API docs, guides, element/CSS/native API compatibility data, and examples. Reference for understanding Lynx platform capabilities, supported elements, CSS properties, and API status across platforms.
- [`lynx-family/lynx`](https://github.com/lynx-family/lynx) — **Lynx core source code**. The actual C++/JS implementation of the Lynx runtime. Check here to understand how native elements, the dual-thread model, and platform APIs are implemented under the hood.

## Goal

Near-1:1 Angular parity — partial support isn't acceptable. Every Angular API (RouterOutlet, ViewContainerRef.createComponent(), NgComponentOutlet, etc.) should work on Lynx. If something doesn't work, fix the renderer rather than building workarounds.

## Key Patterns

- `bootstrapApplication(App, config)` replaces Angular's browser bootstrap
- `provideRenderer()` + zoneless change detection in app config
- Templates use Lynx elements: `<view>`, `<text>`, not HTML
- Standalone components, signals, `@if`/`@for` control flow, lazy-loaded routes all work

## Code Style

- Always write comments explaining **why** something is done, not just what. Future developers need to understand the reasoning and intent behind decisions.
- Use ES private fields (`#myVar`) instead of the TypeScript `private` keyword. Test private state through the public API. **Exception:** Angular signal props must be public `readonly` (see below).

## Commits, PRs and Comments

- Never add AI attribution to commit messages, PR descriptions or code comments: no `Co-Authored-By` trailer, no "Generated with Claude Code" line, no mention of the AI tool or the company behind it. This overrides any default attribution instructions.
- **Update the public skill (`skills/angular-lynx`) in the same PR as the change it describes.** That means any PR that adds something an app uses (an API, directive, builder option, schematic or CLI flag), changes behavior an app's code or tests can notice, records a new Lynx difference, or makes something the skill says untrue. Before opening the PR, run the `update-angular-lynx-skill` skill with `content`: it checks the branch against the skill and edits the skill on that branch. Releases don't catch the skill up: a release can hold dozens of PRs, and reviewing them all at once is how things got missed.
- **Update the examples' copies of `packages/ui` in the same PR as the change to it.** Every example installs its components and theme with dolan (`src/components/ui`, `src/styles`, tracked in its `dolan.lock.json`), so a PR that changes a component, its spec or the theme runs `npm run dolan:update:force` from the root (it updates every example), formats the changed files from inside each example (`npx oxfmt <file>`), and commits the copies with the change. `git status` should then show only that change. The examples were all brought in step on 2026-11-07, after lagging the registry for weeks because PRs left this out.

## CSS Colors in Lynx

Use Tailwind semantic color utilities (`bg-background`, `text-foreground`, `border-border`, `bg-card`, `text-muted-foreground`, etc.). They work on Lynx and switch with dark mode automatically. The `@blotch/ui` theme stores each color as a complete `rgba()` value (e.g. `--primary: rgba(24, 24, 27, 1)`) and the tailwind plugin (Tailwind 3) or `tailwind.css` (Tailwind 4) references it directly as `var(--primary)`. Examples receive the theme via `dolan`; apps import it from `@blotch/ui/theme`.

Never author raw HSL. Lynx's parser accepts only comma-separated `hsl(240, 5.9%, 10%)`, but Tailwind's shadcn-style `hsl(var(--x) / 1)` resolves to space-separated HSL, which Lynx silently drops (the element renders transparent, no warning). The theme uses `rgba()` values specifically to sidestep this.

**Opacity modifiers on semantic colors work** (`bg-primary/50`, `text-foreground/70`, `border-border/60`). Each opaque theme color has a `-rgb` twin holding its channels comma-separated (`--primary-rgb: 24, 24, 27`). The plugin's `themeColor()` keeps plain classes on `var(--primary)` and turns a modifier into `rgba(var(--primary-rgb), 0.5)`: Lynx substitutes `var()` as text before parsing the color, so the list fills three arguments (verified on iOS, Android and web). When you change a theme color, change its twin too; `packages/ui/src/lib/theme/rgb-channels.test.ts` and `dolan doctor` catch a mismatch. A theme copied before the twins existed still draws plain classes, but not modifiers; that's why the alert keeps its pre-composed `bg-destructive-subtle` rather than `bg-destructive/10`.

Named colors stay safe: `bg-white`, `bg-black`, `bg-gray-*`, `bg-red-*` compile to hex/rgb, and their opacity modifiers (`bg-black/50`) compile to `rgb(0 0 0 / 0.5)`, which Lynx accepts.

**Apps follow the phone's light or dark appearance by themselves.** The runtime gives `page` the `dark` class while the app is drawn dark (`followColorScheme`; `LynxTheme.setColorScheme()` and `provideColorScheme()` override the device), and the theme's `dark.css` holds its dark values under `page.dark`. Icons and charts pick their color table from `LynxTheme.appearance()`. So a screen that uses the theme must work in both: use the semantic classes, and don't hardcode neutrals (`bg-white`, `text-zinc-900`, `border-zinc-200`), which turn into white rows under white text in the dark. A `<text>` with no color class takes `--foreground` (the theme's `view > text` rule), and raised surfaces (cards, sheets, dialogs) are `bg-card`, a tone lighter than `bg-background` in the dark.

| Need                       | Use                                                    |
| -------------------------- | ------------------------------------------------------ |
| Themed color (preferred)   | `bg-background`, `text-foreground`, `bg-card`          |
| Translucent semantic color | opacity modifier (`bg-primary/50`, `border-border/60`) |
| One-off custom color       | `style="background-color: rgba(0, 0, 0, 0.5)"`         |
| Named color (± opacity)    | `bg-white`, `bg-black/50`                              |

## UI sizes (`packages/ui`)

The components are sized for a phone, in `rem`, and the theme makes `1rem` 16px on every platform (`page { font-size: 16px }` in `default.css`; Lynx's own root is 14px).

- **Controls are 48px tall** (`h-12`): a default button, every field, a tab bar's triggers with their track. That's Android's 48dp touch target, which covers iOS's 44pt, and it's why a button lines up beside a field. Small controls are 36px (`h-9`) with a `hit-slop` that brings the target to 48px, and a screen's main action is 56px (`h-14`).
- **Text is `text-base` (16px)** in controls, labels and rows, `text-sm` (14px) for secondary text and `text-xs` for badges. Keep to Tailwind's scale: `cn()` reads a made-up `text-*` name as a color.
- **Corners step from `--radius` (12px):** `rounded-md` small controls, `rounded-lg` controls, `rounded-xl` cards, `rounded-2xl` dialogs and sheets.
- **Pressed states come from touch events**, not CSS: `:active` rules don't apply in these builds. Set a `pressing` signal on `bindtouchstart`/`bindmousedown` and clear it on `bindtouchend`/`bindtouchcancel`/`bindmouseup`/`bindmouseleave`, as `ui-select`'s field does.
- **The platform looks** (glass, frosted, material: navigation bar, toolbar, dock, alert dialog's glass variant) keep their own px metrics, from each platform's spec.

## Angular

- Standalone components only; do NOT set `standalone: true` (it's the default)
- Signals for state; `computed()` for derived state; no `mutate` (use `update`/`set`)
- **Never use legacy Angular decorators** — always use their modern signal-based/metadata replacements. This is enforced by the `no-legacy-decorators` lint rule (`oxlint --fix` auto-migrates). Specifically: `@Input()` → `input()`/`input.required()`, `@Output()` → `output()`, `@ViewChild()` → `viewChild()`/`viewChild.required()`, `@ViewChildren()` → `viewChildren()`, `@ContentChild()` → `contentChild()`/`contentChild.required()`, `@ContentChildren()` → `contentChildren()`, `@HostBinding()`/`@HostListener()` → `host` metadata property.
- Angular signal props (`input`, `output`, `viewChild`, `viewChildren`, `contentChild`, `contentChildren`, `model`) must be public `readonly` — no ES private (`#`) or TypeScript `private`/`protected`
- Don't set `changeDetection: ChangeDetectionStrategy.OnPush`: it's the default since Angular 22. The `no-redundant-on-push` lint rule flags it (`oxlint --fix` removes it)
- `inject()` instead of constructor injection
- `providedIn: 'root'` for singleton services
- Host bindings in `host` object, not `@HostBinding`/`@HostListener`
- Native control flow (`@if`, `@for`, `@switch`), not `*ngIf`/`*ngFor`/`*ngSwitch`
- `NgOptimizedImage` for static images (not for inline base64)
- Reactive forms over template-driven; `class`/`style` bindings over `ngClass`/`ngStyle`
- Lazy loading for feature routes
- `Resource` values accessed via `.value()`

## Testing

- **Test files use `.test.ts`, never `.spec.ts`.** The whole repo standardized on `.test.ts` (the modern Vitest/Node convention). Vitest `include` globs and tsconfig excludes expect `.test.ts`. When creating a new test file, name it `<name>.test.ts` — never `<name>.spec.ts`. (In users' apps, `ng test` runs both: the `component` schematic emits a `.test.ts` that renders on Lynx when the app has the testing library, and keeps Angular's `.spec.ts` otherwise.)

- **Apps run tests with `ng test`** (`@blotch/angular-lynx-build:unit-test`, wrapping Angular's `@angular/build:unit-test`). It compiles tests ahead of time and checks templates strictly, so a component using Lynx elements must import `LYNX_ELEMENTS` (the app build alone would let it pass, and only warns about NG8001/NG8002 such as a component left out of `imports`; see the `elementChecks` build option). Angular's runner shares one module graph across test files: don't `vi.mock('@angular/core')` or relative imports. `examples/kitchen-sink-app` runs its tests this way, and so does `packages/ui`, since dolan copies its specs into apps (each component's own specs must cover it 100% there; see the `ui-component` skill). The other packages run theirs with plain Vitest.

- **End-to-end tests:** `npm run e2e` installs the packed packages into a fresh app the way a user does. Run it after changing schematics, the scaffolder, package.json `files`/`exports`, or anything in the build plugin: unit tests run against source and can't see packaging bugs.

## Schematics (`ng add` / `ng generate`)

The runtime package ships an Angular schematics collection (`packages/runtime/schematics/collection.json`). These are the primary developer onboarding paths:

- **`ng add @blotch/angular-lynx`** — transforms an existing `ng new` project into a Lynx-native app: rewrites `main.ts`, `app.config.ts`, `app.ts`; points `build` / `serve` / `test` / `extract-i18n` at the AngularLynx builders (keeping `ng new`'s options, resizing its `initial` budget for a Lynx bundle); puts `@blotch/angular-lynx` first in `cli.schematicCollections`; git-ignores `.dev-logs` (`LynxLogger`'s output); in a pnpm app, denies the install scripts of Angular's build tools in `pnpm-workspace.yaml`'s `allowBuilds` (pnpm 11+ fails `pnpm add` while they're undecided); installs only `@blotch/angular-lynx-build`; and optionally installs Tailwind (`--tailwind=false` to skip): Tailwind 4 by default, as Angular CLI sets it up (`.postcssrc.json`), or the project's existing Tailwind 3 (`--tailwind-version` to choose). It writes no `lynx.config.ts`: angular.json holds the build config
- **`ng generate component <name>`** (or `ng generate @blotch/angular-lynx:component`, alias `c`) — runs Angular's own component schematic (every option, angular.json's `@schematics/angular:component` defaults), then turns the `<p>` template into Lynx elements, imports `LYNX_ELEMENTS`, and, if the app has the testing library, swaps Angular's TestBed `.spec.ts` for a `.test.ts` using `render()`. Its schema mirrors Angular's without defaults (a test in `schematics/component/schema.test.ts` keeps it in step). Other `ng generate` schematics come from Angular
- **`ng generate @blotch/angular-lynx:add-tailwind`** — the same Tailwind setup on its own: Tailwind 4 (`.postcssrc.json` running `@tailwindcss/postcss`, and Tailwind's imports without Preflight in `styles.css`), or Tailwind 3 (`tailwind.config.ts` with `@lynx-js/tailwind-preset`)
- **`ng generate @blotch/angular-lynx:add-testing`** — installs `@blotch/angular-lynx-testing-library` and points the `test` target at the unit-test builder, which loads the library's setup itself (no `vitest.config.ts` or setup file)
- **`ng generate @blotch/angular-lynx:add-i18n`** — adds `@angular/localize`, configures `angular.json` i18n (with an `extract-i18n` target that writes JSON for `loadTranslations()`), and injects `provideLocale()` into app config
- **`ng update @blotch/angular-lynx`** — updates every package of the group together; migrations for breaking changes go in `packages/runtime/schematics/migrations.json` (its `ng-update.migrations`)

## Build & Run

```sh
npm install && npm run build   # Build the packages (not the examples or the website)
npm run demo                   # Start demo dev server (ng serve)
npm run build:examples         # Build every example, 4 at a time with 2 Angular workers each
npm run build:all              # The packages and the website, which builds every example the same way
npm run clean:caches           # Drop turbo cache entries older than two weeks, and npm cache blobs nothing refers to
```

`npm run build` leaves out the ~100 examples and the website on purpose. Each example is a full rspeedy build (Lynx and web), and turbo's default of 10 at once, each using every core, slows a laptop to a crawl; CI caps them the same way because they ran out of memory there too. `npm run demo` and `npm test` build what they need themselves. Neither turbo nor npm ever shrinks its cache, and the E2E tests' Verdaccio makes npm's grow by about a gigabyte per install through it, so a Claude Code session start runs `npm run clean:caches` quietly (the SessionStart hook in `.claude/settings.json`); run it yourself after a long stretch of builds outside Claude Code.

## Debugging

The demo runs on-device (iPhone) — there is no browser console. To debug, render logs on screen using `<text>` elements instead of `console.log`.

## Lynx vs Web Differences

When you discover that Lynx behaves differently from the web platform in a non-obvious way, **add it to `investigations/lynx-vs-web-differences.md`**. This file is the canonical reference for Lynx gotchas encountered during development.
