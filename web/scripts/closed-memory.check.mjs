/**
 * What a closed viewer leaves behind (`spec/library/packages.md`): after every mount and disposal and a forced
 * collection no disposed scene is reachable and the page's arrays are back to what they were, on a canvas of its own
 * and on the shared one, plain, with a feature that keeps all it is given and with a protein's ribbon and a name on it, with WebGL alone and with WebGPU, closed as soon as it is ready and once WebGPU has drawn.
 *
 * `node scripts/closed-memory.check.mjs`   (BACKENDS=webgl or webgpu runs one half)
 */
import { build } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { chromium } from "playwright";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { gpuLaunch, logAdapter } from "./gpu-browser.mjs";
import { libraryWorkers } from "./library-workers.mjs";

const CYCLES = 4;
const BACKENDS = (process.env.BACKENDS ?? "webgl,webgpu").split(",");
/** What the page's arrays may grow by while scenes come and go, in bytes, as the package check allows: the packed scene's own are about 6 MB. */
const SLACK = 2 ** 20;
const web = resolve(import.meta.dirname, "..");
const work = mkdtempSync(join(web, ".closed-memory-"));
const contacts = JSON.parse(readFileSync(join(web, "scripts/contacts.fixture.json"), "utf8")).document;
const { residues, symbols, positions } = JSON.parse(readFileSync(resolve(web, "../tests/data/bio/page.json"), "utf8"))["2ptn.pdb"];
const input = join(work, "index.html");
writeFileSync(input, '<!doctype html><html><body style="margin:0"><div id="kept" style="width:320px;height:240px"></div><div id="host" style="width:900px;height:640px"></div><script type="module" src="./entry.ts"></script></body></html>');
writeFileSync(join(work, "entry.ts"), `
  import { mount } from '../src/library/mount';
  const contacts = ${JSON.stringify(contacts)};
  const SIDE = 40;
  const packed = () => {
    const count = SIDE ** 3, length = 1.5 * SIDE;
    const places = new Float32Array(3 * count);
    for (let site = 0; site < count; site += 1) places.set([site % SIDE, Math.floor(site / SIDE) % SIDE, Math.floor(site / SIDE ** 2)], 3 * site);
    const column = (array, dtype, shape) => {
      const bytes = new Uint8Array(array.buffer);
      let text = '';
      for (let at = 0; at < bytes.length; at += 32768) text += String.fromCharCode(...bytes.subarray(at, at + 32768));
      return { dtype, shape, chunks: [btoa(text)] };
    };
    const diagonal = (value) => [[value, 0, 0], [0, value, 0], [0, 0, value]];
    return { ...contacts, version: 10, bonds: [], crossBonds: [], copies: [], cavities: [], guests: [], guestIndices: [], contacts: undefined,
      sites: { columns: 1, count, symbols: ['C'], symbolOf: column(new Uint8Array(count), 'u8', [count]),
        cartesian: column(places.map((value) => 1.5 * value), 'f32', [count, 3]), fractional: column(places.map((value) => value / SIDE), 'f32', [count, 3]) },
      lattice: { matrix: diagonal(length), inverse: diagonal(1 / length), lengths: [length, length, length], angles: [90, 90, 90], volume: length ** 3 },
      style: { showChrome: false, panelOpen: false, showPeriodicContext: false } };
  };
  const plain = () => ({ ...structuredClone(contacts), style: { panelOpen: true } });
  /** Trypsin with its records, which Bio draws. */
  const protein = () => {
    const entry = ${JSON.stringify({ residues, symbols, positions })}, at = new Float32Array(Uint8Array.from(atob(entry.positions), (letter) => letter.charCodeAt(0)).buffer);
    const sites = entry.symbols.split(' ').map((symbol, site) => { const cartesian = [...at.subarray(3 * site, 3 * site + 3)]; return { symbol, cartesian, fractional: cartesian.map((value) => value / 100) }; });
    const diagonal = (value) => [[value, 0, 0], [0, value, 0], [0, 0, value]];
    return { ...plain(), bonds: [], crossBonds: [], copies: [], cavities: [], guests: [], guestIndices: [], contacts: undefined, sites, residues: entry.residues,
      lattice: { matrix: diagonal(100), inverse: diagonal(0.01), lengths: [100, 100, 100], angles: [90, 90, 90], volume: 1e6 } };
  };
  const scenes = { packed, contacts: plain, layered: plain, protein };
  /** A feature that holds on to all it is given, as a careless one does: a path of its own, colours on the atoms, a page and listeners. */
  let drawnLayers = 0;
  const held = () => {
    const points = Float32Array.from({ length: 60000 }, (_, at) => 4 * Math.sin(at / 97 + at % 3));
    const values = Float32Array.from(contacts.sites, (_, site) => site);
    opened.push(new WeakRef(points), new WeakRef(values));
    return { id: 'org.example.held', name: 'Held', engineApi: '>=0.2 <0.3', async activate(api) {
      const settings = api.settings({ width: { type: 'number', default: 0.05, minimum: 0, maximum: 1, label: 'Width' } });
      const seen = [];
      api.on('click', (hit) => seen.push(hit, api, points));
      api.on('frame', (frame) => seen.push(frame, api));
      api.command('Read it', () => seen.push(api));
      api.panel((element) => { element.textContent = 'Held'; seen.push(element); });
      await api.layers.set('path', api.shapes.tube(points, { radius: settings.width }));
      await api.layers.set('colours', api.shapes.atomColors(values));
      drawnLayers += 1;
    } };
  };
  const opened = [];
  window.disposed = [];
  const open = async (host, scene, options) => {
    const handle = mount(document.querySelector(host), scene, options);
    await handle.ready;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    return handle;
  };
  window.keepOne = async () => { window.kept = await open('#kept', scenes.contacts()); };
  window.cycle = async (name, drawn) => {
    const scene = scenes[name]();
    opened.push(new WeakRef(scene));
    const before = drawnLayers;
    const handle = await open('#host', scene, name === 'layered' ? { features: [held()] } : undefined);
    if (name === 'layered') {
      const by = performance.now() + 30000;
      while (drawnLayers === before) {
        if (performance.now() > by) throw new Error('the layers never came');
        await new Promise((done) => setTimeout(done, 50));
      }
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    }
    if (name === 'protein') {
      // Drawn as a ribbon, coloured anew, and one of its residues named.
      const page = handle.automation(), pieces = () => { const found = []; page.renderer().subject.traverse((each) => { if (each.userData.shape) found.push(each.userData.shape.layer); }); return found; };
      const by = performance.now() + 30000;
      while (!pieces().includes('cavitas.bio:ribbon')) {
        if (performance.now() > by) throw new Error('the ribbon never came');
        await new Promise((done) => setTimeout(done, 50));
      }
      opened.push(new WeakRef(page.renderer().subject));
      handle.set({ featureSettings: { 'cavitas.bio': { color: 'position', waters: true } } });
      const { x, y } = page.renderer().project([-10.276, 4.363, 36.93]), box = page.renderer().getCanvas().getBoundingClientRect();
      page.renderer().getCanvas().dispatchEvent(new PointerEvent('pointermove', { clientX: box.left + x, clientY: box.top + y, bubbles: true, composed: true }));
      await page.settled();
    }
    const until = performance.now() + 60000;
    while (drawn && handle.automation().renderedBy().backend !== 'webgpu') {
      if (performance.now() > until) throw new Error('WebGPU never drew: ' + handle.automation().renderedBy().reason);
      await new Promise((done) => setTimeout(done, 50));
    }
    const onShared = handle.automation().renderer().paneRatio() !== null;
    handle.dispose();
    window.disposed.push(handle);
    return onShared;
  };
  window.reachable = () => opened.filter((scene) => scene.deref()).length;
`);

const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

let server, browser;
try {
  await build({ configFile: false, root: work, plugins: [react(), tailwindcss()], resolve: { alias: [libraryWorkers] },
    build: { outDir: join(work, "out"), rollupOptions: { input } }, worker: { format: "es" }, logLevel: "warn" });
  server = createServer((request, response) => {
    try {
      const path = request.url.split("?")[0];
      const file = resolve(work, "out", path === "/" ? "index.html" : path.slice(1));
      if (!file.startsWith(join(work, "out") + "/")) throw new Error("outside the page");
      response.setHeader("Content-Type", ({ ".js": "text/javascript", ".html": "text/html", ".css": "text/css" })[extname(file)] ?? "application/octet-stream");
      response.end(readFileSync(file));
    } catch { response.writeHead(404).end(); }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  // V8 makes a function's literal templates, which can hold what the first copy of them held, only once it has run a
  // few times: made at the first run, what they would hold after a dozen mounts shows in the second.
  browser = await chromium.launch(gpuLaunch(["--js-flags=--no-lazy-feedback-allocation"]));

  for (const backend of BACKENDS) for (const shared of [false, true]) for (const drawn of backend === "webgpu" ? [false, true] : [false]) {
    const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript((backend) => { window.__CAVITAS_RENDERER__ = backend; }, backend);
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.cycle);
    if (backend === "webgpu") await logAdapter(page);
    const protocol = await page.context().newCDPSession(page);
    /** The bytes behind the page's arrays after a collection. */
    const arrays = async () => {
      for (let pass = 0; pass < 2; pass += 1) await protocol.send("HeapProfiler.collectGarbage");
      return (await protocol.send("Runtime.getHeapUsage")).backingStorageSize;
    };
    if (shared) await page.evaluate(() => window.keepOne());
    // One small scene first, so that what the viewer's own modules keep for good is counted before.
    await page.evaluate(async (drawn) => { await window.cycle("contacts", drawn); await window.cycle("layered", drawn); await window.cycle("protein", drawn); }, drawn);
    const before = await arrays();
    for (const scene of ["packed", "contacts", "layered", "protein"]) {
      const what = `${backend}, ${shared ? "the shared canvas" : "a canvas of its own"}, ${scene} scene closed ${drawn ? "once drawn" : "when ready"}`;
      const reachable = [], held = [];
      let placed = true;
      for (let cycle = 0; cycle < CYCLES; cycle += 1) {
        placed &&= (await page.evaluate(([scene, drawn]) => window.cycle(scene, drawn), [scene, drawn])) === shared;
        await page.waitForTimeout(200);
        held.push(await arrays());
        reachable.push(await page.evaluate(() => window.reachable()));
      }
      check(`${what}: no disposed scene is reachable`, placed && reachable.every((count) => count === 0), reachable.join(" "));
      check(`${what}: the page's arrays do not grow`, Math.max(...held) - before <= SLACK, [before, ...held].map((bytes) => (bytes / 2 ** 20).toFixed(1)).join(" ") + " MB");
    }
    check(`${backend}, ${shared ? "shared" : "own"} canvas: no page errors`, errors.length === 0, errors.slice(0, 3).join(" | "));
    await page.close();
  }
} finally {
  await browser?.close();
  if (server?.listening) await new Promise((done) => server.close(done));
  rmSync(work, { recursive: true, force: true });
}
console.log(`${checks.filter(Boolean).length} of ${checks.length} passed`);
process.exit(checks.every(Boolean) ? 0 : 1);
