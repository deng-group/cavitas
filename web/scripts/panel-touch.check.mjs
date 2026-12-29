/**
 * The panel under a finger and on a first visit (`spec/panel/card-or-cover.md`, `spec/design/design.md`): a page opens
 * with its structure in sight at every width; at 744 x 1133 under touch every control answers across 44 x 44 px with no
 * other control inside that square; the caption never meets a button from 320 to 1,600 px; a cavity's eye says what is
 * drawn and its first press changes the picture; a layer's chart names its y axis and unit.
 *
 * Usage: node scripts/panel-touch.check.mjs [visits|reach|bio|title|cavities|chart ...]
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";

const REPO = resolve(import.meta.dirname, "../..");
const asked = process.argv.slice(2);
const wanted = (name) => !asked.length || asked.includes(name);
const folder = mkdtempSync(join(tmpdir(), "cavitas-touch-"));
const failures = [];
let checked = 0;
const check = (name, passed, detail = "") => {
  checked += 1;
  if (passed) return;
  failures.push(name);
  console.log(`FAIL  ${name}  ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
};

execFileSync("python", ["-c", `
import sys
from pathlib import Path
import ase.io
import numpy as np
import cavitas
out = Path(sys.argv[1])
sample = "sample_data/Al_0co2-1.cif"
name = "Aluminium formate with one carbon dioxide in its large cavity"
(out / "still.html").write_text(cavitas.View(sample, title=name).page_html())
(out / "named.html").write_text(cavitas.View(sample, title=name, panel_open=True).page_html())
(out / "protein.html").write_text(cavitas.View("tests/data/bio/2ptn.pdb", feature_settings={"cavitas.bio": {"color": "structure", "width": 3.0, "waters": True}}).page_html())
atoms = ase.io.read(sample)
frames = []
for step in range(12):
    frame = atoms.copy()
    frame.positions[:, 2] += 0.02 * np.sin(step + np.arange(len(atoms)))
    frame.info["energy"] = -700.0 + 0.2 * np.sin(step / 3)
    frames.append(frame)
ase.io.write(out / "run.extxyz", frames)
chart = {"id": "msd", "label": "Mean squared displacement", "xLabel": "frame", "yLabel": "MSD", "unit": "A^2", "points": [{"x": step, "y": 0.1 * step} for step in range(12)]}
tube = {"id": "path", "primitive": "tube", "points": [{"cartesian": [4.0 + step, 6.0, 8.0]} for step in range(4)], "radius": 0.3}
layer = {"engineApi": "0.1.0", "periodicity": "none", "time": {"mode": "static", "data": {"primitives": [tube]}}, "charts": [chart]}
(out / "run.html").write_text(cavitas.View(cavitas.Trajectory.read(str(out / "run.extxyz")), cavities=(), layers={"path": layer}, title=name).page_html())
`, folder], { cwd: REPO, stdio: "inherit" });

const browser = await chromium.launch(gpuLaunch());
const errors = [];
const contextFor = (width, height, touch = false) => browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
async function open(context, file, size) {
  const page = await context.newPage();
  if (size) await page.setViewportSize(size);
  page.on("pageerror", (error) => errors.push(`${file}: ${error.message}`));
  await page.goto(pathToFileURL(join(folder, `${file}.html`)).href);
  await page.waitForFunction(() => window.cavitas, null, { timeout: 60000 });
  await page.evaluate(() => window.cavitas.ready());
  await page.waitForTimeout(300);
  return page;
}

/** The share of the viewer the open panel and list take, 0 when neither is open: of its width as a card, of its height as a drawer. */
const COVERED = () => {
  let share = 0;
  for (const pane of document.querySelectorAll(".panel-frame-open .panel-pane, .strip-frame-open .strip-pane")) {
    const box = pane.getBoundingClientRect();
    share += document.documentElement.hasAttribute("data-drawer") ? box.height / innerHeight : box.width / innerWidth;
  }
  return share;
};

async function visits() {
  for (let width = 280; width <= 1600; width += 40) {
    const context = await contextFor(width, 900);
    const share = await (await open(context, "still")).evaluate(COVERED);
    check(`first visit at ${width} px shows the structure`, share <= 0.45, share);
    check(`first visit at ${width} px opens the panel where it floats`, share > 0 === width * 0.45 >= 400, share);
    await context.close();
  }
  const context = await contextFor(1440, 900);
  const page = await open(context, "still");
  await page.keyboard.press("p");
  await page.keyboard.press("p");
  await page.waitForTimeout(800);
  check("a panel pressed open at 1440 px is open", (await page.evaluate(COVERED)) > 0);
  await page.setViewportSize({ width: 860, height: 900 });
  await page.waitForTimeout(300);
  check("narrowed to where a card does not fit, the panel is a drawer over half the viewer", Math.abs((await page.evaluate(COVERED)) - 0.5) < 0.01);
  await page.setViewportSize({ width: 780, height: 900 });
  await page.waitForTimeout(300);
  check("the drawer stays while the width changes", Math.abs((await page.evaluate(COVERED)) - 0.5) < 0.01);
  await page.setViewportSize({ width: 860, height: 360 });
  await page.waitForTimeout(300);
  await page.setViewportSize({ width: 780, height: 360 });
  await page.waitForTimeout(300);
  check("a panel opened as the whole viewer stays while the width changes", (await page.evaluate(COVERED)) > 0.99);
  await page.waitForTimeout(800);
  await page.close();
  const again = await open(context, "still", { width: 780, height: 900 });
  check("left open last time, it does not open where it would cover", (await again.evaluate(COVERED)) === 0);
  await context.close();
  const phone = await contextFor(700, 900);
  check("panel_open=True opens it at any width", Math.abs((await (await open(phone, "named")).evaluate(COVERED)) - 0.5) < 0.01);
  await phone.close();
}

/** Every pressable control within `scope` whose centre is on screen: how far it answers from its centre, and what stands in its square instead. */
const REACH = (scope) => {
  const SQUARE = 21;
  const controls = "button, a[href], input, select, textarea, [role=switch], [role=slider], [role=separator]";
  const nameOf = (node) => node && `${node.getAttribute("aria-label") || node.textContent.trim().replace(/\s+/g, " ").slice(0, 40)} <${node.getAttribute("role") || node.tagName.toLowerCase()}>`;
  const at = (x, y) => {
    const hit = document.elementFromPoint(x, y);
    const control = hit?.closest(controls);
    return control ?? hit?.closest("label")?.querySelector(controls) ?? null;
  };
  const found = [];
  for (const root of document.querySelectorAll(scope)) for (const node of root.matches(controls) ? [root] : root.querySelectorAll(controls)) {
    if (node.matches(":disabled, [type=file]") || node.closest(".scene-gizmo, [data-guest-gizmo], [inert]")) continue;
    if (node.closest(".panel-pane, .strip-pane, .widget-gallery, .playback-rate-popover")) node.scrollIntoView({ block: "center" });
    const box = node.getBoundingClientRect();
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    if (!box.width || !box.height || x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
    if (!node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || node.closest('.reveal[data-open="false"]')) continue;
    const span = (dx, dy) => { let step = 0; while (step < 60 && at(x + dx * (step + 1), y + dy * (step + 1)) === node) step += 1; return step; };
    const width = 1 + span(1, 0) + span(-1, 0), height = 1 + span(0, 1) + span(0, -1);
    const strangers = new Set();
    if (node.getAttribute("role") !== "separator") for (const dx of [-SQUARE, 0, SQUARE]) for (const dy of [-SQUARE, 0, SQUARE]) {
      const other = at(x + dx, y + dy);
      if (other && other !== node) strangers.add(nameOf(other));
    }
    found.push({ name: nameOf(node), width, height, strangers: [...strangers] });
  }
  return found;
};

async function measure(page, where, scope) {
  const seen = new Set();
  for (const control of await page.evaluate(REACH, scope)) {
    const key = JSON.stringify(control);
    if (seen.has(key)) continue;
    seen.add(key);
    check(`${where}: ${control.name} answers across 44 px with nothing else in its square`, control.width >= 43 && control.height >= 43 && !control.strangers.length, control);
  }
  check(`${where}: controls were found`, seen.size > 0);
  return seen.size;
}

const PLACES = ["home", "cavities", "structure", "selection", "summary", "properties", "scene", "export", "settings", "preferences", "interaction", "cache", "widgets"];

async function reach() {
  const context = await contextFor(744, 1133, true);
  for (const file of ["still", "run"]) {
    const page = await open(context, file);
    check("the browser's main pointer is a finger", await page.evaluate(() => matchMedia("(pointer: coarse)").matches && innerWidth === 744));
    await page.evaluate(() => window.cavitas.setPanel(false));
    await page.waitForTimeout(300);
    await measure(page, `${file}, over the scene`, ".app-ground");
    for (const place of PLACES) {
      await page.evaluate((where) => window.cavitas.setPanel(true, where), place);
      await page.waitForTimeout(200);
      for (let shut = page.locator('.panel-pane .fold-head > button[aria-expanded="false"]'), left = 40; left && (await shut.count()); left -= 1) await shut.first().evaluate((button) => button.click());
      await page.waitForTimeout(400);
      await measure(page, `${file}, ${place}`, ".panel-pane");
    }
    await page.evaluate(() => window.cavitas.setPanel(true, "scene"));
    await page.locator('.panel-pane [aria-label="Search all settings"]').first().click();
    await page.waitForTimeout(400);
    await measure(page, `${file}, search open`, ".panel-search");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    await page.locator('.panel-pane [aria-label="Custom background colour"]').click();
    await page.waitForTimeout(300);
    await measure(page, `${file}, colour picker`, ".color-picker");
    await page.keyboard.press("Escape");
    if (file === "still") {
      await page.evaluate(() => window.cavitas.setPanel(true, "cavities"));
      await page.locator("[data-page-row] button").first().click();
      await page.waitForTimeout(300);
      await measure(page, "still, a cavity's page", ".panel-pane");
      await page.evaluate(() => { window.cavitas.setPanel(true, "structure"); window.cavitas.setCutPage(true); });
      await page.waitForTimeout(300);
      await measure(page, "still, the cut's page", ".panel-pane");
      await page.evaluate(() => { window.cavitas.setCutPage(false); window.cavitas.setBoxPage(true); });
      await page.waitForTimeout(300);
      await measure(page, "still, the box's page", ".panel-pane");
      await page.evaluate(() => { window.cavitas.setBoxPage(false); window.cavitas.setPanel(true, "widgets"); });
      await page.locator(".widget-edit-button").click();
      await page.waitForTimeout(500);
      await measure(page, "still, the widgets' gallery", ".widget-gallery");
    } else {
      await page.evaluate(() => { window.cavitas.setPanel(false); window.cavitas.setList(true); });
      await page.waitForTimeout(300);
      await measure(page, "run, the list", ".strip-pane, .strip-controls, .frame-rail");
      await page.locator(".playback-caret").click();
      await page.waitForTimeout(300);
      await measure(page, "run, playback rate", ".playback-rate-popover");
    }
    await page.close();
  }
  await context.close();
  const wide = await contextFor(1133, 744, true);
  const page = await open(wide, "run");
  await page.evaluate(() => { window.cavitas.setPanel(true, "scene"); window.cavitas.setList(true); });
  await page.waitForTimeout(400);
  await measure(page, "run, both cards floating", ".app-ground");
  await wide.close();
}

/** Bio's settings, under the ways of drawing atoms and on its own page. */
async function bio() {
  const context = await contextFor(744, 1133, true);
  const page = await open(context, "protein");
  for (const place of ["structure", "feature:cavitas.bio"]) {
    await page.evaluate((where) => window.cavitas.setPanel(true, where), place);
    await page.waitForTimeout(200);
    for (let shut = page.locator('.panel-pane .fold-head > button[aria-expanded="false"]'), left = 40; left && (await shut.count()); left -= 1) await shut.first().evaluate((button) => button.click());
    await page.waitForTimeout(400);
    check(`protein, ${place} holds Bio's colours`, (await page.locator(".panel-pane").innerText()).includes("B factor"));
    await measure(page, `protein, ${place}`, ".panel-pane");
  }
  await context.close();
}

async function title() {
  for (const touch of [false, true]) for (const file of ["still", "run"]) {
    const context = await contextFor(1600, 800, touch);
    const page = await open(context, file);
    await page.evaluate(() => { window.cavitas.setPanel(false); window.cavitas.setSettings({ cut: { hkl: [0, 0, 1], distance: 3 } }); });
    for (const badges of [1, 2]) {
      // A second badge stands in for the loading ring, which a page with nothing left to load has none of.
      if (badges === 2) await page.evaluate(() => { const row = document.querySelector(".corner-extras-float"); row.append(row.querySelector(".appearing:not([data-away])").cloneNode(true)); });
      for (let width = 320; width <= 1600; width += 40) {
        await page.setViewportSize({ width, height: 800 });
        await page.waitForTimeout(120);
        const { caption, met, slots, cut } = await page.evaluate(() => {
          const caption = document.querySelector(".scene-title").getBoundingClientRect(), words = document.querySelector(".scene-title .truncate");
          const met = [];
          for (const button of document.querySelectorAll(".panel-toggle, .corner-extras-float .appearing:not([data-away]) button, .strip-controls button")) {
            const box = button.getBoundingClientRect();
            if (box.width && caption.width && Math.min(box.right, caption.right) - Math.max(box.left, caption.left) > 0.5 && Math.min(box.bottom, caption.bottom) - Math.max(box.top, caption.top) > 0.5) met.push(button.getAttribute("aria-label"));
          }
          return { caption: [caption.left, caption.right], met, slots: document.querySelectorAll(".corner-extras-float .appearing:not([data-away])").length,
            cut: words.scrollWidth <= words.clientWidth || getComputedStyle(words).textOverflow === "ellipsis" };
        });
        const where = `${file} at ${width} px${touch ? ", touch" : ""}, ${badges} badge${badges > 1 ? "s" : ""}`;
        check(`${where}: the badges stand`, slots === badges, slots);
        check(`${where}: the caption meets no button`, !met.length && caption[1] <= width, { caption, met });
        check(`${where}: a caption cut short ends in an ellipsis`, cut);
      }
    }
    await context.close();
  }
}

async function cavities() {
  const context = await contextFor(1440, 810);
  const page = await open(context, "still");
  await page.evaluate(() => window.cavitas.setPanel(true, "cavities"));
  await page.waitForTimeout(500);
  const eyes = (word) => page.locator(`.panel-pane button[aria-label^="${word} group "], .panel-pane [data-page-row] button[aria-label^="${word} "]`);
  const scene = async () => (await page.screenshot({ clip: { x: 60, y: 70, width: 900, height: 620 } })).toString("base64");
  const markers = () => page.evaluate(() => window.cavitas.settings().showCavities);
  const off = async () => { await page.evaluate(() => window.cavitas.setSettings({ showCavities: false })); await page.waitForTimeout(700); };
  await off();
  check("while the markers are off every eye is shut", (await eyes("Hide").count()) === 0 && (await eyes("Show").count()) > 0);
  const bare = await scene();
  const label = (await eyes("Show").first().getAttribute("aria-label")).slice(5);
  await eyes("Show").first().click();
  await page.waitForTimeout(900);
  check("the first press on an eye draws the markers", (await markers()) && bare !== (await scene()));
  check("and opens the eye pressed", (await page.locator(`.panel-pane button[aria-label="Hide ${label}"]`).count()) === 1);
  const shown = await scene();
  await page.locator(`.panel-pane button[aria-label="Hide ${label}"]`).click();
  await page.waitForTimeout(900);
  check("a second press takes that one away and leaves the markers on", (await markers()) && shown !== (await scene()));
  await off();
  await page.locator('.panel-pane input[type="range"][aria-label$="opacity"]').last().fill("0.9");
  await page.waitForTimeout(900);
  check("moving an opacity draws the markers", (await markers()) && bare !== (await scene()));
  await context.close();
}

async function chart() {
  const context = await contextFor(1440, 810);
  const page = await open(context, "run");
  await page.evaluate(() => window.cavitas.setPanel(true, "properties"));
  await page.waitForTimeout(400);
  const words = await page.evaluate(() => document.querySelector(".panel-pane").innerText);
  check("a layer's chart names its y axis and unit", words.includes("MSD (A^2)"), words.slice(0, 400));
  check("as the energy's does", /E \(eV\)/.test(words), words.slice(0, 200));
  await context.close();
}

try {
  for (const [name, run] of Object.entries({ visits, reach, bio, title, cavities, chart })) if (wanted(name)) await run();
  check("no page error", !errors.length, errors);
} finally {
  await browser.close();
  rmSync(folder, { recursive: true, force: true });
}
console.log(failures.length ? `${failures.length} of ${checked} checks failed` : `all ${checked} checks passed`);
process.exit(failures.length ? 1 : 0);
