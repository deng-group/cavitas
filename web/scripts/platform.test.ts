import { describe, expect, it } from "vitest";
import { bypass, fogKey, isMac, panClick, pinch } from "../src/lib/platform";

const keys = (held: Partial<{ altKey: boolean; ctrlKey: boolean; metaKey: boolean }>) => ({
  altKey: false, ctrlKey: false, metaKey: false, ...held,
});

describe("the keys a gesture reads, on a PC and on a Mac", () => {
  it("reads the platform", () => {
    expect(isMac("macOS")).toBe(true);
    expect(isMac("MacIntel")).toBe(true);
    expect(isMac("Windows")).toBe(false);
    expect(isMac("Linux x86_64")).toBe(false);
  });

  it("fogs with Alt, which a Mac calls Option", () => {
    expect(fogKey(keys({ altKey: true }))).toBe(true);
    expect(fogKey(keys({ metaKey: true }))).toBe(false);
    expect(fogKey(keys({ ctrlKey: true }))).toBe(false);
  });

  it("reaches the scene with Ctrl on a PC and Command on a Mac", () => {
    expect(bypass(keys({ ctrlKey: true }), false)).toBe(true);
    expect(bypass(keys({ metaKey: true }), false)).toBe(true);
    expect(bypass(keys({ metaKey: true }), true)).toBe(true);
    expect(bypass(keys({ ctrlKey: true }), true)).toBe(false);
    expect(bypass(keys({ altKey: true }), true)).toBe(false);
  });

  it("takes Control on a Mac for a pinch, and on a PC only from a trackpad", () => {
    expect(pinch(keys({ ctrlKey: true }), false, true)).toBe(true);
    expect(pinch(keys({ ctrlKey: true }), true, false)).toBe(true);
    expect(pinch(keys({ ctrlKey: true }), false, false)).toBe(false);
    expect(pinch(keys({ metaKey: true }), true, true)).toBe(false);
  });

  it("pans with Control and the left button on a Mac only", () => {
    expect(panClick({ ...keys({ ctrlKey: true }), button: 0 }, true)).toBe(true);
    expect(panClick({ ...keys({ ctrlKey: true }), button: 0 }, false)).toBe(false);
    expect(panClick({ ...keys({}), button: 0 }, true)).toBe(false);
  });
});
