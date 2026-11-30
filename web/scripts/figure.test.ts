import { describe, expect, it } from "vitest";
import { AxesSchema } from "../src/settings/schema";
import { axesBasis, axesPlacement, axesSide, blockCorners } from "../src/viewer/axes-layout";
import { lookAlongDirection, lookAlong } from "../src/viewer/camera";
import { pythonAxes } from "../src/lib/snippet";
import { rotate } from "../src/viewer/pivot";
import { armsAlong, HEAD_ON, HEAD_SHARE, REACH, SHORTEST_ARM } from "../src/viewer/gizmo";
import type { LatticeDocument, Vec3 } from "../src/types";
import { SettingsSchema } from "../src/settings/schema";

const lattice = {
  lengths: [10, 10, 12], angles: [90, 90, 120],
  matrix: [[10, 0, 0], [-5, 8.660254, 0], [0, 0, 12]],
  inverse: [[0.1, 0.057735, 0], [0, 0.11547, 0], [0, 0, 1 / 12]], volume: 1039.23,
} as unknown as LatticeDocument;
const canvas = { width: 800, height: 600 };
const box = { left: 200, top: 100, right: 600, bottom: 400 };
const axes = (given: object) => AxesSchema.parse(given);

describe("the axis display", () => {
  it("stands in each picture corner at its margin", () => {
    expect(axesPlacement(canvas, axes({ unit: "px", size: 112 }), null, null)).toEqual({ left: 12, top: 476, size: 112 });
    expect(axesPlacement(canvas, axes({ corner: "top-right", margin: 20, unit: "px", size: 112 }), null, null))
      .toEqual({ left: 668, top: 20, size: 112 });
  });

  it("takes a share of the picture's shorter side by default, held between 72 and 96 px, and is left out under 320 px", () => {
    expect(axesPlacement(canvas, axes({}), null, null)).toEqual({ left: 12, top: 516, size: 72 });
    expect(axesSide({ width: 2400, height: 1500 }, axes({}), null)).toBe(96);
    expect(axesSide({ width: 1000, height: 700 }, axes({}), null)).toBeCloseTo(84);
    expect(axesSide({ width: 520, height: 300 }, axes({}), null)).toBe(0);
    expect(axesSide({ width: 400, height: 700 }, axes({}), null)).toBe(72);
    expect(axesSide({ width: 400, height: 700 }, axes({ size: 0.2 }), null)).toBeCloseTo(80);
  });

  it("stands beside the box, outside it and level with its edge", () => {
    expect(axesPlacement(canvas, axes({ anchor: "box", corner: "top-right", margin: 10, unit: "px", size: 112 }), box, null))
      .toEqual({ left: 610, top: 100, size: 112 });
    expect(axesPlacement(canvas, axes({ anchor: "box", corner: "bottom-left", margin: 10, unit: "px", size: 112 }), box, null))
      .toEqual({ left: 78, top: 288, size: 112 });
  });

  it("measures a share of the box on its diagonal, and centres on a point", () => {
    const square = axesPlacement(canvas, axes({ anchor: "point", unit: "box", size: 0.2 }), box, { x: 300, y: 250 });
    expect(square.size).toBeCloseTo(100);
    expect(square.left).toBeCloseTo(250);
    expect(square.top).toBeCloseTo(200);
  });

  it("draws the lattice vectors by default, and any three fractional directions", () => {
    const { names, directions } = axesBasis(lattice, axes({}));
    expect(names).toEqual(["a", "b", "c"]);
    expect(directions[1][0]).toBeCloseTo(-0.5);
    const custom = axesBasis(lattice, axes({ labels: [
      { label: "[110]", vector: [1, 1, 0] }, { label: "[001]", vector: [0, 0, 1] }, { label: "[100]", vector: [1, 0, 0] },
    ] }));
    expect(custom.names[0]).toBe("[110]");
    expect(custom.directions[0][0]).toBeCloseTo(0.5);
  });

  it("looks down a lattice vector with it pointing at the eye", () => {
    let view = [0, 0, 0, 0, 0, 0, 0, 1];
    const viewer = { getView: () => view, setView: (next: number[]) => { view = next; } };
    const b = axesBasis(lattice, axes({})).directions[1];
    lookAlongDirection(viewer, b);
    const seen = rotate(view.slice(4, 8), b as Vec3);
    expect(seen[2]).toBeCloseTo(1);
    const byAxis = [0, 0, 0, 0, 0, 0, 0, 1];
    let exact = byAxis;
    lookAlong({ getView: () => exact, setView: (next) => { exact = next; } }, 0, 1);
    lookAlongDirection(viewer, [1, 0, 0]);
    view.slice(4, 8).forEach((value, index) => expect(value).toBeCloseTo(exact[4 + index]));
  });

  it("spans the drawn block, moved with the corner origin", () => {
    const settings = SettingsSchema.parse({ window: { origin: [-0.5, -0.5, -0.5] } });
    const xs = blockCorners(lattice, settings).map((corner) => corner[2]);
    expect(Math.min(...xs)).toBeCloseTo(-6);
    expect(Math.max(...xs)).toBeCloseTo(6);
  });

  it("is written back as the short form Python takes", () => {
    const defaults = axes({});
    expect(pythonAxes(axes({ corner: "top-right" }), defaults)).toBe('"top-right"');
    expect(pythonAxes(axes({ show: false }), defaults)).toBe("False");
    expect(pythonAxes(axes({ anchor: "box", corner: "top-right", unit: "box", size: 0.25 }), defaults))
      .toBe('{"at": "box top-right", "size": "25%"}');
    expect(pythonAxes(axes({ size: 0.2 }), defaults)).toBe('{"size": "20vmin"}');
    expect(pythonAxes(axes({ unit: "px", size: 112 }), defaults)).toBe('{"size": 112}');
  });
});

import { lightDirectionFor } from "../src/viewer/shading";
import { THEMES, themed } from "../src/state/themes";

describe("light and themes", () => {
  it("puts the default light where the shaders' headlight always was", () => {
    const [x, y, z] = lightDirectionFor([24, 30]);
    const old = [0.35, 0.5, 0.79];
    const length = Math.hypot(...old);
    [x, y, z].forEach((value, axis) => expect(value).toBeCloseTo(old[axis] / length, 2));
    expect(lightDirectionFor([-90, 0])[0]).toBeCloseTo(-1);
  });

  it("writes a theme's colours once and leaves the axis display alone", () => {
    const change = themed("dark");
    expect(change.background).toBe(THEMES.dark.background);
    expect(change.axes).toBeUndefined();
  });

  it("draws the axis display without a halo unless one is asked for", () => {
    expect(SettingsSchema.parse({}).axes.ink).toBe("none");
  });
});

describe("an axis near the line of sight", () => {
  const tilted = (planar: number): Vec3 => [planar, 0, Math.sqrt(1 - planar * planar)];

  it("is drawn end on until its arm is long enough to carry a shaft", () => {
    expect(HEAD_ON).toBeCloseTo(SHORTEST_ARM / REACH);
    const [steep] = armsAlong([tilted(0.2)]);
    expect(steep.planar).toBeLessThanOrEqual(HEAD_ON);
    expect(steep.unitX).toBe(0);
    const [across] = armsAlong([tilted(0.5)]);
    expect(across.planar).toBeGreaterThan(HEAD_ON);
  });

  it("never lets the arrowhead take more than its share of a short arm", () => {
    const arm = REACH * (HEAD_ON + 0.01);
    expect(Math.min(7, HEAD_SHARE * arm)).toBeLessThan(arm / 2);
  });
});

