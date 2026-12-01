import path from 'node:path';
import type { StyleIndex } from './style-index.js';

/**
 * The build's check of `animate.enter="…"` and `animate.leave="…"`.
 *
 * Angular takes the classes off again when the element's longest animation
 * or transition ends, and it works out which one that is from
 * `getComputedStyle()`. Lynx's main thread has no computed styles, so the
 * runtime answers from the build's index of the app's rules (see
 * animation-timing.ts and style-index.ts), which can't follow every rule: a
 * value from a `var()`, a rule in a `@media`, or a selector the runtime
 * can't check all of. The runtime answers no animation there, so Angular
 * takes an enter class off a frame after adding it, and removes a leaving
 * element at once. The build can see the classes a template names, so it
 * warns about each one such a rule sets a timing for.
 */

/**
 * A static `animate.enter` or `animate.leave` in Angular's compiled output:
 * `ɵɵanimateEnter("fade-in")`. A bound one (`[animate.enter]="classes()"`)
 * passes a function instead, whose classes only the running app knows.
 */
const ANIMATE_CLASS_CALL =
  /ɵɵanimate(?:Enter|Leave)\(\s*(["'])((?:(?!\1)[^\\]|\\.)*)\1\s*\)/g;

/**
 * The classes each compiled file names in a static `animate.enter` or
 * `animate.leave`, for the files of the app's own (not a library's).
 */
export const scanCompiledOutputForAnimateClasses = (
  fileCache: Map<string, string | Uint8Array>,
): Map<string, Set<string>> => {
  const byFile = new Map<string, Set<string>>();
  for (const [file, contents] of fileCache) {
    if (file.includes('node_modules')) continue;
    const code =
      typeof contents === 'string'
        ? contents
        : Buffer.from(contents).toString();
    if (!code.includes('ɵɵanimate')) continue;
    for (const match of code.matchAll(ANIMATE_CLASS_CALL)) {
      for (const name of match[2]!.split(/\s+/).filter(Boolean)) {
        let classes = byFile.get(file);
        if (!classes) byFile.set(file, (classes = new Set()));
        classes.add(name);
      }
    }
  }
  return byFile;
};

/**
 * The tokens of the rules whose timing the runtime can't tell: a rule whose
 * value is unknown (see the top of this file), and rules that require the
 * same of an element, at the same rank, whose stylesheets give a property
 * different values. The runtime can't tell which stylesheet comes later in
 * Lynx's, so it takes a value only where their winners agree (its
 * matchedAnimationTimingFor), and the last rule in each stylesheet wins
 * there.
 */
const unresolvedTokens = (index: StyleIndex): Set<string> => {
  const unresolved = new Set<string>();
  // Each stylesheet's last value, by what its rules require and the property.
  const bySelector = new Map<
    string,
    { tokens: string[]; values: Map<number, string | null> }
  >();
  for (const [
    tokens,
    ancestors,
    property,
    value,
    rank,
    sheet,
  ] of index.animations ?? []) {
    if (value === null) for (const token of tokens) unresolved.add(token);
    const key = JSON.stringify([tokens, ancestors, property, rank]);
    let entry = bySelector.get(key);
    if (!entry) bySelector.set(key, (entry = { tokens, values: new Map() }));
    // The index lists the rules in order, so a later one replaces it.
    entry.values.set(sheet, value);
  }
  for (const { tokens, values } of bySelector.values()) {
    if (new Set(values.values()).size < 2) continue;
    for (const token of tokens) unresolved.add(token);
  }
  return unresolved;
};

/**
 * A warning for each class an `animate.enter` or `animate.leave` names that
 * a rule sets an animation or transition timing for that the runtime can't
 * tell (see unresolvedTokens), naming the file.
 */
export const unresolvedAnimateClassWarnings = (
  classesByFile: ReadonlyMap<string, ReadonlySet<string>>,
  index: StyleIndex,
): string[] => {
  const unresolved = unresolvedTokens(index);
  const warnings: string[] = [];
  for (const [file, classes] of classesByFile) {
    for (const name of classes) {
      if (!unresolved.has(name)) continue;
      warnings.push(
        `${path.relative(process.cwd(), file)}: animate.enter or animate.leave ` +
          `uses the class "${name}", whose animation or transition timing ` +
          "the build can't resolve to one value: a rule for it uses var(), " +
          'is inside @media or another at-rule, or has a selector the ' +
          "runtime can't match, or two stylesheets give it different " +
          'values. On iOS and Android its animation is then ' +
          'cut short: set its animation or transition in a plain rule for ' +
          'the class, or use (animate.enter) / (animate.leave) with ' +
          'animationComplete().',
      );
    }
  }
  return warnings;
};
