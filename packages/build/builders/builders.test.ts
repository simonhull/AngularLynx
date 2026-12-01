import type { BuilderContext } from '@angular-devkit/architect';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createRequire } from 'node:module';

import { ANGULAR_BUILD_OPTIONS, ASSET_LOADERS } from './angular-build';
import applicationSchema from './application/schema.json';
import { runApplication } from './application/index';
import { nativeCacheDir } from './application/native-cache';
import { runDevServer } from './dev-server/index';
import extractI18nSchema from './extract-i18n/schema.json';
import {
  type ExtractI18nBuilderDeps,
  hasLocalize,
  runExtractI18n,
} from './extract-i18n/index';
import { importFromProject } from './project-import';
import {
  addWatchIgnored,
  importRspeedy,
  type pluginIgnoreWatch,
  type RspeedyBuildResult,
  type RspeedyInstance,
  type RspeedyModule,
  type RspeedyPluginModule,
  modeFromOptimization,
} from './rspeedy';
import unitTestSchema from './unit-test/schema.json';
import {
  type AngularBuildModule,
  hasTestingLibrary,
  runUnitTest,
} from './unit-test/index';

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'angular-lynx-builders-'));
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({ name: 'my-app', version: '2.0.0' }),
  );
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/**
 * A stand-in for the project's @angular/build, which only needs a version.
 */
const installAngularBuild = (version: string) => {
  const dir = path.join(root, 'node_modules/@angular/build');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name: '@angular/build', version }),
  );
};

/**
 * The Angular CLI side of a builder run: the project, and the build target
 * `ng serve` reads its options from.
 */
const fakeContext = (
  project: string | undefined = 'my-app',
  buildTargets: Record<string, Record<string, unknown>> = {
    'my-app:build:development': {
      tsConfig: 'tsconfig.app.json',
      optimization: false,
    },
  },
) => {
  const teardowns: (() => unknown)[] = [];
  const context = {
    target: project ? { project, target: 'build' } : undefined,
    workspaceRoot: root,
    getProjectMetadata: vi.fn(async () => ({ root: '' })),
    getTargetOptions: vi.fn(
      async (target: {
        project: string;
        target: string;
        configuration?: string;
      }) => {
        const options =
          buildTargets[
            [target.project, target.target, target.configuration]
              .filter(Boolean)
              .join(':')
          ];
        if (!options) {
          throw new Error(`No options for ${JSON.stringify(target)}`);
        }
        return options;
      },
    ),
    getBuilderNameForTarget: vi.fn(
      async () => '@blotch/angular-lynx-build:application',
    ),
    // Architect fills in schema defaults here; this stands in for one.
    validateOptions: vi.fn(async (options: Record<string, unknown>) => ({
      orientation: 'portrait',
      ...options,
    })),
    reportStatus: vi.fn(),
    addTeardown: (teardown: () => unknown) => teardowns.push(teardown),
    logger: { info: vi.fn() },
  };
  return {
    context: context as unknown as BuilderContext,
    teardowns,
    raw: context,
  };
};

/**
 * rspeedy's loadConfig/createRspeedy, recording what the builder asked for.
 * Given a config, the project has a lynx.config.ts that loads as it.
 */
const fakeRspeedy = (config?: Record<string, unknown>) => {
  if (config) {
    writeFileSync(path.join(root, 'lynx.config.ts'), 'export default {};');
  }
  const close = vi.fn(async () => {});
  const serverClose = vi.fn(async () => {});
  const afterBuild: ((result: RspeedyBuildResult) => void)[] = [];
  const instance = {
    context: { distPath: path.join(root, 'dist'), rootPath: root },
    build: vi.fn(async (_options?: { watch?: boolean }) => ({ close })),
    onAfterBuild: (callback: (result: RspeedyBuildResult) => void) =>
      afterBuild.push(callback),
    /** Reports a compile, as rspeedy does after each (re)build. */
    compiled: (hasErrors: boolean) => {
      for (const callback of afterBuild) {
        callback({ stats: { hasErrors: () => hasErrors } });
      }
    },
    startDevServer: vi.fn(async () => ({
      urls: ['http://localhost:3000'],
      port: 3000,
      server: { close: serverClose },
    })),
    // What rspeedy's Lynx plugin makes of dev.assetPrefix: the computer's
    // address on the local network, with the port to fill in.
    getNormalizedConfig: vi.fn((_options: { environment: string }) => ({
      dev: { assetPrefix: 'http://192.168.1.20:<port>/' },
    })),
  };
  const rspeedy: RspeedyModule = {
    loadConfig: vi.fn(async () => ({
      content: { ...config },
      configPath: path.join(root, 'lynx.config.ts'),
    })),
    createRspeedy: vi.fn(async () => instance),
  };
  /**
   * The config the builder handed to rspeedy.
   */
  const passedConfig = () =>
    vi.mocked(rspeedy.createRspeedy).mock.calls[0]![0].rspeedyConfig!;
  return { rspeedy, instance, close, serverClose, passedConfig };
};

/**
 * The first result a builder reports, which is all a one-shot build reports.
 */
const firstOutput = async <T>(outputs: AsyncIterable<T>): Promise<T> =>
  (await outputs[Symbol.asyncIterator]().next()).value as T;

/** What `pluginAngularLynx()` returns, as far as the builders can tell. */
const angularPlugin = { name: 'lynx:angular' };
/**
 * What `pluginAngularCliContext()` returns: a plugin carrying the context.
 */
const contextPlugin = (context: unknown) => ({
  name: 'lynx:angular-cli-context',
  context,
});
const importPlugin = async (): Promise<RspeedyPluginModule> => ({
  pluginAngularLynx: () => angularPlugin,
  pluginAngularCliContext: contextPlugin,
});

/**
 * What `pluginQRCode()` returns, as far as the dev server can tell.
 */
const qrCodePlugin = (options: unknown) => ({
  name: 'lynx:rsbuild:qrcode',
  options,
});
const importQRCodePlugin = async () => ({ pluginQRCode: qrCodePlugin });

describe('application builder', () => {
  const build = (
    options: Record<string, unknown>,
    rspeedy: RspeedyModule,
    context = fakeContext().context,
    importNative: () => Promise<never> = vi.fn(),
  ) =>
    runApplication(options as never, context, {
      importRspeedy: async () => rspeedy,
      importPlugin,
      importNative,
    });

  it('builds the bundle like `rspeedy build` without --platform', async () => {
    const { rspeedy, close } = fakeRspeedy({});
    const importNative = vi.fn();
    const options = {
      optimization: false,
      tsConfig: 'tsconfig.app.json',
      browser: 'src/main.ts',
    };
    const result = await firstOutput(
      build(options, rspeedy, fakeContext().context, importNative),
    );
    expect(result).toEqual({ success: true });
    expect(rspeedy.loadConfig).toHaveBeenCalledWith({
      cwd: root,
      configPath: undefined,
    });
    expect(rspeedy.createRspeedy).toHaveBeenCalledWith({
      cwd: root,
      rspeedyConfig: {
        mode: 'development',
        // Each environment's assets are the bundle's own, never the dev
        // server's (see "a build's asset URLs" below).
        environments: {
          lynx: { dev: { assetPrefix: '/' } },
          web: { dev: { assetPrefix: '/' } },
        },
        source: { entry: path.join(root, 'src/main.ts') },
        plugins: [
          // The options as Angular CLI merged them reach the plugin as they
          // are: the builder doesn't re-read angular.json.
          contextPlugin({
            workspaceRoot: root,
            project: 'my-app',
            buildOptions: options,
          }),
          angularPlugin,
        ],
      },
      environment: [],
    });
    expect(close).toHaveBeenCalled();
    expect(importNative).not.toHaveBeenCalled();
  });

  it('builds the app from angular.json alone when the project has no lynx.config.ts', async () => {
    const { rspeedy, passedConfig } = fakeRspeedy();
    await firstOutput(build({ browser: 'src/main.ts' }, rspeedy));
    expect(rspeedy.loadConfig).not.toHaveBeenCalled();
    expect(passedConfig()).toEqual({
      mode: 'production',
      environments: {
        lynx: { dev: { assetPrefix: '/' } },
        web: { dev: { assetPrefix: '/' } },
      },
      source: { entry: path.join(root, 'src/main.ts') },
      plugins: [expect.anything(), angularPlugin],
    });
  });

  it("keeps lynx.config.ts's entry and environments", async () => {
    const { passedConfig, rspeedy } = fakeRspeedy({
      environments: { lynx: {} },
      source: { entry: { main: './src/main.ts', settings: './src/s.ts' } },
    });
    await firstOutput(build({ browser: 'src/main.ts' }, rspeedy));
    expect(passedConfig()).toMatchObject({
      environments: { lynx: {} },
      source: { entry: { main: './src/main.ts', settings: './src/s.ts' } },
    });
  });

  it("makes baseHref the web environment's asset prefix, and leaves the lynx one alone", async () => {
    const { passedConfig, rspeedy } = fakeRspeedy();
    await firstOutput(
      build({ browser: 'src/main.ts', baseHref: '/shop/' }, rspeedy),
    );
    expect(passedConfig()).toMatchObject({
      environments: { lynx: {}, web: { output: { assetPrefix: '/shop/' } } },
    });
    expect(passedConfig().environments!['lynx']).not.toHaveProperty('output');
  });

  it('keeps the asset prefix lynx.config.ts sets over baseHref, and adds none to an app without a web environment', async () => {
    const configured = fakeRspeedy({
      environments: { lynx: {}, web: { output: { assetPrefix: '/cdn/' } } },
    });
    await firstOutput(
      build({ browser: 'src/main.ts', baseHref: '/shop/' }, configured.rspeedy),
    );
    expect(configured.passedConfig()).toMatchObject({
      environments: { web: { output: { assetPrefix: '/cdn/' } } },
    });

    const lynxOnly = fakeRspeedy({ environments: { lynx: {} } });
    await firstOutput(
      build({ browser: 'src/main.ts', baseHref: '/shop/' }, lynxOnly.rspeedy),
    );
    expect(lynxOnly.passedConfig().environments).toEqual({
      lynx: { dev: { assetPrefix: '/' } },
    });
  });

  it("replaces an environment's dev.assetPrefix, which is the dev server's, and keeps its other dev settings", async () => {
    const { passedConfig, rspeedy } = fakeRspeedy({
      environments: {
        lynx: { dev: { hmr: false, assetPrefix: 'http://192.168.1.20:3000/' } },
      },
    });
    await firstOutput(build({ optimization: false }, rspeedy));
    expect(passedConfig().environments).toEqual({
      lynx: { dev: { hmr: false, assetPrefix: '/' } },
    });
  });

  it('loads the config file the `config` option names, which rspeedy requires to exist', async () => {
    const { rspeedy } = fakeRspeedy();
    await firstOutput(build({ config: 'lynx.prod.ts' }, rspeedy));
    expect(rspeedy.loadConfig).toHaveBeenCalledWith({
      cwd: root,
      configPath: 'lynx.prod.ts',
    });
  });

  it('builds only the lynx environment, then each platform, with --platform all', async () => {
    installAngularBuild('22.2.2');
    const { rspeedy } = fakeRspeedy();
    const buildNativeApp = vi.fn(
      async ({ platform }: { platform: string }) => ({
        artifacts: [path.join(root, 'dist', platform, 'app')],
        projectDir: '',
      }),
    );
    const { context, raw } = fakeContext();
    const result = await firstOutput(
      build(
        {
          platform: 'all',
          appId: 'com.example.app',
          tsConfig: 'tsconfig.app.json',
        },
        rspeedy,
        context,
        async () => ({ buildNativeApp }) as never,
      ),
    );
    expect(result).toEqual({ success: true });
    expect(rspeedy.createRspeedy).toHaveBeenCalledWith(
      expect.objectContaining({ environment: ['lynx'] }),
    );
    expect(buildNativeApp.mock.calls.map(([options]) => options)).toEqual(
      ['ios', 'android'].map((platform) =>
        expect.objectContaining({
          platform,
          projectRoot: root,
          workDir: path.join(root, '.angular/cache/22.2.2/my-app/lynx-native'),
          projectName: 'my-app',
          packageVersion: '2.0.0',
          bundleDir: path.join(root, 'dist'),
          outputDir: path.join(root, 'dist', platform),
          app: expect.objectContaining({ appId: 'com.example.app' }),
        }),
      ),
    );
    expect(raw.logger.info).toHaveBeenCalledWith('  ✓ dist/ios/app');
  });

  it('opens the app on the --device it names with --run', async () => {
    installAngularBuild('22.2.2');
    const { rspeedy } = fakeRspeedy();
    const buildNativeApp = vi.fn(async () => ({
      artifacts: [],
      projectDir: '',
    }));
    const result = await firstOutput(
      build(
        { platform: 'ios', run: true, device: 'iPhone 18 Pro' },
        rspeedy,
        fakeContext().context,
        async () => ({ buildNativeApp }) as never,
      ),
    );
    expect(result).toEqual({ success: true });
    expect(buildNativeApp).toHaveBeenCalledWith(
      expect.objectContaining({ run: { device: 'iPhone 18 Pro' } }),
    );
  });

  it('builds without opening the app unless --run asks', async () => {
    installAngularBuild('22.2.2');
    const { rspeedy } = fakeRspeedy();
    const buildNativeApp = vi.fn(async () => ({
      artifacts: [],
      projectDir: '',
    }));
    await firstOutput(
      build(
        { platform: 'android' },
        rspeedy,
        fakeContext().context,
        async () => ({ buildNativeApp }) as never,
      ),
    );
    expect(buildNativeApp).toHaveBeenCalledWith(
      expect.objectContaining({ run: undefined }),
    );
  });

  it.each([
    [
      { run: true },
      '--run installs and opens the app that --platform builds. Add --platform ios or --platform android.',
    ],
    [
      { platform: 'ios', device: 'iPhone 18 Pro' },
      '--device picks where --run opens the app. Add --run.',
    ],
    [
      { platform: 'all', run: true, device: 'iPhone 18 Pro' },
      '--device names one simulator, emulator or phone. Use it with --platform ios or --platform android, not all.',
    ],
  ])('fails before bundling for %o', async (options, error) => {
    const { rspeedy } = fakeRspeedy();
    const importNative = vi.fn();
    expect(
      await firstOutput(
        build(options, rspeedy, fakeContext().context, importNative),
      ),
    ).toEqual({ success: false, error });
    expect(importNative).not.toHaveBeenCalled();
    expect(rspeedy.createRspeedy).not.toHaveBeenCalled();
  });

  it('fails before bundling without @angular/build, which names the cache folder', async () => {
    const { rspeedy } = fakeRspeedy({});
    const result = await firstOutput(
      build(
        { platform: 'ios' },
        rspeedy,
        fakeContext().context,
        async () => ({}) as never,
      ),
    );
    expect(result).toEqual({
      success: false,
      error: expect.stringContaining('@angular/build is not installed'),
    });
    expect(rspeedy.loadConfig).not.toHaveBeenCalled();
  });

  it('turns failures into a failed build with the message', async () => {
    const { rspeedy, instance } = fakeRspeedy();
    instance.build.mockRejectedValueOnce(new Error('Rspack build failed.'));
    expect(await firstOutput(build({}, rspeedy))).toEqual({
      success: false,
      error: 'Rspack build failed.',
    });
  });

  it('turns a config that fails to load into a failed build', async () => {
    const { rspeedy } = fakeRspeedy({});
    vi.mocked(rspeedy.loadConfig).mockRejectedValueOnce('not an Error');
    expect(await firstOutput(build({}, rspeedy))).toEqual({
      success: false,
      error: 'not an Error',
    });
  });

  it('fails before bundling when the native builder fails to load', async () => {
    const { rspeedy } = fakeRspeedy({});
    const result = await firstOutput(
      build({ platform: 'ios' }, rspeedy, fakeContext().context, async () => {
        throw new Error("Cannot find module '@blotch/angular-lynx-native'");
      }),
    );
    expect(result.success).toBe(false);
    expect(rspeedy.loadConfig).not.toHaveBeenCalled();
  });

  it('needs a project', async () => {
    expect(
      await firstOutput(runApplication({}, fakeContext(null as never).context)),
    ).toEqual({
      success: false,
      error: 'The builder needs a project target.',
    });
  });

  it('invalidates a persistent build cache when lynx.config.ts changes, as rspeedy does', async () => {
    const configPath = path.join(root, 'lynx.config.ts');
    for (const [buildCache, expected] of [
      [true, { buildDependencies: [configPath] }],
      [{ buildDependencies: ['a'] }, { buildDependencies: ['a', configPath] }],
      [{}, { buildDependencies: [configPath] }],
    ] as const) {
      const { rspeedy, passedConfig } = fakeRspeedy({
        performance: { buildCache },
      });
      await firstOutput(build({}, rspeedy));
      expect(passedConfig()['performance']).toEqual({ buildCache: expected });
    }
  });

  describe('--watch', () => {
    it('reports every rebuild and stops watching on teardown', async () => {
      const { rspeedy, instance, close } = fakeRspeedy();
      const { context, teardowns } = fakeContext();
      const outputs = build({ watch: true }, rspeedy, context)[
        Symbol.asyncIterator
      ]();
      const first = outputs.next();
      // Wait for the watch build to start, then compile twice: a broken
      // save fails that result but the watch goes on.
      await vi.waitFor(() =>
        expect(instance.build).toHaveBeenCalledWith({ watch: true }),
      );
      instance.compiled(false);
      expect((await first).value).toEqual({ success: true });
      instance.compiled(true);
      instance.compiled(false);
      expect((await outputs.next()).value).toEqual({ success: false });
      expect((await outputs.next()).value).toEqual({ success: true });
      await Promise.all(teardowns.map((teardown) => teardown()));
      expect(close).toHaveBeenCalled();
    });

    it('reports a watch build that fails to start', async () => {
      const { rspeedy, instance } = fakeRspeedy();
      instance.build.mockRejectedValueOnce(new Error('no compiler'));
      expect(await firstOutput(build({ watch: true }, rspeedy))).toEqual({
        success: false,
        error: 'no compiler',
      });
    });

    it("can't be combined with --platform", async () => {
      const { rspeedy } = fakeRspeedy();
      const result = await firstOutput(
        build({ watch: true, platform: 'ios' }, rspeedy),
      );
      expect(result.success).toBe(false);
      expect(result.error).toContain('--platform');
      expect(rspeedy.createRspeedy).not.toHaveBeenCalled();
    });
  });
});

describe('the mode', () => {
  it("follows Angular's optimization option, as Angular's dev mode does", () => {
    expect(modeFromOptimization(undefined)).toBe('production');
    expect(modeFromOptimization(true)).toBe('production');
    expect(modeFromOptimization(false)).toBe('development');
    expect(modeFromOptimization({ scripts: true })).toBe('production');
    expect(modeFromOptimization({ styles: true })).toBe('development');
  });
});

describe("a build's asset URLs", () => {
  /**
   * The URL each environment's bundle asks for its images under (rspack's
   * `output.publicPath`) after `ng build`. This runs rspeedy itself, with only
   * the compile left out: the dev server's address comes from what rspeedy's
   * Lynx plugin does to the config, which the stand-in can't show.
   */
  const publicPaths = async (
    options: Record<string, unknown>,
    config?: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => {
    if (config) {
      writeFileSync(path.join(root, 'lynx.config.ts'), 'export default {};');
    }
    const real = await importRspeedy();
    type Instance = RspeedyInstance & {
      initConfigs: (options: {
        action: 'build';
      }) => Promise<{ name?: string; output?: { publicPath?: unknown } }[]>;
    };
    let instance: Instance | undefined;
    const rspeedy: RspeedyModule = {
      loadConfig: async () => ({
        content: structuredClone(config ?? {}),
        configPath: path.join(root, 'lynx.config.ts'),
      }),
      createRspeedy: async (createOptions) => {
        instance = (await real.createRspeedy(createOptions)) as Instance;
        return { ...instance, build: async () => ({ close: async () => {} }) };
      },
    };
    /**
     * Real Rsbuild plugins, which need a setup, standing in for the compiler.
     */
    const plugin = async (): Promise<RspeedyPluginModule> => ({
      pluginAngularLynx: () => ({ name: 'lynx:angular', setup: () => {} }),
      pluginAngularCliContext: () => ({
        name: 'lynx:angular-cli-context',
        setup: () => {},
      }),
    });
    const result = await firstOutput(
      runApplication(
        { browser: 'src/main.ts', ...options } as never,
        fakeContext().context,
        { importRspeedy: async () => rspeedy, importPlugin: plugin },
      ),
    );
    expect(result).toEqual({ success: true });
    const configs = await instance!.initConfigs({ action: 'build' });
    return Object.fromEntries(
      configs.map(({ name, output }) => [name, output?.publicPath]),
    );
  };

  it.each([
    ['the defaults', {}, undefined, { lynx: '/', web: '/' }],
    [
      'baseHref',
      { baseHref: '/shop/' },
      undefined,
      { lynx: '/', web: '/shop/' },
    ],
    [
      "lynx.config.ts's prefixes",
      {},
      {
        output: { assetPrefix: 'https://cdn.example.com/app/' },
        environments: { lynx: {}, web: { output: { assetPrefix: '/web/' } } },
      },
      { lynx: 'https://cdn.example.com/app/', web: '/web/' },
    ],
    [
      "lynx.config.ts's server.base",
      {},
      { server: { base: '/base' } },
      { lynx: '/base/', web: '/base/' },
    ],
  ])(
    "are the bundle's own with %s whatever optimization is, never the dev server's",
    async (_, options, config, expected) => {
      expect(
        await publicPaths({ ...options, optimization: true }, config),
      ).toEqual(expected);
      // No server runs for an `ng build`, and a native app carries its
      // images inside it, so a development build mustn't ask the dev server
      // for them (#560).
      expect(
        await publicPaths({ ...options, optimization: false }, config),
      ).toEqual(expected);
    },
    30_000,
  );
});

describe('the AngularLynx plugin', () => {
  const pluginsPassed = async (plugins: unknown) => {
    const { rspeedy, passedConfig } = fakeRspeedy(
      plugins === undefined ? {} : { plugins },
    );
    await firstOutput(
      runApplication({}, fakeContext().context, {
        importRspeedy: async () => rspeedy,
        importPlugin,
        importNative: vi.fn(),
      }),
    );
    return passedConfig()['plugins'];
  };
  const cliContext = contextPlugin({
    workspaceRoot: expect.any(String),
    project: 'my-app',
    buildOptions: {},
  });

  it("is added after lynx.config.ts's own plugins, with the Angular CLI context first", async () => {
    const other = { name: 'lynx:other' };
    expect(await pluginsPassed([other])).toEqual([
      cliContext,
      other,
      angularPlugin,
    ]);
  });

  it('is added to a config without plugins', async () => {
    expect(await pluginsPassed(undefined)).toEqual([cliContext, angularPlugin]);
  });

  it('is not added again when lynx.config.ts lists it to pass options', async () => {
    const configured = { name: 'lynx:angular', options: { enableSSR: true } };
    for (const plugins of [
      [configured],
      [false, null, [Promise.resolve(configured)]],
    ]) {
      expect(await pluginsPassed(plugins)).toEqual([cliContext, ...plugins]);
    }
  });
});

describe('NODE_ENV', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("follows the mode: production for a production build, development for ng serve's default", async () => {
    vi.stubEnv('NODE_ENV', '');
    await firstOutput(
      runApplication({}, fakeContext().context, {
        importRspeedy: async () => fakeRspeedy().rspeedy,
        importPlugin,
        importNative: vi.fn(),
      }),
    );
    expect(process.env['NODE_ENV']).toBe('production');

    vi.stubEnv('NODE_ENV', '');
    await firstOutput(
      runDevServer({}, fakeContext().context, {
        importRspeedy: async () => fakeRspeedy().rspeedy,
        importPlugin,
        importQRCodePlugin,
      }),
    );
    expect(process.env['NODE_ENV']).toBe('development');
  });

  it('keeps one that is already set', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    await firstOutput(
      runApplication({}, fakeContext().context, {
        importRspeedy: async () => fakeRspeedy().rspeedy,
        importPlugin,
        importNative: vi.fn(),
      }),
    );
    expect(process.env['NODE_ENV']).toBe('development');
  });
});

describe('dev-server builder', () => {
  const serve = async (
    options: Parameters<typeof runDevServer>[0],
    buildTargets?: Record<string, Record<string, unknown>>,
    config?: Record<string, unknown>,
  ) => {
    const fake = fakeRspeedy(config);
    const ctx = fakeContext('my-app', buildTargets);
    const outputs = runDevServer(options, ctx.context, {
      importRspeedy: async () => fake.rspeedy,
      importPlugin,
      importQRCodePlugin,
    })[Symbol.asyncIterator]();
    const first = await outputs.next();
    return { ...fake, ...ctx, outputs, first };
  };

  it('starts the dev server, reports its URL and closes it on teardown', async () => {
    const { first, teardowns, serverClose } = await serve({});
    expect(first.value).toEqual({
      success: true,
      baseUrl: 'http://localhost:3000',
    });
    await Promise.all(teardowns.map((teardown) => teardown()));
    expect(serverClose).toHaveBeenCalled();
  });

  it("serves the build target's development configuration by default, as Angular's dev server does", async () => {
    const { raw, rspeedy, passedConfig } = await serve(
      {},
      {
        'my-app:build:development': {
          tsConfig: 'tsconfig.app.json',
          config: 'lynx.dev.ts',
          optimization: false,
          environment: ['lynx'],
        },
      },
    );
    expect(raw.getTargetOptions).toHaveBeenCalledWith({
      project: 'my-app',
      target: 'build',
      configuration: 'development',
    });
    expect(raw.validateOptions).toHaveBeenCalledWith(
      expect.objectContaining({ tsConfig: 'tsconfig.app.json' }),
      '@blotch/angular-lynx-build:application',
    );
    // The build target's rspeedy settings apply.
    expect(rspeedy.loadConfig).toHaveBeenCalledWith({
      cwd: root,
      configPath: 'lynx.dev.ts',
    });
    expect(rspeedy.createRspeedy).toHaveBeenCalledWith(
      expect.objectContaining({ environment: ['lynx'] }),
    );
    expect(passedConfig()['mode']).toBe('development');
    // And the plugin compiles with the build target's validated options.
    expect(passedConfig()['plugins']).toContainEqual(
      contextPlugin({
        workspaceRoot: root,
        project: 'my-app',
        buildOptions: {
          orientation: 'portrait',
          tsConfig: 'tsconfig.app.json',
          config: 'lynx.dev.ts',
          optimization: false,
          environment: ['lynx'],
        },
      }),
    );
  });

  it('serves the build target it is given, e.g. `ng serve -c production`', async () => {
    const { raw, passedConfig } = await serve(
      { buildTarget: 'my-app:build:production' },
      { 'my-app:build:production': { outputHashing: 'all' } },
    );
    expect(raw.getTargetOptions).toHaveBeenCalledWith({
      project: 'my-app',
      target: 'build',
      configuration: 'production',
    });
    expect(passedConfig()['mode']).toBe('production');
  });

  it('prints the Lynx Explorer QR code in full screen, unless lynx.config.ts configures it', async () => {
    const { passedConfig } = await serve({});
    expect(passedConfig()['plugins']).toContainEqual(
      qrCodePlugin({ fullscreen: true }),
    );

    const configured = { name: 'lynx:rsbuild:qrcode', options: 'custom' };
    const second = await serve({}, undefined, { plugins: [configured] });
    expect(
      (second.passedConfig()['plugins'] as { name: string }[]).filter(
        ({ name }) => name === 'lynx:rsbuild:qrcode',
      ),
    ).toEqual([configured]);
  });

  it("never rebuilds for what's written to Angular's cache, where --platform builds the native app", async () => {
    const { passedConfig } = await serve({});
    const plugin = (
      passedConfig()['plugins'] as { name: string; setup?: unknown }[]
    ).find(({ name }) => name === 'angular-lynx:ignore-watch') as
      | ReturnType<typeof pluginIgnoreWatch>
      | undefined;
    expect(plugin).toBeDefined();
    let modify: ((config: { watchOptions?: object }) => void) | undefined;
    plugin!.setup({ modifyRspackConfig: (fn) => (modify = fn) });
    const config: { watchOptions?: { ignored?: unknown } } = {};
    modify!(config);
    expect(config.watchOptions?.ignored).toEqual([
      expect.stringMatching(/[\\/]\.angular[\\/]cache\/\*\*$/),
    ]);
  });

  it("applies its own environment, port and host over the build target's and lynx.config.ts's", async () => {
    const { rspeedy, passedConfig } = await serve(
      { environment: ['web'], port: 4300, host: '127.0.0.1' },
      { 'my-app:build:development': { environment: ['lynx'] } },
      { server: { port: 3000, base: '/app' } },
    );
    expect(rspeedy.createRspeedy).toHaveBeenCalledWith(
      expect.objectContaining({ environment: ['web'] }),
    );
    expect(passedConfig()['server']).toEqual({
      port: 4300,
      host: '127.0.0.1',
      base: '/app',
    });
  });

  it("leaves the asset prefix to rspeedy, which points it at the server, unlike ng build's", async () => {
    const { passedConfig } = await serve({});
    expect(passedConfig()['environments']).toEqual({ lynx: {}, web: {} });
  });

  it("leaves lynx.config.ts's server settings alone without port or host", async () => {
    const { passedConfig } = await serve({}, undefined, {
      server: { port: 3000 },
    });
    expect(passedConfig()['server']).toEqual({ port: 3000 });
  });

  it('reports a build target that has no such configuration', async () => {
    const { first } = await serve({}, {});
    expect(first.value).toEqual({
      success: false,
      error:
        'No options for {"project":"my-app","target":"build","configuration":"development"}',
    });
  });

  it('reports a dev server that fails to start', async () => {
    const fake = fakeRspeedy();
    fake.instance.startDevServer.mockRejectedValueOnce(
      new Error('port in use'),
    );
    const outputs = runDevServer({}, fakeContext().context, {
      importRspeedy: async () => fake.rspeedy,
      importPlugin,
      importQRCodePlugin,
    })[Symbol.asyncIterator]();
    expect((await outputs.next()).value).toEqual({
      success: false,
      error: 'port in use',
    });
    expect((await outputs.next()).done).toBe(true);
  });

  describe('--platform', () => {
    const serveApp = async (
      options: Parameters<typeof runDevServer>[0],
      buildNativeApp = vi.fn(async () => ({ artifacts: [], projectDir: '' })),
    ) => {
      installAngularBuild('22.2.2');
      const fake = fakeRspeedy();
      const ctx = fakeContext('my-app', {
        'my-app:build:development': {
          appId: 'com.example.app',
          optimization: false,
        },
      });
      const importNative = vi.fn(async () => ({ buildNativeApp }) as never);
      const outputs = runDevServer(options, ctx.context, {
        importRspeedy: async () => fake.rspeedy,
        importPlugin,
        importQRCodePlugin,
        importNative,
      })[Symbol.asyncIterator]();
      const first = await outputs.next();
      return { ...fake, ...ctx, first, outputs, buildNativeApp, importNative };
    };

    it("builds the development app from the build target's options and opens it, loading from the server", async () => {
      const { first, buildNativeApp, instance, raw } = await serveApp({
        platform: 'ios',
        device: 'iPhone 18 Pro',
      });
      expect(first.value).toEqual({
        success: true,
        baseUrl: 'http://localhost:3000',
      });
      // After the server is up, so the app finds it.
      expect(instance.startDevServer).toHaveBeenCalled();
      const workDir = path.join(
        root,
        '.angular/cache/22.2.2/my-app/lynx-native',
      );
      expect(buildNativeApp).toHaveBeenCalledWith(
        expect.objectContaining({
          platform: 'ios',
          projectRoot: root,
          workDir,
          projectName: 'my-app',
          packageVersion: '2.0.0',
          outputDir: path.join(workDir, 'serve/ios'),
          app: expect.objectContaining({ appId: 'com.example.app' }),
          run: { device: 'iPhone 18 Pro' },
          devServer: {
            bundleUrl: 'http://192.168.1.20:3000/main.lynx.bundle',
          },
        }),
      );
      expect(instance.getNormalizedConfig).toHaveBeenCalledWith({
        environment: 'lynx',
      });
      expect(raw.logger.info).toHaveBeenCalledWith(
        'The ios app loads from http://192.168.1.20:3000/main.lynx.bundle and reloads on every edit.',
      );
    });

    it('opens it where --run would without --device', async () => {
      const { buildNativeApp } = await serveApp({ platform: 'android' });
      expect(buildNativeApp).toHaveBeenCalledWith(
        expect.objectContaining({
          platform: 'android',
          run: { device: undefined },
        }),
      );
    });

    it('keeps serving the web preview and Lynx Explorer', async () => {
      // An empty list, the build target's default, builds every environment.
      const { rspeedy, passedConfig, first } = await serveApp({
        platform: 'ios',
        environment: [],
      });
      expect(first.value).toEqual(expect.objectContaining({ success: true }));
      expect(rspeedy.createRspeedy).toHaveBeenCalledWith(
        expect.objectContaining({ environment: [] }),
      );
      expect(passedConfig()['plugins']).toContainEqual(
        qrCodePlugin({ fullscreen: true }),
      );
    });

    it("doesn't load the native builder without --platform", async () => {
      const { importNative } = await serveApp({});
      expect(importNative).not.toHaveBeenCalled();
    });

    it('reports a native build that fails, and stops', async () => {
      const { first, outputs } = await serveApp(
        { platform: 'android' },
        vi.fn(async () => {
          throw new Error('No emulator is running');
        }),
      );
      expect(first.value).toEqual({
        success: false,
        error: 'No emulator is running',
      });
      expect((await outputs.next()).done).toBe(true);
    });

    it.each([
      [
        { device: 'iPhone 18 Pro' },
        '--device picks where --platform opens the app. Add --platform ios or --platform android.',
      ],
      [
        { platform: 'ios', environment: ['web'] },
        "--platform opens the app on the lynx environment's bundle, which --environment leaves out (web).",
      ],
    ])('fails before serving for %o', async (options, error) => {
      const { first, instance, buildNativeApp } = await serveApp(
        options as Parameters<typeof runDevServer>[0],
      );
      expect(first.value).toEqual({ success: false, error });
      expect(instance.startDevServer).not.toHaveBeenCalled();
      expect(buildNativeApp).not.toHaveBeenCalled();
    });

    it("fails when lynx.config.ts's dev.assetPrefix isn't the server's URL", async () => {
      installAngularBuild('22.2.2');
      const fake = fakeRspeedy();
      fake.instance.getNormalizedConfig.mockReturnValue({
        dev: { assetPrefix: '/' },
      });
      const buildNativeApp = vi.fn();
      const outputs = runDevServer({ platform: 'ios' }, fakeContext().context, {
        importRspeedy: async () => fake.rspeedy,
        importPlugin,
        importQRCodePlugin,
        importNative: async () => ({ buildNativeApp }) as never,
      })[Symbol.asyncIterator]();
      expect((await outputs.next()).value).toEqual({
        success: false,
        error:
          '--platform needs the lynx environment\'s dev.assetPrefix to be the dev server\'s URL, which the app loads from; lynx.config.ts sets it to "/".',
      });
      expect(buildNativeApp).not.toHaveBeenCalled();
    });
  });

  it('needs a project', async () => {
    const outputs = runDevServer({}, fakeContext(null as never).context)[
      Symbol.asyncIterator
    ]();
    expect((await outputs.next()).value).toEqual({
      success: false,
      error: 'The builder needs a project target.',
    });
  });
});

/**
 * A schema of @angular/build's, which its `exports` don't list.
 */
const angularSchema = (builder: string) =>
  JSON.parse(
    readFileSync(
      path.join(
        path.dirname(
          createRequire(__filename).resolve('@angular/build/package.json'),
        ),
        'src/builders',
        builder,
        'schema.json',
      ),
      'utf8',
    ),
  );

describe('unit-test builder', () => {
  /**
   * @angular/build's unit-test builder, recording what it was handed.
   */
  const fakeAngularBuild = () => {
    const calls: {
      options: Record<string, unknown>;
      context: BuilderContext;
      strictGlobalsEnv: string | undefined;
    }[] = [];
    const angularBuild: AngularBuildModule = {
      executeUnitTestBuilder: async function* (options, context) {
        calls.push({
          options: options as never,
          context,
          strictGlobalsEnv: process.env['ANGULAR_LYNX_STRICT_GLOBALS'],
        });
        yield { success: true };
      },
    };
    return { angularBuild, calls };
  };

  /**
   * Runs the builder as `ng test` does. `options` are what Angular CLI hands
   * it, and `configured` is the test target as angular.json has it, which
   * the builder reads to tell an empty list the user wrote from one Angular
   * CLI filled in.
   */
  const test = async (
    options: Record<string, unknown> = {},
    {
      testingLibrary = false,
      configured = {} as Record<string, unknown>,
      appPolyfills = undefined as string[] | undefined,
      appIntl = undefined as string[] | undefined,
    } = {},
  ) => {
    const { angularBuild, calls } = fakeAngularBuild();
    const ctx = fakeContext('my-app', {
      'my-app:build:development': {
        tsConfig: 'tsconfig.app.json',
        appId: 'com.example.app',
        platform: 'ios',
        config: 'lynx.config.ts',
        environment: ['lynx'],
        ...(appPolyfills && { polyfills: appPolyfills }),
        ...(appIntl && { intl: appIntl }),
      },
      'my-app:build': {
        tsConfig: 'tsconfig.app.json',
        ...(appIntl && { intl: appIntl }),
      },
      'my-app:lib:development': { project: 'ng-package.json' },
      'my-app:test': configured,
    });
    ctx.raw.target = { project: 'my-app', target: 'test' };
    // Run to the end, as Architect does, so what the builder sets up for the
    // run is put back.
    const outputs = [];
    for await (const output of runUnitTest(options as never, ctx.context, {
      importAngularBuild: async () => angularBuild,
      hasTestingLibrary: () => testingLibrary,
    })) {
      outputs.push(output);
    }
    const [result] = outputs;
    return { ...ctx, result, ...calls[0]! };
  };

  const buildTarget = {
    project: 'my-app',
    target: 'build',
    configuration: 'development',
  };
  const LYNX_GLOBALS = '@blotch/angular-lynx-build/unit-test/lynx-globals';

  it("runs Angular's unit-test builder with the options it was given", async () => {
    const { result, options } = await test({
      include: ['src/**/*.test.ts'],
      setupFiles: ['src/test-setup.ts'],
    });
    expect(result).toEqual({ success: true });
    expect(options).toEqual({
      include: ['src/**/*.test.ts'],
      setupFiles: ['src/test-setup.ts'],
    });
  });

  it('leaves out the empty lists Angular CLI fills in for options the user left out', async () => {
    const { options } = await test({
      reporters: [],
      browsers: [],
      coverageWatermarks: { lines: [], statements: [80, 95] },
      coverageThresholds: {},
      include: ['src/**/*.test.ts'],
    });
    expect(options).toEqual({
      coverageWatermarks: { statements: [80, 95] },
      coverageThresholds: {},
      include: ['src/**/*.test.ts'],
    });
  });

  it("loads the Lynx globals, then the testing library's setup when the project has it, after the app's polyfills", async () => {
    const without = await test();
    expect(
      (await without.context.getTargetOptions(buildTarget))['polyfills'],
    ).toEqual([LYNX_GLOBALS]);

    const { context, raw } = await test({}, { testingLibrary: true });
    raw.getTargetOptions.mockImplementation(async () => ({
      polyfills: '@angular/localize/init',
    }));
    expect((await context.getTargetOptions(buildTarget))['polyfills']).toEqual([
      '@angular/localize/init',
      LYNX_GLOBALS,
      '@blotch/angular-lynx-testing-library/setup',
    ]);
    raw.getTargetOptions.mockImplementation(async () => ({
      polyfills: ['zone.js'],
    }));
    expect((await context.getTargetOptions(buildTarget))['polyfills']).toEqual([
      'zone.js',
      LYNX_GLOBALS,
      '@blotch/angular-lynx-testing-library/setup',
    ]);
  });

  it("puts the Lynx setup after the test target's own polyfills, which replace the app's", async () => {
    const { options, context } = await test(
      { polyfills: ['zone.js'] },
      { testingLibrary: true, appPolyfills: ['@angular/localize/init'] },
    );
    const polyfills = [
      'zone.js',
      LYNX_GLOBALS,
      '@blotch/angular-lynx-testing-library/setup',
    ];
    // Angular 22.3 reads the option, and takes it over the build target's
    // polyfills: without the Lynx setup in it, no test would have `__DEV__`.
    expect(options['polyfills']).toEqual(polyfills);
    // Angular 22.2 reads the build target's only.
    expect((await context.getTargetOptions(buildTarget))['polyfills']).toEqual(
      polyfills,
    );
  });

  it("keeps the app's polyfills when Angular CLI fills in an empty list for a test target that names none", async () => {
    const { options, context } = await test(
      { polyfills: [] },
      { appPolyfills: ['@angular/localize/init'] },
    );
    // Handed on, the empty list would replace the app's polyfills and the
    // Lynx setup with nothing.
    expect(options).toEqual({});
    expect((await context.getTargetOptions(buildTarget))['polyfills']).toEqual([
      '@angular/localize/init',
      LYNX_GLOBALS,
    ]);
  });

  it("loads only the Lynx setup when angular.json gives the test target an empty list, which drops the app's polyfills", async () => {
    const { options, context } = await test(
      { polyfills: [] },
      { configured: { polyfills: [] }, appPolyfills: ['zone.js'] },
    );
    expect(options).toEqual({ polyfills: [LYNX_GLOBALS] });
    expect((await context.getTargetOptions(buildTarget))['polyfills']).toEqual([
      LYNX_GLOBALS,
    ]);
  });

  it('keeps the Lynx setup out of the polyfills bundle Angular makes when a polyfill is a local file', async () => {
    const { context } = await test(
      {},
      { testingLibrary: true, appPolyfills: ['src/polyfills.ts'] },
    );
    // A local file makes Angular bundle every polyfill's packages, for a
    // browser, where the testing library's setup can't import `node:events`.
    // External, it stays an import Vitest resolves in node_modules.
    expect(
      (await context.getTargetOptions(buildTarget))['externalDependencies'],
    ).toEqual([LYNX_GLOBALS, '@blotch/angular-lynx-testing-library/setup']);
  });

  it('hands Angular a Lynx build target as an Angular one, with the options both builders share', async () => {
    const { context, raw } = await test();
    expect(await context.getBuilderNameForTarget(buildTarget)).toBe(
      '@angular/build:application',
    );
    expect(await context.getTargetOptions(buildTarget)).toEqual({
      tsConfig: 'tsconfig.app.json',
      // Imported images, fonts and media load as file URLs, as in the app.
      loader: ASSET_LOADERS,
      externalDependencies: [LYNX_GLOBALS],
      polyfills: [LYNX_GLOBALS],
    });
    expect(ASSET_LOADERS).toMatchObject({ '.png': 'file', '.ttf': 'file' });
    // Everything else is the real context's.
    expect(context.workspaceRoot).toBe(root);
    context.reportStatus('testing');
    expect(raw.reportStatus).toHaveBeenCalledWith('testing');
  });

  it('leaves other build targets alone', async () => {
    const { context, raw } = await test();
    raw.getBuilderNameForTarget.mockImplementation(
      async () => '@angular/build:ng-packagr',
    );
    const target = {
      project: 'my-app',
      target: 'lib',
      configuration: 'development',
    };
    expect(await context.getBuilderNameForTarget(target)).toBe(
      '@angular/build:ng-packagr',
    );
    expect(await context.getTargetOptions(target)).toEqual({
      project: 'ng-package.json',
    });
  });

  it('reports a project without @angular/build', async () => {
    const result = await firstOutput(
      runUnitTest({}, fakeContext().context, {
        importAngularBuild: async () => {
          throw new Error('@angular/build is not installed.');
        },
        hasTestingLibrary: () => false,
      }),
    );
    expect(result).toEqual({
      success: false,
      error: '@angular/build is not installed.',
    });
  });

  it('needs a project', async () => {
    expect(
      await firstOutput(runUnitTest({}, fakeContext(null as never).context)),
    ).toEqual({ success: false, error: 'The builder needs a project target.' });
  });

  it("takes the same options as Angular's unit-test builder, and strictGlobals", () => {
    const { strictGlobals, ...angular } = unitTestSchema.properties;
    expect(angular).toEqual(angularSchema('unit-test').properties);
    expect(strictGlobals).toMatchObject({ type: 'boolean', default: false });
  });

  describe('strictGlobals', () => {
    const STRICT_GLOBALS =
      '@blotch/angular-lynx-build/unit-test/strict-globals';

    it("changes nothing it hands Angular when it's off, as Architect fills it in", async () => {
      const off = await test(
        { strictGlobals: false, include: ['src/**/*.test.ts'] },
        { testingLibrary: true, configured: { polyfills: [] } },
      );
      const unset = await test(
        { include: ['src/**/*.test.ts'] },
        { testingLibrary: true, configured: { polyfills: [] } },
      );
      expect(off.result).toEqual({ success: true });
      expect(off.options).toEqual(unset.options);
      expect(off.options).toEqual({
        include: ['src/**/*.test.ts'],
        polyfills: [LYNX_GLOBALS, '@blotch/angular-lynx-testing-library/setup'],
      });
      expect(await off.context.getTargetOptions(buildTarget)).toEqual(
        await unset.context.getTargetOptions(buildTarget),
      );
    });

    it("loads the strict globals last, after the testing library's setup, and doesn't hand Angular the option", async () => {
      const { options, context } = await test(
        { strictGlobals: true, polyfills: ['zone.js'] },
        { testingLibrary: true },
      );
      const polyfills = [
        'zone.js',
        LYNX_GLOBALS,
        '@blotch/angular-lynx-testing-library/setup',
        STRICT_GLOBALS,
      ];
      expect(options).toEqual({ polyfills });
      const buildOptions = await context.getTargetOptions(buildTarget);
      expect(buildOptions['polyfills']).toEqual(polyfills);
      // Loaded from node_modules, as the other Lynx polyfills are.
      expect(buildOptions['externalDependencies']).toContain(STRICT_GLOBALS);
    });

    it("tells the strict globals module, while the tests run, that the build's intl option adds Intl", async () => {
      const without = await test({ strictGlobals: true });
      expect(JSON.parse(without.strictGlobalsEnv ?? '')).toEqual({
        present: [],
      });
      const { strictGlobalsEnv } = await test(
        { strictGlobals: true },
        { appIntl: ['NumberFormat'] },
      );
      expect(JSON.parse(strictGlobalsEnv ?? '')).toEqual({
        present: ['Intl'],
      });
      expect((await test({ strictGlobals: false })).strictGlobalsEnv).toBe(
        undefined,
      );
    });

    it('puts the environment back once the tests have run', async () => {
      const { angularBuild } = fakeAngularBuild();
      const ctx = fakeContext('my-app', {
        'my-app:build': { tsConfig: 'tsconfig.app.json' },
        'my-app:test': {},
      });
      ctx.raw.target = { project: 'my-app', target: 'test' };
      const outputs = [];
      for await (const output of runUnitTest(
        { strictGlobals: true },
        ctx.context,
        {
          importAngularBuild: async () => angularBuild,
          hasTestingLibrary: () => false,
        },
      )) {
        outputs.push(output);
      }
      expect(outputs).toEqual([{ success: true }]);
      expect(process.env['ANGULAR_LYNX_STRICT_GLOBALS']).toBeUndefined();
    });

    it('puts back a value the environment already had', async () => {
      process.env['ANGULAR_LYNX_STRICT_GLOBALS'] = 'before';
      try {
        const { strictGlobalsEnv } = await test({ strictGlobals: true });
        expect(JSON.parse(strictGlobalsEnv ?? '')).toEqual({ present: [] });
        expect(process.env['ANGULAR_LYNX_STRICT_GLOBALS']).toBe('before');
      } finally {
        delete process.env['ANGULAR_LYNX_STRICT_GLOBALS'];
      }
    });

    it("counts Intl as missing when the build target can't be read, which Angular's builder reports", async () => {
      const { strictGlobalsEnv } = await test({
        strictGlobals: true,
        buildTarget: 'my-app:missing',
      });
      expect(JSON.parse(strictGlobalsEnv ?? '')).toEqual({ present: [] });
    });

    it('loads them without the testing library too, for TestBed specs', async () => {
      const { context } = await test({ strictGlobals: true });
      expect(
        (await context.getTargetOptions(buildTarget))['polyfills'],
      ).toEqual([LYNX_GLOBALS, STRICT_GLOBALS]);
    });

    it('refuses to run in a browser, where it has no stack to read', async () => {
      expect(
        (await test({ strictGlobals: true, runner: 'karma' })).result,
      ).toEqual({
        success: false,
        error:
          'strictGlobals needs the Vitest runner: Karma runs the tests in a browser.',
      });
      expect(
        (await test({ strictGlobals: true, browsers: ['chromium'] })).result,
      ).toEqual({
        success: false,
        error:
          'strictGlobals runs the tests in Node: leave out `browsers`, which runs them in a browser.',
      });
    });
  });

  it("passes on only options Angular's application builder knows, and classifies every option", () => {
    const angular = angularSchema('application');
    for (const option of ANGULAR_BUILD_OPTIONS) {
      expect(angular.properties).toHaveProperty(option);
    }
    // Every other option of the Lynx builder is Lynx-only. A new one must
    // be added to one list or the other.
    expect(
      Object.keys(applicationSchema.properties).filter(
        (option) => !ANGULAR_BUILD_OPTIONS.includes(option),
      ),
    ).toEqual([
      'platform',
      'run',
      'device',
      'config',
      'environment',
      'intl',
      'intlChecks',
      'multiTouch',
      'backgroundTreeShaking',
      'eagerImports',
      'elementChecks',
      'appName',
      'appId',
      'version',
      'buildNumber',
      'orientation',
      'edgeToEdge',
      'textScaling',
      'icon',
      'splash',
      'permissions',
      'filePicker',
      'fileSharing',
      'storeReview',
      'calendar',
      'signInWithApple',
      'shareTarget',
      'wifi',
      'motion',
      'deepLinkSchemes',
      'appLinkDomains',
      'canOpenURLSchemes',
      'nativePlugins',
      'shortcuts',
      'ios',
      'android',
    ]);
  });

  describe('hasTestingLibrary', () => {
    const install = (packageJson: object) => {
      const dir = path.join(
        root,
        'node_modules',
        '@blotch',
        'angular-lynx-testing-library',
      );
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        path.join(dir, 'package.json'),
        JSON.stringify(packageJson),
      );
    };

    it('is false without the package', () => {
      expect(hasTestingLibrary(root)).toBe(false);
    });

    it("is true when it's installed, whether or not its package.json is exported", () => {
      install({ name: '@blotch/angular-lynx-testing-library' });
      expect(hasTestingLibrary(root)).toBe(true);
      install({
        name: '@blotch/angular-lynx-testing-library',
        exports: { '.': './index.js' },
      });
      expect(hasTestingLibrary(root)).toBe(true);
    });
  });
});

describe('extract-i18n builder', () => {
  const test = async (
    options: Record<string, unknown> = {},
    deps: Partial<ExtractI18nBuilderDeps> = {},
  ) => {
    const calls: {
      options: Record<string, unknown>;
      context: BuilderContext;
    }[] = [];
    const ctx = fakeContext('my-app', {
      'my-app:build': {
        browser: 'src/main.ts',
        polyfills: '@angular/localize/init',
        appId: 'com.example.app',
        platform: 'ios',
      },
    });
    const result = await runExtractI18n(options as never, ctx.context, {
      // @angular/build's extract-i18n builder, recording what it was handed.
      importAngularBuild: async () => ({
        executeExtractI18nBuilder: async (options, context) => {
          calls.push({ options: options as never, context });
          return { success: true };
        },
      }),
      hasLocalize: () => true,
      ...deps,
    });
    return { ...ctx, result, ...calls[0] };
  };

  it("runs Angular's extract-i18n builder with the options it was given", async () => {
    const { result, options } = await test({
      format: 'json',
      outputPath: 'src/locale',
    });
    expect(result).toEqual({ success: true });
    expect(options).toEqual({ format: 'json', outputPath: 'src/locale' });
  });

  it('hands Angular the Lynx build target as an Angular one, without the Lynx polyfills', async () => {
    const { context } = await test();
    const buildTarget = { project: 'my-app', target: 'build' };
    expect(await context!.getBuilderNameForTarget(buildTarget)).toBe(
      '@angular/build:application',
    );
    expect(await context!.getTargetOptions(buildTarget)).toEqual({
      browser: 'src/main.ts',
      // Angular's build fails on an imported image without a loader.
      loader: ASSET_LOADERS,
      // Nothing runs the extracted code, so the Lynx globals aren't needed.
      externalDependencies: [],
      polyfills: ['@angular/localize/init'],
    });
  });

  it('says how to set up i18n in a project without @angular/localize', async () => {
    const { result, options } = await test({}, { hasLocalize: () => false });
    expect(result).toEqual({
      success: false,
      error: expect.stringContaining(
        '`ng generate @blotch/angular-lynx:add-i18n`',
      ),
    });
    expect(options).toBeUndefined();
  });

  it('reports a project without @angular/build', async () => {
    const { result } = await test(
      {},
      {
        importAngularBuild: async () => {
          throw new Error('@angular/build is not installed.');
        },
      },
    );
    expect(result).toEqual({
      success: false,
      error: '@angular/build is not installed.',
    });
  });

  it('needs a project', async () => {
    expect(
      await runExtractI18n({}, fakeContext(null as never).context),
    ).toEqual({ success: false, error: 'The builder needs a project target.' });
  });

  it("takes the same options as Angular's extract-i18n builder", () => {
    expect(extractI18nSchema.properties).toEqual(
      angularSchema('extract-i18n').properties,
    );
  });

  describe('hasLocalize', () => {
    it('is false without the package', () => {
      expect(hasLocalize(root)).toBe(false);
    });

    it("is true when it's installed", () => {
      const dir = path.join(root, 'node_modules/@angular/localize');
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        path.join(dir, 'package.json'),
        JSON.stringify({
          name: '@angular/localize',
          exports: { './package.json': './package.json' },
        }),
      );
      expect(hasLocalize(root)).toBe(true);
    });
  });
});

describe('importFromProject', () => {
  const install = (
    name: string,
    packageJson: object,
    files: Record<string, string>,
  ) => {
    const dir = path.join(root, 'node_modules', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name, ...packageJson }),
    );
    for (const [file, content] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      writeFileSync(path.join(dir, file), content);
    }
  };

  it("imports an ESM-only package's import entry from the project", async () => {
    install(
      'esm-only',
      {
        type: 'module',
        exports: {
          '.': { types: './index.d.ts', import: './dist/index.js' },
          './package.json': './package.json',
        },
      },
      { 'dist/index.js': 'export const answer = 42;' },
    );
    expect(
      await importFromProject<{ answer: number }>('esm-only', root, ''),
    ).toMatchObject({ answer: 42 });
  });

  it('follows nested conditions and falls back to main', async () => {
    install(
      'nested',
      {
        type: 'module',
        exports: {
          '.': { node: { import: './n.js' } },
          './package.json': './package.json',
        },
      },
      { 'n.js': 'export default 1;' },
    );
    install(
      'main-only',
      { type: 'module', main: './m.js' },
      { 'm.js': 'export default 2;' },
    );
    expect(
      (await importFromProject<{ default: number }>('nested', root, ''))
        .default,
    ).toBe(1);
    expect(
      (await importFromProject<{ default: number }>('main-only', root, ''))
        .default,
    ).toBe(2);
  });

  it('says how to install a missing package', async () => {
    await expect(
      importFromProject(
        'not-installed',
        root,
        'Run npm install not-installed.',
      ),
    ).rejects.toThrow(
      'not-installed is not installed. Run npm install not-installed.',
    );
  });

  it('rejects a package without an entry point', async () => {
    install(
      'no-entry',
      { exports: { './package.json': './package.json', '.': null } },
      {},
    );
    await expect(importFromProject('no-entry', root, '')).rejects.toThrow(
      'no-entry has no ESM entry point.',
    );
  });
});

describe('nativeCacheDir', () => {
  const cacheDir = (metadata: Record<string, unknown> = {}) =>
    nativeCacheDir({
      metadata,
      workspaceRoot: root,
      projectRoot: path.join(root, 'projects/app'),
      projectName: 'app',
    });

  beforeEach(() => installAngularBuild('22.2.2'));

  it("is the project's folder in Angular's versioned cache", () => {
    expect(cacheDir()).toBe(
      path.join(root, '.angular/cache/22.2.2/app/lynx-native'),
    );
  });

  it('follows cli.cache.path, relative to the workspace or absolute', () => {
    expect(cacheDir({ cli: { cache: { path: 'tmp/ng' } } })).toBe(
      path.join(root, 'tmp/ng/22.2.2/app/lynx-native'),
    );
    const absolute = path.join(os.tmpdir(), 'ng-cache');
    expect(cacheDir({ cli: { cache: { path: absolute } } })).toBe(
      path.join(absolute, '22.2.2/app/lynx-native'),
    );
  });

  it('ignores a cache setting without a path', () => {
    expect(cacheDir({ cli: { cache: { enabled: false } } })).toBe(
      path.join(root, '.angular/cache/22.2.2/app/lynx-native'),
    );
  });
});

describe('addWatchIgnored', () => {
  const dir = path.join(path.sep, 'app', '.angular', 'cache');

  it('adds the folder as a glob, keeping the globs already ignored', () => {
    expect(addWatchIgnored(undefined, dir)).toEqual(['/app/.angular/cache/**']);
    expect(addWatchIgnored('**/.git', dir)).toEqual([
      '**/.git',
      '/app/.angular/cache/**',
    ]);
    expect(addWatchIgnored(['**/.git'], dir)).toEqual([
      '**/.git',
      '/app/.angular/cache/**',
    ]);
  });

  it('extends a RegExp, which rspack takes instead of globs', () => {
    const ignored = addWatchIgnored(/[\\/]node_modules[\\/]/i, dir);
    expect(ignored).toBeInstanceOf(RegExp);
    const regExp = ignored as RegExp;
    expect(regExp.flags).toBe('i');
    expect(regExp.test('/app/node_modules/x.js')).toBe(true);
    expect(regExp.test(path.join(dir, 'lynx-native', 'App.swift'))).toBe(true);
    expect(regExp.test(dir)).toBe(true);
    expect(regExp.test('/app/.angular/cache-other/x')).toBe(false);
    expect(regExp.test('/app/src/main.ts')).toBe(false);
  });
});
