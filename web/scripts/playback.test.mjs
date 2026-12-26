/**
 * Prove the frames actually play, and that playing them changes no pixels it
 * should not.
 *
 * Three things are measured, because each of them was a guess until it was
 * measured. Whether the sequence draws at all. What frame rate each tier
 * reaches at this scene's drawn-atom count. And whether the fast tier's
 * picture is the slow tier's picture — which is asserted by a pixel diff
 * rather than assumed from the argument that it must be.
 *
 * Usage: node scripts/playback.test.mjs [page.html] [out-directory]
 */
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { ownFolder, pythonPage } from "./python-pages.mjs";

const page = process.argv[2] ?? pythonPage("playback", `
base = Structure.from_file("tests/data/Al_0co2_empty.cif")
frames = []
for index in range(5):
    frame = base.copy()
    frame.translate_sites(range(len(frame)), [0, 0, 0.15 * index], frac_coords=False)
    frames.append(frame)
(out / "page.html").write_text(cavitas.View(frames, fps=6, chrome_on_hover=False).page_html())
`);
const out = resolve(process.argv[3] ?? ownFolder("playback-shots"));
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
const context = await browser.newContext({ viewport: { width: 1360, height: 800 } });
const tab = await context.newPage();
const problems = [];
tab.on("console", (message) => {
  if (message.type() === "error") problems.push(`console: ${message.text()}`);
});
tab.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));

const checks = [];
const check = (name, passed, detail = "") =>
  checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);

await tab.goto(pathToFileURL(resolve(page)).href, { waitUntil: "networkidle" });
await tab.waitForSelector("canvas", { timeout: 20_000 });
await tab.waitForTimeout(2500);

// The page has to carry a sequence at all, or nothing below means anything.
const carried = await tab.evaluate(() => {
  const block = window.__CAVITAS_SCENE__?.frames;
  return block ? { count: block.count, sites: block.sites, fps: block.fps } : null;
});
check("the page carries a sequence", Boolean(carried), JSON.stringify(carried));
if (!carried) {
  console.log(checks.join("\n"));
  await browser.close();
  process.exit(1);
}

// The playhead has one place, and it is not the settings panel: the rail is the
// frame control, on screen whether or not a tab was ever opened. So the frame is
// read off the rail here, and the scene tab is opened only to prove that no
// second frame control has come back into it.
const pane = tab.locator(".panel-pane");
await pane.locator('nav button:has-text("Scene")').click();
await tab.waitForTimeout(300);
check("no frame field on the scene tab", (await tab.locator('input[aria-label="Frame"]').count()) === 0);
check(
  "no second scrub bar on the scene tab",
  (await pane.locator('input[aria-label="Scrub to a frame"]').count()) === 0,
);
await tab.screenshot({ path: join(out, "01-scene-tab.png") });

const rail = tab.locator(".frame-rail");
const frameNow = async () => await rail.getAttribute("aria-valuenow");
const goToFrame = async (frame) => {
  await tab.evaluate((index) => window.cavitas.setFrame(index), frame - 1);
  await tab.waitForTimeout(120);
};
/** The scene once the step onto it has ended, however long this machine takes to draw one. */
const settled = async () => {
  await tab.evaluate(() => window.cavitas.settled());
  return shot();
};
check(
  "the rail reads the whole sequence",
  (await rail.getAttribute("aria-valuemax")) === String(carried.count),
  `1..${await rail.getAttribute("aria-valuemax")}`,
);

/**
 * One PNG of the scene alone, for comparing two frames.
 *
 * Clipped to the window between the list and the panel rather than taken
 * of the canvas element: both of those are DOM overlays laid on the canvas, so
 * a capture of the canvas takes them with it, and the panel's focus rings or
 * the playhead's own half-covered pixel then read as a pixel difference that
 * has nothing to do with the scene. Closing the panel first would be the other
 * way, but the frame field is in the panel and the keypress that closes it
 * would go into that field.
 */
const SCENE = { x: 350, y: 0, width: 590, height: 800 };
const shot = async () => (await tab.screenshot({ clip: SCENE })).toString("base64");

// Stepping the index has to change the picture. Drawn atoms that did not move
// would leave an identical canvas, which is exactly the failure a coordinate
// path that silently does nothing produces.
const first = await shot();
await goToFrame(carried.count);
await tab.waitForTimeout(600);
const last = await shot();
check("stepping to the last frame redraws the scene", first !== last);
await tab.screenshot({ path: join(out, "02-last-frame.png") });

// A frame is the same frame however it was arrived at. This used to be phrased
// as the two draw tiers agreeing — a fast path writing into vertex buffers and
// a slow one rebuilding the scene — and the warming that filled the fast path's
// cache is what the long wait below was for. There is one path now: a frame is
// a texture write and a uniform. What the check was really protecting survives
// word for word, so that is what it says: the picture of frame one is the same
// whether it was reached directly or by going away and coming back.
await goToFrame(1);
const reached = await settled();

await goToFrame(Math.min(2, carried.count));
await settled();
await goToFrame(1);
const returned = await settled();
check("a frame drawn after a seek is the frame drawn in sequence", reached === returned);

// Playback belongs to the persistent top-left control row, so it remains
// reachable with the settings panel shut. At rest it is Play, the list's two
// arrows and the rail; playing collapses the arrows and reveals the rate.
check("the rail is drawn before anything plays", (await rail.count()) === 1);
const railMotion = await rail.evaluate((rail) => {
  const carrier = rail.querySelector(".frame-rail-head-travel");
  const head = rail.querySelector(".frame-rail-head");
  return {
    carrierTransform: carrier ? getComputedStyle(carrier).transform : "",
    carrierWillChange: carrier ? getComputedStyle(carrier).willChange : "",
    headTop: head ? getComputedStyle(head).top : "",
  };
});
check(
  "the moving head stays on a compositor transform",
  railMotion.carrierTransform !== "none" &&
    railMotion.carrierWillChange.includes("transform") &&
    railMotion.headTop === "0px",
  JSON.stringify(railMotion),
);
// The rate is half of the transport capsule rather than a control that arrives
// with the clock: it is set before pressing play as often as during.
check(
  "the rate is reachable before anything plays",
  (await tab.locator('.playback-split button[aria-label^="Playback rate:"]').count()) === 1,
);

const play = tab.locator('button[aria-label="Play frames (space)"]');
if ((await play.count()) === 1) {
  await play.click();
  check("play becomes stop", (await tab.locator('button[aria-label="Stop playback (space)"]').count()) === 1);
  check("the rail is still drawn while playing", (await tab.locator(".frame-rail").count()) === 1);
  check(
    "playing disables the list's arrows and keeps them",
    (await tab.locator(".strip-steps .icon-btn").count()) === 2 &&
      (await tab.locator(".strip-steps .icon-btn:disabled").count()) === 2,
  );
  check("the rate stays through playing", (await tab.locator('button[aria-label^="Playback rate:"]').count()) === 1);
  check("there is no mode control", (await tab.locator('button[aria-label^="Playback mode"]').count()) === 0);

  await tab.locator('button[aria-label^="Playback rate:"]').click();
  const rate = tab.locator('input[aria-label="Frames a second"]');
  check("the frame-rate popover has a typeable number", (await rate.count()) === 1);
  await rate.fill("0.01");
  check("the frame-rate field accepts the minimum", (await rate.inputValue()) === "0.01");
  check(
    "the minimum rate is retained",
    (await tab.locator('button[aria-label^="Playback rate:"]').getAttribute("aria-label")) ===
      "Playback rate: 0.01 fps",
  );
  const presets = tab.locator('[aria-label="Playback frame rate"] [role="radio"]');
  check(
    "the frame-rate popover offers the four rates a press away",
    (await presets.allTextContents()).join(" ") === "0.5 1 1.5 3",
  );
  await presets.nth(2).click();
  check(
    "a preset sets the rate",
    (await tab.locator('button[aria-label^="Playback rate:"]').getAttribute("aria-label")) ===
      "Playback rate: 1.5 fps",
  );
  const popover = await tab.locator('[role="dialog"][aria-label="Playback frame rate"]').innerText();
  check("the popover prints no limits and no drawn rate", !/fps drawn|0\.5 fps|60 fps/.test(popover), popover.replace(/\n/g, " "));
  await rate.fill("2");
  await tab.keyboard.press("Escape");

  // The rail is the scrub, and a hand on it holds the clock rather than ending
  // the play session: the head must not run out from under the finger.
  await rail.focus();
  const held = await frameNow();
  await tab.waitForTimeout(700);
  check("holding the rail pauses the playback clock", (await frameNow()) === held);
  await rail.blur();
  await tab.waitForTimeout(1200);
  const moved = await frameNow();
  check("playing advances the playhead", moved !== "1", `at frame ${moved}`);
  // The head is written as a fraction of the track between frames, so it is on
  // a boundary only by coincidence: this is what "it travels" means measurably.
  const head = await tab.evaluate(() =>
    getComputedStyle(document.querySelector(".frame-rail")).getPropertyValue("--playhead").trim(),
  );
  check("the head carries a measured position", head !== "" && Number.isFinite(Number(head)), head);
  await tab.screenshot({ path: join(out, "03-playing.png") });
  await tab.locator('button[aria-label="Stop playback (space)"]').click();
  check(
    "stop gives the arrows back",
    (await tab.locator(".strip-steps .icon-btn:disabled").count()) === 0 ||
      // At either end of the list one arrow is legitimately spent.
      (await tab.locator(".strip-steps .icon-btn:disabled").count()) === 1,
  );
  check("stop keeps the rail", (await tab.locator(".frame-rail").count()) === 1);

  // Loop is the default: a sequence played from its last frame comes round
  // again rather than halting where it started. Sampled rather than read once,
  // because a single reading at a chosen moment can land back on the frame it
  // started from by arithmetic and say nothing either way.
  await goToFrame(carried.count);
  await tab.locator('button[aria-label="Play frames (space)"]').click();
  const seen = new Set();
  for (let sample = 0; sample < 10; sample += 1) {
    await tab.waitForTimeout(150);
    seen.add(await frameNow());
  }
  check("loop comes round again", seen.has("1"), [...seen].join(","));
  await tab.locator('button[aria-label="Stop playback (space)"]').click();
} else {
  check("the play control is reachable", false);
}

// When the framework itself moves, the cavity markers are the reference
// frame's cavities and nothing else. A marker read as the current geometry's
// cavity is a number on screen that looks measured and is not, so the panel
// has to say so rather than leaving it to be assumed.
const moving = await tab.evaluate(() => window.__CAVITAS_SCENE__.frames?.movingFramework === true);
// A scene with no markers has nothing to say about them, and the tab is the
// invitation to search instead of a list.
const marked = await tab.evaluate(() => (window.__CAVITAS_SCENE__.cavities ?? []).length > 0);
// Said among the cavities, because it is about the markers. It used to be under
// the frame slider on the scene tab, which is the one place a reader of the
// cavity list would not look.
await pane.locator(".panel-home").click();
await pane.locator('nav button:has-text("Cavities")').click();
await tab.waitForTimeout(300);
const note = await pane.innerText();
if (!marked) {
  check(
    "a scene with no markers says nothing about reference frames",
    !note.includes("reference frame"),
    "the note belongs to the markers, and there are none",
  );
} else if (moving) {
  check(
    "a moving framework says its markers are the reference frame's",
    note.includes("reference frame"),
    note.replace(/\n/g, " ").slice(0, 120),
  );
  check("and that no clearance is shown for a frame it was not measured at", note.includes("No clearance"));
} else {
  check(
    "a still framework says nothing about reference frames",
    !note.includes("reference frame"),
    "the note is a function of the sequence, not a fixture",
  );
}

check("no console errors", problems.length === 0, problems.slice(0, 3).join(" | "));

writeFileSync(join(out, "checks.txt"), `${checks.join("\n")}\n`, "utf8");
console.log(checks.join("\n"));
await browser.close();
process.exit(checks.some((line) => line.startsWith("FAIL")) ? 1 : 0);
