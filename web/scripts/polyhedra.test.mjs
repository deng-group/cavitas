/**
 * Coordination polyhedra drawn from records and from packed columns are one picture.
 *
 * `polyhedra.fixture.json` holds the aluminium framework's cell with its
 * octahedra twice, as records and as Python packs a large scene
 * (`tests/test_viewer_document_codec.py` writes it). The committed bundle draws
 * each from a few views; the pixels must be identical, and must differ from the
 * same scene with the polyhedra switched off, so the solids are on screen.
 *
 * Usage: node scripts/polyhedra.test.mjs [bundle.html]
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";

const HERE = import.meta.dirname;
const [bundlePath = resolve(HERE, "../../cavitas/studio/assets/cavitas-ui.html")] = process.argv.slice(2);
const bundle = readFileSync(bundlePath, "utf8");
const fixture = JSON.parse(readFileSync(resolve(HERE, "polyhedra.fixture.json"), "utf8"));

const checks = [];
const check = (name, passed, detail = "") => checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);

async function pictures(browser, document, style) {
  const scene = { ...document, style: { ...document.style, ...style, panelOpen: false, showChrome: false } };
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setContent(bundle.replace("<head>", `<head><script>window.__CAVITAS_SCENE__=${JSON.stringify(scene)};</script>`));
  await page.waitForFunction(() => window.cavitas?.renderer?.(), null, { timeout: 20_000 });
  await page.waitForTimeout(1000);
  const shots = await page.evaluate(() => {
    const viewer = window.cavitas.renderer();
    const fitted = viewer.getView();
    const half = Math.PI / 8;
    const [x, y, z, w] = fitted.slice(4);
    const [s, c] = [Math.sin(half), Math.cos(half)];
    const turned = [...fitted.slice(0, 4), c * x + s * w, c * y - s * z, c * z + s * y, c * w - s * x];
    const canvas = viewer.getCanvas();
    const gl = canvas.getContext("webgl2");
    return [fitted, turned].map((view) => {
      viewer.setView(view);
      viewer.draw();
      const pixels = new Uint8Array(canvas.width * canvas.height * 4);
      gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let text = "";
      for (let at = 0; at < pixels.length; at += 32768) text += String.fromCharCode(...pixels.subarray(at, at + 32768));
      return text;
    });
  });
  await page.close();
  return { shots, errors };
}

const browser = await chromium.launch();
const records = await pictures(browser, fixture.records, {});
const packed = await pictures(browser, fixture.packed, {});
const bare = await pictures(browser, fixture.packed, { showPolyhedra: false });
await browser.close();

check("the packed scene opens without an error", packed.errors.length === 0, packed.errors.join("; "));
check("the records scene opens without an error", records.errors.length === 0, records.errors.join("; "));
records.shots.forEach((shot, view) => {
  check(`view ${view}: packed polyhedra draw the records' picture, pixel for pixel`, shot === packed.shots[view]);
  check(`view ${view}: the polyhedra are on screen`, shot !== bare.shots[view]);
});

console.log(checks.join("\n"));
if (checks.some((line) => line.startsWith("FAIL"))) process.exit(1);
