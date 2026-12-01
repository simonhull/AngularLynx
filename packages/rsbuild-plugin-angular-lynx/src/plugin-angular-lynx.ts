import type { RsbuildPlugin } from '@lynx-js/rspeedy';
import { ANGULAR_CLI_CONTEXT_PLUGIN_NAME } from './angular-cli-context.js';
import { applyAngularRules } from './angular.js';
import { applyAttributeSelectors } from './attribute-selectors.js';
import { createBackgroundEntries } from './background-entry.js';
import { applyBackgroundMinify } from './background-minify.js';
import { applyColorScheme } from './color-scheme.js';
import { applyCSS } from './css.js';
import { applyDisplay } from './display.js';
import { applyEntry } from './entry.js';
import { applyGenerator } from './generator.js';
import { applyLayers } from './layers.js';
import { applyMangleExports } from './mangle-exports.js';
import {
  applyNativeFeatures,
  createNativeFeaturesCollector,
} from './native-features.js';
import { applyNestedCalc } from './nested-calc.js';
import { applyResolve } from './resolve.js';
import { applySafeArea } from './safe-area.js';
import { applyTextScale } from './text-scale.js';
import { applyDevLogger } from './logger/dev-logger.js';
import { applySplitChunksRule } from './split-chunks.js';
import { applyStrictEsm } from './strict-esm.js';
import { applyTailwind } from './tailwind.js';
import { applyTextInheritance } from './text-inheritance.js';
import { applyTypeSelectors } from './type-selectors.js';
import { applyUnicodePropertyRegex } from './unicode-property-regex.js';
import { applyWebPreviewIsolation } from './web-preview-isolation.js';
import { applyWebPreviewReload } from './web-preview-reload.js';
import {
  deprecatedOptionsIn,
  normalizeOptions,
  type PluginAngularLynxOptions,
} from './utils/options.js';

export const pluginAngularLynx = (
  options?: PluginAngularLynxOptions,
): RsbuildPlugin => {
  return {
    name: 'lynx:angular',
    // The Angular CLI context plugin is only there under `ng build` /
    // `ng serve`; Rsbuild ignores a `pre` entry that isn't registered.
    pre: ['lynx:rsbuild:plugin-api', ANGULAR_CLI_CONTEXT_PLUGIN_NAME],
    setup: async (api) => {
      for (const name of deprecatedOptionsIn(options)) {
        api.logger.warn(
          `pluginAngularLynx(): the \`${name}\` option has no effect and will be removed in a future release. Remove it from your config.`,
        );
      }
      const normalizedOptions = normalizeOptions(options);
      // Shared by entry.ts, which points each background entry at a generated
      // file, and angular.ts, which writes the files after each Angular compile.
      const backgroundEntries = createBackgroundEntries({
        rootPath: api.context.rootPath,
      });
      applyCSS(api, normalizedOptions);
      applyTailwind(api);
      // Turns `prefers-color-scheme` queries, which Tailwind's `dark:`
      // writes, into rules under `page.dark` (see color-scheme.ts). After
      // applyTailwind, so it runs after Tailwind 4's lowering at OnceExit,
      // which moves the queries Tailwind nests in rules to the top level.
      applyColorScheme(api);
      // Turns attribute selectors into classes the runtime gives elements
      // (see attribute-selectors.ts). After applyTailwind, so it sees the
      // rules of Tailwind's data-* and aria-* variants as Tailwind 4's
      // lowering leaves them, and before applyTypeSelectors, which leaves
      // alone the `page` it makes of `:root` and `html`.
      applyAttributeSelectors(api);
      // After Tailwind, so it also sees the rules Tailwind writes.
      applyTypeSelectors(api);
      // Its PostCSS plugin visits declarations, which PostCSS does after
      // Tailwind writes them and before Tailwind 4's lowering at OnceExit,
      // wherever the plugin is in the list (see display.ts).
      applyDisplay(api);
      // The same: each env(safe-area-inset-*) reads the inset a generated
      // app's shell sends (see safe-area.ts).
      applySafeArea(api);
      // The same: the page's px font size becomes sp, which follows the
      // phone's text size, in the native bundle (see text-scale.ts).
      applyTextScale(api);
      // Writes each calc() nested in another as parentheses, which Lynx reads
      // (see nested-calc.ts). After applyTailwind, so it runs after Tailwind
      // 4's lowering at OnceExit.
      applyNestedCalc(api);
      // Copies each inheritable text style to a variable the HTML text tags
      // read (see text-inheritance.ts). After applyTailwind, so it runs after
      // Tailwind 4's lowering at OnceExit.
      applyTextInheritance(api);
      // The app's entry modules, which entry.ts finds and the Angular
      // transform makes take hot updates (see hot-updates.ts).
      const appEntries = new Set<string>();
      applyEntry(api, normalizedOptions, backgroundEntries, appEntries);
      applyLayers(api);
      applyResolve(api);
      applyStrictEsm(api);
      applyUnicodePropertyRegex(api);
      // applyAngularRules reads angular.json asynchronously and only then
      // registers its hooks (including the modifyRsbuildConfig that adds
      // polyfills, $localize init and global styles to `source.preEntry`).
      // Rsbuild awaits an async `setup` before applying modifyRsbuildConfig, so
      // the promise must be awaited — otherwise the hooks register too late and
      // are silently skipped. Rsbuild 1 happened to win this race; Rsbuild 2
      // (rspeedy 0.15+) does not, which dropped every global stylesheet.
      // It is started here and awaited last so the synchronous registrations
      // below keep their existing order.
      // Which of the shells' optional native code the app needs, from what
      // its main-thread modules name (see native-features.ts): angular.ts's
      // transform reports each module, and the lynx environment writes the
      // file ng build --platform reads.
      const nativeFeatures = createNativeFeaturesCollector();
      applyNativeFeatures(api, nativeFeatures);
      const angularRules = applyAngularRules(
        api,
        normalizedOptions,
        backgroundEntries,
        appEntries,
        nativeFeatures,
      );
      applyGenerator(api);
      applySplitChunksRule(api, normalizedOptions);
      // One-character export names, for the getters between the modules
      // rspack couldn't concatenate (see mangle-exports.ts).
      applyMangleExports(api);
      // More minifier passes for the background scripts, which use little of
      // what they hold (see background-minify.ts).
      applyBackgroundMinify(api);
      applyDevLogger(api);
      applyWebPreviewIsolation(api);
      // Reloads the web preview after each rebuild, which can't take hot
      // updates (see web-preview-reload.ts).
      applyWebPreviewReload(api);
      await angularRules;
    },
  };
};
