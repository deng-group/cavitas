/** Clip translated whole elements; never wrap connected vertices independently.
 * Contract: spec/engine/layers.md, explicit winding and outer crop/cut.
 */
import type { Mat3, Vec3 } from '../../types';
import { transformedPoint, translated, type Triangles } from './geometry';
export interface LayerCrop { inverse: Mat3; lower: number[]; upper: number[]; plane?: { normal: Vec3; point: Vec3 } | null }
type Vertex = { p: number[]; n: number[]; c?: number[] };
export function periodicGeometry(data: Triangles, policy: string, matrix: Mat3, copies: Vec3[], crop: LayerCrop): Triangles[] {
  if (!data.positions.length) return [];
  let shifts = policy === 'none' ? [[0, 0, 0] as Vec3] : copies;
  if (policy === 'cell') {
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < data.positions.length; i += 3) {
      const f = transformedPoint(data.positions.slice(i, i + 3) as Vec3, crop.inverse);
      f.forEach((v, a) => { low[a] = Math.min(low[a], v); high[a] = Math.max(high[a], v); });
    }
    const a = low.map((_, i) => Math.ceil(crop.lower[i] - high[i])), b = low.map((_, i) => Math.floor(crop.upper[i] - low[i]));
    shifts = [];
    for (let x = a[0]; x <= b[0]; x++) for (let y = a[1]; y <= b[1]; y++) for (let z = a[2]; z <= b[2]; z++) shifts.push(transformedPoint([x, y, z], matrix));
  }
  const planes: ((p: number[]) => number)[] = [];
  for (let axis = 0; axis < 3; axis++) {
    const f = (p: number[]) => p[0] * crop.inverse[0][axis] + p[1] * crop.inverse[1][axis] + p[2] * crop.inverse[2][axis];
    planes.push(p => f(p) - crop.lower[axis], p => crop.upper[axis] - f(p));
  }
  if (crop.plane) { const { normal, point } = crop.plane; planes.push(p => normal.reduce((sum, n, i) => sum + n * (point[i] - p[i]), 0)); }
  return shifts.map(shift => clip(translated(data, shift), planes)).filter(d => d.positions.length);
}
function clip(data: Triangles, planes: ((p: number[]) => number)[]): Triangles {
  const out: Triangles = { positions: [], normals: [], ...(data.colors ? { colors: [] } : {}) };
  for (let i = 0; i < data.positions.length; i += 9) {
    let polygon: Vertex[] = [0, 3, 6].map(j => ({ p: data.positions.slice(i + j, i + j + 3), n: data.normals.slice(i + j, i + j + 3), c: data.colors?.slice(i + j, i + j + 3) }));
    for (const distance of planes) {
      const next: Vertex[] = [];
      for (let j = 0; j < polygon.length; j++) {
        const a = polygon[j], b = polygon[(j + 1) % polygon.length], da = distance(a.p), db = distance(b.p);
        if (da >= -1e-10) next.push(a);
        if ((da >= 0) !== (db >= 0)) {
          const t = da / (da - db), mix = (x: number[], y: number[]) => x.map((v, k) => v + t * (y[k] - v));
          next.push({ p: mix(a.p, b.p), n: mix(a.n, b.n), c: a.c && mix(a.c, b.c!) });
        }
      }
      polygon = next; if (!polygon.length) break;
    }
    for (let j = 1; j + 1 < polygon.length; j++) for (const v of [polygon[0], polygon[j], polygon[j + 1]]) {
      out.positions.push(...v.p); out.normals.push(...v.n); if (v.c) out.colors!.push(...v.c);
    }
  }
  return out;
}
