import { Matrix4, type BufferAttribute, type Camera, type Mesh } from "three";

/**
 * A translucent mesh drawn on both sides, its triangles put back to front for the view about to be drawn.
 *
 * A translucent layer writes no depth, so every one of its triangles reaches the picture, and what each pixel shows is
 * the order they were blended in: a folded sheet drawn in the order its triangles were made lays a near fold under a
 * far one wherever the far one happens to come later. Drawn farthest first, each fold goes over the ones behind it, as
 * glass does, from any side. The order is redone only when the view turns (the depth axis in the mesh's own frame
 * moves), never for a pan or a zoom, and it is a counting sort on the depth of each triangle's middle: linear in the
 * triangles, a few milliseconds for a hundred thousand. Both renderers draw the reordered arrays as they stand.
 */

/** Triangles in ascending depth along `axis` (the view's z in the mesh's frame): farthest from the eye first. */
export function depthOrder(positions: Float32Array, axis: readonly [number, number, number]): Uint32Array {
  const triangles = Math.floor(positions.length / 9);
  const depths = new Float64Array(triangles);
  let low = Infinity;
  let high = -Infinity;
  for (let triangle = 0; triangle < triangles; triangle += 1) {
    const at = 9 * triangle;
    const depth = axis[0] * (positions[at] + positions[at + 3] + positions[at + 6])
      + axis[1] * (positions[at + 1] + positions[at + 4] + positions[at + 7])
      + axis[2] * (positions[at + 2] + positions[at + 5] + positions[at + 8]);
    depths[triangle] = depth;
    if (depth < low) low = depth;
    if (depth > high) high = depth;
  }
  const buckets = Math.min(1 << 16, Math.max(1, 4 * triangles));
  const scale = high > low ? (buckets - 1) / (high - low) : 0;
  const starts = new Uint32Array(buckets + 1);
  const bucketOf = new Uint32Array(triangles);
  for (let triangle = 0; triangle < triangles; triangle += 1) {
    const bucket = Math.floor((depths[triangle] - low) * scale);
    bucketOf[triangle] = bucket;
    starts[bucket + 1] += 1;
  }
  for (let bucket = 0; bucket < buckets; bucket += 1) starts[bucket + 1] += starts[bucket];
  const order = new Uint32Array(triangles);
  for (let triangle = 0; triangle < triangles; triangle += 1) order[starts[bucketOf[triangle]]++] = triangle;
  return order;
}

/** How far the depth axis turns, as a change in any of its components, before the order is redone. */
const TURN = 1e-3;

/** The sort `mesh` takes before each draw, writing its per-vertex attributes in the order `depthOrder` gives. */
export function backToFront(mesh: Mesh): (camera: Camera) => void {
  const attributes: BufferAttribute[] = [];
  for (const name of ["position", "normal", "color"]) {
    const attribute = mesh.geometry.getAttribute(name) as BufferAttribute | undefined;
    if (attribute) attributes.push(attribute);
  }
  const made = attributes.map((attribute) => Float32Array.from(attribute.array as Float32Array));
  const modelView = new Matrix4();
  let last: [number, number, number] | null = null;
  return (camera) => {
    mesh.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();
    modelView.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
    const e = modelView.elements;
    const axis: [number, number, number] = [e[2], e[6], e[10]];
    if (last && Math.abs(axis[0] - last[0]) < TURN && Math.abs(axis[1] - last[1]) < TURN && Math.abs(axis[2] - last[2]) < TURN) return;
    last = axis;
    const order = depthOrder(made[0], axis);
    attributes.forEach((attribute, which) => {
      const from = made[which];
      const into = attribute.array as Float32Array;
      for (let place = 0; place < order.length; place += 1) into.set(from.subarray(9 * order[place], 9 * order[place] + 9), 9 * place);
      attribute.needsUpdate = true;
    });
  };
}
