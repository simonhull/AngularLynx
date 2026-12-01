// cspell:words srcc titel
import { describe, expect, it } from 'vitest';
import type { AngularDiagnosticMessage } from './angular-diagnostics.js';
import {
  resolveElementChecks,
  sortAngularDiagnostics,
} from './element-checks.js';
import type { LynxElementAttributes } from './lynx-element-attributes.js';

const attributes: LynxElementAttributes = {
  elements: new Map([
    ['view', new Set(['accessibility-label', 'flatten'])],
    ['image', new Set(['src', 'accessibility-label'])],
    ['div', new Set(['accessibility-label', 'flatten'])],
  ]),
  common: new Set(['accessibility-label']),
};

// Angular's texts, as `ng build` printed them for a component that imports
// nothing and one that leaves a component out of its imports.
const unknownView: AngularDiagnosticMessage = {
  text: "NG8001: 'view' is not a known element:\n1. If 'view' is an Angular component, then verify that it is included in the '@Component.imports' of this component.",
  location: { file: '/app/src/app/app.ts', line: 3, column: 4 },
};
const declaredSrc = {
  text: "NG8002: Can't bind to 'src' since it isn't a known property of 'image'. Find more at https://next.angular.dev/errors/NG8002",
};
const declaredOnDiv = {
  text: "NG8002: Can't bind to 'flatten' since it isn't a known property of 'div'.",
};
const mistypedSrc: AngularDiagnosticMessage = {
  text: "NG8002: Can't bind to 'srcc' since it isn't a known property of 'image'. Find more at https://next.angular.dev/errors/NG8002",
  location: { file: '/app/src/app/app.ts', line: 5, column: 13 },
};
const missingBadge = {
  text: "NG8001: 'app-badge' is not a known element:\n1. If 'app-badge' is an Angular component, then verify that it is included in the '@Component.imports' of this component.",
};
const mistypedInput = {
  text: "NG8002: Can't bind to 'titel' since it isn't a known property of 'app-card'.",
};
// A component's host, and an element LYNX_ELEMENTS has no directive for.
const labelOnHost = {
  text: "NG8002: Can't bind to 'accessibility-label' since it isn't a known property of 'app-like-icon'.",
};
const commonOnCanvas = {
  text: "NG8002: Can't bind to 'accessibility-label' since it isn't a known property of 'canvas'.",
};
const flattenOnHost = {
  text: "NG8002: Can't bind to 'flatten' since it isn't a known property of 'app-like-icon'.",
};
const typeError = { text: "TS2322: Type 'number' is not assignable" };
const unusedWarning = { text: 'NG8113: Hello is not used' };

const diagnostics = {
  errors: [
    unknownView,
    declaredSrc,
    declaredOnDiv,
    mistypedSrc,
    missingBadge,
    mistypedInput,
    labelOnHost,
    commonOnCanvas,
    flattenOnHost,
    typeError,
  ],
  warnings: [unusedWarning],
};

const LYNX_NOTE = {
  text: "LYNX_ELEMENTS declares no 'srcc' attribute for <image>. If it's a directive's input, add the directive to the component's imports. If Lynx reads an attribute by that name, bind it with [attr.srcc].",
};

describe('sortAngularDiagnostics', () => {
  it("reports as warnings the unknown elements and properties LYNX_ELEMENTS doesn't explain, and leaves out those it does", () => {
    expect(sortAngularDiagnostics(diagnostics, 'warning', attributes)).toEqual({
      errors: [typeError],
      warnings: [
        { ...mistypedSrc, notes: [LYNX_NOTE] },
        missingBadge,
        mistypedInput,
        flattenOnHost,
        unusedWarning,
      ],
    });
  });

  it("reports them as errors with 'error'", () => {
    expect(sortAngularDiagnostics(diagnostics, 'error', attributes)).toEqual({
      errors: [
        { ...mistypedSrc, notes: [LYNX_NOTE] },
        missingBadge,
        mistypedInput,
        flattenOnHost,
        typeError,
      ],
      warnings: [unusedWarning],
    });
  });

  it("leaves every unknown element and property out with 'off', as the build always did", () => {
    expect(sortAngularDiagnostics(diagnostics, 'off', attributes)).toEqual({
      errors: [typeError],
      warnings: [unusedWarning],
    });
  });

  it("leaves them all out when LYNX_ELEMENTS couldn't be read, rather than report every Lynx element", () => {
    expect(sortAngularDiagnostics(diagnostics, 'error', undefined)).toEqual({
      errors: [typeError],
      warnings: [unusedWarning],
    });
  });

  it('reports one Angular gave as a warning at the level asked for', () => {
    expect(
      sortAngularDiagnostics({ warnings: [missingBadge] }, 'error', attributes),
    ).toEqual({ errors: [missingBadge], warnings: [] });
  });

  it('keeps the notes Angular gave, and adds the Lynx note after them', () => {
    const note = { text: 'Angular said so.' };
    expect(
      sortAngularDiagnostics(
        { errors: [{ ...mistypedSrc, notes: [note] }] },
        'warning',
        attributes,
      ).warnings[0]?.notes,
    ).toEqual([note, LYNX_NOTE]);
  });

  it("reports one of a form it can't read, with no note", () => {
    const odd = [
      { text: "NG8002: 'x' isn't a known property of something" },
      { text: 'NG8001: view is not a known element' },
    ];
    expect(
      sortAngularDiagnostics({ errors: odd }, 'warning', attributes),
    ).toEqual({ errors: [], warnings: odd });
    expect(sortAngularDiagnostics({ errors: odd }, 'off', attributes)).toEqual({
      errors: [],
      warnings: [],
    });
  });

  it('keeps a diagnostic with no text as it is', () => {
    expect(
      sortAngularDiagnostics({ errors: [{}] }, 'warning', attributes),
    ).toEqual({ errors: [{}], warnings: [] });
  });

  it('returns empty lists when Angular reports nothing', () => {
    expect(sortAngularDiagnostics({}, 'warning', attributes)).toEqual({
      errors: [],
      warnings: [],
    });
  });
});

describe('resolveElementChecks', () => {
  it("is 'warning' when neither the plugin nor angular.json sets it", () => {
    expect(resolveElementChecks(undefined, undefined)).toBe('warning');
    expect(resolveElementChecks(undefined, {})).toBe('warning');
  });

  it("takes angular.json's build option", () => {
    expect(resolveElementChecks(undefined, { elementChecks: 'error' })).toBe(
      'error',
    );
    expect(resolveElementChecks(undefined, { elementChecks: 'off' })).toBe(
      'off',
    );
  });

  it("lets the plugin's option win", () => {
    expect(resolveElementChecks('off', { elementChecks: 'error' })).toBe('off');
  });

  // A JavaScript lynx.config.ts isn't type-checked.
  it('rejects any other value', () => {
    expect(() => resolveElementChecks('warn' as never, undefined)).toThrow(
      `elementChecks must be 'warning', 'error' or 'off', not "warn"`,
    );
  });
});
