/** Independent reference triangle rasterization against the production density hit producer. */
import { ShaderMaterial, Matrix3, Matrix4, OrthographicCamera, PerspectiveCamera, Vector3 } from "three";
import { tetrahedron } from "../src/viewer/periodic-tetra";
import { densityRect } from "../src/viewer/gpu/density-rect";
import { densityRanges } from "../src/viewer/gpu/density-ranges";
import { SurfaceEngine } from "../src/viewer/gpu/surface-engine";
import { DENSITY_PRODUCER } from "../src/viewer/gpu/shader-density";
import { extractSurface } from "../src/engine/field-surface/reference";
import { blockFloats } from "../src/document/codec";
import type { VolumeDocument } from "../src/types";

const width = 96, height = 80;
const cross = (a: number[], b: number[]) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const dot = (a: number[], b: number[]) => a.reduce((sum, x, i) => sum + x*b[i], 0);
const sub = (a: number[], b: number[]) => a.map((x,i) => x-b[i]);
const cartesian = (p: number[], cell: number[][]) => [0,1,2].map(a => p.reduce((s,x,i) => s+x*cell[i][a],0));

function referenceDepth(triangles: number[][][], cell: number[][], origin: number[], shape: number[], camera: OrthographicCamera | PerspectiveCamera) {
  const depths = new Float64Array(width*height).fill(Infinity);
  const crossings: number[][] = Array.from({length:width*height},()=>[]);
  const views = new Float64Array(width*height*6);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const ndc=new Vector3(2*(x+.5)/width-1,1-2*(y+.5)/height,-1);
    const start=ndc.clone().unproject(camera);
    const end=ndc.clone().setZ(1).unproject(camera);
    const direction=end.sub(start).normalize();
    views.set([...start.toArray(),...direction.toArray()],6*(y*width+x));
  }
  for(const triangle of triangles) for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)for(let k=-1;k<=1;k++){
    const fractional=triangle.map(p => p.map((v,a)=>v+origin[a]-.5/shape[a]+[i,j,k][a]));
    if([0,1,2].some(a => fractional.every(p=>p[a]<0)||fractional.every(p=>p[a]>1)))continue;
    const positions=fractional.map(p=>cartesian(p,cell));
    const projected=positions.map(p=>new Vector3(...p).project(camera));
    const xs=projected.map(p=>(p.x+1)*width/2),ys=projected.map(p=>(1-p.y)*height/2);
    const left=Math.max(0,Math.floor(Math.min(...xs))),right=Math.min(width-1,Math.ceil(Math.max(...xs)));
    const top=Math.max(0,Math.floor(Math.min(...ys))),bottom=Math.min(height-1,Math.ceil(Math.max(...ys)));
    const e1=sub(positions[1],positions[0]),e2=sub(positions[2],positions[0]);
    for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++){
      const pixel=y*width+x, ray=Array.from(views.subarray(pixel*6,pixel*6+6));
      const o=ray.slice(0,3),d=ray.slice(3),h=cross(d,e2),det=dot(e1,h);
      if(Math.abs(det)<1e-12)continue;
      const s=sub(o,positions[0]),u=dot(s,h)/det;
      const q=cross(s,e1),v=dot(d,q)/det;
      if(u< -1e-9||v< -1e-9||u+v>1+1e-9)continue;
      const t=dot(e2,q)/det;if(t<0)continue;
      const f=fractional[0].map((a,axis)=>a+u*(fractional[1][axis]-a)+v*(fractional[2][axis]-a));
      if(f.some(a=>a< -1e-7||a>1+1e-7))continue;
      const hit=new Vector3(...o.map((a,axis)=>a+t*d[axis])).applyMatrix4(camera.matrixWorldInverse);
      depths[pixel]=Math.min(depths[pixel],-hit.z);crossings[pixel].push(-hit.z);
    }
  }
  return {depths,crossings:crossings.map(list=>list.sort((a,b)=>a-b).filter((v,i,all)=>i===0||v-all[i-1]>1e-5))};
}

async function checkDensity(records: Record<string, VolumeDocument>) {
  const adapter=await navigator.gpu.requestAdapter();if(!adapter)throw Error("no GPU");
  const device=await adapter.requestDevice(), errors: string[]=[];
  device.addEventListener("uncapturederror", e=>errors.push(e.error.message));
  const textures: GPUTexture[]=[];
  const create=device.createTexture.bind(device);
  device.createTexture=desc=>{const t=create({...desc,usage:desc.usage|GPUTextureUsage.COPY_SRC});textures.push(t);return t;};
  const engine=new SurfaceEngine(device);
  const layout=device.createBindGroupLayout({entries:[
    {binding:0,visibility:3,buffer:{}},{binding:1,visibility:3,buffer:{hasDynamicOffset:true}},{binding:2,visibility:2,buffer:{}},
    {binding:3,visibility:2,texture:{viewDimension:"3d",sampleType:"unfilterable-float"}},
    {binding:4,visibility:2,texture:{sampleType:"unfilterable-float"}},
    ...[5,6].map(binding=>({binding,visibility:2,texture:{viewDimension:"3d" as const,sampleType:"unfilterable-float" as const}})),
    {binding:7,visibility:2,buffer:{type:"storage"}},
  ]});
  // Diagnostic-only storage taps every crossing of the unmodified production traversal.
  const anchor="if(hit.distance==0.0){hit.distance=-view.z;hit.normal=n;}";
  if(!DENSITY_PRODUCER.includes(anchor))throw Error("Density oracle crossing tap missing");
  const code=DENSITY_PRODUCER.replace("let light=", "var oracleCount=0u;let light=").replace(anchor,anchor+`
    oracleCount++;let base=(u32(position.y)*${width}u+u32(position.x))*256u;
    if(oracleCount<256u){oracleDepth[base+oracleCount]=-view.z;}oracleDepth[base]=f32(oracleCount);`)
    + "\n@group(0) @binding(7) var<storage,read_write> oracleDepth:array<f32>;";
  const program={code,layout,labels:false};
  const crossingBuffer=device.createBuffer({size:width*height*256*4,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST});
  const crossingRead=device.createBuffer({size:crossingBuffer.size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
  const buffer=(size:number)=>device.createBuffer({size,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
  const frame=buffer(256),group=buffer(256),uniform=buffer(512);
  const opaque=engine.target({},width,height,["r32float"],"oracle opaque");
  const command=device.createCommandEncoder();
  command.beginRenderPass({colorAttachments:opaque.attachments.map(a=>({...a,clearValue:[1,0,0,0]}))}).end();
  device.queue.submit([command.finish()]);
  const layer=engine.layer({},width,height,false);const depthTexture=textures.at(-1)!;
  const read=device.createBuffer({size:128*128*4,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
  const rows=[];
  for(const [name,record] of Object.entries(records)){
    const shape=record.grid!,values=Float32Array.from(blockFloats(record.field!)),cell=record.cell;
    const field=engine.field({key:record,data:values,format:"r32float",size:[shape[2],shape[1],shape[0]],volume:true,extrema:"none",version:0,name:"oracle density"});
    const ranges=densityRanges(record);
    const resident=(key:object,data:Float32Array<ArrayBuffer>,s:readonly number[])=>engine.field({key,data,format:"rg32float",size:[s[2],s[1],s[0]],volume:true,extrema:"none",version:0,name:"oracle ranges"});
    const voxels=resident(ranges.voxelKey,ranges.voxels,shape),bricks=resident(ranges.brickKey,ranges.bricks,ranges.size);
    const frac=new Matrix4().setFromMatrix3(new Matrix3().set(...cell.flat() as [number,number,number,number,number,number,number,number,number]).transpose().invert());
    const bind=engine.bind({},layout,[{binding:0,resource:{buffer:frame}},{binding:1,resource:{buffer:group,size:256}},{binding:2,resource:{buffer:uniform}},
      {binding:3,resource:field.view},{binding:4,resource:opaque.views[0]},{binding:5,resource:voxels.view},{binding:6,resource:bricks.view},{binding:7,resource:{buffer:crossingBuffer}}]);
    for(const surface of record.surfaces!){
      const mesh=extractSurface({values,shape,cell,level:surface.value});
      for(let round=0;round<5;round++)for(let pose=0;pose<5;pose++){
        const camera=pose%2?new PerspectiveCamera(35,width/height,.1,100):new OrthographicCamera(-6,6,5,-5,.1,100);
        const centre=new Vector3(...cartesian([.5,.5,.5],cell));
        const direction=new Vector3(Math.sin(pose*1.2+.03*round),Math.cos(pose*.7),1.5).normalize();
        camera.position.copy(centre).addScaledVector(direction,22);camera.lookAt(centre);camera.updateMatrixWorld();
        const f=new Float32Array(64);f.set(camera.projectionMatrix.elements);f.set([2/width,2/height,width,height,0,0,width,height],16);
        device.queue.writeBuffer(frame,0,f);const g=new Float32Array(64);g.set(camera.matrixWorldInverse.elements);device.queue.writeBuffer(group,0,g);
        const material=new ShaderMaterial();
        material.userData.density={place:{record:{...record,surfaces:[surface]},lattice:{matrix:cell,inverse:[0,1,2].map(a=>[0,1,2].map(b=>frac.elements[a*4+b]))},origin:[0,0,0],cells:[{offset:[0,0,0],opacity:1}],plane:null},mode:"surface",style:{color:"red",opacity:.35,dot:1}};
        const crop=densityRect([{kind:"density",material,modelView:camera.matrixWorldInverse} as never],{projection:camera.projectionMatrix,width,height} as never);
        material.dispose();
        const data=new Float32Array(128);data.set(camera.matrixWorld.elements);data.set(frac.elements,16);
        data.set(new Matrix4().multiplyMatrices(frac,camera.matrixWorld).transpose().elements,32);data.set(shape,48);data[51]=surface.value;
        data.set(record.origin??[0,0,0],52);data[59]=.35;data.set([1,1,1],72);data.set(crop,76);data.set([.8,.1,.3],64);device.queue.writeBuffer(uniform,0,data);
        const encoder=device.createCommandEncoder();encoder.clearBuffer(crossingBuffer);engine.build(encoder,program,layer,bind,0,Math.max(1,crop[2]),Math.max(1,crop[3]));
        encoder.copyTextureToBuffer({texture:depthTexture},{buffer:read,bytesPerRow:512},[128,128]);encoder.copyBufferToBuffer(crossingBuffer,0,crossingRead,0,crossingBuffer.size);device.queue.submit([encoder.finish()]);
        await crossingRead.mapAsync(GPUMapMode.READ);const allDepths=new Float32Array(crossingRead.getMappedRange());
        await read.mapAsync(GPUMapMode.READ);const actual=new Float32Array(read.getMappedRange());
        const reference=referenceDepth(mesh.fractional,cell,record.origin??[0,0,0],shape,camera);
        const expected=reference.depths;
        let compared=0,missing=0,extra=0,worst=0,deepCompared=0,deepMissing=0,deepExtra=0,deepWorst=0;let worstPixel: unknown=null;let deepMismatch: unknown=null;
        for(let y=0;y<height;y++)for(let x=0;x<width;x++){
          const index=y*width+x,e=expected[index];
          const inside=x>=crop[0]&&y>=crop[1]&&x<crop[0]+crop[2]&&y<crop[1]+crop[3];
          const local=(y-crop[1])*width+x-crop[0];
          const a=inside?actual[(y-crop[1])*128+x-crop[0]]:0;
          const list=reference.crossings[index],count=inside?allDepths[local*256]:0;
          if(count>=256)throw Error("Crossing oracle capacity exceeded");
          if(count!==list.length&&!deepMismatch)deepMismatch={x,y,expected:list,actual:Array.from(allDepths.subarray(local*256+1,local*256+1+count))};
          deepMissing+=Math.max(0,list.length-count);deepExtra+=Math.max(0,count-list.length);
          for(let k=0;k<Math.min(count,list.length);k++){deepCompared++;deepWorst=Math.max(deepWorst,Math.abs(list[k]-allDepths[local*256+1+k]));}
          if(Number.isFinite(e)){if(!a)missing++;else{compared++;if(Math.abs(e-a)>worst){worst=Math.abs(e-a);const pAt=(distance:number)=>{
 const ndc=new Vector3(2*(x+.5)/width-1,1-2*(y+.5)/height,-1).unproject(camera).applyMatrix4(camera.matrixWorldInverse);
 const view=camera instanceof OrthographicCamera?new Vector3(ndc.x,ndc.y,-distance):new Vector3(ndc.x*distance/-ndc.z,ndc.y*distance/-ndc.z,-distance);
 const f=view.applyMatrix4(camera.matrixWorld).applyMatrix4(frac).toArray();
 const q=f.map((v,a)=>v-(record.origin?.[a]??0)+.5/shape[a]);const simplex=tetrahedron(q,shape);
 const value=simplex.corners.reduce((sum,p,k)=>sum+simplex.weights[k]*values[(p[0]*shape[1]+p[1])*shape[2]+p[2]],0);
 return {f,value,relative:value/surface.value};
 };worstPixel={x,y,expected:e,actual:a,expectedPoint:pAt(e),actualPoint:pAt(a)};}}}
          else if(a)extra++;
        }
        read.unmap();crossingRead.unmap();rows.push({name,level:surface.fraction,round,pose,compared,missing,extra,worst,worstPixel,deepCompared,deepMissing,deepExtra,deepWorst,deepMismatch,crop});
        // Float32 camera matrices perturb nearly tangent crossings along a ray. At this fixture's
        // 12 Å span, 1e-3 Å is below 1% of a pixel and bounds that conditioning on front and far sides.
        if(missing||extra||worst>1e-3||deepMissing||deepExtra||deepWorst>1e-3)throw Error(JSON.stringify(rows.at(-1)));
      }
    }
  }
  await device.queue.onSubmittedWorkDone();if(errors.length)throw Error(errors.join("\n"));
  engine.dispose();frame.destroy();group.destroy();uniform.destroy();read.destroy();crossingBuffer.destroy();crossingRead.destroy();device.destroy();
  return rows;
}
Object.assign(window,{checkDensity});
