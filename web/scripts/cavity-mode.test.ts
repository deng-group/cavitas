import { describe, expect, it } from "vitest";
import type { CavityDocument, SceneDocument } from "../src/types";
import { SettingsSchema } from "../src/settings/schema";
import { admitted } from "../src/viewer/shapes";
import { regionVolume } from "../src/viewer/placed-shapes";
import { Mesh } from "three";
import { fieldOf, RegionStage } from "../src/viewer/gl/region-layer";
import { RegionOutlinePass } from "../src/viewer/gl/region-outline";
import { cavitiesOnFrame, pendingTrack } from "../src/state/cavity-track";

/** One cavity holding two maxima (A1 leads, A2 does not) and a second cavity of one maximum (B1). */
const cavity = (label: string, radius: number, group: number, lead: boolean): CavityDocument => ({
  index: 0, label, group: label[0], family: 0, sizeGroup: 0, radius, diameter: 2 * radius, fractional: [0, 0, 0],
  cartesian: [0, 0, 0], planeOffset: [0, 0, 0], boundaryImages: [], color: "#888888", occupied: false, cavity: group, lead,
});
/** A 3 x 3 x 3 grid whose middle point is region 1. */
const grid = { dtype: "u8", shape: [27], chunks: ["AAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAA"], grid: [3, 3, 3] };
const document = {
  lattice: { matrix: [[3, 0, 0], [0, 3, 0], [0, 0, 3]] },
  cavities: [cavity("A1", 2.4, 0, true), cavity("A2", 2.1, 0, false), cavity("B1", 1.2, 1, true)],
  cavityRegions: { reason: null, grid, regions: [{ label: "A1", members: ["A1", "A2"], color: "#336699", volume: 12 }] },
} as unknown as SceneDocument;

describe("one cavity, one mark", () => {
  it("draws and lists each cavity's largest sphere only", () => {
    expect(admitted(document.cavities, SettingsSchema.parse({})).map((c) => c.label)).toEqual(["A1", "B1"]);
  });

  it("treats a scene written before cavities were grouped as every sphere leading", () => {
    const old = document.cavities.map(({ lead: _lead, cavity: _cavity, ...rest }) => rest) as CavityDocument[];
    expect(admitted(old, SettingsSchema.parse({})).length).toBe(3);
  });

  it("draws the regions only in region mode, and only while cavities are shown", () => {
    expect(regionVolume(document, SettingsSchema.parse({}))).toBeNull();
    expect(regionVolume(document, SettingsSchema.parse({ showCavities: true, cavityMode: "regions" }))?.frames.length).toBe(1);
    expect(regionVolume(document, SettingsSchema.parse({ cavityMode: "regions", showCavities: false }))).toBeNull();
  });
});

describe("regions in repeated cells", () => {
  const cells = [
    { index: [0, 0, 0], offset: [0, 0, 0], opacity: 1, central: true },
    { index: [0, 1, 0], offset: [0, 3, 0], opacity: 0.5, central: false },
  ] as never;

  it("draws every cell, the copies faded as their cell is unless their opacity is pinned", () => {
    // A region carries its own opacity and each cell a factor on it, so what is drawn is the product.
    const drawnOpacities = (settings: ReturnType<typeof SettingsSchema.parse>) => {
      const volume = regionVolume(document, settings, cells)!;
      const region = volume.frames[0]!.opacities[0];
      return volume.cells.map((cell) => ({ offset: cell.offset, opacity: Number((region * cell.opacity).toFixed(6)) }));
    };
    const shown = SettingsSchema.parse({ showCavities: true, cavityMode: "regions", cavityOpacity: 0.6, periodicOpacity: 0.5 });
    expect(drawnOpacities(shown)).toEqual([{ offset: [0, 0, 0], opacity: 0.6 }, { offset: [0, 3, 0], opacity: 0.3 }]);
    const pinned = SettingsSchema.parse({ showCavities: true, cavityMode: "regions", cavityOpacity: 0.6, periodicCavityOpacity: 0.1 });
    expect(drawnOpacities(pinned).map((cell) => cell.opacity)).toEqual([0.6, 0.1]);
  });

  it("draws the stored cell only when copies are off", () => {
    const alone = SettingsSchema.parse({ showCavities: true, cavityMode: "regions", showPeriodicCavities: false });
    expect(regionVolume(document, alone, cells)?.cells.length).toBe(1);
  });
});

describe("a region's field", () => {
  it("holds a single grid point inside, labelled, with its neighbours labelled for the edge and outside", () => {
    const field = fieldOf(grid as never);
    const inside = (at: number) => field[4 * at] / 255;
    expect(inside(13)).toBeGreaterThan(0.5);
    expect(field[4 * 13 + 1]).toBe(1);
    expect(inside(12)).toBeLessThan(0.5);
    expect(field[4 * 12 + 1]).toBe(1);
    expect(inside(0)).toBeLessThan(0.5);
    expect(field[1]).toBe(0);
    // How much of its neighbourhood its region holds: a lone point holds only its own share, 8 of 64.
    expect(field[4 * 13 + 2]).toBe(Math.round((255 * 8) / 64));
  });

  it("is made once per grid", () => {
    expect(fieldOf(grid as never)).toBe(fieldOf(grid as never));
  });
});

it("a cached prefix draws known cavities and holds them, regions included, on the frames not searched yet", () => {
  const tracked = { reference: 0, pending: true, policy: { linkOverlap: 0.3, version: 1, digest: "test" },
    labels: ["A1"], homes: {}, frames: [[{
      label: "A1", cartesian: [0, 0, 0], fractional: [0, 0, 0], radius: 2.4,
      boundaryImages: [], event: "carried", source: [],
    }]], regions: [{ grid, labels: ["A1"] }] };
  const prefix = { ...document, frames: { count: 48, cavityTrack: tracked } } as unknown as SceneDocument;
  expect(pendingTrack(prefix)).toBe(true);
  expect(cavitiesOnFrame(prefix, 0).map((cavity) => cavity.label)).toEqual(["A1"]);
  expect(cavitiesOnFrame(prefix, 16).map((cavity) => cavity.label)).toEqual(["A1"]);
  const volume = regionVolume(prefix, SettingsSchema.parse({ showCavities: true, cavityMode: "regions" }))!;
  expect(volume.frames).toHaveLength(48);
  expect(volume.frames.every((frame) => frame?.grid === grid)).toBe(true);
});

describe("the regions' and channels' outline", () => {
  it("lines every edge by default, in both modes, by its own settings rather than the spheres' rim", () => {
    for (const cavityMode of ["regions", "channels"] as const) {
      const volume = regionVolume(document, SettingsSchema.parse({ showCavities: true, cavityMode, cavityBorderMode: "none" }));
      expect(volume?.outline).toEqual({ edges: true, creases: true, width: 2, color: null, opacity: 1 });
    }
  });

  it("lines the silhouette alone, or nothing, and keeps the width on screen between 0.5 and 8 pixels", () => {
    const outline = (more: Record<string, unknown>) =>
      regionVolume(document, SettingsSchema.parse({ showCavities: true, cavityMode: "regions", ...more }))?.outline;
    expect(outline({ regionOutline: "silhouette" })?.edges).toBe(false);
    expect(outline({ regionOutline: "none" })).toBeNull();
    expect(outline({ regionOutlineWidth: 40 })?.width).toBe(8);
    expect(outline({ regionOutlineWidth: 0 })?.width).toBe(0.5);
    expect(outline({ regionOutlineColor: "#112233", regionOutlineOpacity: 0.4 })).toMatchObject({ opacity: 0.4 });
    expect(outline({ regionOutlineColor: "#112233" })?.color).toMatch(/^#[0-9a-f]{6}$/i);
  });
});

describe("the outline pass", () => {
  const surface = () => {
    const mesh = new Mesh();
    mesh.position.set(0, 0, 0);
    return mesh;
  };
  const style = { edges: true, width: 2, color: null, opacity: 1 };

  it("draws, and lets the fill read its buffer, only while there is an outline and something to outline", () => {
    const pass = new RegionOutlinePass();
    pass.set(style, [surface()], [[3, 0, 0], [0, 3, 0], [0, 0, 3]], 0.15, null);
    expect(pass.mesh.visible && pass.hook.visible).toBe(true);
    pass.slots.regionSkip.value = 1;
    pass.set(null, [], null, 0.15, null);
    expect(pass.mesh.visible || pass.hook.visible).toBe(false);
    // Turned off, nothing reads a buffer that is no longer made.
    expect(pass.slots.regionSkip.value).toBe(0);
    expect(pass.slots.regionSurfaces.value).toBeNull();
    pass.set(style, [], null, 0.15, null);
    expect(pass.mesh.visible).toBe(false);
    pass.dispose();
  });

  it("is drawn around the regions: the buffer before their fill, the line after", () => {
    const pass = new RegionOutlinePass();
    const fill = new RegionStage(() => {}).meshes();
    expect(pass.hook.renderOrder).toBeLessThan(30);
    expect(pass.mesh.renderOrder).toBeGreaterThan(30);
    expect(fill.length).toBe(2);
    pass.dispose();
  });
});
