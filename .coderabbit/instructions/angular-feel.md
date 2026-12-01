---
id: angular-feel
name: Angular first
# Everything an app developer writes, configures, reads or runs. CI, the
# release tooling and the E2E harness are left out: no app developer meets
# them.
paths:
  - 'packages/runtime/**'
  - 'packages/testing-library/**'
  - 'packages/build/**'
  - 'packages/native/**'
  - 'packages/rsbuild-plugin-angular-lynx/**'
  - 'packages/create-angular-lynx/**'
  - 'packages/ui/**'
  - 'packages/dolan/**'
  - 'packages/website/docs/**'
  - 'examples/**'
  - 'skills/angular-lynx/**'
---

# Top priority: does this feel like Angular?

AngularLynx is for people who already know Angular. They should be able to guess our API from
Angular's, use Angular's own APIs the way they do on the web, and learn as little that's new as
possible. Check every change for this before anything else. A departure from Angular is a real
problem, not a style nit: report it even under the `chill` profile, at the severity you'd give a
bug.

Judge what an app developer meets: the APIs and how they behave, template syntax, error messages,
`angular.json` options, schematics, `ng` commands, the docs, the examples and the public skill.
Renderer and build internals that an app never sees are out of scope for this guide.

## Compare with Angular, not with memory

Read the official docs for the Angular version in `package-lock.json`
(`packages["node_modules/@angular/core"].version`): angular.dev's guides, its API reference
(`https://angular.dev/api/<package>/<Symbol>`) and its style guide. Link the page in your comment,
so the author can check it. Angular's conventions change between majors, so what was idiomatic two
versions ago may not be now.

## What feels like Angular

- **Angular's own API works.** If the change adds an AngularLynx API for something Angular, the
  CDK or the router already does (`Location`, `ErrorHandler`, `HttpClient`, forms, animations,
  `Clipboard`, `Overlay`, `BreakpointObserver`...), the fix is to make Angular's work on Lynx, and
  keep ours only if it adds what Angular's can't.
- **Angular's names.** The same word for the same concept. `provideX()` for providers and `withX()`
  for their features, `injectX()` for helpers that call `inject()`, `SCREAMING_CASE` injection
  tokens, `xGuard`, `xResolver` and `xInterceptor` functions, no `on` prefix on outputs,
  camelCase attribute selectors and kebab-case element selectors. A `Lynx` prefix on our
  implementation of an Angular abstraction (`LynxErrorHandler`) is fine, because apps inject
  Angular's token, not our class.
- **Angular's shapes.** Standalone only: AngularLynx ships no NgModule of its own, and an app
  declares none. Importing one of Angular's own modules into a standalone component's `imports`
  (`ReactiveFormsModule`, `FormsModule`) is what angular.dev teaches, so that's fine. A provider
  function for app-wide setup returns `EnvironmentProviders` (`makeEnvironmentProviders()`), as
  `provideRouter()` and `provideHttpClient()` do, so it can't land in a component's `providers` by
  mistake (NG0207). One that also works in a component's `providers` returns `Provider[]`, as
  `provideSignalFormsConfig()` does. Services are reached with `inject()`. One that the whole app
  shares is `providedIn: 'root'`; one meant for a component is in the component's `providers`, so it
  lives and dies with it, as Angular's DI guide shows, and one for a part of the app can be in its
  route's `providers`. State that a service or directive exposes is a read-only signal
  (`asReadonly()`), so callers can't set it, and derived state is `computed()`. A component's own
  state is a writable `signal()`, which a `model()` input can bind to two-way. A stream of events is
  an `Observable` or an `output()`, a one-off async result a `Promise` or a `resource()`, wherever
  Angular uses one. Inputs are `input()`, `input.required()` or `model()`, with `booleanAttribute`
  and `numberAttribute` where Angular's own directives use them, so `<x disabled>` works. Options
  are an object with Angular's option names where the meaning is the same. A function that needs an
  injection context takes `{ injector }`, as `toSignal()` and `effect()` do.
- **Angular's lifecycle.** Cleanup follows `DestroyRef`: a subscription made in a component ends
  with it, or hands back something with `unsubscribe()`, never a separate `unsubscribe(id)` call.
  Errors go to `ErrorHandler`, and an error a developer causes says what to do, as Angular's
  `NG0xxx` errors do. Defaults, timing (before or after change detection) and what happens on
  destroy match the counterpart's documented contract, not just its signature.
- **Angular's templates.** `[prop]`, `(event)`, `[(model)]`, `@if`, `@for`, `host` bindings. Our
  directives work beside Angular's on the same element (`routerLink`, `formControl`,
  `RouterLinkActive`). Where the web's name works on Lynx, such as `(click)`, the docs and the
  examples lead with it.
- **Angular's tooling.** `ng` commands behave as they do in a web app. Builders take
  `@angular/build`'s option names and defaults, schematics `@schematics/angular`'s. An app is
  configured in `angular.json`, with a list of things as an array of objects (like `assets` and
  `budgets`), never in a new file of our own format that `ng new` and `ng add` don't make. A
  package describes itself in its `package.json`. What works with `TestBed` and `ComponentFixture`
  on the web works under `ng test`.
- **The router drives navigation.** Where Angular expresses something through the router (routes,
  `routerLink`, outlets, guards), ours does too, rather than through a component's methods an app
  calls by hand.
- **Modern Angular everywhere.** Docs, examples, specs and the public skill use signals, `inject()`,
  `@if`/`@for`, standalone components and zoneless change detection. Flag code a reader would copy
  that angular.dev recommends against for new code, or that the root `CLAUDE.md` rules out: an
  NgModule the code declares, constructor injection, `*ngIf`/`*ngFor`, and `@Input()`, `@Output()`
  and the other decorators that signal APIs replace. Angular still supports these, so naming one to
  explain a migration or a difference is fine.

## When differing is right

Lynx isn't a browser, so some differences are justified. A good reason is one of these:

- Lynx lacks what Angular's contract needs: a DOM, `document`, a URL bar, HTML parsing, a CSS
  feature.
- Following Angular would make the API promise something we can't keep on iOS or Android.
- The native platforms require it: permissions, the app lifecycle, the back gesture, App Store
  rules.
- A cost measured on a device, with the numbers written down in a PR, an issue or the benchmarks
  page.

These aren't good reasons:

- It was easier to build that way, or "it works".
- React Lynx or Lynx names it that way. React Lynx is the reference for how a renderer drives
  Lynx, not for what an Angular API looks like.
- It's always been that way, or an older Angular did it.
- Another tool keeps its settings in its own file. Only its key names carry over, into
  `angular.json`.

A justified difference still has to be written down for the developer who hits it. The website
says what Angular does, what AngularLynx does instead, why, and what to write: on the API's own
page under `packages/website/docs/api`, and in `packages/website/docs/guide/coming-from-web.mdx`
when ported web code would hit it. Flag a new difference that the change doesn't document.

Device features Angular has nothing for (haptics, NFC, Bluetooth) are fine. Hold them to Angular's
general conventions above.

`packages/ui` follows shadcn's component names and variants on purpose. Hold it to Angular in how
a component is used: signal inputs and `model()`, Angular's own form APIs (signal forms'
`FormValueControl` and `FormCheckboxControl`) so a field binds as it does on the web, content
projection and `host` bindings.

## Breaking changes

A breaking change that brings an API closer to Angular is welcome: don't argue against one for
compatibility's sake. Breaking an API that matches Angular, to move it away, needs one of the good
reasons above.
