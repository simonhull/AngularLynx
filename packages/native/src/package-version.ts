import { readFileSync } from 'node:fs';

const manifest: { readonly name: string; readonly version: string } =
  JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

/**
 * This package's name, `@blotch/angular-lynx-native`, which a native plugin
 * from npm states the versions it supports of (plugins.ts).
 */
export const PACKAGE_NAME: string = manifest.name;

/** This package's version, from its package.json. */
export const PACKAGE_VERSION: string = manifest.version;
