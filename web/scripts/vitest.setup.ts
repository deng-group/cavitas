/** Enough of a window for three.js to finish importing. See `vitest.config.ts`. */
(globalThis as Record<string, unknown>).window ??= {};
