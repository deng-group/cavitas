/**
 * Whether two builds of the viewer draw the same picture, pixel by pixel.
 *
 * Usage: node scripts/picture-diff.mjs <before.html bundle> <after.html bundle> [OUTDIR]
 *
 * Each case is a scene document with a style, drawn from a few views (as
 * fitted, turned, zoomed in until the atoms are large, and until they are a
 * few radii from the camera) into a fixed canvas
 * and read back with `readPixels`. The two bundles draw the same cases and the
 * difference is counted per case: how many pixels moved and by how much at
 * most. A renderer change meant to be invisible at rest — a different way of
 * submitting the same imposters, a detail level that is full at rest — has to
 * come out empty here, or nearly so and then be looked at. With OUTDIR, every
 * picture is also written as a PNG to compare by eye.
 *
 * `DOCUMENTS` adds scene documents as cases; `AFTER_DOCUMENTS`, in the same
 * order, gives the after bundle a different file of the same scene — a packed
 * twin of a records document, to show the two forms draw the same picture.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright";

const HERE = import.meta.dirname;
const [before, after, outdir] = process.argv.slice(2);
if (!before || !after) throw new Error("usage: picture-diff.mjs BEFORE_BUNDLE AFTER_BUNDLE [OUTDIR]");
if (outdir) mkdirSync(outdir, { recursive: true });

const contacts = JSON.parse(readFileSync(resolve(HERE, "contacts.fixture.json"), "utf8")).document;
const CASES = [
  { name: "contacts", document: contacts, style: {} },
  { name: "contacts-outline", document: contacts, style: { showOutline: true, showGuestEdge: true } },
  { name: "contacts-perspective", document: contacts, style: { projection: "perspective", fog: 0 } },
  { name: "contacts-polyhedra", document: contacts, style: { showPolyhedra: true, showUnitCell: true } },
];
const twins = process.env.AFTER_DOCUMENTS?.split(",").filter(Boolean) ?? [];
(process.env.DOCUMENTS?.split(",").filter(Boolean) ?? []).forEach((extra, index) => {
  const document = JSON.parse(readFileSync(extra, "utf8"));
  const twin = twins[index] ? JSON.parse(readFileSync(twins[index], "utf8")) : undefined;
  const name = extra.replace(/.*\//, "").replace(/\.json$/, "");
  CASES.push({ name, document, twin, style: {} });
  CASES.push({ name: `${name}-perspective`, document, twin, style: { projection: "perspective", showOutline: true } });
});

function pageOf(bundle, document, style) {
  const scene = { ...document, style: { ...document.style, ...style, panelOpen: false, showChrome: false } };
  const script = `<script>window.__CAVITAS_SCENE__=${JSON.stringify(scene)};</script>`;
  return bundle.replace("<head>", `<head>${script}`);
}

async function pictures(browser, bundlePath, twinned = false) {
  const bundle = readFileSync(bundlePath, "utf8");
  const out = {};
  for (const { name, document, twin, style } of CASES) {
    const html = pageOf(bundle, twinned && twin ? twin : document, style);
    const server = createServer((_, response) => {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(html);
    });
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const page = await browser.newPage({ viewport: { width: 720, height: 540 } });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.cavitas?.renderer?.());
    await page.evaluate(() => window.cavitas.setChrome(false));
    await page.waitForTimeout(1500);
    const shots = await page.evaluate(() => {
      const viewer = window.cavitas.renderer();
      const fitted = viewer.getView();
      const turn = (view, [ax, ay, az], degrees) => {
        const half = (degrees * Math.PI) / 360;
        const [x, y, z, w] = view.slice(4);
        const [bx, by, bz, bw] = [ax * Math.sin(half), ay * Math.sin(half), az * Math.sin(half), Math.cos(half)];
        return [...view.slice(0, 4),
          bw * x + bx * w + by * z - bz * y,
          bw * y - bx * z + by * w + bz * x,
          bw * z + bx * y - by * x + bz * w,
          bw * w - bx * x - by * y - bz * z];
      };
      const turned = turn(turn(fitted, [1, 0, 0], 40), [0, 1, 0], 30);
      const close = [...turned.slice(0, 3), turned[3] * 0.35, ...turned.slice(4)];
      // The camera stands 150 - distance from the pivot (`CAMERA_Z`); this puts it at 6% of that,
      // atoms a few radii away, where a perspective atom's silhouette leans furthest out of its quad.
      const near = [...turned.slice(0, 3), 150 - 0.06 * (150 - turned[3]), ...turned.slice(4)];
      const canvas = viewer.getCanvas();
      const gl = canvas.getContext("webgl2");
      const read = () => {
        const pixels = new Uint8Array(canvas.width * canvas.height * 4);
        gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        let text = "";
        for (let at = 0; at < pixels.length; at += 32768) text += String.fromCharCode(...pixels.subarray(at, at + 32768));
        return { width: canvas.width, height: canvas.height, pixels: btoa(text), png: canvas.toDataURL("image/png") };
      };
      const shot = {};
      for (const [label, view] of [["fitted", fitted], ["turned", turned], ["close", close], ["near", near]]) {
        viewer.setView(view);
        viewer.draw();
        shot[label] = read();
      }
      return shot;
    });
    for (const [label, shot] of Object.entries(shots)) out[`${name}/${label}`] = shot;
    await page.close();
    server.close();
  }
  return out;
}

const browser = await chromium.launch();
const left = await pictures(browser, before);
const right = await pictures(browser, after, true);
await browser.close();

let worst = 0;
for (const key of Object.keys(left)) {
  const a = Buffer.from(left[key].pixels, "base64");
  const b = Buffer.from(right[key].pixels, "base64");
  if (a.length !== b.length) {
    console.log(`${key}: sizes differ, ${left[key].width}x${left[key].height} against ${right[key].width}x${right[key].height}`);
    worst = 255;
    continue;
  }
  let moved = 0;
  let most = 0;
  for (let at = 0; at < a.length; at += 4) {
    const step = Math.max(Math.abs(a[at] - b[at]), Math.abs(a[at + 1] - b[at + 1]), Math.abs(a[at + 2] - b[at + 2]), Math.abs(a[at + 3] - b[at + 3]));
    if (step > 0) moved += 1;
    most = Math.max(most, step);
  }
  worst = Math.max(worst, most);
  console.log(`${key}: ${moved} of ${a.length / 4} pixels differ, by at most ${most}`);
  if (outdir) {
    const file = key.replace("/", "-");
    writeFileSync(`${outdir}/${file}-before.png`, Buffer.from(left[key].png.split(",")[1], "base64"));
    writeFileSync(`${outdir}/${file}-after.png`, Buffer.from(right[key].png.split(",")[1], "base64"));
  }
}
console.log(worst === 0 ? "identical" : `largest step ${worst}`);
