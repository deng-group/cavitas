import { BufferAttribute, BufferGeometry, Data3DTexture, FloatType, RedFormat, NearestFilter, Vector3, Matrix3 } from "three";
import type { RegionVolume } from "./region-types";
/** The parallelepiped of the cell, as triangles, faces turned in: drawn from inside so a camera in the cell sees it. */
export function cellBox(matrix: number[][], low = [0,0,0], high = [1,1,1]): BufferGeometry {
  const corner = (a: number, b: number, c: number) =>
    [0, 1, 2].map((d) => (low[0] + a * (high[0]-low[0])) * matrix[0][d] + (low[1] + b * (high[1]-low[1])) * matrix[1][d] + (low[2] + c * (high[2]-low[2])) * matrix[2][d]);
  const quads = [
    [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]], [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
    [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]],
    [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]],
  ];
  const positions: number[] = [];
  for (const [p, q, r, s] of quads) {
    for (const point of [p, q, r, p, r, s]) positions.push(...corner(point[0], point[1], point[2]));
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(Float32Array.from(positions), 3));
  return geometry;
}

/** One cropped block, not independently capped unit cells. Opacity remains per original cell. */
export function regionDomain(matrix: number[][], cells: RegionVolume["cells"], origin: readonly number[] = [0,0,0]) {
  const inverse = new Matrix3().set(...matrix.flat() as [number,number,number,number,number,number,number,number,number]).invert().transpose();
  const active = cells.filter(c => c.opacity > 0).map(c => ({ at: new Vector3(...c.offset as [number,number,number]).applyMatrix3(inverse).toArray().map(Math.round), opacity:c.opacity }));
  const low = [0,1,2].map(a => active.length ? Math.min(...active.map(c=>c.at[a])) : 0);
  const high = [0,1,2].map(a => active.length ? Math.max(...active.map(c=>c.at[a]))+1 : 1);
  const shape = high.map((x,a)=>x-low[a]);
  const data = new Float32Array(shape[0]*shape[1]*shape[2]);
  for (const c of active) data[((c.at[0]-low[0])*shape[1]+c.at[1]-low[1])*shape[2]+c.at[2]-low[2]]=c.opacity;
  const texture = new Data3DTexture(data,shape[2],shape[1],shape[0]);
  texture.format=RedFormat; texture.type=FloatType; texture.minFilter=texture.magFilter=NearestFilter; texture.needsUpdate=true;
  return { low:low.map((x,a)=>x+origin[a]), high:high.map((x,a)=>x+origin[a]), shape, texture, holes: active.length !== data.length, empty:!active.length };
}
