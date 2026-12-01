---
id: feels-like-angular
name: Feels like Angular
# `warning` makes a failure a neutral (gray) GitHub check: it shows on the PR
# without blocking the merge, because some differences from Angular are
# right and the check can't always tell. `error` would make it a failure.
mode: warning
report: platform
# The same paths as the angular-feel instruction: what an app developer meets.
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

Decide whether a developer who knows Angular would find this pull request's changes familiar.
Compare with the official Angular docs (angular.dev's guides, API reference and style guide) for
the Angular version in `package-lock.json`, not with memory.

Judge only what an app developer meets: public exports (`packages/runtime/src/public-api.ts`,
`packages/testing-library/src/index.ts`), element directives and their inputs and events, behavior
an app can notice, error messages, `angular.json` builder options
(`packages/build/builders/*/schema.json`), schematics (`packages/runtime/schematics`), the
scaffolder, `packages/ui`'s component APIs, the docs (`packages/website/docs`), the examples and
the public skill (`skills/angular-lynx`). If the change touches none of these (renderer or build
internals with no behavior an app can notice, tests of internals), pass and say it's out of scope.

Fail if any of these is true:

1. It adds an AngularLynx API for something Angular's own API (core, common, router, forms,
   animations, the CDK) does, where making Angular's work on Lynx would do.
2. A new or changed public API differs from its Angular counterpart without a good reason: in its
   name, its naming pattern (`provideX()`/`withX()`/`injectX()`, `SCREAMING_CASE` tokens, no `on`
   prefix on outputs), its shape (an NgModule of ours instead of a provider function, a callback
   where Angular uses a signal, an `Observable` or a `Promise`, cleanup that doesn't follow
   `DestroyRef`), or its option names and defaults. A `Lynx` prefix on our implementation of an
   Angular abstraction is fine when apps inject Angular's token.
3. Its behavior departs from the counterpart's documented contract without a good reason:
   defaults, timing relative to change detection, what happens on destroy, where errors go.
4. It needs configuration outside `angular.json`: a file the app must write that `ng new` and
   `ng add` don't make, or a builder or schematic option named differently from `@angular/build`'s
   or `@schematics/angular`'s for the same meaning.
5. It adds or changes a difference from Angular, even a justified one, that the website doesn't
   explain: what Angular does, what AngularLynx does instead, why, and what to write. That belongs
   on the API's page under `packages/website/docs/api`, and in
   `packages/website/docs/guide/coming-from-web.mdx` when ported web code would hit it.
6. A doc, example, spec or the public skill teaches code that angular.dev recommends against for new
   code, or that the root `CLAUDE.md` rules out (declaring an NgModule, constructor injection,
   `*ngIf`/`*ngFor`, `@Input()`/`@Output()` and the other decorators that signal APIs replace,
   zone-based change detection), or a Lynx-only way where an Angular way works, such as `(bindtap)`
   where `(click)` does. Naming one of these to explain a migration or a difference is fine, and so
   is importing one of Angular's own modules (`ReactiveFormsModule`) into a standalone component's
   `imports`.

A good reason is one of: Lynx lacks what Angular's contract needs (a DOM, `document`, a URL bar,
HTML parsing, a CSS feature); following Angular would make the API promise what iOS or Android
can't keep; the native platform requires it (permissions, the app lifecycle, the back gesture, App
Store rules); or a cost measured on a device, with the numbers written down. "It was easier",
"React Lynx or Lynx does it that way", "it's always been that way" and "an older Angular did it"
are not good reasons. A reason counts only if it's written in the change: in the code's comments,
the docs or the pull request's description.

Otherwise pass. A device feature Angular has nothing for (haptics, NFC) passes when it follows
Angular's general conventions. `packages/ui` follows shadcn's component names and variants on
purpose; judge how a component is used, not what it's called.

For each failure, name the file and line, the Angular counterpart with its angular.dev link, what
an Angular developer would get wrong, and the fix.
