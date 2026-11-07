/**
 * A notebook holding many viewers, as Run All leaves one.
 *
 * Three split cells of six panes and fourteen lone viewers, laid one after
 * another in one document the way a notebook lays its outputs. A browser keeps
 * sixteen live WebGL contexts in a process and takes the oldest away for the
 * seventeenth, so a page like this one is where a viewer already drawn loses
 * its picture to a cell further down. The top viewer is dragged while the rest
 * are still opening: it must keep its context and keep turning.
 */
import { chromium } from "playwright";
import { pane } from "./panes.mjs";
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const REPO = resolve(import.meta.dirname, "../..");
const SPLITS = 3;
const PANES = 6;
const LONE = 14;
const VIEWERS = SPLITS * PANES + LONE;
const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

const cells = JSON.parse(
  execFileSync(
    "python",
    [
      "-c",
      `
import json, sys
from pymatgen.core import Structure
import cavitas
base = Structure.from_file("tests/data/Al_0co2_empty.cif")
def band(name):
    frames = []
    for index in range(3):
        frame = base.copy()
        frame.translate_sites(range(len(frame)), [0, 0, 0.2 * index], frac_coords=False)
        frames.append((frame, {"locator": f"{index:02d}", "image": index}))
    return cavitas.View(frames, query=f"{name} band", sort="image", title=name, height=360, width="900px")
splits = [cavitas.Split(*[band(f"s{s}p{p}") for p in range(${PANES})], height=360, width="900px") for s in range(${SPLITS})]
lone = [band(f"v{v}") for v in range(${LONE})]
# A split, then lone viewers, as a notebook puts a plot or two between its splits.
cells = []
for s, split in enumerate(splits):
    cells += [split] + lone[s * len(lone) // len(splits):(s + 1) * len(lone) // len(splits)]
sys.stdout.write(json.dumps([cell._repr_html_() for cell in cells]))
`,
    ],
    { cwd: REPO, maxBuffer: 256 * 1024 * 1024 },
  ).toString(),
);

const host = resolve(REPO, "many.test.html");
process.on("exit", () => rmSync(host, { force: true }));
writeFileSync(host, `<!doctype html><html><body>${cells.join("")}</body></html>`, "utf-8");

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
// Every frame counts the contexts it makes and the ones it loses.
await context.addInitScript(() => {
  const stats = { made: 0, canvases: [] };
  window.__glStats = stats;
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    const made = getContext.call(this, kind, ...rest);
    if (made && /webgl/.test(kind) && !this.__counted) {
      this.__counted = true;
      stats.made += 1;
      stats.canvases.push(made);
    }
    return made;
  };
});
const page = await context.newPage();
const errors = [];
const tooMany = [];
page.on("pageerror", (error) => errors.push(String(error)));
page.on("console", (message) => {
  if (/too many active webgl contexts/i.test(message.text())) tooMany.push(message.text());
});
const started = Date.now();
await page.goto(pathToFileURL(host).href);

/**
 * The viewers a frame has started, read without asking `window.cavitas`, which
 * would start them: a lone viewer, or each pane of a split whose scene is up.
 */
const startedIn = (frame) =>
  frame
    .evaluate(() => {
      if (!document.getElementById("cavitas-root")?.childElementCount) return [];
      const split = window.__CAVITAS_PANES__;
      if (!split) return [{ title: window.__CAVITAS_SCENE__?.title ?? null, index: null }];
      return [...document.querySelectorAll(".shell-pane[data-pane]")].map((element, index) => ({
        title: element.childElementCount ? (split.panes[index]?.scene?.title ?? null) : null,
        index,
      }));
    })
    .catch(() => []);

/** Every viewer started on the page, by title: its frame, and its pane where it is one. */
async function viewers() {
  const found = {};
  for (const frame of page.frames()) {
    for (const { title, index } of await startedIn(frame)) if (title) found[title] = { frame, index };
  }
  return found;
}

/** Each cell's document — a lone viewer or a split's page, not a pane — and whether it is on screen and started. */
async function cellsNow() {
  const outer = await page.evaluate(() => innerHeight);
  const found = [];
  for (const frame of page.frames()) {
    const state = await frame
      .evaluate(() => {
        if (!document.getElementById("cavitas-root")) return null;
        return { started: document.getElementById("cavitas-root").childElementCount > 0 };
      })
      .catch(() => null);
    if (!state) continue;
    const box = await (await frame.frameElement()).boundingBox();
    found.push({ ...state, onScreen: box !== null && box.y < outer && box.y + box.height > 0 });
  }
  return found;
}

await page.waitForTimeout(3000);
const opened = await cellsNow();
const early = opened.filter((cell) => cell.started && !cell.onScreen).length;
const waiting = opened.filter((cell) => !cell.started && cell.onScreen).length;
console.log(`after load: ${opened.length} cells, ${opened.filter((cell) => cell.started).length} started, ${opened.filter((cell) => cell.onScreen).length} on screen`);
check("the cells out of sight wait to be seen", early === 0, `${early} started out of sight`);
check("and the cells on screen start", waiting === 0, `${waiting} on screen still waiting`);

// Down the notebook a screen at a time: each cell starts as it comes into view.
let late = 0;
const beforeScroll = tooMany.length;
const height = await page.evaluate(() => document.body.scrollHeight);
for (let y = 0; y <= height; y += 600) {
  await page.evaluate((y) => scrollTo(0, y), y);
  await page.waitForTimeout(1000);
  late += (await cellsNow()).filter((cell) => cell.onScreen && !cell.started).length;
}
check("a cell scrolled to starts within a second", late === 0, `${late} late`);
check("scrolling through a screen a second takes no context away", tooMany.length === beforeScroll, `${tooMany.length - beforeScroll} taken`);
const scrolledThrough = tooMany.length;
await page.evaluate(() => scrollTo(0, 0));

// The top pane.
let top = null;
for (let attempt = 0; attempt < 400 && !top; attempt += 1) {
  const found = (await viewers()).s0p0;
  if (found) top = pane(found.frame, found.index);
  else await page.waitForTimeout(50);
}
check("the top pane opens", top !== null, `${Date.now() - started} ms`);

/** Each viewer on the page: its title, whether it is on screen, and whether it holds a live context. */
async function holding() {
  const found = [];
  const outer = await page.evaluate(() => innerHeight);
  for (const [title, { frame, index }] of Object.entries(await viewers())) {
    const element = index === null ? await frame.frameElement() : await pane(frame, index).frameElement();
    const box = await element.boundingBox();
    const onScreen = box !== null && box.y < outer && box.y + box.height > 0;
    // A pane of a split draws through its split's one context.
    const live = await frame.evaluate(() => window.__glStats.canvases.some((gl) => !gl.isContextLost())).catch(() => false);
    found.push({ title, onScreen, live });
  }
  return found;
}

let all = {};
for (let attempt = 0; attempt < 400 && Object.keys(all).length < VIEWERS; attempt += 1) {
  all = await viewers();
  if (Object.keys(all).length < VIEWERS) await page.waitForTimeout(150);
}
console.log(`opened ${Object.keys(all).length}/${VIEWERS} in ${Date.now() - started} ms`);
check("every viewer opens", Object.keys(all).length === VIEWERS);
let contexts = 0;
for (const frame of page.frames()) contexts += await frame.evaluate(() => window.__glStats.made).catch(() => 0);
check("each cell makes one context, however many panes it holds", contexts === opened.length, `${contexts} for ${opened.length} cells`);

const summary = (state) => {
  const seen = state.filter((viewer) => viewer.onScreen);
  return {
    seen: seen.length,
    dark: seen.filter((viewer) => !viewer.live).map((viewer) => viewer.title),
    live: state.filter((viewer) => viewer.live).length,
    stray: state.filter((viewer) => viewer.live && !viewer.onScreen).map((viewer) => viewer.title),
  };
};
/** The page once the cells scrolled past have given theirs back, or as it stands after eight seconds. */
async function settledHolding() {
  let state = summary(await holding());
  for (const began = Date.now(); state.live !== state.seen && Date.now() - began < 8000; ) {
    await page.waitForTimeout(250);
    state = summary(await holding());
  }
  return state;
}
const atTop = await settledHolding();
console.log(`at the top: ${atTop.seen} on screen, ${atTop.live} contexts live`);
check("every viewer on screen holds a live context", atTop.dark.length === 0, atTop.dark.join(" "));
check("the viewers out of sight hold none", atTop.live === atTop.seen, `${atTop.live} live for ${atTop.seen} on screen ${atTop.stray.join(" ")}`);

await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
await page.waitForTimeout(1000);
const atBottom = await settledHolding();
console.log(`at the bottom: ${atBottom.seen} on screen, ${atBottom.live} contexts live`);
check("scrolled to the bottom, the viewers there hold one", atBottom.dark.length === 0, atBottom.dark.join(" "));
check("and the ones scrolled away gave theirs back", atBottom.live === atBottom.seen, `${atBottom.live} live for ${atBottom.seen} on screen`);

await page.evaluate(() => scrollTo(0, 0));
await page.waitForTimeout(1500);
const back = summary(await holding());
check("scrolled back, the top viewers hold one again", back.dark.length === 0, back.dark.join(" "));
const drawn = await top.evaluate(() => window.cavitas.renderer() !== null && !document.querySelector("canvas").style.background);
check("and the top pane has drawn again, over its stand-in", drawn);

check("the browser never takes a context away, at load or at either end", tooMany.length === scrolledThrough && beforeScroll === 0, `${beforeScroll} at load, ${tooMany.length - scrolledThrough} after`);
check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));

await browser.close();
const failed = checks.filter((passed) => !passed).length;
console.log(failed ? `${failed} of ${checks.length} checks failed` : `all ${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
