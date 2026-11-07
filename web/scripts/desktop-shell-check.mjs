/** Compiled shell exercised without a platform window; science uses the actual Rust CLI. */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
export async function shellChecks({context,origin,call,temp,root}) {
  const page=await context.newPage();await page.setViewportSize({width:1100,height:760});
  await page.exposeFunction("nativeCommand",async(command,args={})=>{
    const cache=join(temp,"shell-cache");
    if(command==="open_file")return call({command:"open",...args,cache});
    if(command==="seek_file")return call({command:"seek",...args});
    if(command==="close_file")return call({command:"close",...args});
    if(command==="recent_files")return call({command:"recents"});
    if(command==="save_image")return call({command:"image",...args});
    if(command==="export_static")return call({command:"export",...args});
    throw new Error(`unexpected IPC ${command}`);
  });
  await page.addInitScript(()=>{
    window.__choices=[];window.__events={};
    window.__TAURI__={core:{
      invoke:(command,args)=>command.startsWith("plugin:dialog|")?Promise.resolve(window.__choices.shift()??null):window.nativeCommand(command,args),
      convertFileSrc:id=>`http://cavitas.localhost/${id}`,
    },event:{listen:(type,fn)=>{window.__events[type]=fn;return Promise.resolve(()=>delete window.__events[type]);}}};
  });
  await page.goto(`${origin}/app/index.html`);
  await page.getByText("Open a structure or trajectory",{exact:true}).waitFor();
  await page.screenshot({path:join(temp,"shell-empty.png")});
  const choose=async(path,button="Open file")=>{await page.evaluate(path=>window.__choices.push(path),path);await page.getByRole("button",{name:button,exact:true}).click();};
  const ready=async(name)=>{
    await page.waitForFunction(name=>document.querySelector("#filename").textContent===name&&document.querySelector("#status").hidden,name);
    await page.waitForTimeout(600);
    const count=await page.locator("#viewer").evaluate(host=>{
      const canvas=host.shadowRoot.querySelector("canvas");const ctx=canvas?.getContext("2d");
      if(!ctx)return 0;
      const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
      let count=0;for(let i=0;i<pixels.length;i+=4)if(pixels[i+3]>0&&Math.min(pixels[i],pixels[i+1],pixels[i+2])<200)count++;
      return count;
    });
    assert.ok(count>100,`${name}: shell must draw atoms (${count} non-background pixels)`);
  };
  const structure=join(root,"desktop/fixtures/triclinic.vasp");
  await choose(structure);await ready("triclinic.vasp");
  await page.screenshot({path:join(temp,"shell-loaded.png")});
  await page.getByRole("button",{name:"Graphics",exact:true}).click();
  await page.getByText("Maximum texture size",{exact:true}).waitFor();
  assert.match(await page.locator("#limits").innerText(),/WebGL|WebGPU/);
  await page.screenshot({path:join(temp,"shell-graphics.png")});
  await page.getByRole("button",{name:"Graphics",exact:true}).click();
  await choose(join(temp,"missing.cif"));
  await page.waitForFunction(()=>!document.querySelector("#status").hidden&&!document.querySelector("#status").textContent.includes("Opening file"));
  assert.equal(await page.locator("#filename").textContent(),"triclinic.vasp","failed open preserves current scene");
  const png=join(temp,"native-image.png");await choose(png,"Save image");
  await page.waitForFunction(()=>window.__choices.length===0);await page.waitForTimeout(200);
  assert.ok(existsSync(png));assert.equal(readFileSync(png).subarray(1,4).toString(),"PNG");assert.ok(readFileSync(png).length>2000,"saved image contains scene");
  const folder=join(temp,"shell-export");await choose(folder,"Static export");
  await page.waitForFunction(()=>document.querySelector("#status").textContent.startsWith("Exported "));
  assert.equal(JSON.parse(readFileSync(join(folder,"manifest.json"))).format,"cavitas-static/1");
  // Actual drop event shape, then rapid last-frame seek and play.
  await page.evaluate(path=>window.__events["tauri://drag-drop"]({payload:{paths:[path]}}),join(root,"desktop/fixtures/variable.extxyz"));
  await ready("variable.extxyz");
  const frame=page.getByRole("spinbutton",{name:"Trajectory frame",exact:true});
  await frame.fill("3");await frame.press("Tab");await page.waitForFunction(()=>document.querySelector('.desktop-frames input[type="range"]').value==="3");
  await page.getByRole("button",{name:"Play",exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.desktop-frames input[type="range"]').value!=="3");
  await page.getByRole("button",{name:"Pause",exact:true}).click();
  await page.locator("#recent").selectOption(structure);await ready("triclinic.vasp");
  await page.setViewportSize({width:600,height:400});await page.waitForTimeout(500);
  await page.screenshot({path:join(temp,"shell-minimum.png")});
  assert.ok(await page.getByRole("button",{name:"Open file",exact:true}).isVisible());
  await page.close();console.log("Shell: open/drop/recent, refusal, image/static export, changing-cell play and graphics passed");
}
