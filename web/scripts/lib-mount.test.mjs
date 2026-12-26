/** Self-contained: writes its real entry before Vite resolves it; no dev server or prebuilt fixture. */
import { build } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { chromium } from "playwright";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve, join, extname } from "node:path";
import { gpuLaunch } from "./gpu-browser.mjs";

const web = resolve(import.meta.dirname, "..");
const work = mkdtempSync(join(web, ".lib-mount-"));
const fixture = JSON.parse(readFileSync(join(web, "scripts/contacts.fixture.json"), "utf8")).document;
const input = join(work, "index.html");
writeFileSync(input, '<!doctype html><html><body style="margin:0"><div id="one" style="width:480px;height:360px"></div><cavitas-viewer id="two" style="width:480px;height:360px;display:block"></cavitas-viewer><script type="module" src="./entry.ts"></script></body></html>');
writeFileSync(join(work, "entry.ts"), `
  import { mount, defineCavitasViewer } from '../src/index';
  const scene = ${JSON.stringify(fixture)};
  defineCavitasViewer();
  const first = document.querySelector('#one');
  const element = document.querySelector('#two');
  window.a = mount(first, structuredClone(scene), { theme: 'dark', settings: { panelOpen: false } });
  element.options = { theme: 'light', settings: { panelOpen: false } };
  element.scene = structuredClone(scene);
  window.b = element.handle;
  window.remount = () => { window.a.dispose(); window.a = mount(first, structuredClone(scene), { settings: { panelOpen: false } }); return window.a.ready; };
  window.disposeAll = () => { window.a.dispose(); element.remove(); };
  window.ready = Promise.all([window.a.ready, window.b.ready]);
`);
let server;
let browser;
let port;
try {
  await build({ configFile: false, root: work, plugins: [react(), tailwindcss()],
    resolve: { alias: [{ find: /^\.\/composer-worker-factory$/, replacement: join(web, "src/state/composer-worker-factory.lib.ts") }] },
    build: { lib: false, outDir: join(work, "out"), rollupOptions: { input, external: () => false } }, logLevel: "warn" });
  server = createServer((req, res) => {
    const file = resolve(work, "out", (req.url === "/" ? "index.html" : req.url.slice(1)).split("?")[0]);
    if (!file.startsWith(join(work, "out") + "/")) { res.writeHead(403).end(); return; }
    try {
      res.setHeader("Content-Type", ({ ".js": "text/javascript", ".html": "text/html", ".css": "text/css" })[extname(file)] ?? "application/octet-stream");
      res.end(readFileSync(file));
    } catch { res.writeHead(404).end(); }
  });
  for (port = 9600; port <= 9649; port++) {
    const listening = await new Promise((done) => {
      const failed = () => { server.removeListener("listening", success); done(false); };
      const success = () => { server.removeListener("error", failed); done(true); };
      server.once("error", failed); server.once("listening", success); server.listen(port, "127.0.0.1");
    });
    if (listening) break;
  }
  if (port > 9649) throw new Error("No free library-test port in 9600–9649");
  console.log(`library test server: ${port}`);
  browser = await chromium.launch(gpuLaunch());
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.evaluate(() => window.ready);
  await page.waitForTimeout(250);
  const drawn = () => page.evaluate(() => Promise.all([window.a, window.b].map(async (handle) => {
    const canvas = await handle.automation().renderer().picture();
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let varying = false;
    for (let i = 4; i < pixels.length; i += 4) if (pixels[i] !== pixels[0] || pixels[i + 1] !== pixels[1] || pixels[i + 2] !== pixels[2]) { varying = true; break; }
    return varying;
  })));
  if (!(await drawn()).every(Boolean)) throw new Error("Both viewers must draw a structure");
  const before = await page.evaluate(() => JSON.stringify(window.b.snapshot()));
  await page.evaluate(() => window.a.set({ settings: { fog: 3 } }));
  if (await page.evaluate(() => JSON.stringify(window.b.snapshot())) !== before) throw new Error("Settings crossed between viewers");
  await page.evaluate(() => window.remount());
  await page.waitForTimeout(250);
  if (!(await drawn()).every(Boolean)) throw new Error("Remount must draw and preserve its neighbour");
  if (await page.evaluate(() => JSON.stringify(window.b.snapshot())) !== before) throw new Error("Disposal changed the other viewer");
  await page.locator('#two').click({ position: { x: 150, y: 150 } });
  if (await page.evaluate(() => document.activeElement?.id) !== 'two') throw new Error('A scene press must focus its own viewer');
  await page.keyboard.press('p');
  await page.locator('#two').getByRole('button', { name: 'Close the panel (P)', exact: true }).waitFor();
  if (await page.locator('#one').getByRole('button', { name: 'Close the panel (P)', exact: true }).count()) throw new Error("Keyboard shortcut escaped focus");
  await page.locator('#two').getByRole('button', { name: 'Settings', exact: true }).click();
  await page.locator('#two').getByRole('button', { name: /^Preferences/ }).click();
  const info = page.locator('#two').getByRole('button', { name: 'What Share across viewers does', exact: true });
  await info.scrollIntoViewIfNeeded();
  await info.focus();
  const tooltip = page.locator('#two').getByRole('tooltip');
  await tooltip.waitFor();
  const anchor = await info.boundingBox();
  const tip = await tooltip.boundingBox();
  if (Math.abs(tip.y - anchor.y - anchor.height - 6) > 2) throw new Error('Shadow tooltip lost its viewport anchor');
  await info.blur();
  await page.locator('#two').getByRole('button', { name: 'Search all settings', exact: true }).click();
  const search = page.locator('#two').getByRole('searchbox', { name: 'Search all settings' });
  await search.fill('fog');
  const fog = page.locator('#two [data-setting="fog"]');
  await fog.getByRole('textbox', { name: 'Depth fog, as a number', exact: true }).fill('2.5');
  if (await page.evaluate(() => window.b.snapshot().settings.fog) !== 2.5) throw new Error('Search result is not editable');
  await fog.getByRole('button', { name: 'Reset Depth fog to default', exact: true }).click();
  if (await page.evaluate(() => window.b.snapshot().settings.fog) !== 1) throw new Error('Row reset missed its schema default');
  await fog.getByRole('textbox', { name: 'Depth fog, as a number', exact: true }).fill('2.5');
  await page.screenshot({ path: '/tmp/cavitas-library-desktop.png' });
  await page.setViewportSize({ width: 390, height: 760 });
  await page.evaluate(() => { document.querySelector('#one').style.display = 'none'; const two = document.querySelector('#two'); two.style.width = '390px'; two.style.height = '740px'; });
  await page.waitForTimeout(100);
  const reopen = page.locator('#two').getByRole('button', { name: 'Open the panel (P)', exact: true });
  if (!(await page.locator('#two .panel-frame-open').count())) await reopen.click();
  await search.fill('fog');
  await page.screenshot({ path: '/tmp/cavitas-library-mobile.png' });
  await page.evaluate(() => window.disposeAll());
  if (errors.length) throw new Error(errors.join("\n"));
  console.log("PASS two mounts draw, isolate state and focus, dispose and remount");
} finally {
  await browser?.close();
  if (server?.listening) await new Promise((done) => server.close(done));
  rmSync(work, { recursive: true, force: true });
  if (port <= 9649) console.log(`library test server stopped: ${port}`);
}
