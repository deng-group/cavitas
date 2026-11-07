/**
 * Check that the orientation gizmo turns the scene by the amount it says.
 *
 * The gizmo is the one control that claims exactness — click an arm and that
 * axis faces you, drag a ring and the scene turns about that axis and no other,
 * hold shift and the turn lands on a multiple of fifteen degrees — so it is
 * checked against the view quaternion rather than against pixels. Each claim is
 * read as a rotation: where the axis ended up, and which axis the scene turned
 * about to get there.
 *
 * The last check is the one that is easy to lose: the gizmo is drawn in a
 * square but takes the pointer on a circle, so the corners of that square are
 * still the scene and a drag begun there still turns the structure.
 *
 * Usage: node scripts/gizmo.mjs <page.html>
 */
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const [page] = process.argv.slice(2);
if (!page) {
  console.error("usage: node scripts/gizmo.mjs <page.html>");
  process.exit(2);
}

/** The gizmo's own geometry, as `src/viewer/Axes.tsx` has it. */
const BOX = 112;
const CENTRE = BOX / 2;
const REACH = 29;
const RING = 44;
const ROLL_RING = 50;
const RING_PLANE = [
  [1, 2],
  [2, 0],
  [0, 1],
];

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

const gizmo = tab.locator('svg[aria-label="Cartesian orientation axes"]');
await gizmo.waitFor({ timeout: 10_000 });

const view = () => tab.evaluate(() => window.cavitas.renderer().getView());

/**
 * Put the camera somewhere, and wait for the frame that draws it.
 *
 * Writing a view marks the scene dirty rather than drawing on the spot, so one
 * animation frame carries however many moves arrived in it — which is what
 * keeps a drag reporting a hundred events a second to one picture. The triad
 * hangs off the draw, so a driver that clicked an arm the instant after writing
 * a view would be clicking where the arm used to be. Waiting one frame is what
 * a driver owes a renderer that coalesces.
 */
const setView = async (values) => {
  await tab.evaluate((next) => window.cavitas.renderer().setView(next), values);
  await tab.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
};

/** Where the three axes point in camera space, under a view. */
const directions = (v) => {
  const [qx, qy, qz, qw] = v.slice(4, 8);
  return [
    [1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy + qw * qz), 2 * (qx * qz - qw * qy)],
    [2 * (qx * qy - qw * qz), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz + qw * qx)],
    [2 * (qx * qz + qw * qy), 2 * (qy * qz - qw * qx), 1 - 2 * (qx * qx + qy * qy)],
  ];
};

const multiply = (a, b) => [
  a[0] * b[3] + a[3] * b[0] + a[1] * b[2] - a[2] * b[1],
  a[1] * b[3] + a[3] * b[1] + a[2] * b[0] - a[0] * b[2],
  a[2] * b[3] + a[3] * b[2] + a[0] * b[1] - a[1] * b[0],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const conjugate = (q) => [-q[0], -q[1], -q[2], q[3]];

/** A rotation as the axis it turns about and how far, in degrees. */
const asTurn = (q) => {
  const w = Math.min(1, Math.abs(q[3]));
  const sign = q[3] < 0 ? -1 : 1;
  const angle = 2 * Math.acos(w) * (180 / Math.PI);
  const length = Math.hypot(q[0], q[1], q[2]) || 1;
  return { axis: [0, 1, 2].map((i) => (sign * q[i]) / length), angle };
};

/** A point of the gizmo, in page coordinates. */
const onGizmo = async (x, y) => {
  const box = await gizmo.boundingBox();
  return { x: box.x + (x / BOX) * box.width, y: box.y + (y / BOX) * box.height };
};

/** Where one end of an axis is drawn, given the view it is drawn from. */
const armAt = async (v, axis, sign) => {
  const [dx, dy] = directions(v)[axis];
  return onGizmo(CENTRE + sign * REACH * dx, CENTRE - sign * REACH * dy);
};

/** Where a ring stands at one angle round its own plane. */
const ringAt = async (v, axis, turn) => {
  const dirs = directions(v);
  const [first, second] = RING_PLANE[axis];
  const u = dirs[first];
  const v2 = dirs[second];
  return onGizmo(
    CENTRE + RING * (Math.cos(turn) * u[0] + Math.sin(turn) * v2[0]),
    CENTRE - RING * (Math.cos(turn) * u[1] + Math.sin(turn) * v2[1]),
  );
};

const drag = async (from, to, { shift = false, steps = 24 } = {}) => {
  if (shift) await tab.keyboard.down("Shift");
  await tab.mouse.move(from.x, from.y);
  await tab.mouse.down();
  for (let step = 1; step <= steps; step += 1) {
    await tab.mouse.move(
      from.x + ((to.x - from.x) * step) / steps,
      from.y + ((to.y - from.y) * step) / steps,
    );
  }
  await tab.waitForTimeout(120);
  await tab.mouse.up();
  if (shift) await tab.keyboard.up("Shift");
  await tab.waitForTimeout(120);
};

const HOME = await view();
/**
 * Put the camera in a given rotation, keeping the framing.
 *
 * The quaternion is normalised on the way in. 3Dmol stores what it is handed,
 * and a rotation read back out of a quaternion that is a fraction short of unit
 * length is a fraction short of the angle it stands for — which is a whole
 * degree of error in a check that is asserting fractions of one.
 */
const square = (rotation) => {
  const length = Math.hypot(...rotation);
  return setView([...HOME.slice(0, 4), ...rotation.map((part) => part / length)]);
};
const TILTED = [0.2, 0.3, 0.1, 0.925];
const QUARTER = Math.SQRT1_2;

// --- clicking an axis ------------------------------------------------------
for (const [axis, sign, expected] of [
  [0, 1, [0, -QUARTER, 0, QUARTER]],
  [0, -1, [0, QUARTER, 0, QUARTER]],
  [1, 1, [QUARTER, 0, 0, QUARTER]],
  [2, -1, [0, 1, 0, 0]],
]) {
  // From a tilted start, so a snap that did nothing cannot pass by accident.
  await square(TILTED);
  const spot = await armAt(await view(), axis, sign);
  await tab.mouse.click(spot.x, spot.y);
  await tab.waitForTimeout(150);
  const rotation = (await view()).slice(4, 8);
  // A quaternion and its negation are the same rotation.
  const flip = rotation[0] * expected[0] + rotation[1] * expected[1] +
    rotation[2] * expected[2] + rotation[3] * expected[3] < 0 ? -1 : 1;
  const off = Math.max(...expected.map((part, i) => Math.abs(flip * rotation[i] - part)));
  check(
    `clicking ${sign > 0 ? "+" : "−"}${"xyz"[axis]} looks down that axis`,
    off < 1e-6,
    `off by ${off.toExponential(1)}`,
  );
}

// --- dragging a ring -------------------------------------------------------
for (const axis of [0, 1, 2]) {
  await square(TILTED);
  const before = await view();
  const from = await ringAt(before, axis, Math.PI / 4);
  const to = await ringAt(before, axis, Math.PI / 4 + Math.PI / 3);
  await drag(from, to);
  const after = await view();
  const turn = asTurn(multiply(conjugate(before.slice(4, 8)), after.slice(4, 8)));
  const along = Math.abs(turn.axis[axis]);
  check(
    `dragging the ${"xyz"[axis]} ring turns the scene about ${"xyz"[axis]} alone`,
    along > 0.999 && Math.abs(turn.angle - 60) < 2,
    `axis ${turn.axis.map((part) => part.toFixed(3)).join(", ")}, ${turn.angle.toFixed(1)}°`,
  );
}

// --- shift, and the fifteen degrees it snaps to ----------------------------
{
  await square(TILTED);
  const before = await view();
  const from = await ringAt(before, 2, Math.PI / 4);
  const to = await ringAt(before, 2, Math.PI / 4 + (52 * Math.PI) / 180);
  await drag(from, to, { shift: true });
  const turn = asTurn(multiply(conjugate(before.slice(4, 8)), (await view()).slice(4, 8)));
  check(
    "shift snaps a ring to fifteen degrees",
    Math.abs(turn.angle - 45) < 0.3 && Math.abs(turn.axis[2]) > 0.999,
    `${turn.angle.toFixed(2)}° about ${turn.axis.map((part) => part.toFixed(3)).join(", ")}`,
  );
}

// --- the outer ring rolls the scene in the plane of the glass --------------
{
  await square(TILTED);
  const before = await view();
  const from = await onGizmo(CENTRE + ROLL_RING, CENTRE);
  const to = await onGizmo(CENTRE, CENTRE - ROLL_RING);
  await drag(from, to);
  const after = await view();
  // A roll composes on the left of the view's rotation, so the turn it made is
  // read in camera space rather than in the structure's.
  const turn = asTurn(multiply(after.slice(4, 8), conjugate(before.slice(4, 8))));
  check(
    "the outer ring rolls the scene about the camera's own axis",
    Math.abs(turn.axis[2]) > 0.999 && Math.abs(turn.angle - 90) < 3,
    `axis ${turn.axis.map((part) => part.toFixed(3)).join(", ")}, ${turn.angle.toFixed(1)}°`,
  );
}

// --- inside the rings, and outside the square ------------------------------
{
  await square([0, 0, 0, 1]);
  const before = await view();
  await drag(await onGizmo(CENTRE, CENTRE + 12), await onGizmo(CENTRE + 20, CENTRE + 12));
  const after = await view();
  const turn = asTurn(multiply(conjugate(before.slice(4, 8)), after.slice(4, 8)));
  check("a drag inside the rings tumbles the scene", turn.angle > 5, `${turn.angle.toFixed(1)}°`);
}
{
  const corner = await onGizmo(6, 6);
  const under = await tab.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.tagName ?? "none",
    corner,
  );
  check("the corner of the gizmo's square is still the scene", under === "CANVAS", under);
}

console.log(checks.join("\n"));
if (problems.length) console.log(`\npage errors:\n${problems.join("\n")}`);
await browser.close();
process.exit(checks.some((line) => line.startsWith("FAIL")) || problems.length ? 1 : 0);
