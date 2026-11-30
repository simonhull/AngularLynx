import * as compiler from '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { mayRecycle, recycleTemplate } from './list-recycle';
import { applyEdits } from './source-map-edits';

/**
 * The template as the rewrite leaves it, and its warnings.
 */
const recycle = (template: string) => {
  const { edits, warnings } = recycleTemplate(compiler, template, 'app.html');
  return {
    code: applyEdits(template, edits),
    warnings: warnings.map(({ message }) => message),
    offsets: warnings.map(({ offset }) => offset),
  };
};

/**
 * The `*lynxListFor` value the rewrite gave the template's one row.
 */
const microsyntax = (code: string): string[] => {
  const match = /\*lynxListFor="([^"]*)"/.exec(code);
  expect(match).not.toBeNull();
  return match![1]!.split('; ');
};

describe('mayRecycle', () => {
  it('needs a <list> and the word recycle', () => {
    expect(mayRecycle('<list recycle>')).toBe(true);
    expect(mayRecycle('<list\n  recycle>')).toBe(true);
    expect(mayRecycle('<list>')).toBe(false);
    expect(mayRecycle('<list-item recycle>')).toBe(false);
    expect(mayRecycle('<view>recycle</view>')).toBe(false);
  });
});

describe('recycleTemplate', () => {
  it('rewrites a @for in a <list recycle> as a *lynxListFor row', () => {
    const { code, warnings } = recycle(
      `<list recycle list-type="single">
  @for (c of contacts(); track c.id) {
    <list-item><text>{{ c.name }}</text></list-item>
  }
</list>`,
    );
    expect(warnings).toEqual([]);
    expect(code).toBe(
      `<list list-type="single">
  @let lynxRecycled0 = contacts();
    <list-item *lynxListFor="let c of lynxRecycled0; trackBy: ($index, c) => c.id; let $index = index; let $first = first; let $last = last; let $even = even; let $odd = odd; let $count = count"><text>{{ c.name }}</text></list-item>
${'  '}
</list>`,
    );
  });

  it('parses as Angular reads it, with the directive bound and the variables declared', () => {
    const { code } = recycle(
      `<list recycle>
  @for (c of contacts(); track c.id; let i = $index, last = $last) {
    <list-item [estimated-main-axis-size-px]="64"><text>{{ i }} {{ last }}</text></list-item>
  } @empty {
    <list-item><text>None</text></list-item>
  }
</list>`,
    );
    const { nodes, errors } = compiler.parseTemplate(code, 'app.html', {});
    expect(errors).toBeNull();
    const list = nodes[0] as compiler.TmplAstElement;
    const [items, row, empty] = list.children;
    expect(items).toBeInstanceOf(compiler.TmplAstLetDeclaration);
    expect(row).toBeInstanceOf(compiler.TmplAstTemplate);
    const template = row as compiler.TmplAstTemplate;
    expect(
      template.templateAttrs.map(({ name, value }) => [
        name,
        typeof value === 'string'
          ? value
          : (value as compiler.ASTWithSource).source,
      ]),
    ).toEqual([
      ['lynxListFor', ''],
      ['lynxListForOf', 'lynxRecycled0'],
      ['lynxListForTrackBy', '($index, c) => c.id'],
      [
        'lynxListForItemAttributes',
        "(c, $index) => ({ 'estimated-main-axis-size-px': (64) })",
      ],
    ]);
    expect(
      template.variables.map(({ name, value }) => `${name}=${value}`),
    ).toEqual([
      'c=$implicit',
      '$index=index',
      '$first=first',
      '$last=last',
      '$even=even',
      '$odd=odd',
      '$count=count',
      'i=index',
      'last=last',
    ]);
    expect(empty).toBeInstanceOf(compiler.TmplAstIfBlock);
  });

  it('turns @empty into an @if beside the row that reads the same @let', () => {
    const { code } = recycle(
      `<list recycle>
  @for (c of contacts$ | async; track c) {
    <list-item><text>{{ c }}</text></list-item>
  } @empty {
    <list-item><text>None</text></list-item>
  }
</list>`,
    );
    expect(code).toContain('@let lynxRecycled0 = contacts$ | async;');
    expect(code).toContain(
      `@if (!$any(lynxRecycled0)?.length && !$any(lynxRecycled0)?.size) {
    <list-item><text>None</text></list-item>
  }`,
    );
    // The collection is read once.
    expect(code.match(/contacts\$/g)).toHaveLength(1);
  });

  it('gives no trackBy for track on the item, which the directive keys by identity', () => {
    const { code } = recycle(
      `<list recycle>@for (c of contacts(); track c) {<list-item></list-item>}</list>`,
    );
    expect(microsyntax(code)[1]).toBe('let $index = index');
  });

  it('passes the index to a track that reads it, under its alias', () => {
    expect(
      microsyntax(
        recycle(
          `<list recycle>@for (c of contacts(); track $index) {<list-item></list-item>}</list>`,
        ).code,
      )[1],
    ).toBe('trackBy: ($index, c) => $index');
    expect(
      microsyntax(
        recycle(
          `<list recycle>@for (c of contacts(); track i; let i = $index) {<list-item></list-item>}</list>`,
        ).code,
      )[1],
    ).toBe('trackBy: (i, c) => i');
  });

  it('keeps a track that reads the component, which the arrow function reads as the template does', () => {
    expect(
      microsyntax(
        recycle(
          `<list recycle>@for (c of contacts(); track keyOf(c, this.salt)) {<list-item></list-item>}</list>`,
        ).code,
      )[1],
    ).toBe('trackBy: ($index, c) => keyOf(c, this.salt)');
  });

  it('moves the layout attributes into itemAttributes and drops item-key', () => {
    const { code, warnings } = recycle(
      `<list recycle>
  @for (c of contacts(); track c.id; let i = $index) {
    <list-item class="row" estimated-main-axis-size-px="64" full-span sticky-top="false" recyclable="true" reuse-identifier="it's" [sticky-bottom]="c.pinned &amp;&amp; i > 2" [attr.item-key]="c.id" item-key="x" (tap)="open(c)"><text>{{ c.name }}</text></list-item>
  }
</list>`,
    );
    expect(warnings).toEqual([]);
    expect(code).toContain(
      `<list-item *lynxListFor="let c of lynxRecycled0; trackBy: ($index, c) => c.id; itemAttributes: (c, i) => ({ 'estimated-main-axis-size-px': 64, 'full-span': true, 'sticky-top': false, 'recyclable': true, 'reuse-identifier': 'it\\'s', 'sticky-bottom': (c.pinned && i > 2) }); `,
    );
    expect(code).toContain(
      `let i = index" class="row" (tap)="open(c)"><text>{{ c.name }}</text></list-item>`,
    );
  });

  it('quotes a track that holds a double quote for the attribute it goes in', () => {
    const { code } = recycle(
      `<list recycle>@for (c of contacts(); track c["id"]) {<list-item></list-item>}</list>`,
    );
    expect(code).toContain('trackBy: ($index, c) => c[&quot;id&quot;]');
    const { nodes } = compiler.parseTemplate(code, 'app.html', {});
    const row = (nodes[0] as compiler.TmplAstElement)
      .children[1] as compiler.TmplAstTemplate;
    expect((row.templateAttrs[2]!.value as compiler.ASTWithSource).source).toBe(
      '($index, c) => c["id"]',
    );
  });

  it('gives each @for its own @let name, one the template does not use', () => {
    const { code } = recycle(
      `<list recycle>
  @for (a of alphas(); track a) {<list-item></list-item>}
  @for (b of lynxRecycled0(); track b) {<list-item></list-item>}
</list>`,
    );
    expect(code).toContain('@let lynxRecycled1 = alphas();');
    expect(code).toContain('@let lynxRecycled2 = lynxRecycled0();');
  });

  it('leaves a <list> without recycle, and the @for elsewhere, as they are', () => {
    const template = `<list>
  @for (c of contacts(); track c.id) {<list-item></list-item>}
</list>
<list recycle></list>
@for (c of contacts(); track c.id) {<view></view>}`;
    const { code, warnings } = recycle(template);
    expect(warnings).toEqual([]);
    expect(code).toBe(template.replace('<list recycle>', '<list>'));
  });

  it('changes nothing in a template without a recycled list', () => {
    expect(recycleTemplate(compiler, '<list></list>', 'a.html')).toEqual({
      edits: [],
      warnings: [],
    });
  });

  it('leaves a template that does not parse to Angular, which reports it', () => {
    expect(
      recycleTemplate(compiler, '<list recycle>@for (c of x) {', 'a.html'),
    ).toEqual({ edits: [], warnings: [] });
  });

  it('rewrites the recycled lists inside another list’s rows', () => {
    const { code } = recycle(
      `<list>@for (g of groups(); track g.id) {<list-item><list recycle>@for (c of g.items; track c) {<list-item></list-item>}</list></list-item>}</list>`,
    );
    expect(code).toContain('@let lynxRecycled0 = g.items;');
    expect(code).toContain('@for (g of groups(); track g.id)');
  });

  it('looks inside blocks, elements and ng-templates for recycled lists', () => {
    const lists = (code: string) => code.match(/\*lynxListFor/g)?.length;
    const row = `<list recycle>@for (c of xs; track c) {<list-item></list-item>}</list>`;
    expect(
      lists(
        recycle(
          `@if (a) {${row}} @else {${row}}
@switch (b) { @case (1) {${row}} }
@defer {${row}} @placeholder {${row}} @loading {${row}} @error {${row}}
<ng-template>${row}</ng-template>
@for (x of y; track x) {${row}} @empty {${row}}
<view>${row}</view>`,
        ).code,
      ),
    ).toBe(11);
  });

  it('leaves the list’s own <list-item>s and ng-templates beside the rows', () => {
    const { code, warnings } = recycle(
      `<list recycle><list-item></list-item><ng-template>@for (c of xs; track c) {<list-item></list-item>}</ng-template>@for (c of xs; track c) {<list-item></list-item>}</list>`,
    );
    expect(warnings).toEqual([]);
    expect(code.match(/\*lynxListFor/g)).toHaveLength(1);
    expect(code).toContain('<list><list-item></list-item><ng-template>@for');
  });

  it('finds the recycled list in a @defer without its other blocks', () => {
    expect(
      recycle(
        `@defer {<list recycle>@for (c of xs; track c) {<list-item></list-item>}</list>}`,
      ).code,
    ).toContain('*lynxListFor');
  });

  describe('leaves the @for as it is, and says why', () => {
    const reason = (template: string): string => {
      const { code, warnings } = recycle(template);
      expect(code).not.toContain('lynxListFor');
      expect(warnings).toHaveLength(1);
      return warnings[0]!;
    };

    it('in a warning that says what to do', () => {
      expect(reason(`<list recycle>@for (c of xs; track c) {}</list>`)).toBe(
        'This @for in a <list recycle> builds every row up front, as a plain @for does: its body is empty. Rewrite it with *lynxListFor to recycle its rows.',
      );
    });

    it('at the @for', () => {
      const { offsets } = recycle(
        `<list recycle>\n  @for (c of xs; track c) {}</list>`,
      );
      expect(offsets).toEqual([17]);
    });

    it('when the row is not one <list-item>', () => {
      expect(
        reason(
          `<list recycle>@for (c of xs; track c) {<list-item></list-item><list-item></list-item>}</list>`,
        ),
      ).toContain('its body has more than one root');
      expect(
        reason(
          `<list recycle>@for (c of xs; track c) {@if (c) {<list-item></list-item>}}</list>`,
        ),
      ).toContain('its <list-item> is inside another block');
      expect(
        reason(
          `<list recycle>@for (c of xs; track c) {<list-item *ngIf="c"></list-item>}</list>`,
        ),
      ).toContain('a structural directive');
      expect(
        reason(`<list recycle>@for (c of xs; track c) {<app-row />}</list>`),
      ).toContain('its row is a <app-row>, not a <list-item>');
    });

    it('when the @for is not directly in the list', () => {
      expect(
        reason(
          `<list recycle>@if (a) {@for (c of xs; track c) {<list-item></list-item>}}</list>`,
        ),
      ).toContain('it is inside another block, not directly in the list');
    });

    it('when the list is inside an i18n block', () => {
      expect(
        reason(
          `<view i18n><list recycle>@for (c of xs; track c) {<list-item></list-item>}</list></view>`,
        ),
      ).toContain('it is inside an i18n block');
    });

    it('when track reads a variable a trackBy function is not given', () => {
      expect(
        reason(
          `<list recycle>@for (c of xs; track $count) {<list-item></list-item>}</list>`,
        ),
      ).toContain(
        'track reads $count, and the list gives it only the item and its index',
      );
      expect(
        reason(
          `<list recycle>@for (c of xs; track i + $index; let i = $index) {<list-item></list-item>}</list>`,
        ),
      ).toContain('track reads the index as both i and $index');
    });

    it('when a layout attribute reads something besides the item', () => {
      expect(
        reason(
          `<list recycle>@for (c of xs; track c) {<list-item [estimated-main-axis-size-px]="rowHeight()"></list-item>}</list>`,
        ),
      ).toContain(
        "its [estimated-main-axis-size-px] reads rowHeight, which the list doesn't read again when it changes",
      );
      expect(
        reason(
          `<list recycle>@for (c of xs; track c) {<list-item [sticky-top]="$first"></list-item>}</list>`,
        ),
      ).toContain('a layout attribute reads $first');
      expect(
        reason(
          `<list recycle>@for (c of xs; track c) {<list-item reuse-identifier="{{ c.kind }}"></list-item>}</list>`,
        ),
      ).toContain('its reuse-identifier is interpolated');
    });

    it('when a static layout attribute is not of its type', () => {
      expect(
        reason(
          `<list recycle>@for (c of xs; track c) {<list-item estimated-main-axis-size-px="tall"></list-item>}</list>`,
        ),
      ).toContain('its estimated-main-axis-size-px="tall" isn\'t a number');
      expect(
        reason(
          `<list recycle>@for (c of xs; track c) {<list-item full-span="yes"></list-item>}</list>`,
        ),
      ).toContain('its full-span="yes" isn\'t true or false');
    });
  });

  it('still takes recycle off a list whose @for it leaves', () => {
    const { code } = recycle(
      `<list recycle>@for (c of xs; track c) {<app-row />}</list>`,
    );
    expect(code).toBe(`<list>@for (c of xs; track c) {<app-row />}</list>`);
  });
});
