import { readFileSync } from 'node:fs';
import path from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { REPO_ROOT } from '../../../release/src/packages.ts';
import {
  declaredGlobals,
  expectedMainThreadGlobals,
  MAIN_THREAD_GLOBALS_FILE,
  STAND_IN_GLOBALS,
} from './main-thread-globals.ts';

/**
 * The globals main-thread-globals.d.ts declares, read with TypeScript's
 * parser, as packages/runtime/src/tsconfig-shared.test.ts reads them.
 */
const parsedGlobals = (): readonly string[] => {
  const source = ts.createSourceFile(
    MAIN_THREAD_GLOBALS_FILE,
    readFileSync(MAIN_THREAD_GLOBALS_FILE, 'utf8'),
    ts.ScriptTarget.Latest,
  );
  return source.statements.flatMap((statement) => {
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      return [statement.name.text];
    }
    if (ts.isVariableStatement(statement)) {
      return statement.declarationList.declarations.map((declaration) =>
        declaration.name.getText(source),
      );
    }
    return [];
  });
};

/**
 * The globals page's checks (fixtures/globals.ts), by name, each with the
 * name its `typeof` reads.
 */
const pageChecks = (): readonly (readonly [string, string | undefined])[] => {
  const file = path.join(REPO_ROOT, 'packages/e2e/fixtures/globals.ts');
  const source = ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
  );
  const checks = source.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => statement.declarationList.declarations)
    .find((declaration) => declaration.name.getText(source) === 'CHECKS');
  const object = checks?.initializer;
  if (!object || !ts.isObjectLiteralExpression(object)) {
    throw new Error('fixtures/globals.ts has no CHECKS object');
  }
  return object.properties.filter(ts.isPropertyAssignment).map((property) => {
    const check = property.initializer;
    const read =
      ts.isArrowFunction(check) &&
      ts.isTypeOfExpression(check.body) &&
      ts.isIdentifier(check.body.expression)
        ? check.body.expression.text
        : undefined;
    return [property.name.getText(source), read] as const;
  });
};

describe('the globals page and native/globals.yaml', () => {
  it('reads the globals main-thread-globals.d.ts declares', () => {
    const declared = declaredGlobals();
    expect(declared).toContain('fetch');
    expect(declared).toContain('console');
    expect(declared).not.toContain('document');
  });

  it("reads the same globals as TypeScript's parser, each once", () => {
    expect(declaredGlobals()).toEqual([...new Set(parsedGlobals())]);
  });

  it("runs with only Node's own modules, as the native jobs run it", () => {
    // The native E2E jobs run the harness from a checkout without `npm ci`.
    const imports = readFileSync(
      path.join(REPO_ROOT, 'packages/e2e/src/native/main-thread-globals.ts'),
      'utf8',
    ).matchAll(/^import .* from '([^']+)';$/gm);
    for (const [, specifier = ''] of imports) {
      expect(
        specifier.startsWith('node:') || specifier.startsWith('.'),
        specifier,
      ).toBe(true);
    }
  });

  it('checks each global by its own name, as shared code would name it', () => {
    for (const [name, read] of pageChecks()) {
      expect(read, name).toBe(name);
    }
  });

  it('checks every global the declaration file declares and every stand-in', () => {
    const checked = new Set(pageChecks().map(([name]) => name));
    for (const name of [...declaredGlobals(), ...STAND_IN_GLOBALS]) {
      expect(checked.has(name), name).toBe(true);
    }
  });

  it('never allows a declared global as a stand-in too', () => {
    const declared = new Set(declaredGlobals());
    expect(STAND_IN_GLOBALS.filter((name) => declared.has(name))).toEqual([]);
  });

  it('expects the declared globals and the stand-ins, sorted as the page sorts them', () => {
    const expected = expectedMainThreadGlobals().split(' ');
    expect(expected).toEqual(
      [...declaredGlobals(), ...STAND_IN_GLOBALS].sort(),
    );
  });
});
