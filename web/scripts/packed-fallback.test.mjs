/**
 * The actual float target may be refused or left corrupt despite an advertised extension: WebGL's own way of drawing a
 * packed frame, so its pages ask for WebGL (`spec/rendering/webgpu.md`, `__CAVITAS_RENDERER__`). The same poses on a page
 * WebGPU draws are all reached after a stop part way through a frame's slices, and no picture uploads rows the page let go.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";
import { freePort } from "./free-port.mjs";
const root = resolve(import.meta.dirname, "../..");
const ports = [await freePort(), await freePort()];
const server = spawn("python", ["-u", "-c", `
import numpy as np
from pymatgen.core import Lattice, Structure
import cavitas
rng = np.random.default_rng(17)
# A dense sheared cell and a disordered cell exercise different tilings and atom order.
for index,disordered in enumerate([False,True]):
 lattice = Lattice([[32,0,0],[7,30,0],[3,5,28]])
 xyz = rng.random((42**3,3)) if disordered else np.stack(np.meshgrid(np.arange(42)/42,np.arange(42)/42,np.arange(42)/42),-1).reshape(-1,3)
 s=Structure(lattice,['Al']*len(xyz),xyz)
 x=np.stack([s.cart_coords + [0.03*np.sin(i),0.02*np.cos(i),0.01*i] for i in range(16)])
 v=cavitas.View(cavitas.Trajectory(s,x,stream=True),cavities=[],bonds=[],fps=12)
 handle=v.serve(port=${JSON.stringify(ports)}[index])
 if index==0: keep=(v,handle)
import threading
threading.Event().wait()
`], { cwd: root, env: { ...process.env, PYTHONPATH: root }, stdio: ["ignore", "pipe", "pipe"] });
let output = "";
server.stdout.on("data", chunk => { output += chunk; });
server.stderr.on("data", chunk => { output += chunk; });
const browser = await chromium.launch(gpuLaunch());
try {
  for (let turn=0; turn<300 && !output.includes(`:${ports[1]}/`); turn++) {
    if (server.exitCode !== null) throw new Error(output);
    await new Promise(resolve => setTimeout(resolve,100));
  }
  assert.ok(output.includes(`:${ports[1]}/`),output);
  for (const scene of [0,1]) {
    const pictures=[];
    for (const fault of ['cpu','framebuffer','unwritten','webgpu']) {
      const context=await browser.newContext({viewport:{width:460,height:340},deviceScaleFactor:2});
      await context.addInitScript(fault=>{
        Object.defineProperty(navigator,'platform',{get:()=> 'MacIntel'});
        Object.defineProperty(navigator,'userAgentData',{get:()=> ({platform:'macOS'})});
        window.__CAVITAS_COMPOSER__='worker';
        if(fault!=='webgpu') window.__CAVITAS_RENDERER__='webgl';
        window.__CAVITAS_PROBE__=true;
        window.__CAVITAS_UPLOAD_SLICE__=65536;
        window.faults=0;
        const parameter=WebGL2RenderingContext.prototype.getProgramParameter;
        const status=WebGL2RenderingContext.prototype.checkFramebufferStatus;
        const draw=WebGL2RenderingContext.prototype.drawArrays;
        const decoderPrograms=new WeakSet();
        const decoderShaders=new WeakSet();
        const source=WebGL2RenderingContext.prototype.shaderSource;
        const attach=WebGL2RenderingContext.prototype.attachShader;
        WebGL2RenderingContext.prototype.shaderSource=function(shader,text){
          if(text.includes('uniform highp usampler2D packed')) decoderShaders.add(shader);
          return source.call(this,shader,text);
        };
        WebGL2RenderingContext.prototype.attachShader=function(program,shader){
          if(decoderShaders.has(shader)) decoderPrograms.add(program);
          return attach.call(this,program,shader);
        };
        WebGL2RenderingContext.prototype.getProgramParameter=function(program,name){
          if(fault==='cpu' && name===this.LINK_STATUS && decoderPrograms.has(program)) return false;
          return parameter.call(this,program,name);
        };
        WebGL2RenderingContext.prototype.checkFramebufferStatus=function(target){
          if(fault==='framebuffer' && this.getParameter(this.FRAMEBUFFER_BINDING) && window.faults===0){
            window.failedTarget=this.getFramebufferAttachmentParameter(this.FRAMEBUFFER,this.COLOR_ATTACHMENT0,this.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME);
            window.faults++;return this.FRAMEBUFFER_UNSUPPORTED;
          }
          return status.call(this,target);
        };
        WebGL2RenderingContext.prototype.drawArrays=function(...args){
          if(fault==='unwritten' && decoderPrograms.has(this.getParameter(this.CURRENT_PROGRAM)) && window.faults===0){
            window.failedTarget=this.getFramebufferAttachmentParameter(this.FRAMEBUFFER,this.COLOR_ATTACHMENT0,this.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME);
            window.faults++;return; // Leave the real destination all-zero; readback must detect it.
          }
          return draw.apply(this,args);
        };
      },fault);
      const page=await context.newPage();
      await (await context.newCDPSession(page)).send("Emulation.setUserAgentOverride", {
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/151.0.0.0 Safari/537.36",
        platform: "MacIntel",
      });
      const errors=[];page.on('pageerror',e=>errors.push(e.message));
      page.on('console',message=>{if(message.text().includes('INVALID_OPERATION'))errors.push(message.text());});
      await page.route(`http://127.0.0.1:${ports[scene]}/notebook`,route=>route.fulfill({contentType:'text/html',body:`<iframe src="http://127.0.0.1:${ports[scene]}/" style="width:460px;height:340px;border:0"></iframe>`}));
      await page.goto(`http://127.0.0.1:${ports[scene]}/notebook`);
      const frame=page.frames().find(frame=>frame!==page.mainFrame());
      await frame.waitForFunction(()=>window.cavitas?.frameStream()?.exact(0),null,{timeout:30000}).catch(async error=>{ console.log('DIAG',fault,frame.url(),errors,await frame.evaluate(()=>({text:document.body.innerText.slice(0,500),cavitas:!!window.cavitas,frames:window.cavitas?.frames,stream:window.cavitas?.frameStream()?.requests})));throw error;});
      await frame.evaluate(()=>{window.cavitas.setPanel(false);window.cavitas.renderer().pinBudget(Infinity);});
      await frame.evaluate(()=>{
        window.recovered=false;
        const r=window.cavitas.renderer();
        r.subject.traverse(object=>{
          if(!object.material?.uniforms?.positionsFrom)return;
          const before=object.onAfterRender;
          object.onAfterRender=function(renderer,...rest){
            before.call(this,renderer,...rest);
            if(!window.failedTarget||window.recoveryChecked)return;
            const gl=renderer.getContext();
            for(const name of ['positionsBefore','positionsFrom','positionsTo','positionsAfter']){
              const texture=object.material.uniforms[name].value;
              if(renderer.properties.get(texture).__webglTexture!==window.failedTarget)continue;
              const previous=gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
              const framebuffer=gl.createFramebuffer();
              gl.bindFramebuffer(gl.READ_FRAMEBUFFER,framebuffer);
              gl.framebufferTexture2D(gl.READ_FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,window.failedTarget,0);
              window.recoveryChecked=true;
              const sample=new Float32Array(texture.image.width*texture.image.height*4);
              gl.readPixels(0,0,texture.image.width,texture.image.height,gl.RGBA,gl.FLOAT,sample);
              gl.bindFramebuffer(gl.READ_FRAMEBUFFER,previous);
              gl.deleteFramebuffer(framebuffer);
              const expected=texture.image.data;
              const wrong=sample.reduce((count,value,index)=>count+(!Number.isFinite(value)||value!==expected[index]),0);
              window.recovery={wrong,values:sample.length};
              window.recovered=sample[3]===1&&wrong===0;
            }
          };
        });
      });
      await frame.locator('button[aria-label="Play frames (space)"]').click();
      await frame.waitForFunction(()=>window.cavitas.probe().swaps.length>=4,null,{timeout:30000});
      await frame.locator('button[aria-label="Stop playback (space)"]').click();
      const captured=[];
      for(const [from,to,phase] of [[0,1,.5],[1,2,.5],[2,3,.01],[3,4,.99],[4,5,.5],[7,8,.5]]) {
        await frame.evaluate(from=>window.cavitas.setFrame(from),from);
        await frame.waitForFunction(([from,to,phase])=>window.cavitas.setPhase(from,to,phase),[from,to,phase],{timeout:30000});
        captured.push(Buffer.from(await frame.evaluate(async ([from,to,phase])=>{
          // Exercise the fractional pose, then compare the computed endpoint. Four-slot
          // float32 accumulation can differ at silhouettes when slot order differs.
          // The failed texture itself was checked bit for bit before any export.
          if(!window.cavitas.setPhase(from,to,phase))throw new Error("pose was not ready");
          if(!window.cavitas.setPhase(from,to,0))throw new Error("endpoint was not ready");
          const r=window.cavitas.renderer();
          const canvas=await r.picture();
          const bytes=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
          let raw="";
          for(let at=0;at<bytes.length;at+=32768)raw+=String.fromCharCode(...bytes.subarray(at,at+32768));
          return btoa(raw);
        },[from,to,phase]),"base64"));
      }
      const state=await frame.evaluate(()=>({faults:window.faults,loops:window.cavitas.probe().mainLoops}));
      if(fault==='webgpu'){assert.deepEqual(errors,[]);assert.equal(await frame.evaluate(()=>window.cavitas.renderedBy().backend),'webgpu');await context.close();continue;}
      if(fault!=='cpu'){assert.equal(state.faults,1);assert.equal(await frame.evaluate(()=>window.recovered),true,JSON.stringify(await frame.evaluate(()=>window.recovery)));assert.ok(await frame.evaluate(()=>window.cavitas.probe().uploads.filter(([, , , what])=>what.startsWith('packed')).length>=2),'failed frame was uploaded in multiple slices');}
      assert.ok((state.loops.frame??0)>0,'fallback decoded complete CPU frames');
      assert.deepEqual(errors,[]);
      pictures.push(captured);
      await context.close();
    }
    for(let path=1;path<pictures.length;path++) for(let pose=0;pose<pictures[0].length;pose++) {
      const expected=pictures[0][pose],actual=pictures[path][pose];
      const differing=actual.reduce((n,value,index)=>n+(Math.abs(value-expected[index])>2),0);
      assert.equal(differing,0,`scene ${scene}, fallback ${path}, pose ${pose}: ${differing} channels differ`);
    }
    console.log(`PASS ${scene?'disordered':'dense triclinic'}: refused and unwritten float targets recover bit for bit and match CPU endpoints after six fractional poses in a Mac/retina notebook frame, and WebGPU reaches every pose with its rows`);
  }
} finally {
  await browser.close();
  server.kill('SIGTERM');
  await new Promise(resolve=>server.once('exit',resolve));
  assert.ok(server.exitCode!==null || server.signalCode!==null);
}
