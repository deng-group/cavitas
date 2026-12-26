/** Rows, images, windows and cuts of layer pieces, each against a plain computation of what it stands for. */
import type { Mesh, ShaderMaterial, Vector2, Vector3, Vector4 } from "three";
import { describe, expect, it, vi } from "vitest";
import { resolveAnchor, type Anchor } from "../src/engine/marker-types";
import { LayerRenderer, type LayerDrawContext } from "../src/engine/layers/renderer";
import { PIECE_FLOATS, pieceReach, pieceRows, RIBBON, stretches } from "../src/engine/layers/rows";
import { pointsOf } from "../src/engine/layers/points";
import { LayerSet } from "../src/engine/layers/set";
import { arrows, ribbon, spheres, tube } from "../src/engine/layers/shapes";
import { pieceWords } from "../src/viewer/gpu/pieces";
import { PIECE_FLOATS as UNIFORM_FLOATS, PIECE_LAYOUT } from "../src/viewer/gpu/shader-pieces";
import type { Mat3, Vec3 } from "../src/types";

const matrix: Mat3 = [[9, 0, 0], [2, 8, 0], [-1, 1.5, 11]];
const inverse: Mat3 = (() => {
  const [[a, , ], [b, c, ], [d, e, f]] = matrix as number[][];
  return [[1 / a, 0, 0], [-b / (a * c), 1 / c, 0], [(b * e - c * d) / (a * c * f), -e / (c * f), 1 / f]] as Mat3;
})();
const sites: Vec3[] = [[1, 2, 3], [7, 6, 10], [4, 4, 4]];
const frame = { matrix, site: (index: number) => sites[index] };
const context = (over: Partial<LayerDrawContext> = {}): LayerDrawContext => ({ ...frame, inverse, time: 0, damping: 0, lower: [0, 0, 0], upper: [1, 1, 1],
  plane: null, firstCell: [0, 0, 0], cells: [1, 1, 1], scene: null, color: "#336699", ...over });
const random = (() => { let seed = 7; return () => (seed = (seed * 16807) % 2147483647) / 2147483647; })();
/** An end of a row, placed as the shaders place it. */
const placed = (texels: Float32Array, at: number): number[] => {
  const [x, y, z, where] = texels.slice(at, at + 4), own = where < -1.5 ? [x, y, z] : [0, 1, 2].map((axis) => x * matrix[0][axis] + y * matrix[1][axis] + z * matrix[2][axis]);
  return where >= 0 ? own.map((value, axis) => value + sites[where][axis]) : own;
};
const drawn = async (description: any, over?: Partial<LayerDrawContext>, frames = 1) => {
  const layers = new LayerSet(() => ({ sites: sites.length, frames })), renderer = new LayerRenderer(layers);
  await layers.set("one", description); renderer.draw(context(over));
  const meshes = renderer.root.children as Mesh<any, ShaderMaterial>[];
  return { layers, renderer, meshes, uniforms: meshes[0]?.material.uniforms };
};

describe("rows", () => {
  const anchors: Anchor[] = [{ site: 1, image: [1, 0, -1] }, { fractional: [0.2, 1.4, -0.3] }, { cartesian: [3, 1, 2] }, { site: 0, image: [0, 0, 0] }];
  it("place every kind of end where its anchor stands", () => {
    const rows = pieceRows({ primitive: "tube", points: pointsOf(anchors), sampleFrames: [0, 1, 4, 5], paint: { values: [5, 6, 7, 8], mapping: {} } });
    expect(rows).toMatchObject({ count: 3, sited: true, kind: "rod" });
    for (let row = 0; row < 3; row++) {
      const at = row * PIECE_FLOATS;
      placed(rows.texels, at).forEach((value, axis) => expect(value).toBeCloseTo(resolveAnchor(anchors[row], frame)[axis], 4));
      placed(rows.texels, at + 4).forEach((value, axis) => expect(value).toBeCloseTo(resolveAnchor(anchors[row + 1], frame)[axis], 4));
      expect([...rows.texels.slice(at + 8, at + 14)]).toEqual([1, 5 + row, 6 + row, row, [0, 1, 4][row], [1, 4, 5][row]]);
    }
  });
  it("stay on the card when a layer is written again with the same arrays, and go when an array changes", async () => {
    const points = new Float32Array([0, 0, 0, 1, 0, 0, 2, 1, 0]), values = new Float32Array([1, 2, 3]);
    const { layers, renderer, uniforms } = await drawn(tube(points, { values, range: [0, 3] })), first = uniforms.instanceRows.value, let_go = vi.spyOn(first, "dispose");
    await layers.set("one", tube(points, { values, range: [1, 2], radius: 0.4 })); renderer.invalidate(); renderer.draw(context());
    expect(uniforms.instanceRows.value).toBe(first); expect(uniforms.valueRange.value.toArray()).toEqual([1, 2]); expect(let_go).not.toHaveBeenCalled();
    await layers.set("one", tube(points, { values: values.slice(), range: [1, 2] })); renderer.invalidate(); renderer.draw(context());
    expect(uniforms.instanceRows.value).not.toBe(first); expect(let_go).toHaveBeenCalledOnce();
  });
  it("leave out the stretch between two paths", () => {
    expect([...stretches(7, [0, 3, 5])]).toEqual([0, 1, 3, 5]);
    expect([...stretches(4)]).toEqual([0, 1, 2]);
  });
  it("number a palette's categories by their place in it", () => {
    const paint = { values: [30, 10], palette: [{ value: 10 }, { value: 20 }, { value: 30 }] };
    const { texels } = pieceRows({ primitive: "spheres", centers: pointsOf(anchors.slice(0, 2)), radii: [0.5, 2], paint });
    expect([texels[8], texels[9], texels[PIECE_FLOATS + 8], texels[PIECE_FLOATS + 9]]).toEqual([0.5, 2, 2, 0]);
  });
  it("hold a triangle's corners, their values and its number", () => {
    const { texels } = pieceRows({ primitive: "mesh", vertices: pointsOf(anchors.slice(1)), triangles: [2, 0, 1], paint: { values: [1, 2, 3], mapping: {} } });
    expect([texels[3], texels[7], texels[11]]).toEqual([0, -1, -2]);
    expect([...texels.slice(12)]).toEqual([3, 1, 2, 0]);
  });
});

describe("a ribbon", () => {
  const points = [0, 1, 2, 3, 4, 5].map((x): Vec3 => [x, 0, 0]), guides = points.map(([x]): Vec3 => [x, 1, 0]);
  const flags = (texels: Float32Array) => Array.from({ length: points.length }, (_, row) => Object.entries(RIBBON).filter(([, bit]) => texels[row * PIECE_FLOATS + 15] & bit).map(([name]) => name).join(" "));
  const widths = [[1, 1], [1, 2], [2, 2], [1, 1], [1, 1], [1, 1]].flat();
  it("has a row a point, which says what stands about it and which ends of its stretch are seen", async () => {
    const { layers } = await drawn(ribbon(points, guides, { width: widths, square: [0, 0, 1, 0, 0, 0], paths: [0, 4] }));
    const rows = pieceRows(layers.entries.get("one")!.frames[0]!.primitives[0]);
    expect([rows.kind, rows.count]).toEqual(["ribbon", 6]);
    // The width steps where the third stretch begins (square) and the first path ends after it; a path of two points is one closed stretch.
    expect(flags(rows.texels)).toEqual(["after beyond start", "before after beyond end", "before after square start end", "before start end", "after start end", "before end"]);
    expect([...rows.texels.slice(PIECE_FLOATS + 8, PIECE_FLOATS + 14)]).toEqual([1, 2, 0, 1, 1, 1]);
  });
  it("is one draw a stretch and image, reaches to its next point, and takes its shared sizes from a setting", async () => {
    const { meshes, uniforms, renderer } = await drawn({ ...ribbon(points, guides, { width: { setting: "wide" }, thickness: 0.5 }), settings: { namespace: "demo", values: {},
      schema: { type: "object", properties: { wide: { type: "number", default: 3, label: "Width" } } } } }, { cells: [2, 1, 1] });
    expect(meshes[0].geometry.instanceCount).toBe(12);
    expect(uniforms.head.value.toArray()).toEqual([3, 0.5]);
    expect(renderer.bounds!.low[1]).toBeCloseTo(-1.5);
    const rows = pieceRows({ primitive: "ribbon", points: pointsOf(points.map((cartesian) => ({ cartesian }))), guides: pointsOf(guides.map((cartesian) => ({ cartesian }))), widths: 1, thicknesses: 1 });
    expect(pieceReach(rows, frame, inverse)).toMatchObject({ low: [0, 0, 0], high: [5, 0, 0], across: [expect.closeTo(1 / 9), 0, 0] });
  });
  it.each([
    [{ width: [1, 2, 3] }, "two positive lengths a point"], [{ square: [0, 0, 2, 0, 0, 0] }, "a 0 or a 1 a point"], [{ smooth: Float32Array.of(0, 0, 0, 0, 0, 1.5) }, "a number in [0,1] a point"],
    [{ paths: [0, 5] }, "at least two points a path"],
  ])("refuses %j", async (options, refusal) => {
    await expect(drawn(ribbon(points, guides, options))).rejects.toThrow(refusal);
    await expect(drawn(ribbon(points, guides.slice(1), {}))).rejects.toThrow("one guide a point");
  });
});

describe("a layer of kind cell", () => {
  it("draws every image of a piece that reaches into the window, and no fewer", async () => {
    for (let trial = 0; trial < 60; trial++) {
      const start = [0, 1, 2].map(() => 4 * random() - 2) as Vec3, end = start.map((value) => value + 1.2 * random() - 0.6) as Vec3, radius = 0.1 + 2 * random();
      const lower = [0, 1, 2].map(() => Math.floor(3 * random()) - 1.5), upper = lower.map((value) => value + 1 + Math.floor(3 * random()));
      const { uniforms } = await drawn(tube([start, end], { space: "fractional", radius, periodicity: "cell" }), { lower, upper });
      const images = (uniforms.images.value as Vector3).toArray();
      [0, 1, 2].forEach((axis) => {
        const spread = radius * Math.hypot(inverse[0][axis], inverse[1][axis], inverse[2][axis]);
        const low = Math.min(start[axis], end[axis]) - spread, high = Math.max(start[axis], end[axis]) + spread, first = Math.ceil(lower[axis] - high);
        const wanted = Array.from({ length: 41 }, (_, index) => index - 20).filter((image) => low + image < upper[axis] && high + image > lower[axis]);
        for (const image of wanted) { expect(image).toBeGreaterThanOrEqual(first); expect(image).toBeLessThan(first + images[axis]); }
      });
    }
  });
  it("holds a leaning box whole, measured from its middle", async () => {
    const edges = [[3, 0, 0], [2, 4, 0], [-1, 1, 2]] as Vec3[], corner: Vec3 = [8.5, 7.5, 10.5];
    const box = { engineApi: "0.2.0", periodicity: "cell", time: { mode: "static", data: { primitives: [{ id: "box", primitive: "box", corner: { cartesian: corner }, edges, space: "cartesian" }] } } };
    const { uniforms } = await drawn(box), images = (uniforms.images.value as Vector3).toArray();
    const corners = Array.from({ length: 8 }, (_, bits) => corner.map((value, axis) => value + edges.reduce((sum, edge, at) => sum + (bits >> at & 1) * edge[axis], 0)));
    const middle = corner.map((value, axis) => value + edges.reduce((sum, edge) => sum + edge[axis] / 2, 0)), reach = Math.max(...corners.map((at) => Math.hypot(...at.map((value, axis) => value - middle[axis]))));
    [0, 1, 2].forEach((axis) => {
      const along = (at: number[]) => at[0] * inverse[0][axis] + at[1] * inverse[1][axis] + at[2] * inverse[2][axis], held = corners.map(along);
      const first = Math.ceil(-along(middle) - reach * Math.hypot(inverse[0][axis], inverse[1][axis], inverse[2][axis]));
      for (let image = -9; image < 9; image++) if (Math.min(...held) + image < 1 && Math.max(...held) + image > 0) { expect(image).toBeGreaterThanOrEqual(first); expect(image).toBeLessThan(first + images[axis]); }
    });
  });
  it("is the only kind its window cuts, and the only one it repeats by itself", async () => {
    const over = { firstCell: [-1, 0, 0], cells: [3, 1, 2], lower: [-1, 0, 0], upper: [2, 1, 2] };
    const kinds = Object.fromEntries(await Promise.all((["cell", "unwrapped", "none"] as const).map(async (periodicity) => {
      const { uniforms: u } = await drawn(spheres([[50, 0, 0]], { periodicity }), over);
      return [periodicity, { wraps: u.wraps.value, first: (u.firstImage.value as Vector3).toArray(), images: (u.images.value as Vector3).toArray() }];
    })));
    expect(kinds.cell.wraps).toBe(1);
    expect(kinds.unwrapped).toEqual({ wraps: 0, first: [-1, 0, 0], images: [3, 1, 2] });
    expect(kinds.none).toEqual({ wraps: 0, first: [0, 0, 0], images: [1, 1, 1] });
  });
});

describe("cuts and windows", () => {
  it("keep the side of the plane its normal points away from", async () => {
    const plane = { normal: [0.6, 0, 0.8] as Vec3, point: [1, 2, 3] as Vec3 }, { uniforms } = await drawn(spheres([[1, 1, 1]]), { plane });
    const cut = uniforms.cutPlane.value as Vector4;
    for (let trial = 0; trial < 50; trial++) {
      const at = [0, 1, 2].map(() => 10 * random() - 5), past = plane.normal.reduce((sum, n, axis) => sum + n * (at[axis] - plane.point[axis]), 0) > 0;
      expect(cut.x * at[0] + cut.y * at[1] + cut.z * at[2] > cut.w).toBe(past);
    }
  });
  it("move one number with the playhead, and rows with nothing", async () => {
    const { renderer, uniforms, meshes } = await drawn(tube([[0, 0, 0], [1, 0, 0], [2, 0, 0]], { frames: [0, 1, 2], before: 1.5, after: 0.5 }), { time: 1 }, 3);
    const texture = uniforms.instanceRows.value, version = texture.version;
    expect((uniforms.timeWindow.value as Vector2).toArray()).toEqual([-0.5, 1.5]);
    renderer.draw(context({ time: 1.25 }));
    expect((uniforms.timeWindow.value as Vector2).toArray()).toEqual([-0.25, 1.75]);
    expect(renderer.root.children).toEqual(meshes); expect(uniforms.instanceRows.value).toBe(texture); expect(texture.version).toBe(version);
  });
});

describe("what a shape's uniforms follow", () => {
  it("a declared setting, with no new rows", async () => {
    let radius = 0.4;
    const layers = new LayerSet(() => ({ sites: 3, frames: 1, setting: (namespace, name) => (namespace === "demo" && name === "radius" ? radius : undefined) }));
    const settings = { namespace: "demo", values: {}, schema: { type: "object", properties: { radius: { type: "number", default: 0.1, label: "Radius" }, shown: { type: "boolean", default: true, label: "Shown" } } } };
    const renderer = new LayerRenderer(layers);
    layers.subscribe(() => renderer.invalidate());
    await layers.set("one", { ...tube([[0, 0, 0], [1, 0, 0]], { radius: { setting: "radius" }, visible: { setting: "shown" } }), settings } as any);
    renderer.draw(context());
    const { uniforms } = (renderer.root.children[0] as Mesh<any, ShaderMaterial>).material, rows = uniforms.instanceRows.value;
    expect((uniforms.radiusScale.value as Vector2).x).toBe(0.4);
    radius = 0.9; layers.settingsChanged(); renderer.draw(context());
    expect((uniforms.radiusScale.value as Vector2).x).toBe(0.9); expect(uniforms.instanceRows.value).toBe(rows);
    await expect(layers.set("two", tube([[0, 0, 0], [1, 0, 0]], { radius: { setting: "missing" } }))).rejects.toThrow("missing to be a declared setting");
  });
  it("the atoms' own light and place, by the same slots", async () => {
    const slots = Object.fromEntries(["phase", "lightDirection", "fogLevel", "positionsFrom"].map((name) => [name, { value: name }]));
    const { uniforms } = await drawn(arrows([[0, 0, 0]], [[1, 0, 0]]), { scene: slots });
    for (const name of Object.keys(slots)) expect(uniforms[name]).toBe(slots[name]);
  });
  it("its opacity: one solid draw, or its depth and then its nearest surface", async () => {
    const solid = await drawn(spheres([[0, 0, 0]])), faint = await drawn(spheres([[0, 0, 0]], { opacity: 0.5 }));
    expect(solid.meshes.map(({ material }) => [material.transparent, material.depthWrite, material.colorWrite])).toEqual([[false, true, true]]);
    expect(faint.meshes.map(({ material }) => [material.transparent, material.depthWrite, material.colorWrite])).toEqual([[true, true, false], [true, false, true]]);
    expect(faint.meshes[0].renderOrder).toBeLessThan(faint.meshes[1].renderOrder);
  });
  it("written for WebGPU in the shader's layout", async () => {
    const { uniforms } = await drawn(arrows([[0, 0, 0]], [[1, 0, 0]], { headLength: 0.5, headRadius: 0.25 }), { plane: { normal: [0, 0, 1], point: [0, 0, 4] } });
    const words = pieceWords(uniforms), at = (name: string) => { let sum = 0; for (const [member, floats] of PIECE_LAYOUT) { if (member === name) return sum; sum += floats; } return -1; };
    expect(PIECE_LAYOUT.reduce((sum, [, floats]) => sum + floats, 0)).toBeLessThanOrEqual(UNIFORM_FLOATS);
    // A vec2 starts on an even float, a vec3, a vec4 and a matrix column on a multiple of four.
    for (const [name, floats] of PIECE_LAYOUT) if (floats > 1) expect(at(name) % (floats === 2 ? 2 : 4), name).toBe(0);
    expect([...words.slice(at("lattice"), at("lattice") + 11)]).toEqual([9, 0, 0, 0, 2, 8, 0, 0, -1, 1.5, 11]);
    expect([...words.slice(at("head"), at("head") + 2)]).toEqual([0.5, 0.25]);
    expect([...words.slice(at("cutPlane"), at("cutPlane") + 4)]).toEqual([0, 0, 1, 4]);
  });
});

it("the box round a shape holds every end", () => {
  const points = pointsOf([{ site: 1, image: [0, 0, 1] }, { cartesian: [-3, 0, 0] }, { fractional: [0.5, 0.5, 0.5] }]);
  const reach = pieceReach(pieceRows({ primitive: "tube", points }), frame, inverse);
  const ends = [resolveAnchor({ site: 1, image: [0, 0, 1] }, frame), [-3, 0, 0], resolveAnchor({ fractional: [0.5, 0.5, 0.5] }, frame)];
  [0, 1, 2].forEach((axis) => {
    expect(reach.low[axis]).toBeCloseTo(Math.min(...ends.map((end) => end[axis])), 4);
    expect(reach.high[axis]).toBeCloseTo(Math.max(...ends.map((end) => end[axis])), 4);
  });
});
