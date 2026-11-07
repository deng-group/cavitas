import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The repository root, so the built schema can be read from it. */
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const [source = "../scene.html"] = process.argv.slice(2);
const url = pathToFileURL(resolve(source)).href;
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });

/** The one key the whole of the viewer's memory lives under. */
const STATE_KEY = "cavitas:viewer-state:v3";

/** Long enough for a coalesced write to have been committed. See `storage.ts`. */
const WRITTEN = 600;

// Cavities are hidden by default; this page names them shown, as Python's `show_cavities=True` would, so the cavity
// markers' settings it changes can be reached without the change itself being a remembered setting.
async function openViewer(asked = {}) {
  const documentValues = { ...asked, style: { showCavities: true, ...(asked.style ?? {}) } };
  const page = await context.newPage();
  if (documentValues) {
    await page.addInitScript((values) => {
      let scene;
      Object.defineProperty(window, "__CAVITAS_SCENE__", {
        configurable: true,
        get: () => scene,
        set: (value) => {
          scene = { ...value, style: { ...value.style, ...(values.style ?? {}) } };
          // A caption is part of what names a scene, so changing it is how a
          // test asks for a structure the memory has never seen.
          if (values.title !== undefined) scene.title = values.title;
          if (values.repeat) scene.repeat = values.repeat;
        },
      });
    }, documentValues);
  }
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForSelector("canvas", { timeout: 20_000 });
  await page.waitForTimeout(1200);
  return page;
}

async function openTab(page, title) {
  await home(page);
  await page.locator(`nav[aria-label="Panel sections"] button:has-text("${title}")`).click();
  await page.waitForTimeout(150);
}

/** A page under the Settings tile: Preferences, Interaction, Cache. */
async function openSettingsPage(page, title) {
  await openTab(page, "Settings");
  await page.locator(`nav[aria-label="Settings pages"] button:has-text("${title}")`).click();
  await page.waitForTimeout(150);
}

async function openFold(page, id) {
  const fold = page.locator(`button[aria-controls="${id}"]`);
  if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
}

const checks = [];
const check = (name, passed, detail = "") =>
  checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);

const cavityFill = (page) =>
  page.locator('#cavities\\.markers input[aria-label="Fill, as a number"]').first();
const cellsAlongA = (page) => page.locator('input[aria-label="Cells along a"]');

/**
 * Every setting there is, read off the registry rather than listed again here.
 *
 * The `web/` build writes the schema out as JSON for Python to read; this reads
 * the same file, so a name added there is a name checked here.
 */
const SCHEMA = JSON.parse(
  readFileSync(resolve(REPO_ROOT, "cavitas/studio/assets/settings.schema.json"), "utf-8"),
).properties;

const ALL_SETTINGS = new Set(Object.keys(SCHEMA));

/** The scope each key declared, which is what decides whether it is written. */
const scopeOf = (key) => SCHEMA[key]?.scope;

/** Every key a figure owns, so the record can be checked against the whole list. */
const FIGURE_SETTINGS = Object.keys(SCHEMA).filter((key) => scopeOf(key) === "figure");

let page = await openViewer();
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector("canvas", { timeout: 20_000 });
await page.waitForTimeout(1200);

// Settings, on the two tabs that carry them: how much structure is drawn, and
// how the markers standing in it are.
await openTab(page, "Structure");
await cellsAlongA(page).fill("2");
const polyhedra = page.locator('button[role="switch"][aria-label="Draw coordination polyhedra"]');
const hadPolyhedra = (await polyhedra.count()) > 0;
const originalPolyhedra = hadPolyhedra ? await polyhedra.getAttribute("aria-checked") : null;
if (hadPolyhedra) await polyhedra.click();

await openTab(page, "Cavities");
await openFold(page, "cavities.markers");
await page.getByRole("radio", { name: "Outline", exact: true }).click();
await page.getByRole("radio", { name: "None", exact: true }).click();
const labels = page.locator('button[role="checkbox"][aria-label="Show cavity labels"]');
const originalLabels = await labels.getAttribute("aria-checked");
await labels.click();
await cavityFill(page).fill("0.31");

// One cavity's own state, further down the same tab, which no earlier release
// kept.
const hideFirst = page.locator('[data-cavity-list] button[aria-label^="Hide "]').first();
const hiddenLabel = (await hideFirst.getAttribute("aria-label")).replace("Hide ", "");
await hideFirst.click();

// The camera, which is neither a setting nor about any one cavity.
await openTab(page, "Scene");
await page.locator('input[aria-label="Camera angle x"]').fill("33");
await page.waitForTimeout(WRITTEN);

const record = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), STATE_KEY);
const scenes = Object.keys(record.scenes ?? {});
const snapshot = record.scenes[scenes[0]];

// The repeat and the polyhedra were dragged in the same breath as the marker
// settings, and they are the difference the scopes make: how the markers are
// drawn is how this person likes the viewer, while how many cells are drawn and
// whether the nodes are solids are statements about this cell's picture. The
// second kind changes the scene and leaves the device alone.
const TOUCHED = ["cavityBorderMode", "cavityOpacity", "labelCavities"].sort();
check(
  "the shared record holds the settings that were changed, and only those",
  JSON.stringify(Object.keys(record.settings).sort()) === JSON.stringify(TOUCHED),
  Object.keys(record.settings).sort().join(","),
);
check(
  "and nothing that is not a setting",
  Object.keys(record.settings).every((key) => ALL_SETTINGS.has(key)),
  Object.keys(record.settings).filter((key) => !ALL_SETTINGS.has(key)).join(","),
);
check(
  "and no figure key at all, however it was moved",
  FIGURE_SETTINGS.every((key) => !(key in record.settings)),
  FIGURE_SETTINGS.filter((key) => key in record.settings).join(","),
);
check("one scene is remembered", scenes.length === 1, `${scenes.length}`);
check("cavity styling is shared", Math.abs(record.settings.cavityOpacity - 0.31) < 0.001);
check("cavity border mode is shared", record.settings.cavityBorderMode === "none");
check("cavity label display is shared", record.settings.labelCavities === (originalLabels !== "true"));
check("the repeat is the cell's own and is not written", record.settings.repeat === undefined);
if (hadPolyhedra) {
  check("polyhedra are the cell's own too", record.settings.showPolyhedra === undefined);
}
// It is written, so a viewer opens where the last one was left. It is not
// adopted live: a panel that jumped tabs because somebody opened one two cells
// up would move under the hand reading it.
check("the open section is remembered with the settings", record.place === "scene");
check(
  "the shared record carries no per-cavity or camera state",
  !("overrides" in record.settings) && !("camera" in record.settings),
);

// A setting is not filed under a structure. It used to be filed under both, and
// the narrower copy won, so two cells of one notebook drew the same framework
// at different sizes and there was no way to set them together.
check("a scene snapshot carries no settings at all", snapshot.settings === undefined);
check("the scene snapshot carries a hidden cavity", snapshot.overrides?.[hiddenLabel]?.hidden === true);
check("the scene snapshot carries the camera", Math.abs(snapshot.camera.angles[0] - 33) < 0.01);
check("the scene snapshot carries the guest poses", Object.keys(snapshot.poses ?? {}).length > 0);
await page.close();

// The same structure again: how the viewer is set up comes back, and what was
// in the picture does not. Both halves matter. A window that forgot the marker
// fill would be a viewer nobody can set up; a window that came back drawing two
// cells because a cell two screens away was dragged is the complaint the scopes
// are here to answer -- and the one that made it oscillate, since every other
// viewer then followed it back.
page = await openViewer();
await openTab(page, "Structure");
check("a new window opens on this cell's own repeat", Number(await cellsAlongA(page).inputValue()) === 1);
if (hadPolyhedra) {
  check("a new window opens on this cell's own polyhedra", (await polyhedraValue(page)) === (originalPolyhedra === "true"));
}
await openTab(page, "Cavities");
await openFold(page, "cavities.markers");
check(
  "a new window restores cavity label display",
  (await page.locator('button[role="checkbox"][aria-label="Show cavity labels"]').getAttribute("aria-checked")) ===
    String(originalLabels !== "true"),
);
check("a new window restores cavity styling", Math.abs(Number(await cavityFill(page).inputValue()) - 0.31) < 0.001);
check(
  "a new window restores the cavity border mode",
  (await page.getByRole("radio", { name: "None", exact: true }).getAttribute("aria-checked")) ===
    "true",
);
check(
  "a new window restores a hidden cavity",
  (await page.locator(`button[aria-label="Show ${hiddenLabel}"]`).count()) === 1,
);
await openTab(page, "Scene");
check(
  "a new window restores the camera",
  Math.abs(Number(await page.locator('input[aria-label="Camera angle x"]').inputValue()) - 33) < 0.01,
);
await page.close();

// A setting named in Python is the setting, however the slider was last left.
page = await openViewer({
  repeat: { a: { count: 4, mode: "both" }, b: { count: 1, mode: "both" }, c: { count: 1, mode: "both" } },
  style: { cavityOpacity: 0.91 },
});
await openTab(page, "Structure");
check("a repeat named in Python is the repeat", Number(await cellsAlongA(page).inputValue()) === 4);
await openTab(page, "Cavities");
await openFold(page, "cavities.markers");
check(
  "an explicit document style wins over the remembered one",
  Math.abs(Number(await cavityFill(page).inputValue()) - 0.91) < 0.001,
);
check(
  "a setting Python did not name is still remembered",
  (await page.locator('button[role="checkbox"][aria-label="Show cavity labels"]').getAttribute("aria-checked")) ===
    String(originalLabels !== "true"),
);
await page.close();

// Two viewers open at once, as a notebook holds one per cell. A setting moved
// in either is moved in both, while it is being moved: that is what makes the
// panel one panel rather than one per cell.
const first = await openViewer();
const second = await openViewer();
await openTab(first, "Cavities");
await openFold(first, "cavities.markers");
await openTab(second, "Cavities");
await openFold(second, "cavities.markers");
// A person turns from one viewer to the other slower than a write settles;
// the script does not, and a write still queued in the second viewer would
// land beside the edit below.
await second.waitForTimeout(WRITTEN + 400);
await cavityFill(first).fill("0.42");
await cavityFill(first).press("Enter");
await first.waitForTimeout(WRITTEN + 400);
check(
  "a setting changed in one open viewer reaches the other",
  Math.abs(Number(await cavityFill(second).inputValue()) - 0.42) < 0.001,
  await cavityFill(second).inputValue(),
);

// The other scope, in the same two windows. This is the report the scopes were
// built for: a repeat set to nine in one cell put every other cell at nine, and
// a cell that had not been opened yet came back at nine and pulled the rest
// after it. A repeat is now this cell's picture and reaches nothing -- while
// the marker fill above, which is how this person likes the viewer, still
// reaches everything.
await openTab(first, "Structure");
await openTab(second, "Structure");
await cellsAlongA(first).fill("3");
await cellsAlongA(first).press("Enter");
await first.waitForTimeout(WRITTEN + 400);
check(
  "a repeat dragged in one open viewer stays in that viewer",
  Number(await cellsAlongA(second).inputValue()) === 1,
  await cellsAlongA(second).inputValue(),
);
check(
  "and reaches the device record no more than it reaches the other viewer",
  (await first.evaluate(
    (key) => JSON.parse(localStorage.getItem(key) ?? "{}").settings?.repeat,
    STATE_KEY,
  )) === undefined,
);

// Turned off, a viewer stops taking what the others say. The switch itself is
// the one thing it still takes, so turning it back on anywhere is enough.
const sharing = (page, choice) =>
  page.locator(`[role="radiogroup"][aria-label="Share settings across every open viewer"] button[aria-label="${choice}"]`);
await openSettingsPage(first, "Preferences");
await openSettingsPage(second, "Preferences");
await sharing(first, "Off").click();
await first.waitForTimeout(WRITTEN + 400);
check(
  "turning sharing off in one viewer turns it off in the other",
  (await sharing(second, "Off").getAttribute("aria-checked")) === "true",
  await sharing(second, "Off").getAttribute("aria-checked"),
);
await openTab(first, "Cavities");
await openTab(second, "Cavities");
await openFold(second, "cavities.markers");
await second.waitForTimeout(WRITTEN + 400);
await cavityFill(first).fill("0.27");
await cavityFill(first).press("Enter");
await first.waitForTimeout(WRITTEN + 400);
check(
  "and a setting no longer crosses between them",
  Math.abs(Number(await cavityFill(second).inputValue()) - 0.42) < 0.001,
  await cavityFill(second).inputValue(),
);
await openSettingsPage(first, "Preferences");
await openSettingsPage(second, "Preferences");
await sharing(first, "Style").click();
await first.waitForTimeout(WRITTEN + 400);
check(
  "turning it back on starts the viewer that had stopped listening",
  (await sharing(second, "Style").getAttribute("aria-checked")) === "true",
  await sharing(second, "Style").getAttribute("aria-checked"),
);
await openTab(first, "Cavities");
await openTab(second, "Cavities");
await openFold(second, "cavities.markers");
await cavityFill(first).fill("0.33");
await cavityFill(first).press("Enter");
await first.waitForTimeout(WRITTEN + 400);
check(
  "and settings cross again",
  Math.abs(Number(await cavityFill(second).inputValue()) - 0.33) < 0.001,
  await cavityFill(second).inputValue(),
);
await first.close();
await second.close();

// A structure this device has never opened: taste carries, scene state does not.
page = await openViewer({ title: "A structure with no history" });
await openTab(page, "Cavities");
await openFold(page, "cavities.markers");
check(
  "an unseen structure inherits how the viewer is set up",
  Math.abs(Number(await cavityFill(page).inputValue()) - 0.33) < 0.001,
  await cavityFill(page).inputValue(),
);
check(
  "an unseen structure does not inherit another's hidden cavities",
  (await page.locator(`button[aria-label="Hide ${hiddenLabel}"]`).count()) === 1,
);
await openTab(page, "Scene");
check(
  "an unseen structure opens on its own framing",
  Math.abs(Number(await page.locator('input[aria-label="Camera angle x"]').inputValue())) < 0.01,
);

await browser.close();
console.log(checks.join("\n"));
process.exit(checks.some((line) => line.startsWith("FAIL")) ? 1 : 0);

async function polyhedraValue(target) {
  return (
    (await target
      .locator('button[role="switch"][aria-label="Draw coordination polyhedra"]')
      .getAttribute("aria-checked")) === "true"
  );
}

/** The panel's sections are reached from its home screen; inside one, Home is the way back to it. */
async function home(context) {
  // A page under Settings goes back to Settings in Home's place; Home is one press further.
  const back = context.locator('button[aria-label="Back to settings"]');
  if (await back.count()) await back.click();
  const button = context.locator(".panel-home:not(.invisible)");
  if (await button.count()) await button.click();
}
