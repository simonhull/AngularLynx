// cspell:ignoreRegExp /_ngattr_[A-Za-z0-9_-]+/g
// cspell:words EWDPSC xlink
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import tailwindcss from '@tailwindcss/postcss';
import postcss from 'postcss';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  applyAttributeSelectors,
  attributeClassOf,
  attributeSelectorsForLynx,
  conditionOfClass,
  rewriteAttributeSelectors,
  type AttributeCondition,
} from './attribute-selectors';
import { tailwindForLynx } from './tailwind-v4/index';

const rewrite = (css: string) => {
  const result = postcss([attributeSelectorsForLynx()]).process(css, {
    from: 'styles.css',
  });
  return { css: result.css, warnings: result.warnings().map((w) => w.text) };
};

describe('attributeClassOf', () => {
  it('names a bare attribute after it', () => {
    expect(attributeClassOf({ name: 'disabled' })).toBe('_ngattr_disabled');
  });

  it('puts the operator between the name and the value', () => {
    expect(
      attributeClassOf({ name: 'data-state', operator: '=', value: 'open' }),
    ).toBe('_ngattr_data-state_Eopen');
    expect(
      attributeClassOf({ name: 'lang', operator: '|=', value: 'en' }),
    ).toBe('_ngattr_lang_Den');
  });

  it('takes a missing value as empty', () => {
    expect(attributeClassOf({ name: 'x', operator: '=' })).toBe('_ngattr_x_E');
    expect(rewriteAttributeSelectors('[x=""]')).toBe('._ngattr_x_E');
  });

  it("escapes what a class name can't hold, and marks the i flag", () => {
    expect(
      attributeClassOf({
        name: 'data-x',
        operator: '~=',
        value: 'a b_c/é✓',
        insensitive: true,
      }),
    ).toBe('_ngattr_data-x_Wa_20b_5fc_2f_e9_u002713_I');
  });

  it.each<AttributeCondition>([
    { name: 'disabled' },
    { name: 'data-state', operator: '=', value: 'open' },
    { name: 'data-state', operator: '=', value: '' },
    { name: 'aria-expanded', operator: '=', value: 'true' },
    { name: 'href', operator: '^=', value: 'https://' },
    { name: 'data-x', operator: '$=', value: '_I' },
    { name: 'data-x', operator: '*=', value: 'E_E', insensitive: true },
    { name: 'data-x', operator: '~=', value: '"quoted" ✓' },
    { name: 'data_y', operator: '|=', value: 'zh-Hant' },
  ])('gives back its condition: %o', (condition) => {
    expect(conditionOfClass(attributeClassOf(condition))).toEqual(condition);
  });

  it('reads no condition from any other class', () => {
    expect(conditionOfClass('btn')).toBeNull();
    expect(conditionOfClass('_ngattr-a-href')).toBeNull();
    expect(conditionOfClass('_ngattr_bad_zz')).toBeNull();
    expect(conditionOfClass('_ngattr_')).toBeNull();
    expect(conditionOfClass('_ngattr_a.b')).toBeNull();
    // Above U+10FFFF, which String.fromCodePoint throws on.
    expect(conditionOfClass('_ngattr_x_E_u110000')).toBeNull();
    expect(conditionOfClass('_ngattr_x_E_u10ffff')).toEqual({
      name: 'x',
      operator: '=',
      value: '\u{10ffff}',
    });
  });
});

describe('rewriteAttributeSelectors', () => {
  it('turns attribute selectors into classes', () => {
    expect(rewriteAttributeSelectors('.btn[disabled]')).toBe(
      '.btn._ngattr_disabled',
    );
    expect(rewriteAttributeSelectors("[data-variant='primary']")).toBe(
      '._ngattr_data-variant_Eprimary',
    );
    expect(rewriteAttributeSelectors('[aria-expanded="true"] > .icon')).toBe(
      '._ngattr_aria-expanded_Etrue > .icon',
    );
    expect(rewriteAttributeSelectors('[data-state=open i]')).toBe(
      '._ngattr_data-state_Eopen_I',
    );
  });

  it('lower-cases the name, as HTML matches it, and keeps the value', () => {
    expect(rewriteAttributeSelectors('[Data-State=Open]')).toBe(
      '._ngattr_data-state_EOpen',
    );
  });

  it('makes the root the page', () => {
    expect(rewriteAttributeSelectors(":root[data-theme='dark'] .card")).toBe(
      'page._ngattr_data-theme_Edark .card',
    );
    expect(rewriteAttributeSelectors('html[data-theme=dark] .card')).toBe(
      'page._ngattr_data-theme_Edark .card',
    );
    expect(rewriteAttributeSelectors('[data-theme=dark]:root')).toBe(
      'page._ngattr_data-theme_Edark',
    );
    // Both at once are one page.
    expect(rewriteAttributeSelectors('html:root[data-theme=dark] .a')).toBe(
      'page._ngattr_data-theme_Edark .a',
    );
  });

  it('drops a universal selector from the root, as the page stands for it', () => {
    expect(rewriteAttributeSelectors('*:root[data-theme=dark] .card')).toBe(
      'page._ngattr_data-theme_Edark .card',
    );
    expect(rewriteAttributeSelectors(':root*[data-x]')).toBe(
      'page._ngattr_data-x',
    );
    // Not valid CSS, but parsed: still one page.
    expect(rewriteAttributeSelectors('html*[data-x]')).toBe(
      'page._ngattr_data-x',
    );
    expect(rewriteAttributeSelectors('*html[data-x]')).toBe(
      'page._ngattr_data-x',
    );
    // The page keeps the space in front of the compound it replaces.
    expect(rewriteAttributeSelectors('.a, [data-x]*:root')).toBe(
      '.a, page._ngattr_data-x',
    );
  });

  it('keeps the root of a namespaced universal selector as written', () => {
    expect(rewriteAttributeSelectors('*|*:root[data-x] .a')).toBe(
      '*|*:root._ngattr_data-x .a',
    );
    expect(rewriteAttributeSelectors('svg|*:root[data-x]')).toBe(
      'svg|*:root._ngattr_data-x',
    );
    expect(rewriteAttributeSelectors('*|html:root[data-x]')).toBe(
      '*|html:root._ngattr_data-x',
    );
  });

  it('leaves a root without an attribute selector to the other rewrites', () => {
    expect(rewriteAttributeSelectors(':root .a[data-x]')).toBe(
      ':root .a._ngattr_data-x',
    );
  });

  it('rewrites :not() of a compound', () => {
    expect(rewriteAttributeSelectors('.a:not([disabled])')).toBe(
      '.a:not(._ngattr_disabled)',
    );
  });

  it('rewrites each selector of a list on its own', () => {
    const kept: string[] = [];
    expect(
      rewriteAttributeSelectors(
        '.a[data-x], :is(.b[data-y]) .c, .d',
        (selector) => kept.push(selector),
      ),
    ).toBe('.a._ngattr_data-x, :is(.b[data-y]) .c, .d');
    expect(kept).toEqual([':is(.b[data-y]) .c']);
  });

  it.each([
    [':is([data-x])', 'inside `:is()`'],
    [':where([data-x]) .a', 'inside `:where()`'],
    ['.a:has([data-x])', 'inside `:has()`'],
    ['.a:not(.b [data-x])', 'inside `:not()`'],
    // Every argument of :not() must be a compound, not only the attribute's.
    ['.a:not(.b > .c, [data-x])', 'inside `:not()`'],
    ['[xlink|href]', 'namespace'],
    ['[a==b]', 'operator `==`'],
    ['[_ngcontent-abc]', "Angular's own"],
    ['[class*="col-"]', '`class`'],
    ['[style]', '`style`'],
    ['[id=main]', '`id`'],
  ])(
    "leaves %s, whose attribute selector it can't rewrite, all as it was",
    (selector, reason) => {
      const kept: string[][] = [];
      expect(
        rewriteAttributeSelectors(`${selector}`, (one, why) =>
          kept.push([one, why]),
        ),
      ).toBe(selector);
      expect(kept).toHaveLength(1);
      expect(kept[0]![0]).toBe(selector);
      expect(kept[0]![1]).toContain(reason);
    },
  );

  it('leaves a whole selector when only one of its attributes is unknown', () => {
    expect(
      rewriteAttributeSelectors('.a[data-x] :is(.b[data-y])', () => {}),
    ).toBe('.a[data-x] :is(.b[data-y])');
  });

  it("leaves a list it can't parse", () => {
    expect(rewriteAttributeSelectors('.a[data-x')).toBe('.a[data-x');
  });

  it('returns a selector with no attribute selector unchanged', () => {
    expect(rewriteAttributeSelectors('.a > .b')).toBe('.a > .b');
  });
});

describe('attributeSelectorsForLynx', () => {
  it('rewrites rules, and leaves keyframes alone', () => {
    const { css, warnings } = rewrite(
      `.btn[disabled] { opacity: 0.5; }
@media (min-width: 1px) { [data-state='open'] { color: red; } }
@keyframes k { from { opacity: 0; } to { opacity: 1; } }`,
    );
    expect(css).toBe(`.btn._ngattr_disabled { opacity: 0.5; }
@media (min-width: 1px) { ._ngattr_data-state_Eopen { color: red; } }
@keyframes k { from { opacity: 0; } to { opacity: 1; } }`);
    expect(warnings).toEqual([]);
  });

  it('warns about a selector it leaves, naming it', () => {
    const { css, warnings } = rewrite('.a:has([data-x]) { color: red; }');
    expect(css).toBe('.a:has([data-x]) { color: red; }');
    expect(warnings).toEqual([
      "`.a:has([data-x])` matches nothing on Lynx: its attribute selector stays as written because it's inside `:has()`. Use a class instead.",
    ]);
  });

  it('leaves CSS without attribute selectors byte for byte', () => {
    const source = `:root { --x: 1; }
.a > .b, view { color: red; }
@media (prefers-color-scheme: dark) { .c { color: blue } }
@keyframes k { 0% { opacity: 0 } }
`;
    expect(rewrite(source).css).toBe(source);
  });

  describe('after Tailwind CSS 4', () => {
    let sourceDir: string;

    beforeAll(() => {
      sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'angular-lynx-attr-'));
      fs.writeFileSync(
        path.join(sourceDir, 'app.html'),
        '<view class="data-[state=open]:p-1 aria-expanded:p-2 data-active:p-3 group-data-[state=open]:p-4 peer-aria-checked:p-5 in-data-[x]:p-6"></view>',
      );
    });

    afterAll(() => {
      fs.rmSync(sourceDir, { recursive: true, force: true });
    });

    it.each([false, true])(
      'rewrites the data-* and aria-* variants (optimize: %s)',
      async (optimize) => {
        const result = await postcss([
          tailwindcss({ base: sourceDir, optimize }),
          tailwindForLynx(),
          attributeSelectorsForLynx(),
        ]).process(
          `@layer theme, base, components, utilities;
@import 'tailwindcss/theme.css' layer(theme);
@import 'tailwindcss/utilities.css' layer(utilities);
@source "${sourceDir}";`,
          { from: path.join(process.cwd(), 'styles.css') },
        );
        const { css } = result;
        // No attribute selector is left: each `[` is a class name's, escaped.
        expect(css).not.toMatch(/(?<!\\)\[/);
        expect(result.warnings()).toEqual([]);
        expect(css).toMatch(
          /\.data-\\\[state\\=open\\\]\\:p-1\._ngattr_data-state_Eopen\s*\{/,
        );
        expect(css).toMatch(
          /\.aria-expanded\\:p-2\._ngattr_aria-expanded_Etrue\s*\{/,
        );
        expect(css).toMatch(/\.data-active\\:p-3\._ngattr_data-active\s*\{/);
        expect(css).toMatch(
          /\.group\._ngattr_data-state_Eopen \.group-data-\\\[state\\=open\\\]\\:p-4\s*\{/,
        );
        expect(css).toMatch(
          /\.peer\._ngattr_aria-checked_Etrue\s*~\s*\.peer-aria-checked\\:p-5\s*\{/,
        );
        expect(css).toMatch(/\._ngattr_data-x \.in-data-\\\[x\\\]\\:p-6\s*\{/);
      },
    );
  });

  it('rewrites the data-* and aria-* variants of Tailwind CSS 3', () => {
    // Tailwind 3's selectors, as it writes them for these classes.
    const { css, warnings } = rewrite(
      `.data-\\[state\\=open\\]\\:p-1[data-state="open"] { padding: 1px }
.aria-expanded\\:p-2[aria-expanded="true"] { padding: 2px }
.group[data-state="open"] .group-data-\\[state\\=open\\]\\:p-4 { padding: 4px }
.peer[aria-checked="true"] ~ .peer-aria-checked\\:p-5 { padding: 5px }`,
    );
    expect(css).toBe(
      `.data-\\[state\\=open\\]\\:p-1._ngattr_data-state_Eopen { padding: 1px }
.aria-expanded\\:p-2._ngattr_aria-expanded_Etrue { padding: 2px }
.group._ngattr_data-state_Eopen .group-data-\\[state\\=open\\]\\:p-4 { padding: 4px }
.peer._ngattr_aria-checked_Etrue ~ .peer-aria-checked\\:p-5 { padding: 5px }`,
    );
    expect(warnings).toEqual([]);
  });
});

describe('applyAttributeSelectors', () => {
  const postcssPluginsOf = () => {
    let tools: unknown;
    const api = {
      modifyRsbuildConfig: vi.fn((fn) => {
        fn(
          {},
          {
            mergeRsbuildConfig: (_: unknown, config: { tools: unknown }) => {
              tools = config.tools;
            },
          },
        );
      }),
    };
    applyAttributeSelectors(api as never);
    const plugins: { postcssPlugin: string }[] = [];
    (
      tools as {
        postcss: (
          options: unknown,
          helpers: { addPlugins: (p: { postcssPlugin: string }) => void },
        ) => void;
      }
    ).postcss({}, { addPlugins: (plugin) => plugins.push(plugin) });
    return plugins.map((plugin) => plugin.postcssPlugin);
  };

  it("adds the plugin to every environment's PostCSS plugins", () => {
    expect(postcssPluginsOf()).toEqual(['angular-lynx-attribute-selectors']);
  });
});
