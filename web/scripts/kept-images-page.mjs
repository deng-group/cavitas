/** The page `kept-images.check.mjs` watches: its structures, densities and runs, and every layer it draws, in each size it is set again with. */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const web = resolve(import.meta.dirname, '..');
export const FRAMES = 8, LANE = 36, DENSITIES = 6;
const GRID = 18;
const scene = JSON.parse(execFileSync(process.env.PYTHON ?? 'python', ['-W', 'ignore', '-c', `
import json
import numpy as np
from ase import Atoms
from pymatgen.core import Lattice, Structure
from pymatgen.io.ase import AseAtomsAdaptor
import cavitas
base = Structure.from_file("sample_data/Al_0co2-1.cif")
matrix = base.lattice.matrix.copy()
matrix[1] += 0.25 * matrix[0]
matrix[2] -= 0.15 * matrix[0]
frames = []
for index in range(${FRAMES}):
    frame = Structure(Lattice(matrix), base.species, base.frac_coords)
    frame.translate_sites(range(len(frame)), [0.12 * index, 0.05 * index, 0], frac_coords=False)
    frames.append((frame, {"image": index, "locator": str(index)}))
at = np.stack(np.meshgrid(*[np.arange(20) / 20] * 3, indexing="ij"), -1) - [0.4, 0.5, 0.5]
density = cavitas.Density(np.exp(-np.sum(((at - np.round(at)) @ matrix) ** 2, -1) / 8), cell=matrix)
view = cavitas.View(frames, sort="image")
assert view.search_request({"track": True}).get("ok")
cells = [Structure(Lattice(matrix * (1 + 0.012 * index)), base.species, frame.frac_coords) for index, (frame, _) in enumerate(frames)]
def documents(structures, **options):
    return cavitas.View(structures, find_cavities_on_open=False, **options).selection["documents"]
def ball(shape, centre, sharp=25):
    off = np.stack(np.meshgrid(*[(np.arange(n) + 0.5) / n for n in shape], indexing="ij"), -1) - centre
    return np.exp(-sharp * np.sum((off - np.round(off)) ** 2, -1))
# One structure under densities of other grids and other numbers of levels.
grids = [((20, 20, 20), (0.1, 0.5)), ((30, 30, 30), (0.1, 0.5)), ((10, 10, 10), (0.1, 0.5)), ((12, 20, 30), (0.1, 0.5)), ((20, 20, 20), (0.5,)), ((24, 16, 20), (0.1, 0.5, 0.87))]
densities = [cavitas.View(frames[0][0], cavities=(), volume=cavitas.Density(ball(shape, (0.4, 0.5, 0.5)), cell=matrix), volume_style={"levels": levels}).document for shape, levels in grids]
# An atom that a layer's surface follows, one step of the grid a frame.
def lane(index, cell):
    return Atoms("Au", scaled_positions=[[(index + 6.5) / 48, 0.3, 0.5]], cell=np.diag([24, 12, 12]) * cell, pbc=True)
lanes = [lane(index, 1) for index in range(${LANE})]
print(json.dumps({"densities": densities, "lane": cavitas.View(cavitas.Trajectory(lanes[0], np.stack([one.positions for one in lanes])), cavities=()).document,
                  "laneCells": documents([lane(index, 1 + 0.002 * index) for index in range(${LANE})]), "cells": cavitas.View([AseAtomsAdaptor.get_atoms(cell) for cell in cells], find_cavities_on_open=False).selection["documents"], **view.document, "volume": cavitas.View(frames[0][0], cavities=(), volume=density, volume_style={"density": 20000}).document["volume"]}))
`], { cwd: resolve(web, '..'), encoding: 'utf8', maxBuffer: 1 << 28 }).trim().split('\n').at(-1));

/** Write the page into `work`; its address there. */
export function writePage(work) {
  const input = join(work, 'index.html');
writeFileSync(input, '<!doctype html><html><body style="margin:0"><script type="module" src="./entry.ts"></script></body></html>');
writeFileSync(join(work, 'entry.ts'), `
  import { mount } from '../src/library/mount';
  import * as shapes from '../src/engine/layers/shapes';
  import { setHtmlBoot } from '../src/state/html-boot';
  import { usePlayback } from '../src/state/playback';
  import { togglePlay } from '../src/state/frame-list';
  const { cells, densities, lane, laneCells, ...scene } = ${JSON.stringify(scene)}, FRAMES = ${FRAMES}, GRID = ${GRID}, LANE = ${LANE};
  /** A ball that moves across the slanted cell with the frames, and through its faces. */
  const moving = () => {
    const values = new Float32Array(FRAMES * GRID ** 3);
    for (let frame = 0, at = 0; frame < FRAMES; frame += 1) for (let x = 0; x < GRID; x += 1) for (let y = 0; y < GRID; y += 1) for (let z = 0; z < GRID; z += 1, at += 1) {
      const off = [x / GRID - 0.15 - 0.1 * frame, y / GRID - 0.5, z / GRID - 0.4].map((part) => part - Math.round(part));
      values[at] = Math.exp(-25 * (off[0] ** 2 + off[1] ** 2 + off[2] ** 2));
    }
    return values;
  };
  /** A run's numbers as one array, or read a frame at a time by a function that answers after \`wait\` ms. */
  const given = (frames, { read, wait = 0 } = {}) => !read ? { frames } : async (frame) => {
    if (wait) await new Promise((done) => setTimeout(done, wait));
    return frames.slice(frame * frames.length / FRAMES, (frame + 1) * frames.length / FRAMES);
  };
  const layers = {
    field: (opacity, how) => shapes.field(given(moving(), how), { shape: [GRID, GRID, GRID], level: 0.4, color: '#c2255c', opacity, periodicity: 'cell' }),
    text: () => shapes.spheres({ frames: Float32Array.from({ length: FRAMES * 9 }, (_, at) => 2 + ((at * 7) % 8) + 0.1 * Math.floor(at / 9)) }, { radius: 0.7, values: [0, 1, 2], map: 'viridis', label: 'Shown', unit: 'eV' }),
    ribbon: () => shapes.ribbon({ frames: Float32Array.from({ length: FRAMES * 60 }, (_, at) => { const point = Math.floor((at % 60) / 3), turn = point / 3 + Math.floor(at / 60) / 5; return 5 + [4 * Math.cos(turn), 4 * Math.sin(turn), point / 3 - 3][at % 3]; }) },
      Array.from({ length: 20 }, () => [0, 0, 1]), { width: 2, thickness: 0.5, color: '#c2255c' }),
    /** Text on a point that moves with the frames. */
    words: (_, how) => {
      const { time, ...rest } = shapes.spheres(given(Float32Array.from({ length: FRAMES * 3 }, (_, at) => 5 + 0.1 * Math.floor(at / 3)), how), { radius: 0.2 });
      const text = { id: 'text', primitive: 'labels', entries: [{ at: { element: 'spheres', point: 0 }, text: 'Followed' }], size: 34, leader: false, style: { color: '#c2255c' } };
      return { ...rest, time: { ...time, data: { primitives: [...time.data.primitives, text] } } };
    },
    colours: (_, how) => shapes.atomColors(given(new Float32Array(FRAMES * window.sites).fill(1), how), { palette: [{ value: 1, color: '#c2255c', label: 'held' }] }),
  };
  /** The surface that stands beside the atom of a lane, on its frame. */
  layers.lane = (_, how) => {
    const shape = [48, 24, 24], size = shape[0] * shape[1] * shape[2], values = new Float32Array(LANE * size);
    for (let frame = 0, at = 0; frame < LANE; frame += 1) for (let x = 0; x < 48; x += 1) for (let y = 0; y < 24; y += 1) for (let z = 0; z < 24; z += 1, at += 1)
      values[at] = Math.exp(-((x - frame - 6) ** 2 + (y - 17) ** 2 + (z - 11.5) ** 2) / 8);
    const read = !how?.read ? { frames: values } : async (frame) => {
      if (how.wait) await new Promise((done) => setTimeout(done, how.wait));
      return values.slice(frame * size, (frame + 1) * size);
    };
    return shapes.field(read, { shape, level: 0.5, color: '#c2255c', opacity: 1, periodicity: 'cell' });
  };
  const grid = (shape, make = Float32Array) => {
    const values = new make(shape[0] * shape[1] * shape[2]);
    let at = 0;
    for (let x = 0; x < shape[0]; x += 1) for (let y = 0; y < shape[1]; y += 1) for (let z = 0; z < shape[2]; z += 1, at += 1)
      values[at] = Math.exp(-25 * [(x + 0.5) / shape[0] - 0.3, (y + 0.5) / shape[1] - 0.5, (z + 0.5) / shape[2] - 0.45].reduce((sum, part) => sum + part ** 2, 0));
    return values;
  };
  const cloud = (count, step = 1) => Float32Array.from({ length: 3 * count }, (_, at) => 6 + 5 * Math.sin(at * 1.7 + (at % 3)) * step);
  const path = (count) => Float32Array.from({ length: 3 * count }, (_, at) => { const point = Math.floor(at / 3), turn = 12 * point / count; return 6 + [4 * Math.cos(turn), 4 * Math.sin(turn), 8 * point / count - 4][at % 3]; });
  const sheet = (side) => ({ vertices: Float32Array.from({ length: 3 * side * side }, (_, at) => { const point = Math.floor(at / 3), x = point % side, y = Math.floor(point / side); return [2 + 8 * x / (side - 1), 2 + 8 * y / (side - 1), 6 + Math.sin(x + y)][at % 3]; }),
    triangles: Uint32Array.from({ length: 6 * (side - 1) ** 2 }, (_, at) => { const square = Math.floor(at / 6), first = Math.floor(square / (side - 1)) * side + square % (side - 1); return first + [0, 1, side, 1, side + 1, side][at % 6]; }) });
  const crimson = { color: '#c2255c' }, whole = { shape: [18, 18, 18], level: 0.4, ...crimson, opacity: 0.6 }, held = (count) => Float32Array.from({ length: count }, (_, at) => at % 5), ramp = { map: ['#c2255c', '#e64980'], range: [0, 4] };
  const held3 = { palette: [0, 1, 2, 3, 4].map((value) => ({ value, color: '#c2255c', label: String(value) })) };
  /** One layer in the sizes and settings it may be set again with. */
  const variants = {
    field: { 'of 18': () => shapes.field(grid([18, 18, 18]), whole), 'of 30': () => shapes.field(grid([30, 30, 30]), { ...whole, shape: [30, 30, 30] }), 'of 10': () => shapes.field(grid([10, 10, 10]), { ...whole, shape: [10, 10, 10] }),
      'of unequal sides': () => shapes.field(grid([12, 20, 30]), { ...whole, shape: [12, 20, 30] }), 'of the same count, turned': () => shapes.field(grid([30, 20, 12]), { ...whole, shape: [30, 20, 12] }),
      opaque: () => shapes.field(grid([18, 18, 18]), { ...whole, opacity: 1 }), 'in doubles': () => shapes.field(grid([24, 24, 24], Float64Array), { ...whole, shape: [24, 24, 24] }),
      'a frame each': () => shapes.field({ frames: moving() }, whole), 'in the home cell': () => shapes.field(grid([18, 18, 18]), { ...whole, periodicity: 'none', level: 0.7 }) },
    colours: { 'every atom': () => shapes.atomColors(new Float32Array(window.sites).fill(1), held3), 'five atoms': () => shapes.atomColors(held(5), { ...held3, sites: Uint32Array.from([0, 3, 4, 7, 9]) }),
      'on a map': () => shapes.atomColors(held(window.sites), ramp), 'a frame each': () => shapes.atomColors({ frames: held(FRAMES * window.sites) }, ramp), 'in doubles': () => shapes.atomColors(Float64Array.from(held(window.sites)), held3) },
    meshes: { small: () => shapes.mesh(sheet(3).vertices, sheet(3).triangles, crimson), large: () => shapes.mesh(sheet(20).vertices, sheet(20).triangles, crimson), 'seen through': () => shapes.mesh(sheet(8).vertices, sheet(8).triangles, { ...crimson, opacity: 0.4 }),
      'by value': () => shapes.mesh(sheet(8).vertices, sheet(8).triangles, { values: held(64), ...ramp }), 'a frame each': () => shapes.mesh({ frames: Float32Array.from({ length: FRAMES }, () => 0).reduce((all, _, frame) => { all.set(sheet(5).vertices.map((v) => v + 0.1 * frame), 75 * frame); return all; }, new Float32Array(FRAMES * 75)) }, sheet(5).triangles, crimson) },
    tubes: { short: () => shapes.tube(path(6), { radius: 0.3, ...crimson }), long: () => shapes.tube(path(300), { radius: 0.2, ...crimson }), 'of paths': () => shapes.tube(path(40), { radius: 0.2, paths: Uint32Array.from([0, 10, 25]), ...crimson }),
      'seen through': () => shapes.tube(path(30), { radius: 0.4, ...crimson, opacity: 0.4 }), 'by value': () => shapes.tube(path(40), { radius: 0.3, values: held(40), ...ramp }), windowed: () => shapes.tube(path(40), { radius: 0.3, frames: Float32Array.from({ length: 40 }, (_, at) => at * (FRAMES - 1) / 39), before: 3, after: 1, ...crimson }) },
    labels: { one: () => shapes.labels([[4, 4, 4]], ['one'], { size: 24, ...crimson }), four: () => shapes.labels([[2, 2, 4], [8, 2, 4], [2, 8, 4], [8, 8, 4]], ['a', 'bb', 'ccc', 'dddd'], { size: 30, ...crimson }), 'other words': () => shapes.labels([[4, 4, 4]], ['another'], { size: 40, ...crimson }) },
    spheres: { few: () => shapes.spheres(cloud(3), { radius: 0.8, ...crimson }), many: () => shapes.spheres(cloud(200), { radius: 0.3, ...crimson }), 'of their own sizes': () => shapes.spheres(cloud(20), { radius: held(20).map((v) => 0.2 + 0.1 * v), ...crimson }), 'seen through': () => shapes.spheres(cloud(20), { radius: 0.8, ...crimson, opacity: 0.5 }) },
    arrows: { few: () => shapes.arrows(cloud(3), cloud(3, 0.4), { radius: 0.2, ...crimson }), many: () => shapes.arrows(cloud(60), cloud(60, 0.4), { radius: 0.1, ...crimson }), 'as lines': () => shapes.lines(path(60), { width: 0.2, ...crimson }), 'as a ribbon': () => shapes.ribbon(path(20), Array.from({ length: 20 }, () => [0, 0, 1]), crimson), 'as a surface': () => shapes.field(grid([18, 18, 18]), whole) },
  };
  window.variants = (of) => Object.keys(variants[of]);
  window.again = async (handle, of, name) => { await handle.layers.set('kept', variants[of][name]()); };
  window.viewers = [];
  window.sites = cells[0].sites.length;
  const runtimes = [], { of } = usePlayback;
  usePlayback.of = (runtime) => { if (!runtimes.includes(runtime)) runtimes.push(runtime); return of(runtime); };
  window.play = (which, fps) => { const store = of(runtimes[which]); if (fps) store.setState({ fps }); if (store.getState().playing !== Boolean(fps)) togglePlay(runtimes[which]); };
  window.open = async ({ style, layer, opacity, autoplay, full, changing, docs, first = 0 }, count) => {
    if (full) setHtmlBoot({ __CAVITAS_REGION_FULL__: true });
    for (let at = 0; at < count; at += 1) {
      const host = document.createElement('div');
      host.className = 'host';
      host.style.cssText = 'position:relative;width:480px;height:360px';
      document.body.append(host);
      const run = docs ? { densities, laneCells }[docs] : changing ? cells : null, frames = run && { frames: run.length, scene: async (frame) => structuredClone(run[(first + frame) % run.length]) };
      const drawn = structuredClone(run ? run[first] : layer === 'lane' ? lane : scene);
      if (autoplay) Object.assign(drawn.frames, { autoplay: true, mode: 'once' });
      const handle = mount(host, drawn, { ...(frames ? { run: frames } : {}), settings: { panelOpen: false, showChrome: false, showPanelToggle: false, transition: 'cut', showTitle: false, ...style, axes: { ...scene.style.axes, show: false, labels: 'abc', anchor: 'picture', corner: 'bottom-left', point: [0, 0, 0], size: 0.12, unit: 'view', margin: 12, ink: 'none' } } });
      window.viewers.push(handle);
      await handle.ready;
    }
    for (const handle of window.viewers) { if (layer) await window.put(handle, layer, opacity); await handle.automation().settled(); }
  };
  window.put = async (handle, layer, opacity, how) => {
    await handle.layers.set('kept', layers[layer](opacity, how));
    if (layer === 'text') await handle.layers.set('words', shapes.labels([[2, 3, 4], [7, 6, 3]], ['first', 'second'], { size: 18, color: '#c2255c' }));
  };
`);
  return input;
}
