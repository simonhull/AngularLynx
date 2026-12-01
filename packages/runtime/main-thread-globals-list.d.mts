/** The web platform's globals Lynx's main thread has. */
export declare const WEB_GLOBALS: readonly string[];
/** The members of the web globals that are objects, as Lynx has them. */
export declare const WEB_GLOBAL_MEMBERS: Readonly<
  Record<'console' | 'performance' | 'crypto', readonly string[]>
>;
/** The main thread's stand-ins for the browser. */
export declare const STAND_IN_GLOBALS: readonly string[];
/** The DOM's and the canvas's classes the main thread has as stand-ins. */
export declare const STAND_IN_CLASSES: readonly string[];
/** What each object stand-in has. */
export declare const STAND_IN_MEMBERS: Readonly<
  Record<'document' | 'navigator' | 'location' | 'history', readonly string[]>
>;
/** The ECMAScript globals the main thread's engine has. */
export declare const ECMASCRIPT_GLOBALS: readonly string[];
/** Lynx's own globals on the main thread. */
export declare const LYNX_GLOBALS: readonly string[];
/** Angular's own globals: its compiled code's flags, and `$localize`. */
export declare const ANGULAR_GLOBALS: readonly string[];
/** Whether Lynx's main thread has a global named `name`. */
export declare const isMainThreadGlobal: (name: string) => boolean;
