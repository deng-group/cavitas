import { expect, it } from "vitest";
import { BufferAttribute, BufferGeometry } from "three";
import { hullPackings, MOST_OFFSETS, packHullCorners, type PackedHull } from "../src/viewer/gpu/hull-corners";

/** A followed hull of `triangles` triangles: sites 3t, 3t+1, 3t+2, offsets from `offsetOf(t, corner)`, per-vertex as gl/shapes.ts writes them. */
function followed(triangles: number, offsetOf: (t: number, k: number) => number[]): BufferGeometry {
  const vertices = 3 * triangles;
  const geometry = new BufferGeometry();
  const sites = new Float32Array(vertices * 3), corner = new Float32Array(vertices);
  const offsets = [0, 1, 2].map(() => new Float32Array(vertices * 3));
  for (let v = 0; v < vertices; v += 1) {
    const t = Math.floor(v / 3);
    sites.set([3 * t, 3 * t + 1, 3 * t + 2], 3 * v);
    corner[v] = v % 3;
    offsets.forEach((array, k) => array.set(offsetOf(t, k), 3 * v));
  }
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(vertices * 3), 3));
  geometry.setAttribute("normal", new BufferAttribute(new Float32Array(vertices * 3), 3));
  geometry.setAttribute("faceSites", new BufferAttribute(sites, 3));
  offsets.forEach((array, k) => geometry.setAttribute(`offset${"ABC"[k]}`, new BufferAttribute(array, 3)));
  geometry.setAttribute("corner", new BufferAttribute(corner, 1));
  return geometry;
}

/** Corner k of triangle t as the packed form names it: its site, and its offset read back through the table. */
function cornerOf(packed: PackedHull, t: number, k: number): number[] {
  const { data, indices } = packed;
  const at = 4 + 4 * data[1] + 2 * indices[3 * t + k];
  const place = data[at + 1];
  return [data[at], ...data.slice(4 + 4 * place, 7 + 4 * place)];
}

it("packs each distinct corner once and gives back every triangle's corners exactly", () => {
  const offsetOf = (t: number, k: number) => [(t + k) % 3 - 1, ((t * 7 + k) % 5) * 12.5, -0.25 * k];
  const packed = packHullCorners(followed(40, offsetOf))!;
  expect(packed.data[0]).toBe(40);
  expect(packed.indices.length).toBe(120);
  for (let t = 0; t < 40; t += 1) for (let k = 0; k < 3; k += 1) expect(cornerOf(packed, t, k)).toEqual([3 * t + k, ...offsetOf(t, k).map(Math.fround)]);
  expect(packed.data.byteLength).toBe((4 + 4 * packed.data[1] + 2 * packed.data[2]) * 4);
});

it("shares a corner met by several triangles: an octahedron's eight faces name six corners", () => {
  const faces = [[0, 2, 4], [2, 1, 4], [1, 3, 4], [3, 0, 4], [2, 0, 5], [1, 2, 5], [3, 1, 5], [0, 3, 5]];
  const geometry = followed(8, () => [0, 0, 0]);
  const sites = geometry.getAttribute("faceSites") as BufferAttribute;
  faces.forEach((face, t) => { for (let v = 0; v < 3; v += 1) sites.setXYZ(3 * t + v, face[0], face[1], face[2]); });
  const packed = packHullCorners(geometry)!;
  expect(packed.data[2]).toBe(6);
  faces.forEach((face, t) => face.forEach((site, k) => expect(cornerOf(packed, t, k)[0]).toBe(site)));
});

it("keeps the per-vertex packing past the offset table's size or out of corner order", () => {
  const many = followed(MOST_OFFSETS, (t) => [t, 0, 0]);
  expect(packHullCorners(many)).not.toBeNull();
  expect(packHullCorners(followed(MOST_OFFSETS + 1, (t) => [t, 0, 0]))).toBeNull();
  const shuffled = followed(2, () => [0, 0, 0]);
  (shuffled.getAttribute("corner") as BufferAttribute).setX(1, 2);
  expect(packHullCorners(shuffled)).toBeNull();
});

it("calls a followed hull read from its sites packing 4, and anything else as before", () => {
  const packings = hullPackings();
  const hull = followed(3, () => [0, 0, 0]);
  expect(packings.layoutOf(hull, "surfaces", true)).toBe(4);
  expect(packings.layoutOf(hull, "surfaces", false)).toBe(2);
  expect(packings.takeCompact(hull)?.data[0]).toBe(3);
  expect(packings.takeCompact(hull)?.data[0]).toBe(3);
  const plain = new BufferGeometry();
  plain.setAttribute("position", new BufferAttribute(new Float32Array(9), 3));
  expect(packings.layoutOf(plain, "lines", true)).toBe(0);
  expect(packings.layoutOf(plain, "surfaces", true)).toBe(1);
});
