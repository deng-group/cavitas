import { describe, expect, it } from "vitest";
import { typing } from "../src/ui/typing";

/** An element that answers `closest` the way the DOM does for one selector list. */
function element(field: boolean) {
  return { closest: (selector: string) => (field && selector.includes("input") ? {} : null) };
}

describe("typing", () => {
  it("sees a field inside a shadow root, where the window's target is the host", () => {
    const input = element(true);
    const host = element(false);
    // At the window, `target` would be `host`; the path still starts at the input.
    expect(typing({ composedPath: () => [input, host] as unknown as EventTarget[] })).toBe(true);
  });

  it("lets keys pressed anywhere else through to the page", () => {
    expect(typing({ composedPath: () => [element(false)] as unknown as EventTarget[] })).toBe(false);
    expect(typing({ composedPath: () => [{}] as unknown as EventTarget[] })).toBe(false);
    expect(typing({ composedPath: () => [] })).toBe(false);
  });
});
