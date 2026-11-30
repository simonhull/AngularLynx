import * as compiler from '@angular/compiler';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { mayRecycleSource, recycleSource } from './list-recycle-source';

const ROW = '@for (c of xs; track c) {<list-item></list-item>}';
const LIST = `<list recycle>${ROW}</list>`;
const IMPORT =
  "import { LynxListFor as ɵLynxListFor } from '@blotch/angular-lynx';";

/**
 * The file rewritten, with `files` as the templates on disk.
 */
const recycle = (source: string, files: Record<string, string> = {}) =>
  recycleSource(compiler, ts, '/app/a.ts', source, (file) => files[file]);

describe('mayRecycleSource', () => {
  it('needs a component, and a recycled list in it or its template', () => {
    const read = (file: string) => (file === '/app/a.html' ? LIST : undefined);
    expect(
      mayRecycleSource(
        '/app/a.ts',
        `@Component({ template: '${LIST}' })`,
        read,
      ),
    ).toBe(true);
    expect(
      mayRecycleSource(
        '/app/a.ts',
        "@Component({ templateUrl: './a.html' })",
        read,
      ),
    ).toBe(true);
    expect(
      mayRecycleSource(
        '/app/a.ts',
        "@Component({ templateUrl: './b.html' })",
        read,
      ),
    ).toBe(false);
    expect(mayRecycleSource('/app/a.ts', LIST, read)).toBe(false);
  });
});

describe('recycleSource', () => {
  it('rewrites an inline template in place and adds the directive', () => {
    const source = `import { Component } from '@angular/core';
@Component({
  imports: [A],
  template: \`${LIST}\`,
})
export class A {}
`;
    const result = recycle(source)!;
    expect(result.code)
      .toBe(`import { Component } from '@angular/core'; ${IMPORT}
@Component({
  imports: [A, ɵLynxListFor],
  template: \`<list>@let lynxRecycled0 = xs;<list-item *lynxListFor="let c of lynxRecycled0; let $index = index; let $first = first; let $last = last; let $even = even; let $odd = odd; let $count = count"></list-item></list>\`,
})
export class A {}
`);
    // The lines after the import keep their numbers.
    expect(result.code.split('\n')).toHaveLength(source.split('\n').length);
    expect(result.warnings).toEqual([]);
    expect(result.templateFiles).toEqual([]);
  });

  it('escapes what it adds for the quotes around the template', () => {
    const template = `<list recycle>@for (c of xs; track c) {<list-item reuse-identifier="row"></list-item>}</list>`;
    const code = recycle(
      `@Component({ imports: [], template: '${template}' }) class A {}`,
    )!.code;
    expect(code).toContain(
      "itemAttributes: (c, $index) => ({ \\'reuse-identifier\\': \\'row\\' })",
    );
    expect(code).toContain('imports: [ɵLynxListFor]');
    // A file without imports gets the directive's at its start.
    expect(code.startsWith(`${IMPORT} @Component`)).toBe(true);
  });

  it('puts back a template whose literal has escapes as a template literal', () => {
    const result = recycle(
      `@Component({\n  imports: [],\n  template: "<view>\\n</view>${LIST}<list recycle>@for (c of xs; track c) {}</list>",\n}) class A {}`,
    )!;
    expect(result.code).toContain(
      'template: `<view>\n</view><list>@let lynxRecycled0 = xs;<list-item *lynxListFor=',
    );
    expect(result.warnings).toEqual([
      expect.objectContaining({ file: '/app/a.ts', line: 3, column: 13 }),
    ]);
  });

  it('puts an external template in place of its templateUrl, and says where it read it', () => {
    const html = `<view></view>\n<list recycle>\n  ${ROW}\n  @for (c of xs; track c) {}\n</list>`;
    const result = recycle(
      `@Component({ imports: [], templateUrl: './a.html' }) class A {}`,
      { '/app/a.html': html },
    )!;
    expect(result.code).toContain(
      'template: `<view></view>\n<list>\n  @let lynxRecycled0 = xs;',
    );
    expect(result.code).not.toContain('templateUrl');
    expect(result.templateFiles).toEqual(['/app/a.html']);
    expect(result.warnings).toEqual([
      expect.objectContaining({ file: '/app/a.html', line: 4, column: 3 }),
    ]);
  });

  it('escapes an external template for the template literal it goes in', () => {
    const result = recycle(
      "@Component({ imports: [], templateUrl: './a.html' }) class A {}",
      { '/app/a.html': `<view title="\`\${a}\\"></view>${LIST}` },
    )!;
    expect(result.code).toContain(
      'template: `<view title="\\`\\${a}\\\\"></view><list>',
    );
  });

  it('leaves a component whose templateUrl is missing, or without a recycled list', () => {
    expect(
      recycle(
        "@Component({ templateUrl: './a.html' }) class A {} // <list recycle>",
      ),
    ).toBeUndefined();
    expect(
      recycle(`@Component({ templateUrl: './a.html' }) class A {} // ${LIST}`, {
        '/app/a.html': '<list></list>',
      }),
    ).toBeUndefined();
    expect(
      recycle(
        `@Component({ template: '<list></list>' }) class A {} // ${LIST}`,
      ),
    ).toBeUndefined();
    expect(
      recycle(`@Component({ template: TEMPLATE }) class A {} // ${LIST}`),
    ).toBeUndefined();
    expect(recycle(`@Component() class A {} // ${LIST}`)).toBeUndefined();
    expect(
      recycle(`@Directive({ template: '${LIST}' }) class A {} // @Component`),
    ).toBeUndefined();
  });

  it('adds imports to a component without them, after the metadata’s brace', () => {
    expect(
      recycle(`@ng.Component({ 'template': \`${LIST}\` }) class A {}`)!.code,
    ).toContain(`@ng.Component({ imports: [ɵLynxListFor], 'template': \``);
  });

  it('spreads imports that are not an array literal', () => {
    expect(
      recycle(
        `@Component({ imports: SHARED, template: \`${LIST}\` }) class A {}`,
      )!.code,
    ).toContain('imports: [...SHARED, ɵLynxListFor]');
  });

  it('leaves a component declared in an NgModule, and says why', () => {
    const result = recycle(
      `@Component({ standalone: false, template: \`${LIST}\` }) class A {}`,
    )!;
    expect(result.code).toBe(
      `@Component({ standalone: false, template: \`${LIST}\` }) class A {}`,
    );
    expect(result.warnings).toEqual([
      expect.objectContaining({
        line: 1,
        column: 12,
        message: expect.stringContaining('(standalone: false)'),
      }),
    ]);
  });

  it('adds no directive for a list whose @for it left', () => {
    const result = recycle(
      `import { A } from 'a';\n@Component({ imports: [], template: \`<list recycle>@for (c of xs; track c) {}</list>\` }) class A {}`,
    )!;
    expect(result.code).toBe(
      `import { A } from 'a';\n@Component({ imports: [], template: \`<list>@for (c of xs; track c) {}</list>\` }) class A {}`,
    );
    expect(result.warnings).toHaveLength(1);
  });

  it('rewrites every component of a file, once', () => {
    const result = recycle(
      `@Component({ imports: [], template: \`${LIST}\` }) class A {}
@Component({ imports: [], template: '<list></list>' }) class B {}
@Component({ imports: [], template: \`${LIST}\` }) class C {}`,
    )!;
    expect(result.code.match(/ɵLynxListFor/g)).toHaveLength(3);
  });
});
