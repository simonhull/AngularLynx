// cspell:words ɵɵDirectiveDeclaration ɵɵComponentDeclaration
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  parseLynxElementAttributes,
  readLynxElementAttributes,
  WEB_TAG_ELEMENTS,
} from './lynx-element-attributes.js';

/**
 * An input as ng-packagr declares it in a `ɵɵDirectiveDeclaration`.
 */
const input = (name: string, alias = name): string =>
  `"${name}": { "alias": "${alias}"; "required": false; };`;

/** Type declarations shaped as ng-packagr writes the runtime's. */
const DECLARATIONS = `
import * as i0 from '@angular/core';
declare class LynxElementBase {
  static ɵdir: i0.ɵɵDirectiveDeclaration<LynxElementBase, never, never, { ${input('id')} ${input('accessibility-label')} }, {}, never, never, true, never>;
}
export declare class LynxView extends LynxElementBase {
  static ɵfac: i0.ɵɵFactoryDeclaration<LynxView, never>;
  static ɵdir: i0.ɵɵDirectiveDeclaration<LynxView, "view", never, {}, {}, never, never, true, never>;
}
export declare class LynxText extends LynxElementBase {
  'text-maxline'?: number;
  static ɵdir: i0.ɵɵDirectiveDeclaration<LynxText, "text", never, { ${input('textMaxline', 'text-maxline')} }, {}, never, never, true, never>;
}
export declare class LynxImage extends LynxElementBase {
  static ɵdir: i0.ɵɵDirectiveDeclaration<LynxImage, "image", never, { ${input('src')} }, {}, never, never, true, never>;
}
export declare class LynxPair extends LynxElementBase {
  static ɵdir: i0.ɵɵDirectiveDeclaration<LynxPair, "refresh, refresh-header", never, { ${input('enable-refresh')} }, {}, never, never, true, never>;
}
export declare class LynxInputValueAccessor {
  static ɵdir: i0.ɵɵDirectiveDeclaration<LynxInputValueAccessor, "input[formControl],input[ngModel]", never, {}, {}, never, never, true, never>;
}
export declare class LynxAccessibilityTraits {
  static ɵdir: i0.ɵɵDirectiveDeclaration<LynxAccessibilityTraits, "[lynxAccessibilityTraits]", never, { ${input('lynxAccessibilityTraits')} }, {}, never, never, true, never>;
}
export declare class LynxCanvas {
  static ɵdir: i0.ɵɵDirectiveDeclaration<LynxCanvas, "canvas", never, { ${input('width')} }, {}, never, never, true, never>;
}
export declare const LYNX_ELEMENTS: readonly [typeof LynxView, typeof LynxText, typeof LynxImage, typeof LynxPair, typeof LynxInputValueAccessor, typeof LynxAccessibilityTraits];
`;

describe('parseLynxElementAttributes', () => {
  it("maps each tag LYNX_ELEMENTS' directives select to the attributes they declare and inherit", () => {
    const { elements: attributes } = parseLynxElementAttributes(DECLARATIONS);

    expect([...attributes.get('view')!]).toEqual(['id', 'accessibility-label']);
    // The name a template binds is the input's alias.
    expect([...attributes.get('text')!]).toEqual([
      'text-maxline',
      'id',
      'accessibility-label',
    ]);
    expect(attributes.get('image')).toContain('src');
    // Each tag of a selector list.
    expect(attributes.get('refresh')).toContain('enable-refresh');
    expect(attributes.get('refresh-header')).toContain('enable-refresh');
  });

  it('leaves out directives that select by attribute, and those LYNX_ELEMENTS leaves out', () => {
    const { elements: attributes } = parseLynxElementAttributes(DECLARATIONS);

    // Only with `formControl` or `ngModel`, and only where imported.
    expect(attributes.has('input')).toBe(false);
    expect(
      [...attributes.values()].some((known) =>
        known.has('lynxAccessibilityTraits'),
      ),
    ).toBe(false);
    expect(attributes.has('canvas')).toBe(false);
  });

  it('gives the HTML tags the runtime renders as Lynx elements their element’s attributes', () => {
    const { elements: attributes } = parseLynxElementAttributes(DECLARATIONS);

    expect(attributes.get('div')).toBe(attributes.get('view'));
    expect(attributes.get('span')).toBe(attributes.get('text'));
    expect(attributes.get('img')).toBe(attributes.get('image'));
  });

  it('leaves out an HTML tag whose element LYNX_ELEMENTS has no directive for', () => {
    const { elements: attributes } = parseLynxElementAttributes(`
      import * as i0 from '@angular/core';
      export declare class LynxView {
        static ɵdir: i0.ɵɵDirectiveDeclaration<LynxView, "view", never, {}, {}, never, never, true, never>;
      }
      export declare const LYNX_ELEMENTS: readonly [typeof LynxView];
    `);

    expect(attributes.has('div')).toBe(true);
    expect(attributes.has('span')).toBe(false);
  });

  it('skips what it does not recognize', () => {
    const { elements: attributes } = parseLynxElementAttributes(`
      import { ɵɵDirectiveDeclaration } from '@angular/core';
      import * as i0 from '@angular/core';
      declare const other: string;
      declare class NotADirective { value: string; method(): void; untyped; }
      declare class Mixin {}
      declare class Odd extends Mixin {
        static ɵcmp: i0.ɵɵComponentDeclaration<Odd, "odd", never, {}, {}, never, never>;
        static ɵdir: ɵɵDirectiveDeclaration<Odd, "odd", never, {
          "a": { "alias": "a"; };
          "b": string;
          "c": { "required": false; };
          "d": { "alias": 1; };
          method(): void;
        }, {}, never, never, true, never>;
      }
      declare class Bare { static ɵdir: i0.ɵɵDirectiveDeclaration; }
      declare class Wide extends Odd {
        static ɵdir: i0.ɵɵDirectiveDeclaration<Wide, string, never, Record<string, never>>;
      }
      declare class FromNamespace extends i0.Base {
        static ɵdir: i0.ɵɵDirectiveDeclaration<FromNamespace, "ns", never, {}>;
      }
      declare class Loop extends Loop {
        static ɵdir: i0.ɵɵDirectiveDeclaration<Loop, "loop", never, { "x": { "alias": "x"; }; }>;
      }
      export declare const LYNX_ELEMENTS: readonly [typeof Odd, typeof Bare, typeof Wide, typeof FromNamespace, typeof Loop, typeof Missing, typeof i0.Foo, string];
    `);

    expect(
      Object.fromEntries([...attributes].map(([k, v]) => [k, [...v]])),
    ).toEqual({
      odd: ['a'],
      ns: [],
      loop: ['x'],
    });
  });

  it('is empty without LYNX_ELEMENTS, or with one of another shape', () => {
    expect(
      parseLynxElementAttributes(
        DECLARATIONS.replace(/LYNX_ELEMENTS/g, 'OTHER'),
      ),
    ).toEqual({ elements: new Map(), common: new Set() });
    expect(
      parseLynxElementAttributes('export declare const LYNX_ELEMENTS;').elements
        .size,
    ).toBe(0);
    expect(
      parseLynxElementAttributes(
        'export declare const LYNX_ELEMENTS: readonly string[];',
      ).elements.size,
    ).toBe(0);
    expect(
      parseLynxElementAttributes(
        DECLARATIONS.replace('LYNX_ELEMENTS: readonly [', 'LYNX_ELEMENTS: ['),
      ).elements.has('view'),
    ).toBe(true);
  });

  it('gives the attributes every Lynx element takes as common', () => {
    expect([...parseLynxElementAttributes(DECLARATIONS).common]).toEqual([
      'id',
      'accessibility-label',
    ]);
  });
});

describe('WEB_TAG_ELEMENTS', () => {
  it("is the runtime's list of the HTML tags it renders as Lynx elements", () => {
    const source = fs.readFileSync(
      path.join(
        import.meta.dirname,
        '../../runtime/src/lib/lynx-document/web-tags.ts',
      ),
      'utf-8',
    );
    const listed = (name: string): string[] =>
      [
        ...new RegExp(`const ${name} = \\[([^\\]]*)\\]`)
          .exec(source)![1]!
          .matchAll(/'([a-z0-9]+)'/g),
      ].map(([, tag]) => tag!);

    expect(Object.fromEntries(WEB_TAG_ELEMENTS)).toEqual(
      Object.fromEntries([
        ...listed('TEXT_TAGS').map((tag) => [tag, 'text']),
        ...listed('VIEW_TAGS').map((tag) => [tag, 'view']),
        ['img', 'image'],
      ]),
    );
  });
});

describe('readLynxElementAttributes', () => {
  const roots: string[] = [];
  const makeRoot = (files: Record<string, string>): string => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lynx-attributes-'));
    roots.push(root);
    fs.writeFileSync(path.join(root, 'package.json'), '{}');
    for (const [file, contents] of Object.entries(files)) {
      const full = path.join(root, 'node_modules/@blotch/angular-lynx', file);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, contents);
    }
    return root;
  };

  afterEach(() => {
    for (const root of roots.splice(0)) {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('reads the runtime this package resolves, whose directives declare the attributes Lynx reads', () => {
    const { elements: attributes, common } = readLynxElementAttributes(
      import.meta.dirname,
    )!;

    expect(attributes.get('image')).toContain('src');
    expect(attributes.get('list-item')).toContain('item-key');
    expect(attributes.get('scroll-view')).toContain('scroll-orientation');
    expect(attributes.get('view')).toContain('accessibility-label');
    expect(attributes.get('text')).toContain('text-maxline');
    expect(attributes.get('div')).toContain('flatten');
    // A field's directive adds behavior, and its attributes are still declared.
    expect(attributes.get('input')).toContain('placeholder');
    // Every element's, from LynxElementBase.
    expect(common).toContain('accessibility-label');
    expect(common).toContain('consume-slide-event');
    expect(common).not.toContain('src');
  });

  it("follows the manifest's export, or its types field", () => {
    expect(
      readLynxElementAttributes(
        makeRoot({
          'package.json': JSON.stringify({
            name: '@blotch/angular-lynx',
            exports: {
              './package.json': './package.json',
              '.': { types: './types/index.d.ts' },
            },
          }),
          'types/index.d.ts': DECLARATIONS,
        }),
      )?.elements.has('view'),
    ).toBe(true);
    expect(
      readLynxElementAttributes(
        makeRoot({
          'package.json': JSON.stringify({ types: 'index.d.ts' }),
          'index.d.ts': DECLARATIONS,
        }),
      )?.elements.has('view'),
    ).toBe(true);
  });

  it("is undefined when the runtime, its declarations or their LYNX_ELEMENTS can't be found", () => {
    // No runtime installed.
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'lynx-attributes-'));
    roots.push(empty);
    expect(readLynxElementAttributes(empty)).toBeUndefined();
    // No types.
    expect(
      readLynxElementAttributes(makeRoot({ 'package.json': '{}' })),
    ).toBeUndefined();
    // Types that declare no LYNX_ELEMENTS.
    expect(
      readLynxElementAttributes(
        makeRoot({
          'package.json': JSON.stringify({ types: 'index.d.ts' }),
          'index.d.ts': 'export declare const x: number;',
        }),
      ),
    ).toBeUndefined();
  });
});
