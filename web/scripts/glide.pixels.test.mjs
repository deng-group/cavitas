/**
 * The curve a playing sequence draws, measured off the card rather than argued.
 *
 * `scripts/glide.test.ts` checks the arithmetic. This checks that the
 * arithmetic is what the renderer actually draws, which is a different claim:
 * the pose is solved on the CPU and uploaded as a texture, and every reader of
 * it -- the spheres, the sticks, the depth cue, the picking -- takes it from
 * there. So the positions are read back out of the page through the automation
 * handle and compared against a Catmull-Rom worked out here from the frames
 * that same page drew.
 *
 * Usage: node scripts/glide.pixels.test.mjs <page.html>
 *
 * The page must carry a sequence of at least four frames with something in it
 * that moves on an arc, because an arc is where the curve and the chord are
 * different pictures. One:
 *
 *     import numpy as np
 *     from pathlib import Path
 *     from pymatgen.core import Lattice, Structure
 *     from cavitas import View
 *
 *     cell, centre = Lattice.cubic(20.0), np.array([10.0, 10.0, 10.0])
 *     fixed = [(3.0, 3.0, 3.0), (3.0, 3.0, 12.0), (12.0, 3.0, 3.0)]
 *     frames = []
 *     for degrees in np.linspace(0.0, 100.0, 6):
 *         angle = np.radians(degrees)
 *         moving = centre + 3.0 * np.array([np.cos(angle), np.sin(angle), 0.0])
 *         frames.append(Structure(cell, ["He", "C", "C", "C"],
 *                                 [moving.tolist(), *map(list, fixed)],
 *                                 coords_are_cartesian=True))
 *     page = View(frames, fps=6, autoplay=False,
 *                            transition="morph", transition_duration=300)
 *     Path("arc.html").write_text(page.page_html())
 *
 * `transition="morph"` matters for the rail checks at the bottom: a page set to
 * cut draws no in-between under a dragging hand, by design.
 *
 * Four separate atoms and a wide cell, so bond perception finds no molecule:
 * a step carrying a rigid unit that turned is drawn by the rotation in
 * `viewer/rigid.ts` instead, and would be measuring something else.
 */
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const [page] = process.argv.slice(2);
if (!page) {
  console.error("usage: node scripts/glide.pixels.test.mjs <page.html>");
  process.exit(2);
}

const checks = [];
const check = (name, passed, detail = "") =>
  checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);

/** The same weights `src/viewer/glide.ts` uses, written out independently. */
function catmullRom(p0, p1, p2, p3, t) {
  const w0 = 0.5 * (-(t ** 3) + 2 * t * t - t);
  const w1 = 0.5 * (3 * t ** 3 - 5 * t * t + 2);
  const w2 = 0.5 * (-3 * t ** 3 + 4 * t * t + t);
  const w3 = 0.5 * (t ** 3 - t * t);
  return p1.map((_, at) => w0 * p0[at] + w1 * p1[at] + w2 * p2[at] + w3 * p3[at]);
}

/**
 * The worst-placed atom of two poses, ignoring any drawn as part of a body.
 *
 * A unit that turned is not drawn by the position curve at all — it is a
 * rotation about a travelling centre, which is a different path on purpose and
 * is measured on its own terms at the bottom of this file. Comparing it against
 * the per-atom cubic here would be comparing it against the thing it exists to
 * replace.
 */
const body = new Set();
const furthest = (here, there) =>
  Math.max(...here.flatMap((point, at) =>
    body.has(at) ? [] : [Math.hypot(...point.map((value, axis) => value - there[at][axis]))]));

const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
const tab = await browser.newPage({ viewport: { width: 900, height: 600 } });
await tab.goto(pathToFileURL(resolve(page)).href, { waitUntil: "networkidle" });
await tab.waitForSelector("canvas", { timeout: 20_000 });
await tab.waitForTimeout(1500);

const count = await tab.evaluate(() => window.cavitas?.frames ?? 0);
check("the page carries a sequence of at least four frames", count >= 4, `${count}`);

/** The atoms of the first unit that turned, in drawn order, or null. */
let unit = null;

if (count >= 4) {
const found = await tab.evaluate(() => {
  const doc = window.__CAVITAS_SCENE__;
  const sites = doc?.frames?.rigidUnits?.[0];
  if (!sites || sites.length < 2) return null;
  // Drawn order is group order and not site order, and every site is drawn
  // more than once: the periodic-context copies are in the list too, and they
  // follow the body exactly as the main-cell atoms do. So a copy is claimed
  // when it sits a whole number of cells from the site it copies.
  window.cavitas.setFrame(0);
  window.cavitas.setPhase(0, 0, 0);
  const points = window.cavitas.points();
  const inverse = doc.lattice.inverse;
  const copies = [];
  const anchor = [];
  for (const site of sites) {
    const want = doc.sites[site].cartesian;
    let mine = -1;
    points.forEach((p, at) => {
      const d = [p[0] - want[0], p[1] - want[1], p[2] - want[2]];
      const f = [0, 1, 2].map((c) => d[0] * inverse[0][c] + d[1] * inverse[1][c] + d[2] * inverse[2][c]);
      if (f.every((v) => Math.abs(v - Math.round(v)) < 1e-4)) {
        copies.push(at);
        if (mine < 0 && f.every((v) => Math.abs(v) < 1e-4)) mine = at;
      }
    });
    anchor.push(mine);
  }
  return anchor.some((at) => at < 0) ? null : { unit: anchor, copies };
});
unit = found?.unit ?? null;
for (const at of found?.copies ?? []) body.add(at);

  // Each frame as the card draws it, which is what the curve is built from.
  const frames = [];
  for (let index = 0; index < count; index += 1) {
    frames.push(
      await tab.evaluate((at) => {
        window.cavitas.setPhase(at, at, 0);
        return window.cavitas.points().map((point) => [...point]);
      }, index),
    );
  }

  const phases = [0, 0.25, 0.5, 0.75, 1];
  const drawn = [];
  for (const phase of phases) {
    drawn.push(
      await tab.evaluate((t) => {
        const ok = window.cavitas.setPhase(2, 3, t);
        return ok ? window.cavitas.points().map((point) => [...point]) : null;
      }, phase),
    );
  }
  check("the in-between is drawn at all", drawn.every(Boolean));

  if (drawn.every(Boolean)) {
    const wanted = phases.map((t) =>
      frames[2].map((_, at) => catmullRom(frames[1][at], frames[2][at], frames[3][at], frames[4][at], t)),
    );
    const worst = Math.max(...drawn.map((points, at) => furthest(points, wanted[at])));
    check("every drawn atom is on the curve through the four frames", worst < 2e-3, `${worst.toFixed(6)} A`);

    check("the frame boundaries are the frames themselves",
      furthest(drawn[0], frames[2]) < 1e-4 && furthest(drawn[4], frames[3]) < 1e-4,
      `${furthest(drawn[0], frames[2]).toExponential(2)} and ${furthest(drawn[4], frames[3]).toExponential(2)}`);

    // What the change is for: on an arc the curve and the chord are different
    // pictures, and the difference is the corner the chord used to draw.
    const chord = frames[2].map((point, at) => point.map((value, axis) => 0.5 * (value + frames[3][at][axis])));
    const apart = furthest(drawn[2], chord);
    check("at mid-step the curve stands off the chord on an arc", apart > 0.005, `${apart.toFixed(4)} A`);
  }

  // The first gap has no frame before it, so the missing neighbour is the
  // step's own start repeated: a one-sided tangent that extrapolates nothing.
  const first = await tab.evaluate(() => {
    window.cavitas.setPhase(0, 1, 0.5);
    return window.cavitas.points().map((point) => [...point]);
  });
  const oneSided = frames[0].map((_, at) =>
    catmullRom(frames[0][at], frames[0][at], frames[1][at], frames[2][at], 0.5),
  );
  check("the first gap curves through a repeated endpoint rather than an invented one",
    furthest(first, oneSided) < 2e-3, `${furthest(first, oneSided).toFixed(6)} A`);

  // The wrap from the last frame back to the first is not a step the sequence
  // contains, and the curve is refused there for the reason the chord is.
  const wrapped = await tab.evaluate((last) => window.cavitas.setPhase(last, 0, 0.5), count - 1);
  check("the wrap back to the first frame is refused", wrapped === false);

  // --- the hand on the rail -------------------------------------------------
  //
  // A drag is the same motion as playback taken by hand, so it has to walk the
  // same curve; and letting go retraces that curve back to the frame it chose
  // rather than cutting across to it. Driven through real pointer events on
  // the rail rather than through the handle, because the path a hand takes is
  // the thing being checked.

  const track = await tab.evaluate(() => {
    const bar = document.querySelector(".frame-rail-track");
    if (!bar) return null;
    const box = bar.getBoundingClientRect();
    return { x: box.left + box.width / 2, top: box.top, height: box.height };
  });
  check("the playhead rail is on the page", Boolean(track));

  if (track) {
    // Two-fifths of the way along the gap from frame 2 to frame 3.
    const wantedPhase = 0.4;
    const at = (2 + wantedPhase) / (count - 1);
    await tab.mouse.move(track.x, track.top + track.height * 0.5);
    await tab.mouse.down();
    await tab.mouse.move(track.x, track.top + track.height * at, { steps: 4 });
    await tab.waitForTimeout(120);
    const dragged = await tab.evaluate(() => window.cavitas.points().map((point) => [...point]));
    const onCurve = frames[2].map((_, i) =>
      catmullRom(frames[1][i], frames[2][i], frames[3][i], frames[4][i], wantedPhase),
    );
    const chordHere = frames[2].map((point, i) =>
      point.map((value, axis) => value + wantedPhase * (frames[3][i][axis] - value)),
    );
    check("a dragged rail draws the curve, not the chord",
      furthest(dragged, onCurve) < 2e-3 && furthest(dragged, chordHere) > 0.005,
      `${furthest(dragged, onCurve).toFixed(6)} A off the curve, ${furthest(dragged, chordHere).toFixed(4)} A off the chord`);

    // Letting go: part way through the settle the picture is still on the
    // curve between the two frames, and it is no longer where the hand left it.
    await tab.mouse.up();
    await tab.waitForTimeout(90);
    const settling = await tab.evaluate(() => window.cavitas.points().map((point) => [...point]));
    const moved = furthest(settling, dragged);
    // The nearest point of the part of the curve the hand had already walked.
    // Which phase the settle has reached at the moment of sampling is a matter
    // of wall-clock timing and is not asserted; that it is *on* that stretch of
    // curve, and no longer where the hand let go, is the claim.
    let onSegment = Infinity;
    let reached = 0;
    for (let step = 0; step <= 400; step += 1) {
      const t = (wantedPhase * step) / 400;
      const apart = furthest(settling, frames[2].map((_, i) =>
        catmullRom(frames[1][i], frames[2][i], frames[3][i], frames[4][i], t)));
      if (apart < onSegment) {
        onSegment = apart;
        reached = t;
      }
    }
    check("the release walks back along the path it came in on",
      moved > 1e-3 && onSegment < 2e-3 && reached < wantedPhase,
      `moved ${moved.toFixed(4)} A, ${onSegment.toFixed(6)} A off the curve at phase ${reached.toFixed(3)}`);

    // And by the end of the morph duration it is the frame's own structure.
    await tab.waitForTimeout(600);
    const landed = await tab.evaluate(() => window.cavitas.points().map((point) => [...point]));
    check("it lands on the exact structure of the frame it chose",
      furthest(landed, frames[2]) < 1e-5, `${furthest(landed, frames[2]).toExponential(2)} A`);
  }
}

// --- a band whose guest turns ------------------------------------------------
//
// The section above measures the position curve, on a page with no molecule in
// it. A page that has one measures the other half: a unit that turned is drawn
// as a body along the same window, so it must keep its own shape exactly while
// doing it. Skipped, not failed, on a page with no rigid unit -- `arc.html` is
// deliberately four separate atoms.

if (!unit) {
  check("no rigid unit on this page, so the body checks are skipped", true);
} else {
  const spans = (points) =>
    unit.flatMap((a, at) => unit.slice(at + 1).map((b) =>
      Math.hypot(...points[a].map((v, x) => v - points[b][x]))));

  const perFrame = [];
  for (let index = 0; index < count; index += 1) {
    perFrame.push(await tab.evaluate((at) => {
      window.cavitas.setPhase(at, at, 0);
      return window.cavitas.points().map((p) => [...p]);
    }, index).then(spans));
  }

  // Every distance inside the unit, at ten phases of every gap, against the
  // range its own two frames put it in. A body that turned may not change size
  // on the way, and the chord this replaces shortened it by a third of an
  // angstrom on a ninety-degree turn.
  let outside = 0;
  let turned = 0;
  for (let gap = 0; gap + 1 < count; gap += 1) {
    for (let step = 1; step < 10; step += 1) {
      const here = spans(await tab.evaluate(([g, t]) => {
        window.cavitas.setPhase(g, g + 1, t);
        return window.cavitas.points().map((p) => [...p]);
      }, [gap, step / 10]));
      here.forEach((span, at) => {
        const lo = Math.min(perFrame[gap][at], perFrame[gap + 1][at]);
        const hi = Math.max(perFrame[gap][at], perFrame[gap + 1][at]);
        outside = Math.max(outside, span - hi, lo - span);
      });
    }
    turned = Math.max(turned, ...perFrame[gap].map((span, at) =>
      Math.abs(span - perFrame[gap + 1][at])));
  }
  check("the unit keeps every one of its own distances across every gap",
    outside < 0.01, `${outside.toFixed(5)} A outside the endpoint range`);

  const landed = await tab.evaluate(() => {
    window.cavitas.setPhase(1, 2, 1);
    return window.cavitas.points().map((p) => [...p]);
  }).then(spans);
  check("and lands on the frame's own shape", furthest([landed], [perFrame[2]]) < 1e-4 ||
    Math.max(...landed.map((span, at) => Math.abs(span - perFrame[2][at]))) < 1e-4);
}

await browser.close();
console.log(checks.join("\n"));
process.exit(checks.some((line) => line.startsWith("FAIL")) ? 1 : 0);
