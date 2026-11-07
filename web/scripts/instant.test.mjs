/**
 * Every pane of a notebook split shows one instant.
 *
 * Two panes of one band, stacked, linked: whatever the playhead does, they must
 * show the same picture in every frame the page draws. Checked while a hand
 * scrubs the rail, at rest after it lets go, while the band plays, across a
 * rebuild in the middle of playing (new textures, a new binding), and under a
 * hand on one pane's Properties plot.
 *
 * Each picture is one screenshot of the page, cut into its two panes, so both
 * halves are one frame of the page.
 */
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { pane } from "./panes.mjs";

const REPO = resolve(import.meta.dirname, "../..");
const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

const cell = execFileSync(
  "python",
  [
    "-c",
    `
import sys
from pymatgen.core import Structure
import cavitas
base = Structure.from_file("tests/data/Al_0co2_empty.cif")
def band(name):
    frames = []
    for index in range(12):
        frame = base.copy()
        frame.translate_sites(range(len(frame)), [0.4 * index, 0.15 * index, 0], frac_coords=False, to_unit_cell=False)
        frames.append(frame)
    energy = [-500 + 0.05 * index * (11 - index) for index in range(12)]
    return cavitas.View(frames, title=" ", cavities=False, properties={"energy": energy}, height=320, width="900px")
sys.stdout.write(cavitas.Split(band("a"), band("b"), direction="column", height=680, width="900px")._repr_html_())
`,
  ],
  { cwd: REPO, maxBuffer: 256 * 1024 * 1024 },
).toString();

const host = resolve(REPO, "instant.test.html");
process.on("exit", () => rmSync(host, { force: true }));
writeFileSync(host, `<!doctype html><html><body style="margin:0">${cell}</body></html>`, "utf-8");

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1000, height: 760 } });
const page = await context.newPage();
await page.goto(pathToFileURL(host).href);
let shell = null;
for (let attempt = 0; attempt < 200 && !shell; attempt += 1) {
  await page.waitForTimeout(150);
  for (const frame of page.frames()) {
    if (await frame.evaluate(() => Boolean(window.__CAVITAS_PANES__ && document.querySelectorAll(".shell-pane[data-pane]").length === 2)).catch(() => false)) shell = frame;
  }
}
if (!shell) throw new Error("the split never opened");
await page.waitForTimeout(2500);

const shellBox = await (await shell.frameElement()).boundingBox();
const panes = await shell.evaluate(() =>
  [...document.querySelectorAll(".shell-pane[data-pane]")].map((root) => {
    const box = root.getBoundingClientRect();
    return { x: box.left, y: box.top, width: box.width, height: box.height };
  }),
);
// The middle of each pane's scene: clear of its corner buttons and caption.
const crops = panes.map((box) => ({
  x: Math.round(shellBox.x + box.x + box.width * 0.2),
  y: Math.round(shellBox.y + box.y + box.height * 0.22),
  width: Math.round(box.width * 0.6),
  height: Math.round(box.height * 0.6),
}));

/**
 * Where each pane's atoms stand in one screenshot of the page: the centre of
 * its ink, in pixels of its crop. Two panes at one instant stand at the same
 * place, give or take the pixel each pane's own framing sets them apart by,
 * which is measured at rest; a pane a frame behind stands a frame's travel
 * away, which is several pixels.
 */
async function centres() {
  const shot = (await page.screenshot()).toString("base64");
  return page.evaluate(
    async ([data, boxes]) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const board = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
      const painter = board.getContext("2d");
      painter.drawImage(image, 0, 0);
      return boxes.map((box) => {
        const pixels = painter.getImageData(box.x, box.y, box.width, box.height).data;
        let weight = 0;
        let x = 0;
        let y = 0;
        for (let at = 0; at < pixels.length; at += 4) {
          const ink = 765 - pixels[at] - pixels[at + 1] - pixels[at + 2];
          if (ink < 30) continue;
          const index = at / 4;
          weight += ink;
          x += ink * (index % box.width);
          y += ink * Math.floor(index / box.width);
        }
        return weight ? [x / weight, y / weight] : [NaN, NaN];
      });
    },
    [shot, crops],
  );
}

const rail = await shell.$(".frame-rail");
const railBox = await rail.boundingBox();
const railX = railBox.x + railBox.width / 2;
/** Put the playhead on `frame` of the twelve with a click on the rail, and let it land. */
const railTo = async (frame) => {
  await page.mouse.click(railX, railBox.y + 4 + ((railBox.height - 8) * frame) / 11);
  await page.waitForTimeout(800);
};

const [[ax, ay], [bx, by]] = await centres();
const offset = [bx - ax, by - ay];
// One frame's travel on the page, which "a frame apart" means.
await railTo(1);
const [[ax1, ay1]] = await centres();
const travel = Math.hypot(ax1 - ax, ay1 - ay);
await railTo(0);
console.log(`one frame's travel: ${travel.toFixed(2)} px`);
/** How far apart the two panes' atoms stand, beyond what their framing sets them apart by, in pixels. */
const apart = async () => {
  const [[x0, y0], [x1, y1]] = await centres();
  return Math.hypot(x1 - x0 - offset[0], y1 - y0 - offset[1]);
};

// A tenth of a frame's travel, and never under the pixel each pane's own framing
// wobbles by (measured at 0.1 to 0.65 px while the atoms move).
const TOLERANCE = Math.max(0.1 * travel, 0.8);
const worst = (values) => Math.max(...values);

if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
check("at rest the two panes are one picture", (await apart()) <= TOLERANCE, `${(await apart()).toFixed(2)} px apart`);

const scrubbed = [];
await page.mouse.move(railX, railBox.y + 4);
await page.mouse.down();
for (let step = 1; step <= 16; step += 1) {
  await page.mouse.move(railX, railBox.y + 4 + ((railBox.height - 8) * step) / 16);
  await page.waitForTimeout(20);
  scrubbed.push(await apart());
}
check("while the rail is scrubbed, both panes show one instant", worst(scrubbed) <= TOLERANCE, `worst ${worst(scrubbed).toFixed(2)} px, ${scrubbed.map((v) => v.toFixed(2)).join(" ")}`);
// Let go between two frames, so the page walks the picture to the nearer.
await page.mouse.move(railX, railBox.y + 4 + ((railBox.height - 8) * 5.4) / 11);
await page.waitForTimeout(300);
await page.mouse.up();
// The settle after letting go is one motion, which both panes walk together.
const settling = [];
for (let shot = 0; shot < 10; shot += 1) settling.push(await apart());
check("after letting go, both panes walk to the frame as one", worst(settling) <= TOLERANCE, `worst ${worst(settling).toFixed(2)} px, ${settling.map((v) => v.toFixed(2)).join(" ")}`);
await page.waitForTimeout(1000);

await railTo(0);
const play = async () => shell.locator('button[aria-label^="Play frames"], button[aria-label^="Stop playback"]').first().click();
await play();
const played = [];
for (let shot = 0; shot < 10; shot += 1) {
  await page.waitForTimeout(90);
  played.push(await apart());
}
check("while the band plays, both panes show one instant", worst(played) <= TOLERANCE, `worst ${worst(played).toFixed(2)} px, ${played.map((v) => v.toFixed(2)).join(" ")}`);

// A rebuild in the middle of playing: the atoms drawn larger in both panes
// makes new textures, and so a new binding, while the clock runs.
const paneFrames = [0, 1].map((index) => pane(shell, index));
for (const frame of paneFrames) await frame.evaluate(() => window.cavitas.setSettings({ atomScale: 0.42 })).catch(() => {});
const rebuilt = [];
for (let shot = 0; shot < 8; shot += 1) {
  await page.waitForTimeout(110);
  rebuilt.push(await apart());
}
check("across a rebuild while playing, both panes show one instant", worst(rebuilt.slice(2)) <= TOLERANCE, `worst after it ${worst(rebuilt.slice(2)).toFixed(2)} px, ${rebuilt.map((v) => v.toFixed(2)).join(" ")}`);
await play();
await page.waitForTimeout(1500);
check("stopped, the two panes are one picture", (await apart()) <= TOLERANCE, `${(await apart()).toFixed(2)} px apart`);

// A script in one pane moves the page's playhead, and so every pane.
await railTo(0);
const [[startX, startY]] = await centres();
await paneFrames[0].evaluate(() => window.cavitas.setFrame(4));
await page.waitForTimeout(900);
const [[movedX, movedY]] = await centres();
const went = Math.hypot(movedX - startX, movedY - startY) / travel;
const together = await apart();
check("a script's setFrame in one pane moves both panes", went > 3.5 && together <= TOLERANCE, `${went.toFixed(2)} frames' travel, ${together.toFixed(2)} px apart`);

// A hand on one pane's Properties plot: both panes move at one instant under it.
for (const frame of paneFrames) await frame.evaluate(() => window.cavitas.setPanel(true));
await page.waitForTimeout(400);
for (const frame of paneFrames) {
  const home = frame.locator(".panel-home");
  if (await home.isVisible()) await home.click();
  await frame.locator('nav[aria-label="Panel sections"] button:has-text("Properties")').click();
}
await page.waitForTimeout(1200);
// The panel takes the right of each pane: the atoms stand in the band left of it.
crops.forEach((crop, at) => {
  const box = panes[at];
  crop.x = Math.round(shellBox.x + box.x + box.width * 0.08);
  crop.width = Math.round(box.width * 0.4);
});
{
  const [[x0, y0], [x1, y1]] = await centres();
  offset[0] = x1 - x0;
  offset[1] = y1 - y0;
}
const grip = await paneFrames[0].locator(".property-plot").first().boundingBox();
const plotted = [];
await page.mouse.move(grip.x + 50, grip.y + grip.height / 2);
await page.mouse.down();
for (let step = 1; step <= 14; step += 1) {
  await page.mouse.move(grip.x + 50 + ((grip.width - 100) * step) / 14, grip.y + grip.height / 2);
  await page.waitForTimeout(20);
  plotted.push(await apart());
}
await page.mouse.up();
// A pane a step behind the hand stands a whole step's travel from the other
// (11 frames across 14 steps); the band left of the panel cuts atoms at its
// edge as they slide under it, so the rule here is a third of that.
const stepTravel = (travel * 11) / 14;
check("while one pane's plot is dragged, both panes show one instant", worst(plotted) <= stepTravel / 3, `worst ${worst(plotted).toFixed(2)} px, ${plotted.map((v) => v.toFixed(2)).join(" ")}`);

await browser.close();
const failed = checks.filter((passed) => !passed).length;
console.log(`\n${checks.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
