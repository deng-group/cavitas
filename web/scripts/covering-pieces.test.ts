/** The layers' shapes as solids that cover a target (`viewer/covering-pieces.ts`, `spec/figure/covering.md`): where they stand, against the same shape put there by hand. */
import { describe, expect, it } from "vitest";
import { LayerRenderer, type LayerDrawContext } from "../src/engine/layers/renderer";
import { siteSize, siteSizes } from "../src/engine/layers/atom-paint";
import { LayerSet } from "../src/engine/layers/set";
import * as shapes from "../src/engine/layers/shapes";
import { measureCovering, type CoverCamera, type CoverObject } from "../src/viewer/covering";
import { pieceSolids } from "../src/viewer/covering-pieces";
import type { Mat3, Vec3 } from "../src/types";

const matrix: Mat3 = [[10, 0, 0], [0, 10, 0], [0, 0, 10]], inverse: Mat3 = [[0.1, 0, 0], [0, 0.1, 0], [0, 0, 0.1]];
const sites: Vec3[] = [[5, 5, 5], [9.5, 5, 5]];
const CAMERA: CoverCamera = { ortho: true, width: 200, height: 200, halfWidth: 10, halfHeight: 10 };
/** The camera looks down z from 50 Å above the middle of the cell. */
const inCamera = ([x, y, z]: Vec3): Vec3 => [x - 5, y - 5, z - 50];
async function pieces(description: any, over: Partial<LayerDrawContext> = {}) {
  const layers = new LayerSet(() => ({ sites: sites.length, frames: 1 })), renderer = new LayerRenderer(layers);
  await layers.set("one", description);
  renderer.draw({ matrix, inverse, site: (index: number) => sites[index], time: 0, damping: 0, lower: [0, 0, 0], upper: [1, 1, 1], plane: null, firstCell: [0, 0, 0], cells: [1, 1, 1], scene: null, color: "#336699", ...over });
  return pieceSolids(renderer.pieces(), (index) => sites[index], inCamera);
}
/** What covers a sheet over the whole view at height `z`, pixel by pixel: how much of it, and by how far at most. */
function over(solids: Awaited<ReturnType<typeof pieces>>, z = 0) {
  const [a, b] = [[-30, -30, z], [60, 60, z]] as Vec3[], sheet = Float64Array.from([a, [b[0], a[1], z], b, a, b, [a[0], b[1], z]].flatMap((point) => inCamera(point as Vec3)));
  const objects: CoverObject[] = [{ solid: { form: "mesh", corners: sheet }, target: true, identity: { kind: "shape" } }, ...solids.map((each) => ({ ...each, target: false }))];
  const { covered } = measureCovering(objects, CAMERA, 0);
  return { area: covered.reduce((sum, { frontPixels }) => sum + frontPixels, 0) / 100, front: Math.max(0, ...covered.map(({ inFront }) => inFront)), numbers: covered.map(({ index }) => solids[index - 1].identity.number) };
}

describe("pieces that cover", () => {
  const turn = (count: number): Vec3[] => Array.from({ length: count + 1 }, (_, at) => [5 + 3 * Math.cos(2 * Math.PI * at / count), 5 + 3 * Math.sin(2 * Math.PI * at / count), 5]);
  it("a round ribbon on a circle as that circle's tube", async () => {
    const points = turn(12), guides = points.map(([x, y, z]): Vec3 => [x, y, z + 1]);
    const ribbon = over(await pieces(shapes.ribbon(points, guides, { width: 0.8, thickness: 0.8 }))), tube = over(await pieces(shapes.tube(turn(360), { radius: 0.4 })));
    expect(ribbon.numbers).toHaveLength(13);
    expect(Math.abs(ribbon.area / tube.area - 1)).toBeLessThan(0.05);
    expect(ribbon.front).toBeCloseTo(tube.front, 1);
  });
  it("a band by the side it shows", async () => {
    const points: Vec3[] = [[1, 5, 5], [3, 5, 5], [5, 5, 5], [7, 5, 5]], square = new Float64Array(4).fill(1);
    const flat = over(await pieces(shapes.ribbon(points, points.map(([x, y, z]): Vec3 => [x, y + 1, z]), { width: 2, thickness: 0.4, square }))), edge = over(await pieces(shapes.ribbon(points, points.map(([x, y, z]): Vec3 => [x, y, z + 1]), { width: 2, thickness: 0.4, square })));
    expect([flat.area, flat.front, edge.area, edge.front]).toEqual([expect.closeTo(12, 0), expect.closeTo(5.2, 5), expect.closeTo(2.4, 0), expect.closeTo(6, 5)]);
  });
  it.each([
    ["a sphere", shapes.spheres({ sites: [0] }, { radius: 2 }), Math.PI * 4, 7],
    ["a line", shapes.lines([[1, 5, 5], [9, 5, 5]], { width: 1 }), 8 + Math.PI / 4, 5.5],
    ["triangles", shapes.mesh([[1, 1, 3], [5, 1, 3], [1, 5, 3]], [0, 1, 2]), 8, 3],
    ["an arrow", shapes.arrows([[1, 5, 5]], [[9, 5, 5]], { radius: 0.5, headLength: 2, headRadius: 1 }), 6 + 2, 6],
    ["a box", { engineApi: "0.2.0", periodicity: "none", time: { mode: "static", data: { primitives: [{ primitive: "box", id: "box", corner: { cartesian: [1, 2, 3] }, edges: [[2, 0, 0], [0, 3, 0], [0, 0, 4]], space: "cartesian" }] } } }, 6, 7],
    ["an ellipsoid", { engineApi: "0.2.0", periodicity: "none", time: { mode: "static", data: { primitives: [{ primitive: "ellipsoid", id: "egg", center: { cartesian: [5, 5, 5] }, axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], radii: [3, 2, 1] }] } } }, Math.PI * 6, 6],
  ])("%s, as large and as near as it is", async (_, description, area, front) => {
    const seen = over(await pieces(description));
    expect(Math.abs(seen.area / area - 1)).toBeLessThan(0.05);
    expect(seen.front).toBeCloseTo(front, 1);
  });
  it("in every cell on screen, wrapped into them, and by the atom each stands on", async () => {
    const ball = (periodicity: "unwrapped" | "cell" | "none") => shapes.spheres({ sites: [1] }, { radius: 1, periodicity });
    const two = await pieces(ball("unwrapped"), { cells: [2, 1, 1], upper: [2, 1, 1] });
    expect(two.map(({ identity }) => [identity.site, identity.image])).toEqual([[1, [0, 0, 0]], [1, [1, 0, 0]]]);
    // Half an ångström from the face: the wrapped ball is cut there and comes in by the other side, one ball in all.
    const wrapped = over(await pieces(ball("cell"))), whole = over(await pieces(ball("none")));
    expect(Math.abs(wrapped.area / whole.area - 1)).toBeLessThan(0.05);
    expect((await pieces(ball("cell"))).filter(({ solid }) => solid).length).toBeGreaterThan(1);
  });
  it("cut where the card cuts them, with a flat face", async () => {
    const plane = { normal: [0, 0, 1] as Vec3, point: [0, 0, 5] as Vec3 }, points: Vec3[] = [[5, 5, 1], [5, 5, 4], [5, 5, 7], [5, 5, 9]];
    for (const description of [shapes.spheres([[5, 5, 5]], { radius: 2 }), shapes.lines([[5, 5, 1], [5, 5, 9]], { width: 4 }), shapes.ribbon(points, points.map(([x, y, z]): Vec3 => [x + 1, y, z]), { width: 4, thickness: 4 })]) {
      const seen = over(await pieces(description, { plane }), -5);
      expect(seen.front).toBeCloseTo(10, 5);
      expect(Math.abs(seen.area / (Math.PI * 4) - 1)).toBeLessThan(0.05);
    }
    expect(over(await pieces(shapes.spheres([[5, 5, 8]], { radius: 2 }), { plane })).area).toBe(0);
  });
  it("and the atoms at the size the layers draw them", async () => {
    const layers = new LayerSet(() => ({ sites: 3, frames: 1 }));
    expect(siteSizes(layers, 0, 3)).toBeNull();
    const channels = [{ target: "visibility", sites: [2], values: [0], threshold: 0.5 }, { target: "size", sites: [0, 2], values: [1, 1], range: [0, 1], output: [1, 3] }];
    await layers.set("sizes", { engineApi: "0.2.0", periodicity: "cell", time: { mode: "static", data: { primitives: [], atomChannels: channels } } } as any);
    expect([...siteSizes(layers, 0, 3)!]).toEqual([0, 1, 2].map((site) => siteSize(layers, 0, site)));
  });
});
