import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as OptionsModule from './utils/options.js';

vi.mock('./angular.js', () => ({ applyAngularRules: vi.fn() }));
vi.mock('./attribute-selectors.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  applyAttributeSelectors: vi.fn(),
}));
vi.mock('./background-entry.js', () => ({
  createBackgroundEntries: vi.fn(() => ({ _backgroundEntries: true })),
}));
vi.mock('./background-minify.js', () => ({ applyBackgroundMinify: vi.fn() }));
vi.mock('./color-scheme.js', () => ({ applyColorScheme: vi.fn() }));
vi.mock('./css.js', () => ({ applyCSS: vi.fn() }));
vi.mock('./display.js', () => ({ applyDisplay: vi.fn() }));
vi.mock('./entry.js', () => ({ applyEntry: vi.fn() }));
vi.mock('./generator.js', () => ({ applyGenerator: vi.fn() }));
vi.mock('./layers.js', () => ({ applyLayers: vi.fn() }));
vi.mock('./mangle-exports.js', () => ({ applyMangleExports: vi.fn() }));
vi.mock('./native-features.js', () => ({
  applyNativeFeatures: vi.fn(),
  createNativeFeaturesCollector: vi.fn(() => ({ _nativeFeatures: true })),
}));
vi.mock('./nested-calc.js', () => ({ applyNestedCalc: vi.fn() }));
vi.mock('./resolve.js', () => ({ applyResolve: vi.fn() }));
vi.mock('./safe-area.js', () => ({ applySafeArea: vi.fn() }));
vi.mock('./text-inheritance.js', () => ({ applyTextInheritance: vi.fn() }));
vi.mock('./text-scale.js', () => ({ applyTextScale: vi.fn() }));
vi.mock('./logger/dev-logger.js', () => ({ applyDevLogger: vi.fn() }));
vi.mock('./split-chunks.js', () => ({ applySplitChunksRule: vi.fn() }));
vi.mock('./strict-esm.js', () => ({ applyStrictEsm: vi.fn() }));
vi.mock('./tailwind.js', () => ({ applyTailwind: vi.fn() }));
vi.mock('./type-selectors.js', () => ({ applyTypeSelectors: vi.fn() }));
vi.mock('./unicode-property-regex.js', () => ({
  applyUnicodePropertyRegex: vi.fn(),
}));
vi.mock('./web-preview-isolation.js', () => ({
  applyWebPreviewIsolation: vi.fn(),
}));
vi.mock('./web-preview-reload.js', () => ({
  applyWebPreviewReload: vi.fn(),
}));
vi.mock('./utils/options.js', async (importOriginal) => ({
  deprecatedOptionsIn: (await importOriginal<typeof OptionsModule>())
    .deprecatedOptionsIn,
  normalizeOptions: vi.fn((opts) => ({ _normalized: true, ...opts })),
}));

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
import { applyNativeFeatures } from './native-features.js';
import { applyNestedCalc } from './nested-calc.js';
import { applyResolve } from './resolve.js';
import { applySafeArea } from './safe-area.js';
import { applyTextScale } from './text-scale.js';
import { applyTextInheritance } from './text-inheritance.js';
import { applyDevLogger } from './logger/dev-logger.js';
import { applySplitChunksRule } from './split-chunks.js';
import { applyStrictEsm } from './strict-esm.js';
import { applyTailwind } from './tailwind.js';
import { applyTypeSelectors } from './type-selectors.js';
import { applyUnicodePropertyRegex } from './unicode-property-regex.js';
import { applyWebPreviewIsolation } from './web-preview-isolation.js';
import { applyWebPreviewReload } from './web-preview-reload.js';
import { normalizeOptions } from './utils/options.js';
import { pluginAngularLynx } from './plugin-angular-lynx';

describe('pluginAngularLynx', () => {
  it('returns a plugin with name "lynx:angular"', () => {
    const plugin = pluginAngularLynx();

    expect(plugin.name).toBe('lynx:angular');
  });

  it('sets up after "lynx:rsbuild:plugin-api" and the Angular CLI context', () => {
    const plugin = pluginAngularLynx();

    expect(plugin.pre).toEqual([
      'lynx:rsbuild:plugin-api',
      'lynx:angular-cli-context',
    ]);
  });

  it('calls normalizeOptions with provided options', () => {
    const options = { experimental_isLazyBundle: true } as any;
    const plugin = pluginAngularLynx(options);
    const mockApi = { context: { rootPath: '/proj' } } as any;

    plugin.setup(mockApi);

    expect(normalizeOptions).toHaveBeenCalledWith(options);
  });

  it('calls normalizeOptions with undefined when no options provided', () => {
    const plugin = pluginAngularLynx();
    const mockApi = { context: { rootPath: '/proj' } } as any;

    plugin.setup(mockApi);

    expect(normalizeOptions).toHaveBeenCalledWith(undefined);
  });

  describe('setup', () => {
    const mockApi = { context: { rootPath: '/proj' } } as any;
    const backgroundEntries = { _backgroundEntries: true };
    const nativeFeatures = { _nativeFeatures: true };

    beforeEach(() => {
      vi.clearAllMocks();
    });

    it('calls applyCSS with api and normalized options', () => {
      const plugin = pluginAngularLynx({ foo: 'bar' } as any);
      plugin.setup(mockApi);

      expect(applyCSS).toHaveBeenCalledWith(
        mockApi,
        expect.objectContaining({ _normalized: true }),
      );
    });

    it('warns once for each deprecated option the config sets', () => {
      const api = {
        context: { rootPath: '/proj' },
        logger: { warn: vi.fn() },
      } as any;
      const plugin = pluginAngularLynx({
        enableICU: true,
        pipelineSchedulerConfig: 0x00010000,
        enableA11y: false,
      });
      plugin.setup(api);

      expect(api.logger.warn).toHaveBeenCalledTimes(2);
      expect(api.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('`enableICU` option has no effect'),
      );
      expect(api.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(
          '`pipelineSchedulerConfig` option has no effect',
        ),
      );
    });

    it("doesn't warn without deprecated options", () => {
      const api = {
        context: { rootPath: '/proj' },
        logger: { warn: vi.fn() },
      } as any;
      pluginAngularLynx({ enableA11y: false }).setup(api);

      expect(api.logger.warn).not.toHaveBeenCalled();
    });

    it('calls applyTailwind with api', () => {
      const plugin = pluginAngularLynx();
      plugin.setup(mockApi);

      expect(applyTailwind).toHaveBeenCalledWith(mockApi);
    });

    it('calls applyColorScheme with api', () => {
      const plugin = pluginAngularLynx();
      plugin.setup(mockApi);

      expect(applyColorScheme).toHaveBeenCalledWith(mockApi);
    });

    it('calls applyAttributeSelectors with api', () => {
      const plugin = pluginAngularLynx();
      plugin.setup(mockApi);

      expect(applyAttributeSelectors).toHaveBeenCalledWith(mockApi);
    });

    it('calls applyTypeSelectors with api', () => {
      const plugin = pluginAngularLynx();
      plugin.setup(mockApi);

      expect(applyTypeSelectors).toHaveBeenCalledWith(mockApi);
    });

    it('calls applyDisplay with api', () => {
      const plugin = pluginAngularLynx();
      plugin.setup(mockApi);

      expect(applyDisplay).toHaveBeenCalledWith(mockApi);
    });

    it('calls applyTextScale with api', () => {
      pluginAngularLynx().setup(mockApi);
      expect(applyTextScale).toHaveBeenCalledWith(mockApi);
    });

    it('calls applySafeArea with api', () => {
      const plugin = pluginAngularLynx();
      plugin.setup(mockApi);

      expect(applySafeArea).toHaveBeenCalledWith(mockApi);
    });

    it('calls applyNestedCalc with api', () => {
      const plugin = pluginAngularLynx();
      plugin.setup(mockApi);

      expect(applyNestedCalc).toHaveBeenCalledWith(mockApi);
    });

    it('calls applyTextInheritance with api', () => {
      const plugin = pluginAngularLynx();
      plugin.setup(mockApi);

      expect(applyTextInheritance).toHaveBeenCalledWith(mockApi);
    });

    // entry.ts points the background entries at the files angular.ts writes,
    // so both get the same instance.
    it('creates the background entries for the project root and shares them', () => {
      const plugin = pluginAngularLynx();
      plugin.setup(mockApi);

      expect(createBackgroundEntries).toHaveBeenCalledWith({
        rootPath: '/proj',
      });
      expect(applyEntry).toHaveBeenCalledWith(
        mockApi,
        expect.objectContaining({ _normalized: true }),
        backgroundEntries,
        expect.any(Set),
      );
      expect(applyAngularRules).toHaveBeenCalledWith(
        mockApi,
        expect.any(Object),
        backgroundEntries,
        expect.any(Set),
        nativeFeatures,
      );
    });

    // entry.ts records the app's entry modules, and the Angular transform
    // makes them take hot updates.
    it('shares one set of app entries between entry.ts and the Angular rules', () => {
      const plugin = pluginAngularLynx();
      plugin.setup(mockApi);

      const appEntries = vi.mocked(applyEntry).mock.calls[0][3];
      expect(vi.mocked(applyAngularRules).mock.calls[0][3]).toBe(appEntries);
    });

    // angular.ts's transform records each module, and the lynx
    // environment's plugin writes what they need, so both get the same one.
    it('shares one native features collector between the Angular rules and the plugin that writes the file', () => {
      const plugin = pluginAngularLynx();
      plugin.setup(mockApi);

      const collector = vi.mocked(applyNativeFeatures).mock.calls[0][1];
      expect(collector).toEqual(nativeFeatures);
      expect(vi.mocked(applyAngularRules).mock.calls[0][4]).toBe(collector);
    });

    it('calls applyResolve with api', () => {
      const plugin = pluginAngularLynx();
      plugin.setup(mockApi);

      expect(applyResolve).toHaveBeenCalledWith(mockApi);
    });

    it('calls applyStrictEsm with api', () => {
      const plugin = pluginAngularLynx();
      plugin.setup(mockApi);

      expect(applyStrictEsm).toHaveBeenCalledWith(mockApi);
    });

    it('calls applyUnicodePropertyRegex with api', () => {
      const plugin = pluginAngularLynx();
      plugin.setup(mockApi);

      expect(applyUnicodePropertyRegex).toHaveBeenCalledWith(mockApi);
    });

    it('calls applyLayers with api', () => {
      const plugin = pluginAngularLynx();
      plugin.setup(mockApi);

      expect(applyLayers).toHaveBeenCalledWith(mockApi);
    });

    it('calls applyAngularRules with api', () => {
      const plugin = pluginAngularLynx();
      plugin.setup(mockApi);

      expect(applyAngularRules).toHaveBeenCalledWith(
        mockApi,
        expect.any(Object),
        backgroundEntries,
        expect.any(Set),
        nativeFeatures,
      );
    });

    it('calls applyGenerator with api', () => {
      const plugin = pluginAngularLynx();
      plugin.setup(mockApi);

      expect(applyGenerator).toHaveBeenCalledWith(mockApi);
    });

    it('calls applySplitChunksRule with api and normalized options', () => {
      const plugin = pluginAngularLynx();
      plugin.setup(mockApi);

      expect(applySplitChunksRule).toHaveBeenCalledWith(
        mockApi,
        expect.objectContaining({ _normalized: true }),
      );
    });

    it('calls applyMangleExports with api', () => {
      const plugin = pluginAngularLynx();
      plugin.setup(mockApi);

      expect(applyMangleExports).toHaveBeenCalledWith(mockApi);
    });

    it('calls applyBackgroundMinify with api', () => {
      const plugin = pluginAngularLynx();
      plugin.setup(mockApi);

      expect(applyBackgroundMinify).toHaveBeenCalledWith(mockApi);
    });

    it('calls applyDevLogger with api', () => {
      const plugin = pluginAngularLynx();
      plugin.setup(mockApi);

      expect(applyDevLogger).toHaveBeenCalledWith(mockApi);
    });

    it('calls applyWebPreviewIsolation with api', () => {
      const plugin = pluginAngularLynx();
      plugin.setup(mockApi);

      expect(applyWebPreviewIsolation).toHaveBeenCalledWith(mockApi);
    });

    it('calls applyWebPreviewReload with api', () => {
      const plugin = pluginAngularLynx();
      plugin.setup(mockApi);

      expect(applyWebPreviewReload).toHaveBeenCalledWith(mockApi);
    });

    it('calls sub-plugins in the correct order', () => {
      const plugin = pluginAngularLynx();
      plugin.setup(mockApi);

      const cssOrder = vi.mocked(applyCSS).mock.invocationCallOrder[0];
      const tailwindOrder =
        vi.mocked(applyTailwind).mock.invocationCallOrder[0];
      const typeSelectorsOrder =
        vi.mocked(applyTypeSelectors).mock.invocationCallOrder[0];
      const entryOrder = vi.mocked(applyEntry).mock.invocationCallOrder[0];
      const layersOrder = vi.mocked(applyLayers).mock.invocationCallOrder[0];
      const angularOrder =
        vi.mocked(applyAngularRules).mock.invocationCallOrder[0];
      const generatorOrder =
        vi.mocked(applyGenerator).mock.invocationCallOrder[0];
      const splitChunksOrder =
        vi.mocked(applySplitChunksRule).mock.invocationCallOrder[0];
      const loggerOrder = vi.mocked(applyDevLogger).mock.invocationCallOrder[0];
      const inheritanceOrder =
        vi.mocked(applyTextInheritance).mock.invocationCallOrder[0];
      const nestedCalcOrder =
        vi.mocked(applyNestedCalc).mock.invocationCallOrder[0];
      const colorSchemeOrder =
        vi.mocked(applyColorScheme).mock.invocationCallOrder[0];

      expect(cssOrder).toBeLessThan(tailwindOrder);
      // After Tailwind, so its PostCSS plugin runs on Tailwind's rules.
      expect(tailwindOrder).toBeLessThan(typeSelectorsOrder);
      // After Tailwind, so its OnceExit runs after Tailwind 4's lowering.
      expect(tailwindOrder).toBeLessThan(inheritanceOrder!);
      expect(tailwindOrder).toBeLessThan(nestedCalcOrder!);
      // After Tailwind, so it sees the queries Tailwind 4's lowering moves
      // out of the rules they're nested in.
      expect(tailwindOrder).toBeLessThan(colorSchemeOrder!);
      expect(typeSelectorsOrder).toBeLessThan(entryOrder);
      expect(entryOrder).toBeLessThan(layersOrder);
      expect(layersOrder).toBeLessThan(angularOrder);
      expect(angularOrder).toBeLessThan(generatorOrder);
      expect(generatorOrder).toBeLessThan(splitChunksOrder);
      expect(splitChunksOrder).toBeLessThan(loggerOrder);
    });
  });
});
