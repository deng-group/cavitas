/**
 * What the standalone scripts used to do for themselves, once.
 *
 * Every browser-free script in here grew the same twenty lines: a `checks`
 * array, a `check` that pushed "PASS"/"FAIL" into it, a `console.log` of the
 * lot and a `process.exit` on whether any line began with FAIL. Thirteen copies
 * of a test runner is a test runner, so this is the one line of it that is
 * actually ours -- the shape of an assertion in this repository -- and vitest
 * is the rest.
 *
 * `check` is kept rather than replaced by a bare `expect` because the
 * assertions were written against it: a claim, whether it held, and a detail
 * that is only worth printing when it did not. Porting them to `expect` by hand
 * would have meant rewriting three hundred assertions to say what they already
 * said.
 */
import { expect, test } from "vitest";

export function check(name: string, passed: unknown, detail = ""): void {
  test(name, () => {
    expect(Boolean(passed), detail || undefined).toBe(true);
  });
}
