// cspell:words Coché Activé Développé Enfoncé
import {
  createEnvironmentInjector,
  type EnvironmentInjector,
  inject,
  Injector,
  InjectionToken,
  runInInjectionContext,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  BrowserTestingModule,
  platformBrowserTesting,
} from '@angular/platform-browser/testing';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  accessibilityWords,
  ENGLISH_ACCESSIBILITY_WORDS,
  setAccessibilityWords,
} from '../lynx-element/aria-words';
import { LynxRendererFactory2 } from '../renderer/lynx-renderer-factory2';
import { LYNX_DOCUMENT } from '../renderer/token';
import { InMemoryDocument } from '../testing/in-memory-document';
import {
  ACCESSIBILITY_WORDS,
  provideAccessibilityWords,
} from './accessibility-words';

/**
 * An injector with `providers` under one with no parent.
 */
const injectorWith = (
  providers: Parameters<typeof createEnvironmentInjector>[0],
): EnvironmentInjector =>
  createEnvironmentInjector(
    providers,
    Injector.create({ providers: [] }) as EnvironmentInjector,
  );

describe('ACCESSIBILITY_WORDS', () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  afterEach(() => {
    setAccessibilityWords(ENGLISH_ACCESSIBILITY_WORDS);
  });

  it('is English in an app that gives none', () => {
    expect(TestBed.inject(ACCESSIBILITY_WORDS)).toBe(
      ENGLISH_ACCESSIBILITY_WORDS,
    );
  });

  it('takes the words given, and keeps English for the rest', () => {
    const words = injectorWith([
      provideAccessibilityWords({ checked: 'Coché', on: 'Activé' }),
    ]).get(ACCESSIBILITY_WORDS);

    expect(words.checked).toBe('Coché');
    expect(words.on).toBe('Activé');
    expect(words.off).toBe('Off');
  });

  it('runs a function in the injection context, when the app starts', () => {
    const LANGUAGE = new InjectionToken<string>('language');
    const words = injectorWith([
      { provide: LANGUAGE, useValue: 'fr' },
      provideAccessibilityWords(() => ({
        expanded: inject(LANGUAGE) === 'fr' ? 'Développé' : 'Expanded',
      })),
    ]).get(ACCESSIBILITY_WORDS);

    expect(words.expanded).toBe('Développé');
    expect(words.collapsed).toBe('Collapsed');
  });

  it('gives the elements the words the renderer was made with', () => {
    const injector = injectorWith([
      { provide: LYNX_DOCUMENT, useFactory: () => new InMemoryDocument() },
      provideAccessibilityWords({ pressed: 'Enfoncé' }),
    ]);
    runInInjectionContext(injector, () => new LynxRendererFactory2());

    expect(accessibilityWords().pressed).toBe('Enfoncé');
  });
});
