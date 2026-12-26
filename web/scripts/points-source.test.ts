/**
 * The points path draws exactly the atoms and sticks the WebGL scene would (`spec/rendering/webgpu.md`, "The points
 * path"): on the ALF cell, the points source's sites at their places in the box, its completing atoms and its sticks
 * are the drawn groups' entries and sticks (`viewer/drawn.ts`), whatever the box and the face tolerance. And the
 * frustum's planes keep what the projection keeps.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Matrix4, OrthographicCamera, PerspectiveCamera } from "three";
import { describe, expect, it } from "vitest";
import { SettingsSchema } from "../src/settings/schema";
import type { SceneDocument, Vec3 } from "../src/types";
import { bondsOf } from "../src/document/bonds";
import { drawnGroups, type DrawnGroup } from "../src/viewer/drawn";
import { entryKey } from "../src/viewer/fade";
import { pointsSource, type PointsSource } from "../src/viewer/points/source";
import { gridOf } from "../src/viewer/points/build";
import { frustumPlanes } from "../src/viewer/points/frame";
import { pointsRefusals } from "../src/viewer/points/eligible";
import { STRETCHED_BIT } from "../src/viewer/points/wgsl-sticks";
import { TILE } from "../src/viewer/points/wgsl";
import { movedHomes } from "../src/viewer/points/homes";
import { siteHomes } from "../src/viewer/origin";

const here = dirname(fileURLToPath(import.meta.url));
const { document } = JSON.parse(readFileSync(resolve(here, "cut.fixture.json"), "utf8")) as { document: SceneDocument };

const settingsWith = (values: Record<string, unknown> = {}) => SettingsSchema.parse(values);

/** Every drawn atom as `site:image`, and every stick as its two ends, sorted, from the WebGL scene's groups. */
function drawnScene(document: SceneDocument, settings: ReturnType<typeof settingsWith>) {
  const { groups } = drawnGroups(document, settings);
  const atoms = new Set(groups.flatMap((group: DrawnGroup) => group.entries.map(entryKey)));
  const sticks = groups.flatMap((group) => group.sticks.map((stick) =>
    [group.entries[stick.first], stick.endEntry ?? group.entries[stick.second]].map(entryKey).sort().join(" ")));
  return { atoms, sticks: sticks.sort() };
}

/** The same of the points source: each point's site and the image it stands in, read off its place. */
function pointsScene(source: PointsSource) {
  const { inverse } = document.lattice;
  const imageOf = (site: number, place: ArrayLike<number>) => [0, 1, 2].map((axis) => Math.round(
    [0, 1, 2].reduce((sum, k) => sum + (place[k] - source.positions[3 * site + k]) * inverse[k][axis], 0)) || 0);
  const moved = new Map<number, number>();
  source.moved.sites.forEach((site, at) => moved.set(site, at));
  const keyOf = (point: number): string => {
    if (point >= source.sites) {
      const extra = point - source.sites;
      const site = source.extra.sites[extra];
      return `${site}:${imageOf(site, source.extra.places.subarray(3 * extra, 3 * extra + 3)).join(",")}`;
    }
    const at = moved.get(point);
    return `${point}:${at === undefined ? "0,0,0" : imageOf(point, source.moved.places.subarray(3 * at, 3 * at + 3)).join(",")}`;
  };
  const atoms = new Set(Array.from({ length: source.points }, (_, point) => keyOf(point)));
  const bonds = bondsOf(source.document);
  const sticks: string[] = [];
  for (let bond = 0; bond < bonds.inCell; bond += 1) {
    const start = bonds.start(bond), end = bonds.end(bond);
    if (start !== end && !source.isMoved(start) && !source.isMoved(end)) sticks.push([keyOf(start), keyOf(end)].sort().join(" "));
  }
  for (let at = 0; at < source.links.length; at += 2) {
    sticks.push([keyOf(source.links[at] & ~STRETCHED_BIT), keyOf(source.links[at + 1])].sort().join(" "));
  }
  return { atoms, sticks: sticks.sort() };
}

describe("the points source", () => {
  it.each([
    ["the stored cell", {}],
    ["a box moved by a third along a", { window: { origin: [0, 0, 0], offset: [0.33, 0, 0], tolerance: 1 } }],
    ["a box moved with no face tolerance", { window: { origin: [0, 0, 0], offset: [0.2, 0.1, 0.4], tolerance: 0 } }],
    ["no bonds completed across faces", { completeBondsAcrossFaces: false }],
  ])("draws the atoms and sticks the WebGL scene draws: %s", (_, values) => {
    const settings = settingsWith(values);
    const exact = drawnScene(document, settings);
    const points = pointsScene(pointsSource(document, settings));
    expect([...points.atoms].sort()).toEqual([...exact.atoms].sort());
    expect(points.sticks).toEqual(exact.sticks);
  });

  it.each([[0, 0, 0, 1], [0.33, 0, 0, 1], [0.2, 0.1, 0.4, 1], [0.5, 0.5, 0.5, 2], [-0.25, 0.75, 0.1, 0]])(
    "places the sites where siteHomes does, keeping only those moved: offset %f %f %f, tolerance %f", (x, y, z, tolerance) => {
      const settings = settingsWith({ window: { origin: [0, 0, 0], offset: [x, y, z], tolerance } });
      const exact = siteHomes(document, settings).flatMap((home, site) => (home.some(Boolean) ? [`${site}:${home.join(",")}`] : []));
      const { sites, images } = movedHomes(document, settings);
      expect(Array.from(sites, (site, at) => `${site}:${Array.from(images.subarray(3 * at, 3 * at + 3)).join(",")}`)).toEqual(exact);
    });

  it("flags a stick stretched past the threshold in its first point's top bit", () => {
    const loose = pointsSource(document, settingsWith({ stretchedBondThreshold: -1 }));
    for (let at = 0; at < loose.links.length; at += 2) expect((loose.links[at] & STRETCHED_BIT) >>> 0).toBe(STRETCHED_BIT);
    const strict = pointsSource(document, settingsWith({ stretchedBondThreshold: 1e9 }));
    for (let at = 0; at < strict.links.length; at += 2) expect(strict.links[at] & STRETCHED_BIT).toBe(0);
  });

  it("lays its tiles over every point, none on a low face", () => {
    const source = pointsSource(document, settingsWith());
    const { lower, across } = gridOf(source);
    for (let axis = 0; axis < 3; axis += 1) {
      expect(lower[axis]).toBeLessThan(source.lower[axis]);
      expect(lower[axis] + across[axis] * TILE).toBeGreaterThan(source.upper[axis]);
    }
  });

  it("is refused by name where it cannot draw the scene", () => {
    const placement = { refusal: null, frames: false, packed: false };
    expect(pointsRefusals(document, settingsWith(), placement)).toEqual([]);
    expect(pointsRefusals(document, settingsWith({ repeat: { a: { count: 2, mode: "both" }, b: { count: 1, mode: "both" }, c: { count: 1, mode: "both" } } }),
      placement)).toContain("a repeat past one cell");
    expect(pointsRefusals(document, settingsWith({ showOutline: true }), { refusal: "a viewer on a canvas its page shares", frames: true, packed: false }))
      .toEqual(["a viewer on a canvas its page shares", "a sequence whose frames are not streamed and packed in a worker", "an outline"]);
    expect(pointsRefusals(document, settingsWith(), { refusal: null, frames: true, packed: true })).toEqual([]);
    expect(pointsRefusals(document, settingsWith({ cut: { hkl: [1, 0, 0], distance: 0 } }), { refusal: null, frames: true, packed: true }))
      .toEqual(["a cut plane on a played run"]);
  });
});

describe("a played run's points", () => {
  it("are its sites once, each at its place in the groups' order and its tile, with the cell's bonds alone", () => {
    const count = document.sites.length;
    const groupSites = Int32Array.from({ length: count }, (_, at) => count - 1 - at);
    const tileOf = Int32Array.from({ length: count }, (_, site) => site % 5);
    const source = pointsSource(document, settingsWith({ window: { origin: [0, 0, 0], offset: [0.33, 0, 0], tolerance: 1 } }), { tileOf, groupSites });
    expect(source.points).toBe(count);
    expect(source.moved.sites.length).toBe(0);
    expect(source.extra.sites.length).toBe(0);
    expect(source.links.length).toBe(0);
    expect(Array.from(source.motion!.place)).toEqual(Array.from({ length: count }, (_, site) => count - 1 - site));
    expect(source.motion!.tileOf).toBe(tileOf);
  });
});

describe("the frustum's planes", () => {
  const inside = (planes: number[], point: Vec3) =>
    [0, 1, 2, 3, 4, 5].every((plane) => planes[4 * plane] * point[0] + planes[4 * plane + 1] * point[1] + planes[4 * plane + 2] * point[2]
      + planes[4 * plane + 3] >= -1e-9);
  const kept = (projection: Matrix4, point: Vec3, ndcX: [number, number], ndcY: [number, number]) => {
    const clip = [point[0], point[1], point[2], 1].map((_, row) =>
      [0, 1, 2, 3].reduce((sum, column) => sum + projection.elements[4 * column + row] * [...point, 1][column], 0));
    const [x, y, z] = [clip[0] / clip[3], clip[1] / clip[3], clip[2] / clip[3]];
    return clip[3] > 0 && x >= ndcX[0] && x <= ndcX[1] && y >= ndcY[0] && y <= ndcY[1] && z >= -1 && z <= 1;
  };
  it.each([["orthographic", new OrthographicCamera(-40, 40, 25, -25, 1, 300)], ["perspective", new PerspectiveCamera(40, 1.6, 1, 300)]])(
    "keep what the %s projection keeps, of the picture and of a tile of it", (_, camera) => {
      camera.updateProjectionMatrix();
      const size: [number, number] = [800, 500];
      for (const tile of [{ left: 0, top: 0, width: 800, height: 500 }, { left: 200, top: 100, width: 300, height: 250 }]) {
        const planes = frustumPlanes({ projection: camera.projectionMatrix, size, tile });
        const ndcX: [number, number] = [(2 * tile.left) / size[0] - 1, (2 * (tile.left + tile.width)) / size[0] - 1];
        const ndcY: [number, number] = [1 - (2 * (tile.top + tile.height)) / size[1], 1 - (2 * tile.top) / size[1]];
        for (let trial = 0; trial < 2000; trial += 1) {
          const point: Vec3 = [(Math.random() - 0.5) * 200, (Math.random() - 0.5) * 150, -Math.random() * 320];
          expect(inside(planes, point)).toBe(kept(camera.projectionMatrix, point, ndcX, ndcY));
        }
      }
    });
});
