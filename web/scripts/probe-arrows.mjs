// usage: node scripts/probe-arrows.mjs <bundle.html> <document.json>   (WebGL: where the arrow meshes stand in the drawn scene)
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import { gpuLaunch } from './gpu-browser.mjs';
const [bundlePath, documentPath] = process.argv.slice(2);
const document = JSON.parse(fs.readFileSync(documentPath, 'utf8'));
const html = fs.readFileSync(bundlePath, 'utf8').replace('<head>', `<head><script>window.__CAVITAS_SCENE__=${JSON.stringify({ ...document, style: { ...document.style, panelOpen: false, showChrome: false } }).replace(/</g, '\\u003c')};</script>`);
const server = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(html); });
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const browser = await chromium.launch(gpuLaunch());
const page = await browser.newPage();
page.on('console', m => console.log('console', m.type(), m.text().slice(0, 400)));
await page.addInitScript(() => { window.__CAVITAS_RENDERER__ = 'webgl'; });
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.waitForFunction(() => window.cavitas?.renderer?.(), null, { timeout: 60000 });
await page.evaluate(() => window.cavitas.settled());
console.log(await page.evaluate(() => {
  const v = window.cavitas.renderer();
  const seen = new Set(); let scene = null;
  const look = (o, depth) => { if (!o || typeof o !== 'object' || seen.has(o) || depth > 3) return; seen.add(o); if (o.isScene) { scene = o; return; } for (const k of Object.keys(o)) { try { look(o[k], depth + 1); } catch {} } };
  look(v, 0);
  if (!scene) return 'no scene found; viewer keys: ' + Object.keys(v).join(',');
  const out = [];
  scene.traverse(o => { if (o.material?.userData?.imposter === 'arrow') { let chain = []; for (let p = o; p; p = p.parent) chain.push(`${p.type}:${p.visible}:${p.layers.mask}`); out.push({ range: o.geometry.drawRange, index: !!o.geometry.index, chain: chain.join(' < '), visible: o.material.visible, listed: o.material.uniforms.listed.value, vec: !!o.material.uniforms.vectorRows.value?.image }); } });
  return JSON.stringify(out.slice(0, 3)) + ' total ' + out.length;
}));
await browser.close(); server.close();
