/** Both cache stages, in a served viewer and an opaque notebook with its parent storage bridge. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";
import { freePort } from "./free-port.mjs";
const root = resolve(import.meta.dirname, "../..");
const [port, framesPort] = [await freePort(), await freePort()];
const server = spawn("python", ["-u", "-c", `
from pathlib import Path
import numpy as np
from pymatgen.core import Lattice, Structure
import cavitas
from cavitas.studio import stream_serving
from cavitas.studio.serving import LoopbackServer
stream_serving._server = LoopbackServer({('GET','/frames'): stream_serving.route}, port=${framesPort}, prefer=False)
s = Structure(Lattice.cubic(48), ['Al']*(22**3), np.stack(np.meshgrid(np.arange(22)*2,np.arange(22)*2,np.arange(22)*2),-1).reshape(-1,3), coords_are_cartesian=True)
x = np.stack([s.cart_coords + [0.03*np.sin(i/10),0,0] for i in range(128)]).astype(np.float32)
v = cavitas.View(cavitas.Trajectory(s,x,stream=True), cavities=[], bonds=[], fps=30)
Path('.scratch/cache-notebook.html').write_text('<!doctype html><html><head><meta charset="utf-8"></head><body>'+v._repr_html_()+'</body></html>')
v.serve(port=${port},block=True)
`], { cwd: root, env: { ...process.env, PYTHONPATH: root }, stdio: ["ignore", "pipe", "pipe"] });
let output = "";
server.stdout.on("data", chunk => { output += chunk; });
server.stderr.on("data", chunk => { output += chunk; });
const browser = await chromium.launch(gpuLaunch());
try {
  for (let i = 0; i < 300 && !output.includes(`:${port}/`); i++) {
    if (server.exitCode !== null) throw new Error(output);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(output.includes(`:${port}/`), output);
  for (const notebook of process.env.NOTEBOOK_ONLY ? [true] : [false, true]) {
    const context = await browser.newContext({ viewport: { width: 1000, height: 700 } });
    if (process.env.WORKER) await context.addInitScript(() => {
      window.__CAVITAS_COMPOSER__ = 'worker';
      const NativeWorker = window.Worker;
      window.Worker = class extends NativeWorker {
        constructor(...args) {
          super(...args);
          this.addEventListener('message', event => {
            if (event.data?.kind === 'composed') window.cacheComposed = (window.cacheComposed ?? 0) + 1;
          });
        }
      };
    });
    if (notebook) {
      await context.grantPermissions(['local-network-access']);
      await context.addInitScript(() => { window.__CAVITAS_FRAME_STORE__ = 'window'; });
    }
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    let viewGroups = new Set();
    const requestedViewGroups = new Set();
    page.on('request', request => {
      const found = /\/frame\/64\/(\d+)/.exec(request.url());
      if (found) requestedViewGroups.add(Number(found[1]));
    });
    let releaseView, releaseRest;
    const viewGate = new Promise(resolve => { releaseView = resolve; });
    const restGate = new Promise(resolve => { releaseRest = resolve; });
    await page.route(/\/chunk\/(\d+)\/(\d+)/, async route => {
      const [, chunk, group] = route.request().url().match(/\/chunk\/(\d+)\/(\d+)/).map(Number);
      if (chunk > 0) {
        await viewGate;
        if (!viewGroups.has(group)) await restGate;
      }
      await route.continue().catch(() => {});
    });
    if (notebook) await page.route(`http://127.0.0.1:${port}/notebook`, route => route.fulfill({
      contentType: 'text/html; charset=utf-8', body: readFileSync(resolve(root, '.scratch/cache-notebook.html'), 'utf8'),
    }));
    await page.goto(`http://127.0.0.1:${port}/${notebook ? 'notebook' : ''}`);
    const frame = notebook ? page.frames().find(frame => frame !== page.mainFrame()) : page.mainFrame();
    await frame.waitForFunction(() => window.cavitas?.frameStream()?.exact(0), null, { timeout: 30000 });
    await frame.evaluate(() => {
      const r = window.cavitas.renderer();
      r.pinBudget(4000); // Make the small fixture use the same visibility plan as a large scene.
      const pose = r.getView();
      pose[0] = pose[1] = -4;
      pose[3] = r.CAMERA_Z - (r.CAMERA_Z - pose[3]) * 0.15;
      pose.splice(4, 4, 0, 0, 0, 1);
      r.setView(pose);
    });
    await frame.waitForFunction(() => { const s = window.cavitas.frameStream(); return s.detailGroups > 0 && s.detailGroups < s.groups; });
    // A seek asks for the new frame's visible groups directly, exposing the real
    // viewpoint through requests without modifying the stream's visibility mask.
    await frame.evaluate(() => window.cavitas.setFrame(64));
    await frame.waitForFunction(() => window.cavitas.frameStream().exact(64));
    viewGroups = new Set(requestedViewGroups);
    const detail = await frame.evaluate(() => window.cavitas.frameStream().detailGroups);
    assert.equal(viewGroups.size, detail, 'seek requests identify the visible groups');
    await frame.locator('button[aria-label="Play frames (space)"]').click();
    const badge = frame.locator('.buffering-badge[data-buffering]');
    await badge.waitFor({ timeout: 15000 });
    const card = frame.getByRole('dialog', { name: 'Loading details' });
    await badge.hover();
    await card.waitFor();
    assert.match(await card.locator('.buffering-status').innerText(), /^Loading view —/);
    const focused = await frame.evaluate(() => document.activeElement?.className);
    await card.getByRole('button', { name: 'Cache all frames' }).hover();
    await page.waitForTimeout(200);
    assert.equal(await card.count(), 1, 'pointer crosses the gap without clicking');
    assert.equal(await frame.evaluate(() => document.activeElement?.className), focused);
    await card.getByRole('button', { name: 'Cache all frames' }).click();
    await frame.waitForFunction(() => document.querySelector('.playback-controls')?.dataset.playing === 'false');
    await frame.waitForFunction(() => Number(document.querySelector('.buffering-badge')?.getAttribute('data-progress')) > 0);
    assert.ok(Number(await badge.getAttribute('data-view-progress')) < 1);
    await page.keyboard.press('Escape');
    assert.equal(await card.count(), 0);
    await badge.press('Enter');
    await card.getByRole('button', { name: 'Cancel caching' }).click();
    assert.equal(await frame.locator('.playback-controls').getAttribute('data-playing'), 'false');
    await card.getByRole('button', { name: 'Cache all frames' }).click();
    releaseView();
    await frame.waitForFunction(() => document.querySelector('.playback-controls')?.dataset.playing === 'true');
    await frame.waitForFunction(() => Number(document.querySelector('.buffering-badge')?.getAttribute('data-view-progress')) === 1);
    assert.ok(Number(await badge.getAttribute('data-progress')) < 1, 'play starts before all other groups are saved');
    assert.match(await card.locator('.buffering-view-status').innerText(), /Current viewpoint — 100 %/);
    assert.match(await card.locator('[data-loading-purpose=cache]').innerText(), /^All frames —/);
    const rail = frame.locator('[role="slider"][aria-valuenow]').first();
    const first = await rail.getAttribute('aria-valuenow');
    await frame.waitForFunction(first => document.querySelector('[role="slider"][aria-valuenow]')?.getAttribute('aria-valuenow') !== first, first);
    if (process.env.CAPTURE) {
      await page.screenshot({ path: resolve(root, `.scratch/cache-stages-${notebook ? 'notebook' : 'desktop'}.png`) });
      if (!notebook) {
        await page.setViewportSize({ width: 390, height: 740 });
        await page.waitForTimeout(250);
        await badge.hover();
        await card.waitFor();
        await page.screenshot({ path: resolve(root, '.scratch/cache-stages-phone.png') });
        await page.setViewportSize({ width: 1000, height: 700 });
        await badge.hover();
      }
    }
    await card.getByRole('button', { name: 'Cancel caching' }).click();
    assert.equal(await frame.locator('.playback-controls').getAttribute('data-playing'), 'true', 'cancel after stage one preserves play');
    await card.getByRole('button', { name: 'Cache all frames' }).click();
    releaseRest();
    await frame.waitForFunction(() => !document.querySelector('.buffering-view-status'), null, { timeout: 60000 });
    assert.equal(await frame.locator('.playback-controls').getAttribute('data-playing'), 'true');
    const stream = await frame.evaluate(() => ({ held: window.cavitas.frameStream().held, budget: window.cavitas.frameStream().budget }));
    assert.ok(stream.held <= stream.budget);
    if (notebook) {
      assert.equal(await frame.evaluate(() => window.origin), 'null');
      await frame.evaluate(() => window.cavitas.setPanel(true));
      const home = frame.locator('.panel-home');
      if (await home.isVisible()) await home.click();
      await frame.locator('.home-tile', { hasText: 'Settings' }).click();
      await frame.locator('.settings-page', { hasText: 'Cache' }).click();
      await frame.waitForSelector('[data-cache="head"]');
      assert.match(await frame.locator('[data-cache="head"]').innerText(), /notebook.s storage/);
    }
    if (process.env.WORKER) assert.ok(await frame.evaluate(() => window.cacheComposed > 0), 'real worker composition replies observed');
    assert.deepEqual(errors, []);
    console.log(`PASS ${notebook ? 'sandboxed notebook' : 'served'}${process.env.WORKER ? ' worker' : ''}: hover, viewpoint-first cache, early playback while all-frame stage waits, cancel/retry before and after handoff, keyboard, parent store, bounded memory`);
    await context.close();
  }
} finally {
  await browser.close();
  server.kill('SIGTERM');
  await new Promise(resolve => server.once('exit', resolve));
  assert.ok(server.exitCode !== null || server.signalCode !== null);
}
