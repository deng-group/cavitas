import { describe, expect, it } from "vitest";
import { BufferAttribute, BufferGeometry, Mesh, OrthographicCamera } from "three";
import { backToFront, depthOrder } from "../src/viewer/gl/back-to-front";
import { shapeMeshes } from "../src/viewer/placed-shapes";
import type { SceneDocument } from "../src/types";

/** Three flat triangles stacked along z at the heights given, each a unit triangle in its plane. */
function stacked(heights: number[]): Float32Array {
  const positions = new Float32Array(9 * heights.length);
  heights.forEach((z, at) => positions.set([0, 0, z, 1, 0, z, 0, 1, z], 9 * at));
  return positions;
}

describe("a translucent mesh drawn back to front", () => {
  it("orders triangles farthest first along the view's depth axis", () => {
    const positions = stacked([2, -1, 5, 0]);
    expect([...depthOrder(positions, [0, 0, 1])]).toEqual([1, 3, 0, 2]);
    expect([...depthOrder(positions, [0, 0, -1])]).toEqual([2, 0, 3, 1]);
  });

  it("keeps every triangle once, however many share a depth", () => {
    const order = depthOrder(stacked(Array.from({ length: 1000 }, (_, at) => at % 7)), [0, 0, 1]);
    expect(new Set(order).size).toBe(1000);
  });

  it("rewrites the mesh's corners in that order when the view turns, and not when it stands still", () => {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(stacked([0, 3, 1]), 3));
    geometry.setAttribute("normal", new BufferAttribute(new Float32Array(27).map((_, at) => at), 3));
    const mesh = new Mesh(geometry);
    const camera = new OrthographicCamera();
    camera.position.set(0, 0, 10);
    const sort = backToFront(mesh);
    sort(camera);
    const heights = (geometry.getAttribute("position").array as Float32Array).filter((_, at) => at % 9 === 2);
    expect([...heights]).toEqual([0, 1, 3]);
    expect([...(geometry.getAttribute("normal").array as Float32Array).slice(9, 12)]).toEqual([18, 19, 20]);
    const version = geometry.getAttribute("position").version;
    sort(camera);
    expect(geometry.getAttribute("position").version).toBe(version);
    camera.position.set(0, 0, -10);
    camera.lookAt(0, 0, 0);
    sort(camera);
    const turned = (geometry.getAttribute("position").array as Float32Array).filter((_, at) => at % 9 === 2);
    expect([...turned]).toEqual([3, 1, 0]);
  });

  it("hands a mesh's sides and colours from the document to the layer", () => {
    const block = (values: number[]) => ({ dtype: "f32", shape: [values.length / 3, 3], values: Float32Array.from(values) });
    const [mesh] = shapeMeshes({ shapes: [{ center: [0, 0, 0], radius: 1, color: "#000000", opacity: 0.6,
      positions: block([0, 0, 0, 1, 0, 0, 0, 1, 0]), normals: block([0, 0, 1, 0, 0, 1, 0, 0, 1]),
      colors: block([1, 0, 0, 0, 1, 0, 0, 0, 1]), sides: "both" }] } as unknown as SceneDocument);
    expect(mesh.sides).toBe("both");
    expect([...(mesh.colors as Float32Array)]).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  });
});
