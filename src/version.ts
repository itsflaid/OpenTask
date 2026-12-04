import { readFileSync } from 'node:fs';

/** Single source of truth for the version: the package.json at the package root. */
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

export const VERSION = pkg.version;
