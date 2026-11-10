/** Small double-precision geometry operations used only by the CPU reference. */
export type Point = number[];
export const EPS = 1e-12;
export const dot = (a: Point, b: Point) => a.reduce((s, x, i) => s + x * b[i], 0);
export const sub = (a: Point, b: Point) => a.map((x, i) => x - b[i]);
export const cross = (a: Point, b: Point) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
export const mix = (a: Point, b: Point, t: number) => a.map((x, i) => x + t * (b[i] - x));
export const cartesian = (p: Point, cell: Point[]) => [0, 1, 2].map(j => p.reduce((s, x, i) => s + x * cell[i][j], 0));
export const interpolate = (w: Point, points: Point[]) => [0, 1, 2].map(j => w.reduce((s, x, i) => s + x * points[i][j], 0));
const rounded = (x: number) => Math.round(x * 1e12);
export function compare(a: Point, b: Point): number {
  for (let i = 0; i < a.length; i++) { const d = rounded(a[i]) - rounded(b[i]); if (d) return d; }
  return 0;
}
export function unique(points: Point[]): Point[] {
  return points.filter((p, i) => points.findIndex(q => Math.max(...sub(p, q).map(Math.abs)) < EPS) === i);
}
/** Polygon vertices are barycentric. Clipping therefore preserves the scalar level. */
export function clip(polygon: Point[], plane: Point): Point[] {
  const result: Point[] = [];
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i+1)%polygon.length];
    let da = dot(a, plane), db = dot(b, plane);
    if (Math.abs(da) < EPS) da = 0;
    if (Math.abs(db) < EPS) db = 0;
    if (da >= 0) result.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) result.push(mix(a, b, da / (da-db)));
  }
  return unique(result);
}
export function normal(points: Point[], values: Point): Point {
  const edges = points.slice(1).map(p => sub(p, points[0]));
  const dual = [cross(edges[1],edges[2]), cross(edges[2],edges[0]), cross(edges[0],edges[1])];
  const determinant = dot(edges[0],dual[0]);
  if (!Number.isFinite(determinant) || determinant === 0) throw Error("nondegenerate tetrahedron required");
  const g = [0,1,2].map(j => -dual.reduce((s, r, i) => s + r[j]*(values[i+1]-values[0])/determinant, 0));
  const length = Math.hypot(...g);
  return length ? g.map(x => x/length) : [0,0,0];
}
/** Sort an unordered level polygon around its outward normal. */
export function order(polygon: Point[], points: Point[], n: Point): Point[] {
  const positions = polygon.map(w => interpolate(w, points));
  const centre = [0,1,2].map(j => positions.reduce((s,p) => s+p[j],0)/positions.length);
  const u = sub(positions[0], centre), v = cross(n,u);
  return polygon.map((w,i) => ({w, angle:Math.atan2(dot(sub(positions[i],centre),v),dot(sub(positions[i],centre),u))}))
    .sort((a,b) => a.angle-b.angle).map(p => p.w);
}
/** Insert shared partition vertices on collinear edges, so no label makes a T join. */
export function conform(polygons: Point[][]): Point[][] {
  const vertices = unique(polygons.flat());
  return polygons.map(polygon => polygon.flatMap((a,i) => {
    const b = polygon[(i+1)%polygon.length], d = sub(b,a), length = dot(d,d);
    const between = vertices.map(p => ({p,t:dot(sub(p,a),d)/length})).filter(({p,t}) =>
      t > EPS && t < 1-EPS && Math.max(...sub(p,mix(a,b,t)).map(Math.abs)) < EPS);
    return [a,...between.sort((x,y) => x.t-y.t).map(x => x.p)];
  }));
}
/** Deterministic convex ears preserve collinear edge vertices (unlike a blind fan). */
export function triangulate(polygon: Point[], fractional: Point[], positions: Point[], n: Point): Point[][] {
  if (polygon.length < 3) return [];
  const p = polygon.slice();
  const least = p.reduce((best,w,i) => compare(interpolate(w,fractional),interpolate(p[best],fractional))<0 ? i : best,0);
  p.push(...p.splice(0,least));
  const result: Point[][] = [];
  while (p.length >= 3) {
    let found = false;
    for (let step = 0; step < p.length; step++) {
      const i = (step+1)%p.length, before=(i+p.length-1)%p.length, after=(i+1)%p.length;
      const a=interpolate(p[before],positions), b=interpolate(p[i],positions), c=interpolate(p[after],positions);
      if (dot(cross(sub(b,a),sub(c,a)),n) <= 0) continue;
      const d=sub(p[after],p[before]), length=dot(d,d);
      if (p.some((w,j) => {
        if ([before,i,after].includes(j)) return false;
        const t=dot(sub(w,p[before]),d)/length;
        return t>EPS && t<1-EPS && Math.max(...sub(w,mix(p[before],p[after],t)).map(Math.abs))<EPS;
      })) continue;
      result.push([p[before],p[i],p[after]]); p.splice(i,1); found=true; break;
    }
    if (!found) break; // Point/edge contacts have no area.
  }
  return result;
}
