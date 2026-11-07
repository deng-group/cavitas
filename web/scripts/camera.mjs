/**
 * Check that a gesture acts on what it was aimed at.
 *
 * A zoom is always anchored to the pointer, so the first check measures that
 * directly: after the wheel, is the pixel that was under the pointer still the
 * pixel under the pointer?
 *
 * A rotation is anchored where the scene panel says. The default is the middle
 * of what is drawn, so a figure stays framed however far it is turned, and
 * `Rotate about > Pointer` is the other reading, which holds whatever the drag
 * started on. Both are checked, each with the setting it belongs to, and the
 * default is checked for the thing it is chosen for: that the middle stays put
 * even when the drag lands on an atom well away from it.
 *
 * Usage: node scripts/camera.mjs <page.html>
 */
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const [page] = process.argv.slice(2);
const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
const tab = await context.newPage();
// The viewer, which the page hands out through its own automation handle for
// exactly this: a driver that is measuring rather than driving. It used to have
// to be caught on its way through a library's render call, which meant reaching
// into a prototype that is no longer there.
const problems = [];
tab.on("pageerror", (error) => problems.push(error.message));
tab.on("console", (message) => {
  if (message.type() === "error") problems.push(message.text());
});

await tab.goto(pathToFileURL(resolve(page)).href, { waitUntil: "networkidle" });
await tab.waitForSelector("canvas", { timeout: 20_000 });
await tab.waitForTimeout(2200);

const checks = [];
const check = (name, passed, detail = "") =>
  checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);

const box = await tab.locator("canvas").first().boundingBox();

/**
 * Put the panel's rotation pivot on one of its two settings.
 *
 * Through the panel rather than through the store, because what is under test
 * is the wiring: a setting that reached the gesture layer only when written
 * directly would pass a check that skipped the control.
 */
const rotateAbout = async (label) => {
  await home(tab);
  await tab.locator('nav[aria-label="Panel sections"] button:has-text("Settings")').click();
  await tab.locator('nav[aria-label="Settings pages"] button:has-text("Interaction")').click();
  await tab.waitForTimeout(250);
  const fold = tab.locator('button[aria-expanded]:has-text("Drag")').first();
  if ((await fold.getAttribute("aria-expanded")) !== "true") await fold.click();
  await tab
    .locator('[aria-label="What a drag turns the scene about"] button', { hasText: label })
    .click();
  await tab.waitForTimeout(250);
  // The panel keeps focus after a click, and the keyboard checks elsewhere are
  // not the only thing that minds: a later drag must reach the canvas.
  await tab.locator("canvas").click({ position: { x: 6, y: 6 } });
  await tab.waitForTimeout(250);
};

/**
 * The client position of a drawn atom, or of a patch of empty canvas.
 *
 * Which one a drag starts on is the whole difference between the two rotation
 * gestures: a drag that lands on an atom turns the scene about that atom, and a
 * drag that lands on empty canvas turns it about the centre the scene is framed
 * on. Aiming at a fraction of the canvas and hoping would land on whichever the
 * camera happened to leave there — and every gesture measured here moves it —
 * so both are found afresh from what is actually on screen.
 *
 * The atom is asked for by position rather than guessed at from the pixels: the
 * page hands out both the drawn atoms and the projection it is about to draw
 * them with, and one projected position is worth more than any number of
 * guesses at which pixels are an atom rather than a translucent marker.
 */
// --- a drag that starts on nothing turns about the middle of the picture ---
//
// Empty canvas names no atom, but it does not name nothing: it asks for the
// scene to turn about what can be seen. The conventional trackball turns it about
// `-m`, the point the framing was centred on, and once the scene has been
// panned that point is no longer anywhere near the middle of the canvas — the
// structure then swings around somewhere off to one side. The viewer reads the
// middle off the atoms instead, so the check pans first and then measures
// whether the middle of what is drawn stays where it is.
const centroid = () =>
  tab.evaluate(() => {
    const viewer = window.cavitas.renderer();
    const atoms = window.cavitas.points();
    if (!viewer || !atoms.length) return null;
    const node = window.document.querySelector("canvas");
    const width = node.clientWidth;
    const height = node.clientHeight;
    const sum = { x: 0, y: 0, z: 0 };
    let seen = 0;
    for (const atom of atoms) {
      const at = viewer.project(atom);
      if (at.x < 0 || at.x > width) continue;
      if (at.y < 0 || at.y > height) continue;
      sum.x += atom[0];
      sum.y += atom[1];
      sum.z += atom[2];
      seen += 1;
    }
    if (!seen) return null;
    // An array, like every other point here, because that is what `project`
    // takes: a world point is three numbers and giving it two spellings is how
    // a driver ends up measuring NaN and reporting it as drift.
    return [sum.x / seen, sum.y / seen, sum.z / seen];
  });

const atomSpot = (middle) =>
  tab.evaluate((middle) => {
    const viewer = window.cavitas.renderer();
    const atoms = window.cavitas.points();
    if (!viewer || !atoms.length) return null;
    const node = window.document.querySelector("canvas");
    const rect = node.getBoundingClientRect();
    // The atom *furthest* from the middle of the picture, within the part of
    // the canvas a drag can safely start in: clear of the edges and of the
    // panel. Far from the middle is the whole point of the control below, which
    // asks whether a drag started elsewhere carries this atom with it. An atom
    // that happened to sit near the middle would be held still by a drag about
    // the middle too, and the control would pass or fail on the framing rather
    // than on the pivot.
    const from = middle ? viewer.project(middle) : { x: rect.width / 2, y: rect.height / 2 };
    let best = null;
    for (const atom of atoms) {
      const spot = viewer.project(atom);
      const at = { x: spot.x + rect.left, y: spot.y + rect.top };
      if (at.x < rect.left + 80 || at.x > rect.left + rect.width * 0.6) continue;
      if (at.y < rect.top + 80 || at.y > rect.top + rect.height - 80) continue;
      // A press there must reach the scene: the axis triad in the corner is a
      // control of its own, and a drag that starts on it turns the scene with
      // the triad's own pivot, not the atom's.
      if (window.document.elementFromPoint(at.x, at.y) !== node) continue;
      const away = (spot.x - from.x) ** 2 + (spot.y - from.y) ** 2;
      if (best && away <= best.away) continue;
      best = { away, x: Math.round(at.x), y: Math.round(at.y), atom };
    }
    return best && { x: best.x, y: best.y, atom: best.atom };
  }, middle);

/** Where one atom of the structure is on screen now. */
const screenOf = (atom) =>
  tab.evaluate((atom) => {
    const node = window.document.querySelector("canvas");
    const rect = node.getBoundingClientRect();
    const at = window.cavitas.renderer()?.project(atom);
    return at ? { x: at.x + rect.left, y: at.y + rect.top } : null;
  }, atom);

/** A patch of canvas with nothing drawn within a fingertip of it. */
const emptySpot = () =>
  tab.evaluate(() => {
    const node = window.document.querySelector("canvas");
    const rect = node.getBoundingClientRect();
    const copy = window.document.createElement("canvas");
    copy.width = node.width;
    copy.height = node.height;
    window.cavitas?.renderer?.()?.draw();
    copy.getContext("2d").drawImage(node, 0, 0);
    const pixels = copy.getContext("2d").getImageData(0, 0, node.width, node.height).data;
    const background = pixels.slice(0, 4);
    const painted = (x, y) => {
      const at = 4 * (y * node.width + x);
      return (
        Math.abs(pixels[at] - background[0]) +
        Math.abs(pixels[at + 1] - background[1]) +
        Math.abs(pixels[at + 2] - background[2]) >
        24
      );
    };
    const scale = node.width / rect.width;
    // Empty means empty for a fingertip around it: the viewer counts a press as
    // landing on an atom from 26 css pixels away.
    const clear = Math.ceil(34 * scale);
    const wanted = { x: node.width * 0.12, y: node.height * 0.82 };
    let best = null;
    for (let y = clear; y < node.height - clear; y += 4) {
      for (let x = clear; x < node.width - clear; x += 4) {
        if (painted(x, y)) continue;
        const away = (x - wanted.x) ** 2 + (y - wanted.y) ** 2;
        if (best && away >= best.away) continue;
        let touched = false;
        for (let dy = -clear; dy <= clear && !touched; dy += 6) {
          for (let dx = -clear; dx <= clear; dx += 6) {
            if (painted(x + dx, y + dy)) {
              touched = true;
              break;
            }
          }
        }
        if (touched) continue;
        best = { away, x: rect.left + x / scale, y: rect.top + y / scale };
      }
    }
    return best && { x: Math.round(best.x), y: Math.round(best.y) };
  });

const fallback = {
  x: Math.round(box.x + box.width * 0.34),
  y: Math.round(box.y + box.height * 0.36),
};
const spot = (await atomSpot()) ?? fallback;

/** The colours in a small square around a client position. */
const patch = (at, radius = 9) =>
  tab.evaluate(
    ({ x, y, radius }) => {
      const node = document.querySelector("canvas");
      const rect = node.getBoundingClientRect();
      const scaleX = node.width / rect.width;
      const scaleY = node.height / rect.height;
      const copy = document.createElement("canvas");
      copy.width = node.width;
      copy.height = node.height;
      window.cavitas?.renderer?.()?.draw();
      copy.getContext("2d").drawImage(node, 0, 0);
      const left = Math.round((x - rect.left - radius) * scaleX);
      const top = Math.round((y - rect.top - radius) * scaleY);
      const size = Math.round(2 * radius * scaleX);
      return Array.from(
        copy.getContext("2d").getImageData(left, top, size, size).data,
      );
    },
    { x: at.x, y: at.y, radius },
  );

/** How different two patches are, as a mean absolute difference per channel. */
const difference = (before, after) => {
  let total = 0;
  for (let index = 0; index < before.length; index += 1) {
    total += Math.abs(before[index] - after[index]);
  }
  return total / before.length;
};

// --- zoom towards the pointer ---------------------------------------------
const beforeZoom = await patch(spot);
await tab.mouse.move(spot.x, spot.y);
for (let step = 0; step < 5; step += 1) await tab.mouse.wheel(0, -120);
await tab.waitForTimeout(700);
const afterZoom = await patch(spot);
const zoomDrift = difference(beforeZoom, afterZoom);

// The same zoom, measured at the centre, which is where it used to be anchored.
const centre = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
const beforeCentre = await patch(centre);
for (let step = 0; step < 5; step += 1) await tab.mouse.wheel(0, 120);
await tab.waitForTimeout(700);
const afterCentre = await patch(centre);
check(
  "zooming keeps what is under the pointer under the pointer",
  zoomDrift < difference(beforeCentre, afterCentre),
  `pointer drift ${zoomDrift.toFixed(1)} vs centre drift ${difference(beforeCentre, afterCentre).toFixed(1)}`,
);

// --- rotate about the clicked point, with the panel asked for it -----------
//
// That the pivot is held to the pixel is settled by scripts/pivot.test.mjs,
// which exercises the arithmetic directly. What is measured here is that the
// arithmetic is wired to the mouse and to the setting that chooses it, and the
// atom it was aimed at is what says so: the page projects the structure's own atoms to the screen, so the one that
// was pressed on can be found again afterwards. Held, it is still under the
// pointer; carried, it has gone wherever the rotation took it.
await tab.waitForTimeout(400);
const wholeFrame = () => patch(centre, 220);

await rotateAbout("Pointer");

// Aimed again: the zoom above moved every atom on the canvas.
const turnSpot = (await atomSpot(await centroid())) ?? { ...spot, atom: null };
const beforeFrame = await wholeFrame();
await tab.mouse.move(turnSpot.x, turnSpot.y);
await tab.mouse.down();
await tab.mouse.move(turnSpot.x + 70, turnSpot.y + 30, { steps: 12 });
await tab.mouse.up();
await tab.waitForTimeout(600);
check(
  "the drag actually rotated the scene",
  difference(beforeFrame, await wholeFrame()) > 4,
  `frame changed by ${difference(beforeFrame, await wholeFrame()).toFixed(1)}`,
);

const pressed = turnSpot.atom && (await screenOf(turnSpot.atom));
const stayed = pressed && Math.hypot(pressed.x - turnSpot.x, pressed.y - turnSpot.y);

// The same drag started at the centre, which is the pivot the viewer used to
// force on every gesture. The atom it was not aimed at travels.
const beforeFar = turnSpot.atom && (await screenOf(turnSpot.atom));
await tab.mouse.move(centre.x, centre.y);
await tab.mouse.down();
await tab.mouse.move(centre.x + 70, centre.y + 30, { steps: 12 });
await tab.mouse.up();
await tab.waitForTimeout(600);
const afterFar = turnSpot.atom && (await screenOf(turnSpot.atom));
const carried = beforeFar && afterFar && Math.hypot(afterFar.x - beforeFar.x, afterFar.y - beforeFar.y);
check(
  "with Pointer chosen, a drag turns the scene about the point it started on",
  stayed !== null && stayed < 2,
  `the atom pressed on moved ${stayed?.toFixed(2)} px`,
);
check(
  "a drag from elsewhere carries that point with it",
  carried !== null && carried > 8,
  `the same atom moved ${carried?.toFixed(1)} px`,
);



/** Turn the scene from `at`, and report how far `watched` moved on screen. */
const turnAbout = async (at, watched, by = { x: 70, y: 30 }) => {
  const before = await screenOf(watched);
  await tab.mouse.move(at.x, at.y);
  await tab.mouse.down();
  await tab.mouse.move(at.x + by.x, at.y + by.y, { steps: 12 });
  await tab.mouse.up();
  await tab.waitForTimeout(400);
  const after = await screenOf(watched);
  if (!before || !after) return null;
  return Math.hypot(after.x - before.x, after.y - before.y);
};

// Push the scene well off centre, so the point a generic trackball would have turned about is
// not the middle of the picture any more.
await tab.mouse.move(centre.x, centre.y);
await tab.mouse.down({ button: "right" });
await tab.mouse.move(centre.x - 180, centre.y + 90, { steps: 10 });
await tab.mouse.up({ button: "right" });
await tab.waitForTimeout(400);

const middle = await centroid();
const empty = await emptySpot();
const drift = empty && middle && (await turnAbout(empty, middle));
check(
  "a drag from empty canvas turns the scene about the middle of what is drawn",
  drift !== null && drift < 2,
  empty ? `the middle moved ${drift?.toFixed(2)} px` : "no empty spot found",
);

// The framed centre is what it used to turn about, and after that pan it is
// somewhere else entirely: a drag about it would have carried the middle along.
const framedCentre = await tab.evaluate(() => {
  const view = window.cavitas.renderer()?.getView();
  return view ? [-view[0], -view[1], -view[2]] : null;
});
const apart = await tab.evaluate(
  async ({ middle, framedCentre }) => {
    const viewer = window.cavitas.renderer();
    const one = viewer.project(middle);
    const two = viewer.project(framedCentre);
    return Math.hypot(one.x - two.x, one.y - two.y);
  },
  { middle, framedCentre },
);
check(
  "and the framed centre it used to turn about is not that middle",
  apart > 20,
  `they are ${apart?.toFixed(0)} px apart on screen`,
);

// With Pointer still chosen, a drag that starts on an atom turns about that
// atom rather than the middle, which is the older claim this must not have
// undone.
const onAnAtom = (await atomSpot()) ?? spot;
const pinned = onAnAtom.atom && (await turnAbout(onAnAtom, onAnAtom.atom));
check(
  "with Pointer chosen, a drag from an atom turns the scene about that atom",
  pinned !== null && pinned < 2,
  `the atom pressed on moved ${pinned?.toFixed(2)} px`,
);

// --- and back to the default, which holds the middle whatever it lands on ---
//
// This is the whole of what the default is for. The same drag, from the same
// atom, off centre and off the framed centre both: the atom travels and the
// middle of the picture does not, so a figure framed before the turn is still
// framed after it.
await rotateAbout("Centre");
const held = await centroid();
const again = (await atomSpot()) ?? spot;
// A longer drag than the checks above, so the atom's travel is unmistakable
// against the middle's: the point is which of the two stays, not by how much.
const middleDrift = held && (await turnAbout(again, held, { x: 140, y: 60 }));
const atomAfter = again.atom && (await screenOf(again.atom));
const atomMoved = atomAfter && Math.hypot(atomAfter.x - again.x, atomAfter.y - again.y);
// Measured against each other rather than against zero. The middle here is
// re-derived from the atoms that are on the canvas, and the viewer decides that
// with a frustum test where this uses the canvas rectangle, so the two disagree
// by an atom or so at the edges and the point being watched is a pixel or two
// off the one actually held. What the default claims is the ratio: the middle
// stays where it is while the atom that was pressed on goes round it.
check(
  "by default a drag from an atom still turns about the middle of the picture",
  middleDrift !== null && atomMoved !== null && middleDrift * 5 < atomMoved,
  `the middle moved ${middleDrift?.toFixed(2)} px and the atom pressed on ${atomMoved?.toFixed(1)} px`,
);

await browser.close();
console.log(checks.join("\n"));
console.log(problems.length ? `\nproblems:\n  ${problems.join("\n  ")}` : "\nproblems: none");
process.exit(checks.some((line) => line.startsWith("FAIL")) || problems.length ? 1 : 0);

/** The panel's sections are reached from its home screen; inside one, Home is the way back to it. */
async function home(context) {
  const back = context.locator('button[aria-label="Back to settings"]');
  if (await back.count()) await back.click();
  const button = context.locator(".panel-home:not(.invisible)");
  if (await button.count()) await button.click();
}
