import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import type { RunContext } from './context.ts';
import { getComponentNames } from '../../dolan/src/registry.ts';
import { isAngularPackage, REPO_ROOT } from '../../release/src/packages.ts';
import type { Registry } from './registry.ts';
import { check, run, start, step, stop, waitFor } from './process.ts';

export type PackageManager = 'npm' | 'pnpm' | 'yarn';

export type ScaffoldOptions = {
  /** Version of our packages to install, e.g. 22.2.0. */
  readonly version: string;
  /**
   * `create` runs `npm create angular-lynx`, exactly as the README says.
   * `ng-add` runs `ng new` and `ng add` separately, which is the only way to
   * vary the Angular version or package manager, and to pass `ng add`
   * options such as `--tailwind=false`.
   */
  readonly scaffolder: 'create' | 'ng-add';
  /**
   * The Angular for `ng-add`, e.g. `22.2.0`, `22` or `next`. It picks the
   * Angular CLI that runs `ng new`, and an exact version is also the one the
   * app installs: see {@link pinAngular}.
   */
  readonly angular?: string;
  readonly packageManager: PackageManager;
  readonly tailwind: boolean;
  /**
   * The Tailwind major version `ng add` sets up, through `ng-add`'s
   * `--tailwind-version`. Without it, `ng add` picks its default, 4.
   */
  readonly tailwindVersion?: '3' | '4';
  /**
   * Replace the @lynx-js/rspeedy version @blotch/angular-lynx-build depends
   * on, e.g. with `latest`, for early warning of Lynx toolchain changes.
   */
  readonly rspeedy?: string;
  /**
   * Only produce the app the browser and native tests run: scaffold, add the
   * fixtures and do the production build. Skips the intermediate build, the
   * tests, the dev server and the type-check. CI uses it to hand the native
   * jobs a bundle sooner, while the full run continues in parallel.
   */
  readonly buildOnly?: boolean;
};

/** The app a run generated, for Layers 3 and 6. */
export type ScaffoldedApp = {
  readonly dir: string;
  readonly name: string;
  readonly distDir: string;
  /** Whether the app was made with Tailwind. */
  readonly tailwind: boolean;
};

const APP_NAME = 'my-app';
const FIXTURES_DIR = path.join(REPO_ROOT, 'packages/e2e/fixtures');

/**
 * Layer 2: does what a new user does, from scaffolding to a production build,
 * against the packages in `registry`, and checks the outcome of every step.
 */
export const scaffoldApp = async (
  options: ScaffoldOptions,
  registry: Registry,
  context: RunContext,
): Promise<ScaffoldedApp> => {
  const appDir = path.join(context.workDir, APP_NAME);
  const pm = packageManagerCommands(options.packageManager);
  const exec = (command: string, args: string[], cwd = appDir) =>
    run(command, args, { cwd, env: registry.env, logFile: context.logFile });

  // Step 1: scaffold.
  let scaffoldOutput: string;
  if (options.scaffolder === 'create') {
    step(`Layer 2: npm create angular-lynx@${options.version} ${APP_NAME}`);
    ({ output: scaffoldOutput } = await exec(
      'npm',
      ['create', `angular-lynx@${options.version}`, APP_NAME],
      context.workDir,
    ));
  } else {
    scaffoldOutput = await scaffoldWithNgAdd(options, registry, context);
  }

  // Step 2: check what the scaffold produced.
  step('Layer 2: check the generated project');
  checkGeneratedProject(appDir, options.version, options.packageManager);
  if (options.tailwind) {
    checkTailwindSetup(appDir, options.tailwindVersion ?? '4');
  }

  // Step 3: check what got installed.
  step('Layer 2: check the installed packages');
  checkInstalledPackages(appDir, options, registry, scaffoldOutput);
  const pinnedAngular =
    options.scaffolder === 'ng-add' &&
    options.angular &&
    isExactVersion(options.angular)
      ? options.angular
      : undefined;
  if (pinnedAngular) {
    checkPinnedAngular(appDir, pinnedAngular);
  }

  if (options.rspeedy) {
    await overrideRspeedy(appDir, options, pm, exec);
  }

  // Before any generated component brings a test of its own: a fresh app's
  // `ng test` runs the root component's spec, which `ng add` rewrites for the
  // Lynx template. With none, `ng test` fails with "No tests found" (#351).
  if (!options.buildOnly) {
    await runFreshAppTests(pm, exec);
  }

  // Step 5 comes before the final build so the build (and Layer 3) cover the
  // generated component, the test setup and i18n together. Plain
  // `ng generate component`: `ng add` makes it reach AngularLynx's schematic.
  step('Layer 2: ng generate component hello');
  await exec(...pm.exec('ng', ['generate', 'component', 'hello']));
  checkGeneratedComponent(appDir, 'hello', 'hello.spec.ts');
  useHelloInApp(appDir);
  if (!options.buildOnly) {
    await buildApp(appDir, pm, registry, context, ['lynx']);
    await addTestingAndRunTests(appDir, pm, exec, options.version);
    // dolan's theme maps its colors for Tailwind, so it needs Tailwind: on
    // Tailwind 3, the plugin it copies imports it.
    if (options.tailwind) {
      await addComponentsAndRunTests(appDir, pm, exec, options.version);
    }
  }

  // i18n is part of every app the later layers test, so the native tests run
  // the same app as the browser test.
  step('Layer 2: ng generate @blotch/angular-lynx:add-i18n');
  await exec(...pm.exec('ng', ['generate', '@blotch/angular-lynx:add-i18n']));
  const { dependencies = {}, devDependencies = {} } = readJson<PackageJson>(
    path.join(appDir, 'package.json'),
  );
  const coreRange = dependencies['@angular/core'];
  const localizeRange =
    devDependencies['@angular/localize'] ?? dependencies['@angular/localize'];
  check(
    localizeRange === coreRange,
    `add-i18n added @angular/localize@${localizeRange}, but the app's @angular/core is ${coreRange}. It must take the app's Angular range.`,
  );
  await exec(...pm.install());

  // Swap in the fixtures Layer 3 and Layer 6 interact with: the counter
  // replaces the generated hello component, and a lazy route proves chunk
  // loading. Done after the tests, which expect hello's generated template.
  applyFixtures(appDir, options.tailwind && (options.tailwindVersion ?? '4'));
  await addIntl(appDir, pm, exec);
  addShortcut(appDir);
  addBiometrics(appDir);
  addFilePicker(appDir);
  addCameraPermission(appDir);
  addStoreReview(appDir);
  addCalendar(appDir);
  addSignInWithApple(appDir);
  addShareTarget(appDir);
  addTracking(appDir);
  addNfc(appDir);
  addMicrophone(appDir);
  addContacts(appDir);
  addLocation(appDir);
  addSavePhotosPermission(appDir);
  addWifi(appDir);
  addMotion(appDir);
  addBackgroundAudio(appDir);
  step('Layer 2: compile a prebuilt library');
  await addPrebuiltLibrary(appDir, pm, exec);

  if (!options.buildOnly) {
    await extractMessages(appDir, exec, pm);

    // Step 6: the dev server takes code paths `build` doesn't, such as watch
    // mode and the Angular rebuild coordinator. It runs before the production
    // build because it writes its development bundles into dist/, which
    // Layers 3 and 6 must not test.
    step('Layer 2: dev server smoke test');
    await smokeTestDevServer(appDir, pm, registry, context);
  }

  // Every install is done by now, so nothing after this can bring in a newer
  // Angular.
  if (pinnedAngular) {
    step(`Layer 2: check the app is still on Angular ${pinnedAngular}`);
    checkPinnedAngular(appDir, pinnedAngular);
  }

  // Step 4: the final build, covering both environments.
  step('Layer 2: production build');
  await buildApp(appDir, pm, registry, context, ['lynx', 'web']);
  checkFileReplacement(appDir, ['lynx', 'web']);
  if (!options.buildOnly) {
    await typeCheck(appDir, pm, registry, context);
  }

  return {
    dir: appDir,
    name: APP_NAME,
    distDir: path.join(appDir, 'dist'),
    tailwind: options.tailwind,
  };
};

/**
 * `ng extract-i18n`, through the target add-i18n writes: Angular CLI can't
 * pick an extractor for the Lynx build builder by itself. The counter fixture
 * marks "Increment" for translation, so the messages file shows the extractor
 * compiled the app, and that it wrote the JSON `loadTranslations()` takes.
 */
const extractMessages = async (
  appDir: string,
  exec: (command: string, args: string[]) => Promise<{ output: string }>,
  pm: PackageManagerCommands,
) => {
  step('Layer 2: ng extract-i18n');
  await exec(...pm.exec('ng', ['extract-i18n']));
  const messagesFile = path.join(appDir, 'src/locale/messages.json');
  check(
    existsSync(messagesFile),
    "ng extract-i18n didn't write src/locale/messages.json, where add-i18n's target puts the messages.",
  );
  const { translations } = readJson<{
    translations?: Record<string, string>;
  }>(messagesFile);
  check(
    translations?.['e2e.increment'] === 'Increment',
    `src/locale/messages.json doesn't hold the counter's "Increment" message as JSON for loadTranslations(): ${JSON.stringify(translations)}`,
  );
  console.log('✓ ng extract-i18n wrote the messages as JSON to src/locale');
};

const runFreshAppTests = async (
  pm: PackageManagerCommands,
  exec: (command: string, args: string[]) => Promise<{ output: string }>,
) => {
  step('Layer 2: ng test in the fresh app');
  const { output } = await exec(...pm.run('test'));
  check(
    /Test Files\s+1 passed/.test(stripAnsi(output)),
    "`ng test` didn't run and pass the fresh app's src/app/app.spec.ts.",
  );
  console.log("✓ the fresh app's own test passes under `ng test`");
};

const addTestingAndRunTests = async (
  appDir: string,
  pm: PackageManagerCommands,
  exec: (command: string, args: string[]) => Promise<{ output: string }>,
  version: string,
) => {
  step(
    'Layer 2: ng generate @blotch/angular-lynx:add-testing, then run the tests',
  );
  const testRunners = () => {
    const { devDependencies = {} } = readJson<PackageJson>(
      path.join(appDir, 'package.json'),
    );
    return {
      vitest: devDependencies['vitest'],
      jsdom: devDependencies['jsdom'],
    };
  };
  const testRunnersBefore = testRunners();
  await exec(
    ...pm.exec('ng', ['generate', '@blotch/angular-lynx:add-testing']),
  );
  // add-testing used to replace the Vitest and jsdom `ng new` installs with
  // older majors; the tests below must pass on the project's own versions.
  if (testRunnersBefore.vitest && testRunnersBefore.jsdom) {
    check(
      JSON.stringify(testRunners()) === JSON.stringify(testRunnersBefore),
      `add-testing changed the project's test runner versions from ${JSON.stringify(testRunnersBefore)} to ${JSON.stringify(testRunners())}.`,
    );
  }
  // add-testing adds devDependencies without installing them.
  await exec(...pm.install());
  const { scripts, devDependencies } = readJson<PackageJson>(
    path.join(appDir, 'package.json'),
  );
  checkOwnRange(
    devDependencies,
    '@blotch/angular-lynx-testing-library',
    version,
    'add-testing',
  );
  check(
    scripts?.['test'] === 'ng test',
    `package.json's test script is ${JSON.stringify(scripts?.['test'])}, not "ng test".`,
  );
  // With the testing library installed, a generated component's test renders
  // it on Lynx instead of with TestBed.
  await exec(...pm.exec('ng', ['generate', 'component', 'greeting']));
  checkGeneratedComponent(appDir, 'greeting', 'greeting.test.ts');
  const { output: testOutput } = await exec(...pm.run('test'));
  // `ng test` finds both kinds: the app's and hello's Angular TestBed specs
  // (generated before the testing library was installed) and greeting's Lynx
  // test. (Vitest only lists test file names when attached to a terminal.)
  check(
    /Test Files\s+3 passed/.test(stripAnsi(testOutput)),
    "`ng test` didn't run and pass all three tests (src/app/app.spec.ts, src/app/hello/hello.spec.ts and src/app/greeting/greeting.test.ts).",
  );
  console.log("✓ the generated components' tests pass under `ng test`");
};

/**
 * dolan copies each component with its tests, and an app keeps the copies in
 * its coverage report: their own tests have to cover them fully under the
 * app's `ng test`, which compiles them ahead of time (issue #111). packages/ui
 * checks the coverage against its sources; this checks the copies an app
 * really gets, with their rewritten imports, against the published packages
 * and the app's own Vitest.
 */
const addComponentsAndRunTests = async (
  appDir: string,
  pm: PackageManagerCommands,
  exec: (command: string, args: string[]) => Promise<{ output: string }>,
  version: string,
) => {
  step(
    "Layer 2: dolan init and dolan add every component, then their tests' coverage",
  );
  await exec(...pm.add([`@blotch/dolan@${version}`]));
  await exec(...pm.exec('dolan', ['init', '--yes']));
  const components = getComponentNames();
  await exec(...pm.exec('dolan', ['add', ...components]));
  // `ng test --coverage` asks for a coverage provider that `ng new` doesn't
  // install, matching the app's Vitest.
  const vitest = readJson<PackageJson>(
    path.join(appDir, 'node_modules/vitest/package.json'),
  ).version;
  await exec(...pm.add([`@vitest/coverage-v8@${vitest}`], { dev: true }));
  await exec(
    ...pm.exec('ng', [
      'test',
      '--no-watch',
      '--coverage',
      '--coverage-include=src/components/ui/**/*.ts',
      '--coverage-include=src/styles/**/*.ts',
      '--coverage-reporters=json-summary',
    ]),
  );
  const summary = readJson<
    Record<string, Record<string, { pct: number | string }>>
  >(path.join(appDir, 'coverage', APP_NAME, 'coverage-summary.json'));
  const uncovered = Object.entries(summary)
    .filter(([file]) => file !== 'total')
    .filter(([, metrics]) =>
      ['statements', 'branches', 'functions', 'lines'].some(
        (metric) => Number(metrics[metric]?.pct) < 100,
      ),
    )
    .map(([file]) => path.relative(appDir, file));
  // On Tailwind 3, the theme comes with a plugin and its test. Tailwind 4
  // takes tailwind.css instead, with no code to cover.
  const plugin = path.join(appDir, 'src/styles/tailwind-plugin.ts');
  check(
    !existsSync(plugin) ||
      Object.keys(summary).some((file) =>
        file.endsWith('src/styles/tailwind-plugin.ts'),
      ),
    "`ng test --coverage` didn't report on dolan's theme plugin (src/styles/tailwind-plugin.ts).",
  );
  check(
    uncovered.length === 0,
    `The tests dolan copies don't cover these copies fully under \`ng test --coverage\` (see coverage/${APP_NAME}): ${uncovered.join(', ')}. Run \`node scripts/test-coverage.ts --all\` in packages/ui.`,
  );
  console.log(
    `✓ the ${components.length} components' tests pass and cover them${existsSync(plugin) ? ', and the theme plugin,' : ''} fully`,
  );
};

/**
 * Checks what `ng generate component <name>` produced: Angular's files, made
 * Lynx ones by AngularLynx's schematic, and the test it should have written.
 */
const checkGeneratedComponent = (
  appDir: string,
  name: string,
  testFile: string,
) => {
  const dir = path.join(appDir, 'src/app', name);
  for (const file of [`${name}.ts`, `${name}.html`, testFile]) {
    check(
      existsSync(path.join(dir, file)),
      `\`ng generate component ${name}\` didn't create src/app/${name}/${file}.`,
    );
  }
  check(
    readFileSync(path.join(dir, `${name}.html`), 'utf8').includes(
      `<text>${name} works!</text>`,
    ) &&
      readFileSync(path.join(dir, `${name}.ts`), 'utf8').includes(
        'imports: [LYNX_ELEMENTS]',
      ),
    `\`ng generate component ${name}\` made a web component, not a Lynx one. Check that \`ng add\` put @blotch/angular-lynx first in angular.json's cli.schematicCollections.`,
  );
};

/**
 * Makes every package in the app use `options.rspeedy`: rspeedy is a
 * dependency of @blotch/angular-lynx-build, not of the app, so installing
 * it in the app wouldn't change the one the builders run. Each package
 * manager has its own override field; the spec (often a dist-tag) is resolved
 * to a version first, which all of them accept.
 */
const overrideRspeedy = async (
  appDir: string,
  options: ScaffoldOptions,
  pm: PackageManagerCommands,
  exec: (command: string, args: string[]) => Promise<{ output: string }>,
) => {
  step(`Layer 2: override @lynx-js/rspeedy with ${options.rspeedy}`);
  const { output } = await exec('npm', [
    'view',
    `@lynx-js/rspeedy@${options.rspeedy}`,
    'version',
  ]);
  const version = output.trim().split('\n').pop()!.trim();
  const manifestPath = path.join(appDir, 'package.json');
  const manifest = readJson<Record<string, unknown>>(manifestPath);
  const override = { '@lynx-js/rspeedy': version };
  if (options.packageManager === 'npm') {
    manifest['overrides'] = override;
  } else if (options.packageManager === 'pnpm') {
    manifest['pnpm'] = { overrides: override };
  } else {
    manifest['resolutions'] = override;
  }
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  await exec(...pm.install());
};

type Command = [command: string, args: string[]];

const packageManagerCommands = (packageManager: PackageManager) => ({
  install: (): Command => [packageManager, ['install']],
  add: (specs: string[], { dev = false } = {}): Command => [
    packageManager,
    [
      packageManager === 'npm' ? 'install' : 'add',
      ...(dev ? ['-D'] : []),
      ...specs,
    ],
  ],
  run: (script: string): Command => [packageManager, ['run', script]],
  exec: (bin: string, args: string[]): Command => {
    switch (packageManager) {
      case 'npm':
        // --no: never download a package called `ng` from the registry; the
        // project's own @angular/cli must provide it. `--` stops npx from
        // reading the command's own options (such as ngc's -p) as its own.
        return ['npx', ['--no', '--', bin, ...args]];
      case 'pnpm':
        return ['pnpm', ['exec', bin, ...args]];
      case 'yarn':
        return ['yarn', [bin, ...args]];
    }
  },
});

type PackageManagerCommands = ReturnType<typeof packageManagerCommands>;

const scaffoldWithNgAdd = async (
  options: ScaffoldOptions,
  registry: Registry,
  context: RunContext,
) => {
  const angular = options.angular ?? options.version.split('.')[0]!;
  const appDir = path.join(context.workDir, APP_NAME);
  const exec = (args: string[], cwd: string) =>
    run('npx', ['-y', `@angular/cli@${angular}`, ...args], {
      cwd,
      env: registry.env,
      logFile: context.logFile,
    });

  step(
    `Layer 2: ng new ${APP_NAME} (Angular ${angular}, ${options.packageManager})`,
  );
  await exec(
    [
      'new',
      APP_NAME,
      '--skip-install',
      '--skip-git',
      '--style',
      'css',
      '--ssr',
      'false',
      '--package-manager',
      options.packageManager,
    ],
    context.workDir,
  );
  configurePackageManager(appDir, options.packageManager, registry);
  if (isExactVersion(angular)) {
    pinAngular(appDir, angular);
  }
  // An Angular prerelease (`--angular next`) never satisfies our `^22.x.0`
  // peer range, so npm refuses to install @blotch/angular-lynx at all and the
  // job never gets as far as testing anything. The job is there to catch the
  // next Angular breaking us early, so let npm skip the peer check. A project
  // .npmrc covers ng add's own install and every later npm command.
  if (
    options.packageManager === 'npm' &&
    (angular === 'next' || angular.includes('-'))
  ) {
    writeFileSync(path.join(appDir, '.npmrc'), 'legacy-peer-deps=true\n');
  }

  step(`Layer 2: ng add @blotch/angular-lynx@${options.version}`);
  const { output } = await exec(
    [
      'add',
      `@blotch/angular-lynx@${options.version}`,
      '--skip-confirmation',
      ...(options.tailwind ? [] : ['--tailwind=false']),
      ...(options.tailwindVersion
        ? [`--tailwind-version=${options.tailwindVersion}`]
        : []),
    ],
    appDir,
  );
  const install = await run(options.packageManager, ['install'], {
    cwd: appDir,
    env: registry.env,
    logFile: context.logFile,
  });
  return output + install.output;
};

/**
 * Whether `spec` is one version, such as 22.2.0, rather than a tag or a
 * major.
 */
const isExactVersion = (spec: string) =>
  /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(spec);

/**
 * Sets every Angular package in the app's package.json to exactly `version`,
 * as an app on that release has them. `ng new` writes caret ranges, so
 * without this the app would install the newest Angular of that major, and
 * the run would test Angular CLI `version`'s scaffolding but never Angular
 * `version` (#571).
 *
 * The app's own ranges, and not the package managers' overrides, which the
 * rspeedy option uses: npm lets an override beat a peer range, so an app
 * pinned that way installs our packages even when their peers exclude the
 * version, as no real app on it could. The CLI and `@angular/build` depend
 * on exact versions of the rest of Angular CLI's packages, so those follow.
 * checkPinnedAngular checks what got installed.
 */
const pinAngular = (appDir: string, version: string) => {
  const manifestPath = path.join(appDir, 'package.json');
  const manifest = readJson<PackageJson>(manifestPath);
  for (const dependencies of [
    manifest.dependencies,
    manifest.devDependencies,
  ]) {
    for (const name of Object.keys(dependencies ?? {})) {
      if (isAngularPackage(name)) {
        dependencies![name] = version;
      }
    }
  }
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
};

/**
 * Every installed copy of an Angular package under `nodeModules`, nested
 * copies included. It walks the folders rather than reading a lockfile, so it
 * works for each package manager: pnpm keeps the real folders in
 * `node_modules/.pnpm` and links to them, and links are skipped, so each copy
 * is counted once.
 */
const findAngularCopies = (
  nodeModules: string,
): { location: string; version: string }[] => {
  if (!existsSync(nodeModules)) {
    return [];
  }
  const folders = (dir: string) =>
    readdirSync(dir, { withFileTypes: true }).filter((entry) =>
      entry.isDirectory(),
    );
  const visit = (dir: string, name: string) => [
    ...(isAngularPackage(name)
      ? [
          {
            location: path.relative(nodeModules, dir),
            version: readJson<PackageJson>(path.join(dir, 'package.json'))
              .version!,
          },
        ]
      : []),
    ...findAngularCopies(path.join(dir, 'node_modules')),
  ];
  return folders(nodeModules).flatMap((entry) => {
    const dir = path.join(nodeModules, entry.name);
    if (entry.name === '.pnpm') {
      return folders(dir).flatMap((store) =>
        findAngularCopies(path.join(dir, store.name, 'node_modules')),
      );
    }
    if (entry.name.startsWith('@')) {
      return folders(dir).flatMap((scoped) =>
        visit(path.join(dir, scoped.name), `${entry.name}/${scoped.name}`),
      );
    }
    // .bin and the package managers' own folders hold no packages.
    return entry.name.startsWith('.') ? [] : visit(dir, entry.name);
  });
};

/**
 * Checks that every Angular package the app installed is at `version`, the
 * release {@link pinAngular} pinned. `@angular-devkit/architect` numbers its
 * releases 0.MMmm.p, so Angular CLI 22.2.0's is 0.2202.0.
 */
const checkPinnedAngular = (appDir: string, version: string) => {
  const [, major, minor, rest] = /^(\d+)\.(\d+)\.(.+)$/.exec(version)!;
  const zeroVersion = `0.${Number(major) * 100 + Number(minor)}.${rest}`;
  const copies = findAngularCopies(path.join(appDir, 'node_modules'));
  const others = copies.filter(
    (copy) =>
      copy.version !== (copy.version.startsWith('0.') ? zeroVersion : version),
  );
  check(
    copies.length > 0 && others.length === 0,
    `The app was pinned to Angular ${version}, but installed ${others.map((copy) => `${copy.location}@${copy.version}`).join(', ') || 'no Angular packages'}. Something added an Angular package without the app's exact version, or depends on a newer one.`,
  );
  console.log(
    `✓ all ${copies.length} installed Angular packages are at ${version}`,
  );
};

/**
 * pnpm and Yarn don't read npm's user config the same way npm does, so point
 * them at the registry with project-level config files.
 */
const configurePackageManager = (
  appDir: string,
  packageManager: PackageManager,
  registry: Registry,
) => {
  if (packageManager === 'pnpm') {
    copyFileSync(registry.npmrc, path.join(appDir, '.npmrc'));
  }
  if (packageManager === 'yarn') {
    const host = new URL(registry.url).hostname;
    writeFileSync(
      path.join(appDir, '.yarnrc.yml'),
      [
        // The plan supports Yarn's node_modules linker only; Plug'n'Play
        // needs every dependency declared, which Angular CLI itself doesn't
        // manage.
        'nodeLinker: node-modules',
        // Yarn quarantines versions published less than a day ago, and every
        // package under test was published to the local registry seconds ago.
        'npmMinimalAgeGate: 0',
        // CI=true (see registry.ts) makes Yarn refuse to change the lockfile,
        // but `ng add` adds dependencies and then installs them, as it would
        // on a developer's machine.
        'enableImmutableInstalls: false',
        `npmRegistryServer: "${registry.url}"`,
        `unsafeHttpWhitelist: ["${host}"]`,
        '',
      ].join('\n'),
    );
    writeFileSync(path.join(appDir, 'yarn.lock'), '');
  }
};

type PackageJson = {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  version?: string;
};

const readJson = <T>(file: string) =>
  JSON.parse(readFileSync(file, 'utf8')) as T;

/**
 * Checks that a schematic added one of our packages at the release it shipped
 * in. checkInstalledPackages can't see a stale range: while this release is
 * the newest, `^22.2.1` installs it too. The range only goes wrong after the
 * next release, when an older `ng add` would install newer builders.
 */
const checkOwnRange = (
  devDependencies: Record<string, string> | undefined,
  name: string,
  version: string,
  schematic: string,
) => {
  check(
    devDependencies?.[name] === `^${version}`,
    `${schematic} added ${name}@${devDependencies?.[name]} to devDependencies, not ^${version}. Our packages must be added at the release the schematic shipped in (ownVersionRange in ng-add/versions.ts).`,
  );
};

/**
 * Checks that `ng add` set up the Tailwind version asked for: Tailwind 4 as
 * Angular CLI does, through `.postcssrc.json`, or Tailwind 3 with Lynx's
 * preset in `tailwind.config.ts`. The build and Layer 3's Tailwind check then
 * show it works.
 */
const checkTailwindSetup = (appDir: string, version: '3' | '4') => {
  const { devDependencies = {} } = readJson<{
    devDependencies?: Record<string, string>;
  }>(path.join(appDir, 'package.json'));
  const stylesheet = readFileSync(path.join(appDir, 'src/styles.css'), 'utf8');
  if (version === '4') {
    check(
      (devDependencies['tailwindcss'] ?? '').startsWith('^4.') &&
        devDependencies['@tailwindcss/postcss'] !== undefined,
      `ng add didn't add tailwindcss@4 and @tailwindcss/postcss to devDependencies (it added ${JSON.stringify(devDependencies)}).`,
    );
    check(
      existsSync(path.join(appDir, '.postcssrc.json')) &&
        !existsSync(path.join(appDir, 'tailwind.config.ts')),
      "ng add didn't set Tailwind 4 up as Angular CLI does: .postcssrc.json and no tailwind.config.ts.",
    );
    check(
      stylesheet.includes("@import 'tailwindcss/utilities.css'") &&
        stylesheet.includes("@import '@blotch/angular-lynx/tailwind.css'"),
      `ng add didn't import Tailwind 4 and Lynx's utilities in src/styles.css, which holds:\n${stylesheet}`,
    );
  } else {
    check(
      (devDependencies['tailwindcss'] ?? '').startsWith('^3.') &&
        devDependencies['@lynx-js/tailwind-preset'] !== undefined,
      `ng add didn't add tailwindcss@3 and @lynx-js/tailwind-preset to devDependencies (it added ${JSON.stringify(devDependencies)}).`,
    );
    check(
      existsSync(path.join(appDir, 'tailwind.config.ts')) &&
        stylesheet.includes('@tailwind utilities;'),
      "ng add didn't set Tailwind 3 up: tailwind.config.ts and @tailwind utilities in src/styles.css.",
    );
  }
};

const checkGeneratedProject = (
  appDir: string,
  version: string,
  packageManager: PackageManager,
) => {
  check(
    existsSync(path.join(appDir, 'src/rspeedy-env.d.ts')),
    '`ng add` didn\'t create src/rspeedy-env.d.ts. If it printed "does not provide any `ng add` actions", the schematics failed to load.',
  );
  // angular.json holds the build config; lynx.config.ts is only for
  // customizing rspeedy.
  check(
    !existsSync(path.join(appDir, 'lynx.config.ts')),
    "`ng add` created lynx.config.ts, which a new app doesn't need.",
  );
  const pkg = readJson<PackageJson>(path.join(appDir, 'package.json'));
  check(
    pkg.scripts?.['build'] === 'ng build',
    `package.json's build script is ${JSON.stringify(pkg.scripts?.['build'])}, not "ng build".`,
  );
  check(
    pkg.scripts?.['start'] === 'ng serve',
    `package.json's start script is ${JSON.stringify(pkg.scripts?.['start'])}, not "ng serve".`,
  );
  // `npm run build` and `npm start` only build a Lynx bundle when the targets
  // run AngularLynx's builders; Angular's own builders would try to build a
  // browser app from Lynx templates.
  const workspace = readJson<{
    cli?: { schematicCollections?: string[] };
    projects: Record<
      string,
      {
        architect?: Record<
          string,
          {
            builder: string;
            configurations?: Record<string, Record<string, unknown>>;
          }
        >;
      }
    >;
  }>(path.join(appDir, 'angular.json'));
  const architect = Object.values(workspace.projects)[0]?.architect ?? {};
  check(
    architect['build']?.builder === '@blotch/angular-lynx-build:application',
    `angular.json's build target uses ${JSON.stringify(architect['build']?.builder)}, not @blotch/angular-lynx-build:application. \`ng add\` didn't switch it.`,
  );
  check(
    architect['serve']?.builder === '@blotch/angular-lynx-build:dev-server',
    `angular.json's serve target uses ${JSON.stringify(architect['serve']?.builder)}, not @blotch/angular-lynx-build:dev-server. \`ng add\` didn't switch it.`,
  );
  check(
    architect['test']?.builder === '@blotch/angular-lynx-build:unit-test',
    `angular.json's test target uses ${JSON.stringify(architect['test']?.builder)}, not @blotch/angular-lynx-build:unit-test. \`ng add\` didn't switch it.`,
  );
  // Angular CLI picks an extractor by itself only for Angular's own build
  // builders, so without this target `ng extract-i18n` can't run.
  check(
    architect['extract-i18n']?.builder ===
      '@blotch/angular-lynx-build:extract-i18n',
    `angular.json's extract-i18n target uses ${JSON.stringify(architect['extract-i18n']?.builder)}, not @blotch/angular-lynx-build:extract-i18n. \`ng add\` didn't add it.`,
  );
  // `ng serve` writes LynxLogger's output to .dev-logs.
  check(
    /^\.dev-logs$/m.test(readFileSync(path.join(appDir, '.gitignore'), 'utf8')),
    "`ng add` didn't add .dev-logs to .gitignore.",
  );
  // pnpm 11 and later fail `pnpm add`, and an install without node_modules,
  // until every dependency's install script is allowed or denied, and
  // Angular's build tools have some. Other package managers get no pnpm file.
  const pnpmSettings = path.join(appDir, 'pnpm-workspace.yaml');
  if (packageManager === 'pnpm') {
    const text = existsSync(pnpmSettings)
      ? readFileSync(pnpmSettings, 'utf8')
      : '';
    check(
      /^allowBuilds:$/m.test(text) && /^ +esbuild: false$/m.test(text),
      "`ng add` didn't deny the install scripts of Angular's build tools in pnpm-workspace.yaml's allowBuilds, so the app's first `pnpm add` fails with ERR_PNPM_IGNORED_BUILDS.",
    );
  } else {
    check(
      !existsSync(pnpmSettings),
      `\`ng add\` wrote pnpm-workspace.yaml into an app that uses ${packageManager}.`,
    );
  }
  check(
    workspace.cli?.schematicCollections?.[0] === '@blotch/angular-lynx',
    `angular.json's cli.schematicCollections is ${JSON.stringify(workspace.cli?.schematicCollections)}, so \`ng generate component\` wouldn't make Lynx components.`,
  );
  // Angular's `optimization` picks the mode; `ng add` adds no option of its
  // own to the configurations.
  const configurations = architect['build']?.configurations ?? {};
  check(
    Object.values(configurations).every((options) => !('mode' in options)),
    "angular.json's build configurations have a `mode` option, which Angular doesn't know.",
  );
  checkOwnRange(
    pkg.devDependencies,
    '@blotch/angular-lynx-build',
    version,
    '`ng add`',
  );
  // The builders bring rspeedy and its plugins, as @angular/build brings
  // esbuild and Vite.
  const extras = ['@lynx-js/rspeedy', '@lynx-js/qrcode-rsbuild-plugin'].filter(
    (name) => pkg.devDependencies?.[name] ?? pkg.dependencies?.[name],
  );
  check(
    extras.length === 0,
    `\`ng add\` added build tools the app doesn't need: ${extras.join(', ')}.`,
  );
  const mainTs = readFileSync(path.join(appDir, 'src/main.ts'), 'utf8');
  check(
    /import\s*\{[^}]*\bbootstrapApplication\b[^}]*\}\s*from\s*'@blotch\/angular-lynx'/.test(
      mainTs,
    ),
    "src/main.ts doesn't import bootstrapApplication from '@blotch/angular-lynx'.",
  );
  const appTs = readFileSync(path.join(appDir, 'src/app/app.ts'), 'utf8');
  check(
    /import\s*\{[^}]*\bLYNX_ELEMENTS\b[^}]*\}\s*from\s*'@blotch\/angular-lynx'/.test(
      appTs,
    ),
    "src/app/app.ts doesn't import LYNX_ELEMENTS from '@blotch/angular-lynx', so its template won't compile.",
  );
  // `ng new` writes the root component's template, styles and test as separate
  // files (app.html, app.css and app.spec.ts since Angular 20, and
  // app.component.* before that). ng add inlines the template in app.ts, so
  // the leftovers are dead code.
  const leftovers = [
    'app.component.ts',
    'app.component.html',
    'app.component.css',
    'app.component.spec.ts',
    'app.html',
    'app.css',
  ].filter((file) => existsSync(path.join(appDir, 'src/app', file)));
  check(
    leftovers.length === 0,
    `\`ng add\` left these \`ng new\` files behind in src/app: ${leftovers.join(', ')}.`,
  );
  // ng new's spec tests the browser template, so ng add rewrites it for the
  // Lynx one rather than deleting it: a fresh app with no tests fails
  // `ng test` (#351). runFreshAppTests runs it.
  const appSpec = path.join(appDir, 'src/app/app.spec.ts');
  check(
    existsSync(appSpec) &&
      readFileSync(appSpec, 'utf8').includes("querySelector('text')"),
    "`ng add` didn't rewrite src/app/app.spec.ts for the Lynx template.",
  );
  console.log(
    '✓ the project has the AngularLynx builders and schematics, and Lynx bootstrap files',
  );
};

/**
 * Our packages in a generated app, and the package that depends on each. The
 * rsbuild plugin and the native builder are dependencies of the builders, not
 * of the app, so they are found the way Node finds them from there: pnpm
 * doesn't link them into the app's own node_modules.
 */
const OUR_RUNTIME_PACKAGES = [
  { name: '@blotch/angular-lynx' },
  { name: '@blotch/angular-lynx-build' },
  {
    name: '@blotch/rsbuild-plugin-angular-lynx',
    from: '@blotch/angular-lynx-build',
  },
  {
    name: '@blotch/angular-lynx-native',
    from: '@blotch/angular-lynx-build',
  },
];

const findManifest = (
  appDir: string,
  { name, from }: { name: string; from?: string },
) => {
  const appManifest = path.join(appDir, 'package.json');
  const parent = from
    ? realpathSync(path.join(appDir, 'node_modules', from, 'package.json'))
    : appManifest;
  try {
    return createRequire(parent).resolve(`${name}/package.json`);
  } catch {
    return undefined;
  }
};

type PackageLock = {
  packages: Record<
    string,
    { version?: string; resolved?: string; hasInstallScript?: boolean }
  >;
};

const checkInstalledPackages = (
  appDir: string,
  options: ScaffoldOptions,
  registry: Registry,
  installOutput: string,
) => {
  for (const pkg of OUR_RUNTIME_PACKAGES) {
    const { name } = pkg;
    const manifest = findManifest(appDir, pkg);
    check(manifest, `${name} isn't installed in the generated app.`);
    const { version } = readJson<PackageJson>(manifest);
    check(
      version === options.version,
      `${name}@${version} is installed, but this run tests ${options.version}. A version range in ng-add/versions.ts or the scaffolder doesn't match.`,
    );
  }

  if (options.packageManager === 'npm') {
    const lock = readJson<PackageLock>(path.join(appDir, 'package-lock.json'));
    for (const [location, entry] of Object.entries(lock.packages)) {
      if (!location.startsWith('node_modules/@blotch/')) {
        continue;
      }
      const name = location.slice('node_modules/'.length);
      check(
        entry.resolved?.startsWith(registry.url) ?? false,
        `${name} was installed from ${entry.resolved}, not from ${registry.url}.`,
      );
      // npm 11 skips dependencies' install scripts unless the user approves
      // them, so our packages must work without one. The plugin's postinstall
      // patch broke every 22.2.x install this way.
      check(
        !entry.hasInstallScript,
        `${name} has an install script. npm 11 doesn't run dependencies' install scripts by default, so it must not rely on one.`,
      );
    }
  }

  // npm 11 lists dependencies whose install scripts it skipped. None of ours
  // may be among them.
  const skipped = stripAnsi(installOutput)
    .split('\n')
    .filter((line) => /install-scripts/.test(line) && /@blotch\//.test(line));
  check(
    skipped.length === 0,
    `npm skipped install scripts of our packages:\n${skipped.join('\n')}`,
  );
  console.log(
    `✓ ${OUR_RUNTIME_PACKAGES.map(({ name }) => name).join(', ')} are installed at ${options.version} from ${registry.url}, with no install scripts`,
  );
};

/**
 * Renders the generated hello component in the root component.
 */
const useHelloInApp = (appDir: string) => {
  const appTsPath = path.join(appDir, 'src/app/app.ts');
  let appTs = readFileSync(appTsPath, 'utf8');
  appTs = `import { Hello } from './hello/hello';\n${appTs}`;
  appTs = appTs.replace('imports: [', 'imports: [Hello, ');
  appTs = appTs.replace(
    '<router-outlet />',
    '<app-hello />\n        <router-outlet />',
  );
  check(
    appTs.includes('<app-hello />') && appTs.includes('imports: [Hello, '),
    "Couldn't add <app-hello /> to src/app/app.ts; the template ng add generates has changed shape. Update useHelloInApp() in packages/e2e/src/scaffold.ts.",
  );
  writeFileSync(appTsPath, appTs);
};

/**
 * Replaces the generated hello component with the counter fixture and adds
 * lazy-loaded routes, for the checks in Layers 3 and 6.
 */
const applyFixtures = (appDir: string, tailwind: '3' | '4' | false) => {
  if (tailwind) {
    addUiTheme(appDir, tailwind);
  }
  copyFileSync(
    path.join(FIXTURES_DIR, 'counter.ts'),
    path.join(appDir, 'src/app/hello/hello.ts'),
  );
  for (const file of ['tailwind-card.ts', 'tailwind-card.html']) {
    copyFileSync(
      path.join(FIXTURES_DIR, file),
      path.join(appDir, 'src/app/hello', file),
    );
  }
  for (const file of [
    'lazy-route.ts',
    'gestures.ts',
    'storage.ts',
    'canvas.ts',
    'linking.ts',
    'photo.ts',
    'webview.ts',
    'video-toggle.ts',
    'overlays.ts',
    'contacts.ts',
    'audio.ts',
    'places.ts',
    'globals.ts',
    'recycled-list.ts',
  ]) {
    copyFileSync(
      path.join(FIXTURES_DIR, file),
      path.join(appDir, 'src/app', file),
    );
  }
  provideHttpClientInApp(appDir);
  addEnvironments(appDir);
  // The generated test checks the generated template, which the fixture
  // replaced. It already passed in its own step.
  rmSync(path.join(appDir, 'src/app/hello/hello.spec.ts'), { force: true });
  writeFileSync(
    path.join(appDir, 'src/app/hello/hello.test.ts'),
    readFileSync(path.join(FIXTURES_DIR, 'counter.test.ts'), 'utf8'),
  );
  writeFileSync(
    path.join(appDir, 'src/app/app.routes.ts'),
    `import type { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: 'lazy',
    loadComponent: () => import('./lazy-route').then((m) => m.LazyRoute),
  },
  {
    path: 'gestures',
    loadComponent: () => import('./gestures').then((m) => m.GesturesRoute),
  },
  {
    path: 'storage',
    loadComponent: () => import('./storage').then((m) => m.StorageRoute),
  },
  {
    path: 'canvas',
    loadComponent: () => import('./canvas').then((m) => m.CanvasRoute),
  },
  {
    path: 'linking',
    loadComponent: () => import('./linking').then((m) => m.LinkingRoute),
  },
  {
    path: 'photo',
    loadComponent: () => import('./photo').then((m) => m.PhotoRoute),
  },
  {
    path: 'webview',
    loadComponent: () => import('./webview').then((m) => m.WebViewRoute),
  },
  {
    path: 'video-toggle',
    loadComponent: () =>
      import('./video-toggle').then((m) => m.VideoToggleRoute),
  },
  {
    path: 'overlays',
    loadComponent: () => import('./overlays').then((m) => m.OverlaysRoute),
  },
  {
    path: 'contacts',
    loadComponent: () => import('./contacts').then((m) => m.ContactsRoute),
  },
  {
    path: 'audio',
    loadComponent: () => import('./audio').then((m) => m.AudioRoute),
  },
  {
    path: 'places',
    loadComponent: () => import('./places').then((m) => m.PlacesRoute),
  },
  {
    path: 'globals',
    loadComponent: () => import('./globals').then((m) => m.GlobalsRoute),
  },
  {
    path: 'recycled-list',
    loadComponent: () =>
      import('./recycled-list').then((m) => m.RecycledListRoute),
  },
];
`,
  );
};

/**
 * Adds the UI components' theme the way `dolan init` and its next steps do,
 * from packages/ui, which dolan copies the files from. tailwind-card.html
 * uses a theme color with an opacity modifier, which needs the theme and the
 * app's own Tailwind build:
 *
 * - Tailwind 4: copies default.css and tailwind.css to src/styles, and
 *   imports both after Tailwind in styles.css. The build turns the modifier's
 *   color-mix() into rgba() from the color's -rgb channels.
 * - Tailwind 3: copies default.css and tailwind-plugin.ts, adds the plugin to
 *   tailwind.config.ts and imports default.css in styles.css.
 */
/**
 * Keeps the fixtures' text at Lynx's 14px, which their layout was made for.
 * The theme makes the page's font size 16px, and a `<text>` with no size of
 * its own takes it on native too (issues #673 and #685: it inherits its
 * parent's, which is the page's here), so the fixtures' buttons and lines
 * grew. Each "Open …" button shows another page below the
 * first, and on CI's 320x640 Android emulator the later buttons ended up
 * below the screen, where Maestro couldn't find them. An app's own `text`
 * rule wins over what the `<text>` inherits, as it does here. The text's size isn't what
 * the fixtures check.
 */
const FIXTURE_TEXT_SIZE = `
/* The E2E fixtures are laid out for 14px text (see scaffold.ts). */
text {
  font-size: 14px;
}
`;

const addUiTheme = (appDir: string, tailwind: '3' | '4') => {
  const themeDir = path.join(appDir, 'src/styles');
  mkdirSync(themeDir, { recursive: true });
  const stylesPath = path.join(appDir, 'src/styles.css');
  const styles = readFileSync(stylesPath, 'utf8');

  if (tailwind === '4') {
    for (const file of ['default.css', 'tailwind.css']) {
      copyFileSync(
        path.join(REPO_ROOT, 'packages/ui/src/lib/theme', file),
        path.join(themeDir, file),
      );
    }
    writeFileSync(
      stylesPath,
      `${styles}@import './styles/default.css';\n@import './styles/tailwind.css';\n${FIXTURE_TEXT_SIZE}`,
    );
    return;
  }

  for (const file of ['default.css', 'tailwind-plugin.ts']) {
    copyFileSync(
      path.join(REPO_ROOT, 'packages/ui/src/lib/theme', file),
      path.join(themeDir, file),
    );
  }

  const configPath = path.join(appDir, 'tailwind.config.ts');
  let config = readFileSync(configPath, 'utf8');
  config = `import { blotchPlugin } from './src/styles/tailwind-plugin';\n${config}`;
  config = config.replace(
    'presets: [preset],',
    'presets: [preset],\n  plugins: [blotchPlugin],',
  );
  check(
    config.includes('plugins: [blotchPlugin],'),
    "Couldn't add the UI theme's plugin to tailwind.config.ts; the config ng add generates has changed shape. Update addUiTheme() in packages/e2e/src/scaffold.ts.",
  );
  writeFileSync(configPath, config);

  // @import has to come before Tailwind's directives.
  writeFileSync(
    stylesPath,
    `@import './styles/default.css';\n${styles}${FIXTURE_TEXT_SIZE}`,
  );
};

/**
 * Where the prebuilt library fixture's sources go in the app, as
 * `ng generate library` puts a workspace library's.
 */
const PREBUILT_LIBRARY_DIR = 'projects/e2e-prebuilt-library';

/**
 * Compiles the prebuilt library fixture (fixtures/prebuilt-library), which
 * canvas.ts uses, and points the app's `paths` at its `dist`, as the Angular
 * CLI does for a workspace library. It's compiled the way ng-packagr compiles
 * one, with the app's own `ngc`, so the app's build gets its components the
 * way it gets a package's from npm: already compiled, for Angular's linker
 * (issue #240).
 */
const addPrebuiltLibrary = async (
  appDir: string,
  pm: ReturnType<typeof packageManagerCommands>,
  exec: (command: string, args: string[]) => Promise<{ output: string }>,
) => {
  const libraryDir = path.join(appDir, PREBUILT_LIBRARY_DIR);
  cpSync(path.join(FIXTURES_DIR, 'prebuilt-library'), libraryDir, {
    recursive: true,
  });
  await exec(
    ...pm.exec('ngc', ['-p', `${PREBUILT_LIBRARY_DIR}/tsconfig.json`]),
  );
  copyFileSync(
    path.join(libraryDir, 'package.json'),
    path.join(libraryDir, 'dist', 'package.json'),
  );

  const tsconfigPath = path.join(appDir, 'tsconfig.json');
  const tsconfig = readFileSync(tsconfigPath, 'utf8');
  const withPaths = tsconfig.replace(
    '"compilerOptions": {',
    `"compilerOptions": {\n    "paths": { "e2e-prebuilt-library": ["./${PREBUILT_LIBRARY_DIR}/dist"] },`,
  );
  check(
    withPaths !== tsconfig,
    "Couldn't add the prebuilt library to tsconfig.json's paths; the tsconfig ng new generates has changed shape. Update addPrebuiltLibrary() in packages/e2e/src/scaffold.ts.",
  );
  writeFileSync(tsconfigPath, withPaths);
};

/**
 * Adds `provideHttpClient()` to the app config `ng add` wrote, as an app that
 * uses HttpClient does. The counter fixture loads JSON with it.
 */
const provideHttpClientInApp = (appDir: string) => {
  const configPath = path.join(appDir, 'src/app/app.config.ts');
  let config = readFileSync(configPath, 'utf8');
  config = `import { provideHttpClient } from '@angular/common/http';\n${config}`;
  config = config.replace(
    'provideRouter(routes),',
    'provideRouter(routes),\n    provideHttpClient(),',
  );
  check(
    config.includes('provideHttpClient(),'),
    "Couldn't add provideHttpClient() to src/app/app.config.ts; the config ng add generates has changed shape. Update provideHttpClientInApp() in packages/e2e/src/scaffold.ts.",
  );
  writeFileSync(configPath, config);
};

/**
 * The environment file the counter fixture reads its HTTP URL from, and the
 * file the production configuration replaces it with through angular.json's
 * `fileReplacements`. That one is outside the app, as environments a
 * monorepo's apps share are (issue #175). Every layer that renders the app
 * builds the production configuration.
 */
const E2E_ENVIRONMENT = {
  replace: 'src/environments/environment.ts',
  with: '../environments/environment.e2e.ts',
} as const;

/**
 * Adds the app's environment files and has the production configuration
 * replace one with the other (see {@link E2E_ENVIRONMENT}).
 */
const addEnvironments = (appDir: string) => {
  for (const [fixture, file] of [
    ['environment.ts', E2E_ENVIRONMENT.replace],
    ['environment.e2e.ts', E2E_ENVIRONMENT.with],
  ] as const) {
    mkdirSync(path.dirname(path.join(appDir, file)), { recursive: true });
    copyFileSync(path.join(FIXTURES_DIR, fixture), path.join(appDir, file));
  }

  const workspacePath = path.join(appDir, 'angular.json');
  const workspace = readJson<{
    projects: Record<
      string,
      {
        architect?: Record<
          string,
          { configurations?: Record<string, Record<string, unknown>> }
        >;
      }
    >;
  }>(workspacePath);
  const production = Object.values(workspace.projects)[0]?.architect?.['build']
    ?.configurations?.['production'];
  check(
    production !== undefined,
    "angular.json's build target has no production configuration; the project `ng new` generates has changed shape. Update addEnvironments() in packages/e2e/src/scaffold.ts.",
  );
  production['fileReplacements'] = [E2E_ENVIRONMENT];
  writeFileSync(workspacePath, `${JSON.stringify(workspace, null, 2)}\n`);
};

/**
 * The packages the `intl` option needs for `Collator`: FormatJS's two that
 * every API reads locales with. Collator itself is ours, so it needs no more.
 */
const INTL_PACKAGES = [
  '@formatjs/intl-getcanonicallocales',
  '@formatjs/intl-locale',
] as const;

/**
 * Turns the `intl` build option on, for the dev server and the production
 * build, and installs what it needs, at the ranges the build plugin's peer
 * dependencies allow. `Collator` needs the fewest packages, and the runtime
 * it sets up is the module every `intl` list imports. Only an app that
 * installed the build plugin builds that module from `node_modules`, where
 * nothing else in the build spells out its Unicode property escapes, which
 * the main thread's bytecode compiler rejects (issue #316). The repository's
 * examples load it from the workspace, so they can't catch it.
 */
const addIntl = async (
  appDir: string,
  pm: PackageManagerCommands,
  exec: (command: string, args: string[]) => Promise<{ output: string }>,
) => {
  step("Layer 2: turn the intl option on, with FormatJS's base packages");
  const { peerDependencies = {} } = readJson<{
    peerDependencies?: Record<string, string>;
  }>(path.join(REPO_ROOT, 'packages/rsbuild-plugin-angular-lynx/package.json'));
  await exec(
    ...pm.add(
      INTL_PACKAGES.map((name) => {
        const range = peerDependencies[name];
        check(
          range !== undefined,
          `The build plugin has no peer dependency on ${name}, which the intl option's Collator needs. Update INTL_PACKAGES in packages/e2e/src/scaffold.ts.`,
        );
        return `${name}@${range}`;
      }),
    ),
  );

  const workspacePath = path.join(appDir, 'angular.json');
  const workspace = readJson<{
    projects: Record<
      string,
      { architect?: Record<string, { options?: Record<string, unknown> }> }
    >;
  }>(workspacePath);
  const options = Object.values(workspace.projects)[0]?.architect?.['build']
    ?.options;
  check(
    options !== undefined,
    "angular.json's build target has no options; the project `ng new` generates has changed shape. Update addIntl() in packages/e2e/src/scaffold.ts.",
  );
  options['intl'] = ['Collator'];
  writeFileSync(workspacePath, `${JSON.stringify(workspace, null, 2)}\n`);
};

/**
 * Gives the app a shortcut, so the native builds compile what the generator
 * writes for one: App Intents on iOS, which Xcode's App Intents step also
 * reads the title and phrases out of, and static shortcut resources on
 * Android. Both are source the generator writes as text, so only a build
 * shows whether a new Xcode or Android Gradle plugin still takes it. The
 * title has the characters that need escaping in Swift and in Android's
 * resources.
 */
const addShortcut = (appDir: string) => {
  step('Layer 2: add a shortcut for the native builds to compile');
  const workspacePath = path.join(appDir, 'angular.json');
  const workspace = readJson<{
    projects: Record<
      string,
      { architect?: Record<string, { options?: Record<string, unknown> }> }
    >;
  }>(workspacePath);
  const options = Object.values(workspace.projects)[0]?.architect?.['build']
    ?.options;
  check(
    options !== undefined,
    "angular.json's build target has no options; the project `ng new` generates has changed shape. Update addShortcut() in packages/e2e/src/scaffold.ts.",
  );
  options['shortcuts'] = [
    {
      id: 'open-counter',
      title: 'Open the "counter" & don\'t stop',
      phrases: ['Open the counter in {appName}'],
      route: '/',
      symbol: 'plus.circle',
    },
  ];
  writeFileSync(workspacePath, `${JSON.stringify(workspace, null, 2)}\n`);
};

/**
 * Gives the app the camera permission, which keeps LynxBarcodeScanner's
 * module in the native projects (issue #917), so the native builds compile
 * it: VisionKit's scanner on iOS, and Google's code scanner with its Play
 * services library on Android. The photo page (fixtures/photo.ts) calls it.
 * compile-features.ts builds a variant without it, as most apps are.
 */
const addCameraPermission = (appDir: string) => {
  step('Layer 2: add the camera permission for the native builds to compile');
  const workspacePath = path.join(appDir, 'angular.json');
  const workspace = readJson<{
    projects: Record<
      string,
      { architect?: Record<string, { options?: Record<string, unknown> }> }
    >;
  }>(workspacePath);
  const options = Object.values(workspace.projects)[0]?.architect?.['build']
    ?.options;
  check(
    options !== undefined,
    "angular.json's build target has no options; the project `ng new` generates has changed shape. Update addCameraPermission() in packages/e2e/src/scaffold.ts.",
  );
  options['permissions'] = {
    ...(options['permissions'] as Record<string, string> | undefined),
    camera: 'Scans the codes in the end-to-end tests',
  };
  writeFileSync(workspacePath, `${JSON.stringify(workspace, null, 2)}\n`);
};

/**
 * Gives the app `permissions.savePhotos`, which keeps LynxPhotoLibrary's
 * module in the native projects (issue #927): the photo page's "Save" adds a
 * photo with it (native/save-photo.yaml). compile-features.ts builds a
 * variant without it, as most apps are.
 */
const addSavePhotosPermission = (appDir: string) => {
  step('Layer 2: add savePhotos, so the native builds keep the photo library');
  const workspacePath = path.join(appDir, 'angular.json');
  const workspace = readJson<{
    projects: Record<
      string,
      { architect?: Record<string, { options?: Record<string, unknown> }> }
    >;
  }>(workspacePath);
  const options = Object.values(workspace.projects)[0]?.architect?.['build']
    ?.options;
  check(
    options !== undefined,
    "angular.json's build target has no options; the project `ng new` generates has changed shape. Update addSavePhotosPermission() in packages/e2e/src/scaffold.ts.",
  );
  options['permissions'] = {
    ...(options['permissions'] as Record<string, string> | undefined),
    savePhotos: 'Saves a photo in the end-to-end tests',
  };
  writeFileSync(workspacePath, `${JSON.stringify(workspace, null, 2)}\n`);
};

/**
 * Turns on angular.json's `motion`, so the native builds keep the motion
 * module, which only a build shows still compiles and links (#920).
 * native/motion.yaml reads the sensors through it. compile-features.ts
 * builds the shells without it, as most apps get them.
 */
const addMotion = (appDir: string) => {
  step('Layer 2: read the motion sensors, for the native builds');
  const workspacePath = path.join(appDir, 'angular.json');
  const workspace = readJson<{
    projects: Record<
      string,
      { architect?: Record<string, { options?: Record<string, unknown> }> }
    >;
  }>(workspacePath);
  const options = Object.values(workspace.projects)[0]?.architect?.['build']
    ?.options;
  check(
    options !== undefined,
    "angular.json's build target has no options; the project `ng new` generates has changed shape. Update addMotion() in packages/e2e/src/scaffold.ts.",
  );
  options['motion'] = true;
  writeFileSync(workspacePath, `${JSON.stringify(workspace, null, 2)}\n`);
};

/**
 * Turns on angular.json's `backgroundAudio`, so the native builds keep
 * Android's background playback service and write iOS's audio background
 * mode (#928). native/play-audio.yaml plays a track through the home screen
 * with them. compile-features.ts builds the shells without it, as most apps
 * get them.
 */
const addBackgroundAudio = (appDir: string) => {
  step('Layer 2: play audio in the background, for the native builds');
  const workspacePath = path.join(appDir, 'angular.json');
  const workspace = readJson<{
    projects: Record<
      string,
      { architect?: Record<string, { options?: Record<string, unknown> }> }
    >;
  }>(workspacePath);
  const options = Object.values(workspace.projects)[0]?.architect?.['build']
    ?.options;
  check(
    options !== undefined,
    "angular.json's build target has no options; the project `ng new` generates has changed shape. Update addBackgroundAudio() in packages/e2e/src/scaffold.ts.",
  );
  options['backgroundAudio'] = true;
  writeFileSync(workspacePath, `${JSON.stringify(workspace, null, 2)}\n`);
};

/**
 * Asks for biometrics, so the native builds keep the shells' biometrics
 * module, which only an app with `permissions.biometrics` has (#918): the
 * storage page reports what LynxBiometrics sees, and its secure reads go
 * through the module's store too. compile-features.ts builds a project
 * without it.
 */
const addBiometrics = (appDir: string) => {
  step('Layer 2: ask for biometrics, so the native builds keep their module');
  const workspacePath = path.join(appDir, 'angular.json');
  const workspace = readJson<{
    projects: Record<
      string,
      { architect?: Record<string, { options?: Record<string, unknown> }> }
    >;
  }>(workspacePath);
  const options = Object.values(workspace.projects)[0]?.architect?.['build']
    ?.options;
  check(
    options !== undefined,
    "angular.json's build target has no options; the project `ng new` generates has changed shape. Update addBiometrics() in packages/e2e/src/scaffold.ts.",
  );
  options['permissions'] = {
    ...(options['permissions'] as Record<string, string> | undefined),
    biometrics: 'Checks that the E2E app reaches Face ID',
  };
  writeFileSync(workspacePath, `${JSON.stringify(workspace, null, 2)}\n`);
};

/**
 * Turns on both parts of angular.json's `wifi`, with the location permission
 * reading the network needs, so the native builds keep the shells' Wi-Fi
 * module and the iOS one its two entitlements (#923), which only a build
 * shows still compile and sign. native/wifi.yaml reads the network.
 * compile-features.ts builds the shells without it, and with `join` alone.
 */
const addWifi = (appDir: string) => {
  step('Layer 2: turn on wifi, so the native builds keep their module');
  const workspacePath = path.join(appDir, 'angular.json');
  const workspace = readJson<{
    projects: Record<
      string,
      { architect?: Record<string, { options?: Record<string, unknown> }> }
    >;
  }>(workspacePath);
  const options = Object.values(workspace.projects)[0]?.architect?.['build']
    ?.options;
  check(
    options !== undefined,
    "angular.json's build target has no options; the project `ng new` generates has changed shape. Update addWifi() in packages/e2e/src/scaffold.ts.",
  );
  options['permissions'] = {
    ...(options['permissions'] as Record<string, string> | undefined),
    location: 'Checks that the E2E app reads the Wi-Fi network',
  };
  options['wifi'] = { join: true, readCurrentNetwork: true };
  writeFileSync(workspacePath, `${JSON.stringify(workspace, null, 2)}\n`);
};

/**
 * Asks for tracking, so the native builds keep the shells' tracking module
 * and the Android one Google Play's advertising ID library (#935), which
 * only a build shows still compiles and links. native/tracking.yaml shows
 * App Tracking Transparency's prompt. compile-features.ts builds the shells
 * without it, as most apps get them.
 */
const addTracking = (appDir: string) => {
  step('Layer 2: ask for tracking, so the native builds keep their module');
  const workspacePath = path.join(appDir, 'angular.json');
  const workspace = readJson<{
    projects: Record<
      string,
      { architect?: Record<string, { options?: Record<string, unknown> }> }
    >;
  }>(workspacePath);
  const options = Object.values(workspace.projects)[0]?.architect?.['build']
    ?.options;
  check(
    options !== undefined,
    "angular.json's build target has no options; the project `ng new` generates has changed shape. Update addTracking() in packages/e2e/src/scaffold.ts.",
  );
  options['permissions'] = {
    ...(options['permissions'] as Record<string, string> | undefined),
    tracking: 'Checks that the E2E app reaches the tracking prompt',
  };
  writeFileSync(
    workspacePath,
    `${JSON.stringify(workspace, null, 2)}
`,
  );
};

/**
 * Turns on angular.json's `filePicker`, so the native builds keep the
 * shells' file picker module (#924), which only a build shows still
 * compiles, and native/file-picker.yaml opens its picker. compile-features.ts
 * builds the shells without it, as most apps get them.
 */
const addFilePicker = (appDir: string) => {
  step('Layer 2: let the person pick files, for the native builds');
  const workspacePath = path.join(appDir, 'angular.json');
  const workspace = readJson<{
    projects: Record<
      string,
      { architect?: Record<string, { options?: Record<string, unknown> }> }
    >;
  }>(workspacePath);
  const options = Object.values(workspace.projects)[0]?.architect?.['build']
    ?.options;
  check(
    options !== undefined,
    "angular.json's build target has no options; the project `ng new` generates has changed shape. Update addFilePicker() in packages/e2e/src/scaffold.ts.",
  );
  options['filePicker'] = true;
  writeFileSync(workspacePath, `${JSON.stringify(workspace, null, 2)}\n`);
};

/**
 * Turns on angular.json's `storeReview`, so the native builds keep the store
 * review module, and the Android one Google Play's review library, which only
 * a build shows still compiles and links. native/store-review.yaml asks for
 * the prompt. compile-features.ts builds the shells without it, as most apps
 * get them.
 */
const addStoreReview = (appDir: string) => {
  step('Layer 2: ask for ratings in the app, for the native builds');
  const workspacePath = path.join(appDir, 'angular.json');
  const workspace = readJson<{
    projects: Record<
      string,
      { architect?: Record<string, { options?: Record<string, unknown> }> }
    >;
  }>(workspacePath);
  const options = Object.values(workspace.projects)[0]?.architect?.['build']
    ?.options;
  check(
    options !== undefined,
    "angular.json's build target has no options; the project `ng new` generates has changed shape. Update addStoreReview() in packages/e2e/src/scaffold.ts.",
  );
  options['storeReview'] = true;
  writeFileSync(workspacePath, `${JSON.stringify(workspace, null, 2)}\n`);
};

/**
 * Turns on angular.json's `calendar`, so the native builds keep the calendar
 * module, which only a build shows still compiles. native/calendar.yaml opens
 * the event editor. compile-features.ts builds the shells without it, as most
 * apps get them.
 */
const addCalendar = (appDir: string) => {
  step('Layer 2: add events to the calendar, for the native builds');
  const workspacePath = path.join(appDir, 'angular.json');
  const workspace = readJson<{
    projects: Record<
      string,
      { architect?: Record<string, { options?: Record<string, unknown> }> }
    >;
  }>(workspacePath);
  const options = Object.values(workspace.projects)[0]?.architect?.['build']
    ?.options;
  check(
    options !== undefined,
    "angular.json's build target has no options; the project `ng new` generates has changed shape. Update addCalendar() in packages/e2e/src/scaffold.ts.",
  );
  options['calendar'] = true;
  writeFileSync(workspacePath, `${JSON.stringify(workspace, null, 2)}\n`);
};

/**
 * Turns on angular.json's `signInWithApple`, so the iOS build keeps the Sign
 * in with Apple module and writes its entitlement (#932): only a build shows
 * the module compiles and that the Simulator app still signs with the
 * entitlement and no team. native/apple-sign-in.yaml opens the sheet.
 * compile-features.ts builds the shells without it, as most apps get them.
 */
const addSignInWithApple = (appDir: string) => {
  step('Layer 2: offer Sign in with Apple, for the native builds');
  const workspacePath = path.join(appDir, 'angular.json');
  const workspace = readJson<{
    projects: Record<
      string,
      { architect?: Record<string, { options?: Record<string, unknown> }> }
    >;
  }>(workspacePath);
  const options = Object.values(workspace.projects)[0]?.architect?.['build']
    ?.options;
  check(
    options !== undefined,
    "angular.json's build target has no options; the project `ng new` generates has changed shape. Update addSignInWithApple() in packages/e2e/src/scaffold.ts.",
  );
  options['signInWithApple'] = true;
  writeFileSync(workspacePath, `${JSON.stringify(workspace, null, 2)}\n`);
};

/**
 * Turns on angular.json's `shareTarget`, so the native builds keep the share
 * target module, Android's intent filters and the iOS Share Extension with
 * its App Group (#936): only a build shows that the extension's target
 * compiles, is embedded in the app and signs with the App Group and no team
 * on the Simulator. compile-features.ts builds the shells without it, as
 * most apps get them.
 */
const addShareTarget = (appDir: string) => {
  step('Layer 2: receive shares from other apps, for the native builds');
  const workspacePath = path.join(appDir, 'angular.json');
  const workspace = readJson<{
    projects: Record<
      string,
      { architect?: Record<string, { options?: Record<string, unknown> }> }
    >;
  }>(workspacePath);
  const options = Object.values(workspace.projects)[0]?.architect?.['build']
    ?.options;
  check(
    options !== undefined,
    "angular.json's build target has no options; the project `ng new` generates has changed shape. Update addShareTarget() in packages/e2e/src/scaffold.ts.",
  );
  options['shareTarget'] = {
    mimeTypes: ['text/plain', 'text/uri-list', 'image/*'],
  };
  writeFileSync(workspacePath, `${JSON.stringify(workspace, null, 2)}\n`);
};

/**
 * Asks to read the address book (`permissions.contacts`), so the native
 * builds keep the shells' module that reads it (#925), which contacts.yaml's
 * "Read contacts" (fixtures/contacts.ts) runs. The picker is in every app. compile-features.ts
 * builds the shells without it, as most apps get them.
 */
const addContacts = (appDir: string) => {
  step(
    'Layer 2: ask to read the contacts, so the native builds keep the module',
  );
  const workspacePath = path.join(appDir, 'angular.json');
  const workspace = readJson<{
    projects: Record<
      string,
      { architect?: Record<string, { options?: Record<string, unknown> }> }
    >;
  }>(workspacePath);
  const options = Object.values(workspace.projects)[0]?.architect?.['build']
    ?.options;
  check(
    options !== undefined,
    "angular.json's build target has no options; the project `ng new` generates has changed shape. Update addContacts() in packages/e2e/src/scaffold.ts.",
  );
  options['permissions'] = {
    ...(options['permissions'] as Record<string, string> | undefined),
    contacts: 'Finds your friends in the end-to-end tests',
  };
  writeFileSync(workspacePath, `${JSON.stringify(workspace, null, 2)}\n`);
};

/**
 * Asks for the microphone (`permissions.microphone`), so the native builds
 * keep the shells' audio recorder module (#922): only a build shows the
 * modules compile. No flow records, since a recording needs the microphone's
 * prompt answered: the runtime's and the testing library's specs cover it.
 * compile-features.ts builds the shells without it, as most apps get them.
 */
const addMicrophone = (appDir: string) => {
  step(
    'Layer 2: ask for the microphone, so the native builds keep the recorder',
  );
  const workspacePath = path.join(appDir, 'angular.json');
  const workspace = readJson<{
    projects: Record<
      string,
      { architect?: Record<string, { options?: Record<string, unknown> }> }
    >;
  }>(workspacePath);
  const options = Object.values(workspace.projects)[0]?.architect?.['build']
    ?.options;
  check(
    options !== undefined,
    "angular.json's build target has no options; the project `ng new` generates has changed shape. Update addMicrophone() in packages/e2e/src/scaffold.ts.",
  );
  options['permissions'] = {
    ...(options['permissions'] as Record<string, string> | undefined),
    microphone: 'Records voice notes in the end-to-end tests',
  };
  writeFileSync(workspacePath, `${JSON.stringify(workspace, null, 2)}\n`);
};

/**
 * Asks for NFC (`permissions.nfc`), so the native builds keep the shells'
 * NFC module and the iOS build writes its entitlement (#921): only a build
 * shows the modules compile, and that the Simulator app still signs with
 * the entitlement and no team. Neither the Simulator nor CI's emulator has
 * a reader, so no flow taps a tag: the runtime's and the testing library's
 * specs cover the sessions. compile-features.ts builds the shells without
 * it, as most apps get them.
 */
const addNfc = (appDir: string) => {
  step('Layer 2: ask for NFC, so the native builds keep their module');
  const workspacePath = path.join(appDir, 'angular.json');
  const workspace = readJson<{
    projects: Record<
      string,
      { architect?: Record<string, { options?: Record<string, unknown> }> }
    >;
  }>(workspacePath);
  const options = Object.values(workspace.projects)[0]?.architect?.['build']
    ?.options;
  check(
    options !== undefined,
    "angular.json's build target has no options; the project `ng new` generates has changed shape. Update addNfc() in packages/e2e/src/scaffold.ts.",
  );
  options['permissions'] = {
    ...(options['permissions'] as Record<string, string> | undefined),
    nfc: 'Reads tags in the end-to-end tests',
  };
  writeFileSync(
    workspacePath,
    `${JSON.stringify(workspace, null, 2)}
`,
  );
};

/**
 * Asks for the location (`permissions.location`), so the native builds keep
 * the shells' geolocation module (#916), and geolocation.yaml finds the
 * phone where Maestro puts the simulator and the emulator. It asks for the
 * location all the time too (`permissions.locationAlways`), and turns on
 * `backgroundLocation`, which keep the shells' Always and area code and the
 * background watches' mode and service (#1007), for the places page's
 * flows. compile-features.ts builds the shells without any of it, and with
 * the location alone, as most apps get them.
 */
const addLocation = (appDir: string) => {
  step('Layer 2: ask for the location, so the native builds keep their module');
  const workspacePath = path.join(appDir, 'angular.json');
  const workspace = readJson<{
    projects: Record<
      string,
      { architect?: Record<string, { options?: Record<string, unknown> }> }
    >;
  }>(workspacePath);
  const options = Object.values(workspace.projects)[0]?.architect?.['build']
    ?.options;
  check(
    options !== undefined,
    "angular.json's build target has no options; the project `ng new` generates has changed shape. Update addLocation() in packages/e2e/src/scaffold.ts.",
  );
  options['permissions'] = {
    ...(options['permissions'] as Record<string, string> | undefined),
    location: 'Finds the phone in the end-to-end tests',
    locationAlways: 'Hears the phone reach an area in the end-to-end tests',
  };
  options['backgroundLocation'] = true;
  writeFileSync(workspacePath, `${JSON.stringify(workspace, null, 2)}\n`);
};

/**
 * Checks that the production build swapped in the replacing environment
 * file: each bundle holds its URL, and not the URL of the file it replaces.
 * Layers 3 and 6 then see the page load the JSON from that URL.
 */
const checkFileReplacement = (
  appDir: string,
  environments: readonly ('lynx' | 'web')[],
) => {
  /**
   * The URL an environment fixture holds.
   */
  const urlIn = (fixture: string) =>
    readFileSync(path.join(FIXTURES_DIR, fixture), 'utf8').match(
      /'(http:[^']+)'/,
    )![1]!;
  const replacingUrl = urlIn('environment.e2e.ts');
  const replacedUrl = urlIn('environment.ts');
  for (const environment of environments) {
    const bundle = readFileSync(
      path.join(appDir, 'dist', `main.${environment}.bundle`),
      'latin1',
    );
    check(
      bundle.includes(replacingUrl) && !bundle.includes(replacedUrl),
      `dist/main.${environment}.bundle was built from ${E2E_ENVIRONMENT.replace}, not from ${E2E_ENVIRONMENT.with}, which angular.json's production configuration replaces it with. The build ignored \`fileReplacements\` (issue #175).`,
    );
  }
  console.log(
    `✓ the production build replaced ${E2E_ENVIRONMENT.replace} with ${E2E_ENVIRONMENT.with}`,
  );
};

// Build tools color their output; match against plain text.
const stripAnsi = stripVTControlCharacters;

/**
 * Builds the app and checks the output. `environments` are the bundles the
 * build must produce; the builders build both the `lynx` and `web`
 * environments when the app has no lynx.config.ts.
 */
const buildApp = async (
  appDir: string,
  pm: PackageManagerCommands,
  registry: Registry,
  context: RunContext,
  environments: readonly ('lynx' | 'web')[],
) => {
  const { output } = await run(...pm.run('build'), {
    cwd: appDir,
    env: registry.env,
    logFile: context.logFile,
  });
  // The build can report failures while still exiting 0: rspeedy logs
  // `error` lines for some of them. TypeScript and Angular compiler
  // diagnostics (TS2307, NG8001, ...) fail the build since the plugin reports
  // them through rspack; matching them here as well keeps a regression of
  // that from passing silently.
  const errorLines = stripAnsi(output)
    .split('\n')
    .filter(
      (line) => /^\s*(error|✖)\s/i.test(line) || /\b(TS|NG)\d{4,5}:/.test(line),
    );
  check(
    errorLines.length === 0,
    `\`build\` exited 0 but logged errors:\n${errorLines.join('\n')}`,
  );
  for (const environment of environments) {
    const bundle = path.join(appDir, 'dist', `main.${environment}.bundle`);
    check(
      existsSync(bundle) && statSync(bundle).size > 0,
      `The build didn't produce a non-empty dist/main.${environment}.bundle.${environment === 'web' ? ' Check that the builders still build the `web` environment by default.' : ''}`,
    );
  }
  console.log(
    `✓ build produced ${environments.map((environment) => `main.${environment}.bundle`).join(' and ')}`,
  );
};

/**
 * Type-checks the app, templates included, with Angular's own compiler rather
 * than the build's: an `ng add` that generates code with type errors (as
 * 22.2.1's app.ts did) must fail the run even if the build plugin stops
 * reporting them.
 */
const typeCheck = async (
  appDir: string,
  pm: PackageManagerCommands,
  registry: Registry,
  context: RunContext,
) => {
  step('Layer 2: type-check with the Angular compiler');
  // ngc checks templates as well as TypeScript, under the strictTemplates
  // option `ng new` turns on.
  await run(...pm.exec('ngc', ['-p', 'tsconfig.app.json', '--noEmit']), {
    cwd: appDir,
    env: registry.env,
    logFile: context.logFile,
  });
  console.log('✓ the app type-checks, templates included');
};

/**
 * `LynxLogger` in a development bundle posts to the dev server that served
 * it, which writes each entry to `.dev-logs`. The bundle used to post to a
 * second server on the next port, and lost every entry once that port was
 * taken.
 */
const checkDevLogger = async (
  appDir: string,
  bundleUrl: string,
  bundle: Buffer,
) => {
  const logUrl = `${new URL(bundleUrl).origin}/__dev_logs`;
  check(
    bundle.includes(logUrl),
    `The development bundle doesn't post LynxLogger's entries to ${logUrl}, the dev server it came from.`,
  );
  const logFile = path.join(appDir, '.dev-logs');
  const response = await fetch(logUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      logs: [
        {
          level: 'log',
          timestamp: Date.now(),
          args: ['E2E log entry', { from: 'Layer 2' }],
        },
      ],
    }),
  });
  check(
    response.ok,
    `The dev server answered HTTP ${response.status} to a log entry at ${logUrl}.`,
  );
  await waitFor(
    `${logFile} to hold the posted entry`,
    () =>
      existsSync(logFile) &&
      /E2E log entry \{\s*"from": "Layer 2"\s*\}/.test(
        readFileSync(logFile, 'utf8'),
      ),
    { timeoutMs: 10_000 },
  );
  console.log(`✓ the dev server wrote a log entry from ${logUrl} to .dev-logs`);
};

const CHROME_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SAFARI_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';

/**
 * The web preview page is cross-origin isolated, which web-core needs for
 * `SharedArrayBuffer`, with the policy each browser can use: `credentialless`
 * where the browser knows it, so images and video from other servers load,
 * and `require-corp` for Safari, which reads `credentialless` as no policy
 * and would lose the isolation. The plugin rewrites the header rspeedy's own
 * middleware sets, so this also notices if rspeedy stops sending one, or the
 * two middlewares end up in the wrong order.
 */
const checkWebPreviewIsolation = async (bundleUrl: string) => {
  const previewUrl = `${new URL(bundleUrl).origin}/__web_preview`;
  const embedderPolicy = async (userAgent: string) => {
    const response = await fetch(previewUrl, {
      headers: { 'User-Agent': userAgent },
    });
    // Read to the end, so the connection is free for the next request.
    await response.arrayBuffer();
    check(
      response.ok,
      `The dev server answered HTTP ${response.status} for the web preview at ${previewUrl}.`,
    );
    return response.headers.get('cross-origin-embedder-policy');
  };
  const forChrome = await embedderPolicy(CHROME_USER_AGENT);
  check(
    forChrome === 'credentialless',
    `The web preview's Cross-Origin-Embedder-Policy for Chrome is ${JSON.stringify(forChrome)}, not "credentialless": images and video from other servers won't load there.`,
  );
  const forSafari = await embedderPolicy(SAFARI_USER_AGENT);
  check(
    forSafari === 'require-corp',
    `The web preview's Cross-Origin-Embedder-Policy for Safari is ${JSON.stringify(forSafari)}, not "require-corp": Safari doesn't know another value that isolates the page.`,
  );
  console.log(
    '✓ the web preview is isolated with credentialless for Chrome and require-corp for Safari',
  );
};

const smokeTestDevServer = async (
  appDir: string,
  pm: PackageManagerCommands,
  registry: Registry,
  context: RunContext,
) => {
  const { child, output } = start(...pm.run('start'), {
    cwd: appDir,
    env: registry.env,
    logFile: context.logFile,
  });
  try {
    let bundleUrl: string | undefined;
    await waitFor(
      'the dev server to print its bundle URL',
      () => {
        if (child.exitCode !== null) {
          throw new Error(
            `The dev server exited with code ${child.exitCode} before it was ready.`,
          );
        }
        bundleUrl = stripAnsi(output()).match(
          /https?:\/\/[^\s?]+\.lynx\.bundle/,
        )?.[0];
        return bundleUrl !== undefined;
      },
      { timeoutMs: 180_000 },
    );
    // The URL appears once the server listens, which can be before the first
    // compile finishes; the dev server answers bundle requests after it does.
    let status = 0;
    let bundle = Buffer.alloc(0);
    await waitFor(
      `${bundleUrl} to serve the bundle`,
      async () => {
        try {
          const response = await fetch(bundleUrl!);
          status = response.status;
          bundle = Buffer.from(await response.arrayBuffer());
          return response.ok && bundle.byteLength > 0;
        } catch {
          return false;
        }
      },
      { timeoutMs: 180_000, intervalMs: 2000 },
    );
    console.log(
      `✓ dev server served ${bundleUrl} (HTTP ${status}, ${bundle.byteLength} bytes)`,
    );
    // The dev server serves whatever a failed compile emitted, so a served
    // bundle doesn't mean the build worked: a syntax error in the background
    // layer's development build once passed the check above. Rsbuild ends
    // each environment's compile with "built in …" or "build failed in …".
    const compiles = new Map<string, string>();
    await waitFor(
      'the lynx and web environments to finish their first compile',
      () => {
        for (const [, result, environment] of stripAnsi(output()).matchAll(
          /(built|build failed) in [\d.]+ ?m?s \((\w+)\)/g,
        )) {
          compiles.set(environment!, result!);
        }
        return compiles.has('lynx') && compiles.has('web');
      },
      { timeoutMs: 180_000 },
    );
    check(
      [...compiles.values()].every((result) => result === 'built'),
      `The dev server's first build failed:\n${stripAnsi(output())}`,
    );
    console.log('✓ the dev server built the lynx and web environments');
    await checkDevLogger(appDir, bundleUrl!, bundle);
    await checkWebPreviewIsolation(bundleUrl!);
  } finally {
    stop(child);
  }
};
