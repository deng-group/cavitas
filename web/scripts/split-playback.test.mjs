/**
 * A split's panes playing, and a drag during it (`spec/rendering/trajectories.md`).
 *
 * Two ways a drag during playback flashed every linked pane back to frame 0:
 *
 * - Every pane of a split runs in the page's one document, and the curve's
 *   four weights were one module-level vector every pane's materials were
 *   handed. A pane redrawn for its camera alone weighed its own textures by
 *   the weights the last pane to play had written. Counted: pane A at frame
 *   15, pane B drawn at frame 0, A redrawn with a bare draw; A must still
 *   stand at frame 15, a hundred times out of a hundred.
 * - With a cut plane on, a playing pane is rebuilt at every frame, and the
 *   rebuilt scene's textures held the reference frame until the clock's next
 *   tick drew through the new driver; the redraw a drag asks for in every
 *   linked pane landed in between. Counted: both panes cut, played under a
 *   drag; no draw in either pane stands at frame 0 between two that do not.
 *
 * Usage: node scripts/split-playback.test.mjs
 */
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const REPO = resolve(import.meta.dirname, "../..");
const page = resolve(REPO, "split-playback.test.html");
writeFileSync(page, execFileSync("python", ["-c", `
import sys
from pymatgen.core import Structure
import cavitas
base = Structure.from_file("tests/data/Al_0co2_empty.cif")
def band(name, step):
    frames = []
    for index in range(16):
        frame = base.copy()
        frame.translate_sites([0], [step * index, 0, 0], frac_coords=False)
        frames.append((frame, {"locator": f"{index:02d}", "image": index}))
    return cavitas.View(frames, query=f"{name} band", sort="image", title=name)
sys.stdout.write(cavitas.Split(band("left", 0.1), band("right", -0.1)).page_html())
`], { cwd: REPO, maxBuffer: 256 * 1024 * 1024 }));
process.on("exit", () => rmSync(page, { force: true }));

const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

const browser = await chromium.launch();
const tab = await browser.newPage();
await tab.goto(pathToFileURL(page).href, { waitUntil: "networkidle" });
await tab.waitForFunction(() => (window.cavitas?.panes ?? []).filter((pane) => pane?.renderer?.()).length >= 2, null, { timeout: 30_000 });
await tab.evaluate(() => Promise.all(window.cavitas.panes.filter(Boolean).map((pane) => pane.settled())));
const counts = await tab.evaluate(() => {
  const [a, b] = window.cavitas.panes.filter(Boolean);
  const pose = (pane) => {
    let uniforms = null;
    pane.renderer().subject.traverse((node) => {
      const found = node.material?.uniforms;
      if (!uniforms && found?.positionsFrom?.value && found.useSites?.value > 0.5) uniforms = found;
    });
    const weights = uniforms.curved.value > 0.5 ? uniforms.weights.value.toArray() : [0, 1 - uniforms.phase.value, uniforms.phase.value, 0];
    const drawn = new Float64Array(uniforms.positionsFrom.value.image.data.length);
    ["positionsBefore", "positionsFrom", "positionsTo", "positionsAfter"].forEach((name, slot) => {
      if (!weights[slot]) return;
      uniforms[name].value.image.data.forEach((value, at) => (drawn[at] += weights[slot] * value));
    });
    return drawn;
  };
  const differs = (x, y) => x.some((value, at) => Math.abs(value - y[at]) > 1e-5);
  a.setPhase(0, 0, 0);
  const start = pose(a);
  let moved = 0, wrong = 0, atStart = 0;
  for (let round = 0; round < 100; round += 1) {
    a.setPhase(15, 15, 0);
    const expected = pose(a);
    moved += Number(differs(expected, start));
    b.setPhase(0, 0, 0);
    a.renderer().draw();
    const drawn = pose(a);
    wrong += Number(differs(drawn, expected));
    atStart += Number(!differs(drawn, start));
  }
  return { moved, wrong, atStart };
});
check("pane A stands at frame 15 whatever pane B drew last", counts.moved === 100 && counts.wrong === 0, JSON.stringify(counts));

await tab.evaluate(() => {
  const panes = window.cavitas.panes.filter(Boolean);
  for (const pane of panes) pane.setSettings({ cut: { hkl: [0, 0, 1], distance: 100 } });
  window.__stood = panes.map(() => []);
  panes.forEach((pane, index) => {
    const viewer = pane.renderer();
    const draw = viewer.draw.bind(viewer);
    viewer.draw = (exact) => {
      draw(exact);
      let uniforms = null;
      viewer.subject.traverse((node) => {
        const found = node.material?.uniforms;
        if (!uniforms && found?.positionsFrom?.value && found.useSites?.value > 0.5) uniforms = found;
      });
      if (!uniforms) return;
      const weights = uniforms.curved.value > 0.5 ? uniforms.weights.value.toArray() : [0, 1 - uniforms.phase.value, uniforms.phase.value, 0];
      let x = 0;
      ["positionsBefore", "positionsFrom", "positionsTo", "positionsAfter"].forEach((name, slot) => {
        if (weights[slot]) x += weights[slot] * uniforms[name].value.image.data[0];
      });
      window.__stood[index].push(x);
    };
  });
});
await tab.waitForTimeout(1000);
const canvas = await tab.locator("canvas").first().boundingBox();
const cx = canvas.x + canvas.width / 4;
const cy = canvas.y + canvas.height / 2;
const start = await tab.evaluate(() => window.__stood[0].at(-1) ?? null);
await tab.mouse.click(cx, cy + 200);
await tab.keyboard.press(" ");
await tab.mouse.move(cx, cy);
await tab.mouse.down();
for (let step = 0; step < 180; step += 1) {
  await tab.mouse.move(cx + 80 * Math.sin(step / 25), cy + 40 * Math.cos(step / 30));
  await tab.waitForTimeout(16);
}
await tab.mouse.up();
// Pausing lands the frame the playhead is on, which is not playback.
const stood = await tab.evaluate(() => window.__stood.map((draws) => draws.splice(0)));
await browser.close();
const STEPS = [0.1, -0.1];
const flashes = stood.map((draws, pane) => {
  const frames = draws.map((x) => (x - draws[0]) / STEPS[pane]);
  let count = 0;
  for (let at = 1; at + 1 < frames.length; at += 1) if (Math.abs(frames[at]) < 0.01 && frames[at - 1] > 1 && frames[at + 1] > 1) count += 1;
  return { draws: frames.length, reached: +Math.max(...frames).toFixed(1), flashes: count };
});
check("with a cut on, no pane flashes back to frame 0 while it plays under a drag",
  start !== null && flashes.every(({ draws, reached, flashes }) => draws > 60 && reached > 14 && flashes === 0), JSON.stringify(flashes));
process.exit(checks.every(Boolean) ? 0 : 1);
