import {
  type EnvironmentProviders,
  makeEnvironmentProviders,
  ɵANIMATIONS_DISABLED as ANIMATIONS_DISABLED,
} from '@angular/core';

/**
 * Turns Angular's `animate.enter` and `animate.leave` off for the app, as
 * they were on iOS and Android before AngularLynx supported them: no class
 * is added, no `(animate.enter)` or `(animate.leave)` function is called,
 * and a leaving element is removed without waiting. It's for an app whose
 * templates are shared with a web app and that relied on them doing nothing
 * on a phone.
 *
 * Angular's own switch for this, the one TestBed and
 * `provideNoopAnimations()` set, isn't public, so this sets it for you.
 *
 * @usageNotes
 * ```ts
 * bootstrapApplication(App, {
 *   providers: [provideRenderer(), provideAnimateEnterLeaveDisabled()],
 * });
 * ```
 */
export const provideAnimateEnterLeaveDisabled = (): EnvironmentProviders =>
  makeEnvironmentProviders([{ provide: ANIMATIONS_DISABLED, useValue: true }]);
