import { describe, expect, it } from "vitest";
import { adaptiveChrome, contrastRatio } from "../src/lib/color";

function panelTint(value: string): [number, number, number, number] {
  const match = value.match(
    /^rgb\((\d+) (\d+) (\d+) \/ ([0-9.]+)\)$/,
  );
  if (!match) throw new Error(`Not an adaptive material colour: ${value}`);
  return [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
}

describe("canvas-aware chrome", () => {
  it("keeps white light and turns black into translucent dark glass", () => {
    const light = adaptiveChrome("#ffffff");
    const dark = adaptiveChrome("#000000");

    expect(light.appearance).toBe("light");
    expect(light.variables["--panel-fill"]).toBe("rgb(255 255 255 / 0.62)");
    expect(dark.appearance).toBe("dark");
    expect(panelTint(dark.variables["--panel-fill"])).toEqual([18, 18, 20, 0.64]);
    expect(dark.variables["--color-ink"]).toBe("#f5f5f7");
  });

  it("gives every text role sufficient contrast over arbitrary canvas colours", () => {
    for (const background of [
      "#ffffff",
      "#f1f1f1",
      "#000000",
      "#181818",
      "#777777",
      "#0047ab",
      "#8b1e1e",
      "#087f5b",
    ]) {
      const chrome = adaptiveChrome(background);
      expect(
        contrastRatio(chrome.surface, chrome.variables["--color-ink"]),
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(chrome.surface, chrome.variables["--color-ink-muted"]),
      ).toBeGreaterThanOrEqual(5.5);
      expect(
        contrastRatio(chrome.surface, chrome.variables["--color-ink-faint"]),
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(chrome.surface, chrome.variables["--color-danger"]),
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("moves the neutral material continuously across a luminance ramp", () => {
    const ramp = ["#000000", "#404040", "#808080", "#c0c0c0", "#ffffff"].map((color) =>
      adaptiveChrome(color),
    );
    const tints = ramp.map((chrome) => panelTint(chrome.variables["--panel-fill"])[0]);
    expect(tints).toEqual([...tints].sort((left, right) => left - right));
    expect(ramp.map((chrome) => chrome.appearance)).toEqual([
      "dark",
      "dark",
      "dark",
      "light",
      "light",
    ]);
  });

  it("accepts shorthand hex and falls back safely for invalid input", () => {
    expect(adaptiveChrome("#fff")).toEqual(adaptiveChrome("#ffffff"));
    expect(adaptiveChrome("not-a-colour")).toEqual(adaptiveChrome("#ffffff"));
  });
});
