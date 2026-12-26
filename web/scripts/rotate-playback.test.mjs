/** A cached worker-composed MD run keeps moving during real pointer rotation; five launches of five rounds. */
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { gpuLaunch } from './gpu-browser.mjs';
import { pythonServed } from "./python-pages.mjs";
// Usage: node scripts/rotate-playback.test.mjs [streamed URL] [report.json]
const url = process.argv[2] ?? (await pythonServed('rotate', `
base = Structure.from_file("tests/data/Al_0co2_empty.cif")
base.make_supercell([6, 6, 6])
phase = np.arange(len(base))[:, None] * np.array([0.1, 0.2, 0.3])
frames = np.array([base.cart_coords + 0.05 * np.sin(0.3 * index + phase) for index in range(32)], dtype=np.float32)
view = cavitas.View(cavitas.Trajectory(base, frames, stream=True), cavities=[], fps=30)
view.serve()
serving(url=view.url)
`)).url;
const reportPath = process.argv[3];
const results=[];
for (let launch=0;launch<5;launch++) {
 const browser=await chromium.launch(gpuLaunch());
 try {
  for (const audit of [false,true]) {
   const page=await browser.newPage({viewport:{width:800,height:600}});
   const errors=[]; page.on('pageerror',e=>errors.push(e.message));
   await page.addInitScript((audit)=>{
    window.__CAVITAS_PROBE__=true;window.__CAVITAS_COMPOSER__='worker';
    window.__CAVITAS_RENDERER__='webgl';window.__CAVITAS_CHECK_PLAN__=audit;
   },audit);
   await page.goto(url);
   await page.waitForFunction(()=>window.cavitas?.frameStream()?.exact(0),null,{timeout:90000});
   await page.evaluate(()=>window.cavitas.setSettings({panelOpen:false}));
   await page.locator('canvas').first().click({position:{x:400,y:300}});
   await page.keyboard.press('Space');
   await page.waitForFunction(()=>{
    const s=window.cavitas.frameStream();return s.buffered.length===1 && s.buffered[0][1]===s.count-1 && window.cavitas.probe().ticks.length>70;
   },null,{timeout:120000});
   for(let round=0;round<5;round++) {
    await page.mouse.move(400,300);await page.mouse.down();
    const before=await page.evaluate(()=>({ticks:window.cavitas.probe().ticks.length,plans:window.cavitas.probe().plans.length,view:window.cavitas.renderer().getView()}));
    for(let step=0;step<12;step++) {
     await page.mouse.move(400+(round+1)*0.2+step*0.15,300+step*0.1);
     await page.waitForTimeout(20);
    }
    const made=await page.evaluate((before)=>{
     const p=window.cavitas.probe();return {advanced:p.ticks.slice(before.ticks).reduce((s,x)=>s+x[1],0),plans:p.plans.length-before.plans,
      misses:p.planMisses,changed:window.cavitas.renderer().getView().some((v,i)=>Math.abs(v-before.view[i])>1e-8)};
    },before);
    await page.mouse.up();
    results.push({launch:launch+1,audit,round:round+1,...made});
    console.log(JSON.stringify(results.at(-1)));
    if(!made.changed || made.advanced===0 || made.misses!==0) throw new Error('Rotation must change the camera, advance MD and omit no newly visible brick');
    if(!audit && made.plans!==0) throw new Error(`Camera motion replanned an unchanged visible brick set ${made.plans} times`);
   }
   if(errors.length) throw new Error(errors.join('\n'));
   await page.close();
  }
 } finally {await browser.close();}
}
if(reportPath) writeFileSync(reportPath,JSON.stringify(results,null,2)+'\n');
console.log('PASS: 25 rotation rounds plus 25 fresh-plan audits');
