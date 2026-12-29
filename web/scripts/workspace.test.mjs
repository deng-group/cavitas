/**
 * The Workspace in a real browser (`spec/desktop/workspace.md`): `mountWorkspace` over a stub host serving three
 * files the Python package writes — a run of twelve frames, a run of seven, a lone structure. Opens them, splits
 * by dragging tabs, links and unlinks, switches to Normalize, closes, and drives the keys and the tab menu, in a
 * light and a dark theme, with screenshots at device scale 2.
 *
 * Self-contained, like `lib-mount.test.mjs`: it writes its entry, builds it with Vite and serves it from loopback.
 * Usage: node scripts/workspace.test.mjs [light|dark]   (both, one after the other, without one)
 * `SHOTS=<dir>` puts the screenshots there (default: a temporary folder, printed).
 */
import { build } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { gpuLaunch } from "./gpu-browser.mjs";

const web = resolve(import.meta.dirname, "..");
const repo = resolve(web, "..");
const shots = process.env.SHOTS ?? mkdtempSync(join(tmpdir(), "cavitas-workspace-"));
mkdirSync(shots, { recursive: true });
const work = mkdtempSync(join(web, ".workspace-"));
const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

// Three files, as the app's host would read them: two runs of different lengths and a lone structure.
const documents = JSON.parse(execFileSync(process.env.PYTHON ?? "python", ["-c", `
import json, sys, warnings
import numpy as np
import cavitas
from pymatgen.core import Structure
from cavitas.studio.document_codec import packed
warnings.simplefilter("ignore")
base = Structure.from_file("tests/data/Al_0co2_empty.cif")
def run(count, reach, title):
    coords = np.array([base.cart_coords + [0.0, 0.0, reach * index / count] for index in range(count)])
    return packed(cavitas.View(cavitas.Trajectory(base, coords), cavities=(), title=title).document, display=True)
def unlabelled(scene):
    # As the app streams a run: its frames carry no labels and no step verdicts.
    assert scene["frames"]["labels"] is not None
    scene["frames"]["labels"] = []
    scene["frames"]["steps"] = []
    return scene
lone = packed(cavitas.View(base, cavities=(), title="Al formate").document, display=True)
def scaled(factor):
    # A frame of a run whose cell changes: the same framework, its lattice stretched.
    one = base.copy()
    one.scale_lattice(base.volume * factor ** 3)
    return packed(cavitas.View(one, cavities=(), title="variable").document, display=True)
changing = [scaled(1.0 + 0.02 * index) for index in range(3)]
json.dump({
    "/Users/demo/bands/neb.extxyz": {"title": "neb.extxyz", "scene": run(12, 1.2, "NEB")},
    "/Users/demo/bands/ci-neb.extxyz": {"title": "ci-neb.extxyz", "scene": unlabelled(run(7, 1.2, "CI-NEB"))},
    "/Users/demo/frameworks/Al_0co2.cif": {"title": "Al_0co2.cif", "scene": lone},
    "/Users/demo/runs/variable.extxyz": {"title": "variable.extxyz", "scene": changing[0], "frames": changing},
}, sys.stdout)
`], { cwd: repo, maxBuffer: 256 * 1024 * 1024 }).toString());
const [NEB, CINEB, LONE, CHANGING] = Object.keys(documents);

writeFileSync(join(work, "index.html"), '<!doctype html><html><body style="margin:0"><div id="ws" style="position:fixed;inset:0"></div><script type="module" src="./entry.ts"></script></body></html>');
writeFileSync(join(work, "entry.ts"), `
  import { mountWorkspace, provideCloud } from '../src/index';
  const docs = await (await fetch('./docs.json')).json();
  const theme = new URLSearchParams(location.search).get('theme') ?? 'light';
  const host = {
    opened: [] as string[], closed: [] as string[], requested: 0, titled: '', asked: [] as unknown[], answer: 2, seeks: [] as number[],
    // A read held open by the test, as a large file's is: the tab and its sheet show while it waits.
    gate: null as null | Promise<void>, release: () => {},
    async open(path: string) {
      host.opened.push(path);
      if (host.gate) await host.gate;
      const file = docs[path];
      if (!file) throw new Error('no such file ' + path);
      // A run whose cell changes hands over a scene a frame, as the app's session does.
      const run = file.frames ? { count: file.frames.length, scene: async (frame: number) => { host.seeks.push(frame); return structuredClone(file.frames[frame]); } } : undefined;
      return { id: 'session:' + path, title: file.title, scene: { ...structuredClone(file.scene), ...(host.titled ? { title: host.titled } : {}) }, run };
    },
    close(id: string) { host.closed.push(id); },
    requestOpen() { host.requested += 1; },
    forgotten: [] as string[],
    async recent() { return Object.keys(docs).filter((path) => !host.forgotten.includes(path)); },
    async forgetRecent(path: string) { host.forgotten.push(path); return host.recent(); },
    async ask(question: unknown) { host.asked.push(question); return host.answer; },
  };
  const handle = mountWorkspace(document.querySelector('#ws') as HTMLElement, host, {
    theme, strip: { insetLeft: 76, insetRight: 36, attributes: { 'data-tauri-drag-region': '' } },
  });
  const changes: unknown[] = [];
  const errors: unknown[] = [];
  handle.on('change', (event) => changes.push(event));
  handle.on('error', (error) => errors.push(String(error)));
  const openedEvents: unknown[] = [];
  handle.on('opened', (event) => openedEvents.push(event));
  Object.assign(window, { handle, host, changes, errors, openedEvents, ready: handle.ready, provideCloud });
`);
writeFileSync(join(work, "docs.json"), JSON.stringify(documents));

let server;
let browser;
try {
  await build({ configFile: false, root: work, plugins: [react(), tailwindcss()],
    resolve: { alias: [{ find: /^\.\/composer-worker-factory$/, replacement: join(web, "src/state/composer-worker-factory.lib.ts") }] },
    build: { lib: false, target: "es2022", outDir: join(work, "out"), rollupOptions: { input: join(work, "index.html"), external: () => false } }, logLevel: "warn" });
  writeFileSync(join(work, "out", "docs.json"), JSON.stringify(documents));
  server = createServer((request, response) => {
    const path = request.url.split("?")[0];
    const file = resolve(work, "out", path === "/" ? "index.html" : path.slice(1));
    if (!file.startsWith(join(work, "out") + "/")) { response.writeHead(403).end(); return; }
    try {
      response.setHeader("Content-Type", ({ ".js": "text/javascript", ".html": "text/html", ".css": "text/css", ".json": "application/json" })[extname(file)] ?? "application/octet-stream");
      response.end(readFileSync(file));
    } catch { response.writeHead(404).end(); }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch(gpuLaunch());

  for (const theme of process.argv[2] ? [process.argv[2]] : ["light", "dark"]) {
    console.log(`-- ${theme}`);
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, colorScheme: theme });
    const errors = [];
    page.on("pageerror", (error) => { errors.push(String(error)); console.log(`page error: ${error}`); });
    page.on("console", (message) => { if (message.type() === "error") console.log(`console: ${message.text()}`); });
    await page.goto(`${url}?theme=${theme}`);
    await page.evaluate(() => window.ready);
    const shot = (name) => page.screenshot({ path: join(shots, `${theme}-${name}.png`) });
    const state = () => page.evaluate(() => window.handle.state());
    const settle = async () => page.waitForTimeout(450);
    /** The window at a size, its panes laid out in it: observers hear of a new size a drawn frame later, seconds in software under load. */
    const resize = async (width, height) => {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(() => {
        const shell = document.querySelector("#ws").shadowRoot.querySelector(".shell")?.getBoundingClientRect();
        const panes = [...document.querySelector("#ws").shadowRoot.querySelectorAll(".shell-pane")].map((pane) => pane.getBoundingClientRect()).filter((box) => box.width);
        return !panes.length || (panes.every((box) => box.right <= innerWidth + 0.5) && Math.max(...panes.map((box) => box.right)) >= shell.right - 0.5);
      }, null, { timeout: 15_000 }).catch(() => undefined);
      await settle();
    };
    const tab = (pane) => page.locator(`#ws .ws-tab[data-pane="${pane}"]`);
    const paneBox = (pane) => page.locator(`#ws .shell-pane[data-pane="${pane.slice(1)}"]`).boundingBox();

    // The empty window: a quiet Open… and the recent paths.
    await page.locator("#ws .ws-recent-item").first().waitFor();
    check("the empty window says nothing is open", (await page.locator("#ws .ws-empty-title").textContent()) === "Nothing open");
    check("the empty window offers Open… and the recent paths", (await page.locator("#ws .ws-open").count()) === 1
      && (await page.locator("#ws .ws-recent-item").count()) === 4);
    const strip = await page.locator("#ws .ws-strip").evaluate((element) => ({
      drag: element.hasAttribute("data-tauri-drag-region"), padding: getComputedStyle(element).paddingLeft }));
    check("the strip carries the host's attributes and inset", strip.drag && strip.padding === "88px", JSON.stringify(strip));
    await shot("empty");
    // A recent file carries no tooltip; under the pointer its bin shows, and takes it off the list (not the disk).
    const row = page.locator("#ws .ws-recent-row").first();
    await row.hover();
    await page.waitForTimeout(200);
    const bin = row.locator(".ws-recent-forget");
    check("a recent file has no tooltip and shows its bin under the pointer",
      (await row.locator("[title]").count()) === 0 && (await bin.evaluate((button) => getComputedStyle(button).opacity)) === "1");
    await bin.hover();
    await page.waitForTimeout(300);
    const hovered = await bin.evaluate((button) => {
      const ink = document.createElement("span");
      ink.style.color = "var(--color-ink)";
      button.parentElement.append(ink);
      const style = getComputedStyle(button);
      const seen = { background: style.backgroundColor, color: style.color, ink: getComputedStyle(ink).color };
      ink.remove();
      return seen;
    });
    check("under the pointer the bin only darkens to the ink, with no background",
      hovered.background === "rgba(0, 0, 0, 0)" && hovered.color === hovered.ink, JSON.stringify(hovered));
    await bin.click();
    await page.waitForTimeout(100);
    check("the bin takes the file off the recent list", (await page.locator("#ws .ws-recent-item").count()) === 3
      && (await page.evaluate(() => window.host.forgotten.length)) === 1);
    await page.locator("#ws .ws-open").click();
    check("Open… asks the host", (await page.evaluate(() => window.host.requested)) === 1);

    // Three files, three lone tabs, as a browser opens them.
    const a = await page.evaluate((path) => window.handle.open(path), NEB);
    const b = await page.evaluate((path) => window.handle.open(path), CINEB);
    const c = await page.evaluate((path) => window.handle.open(path), LONE);
    await page.locator(`#ws .shell-pane[data-pane="${c.slice(1)}"] canvas, #ws .shell-canvas`).first().waitFor();
    await settle();
    let now = await state();
    check("three files open as three lone tabs, the last showing", now.strip.length === 3
      && now.strip.map((entry) => entry.tabs.join()).join("|") === [a, b, c].join("|") && now.focused === c, JSON.stringify(now.strip));
    check("no tab shows a frame count", (await page.locator("#ws .ws-tab-frames").count()) === 0);
    // A narrow window: the tabs narrow, then the row scrolls, and the new-tab button stays short of the strip's end inset.
    const stripRow = () => page.evaluate(() => {
      const root = document.querySelector("#ws").shadowRoot;
      const row = root.querySelector(".ws-tabs");
      const plus = root.querySelector(".ws-new").getBoundingClientRect();
      const widths = [...row.querySelectorAll(":scope > .ws-tab")].map((tab) => Math.round(tab.getBoundingClientRect().width));
      return { widths, scrolls: row.scrollWidth > row.clientWidth, plusRight: Math.round(plus.right), plusLeft: Math.round(plus.left), rowRight: Math.round(row.getBoundingClientRect().right), width: innerWidth };
    });
    await page.setViewportSize({ width: 520, height: 800 });
    await page.waitForTimeout(300);
    const narrowed = await stripRow();
    check("in a narrower window the tabs narrow together, and the new-tab button stands after them, clear of the strip's end inset",
      narrowed.widths.length === 3 && narrowed.widths.every((width) => width >= 96 && width < 184)
      && narrowed.plusLeft >= narrowed.rowRight - 8 && narrowed.plusRight <= narrowed.width - 44, JSON.stringify(narrowed));

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(300);
    // A tab put away keeps its own frame, as a browser's tab keeps its place; a tab coming to show takes the rail.
    const framesOf = () => page.evaluate(([x, y]) => [window.handle.pane(x).snapshot().frame, window.handle.pane(y).snapshot().frame], [a, b]);
    await page.evaluate((one) => window.handle.focus(one), a);
    await page.evaluate((one) => window.handle.pane(one).seek(5), a);
    await page.evaluate((one) => window.handle.focus(one), b);
    await settle();
    const away = await framesOf();
    await page.evaluate((one) => window.handle.pane(one).seek(2), b);
    await page.evaluate((one) => window.handle.focus(one), a);
    await settle();
    const back = await framesOf();
    check("a tab put away keeps its own frame, and the one showing moves alone", away.join() === "5,0" && back.join() === "5,2",
      `${away} then ${back}`);
    // The left list names every frame of the focused run, as it does in a lone viewer.
    await tab(a).click();
    await settle();
    if (!(await page.locator("#ws .strip-frame-open").count())) await page.locator("#ws .strip-toggle").first().click();
    await settle();
    const listed = await page.locator("#ws .strip-frame-open .strip-list li").count();
    check("the left list names each of the focused run's frames", listed === 12, `${listed} rows`);
    await shot("list");
    await tab(b).click();
    await settle();
    const unlabelled = await page.locator("#ws .strip-frame-open .strip-list li").count();
    check("a run with no labels, as the app streams one, still lists every frame", unlabelled === 7, `${unlabelled} rows`);
    const track = await page.locator('#ws .frame-rail-gap[data-rung="identical"]').count();
    check("its rail draws the whole track, with no step verdicts to read", track === 6, `${track} segments`);
    // A run whose cell changes steps from the same left list and arrows: each frame a scene asked of the host.
    const v = await page.evaluate((path) => window.handle.open(path), CHANGING);
    await settle();
    const changingRows = await page.locator("#ws .strip-frame-open .strip-list li").count();
    await page.locator('#ws .strip-controls button[aria-label^="Next"]').click();
    await page.waitForFunction((one) => window.handle.state().tabs.find((tab) => tab.pane === one)?.frame === 1, v);
    const stepped = await page.evaluate((one) => ({ tab: window.handle.state().tabs.find((tab) => tab.pane === one), seeks: window.host.seeks }), v);
    check("a run whose cell changes steps from the left list, its frame asked of the host", changingRows === 3
      && stepped.tab.frames === 3 && stepped.seeks.includes(1), `${changingRows} rows ${JSON.stringify(stepped)}`);
    await shot("changing-cell");
    await page.evaluate((one) => window.handle.close(one), v);
    await tab(a).click();
    await settle();
    await page.locator("#ws .strip-toggle").first().click();
    await settle();
    check("a lone tab has no split card", (await page.locator("#ws .split-settings").count()) === 0);
    await shot("tabs");

    // A split folds its tabs behind the focused one; the pointer on it spreads them, so a tab can be taken from it.
    const spread = async () => {
      const front = page.locator("#ws .ws-stack[data-split] .ws-tab[data-front]");
      if (!(await front.count())) return;
      await front.hover();
      await page.waitForTimeout(450);
    };
    const widths = () => page.locator("#ws .ws-stack .ws-tab").evaluateAll((tabs) =>
      tabs.map((tab) => ({ pane: tab.getAttribute("data-pane"), width: tab.getBoundingClientRect().width })));
    // Drag b onto the right edge of a's scene: b alone joins a in a split, and c stays a lone tab.
    const dragTo = async (pane, point) => {
      // Only a tab inside a split needs it spread; a lone tab beside it would shift as it folded again.
      if (await page.locator(`#ws .ws-stack .ws-tab[data-pane="${pane}"]`).count()) await spread();
      const box = await tab(pane).boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2 + 10, { steps: 3 });
      await page.mouse.move(point.x, point.y, { steps: 8 });
    };
    // The tab showing, dragged down onto its own scene, can split beside nothing: no target is offered.
    const stripBefore = JSON.stringify((await state()).strip);
    const shownTab = (await state()).focused;
    const own = await paneBox(shownTab);
    await dragTo(shownTab, { x: own.x + own.width * 0.95, y: own.y + own.height * 0.5 });
    const ownOverlay = await page.locator("#ws .ws-drop-label").count();
    await page.mouse.up();
    await settle();
    check("a tab dragged onto its own scene is offered no split, and nothing moves", ownOverlay === 0
      && JSON.stringify((await state()).strip) === stripBefore, `${ownOverlay}`);
    let group = await paneBox(a);
    await dragTo(b, { x: group.x + group.width * 0.95, y: group.y + group.height * 0.5 });
    const overlay = await page.locator("#ws .ws-drop-label").textContent().catch(() => "");
    // A press does not show the tab: the scene showing stays the target until the tab is let go of.
    check("the drop overlay names its target", overlay === "Split right of neb.extxyz", overlay);
    await shot("drag-split-right");
    await page.mouse.up();
    await settle();
    now = await state();
    check("a tab dragged to an edge splits that way with the tab showing, and no other", now.strip.length === 2
      && now.strip[0].tabs.join() === [a, b].join() && now.strip[1].tabs.join() === c
      && now.layout.split === "row" && now.focused === b, JSON.stringify(now.strip));

    // The split folds: the focused tab alone, a count of the tab behind it, one close for the group.
    await page.mouse.move(640, 600);
    await page.waitForTimeout(320);
    const folded = {
      open: await page.locator("#ws .ws-stack[data-open]").count(),
      shown: (await widths()).filter((one) => one.width > 1).map((one) => one.pane),
      behind: await page.locator("#ws .ws-stack .ws-tab-behind").allTextContents(),
      closes: await page.locator("#ws .ws-stack .ws-tab-close").evaluateAll((buttons) =>
        buttons.filter((button) => getComputedStyle(button).display !== "none").map((button) => button.getAttribute("aria-label"))),
    };
    const firstTab = now.strip[0].tabs[0];
    check("a split folds to its first tab, whichever has the focus, a count of the tab behind it and one close",
      folded.open === 0 && folded.shown.join() === firstTab && firstTab !== now.focused && folded.behind.join() === "+1"
      && folded.closes.join() === "Close the split"
      && (await page.locator("#ws .ws-stack-mark").count()) === 0, JSON.stringify(folded));
    await shot("split-folded");
    // An application, not a page: captions and labels never select; what is typed into still does.
    const selectable = await page.locator("#ws .scene-title").first().evaluate((element) => {
      const style = getComputedStyle(element);
      return style.userSelect || style.webkitUserSelect;
    });
    const typed = await page.evaluate(() => {
      const input = document.createElement("input");
      document.querySelector("#ws").shadowRoot.querySelector(".ws").append(input);
      const style = getComputedStyle(input);
      const value = style.userSelect || style.webkitUserSelect;
      input.remove();
      return value;
    });
    check("captions are not selectable; fields typed into are", selectable === "none" && typed !== "none", `${selectable} / ${typed}`);
    const frontAt = async () => (await page.locator("#ws .ws-stack .ws-tab[data-front]").boundingBox())?.x;
    const foldedFront = await frontAt();
    const foldedWidth = await page.locator("#ws .ws-stack .ws-tab[data-front]").evaluate((tab) => tab.getBoundingClientRect().width);
    // Reached without resting on the tabs, the folded front's close asks about the whole split.
    await page.locator("#ws .ws-stack .ws-tab[data-front] .ws-tab-close").click();
    const asked = await page.evaluate(() => window.host.asked);
    check("the folded group's close asks the host whether to close the whole split", asked.length === 1
      && asked[0].choices.join() === "Close All,Close This Tab,Cancel" && /Close all 2 tabs/.test(asked[0].message), JSON.stringify(asked));
    check("cancelled, nothing closes", (await state()).tabs.length === 3);
    await spread();
    const spreadOut = await widths();
    check("the pointer resting on the front tab spreads every tab of the split", spreadOut.length === 2
      && spreadOut.every((one) => one.width > 60) && (await page.locator("#ws .ws-stack[data-open]").count()) === 1, JSON.stringify(spreadOut));
    const closes = await page.locator("#ws .ws-stack .ws-tab-close").evaluateAll((buttons) =>
      buttons.filter((button) => getComputedStyle(button).display !== "none" && getComputedStyle(button).opacity === "1").length);
    const groupClose = await page.locator("#ws .ws-stack .ws-tab[data-front] .ws-tab-close").getAttribute("aria-label");
    const spreadFront = await frontAt();
    const frontWidths = [spreadOut[0].width, await page.locator("#ws .ws-stack .ws-tab[data-front]").evaluate((tab) => tab.getBoundingClientRect().width)];
    check("the front tab keeps its width folded and spread", Math.abs(foldedWidth - frontWidths[1]) < 1, `${foldedWidth} → ${frontWidths}`);
    check("spreading leaves the front tab where it stood; the others open out to its right",
      Math.abs(spreadFront - foldedFront) < 1 && spreadOut[0].pane === firstTab, `${foldedFront} → ${spreadFront} ${JSON.stringify(spreadOut)}`);
    check("spread, every tab shows its own close, the front's closing that tab alone", closes === 2 && groupClose === "Close neb.extxyz", `${closes} ${groupClose}`);
    await shot("split-spread");

    // Drag c (a lone tab, resting) to the bottom of b's scene: a column on the right, and a alone on the left.
    await page.mouse.move(640, 600);
    await page.waitForTimeout(320);
    group = await paneBox(b);
    await dragTo(c, { x: group.x + group.width * 0.5, y: group.y + group.height * 0.96 });
    await page.mouse.up();
    await settle();
    now = await state();
    check("a lone tab dragged to a scene's bottom edge splits below it", now.strip.length === 1 && now.groups.length === 3
      && now.layout.children?.[1]?.split === "column" && now.strip[0].tabs[0] === a, JSON.stringify(now.layout));
    await shot("three-groups");
    // Dragged out to the strip, c stands alone again and shows; b takes the whole right half of the split.
    await spread();
    const sheet = await page.locator("#ws .ws-stack[data-split]").boundingBox();
    await dragTo(c, { x: sheet.x + sheet.width + 40, y: sheet.y + sheet.height / 2 });
    await page.mouse.up();
    await settle();
    now = await state();
    check("a tab dragged out of a split to the strip stands alone, and shows", now.strip.length === 2
      && now.strip[0].tabs.join() === [a, b].join() && now.strip[1].tabs.join() === c && now.focused === c, JSON.stringify(now.strip));
    await page.evaluate((one) => window.handle.focus(one), a);
    await settle();
    const rightHalf = await paneBox(b);
    check("the split gives the share of a tab that left it to its neighbours", rightHalf.height > 700, `${rightHalf.height}`);

    // A drop on the strip reorders; a split moves as one tab.
    await page.evaluate((path) => window.handle.open(path, {}), NEB);
    await settle();  // the strip's tabs slide to their places before one is taken hold of
    now = await state();
    const d = now.focused;
    check("a file opened again opens as a lone tab after the one showing", now.strip[1].tabs.join() === d, JSON.stringify(now.strip));
    const before0 = await page.locator("#ws .ws-stack[data-split]").boundingBox();
    await dragTo(d, { x: before0.x + 4, y: before0.y + before0.height / 2 });
    await page.waitForFunction(() => new DOMMatrix(getComputedStyle(document.querySelector("#ws").shadowRoot.querySelector(".ws-stack[data-split]")).transform).m41 > 100, null, { timeout: 5_000 }).catch(() => {});
    const live = await page.evaluate((one) => {
      const root = document.querySelector("#ws").shadowRoot;
      const shift = (element) => new DOMMatrix(getComputedStyle(element).transform).m41;
      const tab = root.querySelector(`.ws-tab[data-pane="${one}"]`);
      return { tab: shift(tab), split: shift(root.querySelector(".ws-stack[data-split]")), ghost: root.querySelectorAll(".ws-ghost").length };
    }, d);
    check("a tab dragged along the strip follows the pointer, and the split it passes slides aside", live.tab < -100
      && live.split > 100 && live.ghost === 0, JSON.stringify(live));
    await shot("drag-follows");
    await page.mouse.up();
    now = await state();
    check("a drop on the strip reorders", now.strip[0].tabs.join() === d && now.strip[1].tabs.join() === [a, b].join(),
      JSON.stringify(now.strip));
    check("a second tab of an open file is not read again", (await page.evaluate(() => window.host.opened.length)) === 4);
    await page.evaluate((pane) => window.handle.close(pane), d);
    await page.evaluate((one) => window.handle.focus(one), a);
    await settle();

    // Held on its front tab, a split is taken whole and moved along the strip as one tab; it never splits.
    const front0 = await page.locator("#ws .ws-stack .ws-tab[data-front]").boundingBox();
    await page.mouse.move(front0.x + 40, front0.y + front0.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(550);
    const held = await page.locator("#ws .ws-stack[data-held]").count();
    const lastTab = await tab(c).boundingBox();
    await page.mouse.move(front0.x + 60, front0.y + front0.height / 2, { steps: 3 });
    await page.mouse.move(lastTab.x + lastTab.width + 20, lastTab.y + lastTab.height / 2, { steps: 8 });
    await page.mouse.up();
    await settle();
    now = await state();
    check("a split held on its front tab moves along the strip whole", held === 1 && now.strip.length === 2
      && now.strip[0].tabs.join() === c && now.strip[1].tabs.join() === [a, b].join(), `${held} ${JSON.stringify(now.strip)}`);
    // A tab dragged out of a split to the strip: while the drop would break it, the split's names lean.
    await page.evaluate((one) => window.handle.focus(one), a);
    await settle();
    await dragTo(b, { x: (await tab(c).boundingBox()).x + 4, y: front0.y + front0.height / 2 });
    const leaning = await page.locator("#ws .ws-stack[data-breaking] .ws-tab-title").first().evaluate((title) => getComputedStyle(title).fontStyle).catch(() => "none");
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await settle();
    check("a drag about to break a split sets its names in italic, and Escape keeps it whole", leaning === "italic"
      && (await state()).strip.length === 2, leaning);
    await page.mouse.move(640, 600);
    await page.waitForTimeout(320);

    // The split card: Frames and Link.
    const settings = page.locator("#ws .split-settings");
    check("the split card stands while a split shows", (await settings.count()) === 1);
    await settings.click();
    const card = page.locator('#ws [role="dialog"][aria-label="Frames and links"]');
    await card.waitFor();
    const named = await card.locator('button').allTextContents();
    check("the card holds Leading, Normalize, rotation, pan, zoom and playhead",
      ["Leading", "Normalize", "Rotation", "Pan", "Zoom", "Playhead"].every((name) => named.includes(name)), named.join(","));
    await shot("split-card");

    // Leading: the seven-frame run holds its last frame past it, and says "Ended".
    await page.evaluate((pane) => window.handle.pane(pane).seek(11), a);
    await settle();
    let frames = await page.evaluate(([one, two]) => [window.handle.pane(one).snapshot().frame, window.handle.pane(two).snapshot().frame], [a, b]);
    const ended = await page.locator(`#ws .shell-pane[data-pane="${b.slice(1)}"] .effects-badge`).getAttribute("aria-label");
    check("Leading: a shorter run holds its last frame", frames[0] === 11 && frames[1] === 6, JSON.stringify(frames));
    check("Leading: its badge says Ended", /Ended at .*holding the last frame/.test(ended ?? ""), ended ?? "");
    await page.locator(`#ws .shell-pane[data-pane="${b.slice(1)}"] .effects-badge`).hover();
    await page.waitForTimeout(250);
    await shot("leading-ended");

    // Normalize: both runs stand at the same fraction; between two frames the shorter glides, badged.
    await card.getByRole("radio", { name: "Normalize" }).click().catch(async () => {
      await settings.click();
      await card.getByRole("radio", { name: "Normalize" }).click();
    });
    await settle();
    frames = await page.evaluate(([one, two]) => [window.handle.pane(one).snapshot().frame, window.handle.pane(two).snapshot().frame], [a, b]);
    check("Normalize: the last frame of each run stands at the rail's end", frames[0] === 11 && frames[1] === 6, JSON.stringify(frames));
    await page.evaluate((pane) => window.handle.pane(pane).seek(4), a);
    await settle();
    const between = await page.locator(`#ws .shell-pane[data-pane="${b.slice(1)}"] .effects-badge`).getAttribute("aria-label");
    check("Normalize: between two frames the shorter run is interpolated, never ended", /Interpolated frame/.test(between ?? "")
      && !/Ended/.test(between ?? ""), between ?? "");
    await page.evaluate((pane) => window.handle.pane(pane).seek(3), b);
    await settle();
    frames = await page.evaluate(([one, two]) => [window.handle.pane(one).snapshot().frame, window.handle.pane(two).snapshot().frame], [a, b]);
    check("Normalize: frame 3 of 7 stands at 3·11/6 = 5.5, between frames 5 and 6 of the twelve", frames[1] === 3 && (frames[0] === 5 || frames[0] === 6), JSON.stringify(frames));
    await shot("normalize");
    check("the state says Normalize", (await state()).distribution === "normalize");
    // Each split keeps its own: a lone tab shows the Workspace's Leading, and the split its Normalize again.
    await page.evaluate((one) => window.handle.focus(one), c);
    await settle();
    const lone = (await state()).distribution;
    await page.evaluate((one) => window.handle.focus(one), a);
    await settle();
    check("each split keeps its own frames setting", lone === "leading" && (await state()).distribution === "normalize", lone);

    // Camera link: a turn in one group reaches the other; unlinked, it does not.
    const turn = async (pane, angles) => page.evaluate(([one, value]) => window.handle.pane(one).set({ camera: { angles: value, offset: [0, 0, 0], zoom: 1 } }), [pane, angles]);
    const angles = (pane) => page.evaluate((one) => window.handle.pane(one).snapshot().camera.angles, pane);
    await page.mouse.move(640, 400);
    const pane = await paneBox(a);
    await page.mouse.move(pane.x + pane.width * 0.5, pane.y + pane.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(pane.x + pane.width * 0.5 + 80, pane.y + pane.height * 0.5 + 20, { steps: 6 });
    await page.mouse.up();
    await settle();
    const [left, right] = [await angles(a), await angles(b)];
    check("linked: a drag in one group turns the other", Math.abs(left[1] - right[1]) < 0.5 && Math.abs(left[1]) > 1, `${left} / ${right}`);
    await page.evaluate(() => window.handle.set({ link: { rotation: false } }));
    await turn(a, [10, 20, 0]);
    await settle();
    const after = await angles(b);
    check("unlinked rotation: the other group keeps its own", Math.abs(after[1] - right[1]) < 0.5, `${after}`);
    await page.evaluate(() => window.handle.set({ link: { rotation: true } }));

    // Playhead link off: the focused group keeps the rail; the others hold their frame, moved only by their handle.
    await page.evaluate((one) => window.handle.focus(one), a);
    await page.evaluate(() => window.handle.set({ distribution: "leading", link: { playhead: false } }));
    await page.evaluate((one) => window.handle.pane(one).seek(2), b);
    await page.evaluate((one) => window.handle.pane(one).seek(9), a);
    await settle();
    frames = await page.evaluate(([one, two]) => [window.handle.pane(one).snapshot().frame, window.handle.pane(two).snapshot().frame], [a, b]);
    check("playhead unlinked: each group holds its own frame", frames[0] === 9 && frames[1] === 2, JSON.stringify(frames));
    await page.evaluate(() => window.handle.set({ link: { playhead: true } }));
    await settle();
    frames = await page.evaluate(([one, two]) => [window.handle.pane(one).snapshot().frame, window.handle.pane(two).snapshot().frame], [a, b]);
    check("playhead linked again: every group follows the rail", frames[0] === frames[1] || frames[1] === 6, JSON.stringify(frames));

    // The agent route and the pane's automation handle.
    const answer = await page.evaluate((one) => window.handle.command(one, "view.state", {}), b);
    check("command carries out an agent command on a tab's pane", typeof answer.result === "object" && answer.result !== null, Object.keys(answer).join());
    const refused = await page.evaluate(() => window.handle.command("p99", "view.state", {}));
    check("command refuses an unknown tab with a fix", typeof refused.error === "string" && typeof refused.fix === "string");
    const automation = await page.evaluate((one) => typeof window.handle.pane(one).automation()?.capture, a);
    check("pane(id).automation() is the pane's automation, with capture", automation === "function");

    // The tab menu.
    await spread();
    await tab(a).click({ button: "right" });
    const menu = page.locator('#ws [role="menu"]');
    await menu.waitFor();
    const items = await menu.getByRole("menuitem").allTextContents();
    check("a tab's menu: Split Right, Split Down, Duplicate, Move to New Window, Close, Close Others",
      ["Split Right", "Split Down", "Duplicate", "Move to New Window", "Close", "Close Others"].every((item) => items.some((text) => text.startsWith(item))), items.join("|"));
    await shot("menu");
    await menu.getByRole("menuitem", { name: /Move to New Window/ }).click();
    const request = await page.evaluate(() => window.changes.findLast((event) => event.request));
    check("Move to New Window is the host's", request?.request === "new-window" && request.pane === a, JSON.stringify(request));
    await spread();
    await tab(a).click({ button: "right" });
    await menu.getByRole("menuitem", { name: /Duplicate/ }).click();
    await settle();
    now = await state();
    check("Duplicate opens a second tab of the same file, unread", now.tabs.filter((record) => record.id === `session:${NEB}`).length === 2
      && (await page.evaluate(() => window.host.opened.length)) === 4);

    // Break Split, on a split's tab menu: its tabs stand apart, each a tab of its own.
    await spread();
    await tab(b).click({ button: "right" });
    await menu.waitFor();
    await menu.getByRole("menuitem", { name: /Break Split/ }).click();
    await settle();
    now = await state();
    check("Break Split stands a split's tabs apart where it stood", now.strip.every((entry) => entry.tabs.length === 1)
      && now.strip.length === now.tabs.length && (await page.locator("#ws .ws-stack[data-split]").count()) === 0, JSON.stringify(now.strip));

    // Keys: CmdOrCtrl.
    const mod = process.platform === "darwin" ? "Meta" : "Control";
    await page.locator("#ws .ws-strip").click({ position: { x: 1200, y: 20 } });
    const before = (await state()).groups.length;
    await page.keyboard.press(`${mod}+Backslash`);
    await settle();
    check("⌘\\ splits the group right", (await state()).groups.length === before + 1);
    await page.keyboard.press(`${mod}+1`);
    now = await state();
    const focusedGroup = now.groups.find((record) => record.tabs.includes(now.focused));
    check("⌘1 selects the strip's first tab", now.focused === now.tabs[0].pane && focusedGroup !== undefined);
    const count = now.tabs.length;
    await page.keyboard.press(`${mod}+w`);
    await settle();
    check("⌘W closes the tab", (await state()).tabs.length === count - 1);
    await page.keyboard.press(`${mod}+Shift+t`);
    await settle();
    await page.waitForTimeout(400);
    check("⌘⇧T reopens it", (await state()).tabs.length === count);
    // ⌘T is a browser's new tab: the start page stands over the groups until a file opens or the tab closes.
    const tabsBefore = (await state()).tabs.length;
    await page.keyboard.press(`${mod}+t`);
    check("⌘T shows a new tab with the start page", (await state()).newTab === true
      && (await page.locator("#ws .ws-tab-fresh").count()) === 1 && (await page.locator("#ws .ws-empty[data-fresh] .ws-open").count()) === 1);
    // Every tab of the strip is one height on one foot, and behind the new tab no other tab is held in grey.
    const feet = await page.evaluate(() => {
      const root = document.querySelector("#ws").shadowRoot;
      const tabs = [...root.querySelectorAll(".ws-strip .ws-tab")].filter((tab) => tab.getBoundingClientRect().width > 0);
      return {
        heights: [...new Set(tabs.map((tab) => Math.round(tab.getBoundingClientRect().height)))],
        feet: [...new Set(tabs.map((tab) => Math.round(tab.getBoundingClientRect().bottom)))],
        held: tabs.filter((tab) => !tab.classList.contains("ws-tab-fresh") && tab.getAttribute("aria-selected") === "true").length,
      };
    });
    check("with a new tab open, every tab is one height on one foot and none behind it is held", feet.heights.length === 1
      && feet.feet.length === 1 && feet.held === 0, JSON.stringify(feet));
    // The new tab's page stands over the tabs put away: none of their corner buttons is reachable or seen through it.
    const through = await page.evaluate(() => {
      const root = document.querySelector("#ws").shadowRoot;
      return [...root.querySelectorAll(".panel-toggle, .corner-extras-float")].map((button) => {
        const box = button.getBoundingClientRect();
        if (box.width === 0) return null;
        const top = root.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return top && button.contains(top) ? button.className : null;
      }).filter(Boolean);
    });
    check("the new tab's page covers the corner buttons of the tabs behind it", through.length === 0, through.join(", "));
    // Behind the new tab no tab is drawn at all, as behind any tab chosen: every pane is put away, its panel included.
    const panesShown = async () => page.evaluate(() => [...document.querySelector("#ws").shadowRoot.querySelectorAll(".shell-pane")]
      .filter((pane) => getComputedStyle(pane).visibility === "visible").length);
    const behindNew = await panesShown();
    check("with a new tab open, no pane is drawn behind it", behindNew === 0, String(behindNew));
    await shot("new-tab");
    await page.locator("#ws .ws-empty[data-fresh] .ws-open").click();
    check("its Open… asks the host to open files", (await page.evaluate(() => window.host.requested)) === 2);
    await page.keyboard.press(`${mod}+w`);
    check("⌘W closes the new tab and nothing else", (await state()).newTab === false && (await state()).tabs.length === tabsBefore
      && (await page.locator("#ws .ws-tab-fresh").count()) === 0);
    check("and the tabs it put away are drawn again", (await panesShown()) > 0, String(await panesShown()));
    await page.locator("#ws .ws-new").click();
    await page.locator("#ws .ws-empty[data-fresh] .ws-recent-item").first().click();
    await settle();
    check("a recent file chosen on the new tab opens and the start page goes", (await state()).newTab === false
      && (await state()).tabs.length === tabsBefore + 1);
    await shot("groups");

    // The window's least size, 360×280 (`spec/desktop/app.md`, "The window shrinks small"): nothing spills past it.
    await resize(360, 280);
    const small = await page.evaluate(() => {
      const root = document.querySelector("#ws").shadowRoot;
      const inside = (element) => { const box = element.getBoundingClientRect(); return box.left >= -0.5 && box.right <= 360.5 && box.top >= -0.5 && box.bottom <= 280.5; };
      const seen = (element) => { const box = element.getBoundingClientRect(); return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden" && getComputedStyle(element).opacity !== "0"; };
      const canvases = [...root.querySelectorAll(".shell-pane canvas")].map((canvas) => canvas.getBoundingClientRect()).filter((box) => box.width > 0);
      const strip = root.querySelector(".ws-strip");
      const tabs = [...strip.querySelectorAll(".ws-tab")].filter(seen);
      const controls = [...root.querySelectorAll("button, [role=button], input")].filter(seen);
      return {
        page: { width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight },
        canvases: canvases.map((box) => [Math.round(box.width), Math.round(box.height)]),
        tabs: tabs.map((tab) => [Math.round(tab.getBoundingClientRect().width), inside(tab)]),
        buttons: [...root.querySelectorAll(".ws-new, .strip-controls, .panel-toggle, .corner-extras-float")].filter(seen).length,
        words: tabs.filter((tab) => [...tab.querySelectorAll(".ws-tab-label, .ws-tab-close")].some(seen)).length,
        outside: controls.filter((element) => !inside(element)).map((element) => element.getAttribute("aria-label") ?? element.className),
      };
    });
    console.log(`   small window: ${JSON.stringify(small)}`);
    check("at 360×280 the page does not scroll", small.page.width <= 360 && small.page.height <= 280, JSON.stringify(small.page));
    check("at 360×280 the scene still has room", small.canvases.length > 0 && small.canvases.every(([width, height]) => width >= 120 && height >= 120), JSON.stringify(small.canvases));
    check("at 360×280 every tab stands inside the strip", small.tabs.every(([, inside]) => inside), JSON.stringify(small.tabs));
    check("at 360×280 no control sits outside the window", small.outside.length === 0, small.outside.join(", "));
    check("too small, the window hides its buttons and its tabs show nothing", small.buttons === 0 && small.words === 0,
      JSON.stringify({ buttons: small.buttons, words: small.words }));
    await shot("small");
    await resize(1280, 800);
    const grown = await page.evaluate(() => {
      const root = document.querySelector("#ws").shadowRoot;
      const seen = (element) => element.getBoundingClientRect().width > 0;
      return { buttons: [...root.querySelectorAll(".ws-new, .strip-controls, .panel-toggle")].filter(seen).length,
        words: [...root.querySelectorAll(".ws-strip .ws-tab-title")].filter(seen).length };
    });
    check("grown again, the buttons and the tabs' names come back", grown.buttons > 0 && grown.words > 0, JSON.stringify(grown));

    // The Cloud page (under Settings) is the host's: no entry without a provider; with one, its entry and page, the
    // link and its changes.
    const tiles = async () => page.evaluate(() => [...document.querySelector("#ws").shadowRoot.querySelectorAll(".settings-page-title")]
      .filter((label) => label.getBoundingClientRect().width > 0).map((label) => label.textContent));
    const toggle = page.locator("#ws .panel-toggle >> visible=true").first();
    await toggle.click();
    await settle();
    // Tailwind's shadow and transform utilities need their @property rules, which a shadow root ignores: registered on
    // the document, a switch's knob keeps its shadow (user, 2026-11-05: "all switch are fucked").
    const knob = await page.evaluate(() => {
      // A probe wearing the knob's own class, so the check needs no switch on screen.
      const root = document.querySelector("#ws").shadowRoot;
      const probe = document.createElement("span");
      probe.className = "block h-3.5 w-3.5 rounded-full bg-raised shadow-[var(--control-shadow)]";
      root.querySelector(".ws").append(probe);
      const shadow = getComputedStyle(probe).boxShadow;
      probe.remove();
      return shadow;
    });
    check("a switch's knob keeps its shadow inside the Workspace's shadow root", knob !== null && knob !== "none" && /0\.14/.test(knob), String(knob));
    await page.locator("#ws .home-tile >> visible=true", { hasText: "Settings" }).first().click();
    await settle();
    const without = await tiles();
    await page.evaluate(() => window.provideCloud({
      hosts: () => ["cluster"],
      links: async () => [{ host: "cluster", peer: "app:mac:1", up: true,
        remote: { workspaces: [{ workspace: "main", tabs: [{ title: "ALF.cif" }] }], linked: [{ peer: "app:mac:1", host: "mac", heard: "" }], jobs: { done: 2 } } }],
      connect: async () => {}, disconnect: async () => {},
      recent: () => [{ host: "cluster", field: "pane/x#1/setting/stick_radius", by: "cloud astra", at: Date.now(), here: false }],
      subscribe: () => () => {},
    }));
    await settle();
    const withCloud = await tiles();
    await page.locator("#ws .settings-page >> visible=true", { hasText: "Cloud" }).first().click();
    await settle();
    const cloudPage = await page.evaluate(() => [...document.querySelector("#ws").shadowRoot.querySelectorAll("[data-cloud='link']")].find((element) => element.getBoundingClientRect().width > 0)?.textContent ?? "");
    const cloudRecent = await page.evaluate(() => [...document.querySelector("#ws").shadowRoot.querySelectorAll("[data-cloud='recent']")].find((element) => element.getBoundingClientRect().width > 0)?.textContent ?? "");
    check("the Cloud app shows only where the host can link, with the link, what the cloud holds and who changed what",
      !without.includes("Cloud") && withCloud.includes("Cloud") && cloudPage.includes("cluster") && cloudPage.includes("ALF.cif")
      && cloudPage.includes("2 done") && cloudRecent.includes("stick radius") && cloudRecent.includes("cloud astra"),
      JSON.stringify({ without, withCloud, cloudPage, cloudRecent }));
    await shot("cloud-app");
    await page.evaluate(() => window.provideCloud(null));

    // Close everything: groups go with their last tabs, and the host hears each file let go of.
    for (const record of (await state()).tabs) await page.evaluate((one) => window.handle.close(one), record.pane);
    await settle();
    now = await state();
    const closed = await page.evaluate(() => window.host.closed);
    check("closing every tab leaves the empty window", now.groups.length === 0 && (await page.locator("#ws .ws-open").count()) === 1);
    // ⌘W closed one file and ⌘⇧T read it again, so that one is let go of twice; every other once.
    check("the host hears each file let go of each time it was opened", new Set(closed).size === 4
      && closed.length === (await page.evaluate(() => window.host.opened.length)), closed.join(","));
    // A file asked for shows at once: its tab in the strip, shown, and the sheet with its spinner over the stage, while
    // the read goes on; once its first picture is ready the sheet fades away (user, 2026-11-05).
    const hold = () => page.evaluate(() => { window.host.gate = new Promise((done) => { window.host.release = () => { window.host.gate = null; done(); }; }); });
    const loading = () => page.evaluate(() => {
      const root = document.querySelector("#ws").shadowRoot;
      const sheet = root.querySelector(".ws-loading");
      return {
        on: sheet?.hasAttribute("data-on") ?? false,
        words: sheet?.querySelector(".ws-loading-name")?.textContent ?? "",
        spinner: Boolean(sheet?.querySelector(".ws-spinner")),
        openings: [...root.querySelectorAll(".ws-tab-opening")].map((tab) => [tab.textContent, tab.getAttribute("aria-selected")]),
        startPage: root.querySelectorAll(".ws-empty").length,
      };
    });
    await page.evaluate(() => window.handle.newTab());
    await settle();
    await hold();
    const asking = page.evaluate((path) => window.handle.open(path).then((pane) => ({ pane }), (error) => ({ error: String(error) })), LONE);
    await page.waitForTimeout(80);
    const during = await loading();
    check("a file asked for from the new tab shows at once: its tab shown, the start page gone, a spinner over the stage",
      during.on && during.spinner && during.words.includes("Al_0co2.cif") && during.startPage === 0
      && during.openings.length === 1 && during.openings[0][0].includes("Al_0co2.cif") && during.openings[0][1] === "true", JSON.stringify(during));
    await shot("opening");
    await page.evaluate(() => window.host.release());
    const landed = await asking;
    await page.waitForFunction(() => !document.querySelector("#ws").shadowRoot.querySelector(".ws-loading")?.hasAttribute("data-on"), null, { timeout: 30_000 });
    const afterOpen = await loading();
    const told = await page.evaluate((pane) => window.openedEvents.find((event) => event.pane === pane), landed.pane);
    now = await state();
    check("read and drawn, the file's tab takes the opening's place and the sheet fades away",
      !afterOpen.on && afterOpen.openings.length === 0 && now.focused === landed.pane && now.tabs.length === 1, JSON.stringify({ afterOpen, landed, focused: now.focused }));
    check("the open says what it cost, by stage, up to its first picture",
      typeof told?.ms?.host === "number" && typeof told?.ms?.pane === "number" && typeof told?.ms?.picture === "number", JSON.stringify(told));
    // The opening's close stops the wait: its tab goes, the file read for it is let go, and nothing is said to be wrong.
    await hold();
    const stopping = page.evaluate((path) => window.handle.open(path).then((pane) => ({ pane }), (error) => ({ error: String(error), name: error?.name })), NEB);
    await page.waitForTimeout(80);
    await page.locator("#ws .ws-tab-opening .ws-tab-close").click();
    await settle();
    const stopped = await loading();
    await page.evaluate(() => window.host.release());
    const outcome = await stopping;
    await settle();
    now = await state();
    const letGo = await page.evaluate(() => window.host.closed.at(-1));
    check("the opening's close takes its tab away and lets the file go, quietly",
      !stopped.on && stopped.openings.length === 0 && typeof outcome.pane === "string" && !now.tabs.some(tab => tab.pane === outcome.pane) && now.tabs.length === 1
      && letGo === `session:${NEB}`, JSON.stringify({ stopped, outcome, tabs: now.tabs.length, letGo }));
    // A file chosen while another reads opens behind the tab the person turned to.
    await hold();
    const behind = page.evaluate((path) => window.handle.open(path), CINEB);
    await page.waitForTimeout(80);
    await page.locator(`#ws .ws-tab[data-pane="${landed.pane}"]`).click();
    await settle();
    const turned = await loading();
    await page.evaluate(() => window.host.release());
    const behindPane = await behind;
    await settle();
    now = await state();
    check("turning to another tab while a file reads shows that tab; the file opens behind it",
      !turned.on && turned.openings.length === 1 && turned.openings[0][1] === "false"
      && now.focused === landed.pane && now.tabs.some((tab) => tab.pane === behindPane), JSON.stringify({ turned, focused: now.focused, behindPane }));
    for (const record of (await state()).tabs) await page.evaluate((one) => window.handle.close(one), record.pane);
    await settle();
    {
      // One run in three columns: the columns are equal, and every pane draws the run at one size.
      const first = await page.evaluate((path) => window.handle.open(path), NEB);
      await settle();
      await page.evaluate((path) => window.handle.open(path, { split: "right" }), NEB);
      await settle();
      await page.evaluate((path) => window.handle.open(path, { split: "right" }), NEB);
      await page.waitForTimeout(1500);
      const layout = (await state()).layout;
      check("a split of three columns gives each an equal share", layout?.sizes?.length === 3
        && layout.sizes.every((share) => Math.abs(share - 1 / 3) < 1e-9), JSON.stringify(layout?.sizes));
      await shot("three-columns");
      for (const record of (await state()).tabs) await page.evaluate((one) => window.handle.close(one), record.pane);
      await settle();
      // Twelve tabs: past their narrowest they keep 96 px, the row scrolls with the one showing in view, and the
      // new-tab button stays in view, clear of the strip's end inset.
      for (let count = 0; count < 12; count += 1) await page.evaluate((path) => window.handle.open(path), LONE);
      await page.waitForTimeout(1200);
      const many = await page.evaluate(() => {
        const root = document.querySelector("#ws").shadowRoot;
        const row = root.querySelector(".ws-tabs");
        const rowBox = row.getBoundingClientRect();
        const plus = root.querySelector(".ws-new").getBoundingClientRect();
        const showing = root.querySelector('.ws-tab[aria-selected="true"][data-focused]').getBoundingClientRect();
        const widths = [...row.querySelectorAll(":scope > .ws-tab")].map((tab) => Math.round(tab.getBoundingClientRect().width));
        return { widths, scrolls: row.scrollWidth > row.clientWidth, plusLeft: Math.round(plus.left), plusRight: Math.round(plus.right),
          showingInView: showing.left >= rowBox.left - 1 && showing.right <= rowBox.right + 1, width: innerWidth };
      });
      check("past their narrowest the tabs keep 96 px and the row scrolls, the one showing in view",
        many.widths.length === 12 && many.widths.every((width) => width === 96) && many.scrolls && many.showingInView, JSON.stringify(many));
      check("with the row scrolling the new-tab button stays in view, clear of the strip's end inset",
        many.plusLeft > 0 && many.plusRight <= many.width - 44, JSON.stringify(many));
      const endsAt = (left) => page.evaluate(async (scroll) => {
        const row = document.querySelector("#ws").shadowRoot.querySelector(".ws-tabs");
        // The fade follows the row's scroll event, which a page drawing twelve tabs in software sends frames later.
        const scrolled = new Promise((done) => { row.addEventListener("scroll", done, { once: true }); setTimeout(done, 5000); });
        row.scrollLeft = scroll === "end" ? row.scrollWidth : 0;
        await scrolled;
        await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 50)));
        return { before: row.hasAttribute("data-before"), after: row.hasAttribute("data-after") };
      }, left);
      const atEnd = await endsAt("end");
      const atStart = await endsAt("start");
      check("a scrolled row fades at the end with tabs past it, not at the end it reaches",
        atEnd.before && !atEnd.after && !atStart.before && atStart.after, JSON.stringify({ atEnd, atStart }));
      await shot("many-tabs");
      for (const record of (await state()).tabs) await page.evaluate((one) => window.handle.close(one), record.pane);
      await settle();
      // Two lone tabs of one run, the second dragged into a split beside the first: each pane frames its run centred.
      // Titled at length, so that a narrow pane has to cut its caption.
      await page.evaluate(() => { window.host.titled = "Nudged elastic band of a turning formate"; });
      const left = await page.evaluate((path) => window.handle.open(path), NEB);
      const right = await page.evaluate((path) => window.handle.open(path), NEB);
      await page.waitForTimeout(1200);
      await page.evaluate((one) => window.handle.focus(one), left);
      await settle();
      const target = await paneBox(left);
      await dragTo(right, { x: target.x + target.width * 0.95, y: target.y + target.height * 0.5 });
      await page.mouse.up();
      await page.waitForTimeout(1500);
      await shot("split-from-lone");
      // A narrow pane's caption stays on the pane's foot, across the row and over the triad, inside the pane, on one line cut with "…".
      await resize(420, 800);
      const captions = await page.evaluate(() => [...document.querySelector("#ws").shadowRoot.querySelectorAll(".shell-pane[data-pane]")]
        .map((pane) => ({ pane: pane.getBoundingClientRect(), title: pane.querySelector(".scene-title"), triad: pane.querySelector(".scene-gizmo") }))
        .filter(({ title }) => title && title.getBoundingClientRect().width > 0)
        .map(({ pane, title, triad }) => {
          const box = title.getBoundingClientRect(), words = title.querySelector(".truncate"), corner = triad.getBoundingClientRect();
          return {
            foot: Math.abs(pane.bottom - box.bottom) < 40,
            over: box.left < corner.right && Number(getComputedStyle(title).zIndex) > Number(getComputedStyle(triad).zIndex),
            inside: box.right <= pane.right + 1,
            whole: !words || words.scrollWidth <= words.clientWidth + 1,
            ellipsis: !!words && getComputedStyle(words).textOverflow === "ellipsis" && getComputedStyle(words).whiteSpace === "nowrap",
          };
        }));
      check("a narrow pane's caption stays on the foot, over the triad, on one line that ends in an ellipsis when cut",
        captions.length === 2 && captions.every((caption) => caption.foot && caption.over && caption.inside && !caption.whole && caption.ellipsis), JSON.stringify(captions));
      await shot("narrow-captions");
      await page.setViewportSize({ width: 1280, height: 800 });
      await settle();
      for (const record of (await state()).tabs) await page.evaluate((one) => window.handle.close(one), record.pane);
      await settle();
      // A narrow window: the panel and the list are one drawer at a time along its foot (`spec/panel/card-or-cover.md`).
      await page.evaluate((path) => window.handle.open(path), NEB);
      await page.waitForTimeout(1200);
      await resize(600, 800);
      const surfaces = () => page.evaluate(() => {
        const root = document.querySelector("#ws").shadowRoot;
        const at = (selector) => {
          const element = root.querySelector(selector);
          const rect = element?.getBoundingClientRect();
          return rect && rect.height > 0 && element.checkVisibility({ visibilityProperty: true }) ? { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom } : null;
        };
        return { stage: at(".ws-stage"), panel: at(".panel-frame-open .panel-pane"), list: at(".strip-frame-open .strip-pane"), rail: at(".frame-rail"),
          caption: at(".shell-pane .scene-title"), triad: at(".shell-pane .scene-gizmo"), row: at(".strip-controls"), toggle: at(".panel-toggle") };
      });
      const across = (surface, stage) => surface && surface.left === stage.left && surface.right === stage.right && Math.abs(surface.bottom - stage.bottom) <= 1;
      const clear = (now, surface) => [now.rail, now.caption, now.triad].every((each) => !each || each.bottom <= surface.top);
      const root = page.locator("#ws");
      await root.locator(".panel-toggle:visible").first().click();
      await settle();
      const withPanel = await surfaces();
      check("in a narrow window the panel is a drawer half the pane tall, the rail, the triad and the caption above it",
        across(withPanel.panel, withPanel.stage) && Math.abs((withPanel.stage.bottom + withPanel.stage.top) / 2 - withPanel.panel.top) <= 1 && clear(withPanel, withPanel.panel), JSON.stringify(withPanel));
      await shot("narrow-panel");
      const pull = async (selector, by) => {
        const grip = await root.locator(`${selector} .drawer-grip`).first().boundingBox();
        await page.mouse.move(300, grip.y + grip.height / 2);
        await page.mouse.down();
        await page.mouse.move(300, grip.y + grip.height / 2 + by, { steps: 4 });
        await page.mouse.up();
        await settle();
      };
      await pull(".panel-frame-open", -120);
      const pulled = await surfaces();
      check("its top edge drags up with the pointer", Math.abs(withPanel.panel.top - pulled.panel.top - 120) <= 1, JSON.stringify(pulled.panel));
      await root.locator(".strip-toggle").click();
      await settle();
      const withList = await surfaces();
      check("the list opens as a drawer in the panel's place, and what stands at the foot goes above it",
        !withList.panel && across(withList.list, withList.stage) && clear(withList, withList.list), JSON.stringify(withList));
      await shot("narrow-list");
      await root.locator(".panel-toggle:visible").first().click();
      await settle();
      const back = await surfaces();
      check("the panel opened again shuts the list", !!back.panel && !back.list, JSON.stringify(back));
      await pull(".panel-frame-open", 700);
      check("let go by the foot the drawer shuts", !(await surfaces()).panel);
      const off = [];
      for (let width = 1000; width >= 480; width -= 20) {
        await page.setViewportSize({ width, height: 800 });
        await page.waitForTimeout(120);
        const { row, toggle } = await surfaces();
        if (!row || !toggle || Math.abs(row.top + row.bottom - toggle.top - toggle.bottom) > 2 || row.right > toggle.left) off.push([width, row, toggle]);
      }
      check("the list's row and the panel's button keep one line at every width that shows them", off.length === 0, JSON.stringify(off));
      await page.setViewportSize({ width: 1280, height: 800 });
      await settle();
      for (const record of (await state()).tabs) await page.evaluate((one) => window.handle.close(one), record.pane);
      await settle();
    }

    const pageErrors = await page.evaluate(() => window.errors);
    check("no errors", errors.length === 0 && pageErrors.length === 0, [...errors, ...pageErrors].join(" | "));
    await page.close();
  }
} finally {
  await browser?.close();
  if (server?.listening) await new Promise((done) => server.close(done));
  rmSync(work, { recursive: true, force: true });
}
console.log(`screenshots: ${shots}`);
const failed = checks.filter((passed) => !passed).length;
console.log(failed ? `${failed} of ${checks.length} checks failed` : `all ${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
