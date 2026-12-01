# @blotch/angular-lynx-build

The Angular CLI builders for [AngularLynx](https://github.com/Blotch-Smart-Frames/AngularLynx): `ng build`, `ng serve`, `ng test` and `ng extract-i18n` for Lynx, and `ng build --platform ios|android|all` for native apps.

```bash
ng add @blotch/angular-lynx   # installs this package and sets up angular.json
```

It is the only build dependency an AngularLynx app needs, as `@angular/build` is for a web app: it brings rspeedy, the rsbuild plugin that compiles Angular, the QR code plugin and the native app builder with it.

## Builders

```jsonc
// angular.json, as `ng add` writes it
"build": {
  "builder": "@blotch/angular-lynx-build:application",
  "options": { "browser": "src/main.ts", "tsConfig": "tsconfig.app.json" /* ... */ },
  "configurations": {
    "production": { "budgets": [/* ... */], "outputHashing": "all" },
    "development": { "optimization": false, "extractLicenses": false, "sourceMap": true }
  },
  "defaultConfiguration": "production"
},
"serve": {
  "builder": "@blotch/angular-lynx-build:dev-server",
  "configurations": {
    "production": { "buildTarget": "my-app:build:production" },
    "development": { "buildTarget": "my-app:build:development" }
  },
  "defaultConfiguration": "development"
},
"test": {
  "builder": "@blotch/angular-lynx-build:unit-test"
},
"extract-i18n": {
  "builder": "@blotch/angular-lynx-build:extract-i18n"
}
```

| Builder        | Command                   | What it does                                                                                                             |
| -------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `application`  | `ng build`                | Builds the Lynx bundle (and the web preview bundle) into `dist/` with [rspeedy](https://lynxjs.org/rspeedy/)             |
|                | `ng build --watch`        | Rebuilds the bundle whenever a file changes                                                                              |
|                | `ng build --platform ios` | Then builds the iOS app (`--platform android` or `all` for the others) into `dist/<platform>/`                           |
|                | `... --run`               | Then installs the app on a simulator, emulator or phone and opens it (`--device` to choose one, including a real iPhone) |
| `dev-server`   | `ng serve`                | Runs rspeedy's dev server for Lynx Explorer and the web preview, and prints the QR code Lynx Explorer scans              |
|                | `... --platform ios`      | Then builds the app's development build, which loads from the dev server, and opens it (`--device` to choose where)      |
| `unit-test`    | `ng test`                 | Runs the unit tests with Angular's own unit-test builder (Vitest), set up for Lynx                                       |
| `extract-i18n` | `ng extract-i18n`         | Extracts the i18n messages with Angular's own extract-i18n builder, set up for Lynx                                      |

They behave like Angular's own builders:

- **Configurations and overrides apply.** The build target's options reach the compiler as Angular CLI resolved them, so `ng build -c development` and flags like `--optimization=false` work.
- **`optimization` decides between a production and a development build.** There is no `mode` option: as in Angular, a build that optimizes scripts is a production build, and one that doesn't is a development build with dev mode on. `ng build -c development` is a development build, and `ng serve -c production` serves a production one.
- **`ng build`'s bundles ask for their assets where they're deployed, whatever `optimization` is.** Each environment's images and lazy bundles take its `output.assetPrefix` (`/` by default), as in a production build. Rspeedy points a development build's at the dev server (`dev.assetPrefix`), but no server runs for `ng build`, and a native app carries its images inside it, so the builder sets each environment's `dev.assetPrefix` to its output prefix. Only `ng serve` asks the dev server.
- **`ng serve` builds its `buildTarget`**, by default the build target's `development` configuration. `--port` / `--host` override `server` in lynx.config.ts.
- **`ng serve --platform ios|android` runs the real app.** It builds a development build of the app from the build target's native options (Xcode's Debug configuration, Android's debug build type), installs it where `ng build --run` would, and passes it the dev server's URL at launch: a launch argument on iOS, an intent extra on Android, which also gets `adb reverse` so the app reaches the server at `localhost`. The shell then loads every bundle and asset from the dev server, and answers rspeedy's live reload client, which Lynx Explorer runs through Lynx DevTool, with its own `LynxWebSocketModule` and `LynxDevToolSetModule` (`Page.reload`). The native build is kept in Angular's cache (`lynx-native/<platform>-dev`) and skipped when the native inputs haven't changed. Release builds compile none of it.
- **Budgets are enforced.** The `budgets` in the build target are checked against the Lynx bundle and the component stylesheets, with Angular's messages; `ng add` sizes the `initial` budget for a Lynx bundle. See the plugin's [README](../rsbuild-plugin-angular-lynx/README.md#budgets).
- **`intl` adds the `Intl` APIs Lynx lacks.** `"intl": ["NumberFormat", "Collator"]` puts them in the Lynx bundle, with data for `i18n.sourceLocale` and `i18n.locales`; the web preview uses the browser's. The build warns about code that uses one it doesn't list (`"intlChecks": "error"` or `"off"` to change that). See the plugin's [README](../rsbuild-plugin-angular-lynx/README.md#intl).
- **`--watch` rebuilds only the bundle.** It can't be combined with `--platform`: use `ng serve` while developing, and `ng build --platform` for the app.
- **`baseHref` prefixes the web bundle's asset URLs.** Lynx for Web resolves a bundle's images against the page that shows the bundle, not against the bundle, so a web bundle served under a path (`/shop/`) needs `ng build --base-href=/shop/`, which sets rspeedy's `output.assetPrefix` for the `web` environment. The Lynx bundle resolves its assets against itself and is left alone.

The options are in [`builders/application/schema.json`](builders/application/schema.json), [`builders/dev-server/schema.json`](builders/dev-server/schema.json), [`builders/unit-test/schema.json`](builders/unit-test/schema.json) and [`builders/extract-i18n/schema.json`](builders/extract-i18n/schema.json).

## ng test

The `unit-test` builder is Angular's `@angular/build:unit-test`, set up for Lynx. Its options are Angular's (`include`, `watch`, `coverage`, `setupFiles`, `providersFile`, ...): its schema is a copy of Angular's, and a test keeps the two in step. It finds `*.spec.ts` and `*.test.ts` files, and the tests compile ahead of time, like the app. On top of Angular's setup it:

- defines the compile-time flags the AngularLynx runtime reads (`__DEV__`, `__MAIN_THREAD__`, ...), through a polyfill (`@blotch/angular-lynx-build/unit-test/lynx-globals`) that loads before anything else;
- loads `@blotch/angular-lynx-testing-library`'s setup when the project has the library, so its `render()` works with no setup file or Vitest config in the app;
- loads both after the polyfills the tests take: the build target's, or the test target's own `polyfills` (an option Angular 22.3 added), which replace them. Both stay package imports that Vitest loads from `node_modules`, even when a local polyfill file (`src/polyfills.ts`) makes Angular bundle the rest;
- hands Angular the build target as an Angular one, with only the options both builders share, so Angular neither warns about an unknown builder nor rejects the Lynx-only options;
- loads imported images, fonts and media as file URLs, as rspeedy does in the app.

One option is AngularLynx's own: **`strictGlobals`** (off by default). On, a last polyfill (`@blotch/angular-lynx-build/unit-test/strict-globals`) gives the app's own code, and the packages its `package.json` lists in `dependencies`, only the globals Lynx's main thread has, from the runtime's list (`@blotch/angular-lynx/main-thread-globals-list`, the one `main-thread-globals.d.ts` is held to). A global the main thread lacks reads as `undefined`, and a failed test names each one its code read, and where. It tells the app's code by the source file of the code reading the global, through the source maps Vitest installs, so Angular, AngularLynx, Vitest, jsdom, Testing Library and the specs keep jsdom's globals. It needs Vitest in Node, so it refuses `runner: "karma"` and `browsers`. See [Strict globals](https://angularlynx.js.org/guide/testing/#strict-globals).

Two things work as in any Angular app, and differ from a plain Vitest setup:

- **Templates are checked strictly.** A component that uses Lynx elements imports `LYNX_ELEMENTS`, as the Angular Language Service already requires (generated components do). The app build is laxer, which Angular's test build has no hook for: in a component that doesn't import `LYNX_ELEMENTS`, it accepts Lynx's elements and the attributes `LYNX_ELEMENTS` declares, untyped, and the Lynx attributes of the HTML tags the runtime renders as Lynx elements (`<div [accessibility-label]>`). It reports Angular's other unknown-element and unknown-property errors (NG8001, NG8002), such as a component left out of `imports` or a mistyped input, as warnings by default (the `elementChecks` build option).
- **Test code is type-checked**, and test files share one module graph (Angular's runner isn't isolated by default). `vi.mock` of a relative import isn't supported, and mocking `@angular/core` would leak into other test files.

## ng extract-i18n

The `extract-i18n` builder is Angular's `@angular/build:extract-i18n`, set up for Lynx. Its options are Angular's (`format`, `outputPath`, `outFile`, ...), and, as for `ng test`, its schema is a copy of Angular's that a test keeps in step. Angular CLI picks an extractor by itself only for a project built with one of Angular's builders, so an AngularLynx app needs the target: `ng add` writes it, and `add-i18n` makes it write JSON to `src/locale`, which `loadTranslations()` takes.

Angular's extractor compiles the app with Angular's application builder. As in `ng test`, it gets the build target as an Angular one, and imported images, fonts and media load as file URLs: without a loader for them, Angular's build stops at the first imported image. Without `@angular/localize`, it says to run `add-i18n` rather than Angular's `ng add @angular/localize`, which only sets up Angular's own builders.

## lynx.config.ts

An app doesn't need one. Without it, `ng build` and `ng serve` take what rspeedy needs from angular.json and the defaults an AngularLynx app wants:

- `source.entry` is the build target's `browser` option;
- the environments are `lynx` (the native bundle) and `web` (the browser preview);
- `ng serve` adds the QR code plugin, in full screen.

Add a lynx.config.ts to change any of these or set anything else rspeedy supports; each default only applies where it doesn't set its own. The builders add [`@blotch/rsbuild-plugin-angular-lynx`](../rsbuild-plugin-angular-lynx), which compiles Angular, either way. List the plugin yourself only to pass it options. Import it and `defineConfig` from this package, which depends on both:

```ts
import { defineConfig, pluginAngularLynx } from '@blotch/angular-lynx-build';

export default defineConfig({
  plugins: [pluginAngularLynx({ enableSSR: true })],
});
```

For the types of what the bundler handles (asset and CSS module imports, `import.meta.env`), reference them from here too, as `ng add` does in `src/rspeedy-env.d.ts`:

```ts
/// <reference types="@blotch/angular-lynx-build/client" />
```

## How it's put together

This package is the Angular CLI layer. The work happens in its dependencies:

- **[`@blotch/rsbuild-plugin-angular-lynx`](../rsbuild-plugin-angular-lynx)** compiles Angular inside rspeedy. It also works on its own, for projects that run rspeedy directly.
- **[`@blotch/angular-lynx-native`](../native)** turns the Lynx bundle into iOS and Android apps.
- **[rspeedy](https://lynxjs.org/rspeedy/)** and its QR code plugin. The builders always run the versions they were released and tested with, so an app doesn't install them.

`ng test` and `ng extract-i18n` run Angular's builders from the project's own `@angular/build`, which `ng new` installs: it must match the project's Angular version.
