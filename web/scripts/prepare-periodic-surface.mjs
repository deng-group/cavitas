/** Synthetic periodic tube for the analytic no-background seam oracle. No scientific search is replaced. */
import {readFileSync,writeFileSync} from 'node:fs';
import {Matrix3} from 'three';
const [input,output]=process.argv.slice(2);
if(!output)throw Error('node web/scripts/prepare-periodic-surface.mjs <real document.json> <fixture.json>');
const doc=JSON.parse(readFileSync(input,'utf8')),shape=[24,24,16],data=Buffer.alloc(shape.reduce((a,b)=>a*b));
for(let x=0;x<shape[0];x++)for(let y=0;y<shape[1];y++)for(let z=0;z<shape[2];z++){
 const delta=Math.abs((x+.5)/shape[0]-.07),dx=Math.min(delta,1-delta),dy=(y+.5)/shape[1]-.5;
 data[(x*shape[1]+y)*shape[2]+z]=dx*dx+dy*dy<.22**2?1:0;
}
if(process.argv.includes('--acute')){
 const matrix=[[11.4477,0,0],[10.5,2.5,0],[.4,.3,11.4477]],inverse=new Matrix3().set(...matrix.flat()).invert().elements;
 const lengths=matrix.map(row=>Math.hypot(...row));
 const angle=(a,b)=>Math.acos(matrix[a].reduce((s,x,i)=>s+x*matrix[b][i],0)/(lengths[a]*lengths[b]))*180/Math.PI;
 doc.lattice={...doc.lattice,matrix,inverse:[0,1,2].map(r=>[0,1,2].map(c=>inverse[c*3+r])),lengths,angles:[angle(1,2),angle(0,2),angle(0,1)],volume:Math.abs(new Matrix3().set(...matrix.flat()).determinant())};
}
doc.title='Periodic tube crossing a cell face';
doc.cavityRegions={...doc.cavityRegions,regions:doc.cavityRegions.regions.slice(0,1),grid:{dtype:'u8',shape:[data.length],grid:shape,chunks:[data.toString('base64')]}};
writeFileSync(output,JSON.stringify(doc));
