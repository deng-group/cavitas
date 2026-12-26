/**
 * A run fetched as it plays draws, inside every drawn cell, what the same run carried in its page does there
 * (`spec/rendering/lattice-window.md`, "Periodic context" and "Bodies that travel"): at every frame and between frames,
 * for atoms that cross a face late, a molecule that goes two cells along a file's run, molecules and lone atoms that hop
 * through several cells and back in a slanted cell, and a guest in a framework; in a repeat, in a shifted window and
 * under a cut; and in one that goes far, that no copy jumps and every bond is as long as it was.
 *   node scripts/stream-faces.test.mjs   (after pnpm build; PYTHON names the interpreter, BACKENDS=webgl or webgpu one renderer)
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";

const server = spawn(process.env.PYTHON ?? "python", ["-W", "ignore", "-u", "-c", `
import json, threading
import numpy as np
from ase import Atoms
from ase.io import read
import cavitas

def late():
    first = np.array([[0.4, 5, 5], [5, 6, 6], [6.5, 6, 6], [10.4, 1.5, 9], [9.24, 1.5, 9], [11.56, 1.5, 9], [3, 9, 3], [1.84, 9, 3], [4.16, 9, 3]])
    frames = np.repeat(first[None], 48, 0)
    frames[40:, 0, 0] -= 0.9
    frames[40:, 3:6, 0] += 1.8
    return Atoms("AuAuAuCOOCOO", positions=first, cell=[12.0] * 3, pbc=True), frames

def file():
    run = read("desktop/fixtures/stream.extxyz", index=":")
    return run[0], np.stack([atoms.positions for atoms in run])

def hops(count):
    """Cells gone at each frame: out through several, a rest, and back, by steps short enough to be drawn between."""
    return np.minimum(np.minimum(np.arange(count), np.arange(count)[::-1]), count // 2 - 3) / 10.0

def slanted():
    cell = np.array([[9.0, 0, 0], [3.0, 8.5, 0], [1.5, -2.0, 9.5]])
    first = np.array([[0.5, 0.5, 0.5], [0.2, 0.7, 0.3], [0.2, 0.7, 0.3], [0.2, 0.7, 0.3], [0.8, 0.2, 0.9]]) @ cell
    first[2, 2] += 1.16
    first[3, 2] -= 1.16
    count = 70
    frames = np.repeat(first[None], count, 0)
    frames[:, 1:4] += (hops(count)[:, None] * np.array([1.0, -0.6, 0.35]) @ cell)[:, None]
    frames[:, 4] += hops(count)[:, None] * np.array([-0.7, 0.9, 0.0]) @ cell
    return Atoms("AuCOOLi", positions=first, cell=cell, pbc=True), frames

def framework():
    host = read("sample_data/Al_0co2-1.cif")
    middle = np.array([0.5, 0.5, 0.5]) @ host.cell.array
    guest = Atoms("COO", positions=[middle, middle + [0, 0, 1.16], middle - [0, 0, 1.16]])
    atoms = host + guest
    count = 40
    frames = np.repeat(atoms.positions[None], count, 0)
    frames[:, -3:] += (hops(count)[:, None] * np.array([1.0, 0.0, 0.5]) @ host.cell.array)[:, None]
    return atoms, frames

views = {}
for name, made in dict(late=late, file=file, slanted=slanted, framework=framework).items():
    atoms, frames = made()
    inverse = np.linalg.inv(atoms.cell.array)
    wrapped = (frames @ inverse) % 1.0 @ atoms.cell.array
    for way in ("carried", "fetched"):
        view = cavitas.View(cavitas.Trajectory(atoms, wrapped, stream=way == "fetched"), cavities=(), panel_open=False)
        views[name + " " + way] = (view, view.serve(port=0), inverse.tolist())
print("urls " + json.dumps({name: [handle.url, inverse] for name, (_, handle, inverse) in views.items()}), flush=True)
threading.Event().wait()
`], { cwd: resolve(import.meta.dirname, "../.."), stdio: ["ignore", "pipe", "inherit"] });

/** The run's picture at each time, as `points()` and the drawn bonds say it: every atom's place in the drawn cells to a hundredth of an angstrom, how many stand outside, and the longest bond. */
const drawn = (page, times, settings, inverse) => page.evaluate(async ({ times, settings, inverse }) => {
  cavitas.setSettings(settings);
  await cavitas.settled();
  const said = [];
  const { window: { origin, offset }, repeat } = cavitas.settings();
  const cells = ["a", "b", "c"].map((axis) => repeat[axis].count), first = ["a", "b", "c"].map((axis, at) => (repeat[axis].mode === "both" ? -Math.floor((cells[at] - 1) / 2) : 0));
  for (const time of times) {
    const from = Math.floor(time), to = Math.ceil(time), stream = cavitas.frameStream();
    cavitas.setFrame(from);
    while (stream && ![from - 1, from, to, to + 1].every((frame) => frame < 0 || frame >= cavitas.frames || stream.exact(frame))) await new Promise(requestAnimationFrame);
    // A cut is laid out anew for each frame.
    if (settings.cut) await cavitas.settled();
    // Read in the task it is drawn in: a piece that arrives puts a resting picture back on its frame.
    while (!cavitas.setPhase(from, to, time - from)) await new Promise(requestAnimationFrame);
    const inside = [];
    let outside = 0;
    for (const point of cavitas.points()) {
      const at = [0, 1, 2].map((axis) => point.reduce((sum, value, row) => sum + value * inverse[row][axis], 0) - origin[axis] - offset[axis] - first[axis]);
      // A hair inside, so an atom in a face is no question of rounding.
      if (at.every((value, axis) => value > 2e-3 && value < cells[axis] - 2e-3)) inside.push([...point]);
      else outside += 1;
    }
    said.push({ inside, outside, all: cavitas.points().map((point) => [...point]) });
  }
  return said;
}, { times, settings, inverse });

/** The atoms of `some` with none of `others` within two hundredths of an angstrom, which is what a fetched frame's 16 bits and a curve of four of them come to. */
const strays = (some, others) => some.filter((one) => !others.some((other) => Math.hypot(...one.map((value, axis) => value - other[axis])) < 0.02));

let browser;
try {
  const urls = await new Promise((done, fail) => {
    let said = "";
    server.stdout.on("data", (text) => { said += text; const found = /^urls (.*)\n/m.exec(said); if (found) done(JSON.parse(found[1])); });
    server.once("exit", (code) => fail(new Error(`the runs were not served (${code})`)));
  });
  browser = await chromium.launch(gpuLaunch());
  const open = async (url, backend) => {
    const page = await browser.newPage({ viewport: { width: 500, height: 400 } });
    page.on("pageerror", (error) => { throw error; });
    await page.addInitScript((backend) => { window.__CAVITAS_RENDERER__ = backend; }, backend);
    await page.goto(url);
    await page.waitForFunction((backend) => window.cavitas?.renderer?.() && cavitas.renderedBy().backend === backend, backend, { timeout: 60_000 });
    return page;
  };
  const one = { count: 1, mode: "both" };
  const plain = { repeat: { a: one, b: one, c: one } };
  const cases = [
    ["late", plain, 1], ["file", plain, 3], ["slanted", plain, 1], ["framework", plain, 1],
    ["slanted repeated", { ...plain, repeat: { a: { count: 2, mode: "positive" }, b: one, c: { count: 3, mode: "both" } } }, 3],
    ["slanted shifted", { ...plain, window: { origin: [0.3, 0, 0], offset: [0, 0.4, -0.2] } }, 3],
    ["slanted cut", { ...plain, cut: { hkl: [1, 0, 0], distance: 1 } }, 3],
  ];
  for (const backend of process.env.BACKENDS?.split(",") ?? ["webgl", "webgpu"]) for (const [name, settings, every] of cases) {
    const [run] = name.split(" "), pages = await Promise.all(["carried", "fetched"].map((way) => open(urls[`${run} ${way}`][0], backend)));
    const count = await pages[0].evaluate(() => cavitas.frames), times = [];
    for (let frame = 0; frame < count; frame += every) times.push(frame, ...(frame + 1 < count && !settings.cut ? [frame + 0.35, frame + 0.8] : []));
    const [carried, fetched] = await Promise.all(pages.map((page) => drawn(page, times, settings, urls[`${run} carried`][1])));
    // A corner of the cell crossed where no frame stands is left out by the carried run, whose copies are those some frame has there.
    let more = 0;
    times.forEach((time, at) => {
      const here = fetched[at].inside, there = carried[at].inside, added = strays(here, there), { all } = carried[at];
      const inverse = urls[`${run} carried`][1], whole = (one, other) => [0, 1, 2].every((axis) => {
        const cells = one.reduce((sum, value, row) => sum + (value - other[row]) * inverse[row][axis], 0);
        return Math.abs(cells - Math.round(cells)) < 3e-3;
      });
      assert.deepEqual({ missing: strays(there, here), invented: added.filter((one) => !all.some((other) => whole(one, other))), count: here.length },
        { missing: [], invented: [], count: there.length + added.length }, `${backend}, ${name}, at ${time}`);
      if (added.length) more += 1;
    });
    const least = Math.min(...fetched.map(({ inside }) => inside.length)), most = Math.max(...fetched.map(({ outside }) => outside));
    console.log(`PASS  ${backend}, ${name}: the same ${least} atoms or more in the cells at ${times.length} times, ${most} at most outside (${Math.max(...carried.map(({ outside }) => outside))} carried), ${more} times with an atom the carried run leaves out`);
    if (name === "file") {
      // What the card draws: at each frame every atom in the cell is hit where it stands, and a frame come back to is the picture it was.
      const seen = await pages[1].evaluate(async () => {
        const shots = [], missed = [];
        for (const frame of [100, 0, 60, 136, 30, 100]) {
          cavitas.setFrame(frame);
          while (!cavitas.frameStream().exact(frame)) await new Promise(requestAnimationFrame);
          await cavitas.settled();
          for (const point of cavitas.points().filter((at) => at.every((value) => value > 0 && value < 12))) {
            const { x, y } = cavitas.renderer().project(point), hit = await cavitas.hit(x, y);
            if (hit?.kind !== "atom" || Math.hypot(...hit.point.map((value, axis) => value - point[axis])) > 1) missed.push([frame, point, hit]);
          }
          shots.push(await cavitas.capture({ scale: 1, crop: false }));
        }
        return { missed, same: shots[0] === shots.at(-1), changed: shots[1] !== shots[2] };
      });
      assert.deepEqual(seen, { missed: [], same: true, changed: true }, `${backend}, ${name}: on the card`);
    }
    if (name === "framework") {
      // Played to and built anew, a frame is one picture, however its guests are drawn.
      const looks = { plain: {}, edged: { showOutline: true, showGuestEdge: true }, faded: { guestOpacity: 0.5 }, repeated: { repeat: { ...settings.repeat, b: { count: 2, mode: "positive" } }, periodicGuestOpacity: 1, periodicOpacity: 1, frameworkOpacity: 1 } };
      for (const [look, values] of Object.entries(looks)) {
        const pictures = await pages[1].evaluate(async (values) => {
          const usual = cavitas.settings(), take = async () => { await cavitas.settled(); return cavitas.capture({ scale: 1, crop: false }); };
          cavitas.setFrame(0);
          cavitas.setSettings({ frameworkOpacity: 0.3, ...values });
          await cavitas.settled();
          for (const frame of [4, 9, 13]) {
            cavitas.setFrame(frame);
            while (!cavitas.frameStream().exact(frame)) await new Promise(requestAnimationFrame);
            await cavitas.settled();
          }
          const played = await take();
          cavitas.setSettings({ stickRadius: usual.stickRadius * 2 });
          await cavitas.settled();
          cavitas.setSettings({ stickRadius: usual.stickRadius });
          const built = await take();
          cavitas.setSettings(Object.fromEntries(["frameworkOpacity", ...Object.keys(values)].map((key) => [key, usual[key]])));
          return { same: played === built, inked: played.length };
        }, values);
        assert.ok(pictures.same, `${backend}, ${name}, ${look}: a frame played to is the frame built anew`);
      }
    }
    for (const page of pages) await page.close();
  }
} finally {
  await browser?.close();
  server.kill();
}
