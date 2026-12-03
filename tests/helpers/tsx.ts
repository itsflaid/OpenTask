import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

/** Absolute URL of the tsx loader, so child processes work from any working directory. */
export const TSX_LOADER = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
