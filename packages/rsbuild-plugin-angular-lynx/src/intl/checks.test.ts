import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  applyIntlChecks,
  createIntlUsageCollector,
  findIntlUses,
  intlCheckMessages,
  IntlChecksPlugin,
  resolveIntlChecks,
} from './checks.js';
import { PACKAGES_DIR } from '../layers.js';

/**
 * The names of the uses `code` makes, as the messages name them.
 */
const usesIn = (code: string, file = '/app/src/app.js'): string[] =>
  findIntlUses(code, file).map((use) => use.name);

describe('resolveIntlChecks', () => {
  it("is 'warning' unless something says otherwise", () => {
    expect(resolveIntlChecks(undefined, undefined)).toBe('warning');
    expect(resolveIntlChecks(undefined, {})).toBe('warning');
  });

  it("takes angular.json's build option", () => {
    expect(resolveIntlChecks(undefined, { intlChecks: 'error' })).toBe('error');
    expect(resolveIntlChecks(undefined, { intlChecks: 'off' })).toBe('off');
  });

  it("lets the plugin's own option win", () => {
    expect(resolveIntlChecks('off', { intlChecks: 'error' })).toBe('off');
  });

  it('refuses any other value', () => {
    expect(() => resolveIntlChecks('loud' as never, undefined)).toThrow(
      "pluginAngularLynx(): intlChecks must be 'warning', 'error' or 'off', not \"loud\".",
    );
    expect(() => resolveIntlChecks(undefined, { intlChecks: true })).toThrow(
      'not true',
    );
  });
});

describe('findIntlUses', () => {
  it('finds each Intl constructor the option can add', () => {
    expect(
      usesIn(`
        new Intl.Collator('de');
        new Intl.DateTimeFormat('en', { month: 'long' });
        new Intl.DisplayNames(['en'], { type: 'region' });
        new Intl.ListFormat('en');
        Intl.NumberFormat('en').format(1);
        new Intl.PluralRules('en').select(1);
        new Intl.RelativeTimeFormat('en').format(-1, 'day');
      `),
    ).toEqual([
      'Intl.Collator',
      'Intl.DateTimeFormat',
      'Intl.DisplayNames',
      'Intl.ListFormat',
      'Intl.NumberFormat',
      'Intl.PluralRules',
      'Intl.RelativeTimeFormat',
    ]);
  });

  it('names each use once', () => {
    expect(
      usesIn(`new Intl.PluralRules('en'); new Intl.PluralRules('fr');`),
    ).toEqual(['Intl.PluralRules']);
  });

  it.each([
    ['through globalThis', `new globalThis.Intl.PluralRules('en');`],
    ['through window', `new window.Intl.PluralRules('en');`],
    ['by a string key', `new Intl['PluralRules']('en');`],
    ['taken apart', `const { PluralRules } = Intl; new PluralRules('en');`],
    ['taken apart and renamed', `const { PluralRules: P } = Intl;`],
    [
      'in TypeScript',
      `const rules: Intl.PluralRules = new Intl.PluralRules('en');`,
    ],
  ])('finds one used %s', (_, code) => {
    expect(usesIn(code, '/app/src/app.ts')).toEqual(['Intl.PluralRules']);
  });

  it.each([
    ['in a comment', `// new Intl.PluralRules('en')`],
    ['in a string', `const doc = 'new Intl.PluralRules()';`],
    ['as a type', `let rules: Intl.PluralRules;`],
    ['on an object of its own', `new this.Intl.PluralRules('en');`],
    ['that the option can’t add', `new Intl.Segmenter('en');`],
    [
      'through a local Intl',
      `const Intl = load(); new Intl.PluralRules('en');`,
    ],
    [
      'through an imported Intl',
      `import Intl from 'x'; new Intl.PluralRules('en');`,
    ],
  ])('leaves out one %s', (_, code) => {
    expect(usesIn(code, '/app/src/app.ts')).toEqual([]);
  });

  it.each([
    [
      'behind a check for Intl',
      `const rules = typeof Intl !== 'undefined' ? new Intl.PluralRules('en') : undefined;`,
    ],
    [
      'in a module that checks for Intl elsewhere',
      `const hasIntl = typeof Intl === 'object';
       export const plural = (n) => hasIntl ? new Intl.PluralRules('en').select(n) : 'other';`,
    ],
    [
      'behind a check with in',
      `if ('Intl' in globalThis) new Intl.PluralRules('en');`,
    ],
    [
      'behind a check for globalThis.Intl',
      `export const rules = globalThis.Intl && new Intl.PluralRules('en');`,
    ],
    [
      'behind a check for the API',
      `if (typeof Intl.PluralRules === 'function') new Intl.PluralRules('en');`,
    ],
    [
      'behind a truthiness check for the API',
      `export const rules = Intl.PluralRules ? new Intl.PluralRules('en') : null;`,
    ],
    [
      'behind an in check for the API',
      `if ('PluralRules' in Intl) new Intl.PluralRules('en');`,
    ],
    ['through optional chaining', `globalThis.Intl?.PluralRules;`],
  ])('leaves out one %s', (_, code) => {
    expect(usesIn(code)).toEqual([]);
  });

  it.each([
    [
      'in parentheses',
      `if (typeof (Intl) === 'undefined') {} new (Intl).PluralRules('en');`,
    ],
    ['negated', `if (!globalThis.Intl) {} new Intl.PluralRules('en');`],
    [
      'in a loop’s condition',
      `while (globalThis.Intl) {} new Intl.PluralRules('en');`,
    ],
    [
      'in a do loop’s condition',
      `do {} while (globalThis.Intl); new Intl.PluralRules('en');`,
    ],
    [
      'as a default',
      `const I = globalThis.Intl || {}; new Intl.PluralRules('en');`,
    ],
    [
      'compared',
      `if (globalThis.Intl === undefined) {} new Intl.PluralRules('en');`,
    ],
  ])('counts a check for Intl %s', (_, code) => {
    expect(usesIn(code)).toEqual([]);
  });

  it.each([
    ['negated', `if (!Intl.PluralRules) {}`],
    ['compared', `if (Intl.PluralRules !== undefined) {}`],
    ['compared loosely', `if (Intl.PluralRules == null) {}`],
    ['compared loosely the other way', `if (Intl.PluralRules != null) {}`],
    ['called with optional chaining', `Intl.PluralRules?.('en');`],
  ])('counts a check for the API %s', (_, code) => {
    expect(usesIn(`${code} new Intl.PluralRules('en');`)).toEqual([]);
  });

  it('counts the API as a fallback on the right of || as a use', () => {
    expect(usesIn(`const Rules = custom || Intl.PluralRules;`)).toEqual([
      'Intl.PluralRules',
    ]);
  });

  it('counts a value tested only on the right of && as a use', () => {
    expect(usesIn(`const ok = ready && new Intl.PluralRules('en');`)).toEqual([
      'Intl.PluralRules',
    ]);
  });

  it('leaves out names that aren’t a check or a use of the seven APIs', () => {
    expect(
      usesIn(`
        const key = 'x'; if (key in Intl) {}
        const { Segmenter, getCanonicalLocales } = Intl;
        const I = Intl;
      `),
    ).toEqual([]);
  });

  it('reads the keys of options written with a spread or a computed name', () => {
    expect(
      usesIn(`n.toLocaleString('en', { ...defaults, [key]: 1 });`),
    ).toEqual([]);
    expect(
      usesIn(`n.toLocaleString('en', { ...defaults, 'currency': 'EUR' });`),
    ).toEqual(['toLocaleString() with number options']);
  });

  it('counts a check for one API as no check for another', () => {
    expect(
      usesIn(`
        const sort = typeof Intl.Collator === 'function';
        new Intl.PluralRules('en');
      `),
    ).toEqual(['Intl.PluralRules']);
  });

  it('finds date methods given a locale or options, which Lynx ignores', () => {
    expect(usesIn(`d.toLocaleDateString('de-DE');`)).toEqual([
      'toLocaleDateString() with a locale or options',
    ]);
    expect(
      usesIn(`d.toLocaleTimeString(undefined, { hour: '2-digit' });`),
    ).toEqual(['toLocaleTimeString() with a locale or options']);
    expect(
      findIntlUses(`d.toLocaleDateString('de-DE');`, '/app/a.js')[0]?.apis,
    ).toEqual(['DateTimeFormat']);
  });

  it('leaves out date methods given nothing', () => {
    expect(
      usesIn(`d.toLocaleDateString(); d.toLocaleTimeString(undefined);`),
    ).toEqual([]);
  });

  it('leaves out date methods given values it can’t read, which may be undefined', () => {
    expect(
      usesIn(
        `d.toLocaleDateString(locale, options); d.toLocaleTimeString(undefined, {});`,
      ),
    ).toEqual([]);
  });

  it('reads arguments through parentheses', () => {
    expect(
      usesIn(
        `d.toLocaleDateString(('de-DE')); a.localeCompare(b, (undefined), ({ numeric: true })); n.toLocaleString(('de-DE'));`,
      ),
    ).toEqual([
      'toLocaleDateString() with a locale or options',
      'localeCompare() with a locale or options',
      'toLocaleString() with a locale',
    ]);
    expect(
      usesIn(`d.toLocaleDateString((locale)); a.localeCompare(b, (locale));`),
    ).toEqual([]);
  });

  it('finds date methods given a list of locales', () => {
    expect(usesIn(`d.toLocaleDateString(['de-DE']);`)).toEqual([
      'toLocaleDateString() with a locale or options',
    ]);
  });

  it('finds toLocaleString() given options a date formats with', () => {
    const uses = findIntlUses(
      `d.toLocaleString('en-US', { month: 'short', day: 'numeric' });`,
      '/app/a.js',
    );
    expect(uses).toEqual([
      {
        name: 'toLocaleString() with date options',
        apis: ['DateTimeFormat'],
      },
    ]);
  });

  it('finds toLocaleString() given number options the fallback can’t format', () => {
    expect(
      findIntlUses(
        `n.toLocaleString('en-US', { style: 'currency', currency: 'EUR' });`,
        '/app/a.js',
      ),
    ).toEqual([
      {
        name: 'toLocaleString() with number options',
        apis: ['NumberFormat'],
      },
    ]);
  });

  it('finds toLocaleString() given a locale other than English', () => {
    expect(findIntlUses(`n.toLocaleString('de-DE');`, '/app/a.js')).toEqual([
      {
        name: 'toLocaleString() with a locale',
        apis: ['NumberFormat', 'DateTimeFormat'],
      },
    ]);
  });

  it.each([
    ['given nothing', `n.toLocaleString();`],
    ['given English', `n.toLocaleString('en-US');`],
    [
      'given the options the fallback formats',
      `n.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 2, useGrouping: false });`,
    ],
    ['given values it can’t read', `n.toLocaleString(locale, options);`],
  ])('leaves out toLocaleString() %s', (_, code) => {
    expect(usesIn(code)).toEqual([]);
  });

  it('finds localeCompare() given a locale or options', () => {
    expect(
      findIntlUses(
        `a.localeCompare(b, undefined, { numeric: true });`,
        '/app/a.js',
      ),
    ).toEqual([
      {
        name: 'localeCompare() with a locale or options',
        apis: ['Collator'],
      },
    ]);
    expect(usesIn(`a.localeCompare(b, 'de');`)).toEqual([
      'localeCompare() with a locale or options',
    ]);
  });

  it('leaves out localeCompare() given only the other string', () => {
    expect(
      usesIn(`a.localeCompare(b); a.localeCompare(b, undefined);`),
    ).toEqual([]);
  });

  it('leaves out localeCompare() given values it can’t read, which may be undefined', () => {
    expect(usesIn(`a.localeCompare(b, locale, options);`)).toEqual([]);
  });

  it('leaves out the methods in a module that checks for Intl', () => {
    expect(
      usesIn(`
        const hasIntl = typeof Intl !== 'undefined';
        d.toLocaleDateString('de-DE');
      `),
    ).toEqual([]);
  });

  it('parses only a module whose text can name one', () => {
    expect(usesIn(`export const a = 1;`)).toEqual([]);
  });
});

describe('createIntlUsageCollector', () => {
  const main = (file: string) => ({ file, layer: 'main' });

  it('gathers the uses of the modules given, with the files that make each', () => {
    const collector = createIntlUsageCollector();
    collector.record('/app/src/a.ts', 'main', `new Intl.PluralRules('en');`);
    collector.record('/app/src/b.ts', 'main', `new Intl.PluralRules('fr');`);
    collector.record('/app/src/c.ts', 'main', `new Intl.ListFormat('en');`);
    expect(
      collector.usesIn([
        main('/app/src/a.ts'),
        main('/app/src/b.ts'),
        main('/app/src/d.ts'),
      ]),
    ).toEqual([
      {
        name: 'Intl.PluralRules',
        apis: ['PluralRules'],
        files: ['/app/src/a.ts', '/app/src/b.ts'],
      },
    ]);
  });

  it('replaces what a module said when it’s recorded again on its thread', () => {
    const collector = createIntlUsageCollector();
    collector.record('/app/src/a.ts', 'main', `new Intl.PluralRules('en');`);
    collector.record('/app/src/a.ts', 'main', `export const a = 1;`);
    expect(collector.usesIn([main('/app/src/a.ts')])).toEqual([]);
  });

  it('keeps what each thread’s copy of a module uses, whichever comes last', () => {
    // With backgroundTreeShaking: 'aggressive', the background copy can drop
    // a module-level use the main thread's copy keeps.
    const collector = createIntlUsageCollector();
    const file = '/app/src/a.ts';
    collector.record(file, 'main', `new Intl.PluralRules('en');`);
    collector.record(file, 'background', `export const a = 1;`);
    const both = [main(file), { file, layer: 'background' }];
    expect(collector.usesIn(both)).toEqual([
      { name: 'Intl.PluralRules', apis: ['PluralRules'], files: [file] },
    ]);
    // A use both copies make names the file once.
    collector.record(file, 'background', `new Intl.PluralRules('fr');`);
    expect(collector.usesIn(both)).toEqual([
      { name: 'Intl.PluralRules', apis: ['PluralRules'], files: [file] },
    ]);
    // Only the copies the bundle has count.
    collector.record(file, 'main', `export const a = 1;`);
    expect(collector.usesIn([main(file)])).toEqual([]);
  });

  it('leaves out the polyfills and AngularLynx’s own packages', () => {
    const collector = createIntlUsageCollector();
    const files = [
      '/app/node_modules/@formatjs/intl-numberformat/polyfill.js',
      '/app/node_modules/.cache/angular-lynx/intl/intl.js',
      '/app/node_modules/@blotch/angular-lynx/fesm2022/index.mjs',
      path.join(PACKAGES_DIR, 'runtime/dist/index.mjs'),
    ];
    for (const file of files) {
      collector.record(file, 'main', `new Intl.PluralRules('en');`);
    }
    expect(collector.usesIn(files.map(main))).toEqual([]);
  });

  it('counts other packages', () => {
    const collector = createIntlUsageCollector();
    const file = '/app/node_modules/i18next/dist/esm/i18next.js';
    collector.record(file, 'main', `new Intl.PluralRules('en');`);
    expect(collector.usesIn([main(file)])).toHaveLength(1);
  });
});

describe('intlCheckMessages', () => {
  const uses = [
    {
      name: 'Intl.PluralRules',
      apis: ['PluralRules'] as const,
      files: [
        '/app/src/plural.ts',
        '/app/node_modules/i18next/dist/esm/i18next.js',
      ],
    },
    {
      name: 'toLocaleString() with a locale',
      apis: ['NumberFormat', 'DateTimeFormat'] as const,
      files: ['/app/src/price.ts'],
    },
  ];

  it('names the API, the files and the fix', () => {
    const [plural, locale] = intlCheckMessages(uses, [], '/app');
    expect(plural).toContain('Intl.PluralRules');
    expect(plural).toContain(
      'src/plural.ts, node_modules/i18next/dist/esm/i18next.js',
    );
    expect(plural).toContain('add "PluralRules" to the intl build option');
    expect(plural).toContain('intlChecks');
    expect(locale).toContain(
      '"NumberFormat" (for a number) or "DateTimeFormat" (for a date)',
    );
  });

  it('says nothing of what the intl option adds, or the APIs its polyfills call', () => {
    expect(
      intlCheckMessages(uses, ['PluralRules', 'NumberFormat'], '/app'),
    ).toEqual([]);
    // NumberFormat's polyfill formats plurals with PluralRules, so it adds it.
    expect(
      intlCheckMessages(uses.slice(0, 1), ['NumberFormat'], '/app'),
    ).toEqual([]);
    // DateTimeFormat's formats its numbers with NumberFormat, which adds
    // PluralRules too.
    expect(intlCheckMessages(uses, ['DateTimeFormat'], '/app')).toEqual([]);
    expect(intlCheckMessages(uses, ['Collator'], '/app')).toHaveLength(2);
  });

  it.each([
    ['Collator', 'compares UTF-16 code units'],
    ['NumberFormat', 'a currency, percent or compact number'],
    ['DateTimeFormat', 'every date reads 01/15/2026'],
  ] as const)(
    'says what a call needing %s does on the device',
    (api, effect) => {
      const [message] = intlCheckMessages(
        [{ name: 'a call', apis: [api], files: ['/app/src/a.ts'] }],
        [],
        '/app',
      );
      expect(message).toContain(effect);
    },
  );

  it('names the first few files and counts the rest', () => {
    const [message] = intlCheckMessages(
      [
        {
          name: 'Intl.ListFormat',
          apis: ['ListFormat'],
          files: ['a', 'b', 'c', 'd', 'e'].map((name) => `/app/src/${name}.ts`),
        },
      ],
      [],
      '/app',
    );
    expect(message).toContain('src/a.ts, src/b.ts, src/c.ts and 2 more');
  });
});

type Module = {
  nameForCondition(): string | null | undefined;
  readonly layer?: string | null;
};

const runPlugin = (
  modules: Module[],
  {
    level = 'warning' as 'warning' | 'error',
    apis = [] as never[],
    cache = undefined as unknown,
    collector = createIntlUsageCollector(),
  } = {},
) => {
  let finishModules: ((modules: Module[]) => void) | undefined;
  const compilation = {
    errors: [] as Error[],
    warnings: [] as Error[],
    hooks: {
      finishModules: {
        tap: (_: string, fn: (modules: Module[]) => void) => {
          finishModules = fn;
        },
      },
    },
  };
  const compiler = {
    options: { cache },
    hooks: {
      thisCompilation: {
        tap: (_: string, fn: (c: typeof compilation) => void) =>
          fn(compilation),
      },
    },
  };
  new IntlChecksPlugin({ collector, level, apis, rootPath: '/app' }).apply(
    compiler as never,
  );
  finishModules?.(modules);
  return compilation;
};

const module = (file: string, layer = 'main'): Module => ({
  nameForCondition: () => file,
  layer,
});

describe('IntlChecksPlugin', () => {
  const collector = createIntlUsageCollector();
  collector.record('/app/src/plural.ts', 'main', `new Intl.PluralRules('en');`);
  collector.record(
    '/app/src/plural.ts',
    'background',
    `new Intl.PluralRules('en');`,
  );
  collector.record('/app/src/shaken.ts', 'main', `new Intl.ListFormat('en');`);
  collector.record('/app/src/shaken.ts', 'background', `export {};`);

  it('warns about a use only the main thread’s copy of a module keeps', () => {
    const { warnings } = runPlugin(
      [
        module('/app/src/shaken.ts'),
        module('/app/src/shaken.ts', 'background'),
      ],
      { collector },
    );
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.message).toContain('Intl.ListFormat');
  });

  it('warns about what the bundle’s modules use, on either thread', () => {
    const { warnings, errors } = runPlugin(
      [module('/app/src/plural.ts', 'background')],
      { collector },
    );
    expect(errors).toEqual([]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.message).toContain('Intl.PluralRules');
    expect(warnings[0]?.name).toBe('IntlCheckWarning');
  });

  it("fails the build with 'error'", () => {
    const { warnings, errors } = runPlugin([module('/app/src/plural.ts')], {
      collector,
      level: 'error',
    });
    expect(warnings).toEqual([]);
    expect(errors[0]?.name).toBe('IntlCheckError');
  });

  it('says nothing of what the intl option adds', () => {
    const { warnings } = runPlugin([module('/app/src/plural.ts')], {
      collector,
      apis: ['PluralRules'] as never[],
    });
    expect(warnings).toEqual([]);
  });

  it('leaves out a module rspack didn’t bundle, or bundled as a stylesheet', () => {
    const { warnings } = runPlugin(
      [module('/app/src/other.ts'), { nameForCondition: () => undefined }],
      { collector },
    );
    expect(warnings).toEqual([]);
  });

  it('says nothing with rspack’s persistent cache, whose modules aren’t transformed again', () => {
    const { warnings } = runPlugin([module('/app/src/plural.ts')], {
      collector,
      cache: { type: 'persistent' },
    });
    expect(warnings).toEqual([]);
  });
});

describe('applyIntlChecks', () => {
  it('adds the plugin to the lynx environment alone', () => {
    let modify:
      | ((chain: unknown, utils: { environment: { name: string } }) => void)
      | undefined;
    applyIntlChecks(
      {
        modifyBundlerChain: (fn: never) => (modify = fn),
        context: { rootPath: '/app' },
      } as never,
      { level: 'warning', apis: [], collector: createIntlUsageCollector() },
    );
    const use = vi.fn();
    const chain = { plugin: vi.fn(() => ({ use })) };
    modify!(chain, { environment: { name: 'web' } });
    expect(chain.plugin).not.toHaveBeenCalled();
    modify!(chain, { environment: { name: 'lynx' } });
    expect(use).toHaveBeenCalledWith(IntlChecksPlugin, [
      expect.objectContaining({ level: 'warning', rootPath: '/app' }),
    ]);
  });

  it("adds nothing with 'off'", () => {
    const modifyBundlerChain = vi.fn();
    applyIntlChecks(
      { modifyBundlerChain, context: { rootPath: '/app' } } as never,
      { level: 'off', apis: [], collector: createIntlUsageCollector() },
    );
    expect(modifyBundlerChain).not.toHaveBeenCalled();
  });
});
