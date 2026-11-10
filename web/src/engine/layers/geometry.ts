/** Triangle preparation for independent meshes and analytic-shape templates.
 * Vocabulary: MolViewSpec; geometry builders: Three.js SphereGeometry/CylinderGeometry.
 */
import { BoxGeometry, CylinderGeometry, Matrix4, Quaternion, SphereGeometry, Vector3, type BufferGeometry } from "three";
import type { Mat3, Vec3 } from "../../types";
import type { SampledPrimitive } from "./sample";
import { mappedColor, rgb } from "./paint";

let templates: BufferGeometry[] | undefined;
const shapes = () => templates ??= [new SphereGeometry(1, 48, 24).toNonIndexed(),
  new CylinderGeometry(1, 1, 1, 32, 1, false).toNonIndexed(), new CylinderGeometry(0, 1, 1, 32, 1, false).toNonIndexed(),
  new BoxGeometry(1, 1, 1).toNonIndexed()];
const up = new Vector3(0, 1, 0);
const identity = new Matrix4();
export interface Triangles { positions: number[]; normals: number[]; colors?: number[] }
export function primitiveTriangles(sample: SampledPrimitive, cell: Mat3): Triangles {
  const { primitive: p, points } = sample, out: Triangles = { positions: [], normals: [], ...(sample.primitive.paint ? { colors: [] } : {}) };
  const [sphere, cylinder, cone, cube] = shapes();
  const color = (i: number) => p.paint ? rgb(mappedColor(p.paint.values[i], p.paint.mapping)) : [1, 1, 1];
  const append = (geometry: BufferGeometry, matrix: Matrix4, first = 0, last = first) => {
    const values = geometry.getAttribute("position"), normals = geometry.getAttribute("normal"), v = new Vector3(), n = new Vector3();
    const normal = matrix.clone().invert().transpose();
    for (let i = 0; i < values.count; i++) {
      v.fromBufferAttribute(values, i).applyMatrix4(matrix); n.fromBufferAttribute(normals, i).transformDirection(normal);
      out.positions.push(v.x, v.y, v.z); out.normals.push(n.x, n.y, n.z);
      if (out.colors) { const t = values.getY(i) + .5, a = color(first), b = color(last); out.colors.push(...a.map((v, axis) => v + Math.min(1, Math.max(0, t)) * (b[axis] - v))); }
    }
  };
  const ball = (center: Vec3, radius: number, i = 0) => append(sphere, new Matrix4().makeScale(radius, radius, radius).setPosition(...center), i);
  const bar = (a: Vec3, b: Vec3, radius: number, head = false, first = 0, last = first) => {
    const start = new Vector3(...a), end = new Vector3(...b), direction = end.clone().sub(start), length = direction.length();
    if (length < 1e-12) return;
    const rotation = new Quaternion().setFromUnitVectors(up, direction.normalize());
    append(head ? cone : cylinder, new Matrix4().compose(start.add(end).multiplyScalar(.5), rotation, new Vector3(radius, length, radius)), first, last);
  };
  switch (p.primitive) {
    case "spheres": points.centers.forEach((v, i) => ball(v, typeof p.radii === "number" ? p.radii : p.radii[i], i)); break;
    case "tube":
      points.points.forEach((v, i) => { ball(v, p.radius, i); if (i) bar(points.points[i - 1], v, p.radius, false, i - 1, i); }); break;
    case "lines":
      for (let i = 0; i < p.segments.length; i += 2) bar(points.points[p.segments[i]], points.points[p.segments[i + 1]], p.width / 2); break;
    case "arrows":
      points.starts.forEach((start, i) => {
        const end = points.ends[i], v = new Vector3(...end).sub(new Vector3(...start)), length = v.length();
        const neck = new Vector3(...end).addScaledVector(v.normalize(), -Math.min(length, p.headLength)).toArray() as Vec3;
        bar(start, neck, p.radius); bar(neck, end, p.headRadius, true);
      }); break;
    case "mesh": {
      for (let i = 0; i < p.triangles.length; i += 3) {
        const a = new Vector3(...points.vertices[p.triangles[i]]), b = new Vector3(...points.vertices[p.triangles[i + 1]]), c = new Vector3(...points.vertices[p.triangles[i + 2]]);
        const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
        for (const [j, point] of [a, b, c].entries()) { out.positions.push(...point.toArray()); out.normals.push(...n.toArray()); out.colors?.push(...color(p.triangles[i + j])); }
      }
      break;
    }
    case "box": {
      const edges = p.edges.map((edge: Vec3) => p.space === "cartesian" ? edge : edge.map((_, axis) => edge.reduce((v, x, i) => v + x * cell[i][axis], 0)));
      const m = new Matrix4().makeBasis(new Vector3(...edges[0]), new Vector3(...edges[1]), new Vector3(...edges[2]));
      m.setPosition(...points.corner[0].map((x, axis) => x + .5 * edges.reduce((v: number, e: number[]) => v + e[axis], 0)) as Vec3); append(cube, m); break;
    }
    case "ellipsoid": {
      const m = new Matrix4().makeBasis(...p.axes.map((v: Vec3, i: number) => new Vector3(...v).multiplyScalar(p.radii[i])) as [Vector3, Vector3, Vector3]);
      m.setPosition(...points.center[0]); append(sphere, m); break;
    }
  }
  return out;
}
export function translated(data: Triangles, shift: Vec3): Triangles {
  if (shift.every(v => !v)) return data;
  return { normals: data.normals, colors: data.colors, positions: data.positions.map((v, i) => v + shift[i % 3]) };
}
export function transformedPoint(point: Vec3, matrix: Mat3): Vec3 {
  return point.map((_, axis) => point.reduce((v, x, i) => v + x * matrix[i][axis], 0)) as Vec3;
}
export const identityMatrix = identity;
