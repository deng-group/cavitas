/**
 * How a page opens: the marks it keeps, the one picture it shows first, and
 * what waits until after that picture.
 *
 * A split page of three bands on screen and two put away, as the 44c5b
 * notebook opens one, served and in a notebook's sandbox. Checked: the page's
 * timeline has every mark of every pane on screen; the panes stay see-through
 * until each has drawn the view the page opens on, and from the first frame
 * anything is seen no pane's camera moves; the panes put away are not loaded
 * at all, since nobody has shown them. And a lone viewer on a card that compiles its programs in
 * parallel (the extension stood in for here, since software GL has none)
 * still draws, and only once they are compiled.
 */
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const REPO = resolve(import.meta.dirname, "../..");
const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

const built = JSON.parse(
  execFileSync(
    "python",
    [
      "-c",
      `
import json, sys
from pymatgen.core import Structure
import cavitas
base = Structure.from_file("tests/data/Al_0co2_empty.cif")
def band(name, reach):
    frames = []
    for index in range(5):
        frame = base.copy()
        frame.translate_sites(range(len(frame)), [0, 0, reach * index / 5], frac_coords=False)
        frames.append((frame, {"locator": f"{index:02d}", "image": index}))
    return cavitas.View(frames, query=f"{name} band", sort="image", title=name, background_color="#000000")
def split():
    return cavitas.Split(*(band(name, 0.2 * (at + 1)) for at, name in enumerate("abcde")), show=("a", "b", "c"), grid=(1, 3))
lone = cavitas.View(base, title="lone")
json.dump({"served": split().page_html(), "notebook": split()._repr_html_(), "lone": lone.page_html()}, sys.stdout)
`,
    ],
    { cwd: REPO, maxBuffer: 64 * 1024 * 1024 },
  ).toString(),
);

const pages = { "/": built.served, "/lone": built.lone };
const server = createServer((request, response) => {
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  response.end(pages[request.url] ?? "");
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const base = `http://127.0.0.1:${server.address().port}`;
const notebook = join(mkdtempSync(join(tmpdir(), "cavitas-startup-")), "notebook.html");
writeFileSync(notebook, `<!doctype html><html><head><meta charset="utf-8"></head><body>${built.notebook}</body></html>`);

const browser = await chromium.launch();

/**
 * Every animation frame from the page's opening: whether the panes are shown
 * yet, and each loaded pane's camera, read off the page's own handles.
 */
async function recordOpening(url, label) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 600 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.addInitScript(() => {
    window.__opening = [];
    const tick = () => {
      const shell = document.querySelector(".shell");
      const said = (viewer) => viewer?.getView?.()?.map((value) => Math.round(value * 1e6) / 1e6).join(",") ?? null;
      const panes = (window.cavitas?.panes ?? []).map((pane) => said(pane?.renderer?.()));
      window.__opening.push({
        at: performance.timeOrigin + performance.now(),
        revealed: shell ? shell.hasAttribute("data-revealed") : null,
        view: said(window.cavitas?.renderer?.()),
        panes,
      });
      if (window.__opening.length < 400) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goto(url);
  await page.waitForTimeout(4000);
  const frames = page.frames();
  const shell = await (async () => {
    for (const frame of frames) {
      const found = await frame.evaluate(() => (window.__CAVITAS_PANES__ ? window.__opening : null)).catch(() => null);
      if (found) return { frame, opening: found };
    }
    return null;
  })();
  const panes = [0, 1, 2, 3, 4].map((index) => ({
    index,
    opening: shell.opening.map((frame) => ({ at: frame.at, view: frame.panes?.[index] ?? null })),
  }));
  const timeline = await shell.frame.evaluate(() => window.cavitas.timeline());
  await page.close();

  const revealedAt = shell.opening.find((frame) => frame.revealed)?.at ?? Infinity;
  const firstShell = shell.opening.find((frame) => frame.revealed !== null);
  check(`${label}: the panes stay see-through until the page reveals them`, firstShell?.revealed === false && revealedAt < Infinity);
  const onScreen = panes.filter((pane) => pane.index < 3);
  const moved = onScreen.filter((pane) => {
    const seen = pane.opening.filter((frame) => frame.at >= revealedAt && frame.view);
    return new Set(seen.map((frame) => frame.view)).size !== 1;
  });
  check(
    `${label}: from the first frame shown, no pane's camera moves`,
    onScreen.length === 3 && moved.length === 0,
    `${onScreen.length} panes on screen, ${moved.length} moved`,
  );
  const rows = timeline.filter((row) => row.pane !== null && row.pane < 3);
  check(
    `${label}: the page's timeline has every mark of every pane on screen`,
    rows.length === 3 && rows.every((row) => ["opened", "bundle", "scene", "draw", "panel"].every((mark) => Number.isFinite(row[mark]))),
    rows.map((row) => `${row.title} ${row.opened}/${row.bundle}/${row.scene}/${row.draw}/${row.panel}`).join("  "),
  );
  const put = timeline.filter((row) => row.pane !== null && row.pane >= 3);
  check(
    `${label}: the panes put away are not loaded before anybody shows them`,
    rows.length === 3 && put.length === 0,
    put.map((row) => `${row.title} ${row.opened}/${row.bundle}`).join("  "),
  );
  check(`${label}: nothing raised`, errors.length === 0, errors.slice(0, 2).join(" | "));
}

await recordOpening(`${base}/`, "served");
await recordOpening(pathToFileURL(notebook).href, "notebook");

// A card that compiles in parallel: the extension is stood in for, and every
// program reports itself incomplete for its first few asks.
const lone = await browser.newPage({ viewport: { width: 900, height: 600 } });
await lone.addInitScript(() => {
  const COMPLETION_STATUS_KHR = 0x91b1;
  const asked = new Map();
  window.__compileAsks = 0;
  for (const context of [WebGL2RenderingContext, WebGLRenderingContext]) {
    const getExtension = context.prototype.getExtension;
    context.prototype.getExtension = function (name) {
      if (name === "KHR_parallel_shader_compile") return { COMPLETION_STATUS_KHR };
      return getExtension.call(this, name);
    };
    const getProgramParameter = context.prototype.getProgramParameter;
    context.prototype.getProgramParameter = function (program, parameter) {
      if (parameter !== COMPLETION_STATUS_KHR) return getProgramParameter.call(this, program, parameter);
      window.__compileAsks += 1;
      const times = (asked.get(program) ?? 0) + 1;
      asked.set(program, times);
      return times > 3;
    };
  }
});
await lone.goto(`${base}/lone`);
await lone.waitForFunction(() => window.cavitas?.renderer?.(), null, { timeout: 30_000 });
await lone.waitForTimeout(1500);
const compiled = await lone.evaluate(() => ({
  asks: window.__compileAsks,
  timeline: window.cavitas.timeline()[0],
  drawn: window.cavitas.points().length,
}));
const picture = await lone.screenshot({ clip: { x: 300, y: 150, width: 300, height: 300 } });
const lit = await lone.evaluate(async (data) => {
  const image = new Image();
  image.src = `data:image/png;base64,${data}`;
  await image.decode();
  const board = document.createElement("canvas");
  board.width = image.width;
  board.height = image.height;
  const painter = board.getContext("2d");
  painter.drawImage(image, 0, 0);
  const pixels = painter.getImageData(0, 0, image.width, image.height).data;
  let count = 0;
  for (let at = 0; at < pixels.length; at += 4) if (pixels[at] + pixels[at + 1] + pixels[at + 2] < 600) count += 1;
  return count;
}, picture.toString("base64"));
check(
  "a card compiling in parallel is asked whether the programs are ready before the first draw",
  compiled.asks > 0,
  `${compiled.asks} asks`,
);
check(
  "and the scene is drawn once they are",
  Number.isFinite(compiled.timeline.draw) && compiled.timeline.draw >= compiled.timeline.scene && lit > 1000,
  `scene ${compiled.timeline.scene}, draw ${compiled.timeline.draw}, ${lit} pixels drawn`,
);

await browser.close();
server.close();
process.exit(checks.every(Boolean) ? 0 : 1);
