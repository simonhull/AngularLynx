import type { UnitTestBuilderOptions as AngularUnitTestOptions } from '@angular/build';

/**
 * The options in schema.json: Angular's unit-test builder's own, which this
 * builder hands to it, and AngularLynx's, which it doesn't.
 */
export type UnitTestBuilderOptions = AngularUnitTestOptions & {
  /**
   * Gives the app's own code only the globals Lynx's main thread has (see
   * strict-globals-core.mjs). Off by default.
   */
  readonly strictGlobals?: boolean;
};
