import { describe, expect, it } from 'vitest';

import {
  ANGULAR_GLOBALS,
  ECMASCRIPT_GLOBALS,
  LYNX_GLOBALS,
  STAND_IN_CLASSES,
  STAND_IN_GLOBALS,
  STAND_IN_MEMBERS,
  WEB_GLOBALS,
  isMainThreadGlobal,
} from '../main-thread-globals-list.mjs';
import { WEBGL_OBJECT_NAMES } from './lib/canvas/webgl2-brand';
import { LynxGlobalDocument } from './lib/global-events/global-events';

// The list of the main thread's globals that `ng test`'s strictGlobals mode
// reads (the web globals are held to main-thread-globals.d.ts by
// tsconfig-shared.test.ts).

/**
 * Every property name on `prototype` and the prototypes it inherits from,
 * short of Object's.
 */
const membersOf = (prototype: object): Set<string> => {
  const names = new Set<string>();
  for (
    let current: object | null = prototype;
    current && current !== Object.prototype;
    current = Object.getPrototypeOf(current)
  ) {
    for (const name of Object.getOwnPropertyNames(current)) names.add(name);
  }
  return names;
};

describe('main-thread-globals-list', () => {
  it("lists the document stand-in's members as the runtime's document has them", () => {
    const members = membersOf(LynxGlobalDocument.prototype);
    // createElement() and createElementNS() are added to it for images and
    // canvases (canvas/enable-canvas.ts).
    const added = new Set(['createElement', 'createElementNS']);
    for (const name of STAND_IN_MEMBERS.document) {
      if (!added.has(name)) expect(members).toContain(name);
    }
  });

  it("lists every WebGL class the runtime's canvas installs", () => {
    expect(STAND_IN_CLASSES).toEqual(
      expect.arrayContaining([...WEBGL_OBJECT_NAMES]),
    );
  });

  it('lists each name once', () => {
    const names = [
      ...WEB_GLOBALS,
      ...STAND_IN_GLOBALS,
      ...STAND_IN_CLASSES,
      ...ECMASCRIPT_GLOBALS,
      ...LYNX_GLOBALS,
      ...ANGULAR_GLOBALS,
    ];
    expect(names.length).toBe(new Set(names).size);
  });

  it("tells the main thread's globals from those it lacks", () => {
    for (const name of [
      'fetch',
      'document',
      'Map',
      'lynx',
      '__CreateView',
      'ngDevMode',
      'structuredClone',
      'EventTarget',
      'Event',
      'CustomEvent',
      'Node',
      'WebGLBuffer',
    ]) {
      expect(isMainThreadGlobal(name)).toBe(true);
    }
    for (const name of [
      'FormData',
      'WebSocket',
      'Intl',
      'localStorage',
      'Atomics',
      'Float16Array',
      'SharedArrayBuffer',
      'MutationObserver',
      'process',
    ]) {
      expect(isMainThreadGlobal(name)).toBe(false);
    }
  });
});
