import { expect, it } from "vitest";
import { browserOf, deviceKey, layoutFor, type DeviceProfile } from "../src/viewer/points/device-profile";
import { generatedScene } from "../src/viewer/points/device-test";
import { sitesOf } from "../src/document/sites";

const profile: DeviceProfile = { version: 1, device: "intel | xe | - | Chrome 141", measured: "2026-10-27T00:00:00Z", entries: [
  { view: "ortho:cut", fill: 8, batch: 16, writer: "direct", batches: {}, writers: {} },
  { view: "ortho:cut", fill: 32, batch: 4, writer: "guarded", batches: {}, writers: {} },
  { view: "ortho:whole", fill: 32, batch: 8, writer: "local", batches: {}, writers: {} },
] };

it("takes the measured fill nearest the scene's, never past the measured range", () => {
  expect(layoutFor(profile, "ortho:cut", 35)).toEqual({ batch: 4, writer: "guarded" });
  expect(layoutFor(profile, "ortho:cut", 9)).toEqual({ batch: 16, writer: "direct" });
  // Nearest on a ratio: 16 is twice 8 and half of 32, 15 is nearer 8.
  expect(layoutFor(profile, "ortho:cut", 15)).toEqual({ batch: 16, writer: "direct" });
  expect(layoutFor(profile, "ortho:cut", 500)).toEqual({ batch: 4, writer: "guarded" });
  expect(layoutFor(profile, "perspective:cut", 32)).toBeNull();
  expect(layoutFor(null, "ortho:cut", 32)).toBeNull();
});

it("keys a device by its adapter and the browser's name and major version", () => {
  expect(browserOf("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/141.0.7390.65 Safari/537.36 Edg/141.0.3537.71")).toBe("Edge 141");
  expect(browserOf("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36")).toBe("Chrome 151");
  expect(deviceKey({ vendor: "intel", architecture: "xe-lpg", description: "" }, "Chrome/141.0")).toBe("intel | xe-lpg | - | Chrome 141");
  expect(deviceKey(undefined, "")).toBe("- | - | - | unknown browser");
});

it("generates the same scene for the same arguments, at the fill asked for", () => {
  const one = generatedScene(4096, 32), two = generatedScene(4096, 32);
  const sites = sitesOf(one);
  expect(sites.length).toBe(16 ** 3);
  expect(Array.from(sitesOf(two).coordinates())).toEqual(Array.from(sites.coordinates()));
  const side = one.lattice.lengths[0];
  // 32 a tile of 8 Å: a spacing of 8 / 32^(1/3) Å.
  expect(side / 16).toBeCloseTo(8 / Math.cbrt(32), 12);
  for (const value of sites.coordinates()) expect(value > 0 && value < side).toBe(true);
});
