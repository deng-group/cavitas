/** Real inputs use the existing fixture recipes; no replacement scientific preparation. */
import { gzipSync } from "node:zlib";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { extractSurface, type SurfaceField } from "../src/engine/field-surface/reference";
import { fieldOf, fieldShape } from "../src/viewer/gl/region-fields";
import { tetrahedron } from "../src/viewer/periodic-tetra";
import type { RegionGridDocument } from "../src/types";
import { periodicEdges } from "./field-surface-topology";

const root=process.env.FIELD_SURFACE_DOCUMENTS;
const prepared=process.env.FIELD_SURFACE_PREPARED;
function preparedField(grid:RegionGridDocument,cell:number[][]):SurfaceField {
  const rgba=fieldOf(grid), count=rgba.length/4;
  return {shape:fieldShape(grid),cell,level:.5,
    values:Array.from({length:count},(_,i)=>rgba[4*i]/255),
    labels:Array.from({length:count},(_,i)=>rgba[4*i+1]),
    strengths:Array.from({length:count},(_,i)=>rgba[4*i+2]/255)};
}
function sample(field:SurfaceField,f:number[]) {
  // The march's own tetrahedron selector and barycentric interpolant.
  const t=tetrahedron(f,field.shape), shape=field.shape;
  const indices=t.corners.map(p=>(p[0]*shape[1]+p[1])*shape[2]+p[2]);
  const scalar=t.weights.reduce((s,w,i)=>s+w*field.values[indices[i]],0);
  const scores=new Map<number,number>();
  for(let i=0;i<4;i++) {
    const id=field.labels![indices[i]];if(!id)continue;
    scores.set(id,(scores.get(id)??0)+t.weights[i]*Math.max(field.strengths![indices[i]],1/255));
  }
  return {scalar,scores};
}
function check(name:string,field:SurfaceField,save=false) {
  const start=performance.now(),mesh=extractSurface(field), elapsed=performance.now()-start;
  expect(mesh.regions.length,name).toBeGreaterThan(0);
  for(const [edge,incidence] of periodicEdges(mesh))expect(incidence,`${name} ${edge}`).toEqual([2,0]);
  let worst=0;
  for(let i=0;i<mesh.fractional.length;i++) {
    const triangle=mesh.fractional[i];
    for(const f of triangle)worst=Math.max(worst,Math.abs(sample(field,f).scalar-field.level));
    // Interior probes, not only a centroid: each categorical patch must be uniform.
    for(const weights of [[1/3,1/3,1/3],[.8,.1,.1],[.1,.8,.1],[.1,.1,.8]]){
      const f=[0,1,2].map(a=>triangle.reduce((s,p,j)=>s+weights[j]*p[a],0));
      const {scores}=sample(field,f),own=scores.get(mesh.regions[i])??0;
      expect(Math.max(0,...scores.values())-own,`${name} triangle ${i} vote`).toBeLessThan(2e-10);
    }
    const [a,b,c]=mesh.positions[i],ab=b.map((x,j)=>x-a[j]),ac=c.map((x,j)=>x-a[j]);
    const cross=[ab[1]*ac[2]-ab[2]*ac[1],ab[2]*ac[0]-ab[0]*ac[2],ab[0]*ac[1]-ab[1]*ac[0]];
    expect(cross.reduce((s,x,j)=>s+x*mesh.normals[i][0][j],0)).toBeGreaterThan(0);
  }
  expect(worst).toBeLessThan(2e-6);
  console.log(JSON.stringify({fixture:name,triangles:mesh.regions.length,scalarError:worst,extractionMs:elapsed}));
  if(save && prepared) {
    mkdirSync(prepared,{recursive:true});
    writeFileSync(resolve(prepared,`${name}.json`),JSON.stringify({...field,triangles:mesh.regions.length}));
    writeFileSync(resolve(prepared,`${name}.mesh.json.gz`),gzipSync(JSON.stringify(mesh)));
  }
}
const synthetic=(shape:number[],label:(p:number[])=>number)=>{
  const count=shape.reduce((a,b)=>a*b,1), values=Uint8Array.from({length:count},(_,i)=>label([Math.floor(i/(shape[1]*shape[2])),Math.floor(i/shape[2])%shape[1],i%shape[2]]));
  return {dtype:"u8",shape:[count],grid:shape,chunks:[Buffer.from(values).toString("base64")]} as RegionGridDocument;
};
describe("unstructured categorical fields",()=>{
  for(let seed=1;seed<=16;seed++)it(`periodic seed ${seed}`,()=>{
    let state=seed;
    const random=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state;};
    const shape=[3,4,2],count=24;
    const values=Array.from({length:count},()=>random()%256/255);
    const labels=Array.from({length:count},()=>random()%5);
    const strengths=Array.from({length:count},()=>random()%256/255);
    check(`unstructured-${seed}`,{shape,values,labels,strengths,level:.5,cell:[[3,0,0],[2.9,.3,0],[2.7,.2,seed%2?.4:-.4]]});
  });
});
describe("existing analytic region fixtures",()=>{
  it("periodic-surface label grid",()=>check("periodic-small",preparedField(synthetic([7,6,5],p=>p[2]%5<2&&(p[0]===0||p[0]===6)?1:0),[[3,0,0],[2.9,.3,0],[0,0,3]])));
  for(const acute of [false,true])it(`periodic tube ${acute?"acute":"orthogonal"}`,()=>{
    const grid=synthetic([24,24,16],([x,y])=>{
      const delta=Math.abs((x+.5)/24-.07),dx=Math.min(delta,1-delta),dy=(y+.5)/24-.5;return dx*dx+dy*dy<.22**2?1:0;
    });
    check(`tube-${acute}`,preparedField(grid,acute?[[11.4477,0,0],[10.5,2.5,0],[.4,.3,11.4477]]:[[3,0,0],[0,3,0],[0,0,3]]));
  });
});
describe.runIf(Boolean(root))("existing searched/moving/disordered region fixtures",()=>{
  for(const name of ["alf","moving","triclinic","disordered","sparse","periodic","acute"])it(name,()=>{
    const document=JSON.parse(readFileSync(resolve(root!,`${name}.json`),"utf8"));
    const regions=document.cavityRegions;
    const frames=document.frames?.cavityTrack?.regions??[regions];
    expect(frames.length).toBeGreaterThan(0);
    for(const [i,frame] of frames.entries()) {
      expect(frame?.grid,`${name} frame ${i}`).toBeTruthy();
      check(`${name}-${i}`,preparedField(frame.grid,document.lattice.matrix),true);
    }
  },600000);
});
