/** Periodic six-tetrahedron reference. Pure geometry; never imported by a present loop. */
import { EPS, cartesian, clip, compare, conform, dot, interpolate, mix, normal, order, triangulate, unique, type Point } from "./geometry";

export interface SurfaceField {
  /** C-order (last axis fastest), already prepared and visibility-masked. */
  values: ArrayLike<number>;
  shape: readonly number[];
  /** Lattice vectors are rows, in Angstrom. */
  cell: readonly (readonly number[])[];
  level: number;
  labels?: ArrayLike<number>;
  /** Normalized vote strengths, before the march's 1/255 floor. */
  strengths?: ArrayLike<number>;
}
export interface SurfaceMesh {
  fractional: number[][][];
  positions: number[][][];
  normals: number[][][];
  regions: number[];
}
export interface TetrahedronField extends Omit<SurfaceField,"shape"> {
  fractional: readonly (readonly number[])[];
}
interface Triangle { fractional: Point[]; positions: Point[]; normal: Point; region: number }
const AXES = [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];

function validate(field: Omit<SurfaceField,"shape">, count: number): void {
  if (!Number.isFinite(field.level)) throw Error("finite level required");
  const cell=field.cell;
  if (cell.length!==3 || cell.some(row => row.length!==3 || row.some(x => !Number.isFinite(x)))) throw Error("finite 3 by 3 cell required");
  // Reuse the determinant validation, without imposing an angle or handedness restriction.
  normal([[0,0,0],...cell.map(row=>Array.from(row))],[0,1,0,0]);
  for (const [name,data] of [["values",field.values],["labels",field.labels],["strengths",field.strengths]] as const) {
    if (!data) continue;
    if (data.length!==count) throw Error(`${name} length must equal grid size`);
    for (let i=0;i<count;i++) {
      const x=data[i];
      if (!Number.isFinite(x) || (name==="labels" && (!Number.isSafeInteger(x) || x<0)) ||
          (name==="strengths" && (x<0 || x>1))) throw Error(`invalid ${name}`);
    }
  }
}

/** The march's strict winner scan, including first-corner ties and zero-label exclusion. */
export function vote(weights: readonly number[], labels: ArrayLike<number>, strengths?: ArrayLike<number>): number {
  const ids: number[]=[], scores: number[]=[];
  for (let i=0;i<4;i++) {
    const id=labels[i]; if (!id) continue;
    let at=ids.indexOf(id);
    if (at<0) { at=ids.length; ids.push(id); scores.push(0); }
    scores[at]+=weights[i]*Math.max(strengths?.[i]??1,1/255);
  }
  let best=-1, winner=0;
  ids.forEach((id,i)=>{if(scores[i]>best){best=scores[i];winner=id;}});
  return winner;
}

function tetraTriangles(field: TetrahedronField): Triangle[] {
  const fractional=field.fractional.map(p=>Array.from(p)), cell=field.cell.map(p=>Array.from(p));
  const positions=fractional.map(p=>cartesian(p,cell)), values=Array.from(field.values);
  const inside=values.map(v=>v>=field.level);
  if (inside.every(Boolean) || inside.every(x=>!x)) return [];
  const n=normal(positions,values), intersections:Point[]=[];
  for (let i=0;i<4;i++) for (let j=i+1;j<4;j++) {
    if (inside[i]===inside[j]) continue;
    const a=[0,0,0,0], b=[0,0,0,0];a[i]=1;b[j]=1;
    intersections.push(mix(a,b,(field.level-values[i])/(values[j]-values[i])));
  }
  let polygon=unique(intersections);
  if (polygon.length<3) return [];
  polygon=order(polygon,positions,n);
  const ids=field.labels ? [...new Set(Array.from(field.labels).filter(Boolean))] : [];
  const scores=ids.map(id=>[0,1,2,3].map(i=>field.labels![i]===id ? Math.max(field.strengths?.[i]??1,1/255) : 0));
  const patches:{polygon:Point[];region:number}[]=[];
  if (!ids.length) patches.push({polygon,region:0});
  for (let k=0;k<ids.length;k++) {
    let part=polygon;
    for (let j=0;j<ids.length && part.length>=3;j++) {
      if (j===k) continue;
      const plane=scores[k].map((x,i)=>x-scores[j][i]);
      // Entire level polygon tied: only the earlier corner label owns its area.
      if (polygon.every(w=>Math.abs(dot(w,plane))<EPS)) {
        if (j<k) part=[];
      } else part=clip(part,plane);
    }
    if (part.length>=3) patches.push({polygon:part,region:ids[k]});
  }
  const polygons=conform(patches.map(p=>p.polygon));
  return patches.flatMap((patch,i)=>triangulate(polygons[i],fractional,positions,n).map(weights=>({
    fractional:weights.map(w=>interpolate(w,fractional)), positions:weights.map(w=>interpolate(w,positions)), normal:n, region:patch.region,
  })));
}
function mesh(triangles: Triangle[]): SurfaceMesh {
  for (const t of triangles) {
    const least=t.fractional.reduce((best,p,i)=>compare(p,t.fractional[best])<0 ? i : best,0);
    t.fractional.push(...t.fractional.splice(0,least)); t.positions.push(...t.positions.splice(0,least));
  }
  triangles.sort((a,b)=>compare(a.fractional.flat(),b.fractional.flat()) || a.region-b.region);
  return {fractional:triangles.map(t=>t.fractional),positions:triangles.map(t=>t.positions),
    normals:triangles.map(t=>[t.normal.slice(),t.normal.slice(),t.normal.slice()]),regions:triangles.map(t=>t.region)};
}

/** Exposed for shared simplex vectors, using exactly the same kernel as periodic extraction. */
export function extractTetrahedron(field: TetrahedronField): SurfaceMesh {
  validate(field,4);
  if (field.fractional.length!==4 || field.fractional.some(p=>p.length!==3 || p.some(x=>!Number.isFinite(x)))) throw Error("four finite fractional positions required");
  return mesh(tetraTriangles(field));
}

export function extractSurface(field: SurfaceField): SurfaceMesh {
  const shape=Array.from(field.shape);
  if (shape.length!==3 || shape.some(n=>!Number.isSafeInteger(n) || n<1) || !Number.isSafeInteger(shape.reduce((a,b)=>a*b,1))) throw Error("three positive integer grid dimensions required");
  validate(field,shape.reduce((a,b)=>a*b,1));
  const triangles:Triangle[]=[];
  for (let x=0;x<shape[0];x++) for (let y=0;y<shape[1];y++) for (let z=0;z<shape[2];z++) for (const axes of AXES) {
    const a=[x,y,z], b=a.slice(), c=a.slice(); b[axes[0]]++;c[axes[0]]++;c[axes[1]]++;
    const corners=[a,b,c,a.map(q=>q+1)];
    const indices=corners.map(p=>(p[0]%shape[0]*shape[1]+p[1]%shape[1])*shape[2]+p[2]%shape[2]);
    triangles.push(...tetraTriangles({cell:field.cell,level:field.level,
      fractional:corners.map(p=>p.map((q,i)=>(q+.5)/shape[i])), values:indices.map(i=>field.values[i]),
      labels:field.labels && indices.map(i=>field.labels![i]), strengths:field.strengths && indices.map(i=>field.strengths![i])}));
  }
  return mesh(triangles);
}
