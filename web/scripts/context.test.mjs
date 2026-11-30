/**
 * What happens when the GPU takes the canvas away, which it does unasked.
 *
 * A browser keeps a fixed number of live WebGL contexts and drops the oldest
 * when the next one is asked for -- sixteen per renderer process in Chromium,
 * thirty-two across the whole of Firefox. A notebook is one viewer per cell, so
 * that ceiling is a count of cells rather than a hypothesis, and what it looks
 * like when it is reached is nothing at all: no error, no console line, just a
 * frame that stops drawing and keeps whatever it last painted.
 *
 * So it is provoked here rather than waited for. `WEBGL_lose_context` is the
 * extension the specification provides for exactly this, and the two calls
 * below are the same two events the browser raises on its own.
 *
 * Three claims:
 *
 * 1. Losing the context is survived. Nothing throws, and the page is still
 *    there to be asked.
 * 2. Getting it back redraws the scene, without anybody touching the document.
 *    That is the half a renderer does not get for free: three re-uploads what
 *    is still hanging off its scene, and `Viewport.tsx` has to be told to build
 *    the scene again at all.
 * 3. What comes back is the picture, not an empty canvas. Asked of the pixels
 *    rather than of a hash: a dead context leaves a canvas of one colour, and
 *    "one colour" is the question, not "different from before".
 *
 * Usage: node scripts/context.test.mjs [page.html]
 */
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const [source = "../scene.html"] = process.argv.slice(2);
const url = pathToFileURL(resolve(source)).href;

const checks = [];
const check = (name, passed, detail = "") =>
  checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
await context.addInitScript(() => {
  window.__CAVITAS_RENDERER__ = "webgl";
});
const page = await context.newPage();
await page.goto(url, { waitUntil: "networkidle" });
await page.waitForSelector("canvas", { timeout: 20_000 });
await page.waitForTimeout(1500);

/** A cheap checksum of the whole frame, as `drive.mjs` takes one. */
const canvasHash = () =>
  page.evaluate(() => {
    const node = document.querySelector("canvas");
    if (!node) return "";
    window.cavitas?.renderer?.()?.draw();
    const text = node.toDataURL();
    let hash = 0;
    for (let index = 0; index < text.length; index += 1) {
      hash = (hash * 31 + text.charCodeAt(index)) | 0;
    }
    return `${text.length}:${hash}`;
  });

/**
 * Whether the canvas has anything on it.
 *
 * A blank canvas is the failure this is about, and it is not one a hash can
 * name on its own: a lost context leaves a picture that is uniform, and a
 * uniform picture compresses to a data URL far shorter than a structure does.
 */
const painted = async () =>
  page.evaluate(() => {
    const node = document.querySelector("canvas");
    const read = document.createElement("canvas");
    read.width = node.width;
    read.height = node.height;
    const ink = read.getContext("2d");
    window.cavitas?.renderer?.()?.draw();
    ink.drawImage(node, 0, 0);
    const { data } = ink.getImageData(0, 0, read.width, read.height);
    const first = [data[0], data[1], data[2]];
    for (let at = 0; at < data.length; at += 4) {
      if (data[at] !== first[0] || data[at + 1] !== first[1] || data[at + 2] !== first[2]) {
        return true;
      }
    }
    return false;
  });

const drawn = await canvasHash();
check("the scene draws before anything is taken away", await painted(), drawn);

const extension = await page.evaluate(() => {
  const node = document.querySelector("canvas");
  const gl = node.getContext("webgl2") ?? node.getContext("webgl");
  return Boolean(gl?.getExtension("WEBGL_lose_context"));
});

if (!extension) {
  check("WEBGL_lose_context is available, so the loss can be provoked", false);
} else {
  const events = await page.evaluate(() => {
    const node = document.querySelector("canvas");
    window.__seen = { lost: 0, restored: 0 };
    node.addEventListener("webglcontextlost", () => (window.__seen.lost += 1));
    node.addEventListener("webglcontextrestored", () => (window.__seen.restored += 1));
    const gl = node.getContext("webgl2") ?? node.getContext("webgl");
    // Kept, because a lost context answers `getExtension` with null and the
    // handle that puts it back would be gone with it.
    window.__loseContext = gl.getExtension("WEBGL_lose_context");
    window.__loseContext.loseContext();
    return true;
  });
  check("the context can be taken away", events);
  await page.waitForTimeout(400);

  check(
    "the page survives losing it",
    (await page.evaluate(() => window.__seen.lost)) === 1,
    `${await page.evaluate(() => window.__seen.lost)} lost`,
  );
  // A viewer on screen asks for its context back at once
  // (spec/rendering/contexts.md): the browser never hands an evicted context
  // back by itself, and a split waiting for it stood grey.
  check(
    "a viewer on screen asks for it back at once",
    (await page.evaluate(() => window.__seen.restored)) === 1,
    `${await page.evaluate(() => window.__seen.restored)} restored`,
  );
  // The whole point. Nothing about the document changed, so a viewer that only
  // rebuilds when the scene does would sit here empty for ever.
  check("and the scene is drawn again without being asked", await painted());
}

await browser.close();
console.log(checks.join("\n"));
process.exit(checks.some((line) => line.startsWith("FAIL")) ? 1 : 0);
