import { afterEach,describe,expect,it,vi } from "vitest";
import { tetrahedron } from "../src/viewer/periodic-tetra";
import { fieldOf,RegionStage } from "../src/viewer/gl/region-layer";
import { regionDomain } from "../src/viewer/gl/region-domain";
import type { RegionVolume } from "../src/viewer/gl/region-types";
afterEach(()=>vi.unstubAllGlobals());
const shape=[7,6,5], index=(p:number[]) => (p[0]*shape[1]+p[1])*shape[2]+p[2];
const labels=Uint8Array.from({length:210},(_,i)=>i%5<2&&(Math.floor(i/30)===0||Math.floor(i/30)===6)?1:0);
const grid=(a:Uint8Array)=>({dtype:"u8",shape:[a.length],chunks:[btoa(String.fromCharCode(...a))],grid:shape}) as never;
function sample(f:number[],values:Uint8Array) {
 const t=tetrahedron(f,shape);return t.weights.reduce((s,w,i)=>s+w*values[index(t.corners[i])],0);
}
describe("periodic triangular surface",()=>{
 it("keeps meshes and opacity storage across frame restyles and outline-colour changes",()=>{
  vi.stubGlobal("requestAnimationFrame",()=>1);vi.stubGlobal("cancelAnimationFrame",()=>undefined);
  const volume:RegionVolume={matrix:[[3,0,0],[0,3,0],[0,0,3]],frames:[{grid:grid(labels),colors:["#336699"]}],cells:[{offset:[0,0,0],opacity:1}],outline:{edges:true,width:2,color:null,opacity:1}};
  const stage=new RegionStage(()=>{});stage.show(volume,{},0);
  const first=stage.meshes().filter(m=>m.material.userData.region),texture=first[0].material.uniforms.regionOpacity.value;
  stage.show({...volume,frames:[{...volume.frames[0]!,colors:["#ff0000"]}],cells:[{offset:[0,0,0],opacity:1}],outline:{...volume.outline!,color:"#112233"}},{},0);
  const after=stage.meshes().filter(m=>m.material.userData.region);
  expect(after[0]).toBe(first[0]);expect(after[1]).toBe(first[1]);
  expect(after[0].material.uniforms.regionOpacity.value).toBe(texture);
  expect(after[0].material.userData.regionOutline.color).toBe("#112233");stage.dispose();
 });
 it("bounds a march step by plane spacing in an acute triclinic cell",()=>{
  vi.stubGlobal("requestAnimationFrame",()=>1);vi.stubGlobal("cancelAnimationFrame",()=>undefined);
  const matrix=[[3,0,0],[2.9,.3,0],[0,0,3]],draw=new RegionStage(()=>{});
  draw.show({matrix,frames:[{grid:grid(labels),colors:["#336699"]}],cells:[{offset:[0,0,0],opacity:1}]},{},0);
  const mesh=draw.meshes().find(m=>m.material.userData.region)!;
  const reciprocal=mesh.material.uniforms.toFrac.value.elements,step=mesh.material.uniforms.regionStep.value;
  for(let axis=0;axis<3;axis++)expect(step*shape[axis]*Math.hypot(reciprocal[axis],reciprocal[axis+3],reciprocal[axis+6])).toBeLessThanOrEqual(.5+1e-12);
  expect(step).toBeLessThan(.03);draw.dispose();
 });
 it("crops a moved window without translating the periodic field",()=>{
  const matrix=[[3,0,0],[.7,2.8,0],[-.4,.5,2.6]],origin=[.5,-.25,.125];
  const domain=regionDomain(matrix,[{offset:[0,0,0],opacity:1},{offset:[3,0,0],opacity:.4}],origin);
  expect(domain.low).toEqual(origin);expect(domain.high).toEqual([2.5,.75,1.125]);expect(domain.shape).toEqual([2,1,1]);
  expect([...domain.texture.image.data]).toEqual([1,Math.fround(.4)]);domain.texture.dispose();
 });
 it("is identical at all faces, edges and corners and after arbitrary lattice translations",()=>{
  const values=Uint8Array.from({length:210},(_,i)=>(i*71)%253);
  for(const f of [[0,.27,.63],[1,.27,.63],[0,0,.63],[0,0,0],[-.0001,.5,.7],[.21,.43,.67]])
   for(const shift of [[1,0,0],[0,-2,0],[0,0,3],[-1,2,-3]])
    expect(sample(f.map((x,a)=>x+shift[a]),values)).toBeCloseTo(sample(f,values),10);
 });
 it("uses nonnegative barycentric weights for all six tetrahedra, agrees across their shared faces",()=>{
  const permutations=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
  const plane=Uint8Array.from({length:210},(_,i)=>3*Math.floor(i/30)+2*(Math.floor(i/5)%6)+i%5);
  for(const axes of permutations){
   const w=[.2,.4,.7],f=[0,0,0];axes.forEach((a,i)=>f[a]=(2.5+w[i])/shape[a]);
   const t=tetrahedron(f,shape);
   expect(t.weights.reduce((a,b)=>a+b)).toBeCloseTo(1);expect(Math.min(...t.weights)).toBeGreaterThanOrEqual(0);
   // A linear scalar has the same value through every tetrahedron of an interior cube.
   const values=Uint8Array.from({length:210},(_,i)=>3*Math.floor(i/30)+2*(Math.floor(i/5)%6)+i%5);
   expect(sample(f,values)).toBeCloseTo(f.reduce((s,x,a)=>s+[3,2,1][a]*(x*shape[a]-.5),0),10);
  }
  const at=[2.8/7,2.8/6,2.7/5];
  expect(Math.abs(sample(at.map((x,a)=>x+(a===0?1e-9:0)),plane)-sample(at.map((x,a)=>x-(a===0?1e-9:0)),plane))).toBeLessThan(1e-5);
 });
 it("propagates labels and smooths across each cell face with translation-invariant results",()=>{
  const field=fieldOf(grid(labels));
  for(let axis=0;axis<3;axis++){
   const shifted=new Uint8Array(labels.length);
   for(let x=0;x<7;x++)for(let y=0;y<6;y++)for(let z=0;z<5;z++){
    const p=[x,y,z],q=p.slice();q[axis]=(q[axis]+1)%shape[axis];shifted[index(q)]=labels[index(p)];
   }
   const moved=fieldOf(grid(shifted));
   for(let x=0;x<7;x++)for(let y=0;y<6;y++)for(let z=0;z<5;z++){
    const p=[x,y,z],q=p.slice();q[axis]=(q[axis]+1)%shape[axis];
    expect([...moved.slice(4*index(q),4*index(q)+4)]).toEqual([...field.slice(4*index(p),4*index(p)+4)]);
   }
  }
  for(let at=0;at<field.length;at+=4)if(!field[at+1])expect(field[at]).toBe(0);
 });
 it("crops the displayed triclinic block once, with no internal cell caps",()=>{
  const matrix=[[3,0,0],[.7,2.8,0],[-.4,.5,2.6]];
  const cells=[{offset:[0,0,0],opacity:1},{offset:[3,0,0],opacity:.4}];
  const domain=regionDomain(matrix,cells);
  expect(domain.low).toEqual([0,0,0]);expect(domain.high).toEqual([2,1,1]);expect(domain.holes).toBe(false);
  expect([...domain.texture.image.data]).toEqual([1,Math.fround(.4)]);domain.texture.dispose();
  const volume={matrix,cells,frames:[{grid:grid(labels),colors:["#336699"],opacities:[.6]}],outline:{edges:true,width:2,color:null,opacity:1}} as RegionVolume;
  vi.stubGlobal("requestAnimationFrame",()=>1);vi.stubGlobal("cancelAnimationFrame",()=>undefined);
  const draw=new RegionStage(()=>{});draw.show(volume,{},0);
  const meshes=draw.meshes().filter(m=>m.material.userData.region);
  expect(meshes).toHaveLength(2);expect(meshes.filter(m=>m.layers.mask===8)).toHaveLength(1);
  const box=meshes[0].geometry;expect(box.attributes.position.count).toBe(36);
  box.computeBoundingBox();expect(box.boundingBox!.max.x).toBeGreaterThan(6);
  draw.dispose();
 });
});
