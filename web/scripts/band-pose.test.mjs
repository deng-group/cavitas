/**
 * Turning a guest while a sequence is on screen.
 *
 * This is the case the pose editor was blind in. A band opened with its cavity
 * list, its guest named and its six fields drawn; moving them changed the
 * numbers, the margin and nothing else. The frames owned the coordinates
 * outright, and the guest the fields were pointing at was drawn out of them.
 *
 * So the assertions here are about the picture rather than about state: the
 * canvas has to change when an angle is typed, it has to change back when Reset
 * is pressed, and the same field has to keep working after the playhead has
 * moved to another image. `scripts/guests.test.ts` holds the arithmetic;
 * `tests/test_viewer_frame_poses.py` holds what comes back to Python.
 *
 * Usage: node scripts/band-pose.test.mjs   (prepares ../band.html itself)
 */
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { searchSession } from "./search-session.mjs";

const HERE = import.meta.dirname;
const PAGE = resolve(HERE, "../../band.html");
const ANSWER = resolve(HERE, "../../band-search.json");
execFileSync("node", [resolve(HERE, "prepare-band.mjs")], { stdio: "inherit" });

/**
 * A served page with a session behind it, played by the test.
 *
 * The guest a band arrives with is named only once its cavities are found, so
 * every pose anybody types on a band is typed on the document a search handed
 * back. The session is therefore stood in for here — the page, its search, and
 * the two routes a served page reports on — rather than the page being opened
 * already searched, which is the one arrangement that never happens.
 */
const ORIGIN = "http://band.test";
const session = searchSession(() => JSON.parse(readFileSync(ANSWER, "utf8")));
async function serve(context) {
  await context.addInitScript(() => {
    window.__CAVITAS_RETURN__ = "state";
  });
  await context.route(`${ORIGIN}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") return route.fulfill({ contentType: "text/html", body: readFileSync(PAGE, "utf8") });
    if (path === "/compute") return route.fulfill({ json: await session(route.request().postDataJSON()) });
    if (path === "/pull") return route.fulfill({ contentType: "application/json", body: '{"pull":0}' });
    return route.fulfill({ contentType: "application/json", body: "{}" });
  });
}

const checks = [];
const check = (name, passed, detail = "") =>
  checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);

async function canvasHash(tab) {
  return tab.evaluate(() => {
    const node = document.querySelector("canvas");
    if (!node) return "";
    window.cavitas?.renderer?.()?.draw();
    const text = node.toDataURL();
    let hash = 0;
    for (let index = 0; index < text.length; index += 1) {
      hash = (hash * 31 + text.charCodeAt(index)) | 0;
    }
    return `${text.length}:${hash}`;
  });
}

const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
const context = await browser.newContext({ viewport: { width: 1360, height: 800 } });
const tab = await context.newPage();
const problems = [];
tab.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));

await serve(context);
await tab.goto(`${ORIGIN}/`, { waitUntil: "load" });
await tab.waitForSelector("canvas", { timeout: 20_000 });
await tab.waitForTimeout(2500);

const pane = tab.locator(".panel-pane");
await pane.locator('nav button:has-text("Cavities")').click();
await tab.waitForTimeout(300);
await tab.locator('button:has-text("Find cavities")').first().click();
await tab.waitForFunction(() => !document.body.innerText.includes("Searching"), null, { timeout: 20_000 });
await tab.waitForTimeout(800);
const guestRow = pane.locator('[data-page-row] button[aria-label$="and its guest"]').first();
check("the search names the guest", (await guestRow.count()) > 0);

const page = pane.locator("[data-cavity-page]");
const openPage = async () => {
  await guestRow.click();
  await tab.waitForTimeout(300);
};
await openPage();
check("a press on the row turns the panel into that cavity's page", await page.isVisible());
await tab.keyboard.press("Escape");
await tab.waitForTimeout(200);
check("Escape goes back to the list", !(await page.isVisible()) && (await guestRow.isVisible()));
await openPage();
await pane.locator('button[aria-label^="Back to cavities"]').click();
await tab.waitForTimeout(200);
check("the back button goes back to the list", !(await page.isVisible()));

// The list's scroll survives a visit to a page and back.
await tab.setViewportSize({ width: 1360, height: 460 });
await tab.waitForTimeout(200);
const scroller = pane.locator(".scroll-stable");
const scrolled = await scroller.evaluate((el) => {
  el.scrollTop = Math.min(120, el.scrollHeight - el.clientHeight);
  return el.scrollTop;
});
await tab.waitForTimeout(100);
await guestRow.click();
await tab.waitForTimeout(200);
const pageTop = await scroller.evaluate((el) => el.scrollTop);
await pane.locator('button[aria-label^="Back to cavities"]').click();
await tab.waitForTimeout(200);
const back = await scroller.evaluate((el) => el.scrollTop);
check("a page opens at its top, and the list comes back where it was scrolled to",
  scrolled > 0 && pageTop === 0 && Math.abs(back - scrolled) <= 1, `${scrolled} → ${pageTop} → ${back}`);
await tab.setViewportSize({ width: 1360, height: 800 });
await tab.waitForTimeout(200);
await openPage();

const angleX = tab.locator('input[aria-label$="angle x"]').first();
const offsetX = tab.locator('input[aria-label$="offset x"]').first();
const offsetTrack = tab.locator('input[aria-label$="offset x, as a slider"]').first();
const pageLabel = await page.getAttribute("data-cavity-page");
const clearanceOf = () => tab.evaluate((label) => window.cavitas.clearance(label), pageLabel);
check("a band draws the pose editor for its guest", await angleX.isVisible().catch(() => false));
check(
  "the fields open at the frame's own zero",
  (await angleX.inputValue()) === "0" && (await offsetX.inputValue()) === "0",
  `angle ${await angleX.inputValue()}, offset ${await offsetX.inputValue()}`,
);

const opening = await canvasHash(tab);
await angleX.fill("45");
await tab.waitForTimeout(500);
check("typing an angle moves the guest on screen", (await canvasHash(tab)) !== opening);
await tab.locator('button:has-text("Reset")').first().click();
await tab.waitForTimeout(500);
check("reset puts it back where the frame had it", (await canvasHash(tab)) === opening,
  "the picture has to return to the one the sequence arrived with");

/** Drag from one point of an SVG shape to another, in page pixels. */
async function dragBy(from, dx, dy) {
  await tab.mouse.move(from.x, from.y);
  await tab.mouse.down();
  for (let step = 1; step <= 8; step += 1) {
    await tab.mouse.move(from.x + (dx * step) / 8, from.y + (dy * step) / 8);
    await tab.waitForTimeout(20);
  }
  await tab.mouse.up();
  await tab.waitForTimeout(400);
}
const gizmo = tab.locator("[data-guest-gizmo]");
check("the page draws the guest gizmo", await gizmo.isVisible());
// Along the ring rather than across it: a quarter of the way round, dragged
// along the tangent there.
const ring = await gizmo.locator('[data-handle="ring-0"]').evaluate((path) => {
  const length = path.getTotalLength();
  const matrix = path.getScreenCTM();
  const at = (distance) => {
    const point = path.getPointAtLength(distance);
    return { x: point.x * matrix.a + matrix.e, y: point.y * matrix.d + matrix.f };
  };
  return { from: at(length * 0.3), toward: at(length * 0.3 + 3) };
});
const yArm = async () => gizmo.locator('[data-handle="ball-1"]').first().boundingBox();
const yBefore = await yArm();
const tangent = Math.hypot(ring.toward.x - ring.from.x, ring.toward.y - ring.from.y);
await dragBy(ring.from, ((ring.toward.x - ring.from.x) / tangent) * 40, ((ring.toward.y - ring.from.y) / tangent) * 40);
const turned = await Promise.all(
  ["x", "y", "z"].map((axis) => tab.locator(`input[aria-label$="angle ${axis}"]`).first().inputValue()),
);
check("dragging the X ring turns the guest about x alone", Math.abs(Number(turned[0])) > 1 &&
  Math.abs(Number(turned[1])) < 1e-6 && Math.abs(Number(turned[2])) < 1e-6, turned.join(", "));
check("and the picture follows it", (await canvasHash(tab)) !== opening);
const yAfter = await yArm();
check("and the gizmo turns with the guest: its Y arm has moved",
  Math.hypot(yAfter.x - yBefore.x, yAfter.y - yBefore.y) > 2, `${yBefore.x},${yBefore.y} → ${yAfter.x},${yAfter.y}`);
await tab.locator('button:has-text("Reset")').first().click();
await tab.waitForTimeout(300);

// A drag on the empty panel beside the gizmo tumbles the guest.
const face = await gizmo.boundingBox();
const areaBox = await tab.locator("[data-guest-gizmo-area]").boundingBox();
const beside = { x: areaBox.x + (face.x - areaBox.x) / 2, y: face.y + face.height / 2 };
await dragBy(beside, 0, 30);
const tumbled = await tab.locator('input[aria-label$="angle x"]').first().inputValue();
check("a drag beside the gizmo turns the guest", face.x - areaBox.x > 20 && Math.abs(Number(tumbled)) > 1, tumbled);
await tab.locator('button:has-text("Reset")').first().click();
await tab.waitForTimeout(300);

const tip = await gizmo.locator('[data-handle="ball-0"]').boundingBox();
const centre = await gizmo.boundingBox();
const out = { x: tip.x + tip.width / 2 - (centre.x + centre.width / 2), y: tip.y + tip.height / 2 - (centre.y + centre.height / 2) };
const reach = Math.hypot(out.x, out.y);
await dragBy({ x: tip.x + tip.width / 2, y: tip.y + tip.height / 2 }, (out.x / reach) * 40, (out.y / reach) * 40);
const slid = await Promise.all(
  ["x", "y", "z"].map((axis) => tab.locator(`input[aria-label$="offset ${axis}"]`).first().inputValue()),
);
check("dragging the X arm slides the guest along +x alone", Number(slid[0]) > 0.1 &&
  Number(slid[1]) === 0 && Number(slid[2]) === 0, slid.join(", "));
await tab.locator('button:has-text("Reset")').first().click();
await tab.waitForTimeout(300);

// The wall is not along any one axis in particular, so the track is walked
// both ways along each of them and the deepest overlap it reaches is the one
// that counts.
const most = Number(await offsetTrack.getAttribute("max"));
let crashed = Infinity;
let where = "";
for (const axis of ["x", "y", "z"]) {
  const field = tab.locator(`input[aria-label$="offset ${axis}"]`).first();
  for (const sign of [1, -1]) {
    for (let step = 1; step <= 8; step += 1) {
      const value = (sign * most * step) / 8;
      await field.fill(value.toFixed(2));
      await tab.waitForTimeout(60);
      const margin = await clearanceOf();
      if (margin < crashed) {
        crashed = margin;
        where = `${axis} ${value.toFixed(2)}`;
      }
    }
  }
  await field.fill("0");
}
await tab.waitForTimeout(300);
check("the offset track reaches a severe crash", crashed < -1,
  `track max ${most} A; the deepest clearance on it is ${crashed.toFixed(3)} A at offset ${where}`);
await offsetX.fill(where.startsWith("x") ? where.split(" ")[1] : String(most));
await tab.waitForTimeout(300);
await tab.locator('button:has-text("Reset")').first().click();
await tab.waitForTimeout(400);

// A pose belongs to its frame: posing frame three leaves frame zero alone,
// until it is copied there on purpose.
await tab.evaluate(() => window.cavitas.setFrame(3));
await tab.waitForTimeout(600);
const third = await canvasHash(tab);
check("the playhead moved", third !== opening);
const margin = await clearanceOf();
await offsetX.fill("1.0");
await tab.waitForTimeout(500);
check("an offset moves the guest on a later frame too", (await canvasHash(tab)) !== third);
check(
  "and the clearance is measured on that frame",
  (await clearanceOf()) !== margin,
  `${margin} -> ${await clearanceOf()}`,
);
// A field keeps its own text while it has focus; a hand reaching for the rail
// takes the focus away first.
await tab.evaluate(() => document.activeElement?.blur());
await tab.evaluate(() => window.cavitas.setFrame(0));
await tab.waitForTimeout(600);
check("a pose on frame three leaves frame zero as it arrived", (await canvasHash(tab)) === opening);
check("and frame zero's fields read its own zero", (await offsetX.inputValue()) === "0");
await tab.evaluate(() => window.cavitas.setFrame(3));
await tab.waitForTimeout(600);
await tab.locator('button:has-text("Copy to all")').click();
await tab.waitForTimeout(400);
check("copying names every frame as edited",
  Number(await tab.locator("[data-edited-frames]").getAttribute("data-edited-frames")) > 3);
await tab.evaluate(() => window.cavitas.setFrame(0));
await tab.waitForTimeout(600);
check("copied to every frame, frame zero moves too", (await canvasHash(tab)) !== opening);
check("and reads the copied offset", (await offsetX.inputValue()) === "1");
await tab.locator('button:has-text("Reset all")').click();
await tab.waitForTimeout(500);
check("reset all frames puts frame zero back", (await canvasHash(tab)) === opening);
await tab.evaluate(() => window.cavitas.setFrame(3));
await tab.waitForTimeout(600);
check("and frame three with it", (await canvasHash(tab)) === third);

// The pose is the cavity's, so turning the scene moves neither the fields nor the gizmo.
const armBefore = await gizmo.locator('[data-handle="ball-1"]').boundingBox();
const anglesBefore = await Promise.all(["x", "y", "z"].map((axis) => tab.locator(`input[aria-label$="angle ${axis}"]`).first().inputValue()));
const canvasBox = await tab.locator("canvas").first().boundingBox();
await dragBy({ x: canvasBox.x + 300, y: canvasBox.y + 300 }, 150, 60);
const armAfter = await gizmo.locator('[data-handle="ball-1"]').boundingBox();
const anglesAfter = await Promise.all(["x", "y", "z"].map((axis) => tab.locator(`input[aria-label$="angle ${axis}"]`).first().inputValue()));
check("turning the scene leaves the pose and its gizmo where they were",
  anglesAfter.join() === anglesBefore.join() && Math.hypot(armAfter.x - armBefore.x, armAfter.y - armBefore.y) < 0.5,
  `${anglesBefore} → ${anglesAfter}`);


check("nothing threw", problems.length === 0, problems.join("; "));

console.log(checks.join("\n"));
await browser.close();
process.exit(checks.some((line) => line.startsWith("FAIL")) ? 1 : 0);
