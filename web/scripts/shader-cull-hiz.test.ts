import { describe, expect, it } from "vitest";
import { HIZ_DEFAULTS, hizSettingsOf } from "../src/viewer/gpu/shader-cull-hiz";

describe("hizSettingsOf", () => {
  it("keeps the walk unless the descent is asked for", () => {
    expect(hizSettingsOf(undefined)).toEqual(HIZ_DEFAULTS);
    expect(hizSettingsOf(false).walk).toBe(true);
    expect(hizSettingsOf("descent").walk).toBe(true);
    expect(HIZ_DEFAULTS.walk).toBe(true);
  });
  it("takes the descent with its defaults for true", () => {
    expect(hizSettingsOf(true)).toEqual({ ...HIZ_DEFAULTS, walk: false });
  });
  it("takes whole, bounded numbers from an object and ignores the rest", () => {
    expect(hizSettingsOf({ depth: 2.7, small: 16, reads: 0 })).toEqual({ walk: false, depth: 2, small: 16, reads: 1 });
    expect(hizSettingsOf({ depth: 40, small: -3, reads: "many" })).toEqual({ walk: false, depth: 15, small: 0, reads: HIZ_DEFAULTS.reads });
  });
});
