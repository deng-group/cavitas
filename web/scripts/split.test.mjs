/**
 * A split page in a real browser: three bands, two of them drawn at first.
 *
 * Built by the Python package itself, served from loopback like `split.serve()`,
 * and driven through the page the way a reader drives it: keys for the frames,
 * a drag on the canvas for the camera, the settings popover, the divider, a
 * double-click on a caption. The window is narrow enough that each pane is
 * under 640px, as a notebook's are.
 */
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { pane as paneAt } from "./panes.mjs";

const REPO = resolve(import.meta.dirname, "../..");
const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

const page_html = execFileSync(
  "python",
  [
    "-c",
    `
import sys
from pymatgen.core import Structure
import cavitas
base = Structure.from_file("tests/data/Al_0co2_empty.cif")
def band(count, reach, name, **style):
    frames = []
    for index in range(count):
        frame = base.copy()
        frame.translate_sites(range(len(frame)), [0, 0, reach * index / count], frac_coords=False)
        frames.append((frame, {"locator": f"{index:02d}", "image": index}))
    return cavitas.View(frames, query=f"{name} band", sort="image", title=name, **style)
page = cavitas.Split(
    band(3, 0.3, "short"), band(5, 0.6, "long", background_color="#000000"), band(3, 0.6, "sparse"),
    show=["short", "long"], align={"sparse": [0, 2, 4]},
)
sys.stdout.write(page.page_html())
`,
  ],
  { cwd: REPO, maxBuffer: 64 * 1024 * 1024 },
).toString();

const server = createServer((_, response) => {
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  response.end(page_html);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${server.address().port}/`;

// Odd, so the hairline between two panes leaves them equally wide and their own framings the same (`spec/split/linked-camera.md`).
const WIDTH = 1001;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: WIDTH, height: 700 } });
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
// The browser's own full screen answers only the display-mode query, stood in
// for here since a headless browser has no F11.
await page.addInitScript(() => {
  if (window.self !== window.top) return;
  const listeners = new Set();
  const query = { matches: false, addEventListener: (_, listener) => listeners.add(listener), removeEventListener: (_, listener) => listeners.delete(listener) };
  const real = window.matchMedia.bind(window);
  window.matchMedia = (text) => (text === "(display-mode: fullscreen)" ? query : real(text));
  window.__f11 = (on) => { query.matches = on; for (const listener of listeners) listener(); };
});
await page.goto(url);

const panes = () => [0, 1, 2].map((index) => paneAt(page, index));
const ready = async () => {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const counts = await Promise.all(
      panes().map((frame) => frame.evaluate(() => Boolean(window.cavitas?.renderer())).catch(() => false)),
    );
    if (counts.length === 3 && counts[0] && counts[1]) return true;
    await page.waitForTimeout(100);
  }
  return false;
};
check("every pane on screen opens", await ready());
await page.waitForTimeout(800);
const loaded = (index) => panes()[index].evaluate(() => Boolean(window.cavitas)).catch(() => false);
check("the pane put away is not loaded while it has never been shown", !(await loaded(2)));

const noticeRegions = await page.evaluate(() =>
  [...document.querySelectorAll('[role="status"]')].map((region) => {
    const box = region.getBoundingClientRect();
    return box.left + box.width / 2;
  }),
);
check("a notice has one place on the page, its bottom centre",
  noticeRegions.length === 1 && Math.abs(noticeRegions[0] - WIDTH / 2) < 1, JSON.stringify(noticeRegions));

// A served page draws every pane into its one context, behind the frames; see
// `viewer/gl/shared.ts`. What is checked is what the page shows, not what the
// canvas holds: a pane whose scene names its background in Python once laid
// that colour over its whole document, and every pane of the notebook's black
// band showed nothing while the canvas under it was drawn. One pane here is
// black for that reason.
const panesOnScreen = await page.evaluate(() =>
  [...document.querySelectorAll(".shell-pane[data-pane]")]
    .filter((root) => getComputedStyle(root).visibility !== "hidden")
    .map((root) => {
      const box = root.getBoundingClientRect();
      return { x: box.left, y: box.top, width: box.width, height: box.height, shared: root.dataset.sharedCanvas !== undefined };
    }),
);
const panesShown = [];
for (const rect of panesOnScreen) {
  const shot = await page.screenshot({ clip: { x: rect.x + 60, y: rect.y + 60, width: rect.width - 120, height: rect.height - 120 } });
  const drawn = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const board = document.createElement("canvas");
    board.width = image.width;
    board.height = image.height;
    const painter = board.getContext("2d");
    painter.drawImage(image, 0, 0);
    const pixels = painter.getImageData(0, 0, image.width, image.height).data;
    const ground = [pixels[0], pixels[1], pixels[2]];
    let count = 0;
    for (let at = 0; at < pixels.length; at += 4) {
      if (Math.abs(pixels[at] - ground[0]) + Math.abs(pixels[at + 1] - ground[1]) + Math.abs(pixels[at + 2] - ground[2]) > 90) count += 1;
    }
    return count;
  }, shot.toString("base64"));
  panesShown.push({ shared: rect.shared, drawn });
}
check(
  "the panes draw into the page's one canvas, and each shows its scene, black ground or white",
  panesShown.length === 2 && panesShown.every((pane) => pane.shared && pane.drawn > 3000),
  JSON.stringify(panesShown),
);

const views = () =>
  page.evaluate(() =>
    [...document.querySelectorAll(".shell-pane[data-pane]")].map((_, index) => window.cavitas.panes[index]?.renderer()?.getView() ?? null),
  );
// Read once the next paint has been made, in one task: a pane a frame behind
// the pane under the hand would be caught here.
const paintedViews = () =>
  page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() =>
          setTimeout(() =>
            done(
              [...document.querySelectorAll(".shell-pane[data-pane]")].map(
                (_, index) => window.cavitas.panes[index]?.renderer()?.getView() ?? null,
              ),
            ),
          ),
        ),
      ),
  );
const same = (a, b, from, to) => a.slice(from, to).every((value, index) => Math.abs(value - b[from + index]) < 1e-5);
const drawn = () =>
  page.$$eval(".shell-pane", (elements) => elements.map((element) => (element.style.visibility === "hidden" ? 0 : element.offsetWidth)));
const drag = async (from, to, afterEach) => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let step = 1; step <= 8; step += 1) {
    await page.mouse.move(from.x + ((to.x - from.x) * step) / 8, from.y + ((to.y - from.y) * step) / 8);
    if (afterEach) await afterEach();
  }
  await page.mouse.up();
  await page.waitForTimeout(300);
};
const pane = (index) => panes()[index];
const box = async (frame, selector) => {
  const offset = await (await frame.frameElement()).boundingBox();
  const inner = await frame.locator(selector).first().boundingBox();
  return inner && { ...inner, x: inner.x, y: inner.y, top: inner.y - offset.y, offset };
};

check("the page carries its application once", (page_html.match(/<script type="module"/g) ?? []).length === 1);
check("only the panes named in show are drawn at first", JSON.stringify((await drawn()).map(Boolean)) === "[true,true,false]", JSON.stringify(await drawn()));

const toggle = await page.locator(".strip-toggle").boundingBox();
const paneToggle = await pane(0).locator(".panel-toggle").first().boundingBox();
check(
  "a pane's panel toggle stands on the page row's line",
  Math.abs(toggle.y - paneToggle.y) < 0.5,
  `row ${toggle.y}, pane ${paneToggle.y}`,
);
check(
  "a pane's top-right holds only its panel toggle, and the effects badge saying periodic context is on",
  (await pane(0).locator(".window-toggle, .link-capsule").count()) === 0 &&
    (await pane(0).locator(".effects-line").evaluateAll((lines) => lines.map((line) => [...line.classList].find((name) => name.startsWith("effects-line-"))).join())) === "effects-line-context",
);

const title = await box(pane(1), ".scene-title");
const paneBox = await (await pane(1).frameElement()).boundingBox();
const titleStyle = await pane(1).locator(".scene-title").evaluate((element) => {
  const style = getComputedStyle(element);
  return [style.height, style.borderRadius, getComputedStyle(element.firstElementChild).fontSize].join(" ");
});
check(
  "a pane's caption stands at its bottom right, in the viewer's own caption style",
  paneBox.y + paneBox.height - (title.y + title.height) < 30 &&
    paneBox.x + paneBox.width - (title.x + title.width) < 30 &&
    titleStyle === "36px 18px 15px",
  titleStyle,
);

const [opened0, opened1] = await views();
check("linked panes open turned and zoomed alike", same(opened0, opened1, 3, 8));
check(
  "they open framed, not on the default camera, each centred in the whole pane, the rail taking none of it",
  opened0[3] > 1 && Math.abs(opened0[3] - opened1[3]) < 1e-6 && Math.abs(opened0[0] - opened1[0]) < 1e-3,
  `distance ${opened0[3].toFixed(2)}, pan x ${opened0[0].toFixed(2)} and ${opened1[0].toFixed(2)}`,
);

await page.locator(".strip-toggle").focus();
for (let step = 0; step < 4; step += 1) await page.keyboard.press("ArrowRight");
await page.waitForTimeout(900);
const words = (index) => pane(index).locator(".scene-title").innerText();
check("the shorter band holds its last frame and says so", /held at its last frame/.test(await words(0)), await words(0));
check("the longer band reaches the page's frame", /04/.test(await words(1)) && !/held/.test(await words(1)), await words(1));

let lagged = 0;
await drag({ x: 750, y: 350 }, { x: 830, y: 410 }, async () => {
  const [a, b] = await paintedViews();
  if (!same(a, b, 4, 8)) lagged += 1;
});
const [turned0, turned1] = await views();
check("a turn in one pane is in the other in the same paint", lagged === 0 && !same(turned1, opened1, 4, 8), `${lagged} of 8 moves apart`);


await pane(0).locator(".panel-toggle").first().click();
await page.waitForTimeout(500);
const panel = await box(pane(0), ".panel-frame-open .panel-pane");
const rail = await page.locator(".frame-rail").boundingBox();
check(
  "a narrow pane's panel is a drawer across its foot, and the page's rail ends above it",
  panel !== null && Math.abs(panel.width - panel.offset.width) <= 1 && Math.abs(panel.height - 350) <= 1 && rail.y + rail.height <= panel.y,
  panel && `${Math.round(panel.x)}..${Math.round(panel.x + panel.width)} from ${Math.round(panel.y)}, rail ends ${Math.round(rail.y + rail.height)}`,
);
await pane(0).locator('button[aria-label="Close the panel (P)"]').click();

const settings = page.locator('button[aria-label="Panes and camera link"]');
await settings.click();
const popover = page.locator('[role="dialog"][aria-label="Panes and camera link"]');
check("the settings popover wears the frame-rate popover's box", (await popover.getAttribute("class")).split(" ").includes("playback-rate-popover"));
await popover.locator('.rate-preset:has-text("Zoom")').click();
await page.keyboard.press("Escape");
await page.mouse.move(750, 350);
await page.mouse.wheel(0, -400);
await page.waitForTimeout(400);
const [zoomed0, zoomed1] = await views();
check(
  "a channel taken off the link stays in its own pane",
  Math.abs(zoomed1[3] - turned1[3]) > 1e-3 && Math.abs(zoomed0[3] - turned0[3]) < 1e-6,
  `${turned1[3]} -> ${zoomed1[3]}`,
);

await pane(0).evaluate(() => {
  window.__kept = true;
});
await settings.click();
await popover.locator('.rate-preset:has-text("short")').click();
await page.waitForTimeout(300);
check("a pane put away gives the page to the others", JSON.stringify((await drawn()).map(Boolean)) === "[false,true,false]", JSON.stringify(await drawn()));
await page.keyboard.press("Escape");
await page.evaluate(() => window.cavitas.panes[0].setPanel(true));
await page.waitForTimeout(300);
const ghost = await page.evaluate(() => {
  const close = document.querySelector('.shell-pane[data-pane="0"] button[aria-label="Close the panel (P)"]').getBoundingClientRect();
  return {
    seen: document.querySelector('.shell-pane[data-pane="0"] .panel-pane').checkVisibility({ visibilityProperty: true }),
    hit: document.elementFromPoint(close.x + close.width / 2, close.y + close.height / 2)?.closest(".shell-pane")?.getAttribute("data-pane") ?? null,
  };
});
check(
  "a pane put away with its panel open shows none of it and takes no press",
  !ghost.seen && ghost.hit !== "0",
  JSON.stringify(ghost),
);
await page.evaluate(() => window.cavitas.panes[0].setPanel(false));
await pane(1).locator(".panel-toggle").first().click();
await page.waitForTimeout(500);
const clear = await pane(1).locator('button[aria-label="Close the panel (P)"]').boundingBox();
check(
  "a panel the page's row does not reach opens at the top, its toggle still on the row's line",
  Math.abs(clear.y + clear.height / 2 - (toggle.y + toggle.height / 2)) < 0.5,
  `row centre ${toggle.y + toggle.height / 2}, open toggle centre ${clear.y + clear.height / 2}`,
);
await pane(1).locator('button[aria-label="Close the panel (P)"]').click();
const [away0] = await views();
await drag({ x: 500, y: 350 }, { x: 560, y: 390 });
const [still0, moved1] = await views();
check("a pane put away is not turned while it is away", same(still0, away0, 4, 8) && !same(moved1, away0, 4, 8));
await settings.click();
await popover.locator('.rate-preset:has-text("short")').click();
await popover.locator('.rate-preset:has-text("sparse")').click();
await page.keyboard.press("Escape");
await page.waitForTimeout(500);
for (let attempt = 0; attempt < 50 && !(await pane(2).evaluate(() => Boolean(window.cavitas?.renderer())).catch(() => false)); attempt += 1) {
  await page.waitForTimeout(100);
}
await page.waitForTimeout(500);
const firstShown = await views();
check(
  "a pane put away loads when it is first shown, turned as the linked panes are",
  firstShown[2] !== null && same(firstShown[2], firstShown[1], 4, 8),
  firstShown[2] && `${firstShown[2].slice(4, 8).map((v) => v.toFixed(4))} vs ${firstShown[1].slice(4, 8).map((v) => v.toFixed(4))}`,
);
check("a pane drawn again was never reloaded", await pane(0).evaluate(() => window.__kept === true));
check("and it is turned as the page was turned while it was away", same((await views())[0], moved1, 4, 8));
const row = await page.locator(".strip-controls").boundingBox();
const narrowToggle = await pane(0).locator(".panel-toggle").first().boundingBox();
check(
  "over a pane too narrow for the whole row, the row puts its frame arrows away and the pane keeps its toggle",
  !(await page.locator(".strip-steps").isVisible()) && Math.abs(narrowToggle.y - row.y) < 0.5 && row.x + row.width < narrowToggle.x,
  `row ends ${row.x + row.width}, toggle at ${narrowToggle.x}`,
);
const widths = await drawn();
check(
  "the pane behind the rail is as wide as the others beside it",
  Math.max(...widths) - Math.min(...widths) <= 1,
  JSON.stringify(widths),
);
await page.locator(".strip-toggle").focus();
for (let step = 0; step < 3; step += 1) await page.keyboard.press("ArrowLeft");
await page.waitForTimeout(700);
const badge = pane(2).locator(".effects-badge");
if (await badge.count()) await badge.hover();
await page.waitForTimeout(250);
const tip = pane(2).locator(".effects-line-fill");
const badgeTitle = (await tip.count()) ? `${await tip.textContent()} opacity ${await tip.evaluate((node) => getComputedStyle(node.closest(".effects-list")).opacity)}` : "";
check("its badge is the square stack", (await badge.locator("svg.lucide-square-stack").count()) === 1);
check("between two of its frames an aligned pane lists, on hover, that the frame is interpolated", /^Interpolated frame 00–01, not computed opacity 1$/.test(badgeTitle), badgeTitle);
check("its caption names the two frames", /00–01/.test(await words(2)), await words(2));
await pane(2).locator(".panel-toggle").first().click();
await pane(2).locator(".home-tile", { hasText: "Scene" }).click();
await page.waitForTimeout(500);
const headerSlots = await pane(2).evaluate(() =>
  [".panel-home", ".panel-title", ".effects-badge", ".panel-sync-all", ".panel-search-open", '.panel-header button[aria-label="Close the panel (P)"]'].map((selector) => {
    const rect = document.querySelector(selector).getBoundingClientRect();
    return [Math.round(rect.left), Math.round(rect.right)];
  }),
);
check(
  "with the panel open Home leads the title, and the badge stands past link, search and close, one gap along, covering none of them",
  headerSlots[0][1] + 5 === headerSlots[1][0] &&
    headerSlots.slice(3).every(([left], index) => headerSlots[index + 2][1] + 5 === left),
  JSON.stringify(headerSlots),
);
await pane(2).locator('button[aria-label="Close the panel (P)"]').click();
await page.locator(".strip-toggle").focus();
await page.keyboard.press("ArrowRight");
await page.waitForTimeout(700);
check("on one of its own frames the list says nothing of an interpolated frame",
  (await pane(2).locator(".effects-line-fill").count()) === 0, await words(2));
check("a pane with every one of the page's frames never lists one",
  (await pane(0).locator(".effects-line-fill").count()) === 0 && (await pane(1).locator(".effects-line-fill").count()) === 0);
await page.keyboard.press("Home");
await page.waitForTimeout(700);
await page.keyboard.press(" ");
const seen = [];
for (let sample = 0; sample < 30; sample += 1) {
  seen.push((await pane(2).locator(".effects-line-fill").count()) === 1 ? "B" : ".");
  await page.waitForTimeout(60);
}
await page.keyboard.press(" ");
await page.waitForTimeout(900);
check("while the page plays across the aligned pane's gaps its list says so", seen.includes("B"), seen.join(""));

await page.keyboard.press("l");
await page.waitForTimeout(400);
const formulas = await page.locator(".strip-pane").innerText();
check("the page's list carries each frame's formula", /Al/.test(formulas), formulas.slice(0, 80).replace(/\n/g, " "));
await page.keyboard.press("l");
await page.waitForTimeout(300);

await pane(1).locator(".scene-title").dblclick();
await page.waitForTimeout(300);
const maximized = (await drawn()).map(Boolean);
check("a double-click on a caption gives its pane the page", JSON.stringify(maximized) === "[false,true,false]", JSON.stringify(maximized));
await page.keyboard.press("Escape");
await page.waitForTimeout(300);
check("Esc, pressed in the pane, brings the others back", (await drawn()).every(Boolean));

const before = await drawn();
await drag({ x: before[0], y: 400 }, { x: 400, y: 400 });
const after = await drawn();
check("the divider moves the share between the panes", Math.abs(after[0] - 400) <= 2, JSON.stringify(after));

await page.evaluate(() => {
  const lines = window.__cavitasLines;
  const receive = lines[1];
  window.__heard = [];
  lines[1] = (message) => {
    window.__heard.push(message.kind === "motion" ? `motion:${message.motion.kind}` : message.kind);
    receive(message);
  };
});
await page.locator(".strip-toggle").focus();
await page.keyboard.press(" ");
const glided = await pane(1).evaluate(
  () =>
    new Promise((done) => {
      const heights = [];
      const sample = () => {
        heights.push(window.cavitas.points()[0][2].toFixed(4));
        if (heights.length < 40) requestAnimationFrame(sample);
        else done(heights);
      };
      requestAnimationFrame(sample);
    }),
);
await page.keyboard.press(" ");
await page.waitForTimeout(200);
const heard = await page.evaluate(() => window.__heard);
check(
  "while the page plays, a pane reads the clock it was handed, and is told nothing on each frame",
  heard.filter((kind) => kind === "motion:play").length === 1 && heard.filter((kind) => kind !== "view").length <= 3,
  heard.join(" "),
);
check(
  "and draws between its frames on its own animation frames",
  new Set(glided).size > 10,
  `${new Set(glided).size} heights in ${glided.length} frames`,
);

await page.locator(".strip-toggle").focus();
for (let step = 0; step < 5; step += 1) await page.keyboard.press("ArrowLeft");
await page.waitForTimeout(1500);
const height = (index) => pane(index).evaluate(() => window.cavitas.points()[0][2]);
const origin = [await height(1), await height(2)];
const risen = async () => [(await height(1)) - origin[0], (await height(2)) - origin[1]];
const track = await page.locator(".frame-rail-track").boundingBox();
const along = track.x + track.width / 2;
await page.mouse.move(along, track.y);
await page.mouse.down();
const under = [];
for (let step = 1; step <= 24; step += 1) {
  await page.mouse.move(along, track.y + (track.height * 0.5 * step) / 24);
  await page.waitForTimeout(30);
  under.push(await risen());
}
await page.mouse.up();
// Software GL draws three panes at a few frames a second here, so the walk
// back to the frame is given well over its 600 ms to be seen arriving.
const climbs = (column) => under.every((row, index) => index === 0 || row[column] >= under[index - 1][column] - 1e-6);
const shades = (column) => new Set(under.map((row) => row[column].toFixed(5))).size;
check(
  "under a hand on the page's rail every pane walks its path, between its frames and never back",
  climbs(0) && climbs(1) && shades(0) >= 12 && shades(1) >= 12,
  `long ${under.map((row) => row[0].toFixed(3)).join(" ")} | sparse ${under.map((row) => row[1].toFixed(3)).join(" ")}`,
);
await page.waitForTimeout(1500);
const landed = await risen();
check(
  "let go, each pane comes to rest exactly on its frame",
  Math.abs(landed[0] - 0.24) < 1e-6 && Math.abs(landed[1] - 0.2) < 1e-6,
  landed.map((value) => value.toFixed(6)).join(" "),
);
await page.locator(".strip-toggle").focus();
await page.keyboard.press("ArrowRight");
await page.waitForTimeout(300);
const walking = (await risen())[0];
await page.waitForTimeout(1500);
const arrived = (await risen())[0];
check(
  "a step by hand walks every pane there along the page's ease, and lands on the frame",
  walking > 0.24 + 0.005 && walking < 0.36 - 0.005 && Math.abs(arrived - 0.36) < 1e-6,
  `${walking.toFixed(4)} then ${arrived.toFixed(6)}`,
);

const record = JSON.parse((await page.evaluate(() => localStorage.getItem("cavitas:viewer-state:v3"))) ?? "{}");
const cameras = Object.values(record.scenes ?? {}).filter((scene) => scene.camera);
check(
  "a pane's camera is the page's, so no pane remembers one of its own",
  Object.keys(record.scenes ?? {}).length > 0 && cameras.length === 0,
  `${Object.keys(record.scenes ?? {}).length} scenes remembered, ${cameras.length} with a camera`,
);

await settings.click();
const arrangements = await popover.locator('[role="radiogroup"] .rate-preset').allInnerTexts();
check("the arrangement offers every grid that holds the three panes", arrangements.join(" ") === "1×3 2×2 3×1", arrangements.join(" "));
check("and marks the row they stand in", (await popover.locator('[role="radio"][aria-checked="true"]').innerText()) === "1×3");
const skin = (selector) =>
  popover.locator(selector).first().evaluate((element) => {
    const style = getComputedStyle(element);
    return [style.backgroundColor, style.boxShadow, style.color].join(" / ");
  });
const chosenPane = await skin('[role="checkbox"][aria-checked="true"]');
check("the chosen arrangement wears the same pill as a pane that is on", (await skin('[role="radio"][aria-checked="true"]')) === chosenPane, chosenPane);
await popover.locator('[role="radio"]:has-text("1×3")').click();
await page.waitForTimeout(400);
const inRow = (await views()).map((view) => view[3]);
await popover.locator('[role="radio"]:has-text("2×2")').click();
await page.keyboard.press("Escape");
await page.waitForTimeout(400);
const inGrid = (await views()).map((view) => view[3]);
const cells = await page.$$eval(".shell-pane", (elements) => elements.map((element) => [element.offsetLeft, element.offsetTop, element.offsetWidth]));
check(
  "two by two puts two panes in the top row and the third across the bottom",
  cells[0][1] === cells[1][1] && cells[2][1] > cells[0][1] && cells[2][0] === 0 && cells[2][2] === WIDTH,
  JSON.stringify(cells),
);
check("rearranged, no pane reloaded", await pane(0).evaluate(() => window.__kept === true));
await settings.click();
await popover.locator('[role="radio"]:has-text("1×3")').click();
await page.keyboard.press("Escape");
await page.waitForTimeout(400);
const backInRow = (await views()).map((view) => view[3]);
check(
  "a pane turned from tall to wide keeps its shorter side, and turned back is as it was",
  inGrid.every((depth, index) => Math.abs(depth - inRow[index]) > 1) && backInRow.every((depth, index) => Math.abs(depth - inRow[index]) < 1e-6),
  `row ${inRow.map((d) => d.toFixed(2))} grid ${inGrid.map((d) => d.toFixed(2))} row ${backInRow.map((d) => d.toFixed(2))}`,
);
await settings.click();
await popover.locator('[role="radio"]:has-text("2×2")').click();
await page.keyboard.press("Escape");
await page.waitForTimeout(400);
await settings.click();
await popover.locator('.rate-preset:has-text("short")').click();
await page.keyboard.press("Escape");
await page.waitForTimeout(400);
const pair = await page.$$eval(".shell-pane", (elements) => elements.map((element) => (element.style.visibility === "hidden" ? null : [element.offsetTop, element.offsetWidth])));
check("with a pane put away the grid closes to one row of two", pair[0] === null && pair[1][0] === pair[2][0], JSON.stringify(pair));

const quiet = async () => {
  // The row's own buttons fade, not the row: a faded container would take the frost off its glass (`--chrome-shown`).
  const row = await page.locator(".shell .strip-controls .glass").first().evaluate((node) => getComputedStyle(node).opacity);
  const panesQuiet = await Promise.all([0, 1, 2].filter((index) => pair[index] !== null).map((index) => pane(index).evaluate(() => {
    const toggle = document.querySelector(".panel-toggle");
    const axis = document.querySelector(".scene-gizmo");
    return `${toggle ? getComputedStyle(toggle).opacity : "-"}/${axis ? getComputedStyle(axis).opacity : "-"}`;
  })));
  return { row, panesQuiet };
};
await page.mouse.move(WIDTH / 2, 350);
await page.evaluate(() => window.__f11(true));
await page.waitForTimeout(2600);
const hidden = await quiet();
check("in full screen the page's row and every pane's controls and axes go together",
  hidden.row === "0" && hidden.panesQuiet.every((reading) => reading === "0/0"), JSON.stringify(hidden));
const middle = await (await pane(1).frameElement()).boundingBox();
await page.mouse.move(middle.x + middle.width / 2, middle.y + middle.height / 2);
await page.mouse.move(middle.x + middle.width / 2, 12, { steps: 4 });
await page.waitForTimeout(500);
const back = await quiet();
check("a pointer brought to the screen's edge over a pane brings them all back",
  back.row === "1" && back.panesQuiet.every((reading) => reading === "1/1"), JSON.stringify(back));
await page.evaluate(() => window.__f11(false));
await page.waitForTimeout(300);
check("leaving full screen leaves the mode on the page and in its panes",
  (await page.locator(".immersive-mode").count()) === 0 &&
    (await Promise.all([0, 1, 2].map((index) => pane(index).locator(".immersive-mode").count()))).every((count) => count === 0));

// Every pane on screen draws once an animation frame while the page plays and
// a hand turns one of them: the turn is taken before the frame, not drawn on
// top of it.
const onScreen = [];
for (const frame of panes()) {
  const where = await (await frame.frameElement()).boundingBox();
  const shown = await (await frame.frameElement()).evaluate((element) => getComputedStyle(element).visibility !== "hidden");
  if (where && where.width > 0 && shown) onScreen.push({ frame, where });
}
await Promise.all(onScreen.map(({ frame }) => frame.evaluate(() => {
  const viewer = window.cavitas.renderer();
  const counts = { frames: 0, draws: 0 };
  const draw = viewer.draw.bind(viewer);
  viewer.draw = () => { counts.draws += 1; draw(); };
  const tick = () => { counts.frames += 1; if (window.__drawCounts) requestAnimationFrame(tick); };
  window.__drawCounts = counts;
  requestAnimationFrame(tick);
})));
await page.locator(".strip-toggle").focus();
await page.keyboard.press(" ");
const { where } = onScreen[0];
const centre = { x: where.x + where.width / 2, y: where.y + where.height / 2 };
await drag(centre, { x: centre.x + 70, y: centre.y + 50 });
await page.locator(".strip-toggle").focus();
await page.keyboard.press(" ");
const perFrame = await Promise.all(onScreen.map(({ frame }) => frame.evaluate(() => {
  const { frames, draws } = window.__drawCounts;
  window.__drawCounts = null;
  return draws / Math.max(1, frames);
})));
check("played and turned, each pane on screen draws once a frame",
  onScreen.length > 1 && perFrame.every((rate) => rate > 0.5 && rate < 1.1), perFrame.map((rate) => rate.toFixed(2)).join(" "));

check("nothing raised on the page", errors.length === 0, errors.slice(0, 2).join(" | "));

await browser.close();
server.close();
process.exit(checks.every(Boolean) ? 0 : 1);
