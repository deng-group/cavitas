/**
 * Whether two builds draw the cavities, and lay out their pages, the same (`spec/rendering/cavities.md`, `spec/panel/interaction.md`).
 *
 * Usage: node scripts/cavity-pictures.check.mjs <before.html bundle> <after.html bundle> SCENES.json [...]
 * Env: BACKENDS (webgl,webgpu), ONLY (a part of a case's name), OUT (a folder for the pictures that differ).
 *
 * Each scene is `{document, selection}` as a view holds them. Every mode, style, colour and setting made by hand is drawn at rest, turned, and part way
 * between two frames of a run or two scenes of a set; the pages of the panel that speak of cavities are drawn too. Two pictures agree when no pixel is further than one level in 255. Exits 1 when any differ.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";

const [before, after, ...files] = process.argv.slice(2);
if (!files.length) throw new Error("usage: cavity-pictures.check.mjs BEFORE_BUNDLE AFTER_BUNDLE SCENES.json [...]");
const bundles = { before: readFileSync(before, "utf8"), after: readFileSync(after, "utf8") };
const scenes = files.map((file) => ({ name: file.replace(/.*[\\/]/, "").replace(/\.json$/, ""), ...JSON.parse(readFileSync(file, "utf8")) }));
const cells = { a: { below: 0, above: 1 }, b: { below: 1, above: 0 }, c: { below: 0, above: 0 } };

const LOOKS = {
  blur: {},
  acrylic: { cavityStyle: "acrylic", cavityHidesBehind: false },
  solid: { cavityStyle: "solid", cavityOpacity: 0.6, cavityBorderWidth: 0.2 },
  blend: { cavityStyle: "solid", cavityBlend: true, cavityOpacity: 0.4 },
  plain: { cavityBorderMode: "none", labelsInFront: false, cavityLabelOpacity: 0.5 },
  size: { cavityColorBy: "size", cavityColorScale: "plasma", saturation: 0.4, cavityTopK: 2 },
  repeated: { repeat: cells, labelPeriodicCavities: true, periodicCavityOpacity: 0.5, cavityHidesBehind: true },
  corner: { window: { origin: [0.5, 0.5, 0.5], offset: [0, 0, 0] } },
  regions: { cavityMode: "regions" },
  "regions-repeated": { cavityMode: "regions", repeat: cells, regionOutline: "silhouette", regionOutlineColor: "#1f2328", cavityColorBy: "size" },
  channels: { cavityMode: "channels", cavityOpacity: 0.7, channelWallColor: "#b08040" },
  pages: { pages: true },
};
/** A picture with a structure in it is longer than this, in base64. */
const DRAWN = 20_000;
const OVERRIDES = { A1: { color: "#ff3b30", opacity: 0.8 }, B1: { hidden: true } };

const page = (bundle, scene, look, backend) => {
  const { byHand, pages, ...settings } = look;
  const style = { ...scene.document.style, panelOpen: false, showChrome: false, showCavities: true, labelCavities: true, ...settings };
  const dressed = (document, index) => document && { ...document, style, ...(byHand ? { cavityOverrides: OVERRIDES } : {}),
    ...(scene.selection ? { selectionIndex: index, selectionRun: "run" } : {}) };
  const boot = { __CAVITAS_RENDERER__: backend, __CAVITAS_SCENE__: dressed(scene.document, 0),
    ...(scene.selection ? { __CAVITAS_SELECTION__: { ...scene.selection, documents: scene.selection.documents.map(dressed) } } : {}) };
  const script = Object.entries(boot).map(([name, value]) => `window.${name}=${JSON.stringify(value).replace(/</g, "\\u003c")};`).join("");
  return bundles[bundle].replace("<head>", () => `<head><script>${script}</script>`);
};

const cases = scenes.flatMap((scene) => Object.entries({ ...LOOKS, "by-hand": { byHand: true }, "regions-by-hand": { byHand: true, cavityMode: "regions" } })
  .flatMap(([name, look]) => (process.env.BACKENDS ?? "webgl,webgpu").split(",").map((backend) => ({ name: `${scene.name} ${name} ${backend}`, scene, look, backend }))))
  .filter(({ name }) => name.includes(process.env.ONLY ?? ""));

const server = createServer((request, response) => {
  const [, bundle, at] = request.url.split("/");
  const { scene, look, backend } = cases[Number(at)] ?? {};
  response.setHeader("content-type", "text/html");
  response.end(scene ? page(bundle, scene, look, backend) : "");
});
await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch(gpuLaunch());

async function pictures(bundle, at) {
  const context = await browser.newContext({ viewport: cases[at].look.pages ? { width: 1100, height: 900 } : { width: 640, height: 480 } });
  const tab = await context.newPage();
  const errors = [];
  tab.setDefaultTimeout(60_000);
  tab.on("pageerror", (error) => errors.push(String(error)));
  await tab.goto(`${origin}/${bundle}/${at}`);
  await tab.waitForFunction(() => window.cavitas?.ready, null, { timeout: 120_000 });
  await tab.evaluate(() => window.cavitas.ready());
  const taken = {};
  const take = async (name) => {
    await tab.evaluate(() => window.cavitas.settled?.());
    // WebGPU presents a picture some frames after it is asked for: the one that stands is the one taken.
    let last = "";
    for (let tries = 0; tries < 40; tries += 1) {
      await tab.waitForTimeout(400);
      await tab.evaluate(() => window.cavitas.renderer().draw(true));
      const now = (await tab.screenshot()).toString("base64");
      if (now === last && now.length > DRAWN) break;
      last = now;
    }
    taken[name] = last;
  };
  await take("rest");
  await tab.evaluate(() => { const viewer = window.cavitas.renderer(), view = viewer.getView(); viewer.setView([...view.slice(0, 3), view[3] * 0.7, 0.2, 0.3, 0.1, Math.sqrt(1 - 0.14)]); });
  await take("turned");
  const { scene, look } = cases[at];
  if (look.pages) {
    await tab.evaluate(() => window.cavitas.setPanel(true, "home"));
    await take("home");
    await tab.evaluate(() => window.cavitas.setPanel(true, "cavities"));
    await take("cavities");
    for (const fold of ["Probe", "Cavity markers", "Colour", "Tags", "Copies"]) await tab.locator(`button[aria-expanded="false"]:has-text("${fold}")`).first().click({ timeout: 1_000 }).catch(() => {});
    await tab.evaluate(() => { for (const box of document.querySelectorAll(".scroll-stable")) box.scrollTop = 0; });
    await take("folds");
    await tab.evaluate(() => { for (const box of document.querySelectorAll(".scroll-stable")) box.scrollTop = 1e6; });
    await take("list");
    await tab.locator('button[aria-label^="Open A1"]').first().evaluate((button) => button.click());
    await take("one");
    await tab.locator('button[aria-label^="Back to cavities"]').evaluate((button) => button.click());
    await tab.locator('button[aria-label^="Hide A1"], button[aria-label^="Show A1"]').first().evaluate((button) => button.click());
    await take("hidden");
    await tab.evaluate(() => window.cavitas.setPanel(true, "structure"));
    await take("structure");
  } else if (scene.selection) {
    await tab.evaluate(() => window.cavitas.setFrame?.(2));
    await take("scene-2");
  } else if (scene.document.frames) {
    await tab.evaluate(() => window.cavitas.setFrame(3));
    await take("frame-3");
    await tab.evaluate(() => window.cavitas.setPhase(3, 4, 0.4));
    await take("between");
  }
  taken.markers = JSON.stringify(await tab.evaluate(() => window.cavitas.markers()));
  await context.close();
  return { taken, errors };
}

const compare = await browser.newPage();
const furthest = (one, other) => compare.evaluate(async ([one, other]) => {
  const read = async (data) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height), context = canvas.getContext("2d");
    context.drawImage(bitmap, 0, 0);
    return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
  };
  const a = await read(one), b = await read(other);
  let most = 0, moved = 0, colours = new Set();
  for (let at = 0; at < a.length; at += 1) {
    const apart = Math.abs(a[at] - b[at]);
    most = Math.max(most, apart);
    if (apart > 1) moved += 1;
    if (at % 4 === 0) colours.add((a[at] << 16) | (a[at + 1] << 8) | a[at + 2]);
  }
  return { most, moved, colours: colours.size };
}, [one, other]);

let failed = 0;
const lanes = Number(process.env.LANES ?? 4);
let next = 0;
await Promise.all(Array.from({ length: lanes }, async () => {
  while (next < cases.length) {
    const at = next++, { name } = cases[at];
    try {
      const old = await pictures("before", at), now = await pictures("after", at);
      const said = [];
      for (const shot of Object.keys(old.taken)) {
        if (shot === "markers") { if (old.taken.markers !== now.taken.markers) said.push(`markers stand elsewhere: ${old.taken.markers} ${now.taken.markers}`); continue; }
        const { most, moved, colours } = await furthest(old.taken[shot], now.taken[shot]);
        if (colours < 50) said.push(`${shot}: nothing drawn`);
        if (most > 1) {
          said.push(`${shot}: ${moved} values up to ${most} apart`);
          if (process.env.OUT) {
            mkdirSync(process.env.OUT, { recursive: true });
            for (const [which, from] of [["before", old], ["after", now]]) writeFileSync(join(process.env.OUT, `${name} ${shot} ${which}.png`.replaceAll(" ", "-")), Buffer.from(from.taken[shot], "base64"));
          }
        }
      }
      if (now.errors.length) said.push(now.errors.join("; "));
      failed += said.length ? 1 : 0;
      console.log(`${said.length ? "FAIL" : "PASS"}  ${name}${said.length ? `  ${said.join(" | ")}` : ""}`);
    } catch (error) {
      failed += 1;
      console.log(`FAIL  ${name}  ${error.message.split("\n").slice(0, 4).join(" ")}`);
    }
  }
}));
await browser.close();
server.close();
console.log(failed ? `${failed} of ${cases.length} cases differ` : `${cases.length} cases alike`);
process.exit(failed ? 1 : 0);
