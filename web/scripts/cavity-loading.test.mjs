/** A 48-frame MD sequence must draw and seek while its first cavity batch is held. */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright";
import { searchSession } from "./search-session.mjs";

const root = new URL("../../", import.meta.url);
const scene = process.env.CAVITY_LOADING_SCENE
  ? JSON.parse(readFileSync(process.env.CAVITY_LOADING_SCENE, "utf8"))
  : JSON.parse(readFileSync(new URL("contacts.fixture.json", import.meta.url), "utf8")).document;
const count = 48;
const sites = scene.sites.length;
const positions = new Float32Array(count * sites * 3);
for (let frame = 0; frame < count; frame++) for (let site = 0; site < sites; site++) {
  for (let axis = 0; axis < 3; axis++) positions[(frame * sites + site) * 3 + axis] =
    scene.sites[site].cartesian[axis] + (axis === 0 ? 0.1 * Math.sin(frame / 5) : 0);
}
scene.frames = { count, sites, positions: Buffer.from(positions.buffer).toString("base64"),
  labels: Array.from({ length: count }, (_, frame) => `MD ${frame}`), movingFramework: true,
  reference: 0, fps: 12, autoplay: false, mode: "loop" };
scene.style = { ...scene.style, showCavities: true };
if (process.env.CAVITY_LOADING_REGIONS) scene.style = { ...scene.style, cavityMode: "regions" };
const bundle = readFileSync(new URL("cavitas/studio/assets/cavitas-ui.html", root), "utf8");
const html = bundle.replace("<head>", `<head><script>window.__CAVITAS_SCENE__=${JSON.stringify(scene)};
  window.__CAVITAS_RETURN__="state";</script>`);
const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
try {
 for (let round = 0; round < Number(process.env.CAVITY_LOADING_ROUNDS || 1); round++) {
 for (const notebook of [false, true]) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 700 } });
  const releases = [];
  const gates = Array.from({ length: 3 }, () => new Promise((resolve) => releases.push(resolve)));
  let releaseLate, lateHeard;
  const lateGate = new Promise((resolve) => { releaseLate = resolve; });
  const lateReply = new Promise((resolve) => { lateHeard = resolve; });
  let batches = 0;
  let returned = 0;
  const track = {
      reference: 0, policy: { linkOverlap: 0.3, version: 1, digest: "fixture" },
      labels: scene.cavities.map((cavity) => cavity.label), homes: {},
      regions: scene.cavityRegions ? Array.from({ length: count }, () => ({
        grid: scene.cavityRegions.grid, labels: scene.cavityRegions.regions.map((region) => region.label),
      })) : undefined,
      frames: Array.from({ length: count }, (_, frame) => scene.cavities.map((cavity) => ({
        label: cavity.label, cartesian: cavity.cartesian.map((value, axis) => value + (axis === 0 ? 0.1 * Math.sin(frame / 5) : 0)),
        fractional: cavity.fractional, radius: cavity.radius, boundaryImages: [], event: "carried",
        source: frame ? [cavity.label] : [],
      }))),
  };
  const answer = async (request) => {
    if (request.prefetch) {
      const batch = batches++; await gates[batch]; returned++;
      return { ok: true, kept: 16 };
    }
    if (request.cachedTrack) {
      if (request.cachedTrack === 32) { await lateGate; lateHeard(); }
      return { ok: true, cavityTrack: { ...track, pending: true,
        frames: track.frames.slice(0, request.cachedTrack), regions: track.regions?.slice(0, request.cachedTrack) } };
    }
    if (request.track) return { ok: true, document: { ...scene, frames: { ...scene.frames, cavityTrack: track } } };
    return { ok: true };
  };
  const session = searchSession(answer);
  await context.route("http://cavity-loading.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") return route.fulfill({ contentType: "text/html", body: notebook ? "<!doctype html><body style='margin:0'>" : html });
    if (path === "/compute") return route.fulfill({ json: await session(route.request().postDataJSON()) });
    return route.fulfill({ json: {} });
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
  if (notebook) await page.exposeFunction("cavityAnswer", session);
  await page.goto("http://cavity-loading.test/");
  if (notebook) await page.evaluate((html) => {
    window.addEventListener("message", async (event) => {
      if (event.data?.cavitas !== "compute") return;
      const request = event.data.request;
      const result = await window.cavityAnswer(request);
      event.source.postMessage({ cavitas: "compute-result", result }, "*");
    });
    const iframe = document.createElement("iframe");
    iframe.style = "width:100vw;height:100vh;border:0";
    iframe.srcdoc = html.replace('window.__CAVITAS_RETURN__="state"', 'window.__CAVITAS_PYTHON__="widget"');
    document.body.append(iframe);
  }, html);
  const frame = notebook ? await (await page.$('iframe')).contentFrame() : page.mainFrame();
  await frame.waitForFunction(() => window.cavitas?.points().length > 0, null, { timeout: 20000 });
  await frame.evaluate(() => window.cavitas.ready());
  await frame.waitForSelector('.viewer-host[data-drawn]');
  assert.equal(batches, 1);
  assert.equal(returned, 0);
  const atoms = await frame.evaluate(() => window.cavitas.points().length);
  assert.ok(atoms >= sites);
  const badge = frame.locator('.buffering-badge[data-buffering]');
  await badge.waitFor();
  assert.equal(await badge.count(), 1);
  const ring = badge.getByRole('progressbar');
  assert.equal(await ring.getAttribute('aria-valuemax'), String(count));
  assert.equal(await ring.getAttribute('aria-valuenow'), '0');
  assert.equal(await badge.locator('.loading-spinner').count(), 0);
  await badge.hover();
  const card = frame.getByRole('dialog', { name: 'Loading details' });
  await card.waitFor();
  assert.match(await card.innerText(), /Cavities: 0 of 48 frames searched/);
  assert.equal(await card.getByRole('button', { name: 'Cache all frames' }).count(), 0);
  for (const index of [12, 31, 47]) {
    await frame.evaluate((index) => window.cavitas.setFrame(index), index);
    await frame.waitForFunction(([index, x]) => Math.abs(window.cavitas.points()[0][0] - x - 0.1 * Math.sin(index / 5)) < 1e-5,
      [index, scene.sites[0].cartesian[0]]);
  }
  const rail = frame.locator('[role="slider"][aria-valuenow]').first();
  const beforePlay = await rail.getAttribute('aria-valuenow');
  await frame.locator('button[aria-label="Play frames (space)"]').click();
  await frame.waitForFunction(() => document.querySelector('.playback-controls')?.dataset.playing === 'true');
  await frame.waitForFunction((before) => document.querySelector('[role="slider"][aria-valuenow]')?.getAttribute('aria-valuenow') !== before, beforePlay);
  await frame.locator('button[aria-label="Stop playback (space)"]').click();
  assert.equal(returned, 0);
  const png = await frame.locator('.viewer-host canvas').screenshot();
  const redPixels = await frame.evaluate(async (base64) => {
    const image = new Image(); image.src = `data:image/png;base64,${base64}`; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const painter = canvas.getContext('2d'); painter.drawImage(image, 0, 0);
    const pixels = painter.getImageData(0, 0, canvas.width, canvas.height).data;
    let red = 0;
    // Exclude chrome, the axis triad, and the right panel; oxygen atoms supply red pixels in both fixtures.
    for (let y = 90; y < image.height - 130; y++) for (let x = 70; x < image.width - 350; x++) {
      const at = 4 * (y * image.width + x);
      if (pixels[at] > 80 && pixels[at] > 1.3 * pixels[at + 1] && pixels[at] > 1.3 * pixels[at + 2]) red++;
    }
    return { red, width: image.width, height: image.height };
  }, png.toString('base64'));
  assert.ok(redPixels.red > 10, `atoms must be visible on the canvas: ${JSON.stringify(redPixels)}`);
  if (round === 0 && !notebook) {
    mkdirSync(new URL('.scratch/', root), { recursive: true });
    await page.screenshot({ path: new URL('.scratch/cavity-loading.png', root).pathname });
  }
  releases[0]();
  await frame.waitForFunction(() => document.querySelector('[data-ring="progress"]')?.getAttribute('aria-valuenow') === '16');
  await frame.evaluate(() => window.cavitas.setFrame(12));
  await frame.waitForFunction(() => Object.keys(window.cavitas.markers()).length > 0);
  const marker = await frame.evaluate(() => Object.values(window.cavitas.markers())[0]);
  assert.ok(marker, 'cached prefix markers are drawable before later batches return');
  // A frame not searched yet carries the searched ones' cavities along with its framework.
  await frame.evaluate(() => window.cavitas.setFrame(31));
  await frame.waitForFunction(() => Object.keys(window.cavitas.markers()).length > 0);
  await badge.focus();
  await card.waitFor();
  assert.match(await card.innerText(), /Cavities: 16 of 48 frames searched/);
  await frame.evaluate(() => window.cavitas.setPanel(false));
  const floating = frame.locator('.buffering-badge[data-buffering]');
  await floating.focus();
  assert.equal(await floating.getByRole('progressbar').getAttribute('aria-valuenow'), '16');
  await page.keyboard.press('Escape');
  assert.equal(await frame.getByRole('dialog', { name: 'Loading details' }).count(), 0);
  releases[1](); releases[2]();
  await frame.waitForFunction(() => document.querySelector('.buffering-badge')?.hasAttribute('data-buffering') === false);
  await frame.evaluate(() => window.cavitas.setFrame(47));
  await frame.waitForFunction(() => Object.keys(window.cavitas.markers()).length > 0);
  releaseLate();
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('late preview was never requested')), 5000);
    lateReply.then(() => { clearTimeout(timer); resolve(); });
  });
  await frame.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.ok(await frame.evaluate(() => Object.keys(window.cavitas.markers()).length > 0),
    'a late prefix must not replace the complete track or hide the final frame');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ round: round + 1, notebook, frames: count, atoms, redPixels, batches, returned }));
  await context.close();
 }
 }
} finally { await browser.close(); }
