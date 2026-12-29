/**
 * A surface is a floating card, a drawer along the viewer's foot or the whole viewer (`viewer/cover.ts`), and nothing
 * floating over the scene stands on another: an exported run is opened at a sweep of sizes, with its panel open, its
 * list open and both, and at each size every open surface is what `fitOf` says, no two visible controls overlap, and
 * the panel's button is on the line of the list's row. Then the drawer under a hand: its top edge follows the pointer,
 * rests where it is let go, and shuts by the viewer's foot. Then the chrome's fade: while the controls fade, no
 * container of a frosted surface goes below full opacity, which is what kept the frost on.
 */
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";

const WIDTHS = [];
for (let width = 280; width <= 1600; width += 80) WIDTHS.push(width);
const HEIGHTS = [300, 420, 560, 800];
const PANEL_WIDTH = 400;
const CARD_SHARE_OF_WIDTH = 0.45;
const CARD_SHARE_OF_HEIGHT = 0.85;
const CARD_HEIGHT = 362;
const DRAWER_VIEWER_HEIGHT = 400;
const DRAWER_CLEARANCE = 64;

const REPO = resolve(import.meta.dirname, "../..");
const folder = mkdtempSync(join(tmpdir(), "cavitas-fit-"));
const failures = [];
let checked = 0;
const check = (name, passed, detail = "") => {
  checked += 1;
  if (!passed) {
    failures.push(name);
    console.log(`FAIL  ${name}  ${detail}`);
  }
};
execFileSync("python", ["-c", `
import sys
from pathlib import Path
import numpy as np
from pymatgen.core import Structure
import cavitas
base = Structure.from_file("tests/data/Al_0co2_empty.cif")
coordinates = np.stack([base.cart_coords + [0, 0, 0.02 * step] for step in range(31)])
cavitas.View(cavitas.Trajectory(base, coordinates), cavities=(), show_title=False, chrome_on_hover=True).export(Path(sys.argv[1]) / "set")
`, folder], { cwd: REPO, stdio: "inherit" });
writeFileSync(join(folder, "index.html"), '<!doctype html><meta charset="utf-8"><body style="margin:0"><iframe id="view" src="set/index.html" style="border:0;width:900px;height:560px"></iframe>');
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const server = createServer((request, response) => {
  const path = join(folder, decodeURIComponent(new URL(request.url, "http://x").pathname));
  if (!path.startsWith(folder) || !existsSync(path) || statSync(path).isDirectory()) { response.writeHead(404); response.end(); return; }
  response.writeHead(200, { "Content-Type": TYPES[extname(path)] ?? "application/octet-stream" });
  response.end(readFileSync(path));
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const browser = await chromium.launch(gpuLaunch());
const errors = [];

/** In the viewer's document: every visible floating control's box, the open cards' boxes, and the viewer's size. */
const LAYOUT = () => {
  const roots = [document];
  for (const host of document.querySelectorAll("*")) if (host.shadowRoot) roots.push(host.shadowRoot);
  const all = (selector) => {
    const found = [];
    for (const root of roots) for (const element of root.querySelectorAll(selector)) found.push(element);
    return found;
  };
  const shown = (element) => {
    for (let node = element; node && node.nodeType === 1; node = node.parentElement ?? node.getRootNode().host) {
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) < 0.05) return false;
    }
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const box = (element) => {
    const rect = element.getBoundingClientRect();
    return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height };
  };
  const ground = all(".app-ground")[0];
  const viewer = box(ground);
  const panel = all(".panel-frame-open .panel-pane").filter(shown).map(box)[0] ?? null;
  const list = all(".strip-frame-open .strip-pane").filter(shown).map(box)[0] ?? null;
  const controls = [];
  for (const [name, selector] of [
    ["panel button", ".panel-toggle"],
    ["corner badges", ".corner-extras-float > *"],
    ["list row", ".strip-controls"],
    ["playhead", ".frame-rail"],
    ["axis key", ".scene-gizmo"],
    ["caption", ".scene-title"],
    ["widget", ".widget-placed"],
  ]) {
    for (const element of all(selector)) if (shown(element)) controls.push({ name, ...box(element) });
  }
  return { viewer, panel, list, controls };
};

const overlap = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;

function judge(label, layout, width, height) {
  const narrow = PANEL_WIDTH > width * CARD_SHARE_OF_WIDTH;
  const drawer = narrow && height >= DRAWER_VIEWER_HEIGHT;
  const cover = !drawer && (narrow || CARD_HEIGHT > height * CARD_SHARE_OF_HEIGHT);
  const cards = [];
  if (layout.panel) cards.push(["panel", layout.panel]);
  if (layout.list) cards.push(["list", layout.list]);
  for (const [name, card] of cards) {
    const whole = Math.abs(card.width - layout.viewer.width) <= 1 && Math.abs(card.height - layout.viewer.height) <= 1;
    const small = card.width <= layout.viewer.width * CARD_SHARE_OF_WIDTH + 1 && card.bottom <= layout.viewer.bottom + 1;
    const low = Math.abs(card.width - layout.viewer.width) <= 1 && Math.abs(card.bottom - layout.viewer.bottom) <= 1 && Math.abs(card.height - layout.viewer.height / 2) <= 1;
    const wanted = cover ? "the whole viewer" : drawer ? "a drawer half the viewer tall" : "a card of at most 45%";
    check(`${label}: the ${name} is ${wanted}`, cover ? whole : drawer ? low : small && !whole, JSON.stringify(card));
  }
  const button = layout.controls.find((control) => control.name === "panel button");
  const line = layout.controls.find((control) => control.name === "list row");
  if (button && line) check(`${label}: the panel's button is on the line of the list's row`, Math.abs(button.top - line.top) <= 1, JSON.stringify([button, line]));
  // Covering or a drawer, both open is a sheet over a sheet: the panel lies on the list, which is whole under it.
  if (layout.panel && layout.list && !cover && !drawer) check(`${label}: the panel and the list do not overlap`, !overlap(layout.panel, layout.list));
  for (const control of layout.controls) {
    // The list's row and its playhead are the list's own header and edge.
    if (layout.panel && overlap(control, layout.panel)) check(`${label}: the ${control.name} stays off the panel`, false, JSON.stringify(control));
    if (layout.list && !(cover && layout.panel) && control.name !== "list row" && control.name !== "playhead" && overlap(control, layout.list)) check(`${label}: the ${control.name} stays off the list`, false, JSON.stringify(control));
  }
  for (let one = 0; one < layout.controls.length; one += 1) {
    for (let two = one + 1; two < layout.controls.length; two += 1) {
      const a = layout.controls[one];
      const b = layout.controls[two];
      if (overlap(a, b)) check(`${label}: the ${a.name} and the ${b.name} do not overlap`, false, JSON.stringify([a, b]));
    }
  }
  checked += 1;
}

try {
  const page = await browser.newPage({ viewport: { width: 1700, height: 900 } });
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  const view = page.frameLocator("#view");
  await view.locator("#player[data-ready]").waitFor({ state: "attached", timeout: 60000 });
  const frame = page.frames().find((each) => each.url().endsWith("set/index.html"));
  const setOpen = (surface, open) => frame.evaluate(([which, wanted]) => (which === "panel" ? window.cavitas.setPanel(wanted) : window.cavitas.setList(wanted)), [surface, open]);
  for (const height of HEIGHTS) {
    for (const width of WIDTHS) {
      await page.locator("#view").evaluate((element, size) => {
        element.style.width = `${size[0]}px`;
        element.style.height = `${size[1]}px`;
      }, [width, height]);
      await page.mouse.move(Math.min(width, 1600) / 2, height / 2);
      for (const [state, panel, list] of [["closed", false, false], ["panel", true, false], ["list", false, true], ["both", true, true]]) {
        await setOpen("panel", false);
        await setOpen("list", false);
        await page.waitForTimeout(60);
        if (list) await setOpen("list", true);
        if (panel) await setOpen("panel", true);
        await page.waitForTimeout(250);
        const layout = await frame.evaluate(LAYOUT);
        check(`${width} x ${height}, ${state}: the surfaces asked for are open`, Boolean(layout.panel) === panel && Boolean(layout.list) === list, JSON.stringify([layout.panel, layout.list]));
        judge(`${width} x ${height}, ${state}`, layout, width, height);
      }
    }
  }

  await page.locator("#view").evaluate((element) => { element.style.width = "420px"; element.style.height = "800px"; });
  await page.waitForTimeout(300);
  const surfaces = [["panel", ".panel-frame"], ["list", ".strip-frame"]];
  for (const [name, selector] of surfaces) {
    await setOpen("panel", name === "panel");
    await setOpen("list", name === "list");
    const grip = view.locator(`${selector} .drawer-grip`);
    const heightNow = async () => (await frame.evaluate(LAYOUT))[name]?.height ?? 0;
    const drag = async (by, letGo = true) => {
      const box = await grip.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + by / 2);
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + by);
      await page.waitForTimeout(120);
      const held = await heightNow();
      if (letGo) await page.mouse.up();
      await page.waitForTimeout(120);
      return held;
    };
    const opened = await heightNow();
    const held = await drag(-150);
    check(`the ${name}'s drawer follows the pointer up`, Math.abs(held - opened - 150) <= 1, JSON.stringify([opened, held]));
    check(`the ${name}'s drawer rests where it is let go`, Math.abs((await heightNow()) - held) <= 1, String(await heightNow()));
    await drag(-700);
    check(`the ${name}'s drawer stops under the corner rows`, Math.abs((await heightNow()) - (800 - DRAWER_CLEARANCE)) <= 1, String(await heightNow()));
    await drag(330);
    await drag(700);
    check(`the ${name}'s drawer shuts by the viewer's foot`, (await heightNow()) === 0, String(await heightNow()));
    await setOpen(name, true);
    await page.waitForTimeout(120);
    check(`the ${name}'s drawer opens again where it stood`, Math.abs((await heightNow()) - (800 - DRAWER_CLEARANCE - 330)) <= 1, String(await heightNow()));
  }

  await page.locator("#view").evaluate((element) => { element.style.width = "1200px"; element.style.height = "700px"; });
  await setOpen("list", false);
  await setOpen("panel", true);
  await page.mouse.move(600, 350);
  await page.waitForTimeout(500);
  await page.mouse.move(1650, 850);
  const containers = [];
  for (let sample = 0; sample < 10; sample += 1) {
    await page.waitForTimeout(90);
    containers.push(await frame.evaluate(() => {
      const roots = [document];
      for (const host of document.querySelectorAll("*")) if (host.shadowRoot) roots.push(host.shadowRoot);
      let lowest = 1;
      let pane = 1;
      for (const root of roots) {
        for (const element of root.querySelectorAll(".panel-frame, .strip-frame, .strip-controls, .corner-extras-float, .widget-layer")) lowest = Math.min(lowest, Number(getComputedStyle(element).opacity));
        const card = root.querySelector(".panel-pane");
        if (card) pane = Number(getComputedStyle(card).opacity);
      }
      return [lowest, pane];
    }));
  }
  check("while the controls fade, no container of a frosted surface goes below full opacity", containers.every(([lowest]) => lowest === 1), JSON.stringify(containers));
  check("the panel itself fades out", containers.at(-1)[1] < 0.05 && containers.some(([, pane]) => pane > 0.05 && pane < 1), JSON.stringify(containers));
  check("no page error", errors.length === 0, errors.join(" | "));
} finally {
  await browser.close();
  server.close();
  rmSync(folder, { recursive: true, force: true });
}
console.log(failures.length ? `${failures.length} of ${checked} checks failed` : `all ${checked} checks passed`);
process.exit(failures.length ? 1 : 0);
