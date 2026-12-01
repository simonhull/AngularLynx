import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  scanCompiledOutputForAnimateClasses,
  unresolvedAnimateClassWarnings,
} from './animate-classes.js';
import { styleIndexOf } from './style-index.js';

const file = path.join(process.cwd(), 'src/app/app.ts');

describe('scanCompiledOutputForAnimateClasses', () => {
  it("reads the classes of each static animate.enter and animate.leave in Angular's output", () => {
    const code = `
      i0.ɵɵanimateEnter("fade-in  slide");
      i0.ɵɵanimateLeave('fade-out');
      i0.ɵɵanimateEnter(ctx.classes);
      i0.ɵɵanimateLeaveListener(function () {});
    `;
    expect(
      scanCompiledOutputForAnimateClasses(
        new Map<string, string | Uint8Array>([
          [file, code],
          ['/app/other.ts', new TextEncoder().encode('ɵɵanimateLeave("x")')],
          ['/app/node_modules/lib/index.js', 'ɵɵanimateEnter("lib")'],
          ['/app/plain.ts', 'export const a = 1;'],
        ]),
      ),
    ).toEqual(
      new Map([
        [file, new Set(['fade-in', 'slide', 'fade-out'])],
        ['/app/other.ts', new Set(['x'])],
      ]),
    );
  });

  it('reads nothing from a call with no classes', () => {
    expect(
      scanCompiledOutputForAnimateClasses(
        new Map([[file, 'ɵɵanimateEnter("  ")']]),
      ).size,
    ).toBe(0);
  });
});

describe('unresolvedAnimateClassWarnings', () => {
  const classes = new Map([[file, new Set(['fade-in', 'fade-out', 'other'])]]);

  it("warns about the classes a rule sets a timing for that the runtime can't tell", () => {
    const index = styleIndexOf([
      '.fade-in { animation: fade 300ms }',
      '@media (min-width: 600px) { .fade-out { animation-duration: 1s } }',
      '.box { transition-duration: var(--d) }',
    ]);
    const warnings = unresolvedAnimateClassWarnings(classes, index);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(path.join('src', 'app', 'app.ts'));
    expect(warnings[0]).toContain('"fade-out"');
  });

  // The runtime can't tell which stylesheet comes later in Lynx's, so it
  // reads no timing where their winning rules disagree.
  it('warns about a class whose stylesheets give it different timings', () => {
    const index = styleIndexOf([
      '.fade-in { animation: fade 300ms }',
      '.fade-in { animation: fade 500ms } .fade-out { animation: out 1s }',
      '.fade-out { animation: out 1s }',
    ]);
    const warnings = unresolvedAnimateClassWarnings(classes, index);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('"fade-in"');
  });

  it('takes the last rule in a stylesheet, as the runtime does', () => {
    const index = styleIndexOf([
      '.fade-in { animation-duration: 1s } .fade-in { animation-duration: 300ms }',
      '.fade-in { animation-duration: 300ms }',
    ]);
    expect(unresolvedAnimateClassWarnings(classes, index)).toEqual([]);
  });

  it('warns about nothing without animation rules', () => {
    expect(
      unresolvedAnimateClassWarnings(
        classes,
        styleIndexOf(['.a { color: red }']),
      ),
    ).toEqual([]);
  });
});
