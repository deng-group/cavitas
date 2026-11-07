/**
 * Whether two screenshots are the same picture, and where they are not.
 *
 * The renderer is pinned by pixel diffs rather than by unit tests, because what
 * a rasteriser does is not a property any arithmetic in this repository can
 * assert -- so "is this change invisible?" is the question asked most often
 * while porting, and it needs an answer that is not a person squinting at two
 * PNGs. A count of zero differing pixels is the only form of "identical" worth
 * saying out loud.
 *
 * Decoding goes through the browser's own PNG decoder rather than a library,
 * for the reason the rest of this directory drives a real browser: the pixels
 * that matter are the ones a browser produced, and a second decoder is a second
 * thing that can disagree. Chromium is already here.
 *
 * A bounding box is reported beside the count because *where* two renders
 * differ is most of the diagnosis -- a band down one edge is a resize, a halo
 * around every atom is a lighting change, and scattered singles are a sort
 * order. `--write` leaves a mask of the differing pixels to look at.
 *
 * Usage: node scripts/diff.mjs <before.png> <after.png> [--write <mask.png>]
 */
import { chromium } from "playwright";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const args = process.argv.slice(2);
const write = args.indexOf("--write");
const mask = write >= 0 ? args[write + 1] : null;
const [before, after] = args.filter(
  (value, at) => write < 0 || (at !== write && at !== write + 1),
);

if (!before || !after) {
  console.error("usage: node scripts/diff.mjs <before.png> <after.png> [--write <mask.png>]");
  process.exit(2);
}

const asData = (path) => `data:image/png;base64,${readFileSync(resolve(path)).toString("base64")}`;

const browser = await chromium.launch();
const tab = await (await browser.newContext()).newPage();

const found = await tab.evaluate(
  async ([one, two, wanted]) => {
    const load = (source) =>
      new Promise((ok, no) => {
        const image = new Image();
        image.onload = () => ok(image);
        image.onerror = () => no(new Error("that is not a PNG this browser can read"));
        image.src = source;
      });

    const [first, second] = await Promise.all([load(one), load(two)]);
    if (first.width !== second.width || first.height !== second.height) {
      return {
        size: `${first.width}x${first.height} against ${second.width}x${second.height}`,
      };
    }

    const pixels = (image) => {
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, image.width, image.height);
    };

    const here = pixels(first).data;
    const there = pixels(second).data;
    // The mask is written whether or not it is asked for -- it is one buffer of
    // the size already being walked, and building it inside the walk is free
    // where a second pass over four million pixels is not.
    const marks = new Uint8ClampedArray(here.length);

    let differing = 0;
    let worst = 0;
    let total = 0;
    let left = Infinity;
    let top = Infinity;
    let right = -1;
    let bottom = -1;

    for (let at = 0; at < here.length; at += 4) {
      let apart = 0;
      // Alpha is compared too: a pixel that changed only its transparency is a
      // pixel that will composite differently over whatever is behind it.
      for (let channel = 0; channel < 4; channel += 1) {
        apart = Math.max(apart, Math.abs(here[at + channel] - there[at + channel]));
      }
      if (!apart) continue;
      differing += 1;
      total += apart;
      worst = Math.max(worst, apart);
      marks[at] = 255;
      marks[at + 3] = 255;
      const x = (at / 4) % first.width;
      const y = Math.floor(at / 4 / first.width);
      if (x < left) left = x;
      if (y < top) top = y;
      if (x > right) right = x;
      if (y > bottom) bottom = y;
    }

    const report = {
      width: first.width,
      height: first.height,
      pixels: here.length / 4,
      differing,
      worst,
      mean: differing ? total / differing : 0,
      box: right < 0 ? null : { left, top, right, bottom },
    };

    if (!wanted || !differing) return report;

    const canvas = new OffscreenCanvas(first.width, first.height);
    canvas.getContext("2d").putImageData(new ImageData(marks, first.width, first.height), 0, 0);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return { ...report, mask: btoa(binary) };
  },
  [asData(before), asData(after), Boolean(mask)],
);

await browser.close();

if (found.size) {
  console.log(`different sizes: ${found.size}`);
  process.exit(1);
}

if (found.mask && mask) {
  writeFileSync(resolve(mask), Buffer.from(found.mask, "base64"));
  console.log(`mask: ${mask}`);
}

const share = ((found.differing / found.pixels) * 100).toFixed(4);
console.log(
  found.differing
    ? `${found.differing} of ${found.pixels} pixels differ (${share}%), worst ${found.worst}, ` +
        `mean ${found.mean.toFixed(1)}, within ${found.box.left},${found.box.top} ` +
        `to ${found.box.right},${found.box.bottom}`
    : `identical: 0 of ${found.pixels} pixels differ`,
);

process.exit(found.differing ? 1 : 0);
