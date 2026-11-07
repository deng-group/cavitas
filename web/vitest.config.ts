import { defineConfig } from "vitest/config";

/**
 * The tests that need no browser.
 *
 * `scripts/*.test.ts` is this set; the `.test.mjs` files beside them are the
 * ones that drive a real page in Playwright and are still run as programs. The
 * extension is the whole of the distinction, so which runner a file belongs to
 * can be read off its name.
 */
export default defineConfig({
  test: {
    include: ["scripts/**/*.test.ts"],
    globalSetup: ["scripts/vitest.global-setup.ts"],
    // The modules under test read nothing off the window. It is stubbed because
    // three.js touches it as it is imported, which used to be the reason these
    // scripts bundled their subject rather than importing it.
    setupFiles: ["scripts/vitest.setup.ts"],
    reporters: ["default"],
  },
});
