import { resolve } from 'node:path';

/** A library build's workers are files beside its own; the single-file viewer carries them inside its page. */
export const libraryWorkers = {
  find: /^\.\/(composer|piece-fetch|neighbours)-worker-factory$/,
  replacement: resolve(import.meta.dirname, '../src/state/$1-worker-factory.lib.ts'),
};

/**
 * Writes each worker's address as `new URL("./file", import.meta.url)`, the one form a host's bundler reads as a worker
 * of its own. Vite nests it in a second URL, and a host's Vite then takes a small worker for an asset and inlines it as
 * a `data:` address, whose worker belongs to no origin and may fetch nothing from the page's.
 */
export const plainWorkerAddresses = {
  name: 'cavitas-plain-worker-addresses',
  enforce: 'post',
  generateBundle(_options, bundle) {
    for (const file of Object.values(bundle)) if (file.type === 'chunk')
      file.code = file.code.replace(/new URL\(\s*(?:\/\*[^*]*\*\/\s*)?""\s*\+\s*new URL\("([^"]+)",\s*import\.meta\.url\)\.href,\s*import\.meta\.url\s*\)/g, 'new URL("./$1", import.meta.url)');
  },
};
