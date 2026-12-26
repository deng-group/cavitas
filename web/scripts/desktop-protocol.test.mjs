/** Linux check of the actual Rust handler: browser requests are fulfilled by its headless CLI. */
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { join, resolve, extname } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";
import { shellChecks } from "./desktop-shell-check.mjs";
import { featureChecks } from "./desktop-features-check.mjs";
const root=resolve(import.meta.dirname,"../..");
const temp=mkdtempSync(join(tmpdir(),"cavitas-desktop-"));
// Installed features are kept in a folder of the check's own; `features` or `shell` as an argument runs that check alone.
process.env.CAVITAS_FEATURES=join(temp,"features");
const only=process.argv[2];
// `CAVITAS_DESKTOP` names a binary built elsewhere.
const binary=process.env.CAVITAS_DESKTOP||join(root,"rust/target/debug/cavitas-desktop");
assert.ok(existsSync(binary),"Build the headless Rust binary before this check: cargo build -p cavitas-desktop");
assert.ok(existsSync(join(root,"web/packages/cavitas/dist/studio/index.js")),"Run pnpm build:packages before this check");
const native=spawn(binary,[],{stdio:["pipe","pipe","inherit"]});
const waiting=[];createInterface({input:native.stdout}).on("line",line=>{
  const next=waiting.shift();if(!next)return;try{const response=JSON.parse(line);if(response.error)next.reject(new Error(response.error));else next.resolve(response.ok);}catch(e){next.reject(e);}
});
native.on("exit",code=>{for(const next of waiting.splice(0))next.reject(new Error(`native handler exited ${code}`));});
const call=request=>new Promise((resolve,reject)=>{waiting.push({resolve,reject});native.stdin.write(`${JSON.stringify(request)}\n`);});
let browser,server,port;
try {
  if(!only)execFileSync("python",[join(root,"desktop/scripts/protocol-reference.py"),temp],{cwd:root,stdio:"inherit"});
  writeFileSync(join(temp,"native.html"),`<!doctype html><html><head><style>html,body,#viewer{margin:0;width:100%;height:100%;overflow:hidden}</style>
  <script type="importmap">{"imports":{"cavitas/core":"/core/index.js","cavitas":"/studio/index.js"}}</script></head><body><div id="viewer"></div>
  <script type="module">import{mount}from'cavitas';import{staticSource}from'cavitas/core';
  const base='http://cavitas.localhost/'+new URLSearchParams(location.search).get('id');const payload=await(await fetch(base+'/document.json')).json();
  // End this module before mount's asynchronous engine import (no ready TLA).
  window.handle=mount(document.querySelector('#viewer'),payload.scene,{source:staticSource(base)});
  window.handle.on('error',e=>{throw e});window.handle.ready.then(()=>window.ready=true);
  </script></body></html>`);
  const types={".js":"text/javascript",".html":"text/html",".css":"text/css",".json":"application/json"};
  server=createServer((req,res)=>{
    try{
      const url=new URL(req.url,"http://localhost");const path=decodeURIComponent(url.pathname);
      if(path.includes(".."))throw new Error("invalid test path");
      const file=path.startsWith("/core/")?join(root,"web/packages/cavitas/dist/core",path.slice(6)):
        path.startsWith("/studio/")?join(root,"web/packages/cavitas/dist/studio",path.slice(8)):
        path.startsWith("/app/")?join(root,"desktop/dist",path.slice(5)||"index.html"):join(temp,path);
      res.writeHead(200,{"Content-Type":types[extname(file)]??"application/octet-stream"});res.end(readFileSync(file));
    }catch{res.writeHead(404);res.end();}
  });
  for(port=9750;port<=9799;port++){
    try{await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(port,"127.0.0.1",()=>{server.removeListener("error",reject);resolve();});});break;}catch(e){if(e.code!=="EADDRINUSE")throw e;}
  }
  assert.ok(port<=9799,"No available desktop test port");
  const origin=`http://127.0.0.1:${port}`;browser=await chromium.launch(gpuLaunch());const errors=[];
  const context=await browser.newContext({viewport:{width:640,height:480},deviceScaleFactor:1});
  await context.route("http://cavitas.localhost/**",async route=>{
    const r=await call({command:"read",uri:route.request().url()});
    await route.fulfill({status:r.status,headers:{"Content-Type":r.contentType,"Access-Control-Allow-Origin":"*"},body:Buffer.from(r.bytes,"base64")});
  });
  context.on("page",page=>page.on("pageerror",e=>errors.push(e.message)));
  if(only!=="shell")await featureChecks({context,origin,call,temp,root});
  if(only==="shell")await shellChecks({context,origin,call,temp,root});
  if(!only){
  for(const name of ["alf-3x3x3","triclinic","disordered","packed"]){
    const reference=await context.newPage();await reference.goto(name==="packed"?`${origin}/kernel-packed/index.html`:`${origin}/kernel-${name}.html`);
    if(name==="packed")await reference.waitForFunction(()=>document.querySelector("#player")?.hasAttribute("data-ready"));
    else {await reference.waitForFunction(()=>Boolean(window.cavitas));await reference.evaluate(()=>window.cavitas.ready());}
    // Nothing is drawn while a page's WebGPU starts, which takes seconds in software, and two empty pictures are alike.
    await reference.evaluate(()=>window.cavitas.settled());
    const expected=await reference.screenshot({animations:"disabled"});await reference.close();
    const opened=await call({command:"open",path:name==="packed"?join(temp,"packed.vasp"):join(root,`desktop/fixtures/${name}.vasp`),cache:join(temp,"cache")});
    const page=await context.newPage();await page.goto(`${origin}/native.html?id=${opened.id}`);await page.waitForFunction(()=>window.ready);await page.evaluate(()=>window.handle.automation().settled());
    const actual=await page.screenshot({animations:"disabled"});
    if(!actual.equals(expected)){writeFileSync(join(temp,`${name}-expected.png`),expected);writeFileSync(join(temp,`${name}-actual.png`),actual);}
    assert.deepEqual(actual,expected,`${name}: actual Rust handler's native document must match kernel picture exactly`);
    console.log(`${name}: protocol/kernel picture exact`);await page.evaluate(()=>window.handle.dispose());await page.close();await call({command:"close",id:opened.id});
    const gone=await call({command:"read",uri:`cavitas://localhost/${opened.id}/document.json`});assert.equal(gone.status,404);
  }
  const reference=await context.newPage();
  await reference.goto(`${origin}/kernel-stream.html`);
  await reference.waitForFunction(()=>Boolean(window.cavitas));
  await reference.evaluate(()=>window.cavitas.ready());
  await reference.evaluate(()=>window.cavitas.setFrame(130));
  await reference.waitForFunction(()=>window.cavitas.frameStream().exact(130));
  await reference.evaluate(()=>window.cavitas.capture());
  await reference.evaluate(()=>window.cavitas.settled());
  // Fetch history differs between transports. Hide only its buffer bands, retaining
  // all scene pixels and every other control in the exact screenshot comparison.
  await reference.addStyleTag({content:".frame-rail-buffered{display:none!important}"});
  const expected=await reference.screenshot({animations:"disabled"});await reference.close();
  const opened=await call({command:"open",path:join(root,"desktop/fixtures/stream.extxyz"),cache:join(temp,"cache")});
  const page=await context.newPage();await page.goto(`${origin}/native.html?id=${opened.id}`);
  await page.waitForFunction(()=>window.ready);await page.evaluate(()=>window.handle.seek(130));
  await page.evaluate(()=>window.handle.automation().settled());
  await page.evaluate(()=>{const style=document.createElement("style");style.textContent=".frame-rail-buffered{display:none!important}";document.querySelector("#viewer").shadowRoot.append(style);});
  const actual=await page.screenshot({animations:"disabled"});
  if(!actual.equals(expected)){writeFileSync(join(temp,"stream-expected.png"),expected);writeFileSync(join(temp,"stream-actual.png"),actual);}
  assert.equal(actual.equals(expected),true,"streamed last-chunk exact protocol/kernel pixels (fetch-history bands excluded)");
  await page.locator("#viewer").click({position:{x:160,y:180}});await page.keyboard.press("Space");
  await page.waitForFunction(()=>window.handle.snapshot().frame!==130);await page.keyboard.press("Space");
  await page.evaluate(()=>window.handle.dispose());await page.close();await call({command:"close",id:opened.id});
  console.log("Stream: last-chunk pixels exact; play advances");
  await shellChecks({context,origin,call,temp,root});
  }
  assert.deepEqual(errors,[]);await context.close();
  console.log("Desktop protocol parity passed");
} finally {
  await browser?.close();native.stdin.end();await new Promise(resolve=>{if(native.exitCode!==null)resolve();else native.once("exit",resolve);});
  if(server?.listening)await new Promise(resolve=>server.close(resolve));
  if(port<=9799){const listening=execFileSync("ss",["-ltnp","sport",`= :${port}`],{encoding:"utf8"});assert.equal(listening.trim().split("\n").length,1,`Port ${port} still listening`);console.log(`Port ${port} stopped`);}
  if(process.env.KEEP_DESKTOP_FIXTURES)console.log(`Fixtures: ${temp}`);else rmSync(temp,{recursive:true,force:true});
}
