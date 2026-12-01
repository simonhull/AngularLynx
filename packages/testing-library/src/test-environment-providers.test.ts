/**
 * render() gives the app the providers of TestBed's test environment.
 *
 * `ng test` with angular.json's `providersFile` hands that file's providers to
 * TestBed: Angular's unit-test builder declares them in an NgModule and passes
 * it to `initTestEnvironment()` next to BrowserTestingModule (see
 * `createTestBedInitVirtualFile` in @angular/build). These specs set the
 * environment up the same way, since plain Vitest doesn't run the builder.
 */

import {
  Component,
  ErrorHandler,
  forwardRef,
  inject,
  InjectionToken,
  makeEnvironmentProviders,
  NgModule,
  provideEnvironmentInitializer,
} from '@angular/core';
import { getTestBed } from '@angular/core/testing';
import { BrowserModule } from '@angular/platform-browser';
import { LynxErrorHandler } from '@blotch/angular-lynx';
import {
  BrowserTestingModule,
  platformBrowserTesting,
} from '@angular/platform-browser/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { render } from './index.js';

const GREETING = new InjectionToken<string>('GREETING');
const environmentStarts: string[] = [];

@Component({
  selector: 'test-greeting',
  template: `<view><text>{{ greeting }}</text></view>`,
})
class Greeting {
  readonly greeting = inject(GREETING, { optional: true }) ?? 'no greeting';
}

/**
 * What Angular's builder makes of a providersFile's default export.
 */
@NgModule({
  providers: [
    { provide: GREETING, useValue: 'from providersFile' },
    makeEnvironmentProviders([
      provideEnvironmentInitializer(() => {
        environmentStarts.push('providersFile');
      }),
    ]),
  ],
})
class TestModule {}

describe('render() with a TestBed test environment', () => {
  afterEach(() => {
    getTestBed().resetTestEnvironment();
    environmentStarts.length = 0;
  });

  it("gives the app the environment's providers, as TestBed gives a TestBed test", async () => {
    getTestBed().initTestEnvironment(
      [BrowserTestingModule, TestModule],
      platformBrowserTesting(),
    );

    const { getByText } = await render(Greeting);

    expect(getByText('from providersFile')).toBeTruthy();
    expect(environmentStarts).toEqual(['providersFile']);
  });

  it("lets a spec's own providers override them", async () => {
    getTestBed().initTestEnvironment(
      [BrowserTestingModule, TestModule],
      platformBrowserTesting(),
    );

    const { getByText } = await render(Greeting, {
      providers: [{ provide: GREETING, useValue: 'from the spec' }],
    });

    expect(getByText('from the spec')).toBeTruthy();
  });

  it('still renders through Lynx, leaving out BrowserTestingModule', async () => {
    getTestBed().initTestEnvironment(
      [BrowserTestingModule, TestModule],
      platformBrowserTesting(),
    );

    const { container } = await render(Greeting);

    // BrowserTestingModule brings BrowserModule's DOM renderer, which would
    // draw <test-greeting> into the page in place of Lynx's elements.
    expect(container.tagName.toLowerCase()).toBe('page');
    expect(container.querySelector('test-greeting')).toBeNull();
    expect(container.querySelector('view > text')?.textContent).toBe(
      'from providersFile',
    );
  });

  it('leaves out BrowserTestingModule inside a module of the environment', async () => {
    const PREFIX = new InjectionToken<string>('PREFIX');

    @Component({
      selector: 'test-prefixed-greeting',
      template: `<view><text>{{ prefix }} {{ greeting }}</text></view>`,
    })
    class PrefixedGreeting {
      readonly prefix = inject(PREFIX);
      readonly greeting = inject(GREETING);
    }

    @NgModule({ providers: [{ provide: PREFIX, useValue: 'imported' }] })
    class PrefixModule {}

    /**
     * Brings BrowserTestingModule as BrowserDynamicTestingModule does, with a
     * forRoot()-style import and providers of its own next to it.
     */
    @NgModule({
      imports: [
        BrowserTestingModule,
        { ngModule: PrefixModule, providers: [] },
        [TestModule],
      ],
      exports: [BrowserTestingModule],
      providers: [{ provide: GREETING, useValue: 'wrapped' }],
    })
    class WrappedTestingModule {}

    getTestBed().initTestEnvironment(
      WrappedTestingModule,
      platformBrowserTesting(),
    );

    const { container } = await render(PrefixedGreeting);

    expect(container.querySelector('test-prefixed-greeting')).toBeNull();
    // The wrapping module's own provider follows its imports', as in
    // importProvidersFrom().
    expect(container.querySelector('view > text')?.textContent).toBe(
      'imported wrapped',
    );
    expect(environmentStarts).toEqual(['providersFile']);
  });

  it("leaves out BrowserModule inside a forRoot() entry, keeping the entry's providers", async () => {
    @NgModule({ imports: [BrowserModule] })
    class ConfiguredModule {}

    @NgModule({ imports: [BrowserModule] })
    class PlainModule {}

    getTestBed().initTestEnvironment(
      // initTestEnvironment() is typed for modules, but takes what
      // importProvidersFrom() takes.
      [
        {
          ngModule: ConfiguredModule,
          providers: [{ provide: GREETING, useValue: 'from forRoot()' }],
        },
        { ngModule: PlainModule },
      ] as never,
      platformBrowserTesting(),
    );

    const { container, componentRef } = await render(Greeting);

    expect(container.querySelector('test-greeting')).toBeNull();
    expect(container.querySelector('view > text')?.textContent).toBe(
      'from forRoot()',
    );
    // BrowserModule's ErrorHandler would replace Lynx's along with its
    // renderer.
    expect(componentRef.injector.get(ErrorHandler)).toBeInstanceOf(
      LynxErrorHandler,
    );
  });

  it('leaves out a browser module imported through forwardRef()', async () => {
    @NgModule({
      imports: [forwardRef(() => BrowserTestingModule), TestModule],
    })
    class ForwardRefModule {}

    getTestBed().initTestEnvironment(
      ForwardRefModule,
      platformBrowserTesting(),
    );

    const { container } = await render(Greeting);

    expect(container.querySelector('test-greeting')).toBeNull();
    expect(container.querySelector('view > text')?.textContent).toBe(
      'from providersFile',
    );
  });

  it('keeps a module that imports a browser module injectable', async () => {
    @NgModule({
      imports: [BrowserTestingModule],
      providers: [
        {
          provide: GREETING,
          useFactory: (module: GreetingModule) => module.greeting,
          deps: [forwardRef(() => GreetingModule)],
        },
      ],
    })
    class GreetingModule {
      readonly greeting = 'from the module';
    }

    getTestBed().initTestEnvironment(GreetingModule, platformBrowserTesting());

    const { getByText } = await render(Greeting);

    expect(getByText('from the module')).toBeTruthy();
  });

  it('collects a module imported by two of them once, as Angular does', async () => {
    @NgModule({
      providers: [
        provideEnvironmentInitializer(() => {
          environmentStarts.push('shared');
        }),
      ],
    })
    class SharedModule {}

    @NgModule({ imports: [BrowserTestingModule, SharedModule] })
    class FirstModule {}

    @NgModule({ imports: [SharedModule] })
    class SecondModule {}

    getTestBed().initTestEnvironment(
      [FirstModule, SecondModule],
      platformBrowserTesting(),
    );

    await render(Greeting);

    expect(environmentStarts).toEqual(['shared']);
  });

  it("puts a forRoot() import's providers after its siblings', as Angular does", async () => {
    @NgModule({})
    class ConfiguredModule {}

    @NgModule({ providers: [{ provide: GREETING, useValue: 'default' }] })
    class DefaultsModule {}

    @NgModule({
      imports: [
        BrowserTestingModule,
        {
          ngModule: ConfiguredModule,
          providers: [{ provide: GREETING, useValue: 'configured' }],
        },
        DefaultsModule,
      ],
    })
    class AppTestingModule {}

    getTestBed().initTestEnvironment(
      AppTestingModule,
      platformBrowserTesting(),
    );

    const { getByText } = await render(Greeting);

    expect(getByText('configured')).toBeTruthy();
  });

  it("passes over an entry that isn't an NgModule, as importProvidersFrom() does", async () => {
    class NotAModule {}

    getTestBed().initTestEnvironment(
      [NotAModule, TestModule],
      platformBrowserTesting(),
    );

    const { getByText } = await render(Greeting);

    expect(getByText('from providersFile')).toBeTruthy();
  });

  it('takes an environment of one module', async () => {
    getTestBed().initTestEnvironment(TestModule, platformBrowserTesting());

    const { getByText } = await render(Greeting);

    expect(getByText('from providersFile')).toBeTruthy();
  });

  it('renders without them once the environment is reset', async () => {
    getTestBed().initTestEnvironment(
      [BrowserTestingModule, TestModule],
      platformBrowserTesting(),
    );
    getTestBed().resetTestEnvironment();

    const { getByText } = await render(Greeting);

    expect(getByText('no greeting')).toBeTruthy();
    expect(environmentStarts).toEqual([]);
  });
});
