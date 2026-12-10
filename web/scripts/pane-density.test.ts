import { afterEach, expect, it } from "vitest";
import { drawingRatio, drawnPixels, setHostDensity, whenHostDensityChanges } from "../src/viewer/gl/density";

const page = window as unknown as { devicePixelRatio: number; screen: { width: number; height: number } };
page.devicePixelRatio = 2;
page.screen = { width: 1440, height: 900 };

afterEach(() => setHostDensity(null));

it("draws a split's pane at its page's density, not at one buffer pixel per CSS pixel of its laid-out canvas", () => {
  const pane = { width: 364, height: 546 };
  expect(drawnPixels(pane, drawingRatio(pane.width, pane.height))).toEqual({ width: 546, height: 819 });
  setHostDensity(2);
  expect(drawnPixels(pane, drawingRatio(pane.width, pane.height))).toEqual({ width: 728, height: 1092 });
  expect(drawnPixels({ width: 363, height: 546 }, 1.5)).toEqual({ width: 545, height: 819 });
});

it("leaves a viewer with a canvas of its own at its canvas's buffer", () => {
  expect(drawnPixels({ width: 1456, height: 1092 }, null)).toEqual({ width: 1456, height: 1092 });
});

it("takes the host's density for a pane as for a lone viewer, and gives the choice back with null", () => {
  expect(drawingRatio(364, 546)).toBe(1.5);
  expect(drawingRatio(1440, 900)).toBe(2);
  let told = 0;
  const stop = whenHostDensityChanges(() => (told += 1));
  setHostDensity(3);
  expect(drawingRatio(364, 546)).toBe(3);
  setHostDensity(null);
  expect(drawingRatio(364, 546)).toBe(1.5);
  stop();
  expect(told).toBe(2);
});
