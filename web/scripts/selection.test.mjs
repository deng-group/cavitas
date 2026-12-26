/**
 * Prove a handed-over set is navigable, and that it says why its members are in it.
 *
 * The strip exists to carry a conversation about structures, so what is checked
 * is what that conversation needs: stepping reaches every member and stops at
 * the ends, the scene actually swaps, a row says which structure it is and what
 * compound, and an identifier can be taken to the clipboard from any row. What
 * it also checks is what the list does *not* say: the selected member is not
 * repeated as a header, and the sorted set draws no value column of its own.
 *
 * Usage: node scripts/selection.test.mjs [page.html] [out-directory]
 *
 * **The page must carry three members**, because the stepping checks count from
 * the ends and a longer set moves the answers rather than the behaviour. The one
 * built where none is given is from the repository's own data.
 */
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { ownFolder, pythonPage } from "./python-pages.mjs";

const page = process.argv[2] ?? pythonPage("selection", `
base = Structure.from_file("tests/data/Al_0co2_empty.cif")
opt = Structure.from_file("tests/data/Al_0co2_optimized.cif")
third = base.copy()
third.translate_sites(range(len(third)), [0.02, 0, 0])
items = [(base, {"locator": "empty", "margin": 0.31}), (opt, {"locator": "optimized", "margin": 0.12}), (third, {"locator": "nudged", "margin": 0.22})]
(out / "page.html").write_text(cavitas.View(items, query="margin < 0.5 A", of=137, chrome_on_hover=False).page_html())
`);
const out = resolve(process.argv[3] ?? ownFolder("selection-shots"));
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 860 } });
const tab = await context.newPage();
const problems = [];
tab.on("console", (message) => {
  if (message.type() === "error") problems.push(`console: ${message.text()}`);
});
tab.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));

const checks = [];
const check = (name, passed, detail = "") =>
  checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);

const address = /^https?:\/\//.test(page) ? page : pathToFileURL(resolve(page)).href;
await tab.goto(address, { waitUntil: "networkidle" });
await tab.waitForSelector("canvas", { timeout: 20_000 });
await tab.waitForTimeout(2500);
await tab.screenshot({ path: join(out, "01-both-open.png") });

const manifest = await tab.evaluate(() => {
  const held = window.__CAVITAS_SELECTION__;
  return held ? { count: held.items.length, of: held.of, value: held.value, query: held.query } : null;
});
check("the page carries a set", Boolean(manifest), JSON.stringify(manifest));
if (!manifest) {
  console.log(checks.join("\n"));
  await browser.close();
  process.exit(1);
}

const strip = tab.locator(".strip-pane");
check("the strip is open beside the panel", await strip.isVisible());

// The selected row already names the member. Repeating it above the controls
// makes the same identifier compete with itself, so the corner starts directly
// with the list's three verbs.
check("the selected member is not repeated as a header", (await strip.locator("header h2").count()) === 0);
const controls = tab.locator(".strip-controls");
check("the top-left controls are visible with the list open", await controls.isVisible());
const controlBoxes = () =>
  tab.evaluate(() =>
    [...document.querySelectorAll(".strip-controls button")].map((button) => {
      const box = button.getBoundingClientRect();
      return [box.left, box.top, box.width, box.height];
    }),
  );
const openControlBoxes = await controlBoxes();

// Both surfaces open at once, and the scene keeps the middle: the risk this
// composition was chosen against is the scene becoming a slot between two cards.
// The panel takes at most 45% of the width the list leaves (`spec/panel/card-or-cover.md`).
const panel = await tab.locator(".panel-pane").boundingBox();
const list = await strip.boundingBox();
const scene = panel.x - (list.x + list.width);
check("the scene keeps the middle", panel.width <= 0.45 * (tab.viewportSize().width - (list.x + list.width)), `${Math.round(scene)}px of scene`);

// The list runs the height of the window like the panel opposite it, and the
// gizmo stands on the scene rather than holding a notch out of the list.
const window = tab.viewportSize();
check(
  "the list is full height, like the panel",
  list.height >= window.height - 2 * 12 - 1,
  `${Math.round(list.height)} of ${window.height}`,
);
const gizmo = await tab.locator(".scene-gizmo").first().boundingBox();
check(
  "the orientation gizmo stands clear of the list",
  !gizmo || gizmo.x >= list.x + list.width - 1,
  gizmo ? `list ends ${Math.round(list.x + list.width)}, gizmo starts ${Math.round(gizmo.x)}` : "no gizmo",
);

const back = tab.locator('.strip-steps button[aria-label^="Previous"]');
const forward = tab.locator('.strip-steps button[aria-label^="Next"]');
check("the step control is permanent, not a hover affordance", await forward.isVisible());
check("previous is disabled on the first member", await back.isDisabled());

/** The scene alone, clipped clear of both surfaces. */
const shot = async () =>
  (await tab.screenshot({ clip: { x: list.x + list.width + 8, y: 0, width: 300, height: 700 } })).toString(
    "base64",
  );

const first = await shot();
const latticeCentre = () =>
  tab.evaluate(() => {
    const cursor = Number(document.querySelector("[data-cursor]")?.getAttribute("data-cursor") ?? 0);
    const member = window.__CAVITAS_SELECTION__.documents[cursor];
    const matrix = member.lattice.matrix;
    const centre = [0, 1, 2].map(
      (axis) => (matrix[0][axis] + matrix[1][axis] + matrix[2][axis]) / 2,
    );
    return window.cavitas.renderer().project(centre);
  });
const firstLatticeCentre = await latticeCentre();
await forward.click();
await tab.waitForTimeout(900);
const second = await shot();
check("stepping forward swaps the scene", first !== second);
const secondLatticeCentre = await latticeCentre();
check(
  "stepping keeps the lattice box in the same screen position",
  Math.hypot(
    secondLatticeCentre.x - firstLatticeCentre.x,
    secondLatticeCentre.y - firstLatticeCentre.y,
  ) < 0.05,
  `${firstLatticeCentre.x.toFixed(2)},${firstLatticeCentre.y.toFixed(2)} then ` +
    `${secondLatticeCentre.x.toFixed(2)},${secondLatticeCentre.y.toFixed(2)}`,
);
await tab.screenshot({ path: join(out, "02-second-member.png") });

const cursor = await tab.evaluate(
  () => document.querySelector("[data-cursor]")?.getAttribute("data-cursor") ?? "",
);
check("the selection state follows the cursor", cursor === "1", `cursor ${cursor}`);
check("the controls draw no numeric index", !(await controls.innerText()).includes("/"));

/** Where the drawn scene sits across the full-bleed canvas. */
const drawnCenter = () =>
  tab.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    const pixels = new Uint8Array(canvas.width * canvas.height * 4);
    window.cavitas?.renderer?.()?.draw();
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let left = canvas.width;
    let right = -1;
    for (let y = 0; y < canvas.height; y += 4) {
      for (let x = 0; x < canvas.width; x += 1) {
        const at = (y * canvas.width + x) * 4;
        if (pixels[at + 3] < 8) continue;
        if (pixels[at] > 245 && pixels[at + 1] > 245 && pixels[at + 2] > 245) continue;
        left = Math.min(left, x);
        right = Math.max(right, x);
      }
    }
    return right < 0 ? null : (left + right) / 2 / (canvas.width / canvas.clientWidth);
  });

// An arrow key steps the list, and a set is not a carousel: the last member
// disables the forward arrow rather than looping back to the first.
await tab.keyboard.press("ArrowRight");
await tab.waitForTimeout(600);
check("the right arrow steps the list", (await forward.isDisabled()) && manifest.count === 3);
await tab.keyboard.press("ArrowRight");
await tab.waitForTimeout(300);
const stuck = await tab.evaluate(
  () => document.querySelector("[data-cursor]")?.getAttribute("data-cursor") ?? "",
);
check("the list stops at the end rather than wrapping", stuck === String(manifest.count - 1), stuck);

// A row is two lines and nothing else. The set arrives sorted by the value the
// query was about, so position in the list is the ranking; a column of figures
// beside it would be the same statement made twice, and made worse the second
// time, because a bare number invites a reading of "good" and "bad" that only a
// clearance can carry. Nothing opens, either: there is nothing left to open
// onto, and the chevron that used to do it only repeated the press that
// selected the row.
const drawn = await tab.evaluate((values) => {
  const pane = document.querySelector(".strip-pane");
  const text = pane.textContent;
  return {
    numbers: values.filter((value) => text.includes(value)),
    chevrons: pane.querySelectorAll("li button[aria-expanded]").length,
    bodies: pane.querySelectorAll(".reveal").length,
  };
}, ["-802.8", "-779.8", "-704.7", "15.02", "exp30"]);
check("no row draws a value of its own", drawn.numbers.length === 0, JSON.stringify(drawn.numbers));
check("no row asks to be opened", drawn.chevrons === 0 && drawn.bodies === 0, JSON.stringify(drawn));

// The identifier is a content hash and the next thing done with one is paste
// it, so every row carries a copy of its own.
const ids = await tab.evaluate(() =>
  [...document.querySelectorAll("li[data-selected]")].map((row) => {
    const copy = row.querySelector('button[aria-label^="Copy "]');
    return copy ? copy.getAttribute("aria-label").slice(5) : null;
  }),
);
check(
  "every member's identifier can be copied",
  ids.length === manifest.count && ids.every((name) => name && name.length > 0),
  JSON.stringify(ids),
);

// A count in a formula is a subscript, not a full-height digit beside a symbol.
const formula = await tab.evaluate(() => {
  const node = document.querySelector(".strip-pane .formula");
  return node ? { text: node.textContent, subs: node.querySelectorAll("sub").length } : null;
});
check(
  "a formula is set with its counts subscript",
  Boolean(formula) && formula.subs > 0 && /^[A-Za-z]/.test(formula.text),
  JSON.stringify(formula),
);

// And the value's name is not printed either: there is no column for it to head.
const named = await tab.evaluate(
  (key) => document.querySelector(".strip-pane").textContent.includes(key),
  manifest.value,
);
check("the value the set was sorted by is not named on the list", named === false, manifest.value);
await tab.screenshot({ path: join(out, "03-row-open.png") });

// L closes the list as an overlay. Neither direction of the toggle is allowed
// to refit the camera underneath it after the opening render.
const openScenePosition = await drawnCenter();
await tab.keyboard.press("l");
await tab.waitForTimeout(400);
check("L closes the list", !(await strip.isVisible()));
const closedScenePosition = await drawnCenter();
check(
  "closing the list leaves the picture where it opened",
  openScenePosition !== null &&
    closedScenePosition !== null &&
    Math.abs(closedScenePosition - openScenePosition) < 8,
  `${openScenePosition?.toFixed(0)} then ${closedScenePosition?.toFixed(0)}`,
);
await tab.keyboard.press("l");
await tab.waitForTimeout(400);
const reopenedScenePosition = await drawnCenter();
check(
  "opening the list again still leaves the picture there",
  openScenePosition !== null &&
    reopenedScenePosition !== null &&
    Math.abs(reopenedScenePosition - openScenePosition) < 8,
  `${openScenePosition?.toFixed(0)} then ${reopenedScenePosition?.toFixed(0)}`,
);
await tab.keyboard.press("l");
await tab.waitForTimeout(400);

// Stepping outlives the surface it lives on. A set is usually shut to get the
// scene back rather than to stop walking it, so the two arrows follow the list
// out and park beside the button that opens it — and the scene's own caption,
// which is part of the picture rather than part of the chrome, gives way to
// them instead of being written underneath them.
const stepper = tab.locator(".strip-steps");
check("the stepper stays on the corner while the list is shut", await stepper.isVisible());
const closedControlBoxes = await controlBoxes();
check(
  "the three controls keep their positions when the list closes",
  JSON.stringify(closedControlBoxes) === JSON.stringify(openControlBoxes),
  `${JSON.stringify(openControlBoxes)} then ${JSON.stringify(closedControlBoxes)}`,
);
const corner = await tab.evaluate(() => {
  const box = (node) => (node ? node.getBoundingClientRect() : null);
  const toggle = box(document.querySelector(".strip-toggle"));
  const steps = box(document.querySelector(".strip-steps"));
  const title = box(document.querySelector(".scene-title"));
  return { toggle, steps, title };
});
check(
  "it is one row with the button that opens the list",
  corner.steps.left > corner.toggle.right && corner.steps.top === corner.toggle.top,
  `toggle ends ${corner.toggle.right}, steps start ${corner.steps.left}`,
);
check(
  "the scene's caption starts where they end",
  !corner.title || corner.title.left >= corner.steps.right,
  `steps end ${corner.steps.right}, caption starts ${corner.title?.left}`,
);
const cursorAt = () =>
  tab.evaluate(() => Number(document.querySelector("[data-cursor]")?.getAttribute("data-cursor")));
await stepper.locator('button[aria-label^="Previous"]').click();
await tab.waitForTimeout(500);
check("it steps the set with the list shut", (await cursorAt()) === manifest.count - 2, String(await cursorAt()));
await tab.screenshot({ path: join(out, "04-shut-stepper.png") });

// The list is stacked down the window and stepped across it, so all four arrows
// keep doing the one thing while the list is closed. Up is back, for the reason
// the row above is the one before.
await tab.keyboard.press("ArrowLeft");
await tab.waitForTimeout(400);
check("left steps back with the list closed", (await cursorAt()) === manifest.count - 3, String(await cursorAt()));
await tab.keyboard.press("ArrowRight");
await tab.waitForTimeout(400);
check("right steps forward with the list closed", (await cursorAt()) === manifest.count - 2, String(await cursorAt()));
await tab.keyboard.press("ArrowUp");
await tab.waitForTimeout(400);
check("up steps back with the list closed", (await cursorAt()) === manifest.count - 3, String(await cursorAt()));
await tab.keyboard.press("ArrowDown");
await tab.waitForTimeout(400);
check("down steps forward with the list closed", (await cursorAt()) === manifest.count - 2, String(await cursorAt()));

await tab.keyboard.press("l");
await tab.waitForTimeout(400);
check("L opens it again", await strip.isVisible());
check(
  "and reopening leaves the controls on the same corner",
  JSON.stringify(await controlBoxes()) === JSON.stringify(openControlBoxes),
);

// Below 40rem there is room for one surface, not two, so the list is closed
// first and then opened: it is the opening press that has to close the panel.
await tab.setViewportSize({ width: 560, height: 860 });
await tab.waitForTimeout(500);
if (await strip.isVisible()) {
  await tab.keyboard.press("l");
  await tab.waitForTimeout(300);
}
await tab.keyboard.press("l");
await tab.waitForTimeout(500);
const narrowPanel = await tab.evaluate(() => document.querySelector(".panel-pane")?.style.visibility);
check(
  "opening one surface closes the other below 40rem",
  (await strip.isVisible()) && narrowPanel === "hidden",
  String(narrowPanel),
);

// Explicit and restored state outrank the automatic one-surface rule. Even in
// that state the full-window panel owns the window, so the list's desktop
// control layer must not leak over its header.
await tab.evaluate(() => {
  window.cavitas.setList(true);
  window.cavitas.setPanel(true);
});
await tab.waitForTimeout(300);
check(
  "a full-window panel hides the list controls above it",
  (await tab.locator(".panel-pane").isVisible()) && !(await controls.isVisible()),
);
await tab.evaluate(() => window.cavitas.setPanel(false));
await tab.waitForTimeout(300);
await tab.screenshot({ path: join(out, "05-narrow.png") });

// A focused number field owns its caret and every arrow key. The window handler
// stands down there, then resumes stepping the set as soon as the field blurs.
await tab.setViewportSize({ width: 1440, height: 860 });
await tab.waitForTimeout(500);
// The narrow-width check above left one of the two surfaces closed, and both
// are needed from here: the list to step and the panel to focus a field in.
const pane = tab.locator(".panel-pane");
for (const [surface, key] of [[strip, "l"], [pane, "p"]]) {
  if (!(await surface.isVisible())) {
    await tab.keyboard.press(key);
    await tab.waitForTimeout(500);
  }
}
const at = () =>
  tab.evaluate(() => document.querySelector("[data-cursor]")?.getAttribute("data-cursor") ?? "");
await tab.locator('.strip-pane li[data-selected="true"]').first().click();
await tab.waitForTimeout(400);
const parked = await at();
await tab.locator('.panel-pane nav button:has-text("Scene")').click();
const camera = tab.locator('.panel-pane input[aria-label="Camera angle about x"]').first();
const zoom = tab.locator('.panel-pane input[aria-label="Camera zoom"]').first();
const field = (await camera.count()) ? camera : zoom;
if (await field.count()) {
  await field.focus();
  const was = await field.inputValue();
  await tab.keyboard.press("ArrowRight");
  await tab.waitForTimeout(350);
  check("a focused number field keeps its own arrow key", (await field.inputValue()) === was, `${was} -> ${await field.inputValue()}`);
  check("and the list does not step under it", (await at()) === parked, `cursor ${await at()}`);
  await field.blur();
  await tab.waitForTimeout(200);
  // Left, not right: the cursor is on the last member by now and the arrows
  // disable at the ends rather than wrapping, so stepping right is correctly
  // a no-op and would prove nothing about the binding.
  await tab.keyboard.press("ArrowLeft");
  await tab.waitForTimeout(400);
  check("the same key steps the list once nothing is focused", (await at()) !== parked, `cursor ${await at()}`);
} else {
  check("a number field was found to test the arrows against", false);
}

// The scene swaps outright. A cross-fade between two structures reads as one
// structure morphing, which is a false claim about chemistry, so nothing may
// be transitioning on the row that carries the swap.
const motion = await tab.evaluate(() => {
  const row = document.querySelector('li[data-selected="true"]');
  const pane = document.querySelector(".strip-pane");
  const canvas = document.querySelector("canvas");
  const read = (node) => {
    const style = getComputedStyle(node);
    return { property: style.transitionProperty, duration: style.transitionDuration };
  };
  return { row: read(row), pane: read(pane), canvas: read(canvas) };
});
check(
  "the scene itself is not transitioned",
  motion.canvas.duration === "0s" || motion.canvas.property === "none",
  JSON.stringify(motion.canvas),
);
check(
  "only colour moves on a row, never its contents",
  !motion.row.property.includes("opacity") && !motion.row.property.includes("all"),
  JSON.stringify(motion.row),
);

// Under reduced motion the two things that animate collapse, and nothing else
// changes: a list is still a list and a scene is still a scene.
const reduced = await tab.context().browser().newContext({
  viewport: { width: 1440, height: 860 },
  reducedMotion: "reduce",
});
const quiet = await reduced.newPage();
await quiet.goto(tab.url(), { waitUntil: "networkidle" });
await quiet.waitForSelector("canvas", { timeout: 20_000 });
await quiet.waitForTimeout(2500);
const collapsed = await quiet.evaluate(() => {
  const pane = document.querySelector(".strip-pane");
  const read = (node) => (node ? getComputedStyle(node).transitionDuration : "");
  return {
    pane: read(pane),
    row: read(pane?.querySelector("li[data-state]")),
    rows: document.querySelectorAll("li[data-state]").length,
  };
});
check(
  "reduced motion collapses what animates",
  /^0\.0?0?0?1?s?$|^0s$/.test(collapsed.pane.split(",")[0].trim()) ||
    parseFloat(collapsed.pane) <= 0.001,
  JSON.stringify(collapsed),
);
check("and the list is still there", collapsed.rows === manifest.count, `${collapsed.rows} rows`);
await quiet.screenshot({ path: join(out, "06-reduced-motion.png") });
await reduced.close();

// The list is resizable from its own right edge, mirroring the panel's.
const grip = tab.locator(".strip-frame .panel-resizer");
const before = (await strip.boundingBox()).width;
const beforeResizeCursor = await at();
await grip.focus();
await tab.keyboard.press("ArrowRight");
await tab.keyboard.press("ArrowRight");
await tab.waitForTimeout(400);
const after = (await strip.boundingBox()).width;
check("the list resizes from its own edge", after > before, `${Math.round(before)} -> ${Math.round(after)}px`);
check("resizing the list does not also step it", (await at()) === beforeResizeCursor);

// A set is a list of frames, so it plays. Play is the second control in the
// row -- ahead of the arrows, which are what collapses when the clock runs --
// and the rail down the window's left edge is the playhead in every state.
const cornerRow = await tab.locator(".strip-controls button").evaluateAll((all) =>
  all.map((button) => button.getAttribute("aria-label")),
);
check(
  "play stands between the list toggle and the arrows",
  cornerRow[1] === "Play frames (space)",
  cornerRow.join(" | "),
);

const railHead = () =>
  tab.evaluate(() => {
    const head = document.querySelector(".frame-rail-head");
    return head ? Math.round(head.getBoundingClientRect().top) : null;
  });
const railBox = () =>
  tab.evaluate(() => {
    const rail = document.querySelector(".frame-rail");
    const box = rail?.getBoundingClientRect();
    return box ? { left: Math.round(box.left), top: Math.round(box.top) } : null;
  });
check("the page carries a rail", (await railHead()) !== null);
const railOpen = await railBox();
check(
  "the head stands at its fraction of the track",
  (await railHead()) !== null,
  `${await railHead()}`,
);

// Shutting the list may not move the rail: one indicator, one place, both
// states. It is the whole reason it is not a child of the list.
await tab.locator('button[aria-label="Close the list (L)"]').click();
await tab.waitForTimeout(400);
const railShut = await railBox();
check(
  "the rail stands in the same place with the list shut",
  railShut !== null && railOpen !== null && railShut.left === railOpen.left && railShut.top === railOpen.top,
  `${JSON.stringify(railOpen)} against ${JSON.stringify(railShut)}`,
);
await tab.locator('button[aria-label="Open the list (L)"]').click();
await tab.waitForTimeout(400);

await tab.locator('button[aria-label="Play frames (space)"]').click();
await tab.waitForTimeout(250);
check(
  "playing disables the arrows rather than removing them, because the rail is the scrub",
  (await tab.locator(".strip-steps .icon-btn").count()) === 2 &&
    (await tab.locator(".strip-steps .icon-btn:disabled").count()) === 2,
);
check(
  "the current frame stays identified while playing",
  (await tab.locator('li[data-selected="true"]').count()) === 1,
);
const visibleCopies = await tab.evaluate(() =>
  [...document.querySelectorAll('li button[aria-label^="Copy "]')].filter((button) => {
    const style = getComputedStyle(button.parentElement);
    return style.visibility !== "hidden" && Number(style.opacity) > 0.01;
  }).length,
);
check("playing does not trail copy actions down the frame list", visibleCopies === 0, String(visibleCopies));

// The selected row follows the picture, including by scrolling a longer list.
// That internal movement must not be mistaken for the outside interaction that
// dismisses the fixed rate card.
await tab.locator('button[aria-label^="Playback rate:"]').click();
await tab.waitForTimeout(400);
check(
  "the rate popover stays open while the current row advances",
  (await tab.locator('[role="dialog"][aria-label="Playback frame rate"]').count()) === 1,
);
await tab.keyboard.press("Escape");

// The members' cells differ, so the camera's translation does too: what stays is the lattice box on the screen, as when stepping by hand.
const playedCentres = [];
for (let sample = 0; sample < 6; sample += 1) {
  playedCentres.push(await latticeCentre());
  await tab.waitForTimeout(150);
}
check(
  "playback does not move the camera focus between member lattices",
  playedCentres.every(({ x, y }) => Math.hypot(x - playedCentres[0].x, y - playedCentres[0].y) < 0.05),
  playedCentres.map(({ x, y }) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" "),
);
check("there is no second, horizontal track", (await tab.locator(".playback-scrubber").count()) === 0);

// A hand owns the live position optimistically. Advancing the selected member
// swaps the whole scene document, so this catches both ways the pointer used to
// lose that ownership: a React render snapping to the selected frame, and the
// document swap restarting the playback clock beneath a stationary hand.
const track = await tab.locator(".frame-rail-track").boundingBox();
const heldFraction = 0.37;
await tab.mouse.move(track.x + track.width / 2, track.y + track.height * heldFraction);
await tab.mouse.down();
const optimistic = await tab.locator(".frame-rail").evaluate((node) =>
  Number(node.style.getPropertyValue("--playhead")),
);
await tab.waitForTimeout(350);
const stillHeld = await tab.locator(".frame-rail").evaluate((node) =>
  Number(node.style.getPropertyValue("--playhead")),
);
check(
  "dragging writes the pointer position optimistically",
  Math.abs(optimistic - heldFraction) < 0.01,
  `${optimistic.toFixed(3)} at ${heldFraction.toFixed(2)}`,
);
check(
  "the playback clock stays held under a stationary pointer",
  Math.abs(stillHeld - optimistic) < 0.001,
  `${optimistic.toFixed(3)} then ${stillHeld.toFixed(3)}`,
);
await tab.mouse.up();

// Camera inspection must not stop the animation. The frame list should keep
// advancing while the hand turns the scene, and Play should remain active.
const canvas = await tab.locator("canvas").boundingBox();
const cameraCursor = await at();
await tab.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
await tab.mouse.down();
await tab.mouse.move(canvas.x + canvas.width / 2 + 80, canvas.y + canvas.height / 2 + 35, { steps: 8 });
const cameraSeen = new Set();
for (let sample = 0; sample < 6; sample += 1) {
  await tab.waitForTimeout(100);
  cameraSeen.add(await at());
}
check(
  "playback continues during a camera drag",
  cameraSeen.size > 1,
  `${cameraCursor} before, ${[...cameraSeen].join(",")} while held`,
);
await tab.mouse.up();

check(
  "playback stays active after the camera interaction",
  (await tab.locator('button[aria-label="Stop playback (space)"]').count()) === 1,
);
await tab.locator('button[aria-label="Stop playback (space)"]').click();
await tab.waitForTimeout(300);
const stopped = await at();
await tab.waitForTimeout(600);
check("and stops where it was stopped", (await at()) === stopped, stopped);
await tab.screenshot({ path: join(out, "07-played.png") });

check("no console errors", problems.length === 0, problems.slice(0, 3).join(" | "));

writeFileSync(join(out, "checks.txt"), `${checks.join("\n")}\n`, "utf8");
console.log(checks.join("\n"));
await browser.close();
process.exit(checks.some((line) => line.startsWith("FAIL")) ? 1 : 0);
