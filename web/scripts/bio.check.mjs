/**
 * Bio in a browser, in both renderers, on pages Python writes from the entries of `tests/data/bio` (`spec/figure/bio.md`):
 *
 * - a protein opens as a ribbon, a nucleic acid as a cord with its bases, and what lies under the pointer is named;
 * - the ribbon at a frame of a run is the ribbon of those atoms, and both renderers draw the same picture;
 * - `covering` names the stretches of the ribbon seen before an ion, and none of the atoms the ribbon stands for;
 * - Bio stands beside the other ways of drawing atoms, puts them back when another is chosen, and is remembered;
 * - a round ribbon through points on a circle is that circle's tube, whichever way its guides point, and a cut closes it;
 * - a crystal has nothing of it.
 *   node scripts/bio.check.mjs [webgl|webgpu]      PYTHON=<python>  OUT=<folder for pictures>
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { gpuLaunch } from './gpu-browser.mjs';

const root = resolve(import.meta.dirname, '../..'), work = mkdtempSync(join(tmpdir(), 'cavitas-bio-'));
const backends = process.argv[2] ? [process.argv[2]] : ['webgl', 'webgpu'];
if (process.env.OUT) mkdirSync(process.env.OUT, { recursive: true });

execFileSync(process.env.PYTHON ?? 'python', ['-c', `
import sys, warnings
import numpy as np
import cavitas
from cavitas import shapes
from cavitas.residues import read_biomolecule
warnings.simplefilter("ignore")
root, work = sys.argv[1:]
data, quiet = root + "/tests/data/bio/", dict(show_chrome=False, axes={"show": False}, fog=0, panel_open=False)
for entry in ("1crn", "1bna"):
    cavitas.View(data + entry + ".pdb").export(f"{work}/{entry}.html")
# A page a browser remembers a structure's choices in, which an exported one does not.
open(work + "/2ptn.html", "w").write(cavitas.View(data + "2ptn.pdb").page_html())
structure, frames = read_biomolecule(data + "1l2y.pdb")
cavitas.View(cavitas.Trajectory(structure, frames), **quiet).export(work + "/run.html")
cavitas.View(cavitas.Trajectory(structure, frames[[0, 2]]), **quiet).export(work + "/last.html")
crystal = root + "/sample_data/Al_0co2-1.cif"
cavitas.View(crystal, cavities=()).export(work + "/crystal.html")
def circle(count, radius=4.0):
    turn = np.arange(count + 1) * 2 * np.pi / count
    return 6 + np.stack([radius * np.cos(turn), radius * np.sin(turn), 0 * turn], axis=1)
points, up = circle(12), np.array([0, 0, 1.0])
sides = np.where(np.arange(13) % 2, 1, -1)[:, None]
hidden = dict(cavities=(), atom_scale=0, stick_radius=0, show_unit_cell=False, show_periodic_context=False, **quiet)
for name, layer in {
    "tube": shapes.tube(circle(720), radius=0.4, color="#4477aa"), "round": shapes.ribbon(points, points + up, width=0.8, thickness=0.8, color="#4477aa"),
    "band": shapes.ribbon(points, points + up, width=2, color="#4477aa", square=np.ones(13)), "turned": shapes.ribbon(points, points + up * sides, width=2, color="#4477aa", square=np.ones(13)),
}.items():
    cavitas.View(crystal, layers={"shape": layer}, camera_angles=(35, 20, 0), **hidden).export(f"{work}/{name}.html")
`, root, work], { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] });

const server = createServer((request, response) => { response.writeHead(200, { 'content-type': 'text/html' }).end(readFileSync(join(work, request.url.slice(1)))); });
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
const browser = await chromium.launch(gpuLaunch());
const failures = [];
const check = (backend, what, held, said = {}) => { console.log(JSON.stringify({ backend, what, held, ...said })); if (!held) failures.push(`${backend}: ${what} ${JSON.stringify(said)}`); };

async function open(name, backend, context) {
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.addInitScript((renderer) => { window.__CAVITAS_RENDERER__ = renderer; }, backend);
  await page.goto(`http://127.0.0.1:${server.address().port}/${name}.html`);
  await page.waitForFunction(() => window.cavitas?.settled);
  await page.evaluate(() => cavitas.settled());
  await page.waitForFunction((renderer) => cavitas.renderedBy().backend === renderer, backend, { timeout: 60_000 });
  await page.evaluate(() => { cavitas.setPanel(false); return cavitas.settled(); });
  return { page, errors };
}
/** What stands under a grid of points of the canvas. */
const seen = (page) => page.evaluate(async () => {
  const found = [];
  for (let x = 90; x < 900; x += 24) for (let y = 90; y < 690; y += 24) { const hit = await cavitas.hit(x, y); if (hit) found.push({ x, y, ...hit }); }
  return found;
});
const picture = (page) => page.evaluate(async () => {
  await cavitas.settled();
  const image = await createImageBitmap(await (await fetch(await cavitas.capture({ scale: 1, crop: false, margin: 0, density: 1 }))).blob());
  const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
  context.drawImage(image, 0, 0);
  return Array.from(context.getImageData(0, 0, image.width, image.height).data);
});
/** How many pixels of a part of the screen are neither white nor grey. */
async function colours(page, clip) {
  const png = (await page.screenshot({ clip })).toString('base64');
  return page.evaluate(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob()), context = new OffscreenCanvas(image.width, image.height).getContext('2d');
    context.drawImage(image, 0, 0);
    const { data: levels } = context.getImageData(0, 0, image.width, image.height);
    let found = 0;
    for (let at = 0; at < levels.length; at += 4) if (Math.max(levels[at], levels[at + 1], levels[at + 2]) - Math.min(levels[at], levels[at + 1], levels[at + 2]) > 40) found += 1;
    return found;
  }, png);
}
/** Pixels more than `by` levels apart in any colour, and those that are not the ground. */
function apart(one, other, by) {
  let off = 0, drawn = 0;
  for (let at = 0; at < one.length; at += 4) {
    if (one[at + 3] > 0 && one[at] < 250) drawn += 1;
    if ([0, 1, 2].some((level) => Math.abs(one[at + level] - other[at + level]) > by)) off += 1;
  }
  return { off, drawn };
}
/** Pixels of one picture that are none of the levels, to `by`, between those about the same place in the other: an edge smoothed another way is not a difference. */
function strays(one, other, by, width) {
  let off = 0;
  for (let at = 0; at < one.length; at += 4) for (let level = 0; level < 3; level += 1) {
    let low = 255, high = 0;
    for (const row of [-width, 0, width]) for (const step of [-1, 0, 1]) { const near = other[at + 4 * (row + step) + level]; if (near < low) low = near; if (near > high) high = near; }
    if (one[at + level] < low - by || one[at + level] > high + by) { off += 1; break; }
  }
  return off;
}
const kinds = (hits) => [...new Set(hits.map((hit) => (hit.kind === 'atom' ? 'atom' : hit.shape)))].sort();

try {
  const pictures = {};
  for (const backend of backends) {
    const context = await browser.newContext({ viewport: { width: 1000, height: 750 } });
    const shot = async (page, name) => { if (process.env.OUT) await page.screenshot({ path: join(process.env.OUT, `${name}-${backend}.png`) }); };

    const crambin = await open('1crn', backend, context), ribbon = await seen(crambin.page);
    check(backend, 'a protein opens as a ribbon alone', kinds(ribbon).join() === 'ribbon' && new Set(ribbon.map(({ number }) => number)).size > 30, { hits: ribbon.length, kinds: kinds(ribbon) });
    const target = ribbon.find(({ number }) => number === 12) ?? ribbon[0];
    await crambin.page.mouse.move(target.x + 1, target.y);
    await crambin.page.mouse.move(target.x, target.y);
    const named = await crambin.page.waitForFunction((own) => cavitas.shownText().some(({ text }) => text.endsWith(own)), ` ${target.number + 1} · A`, { timeout: 10_000 }).then(() => true, () => false);
    check(backend, 'the residue under the pointer is named', named, { number: target.number });
    await shot(crambin.page, '1crn');
    pictures[`1crn ${backend}`] = await picture(crambin.page);

    // The plane through the middle of the chain, facing the camera: what it opens is closed where it stands.
    const said = [];
    crambin.page.on('console', (message) => { if (message.type() === 'warning' && /INVALID/.test(message.text())) said.push(message.text()); });
    await crambin.page.evaluate(() => cavitas.setSettings({ cut: { hkl: [0, 0, 1], distance: 0 } }));
    await crambin.page.evaluate(() => cavitas.settled());
    const plane = await crambin.page.evaluate(() => cavitas.cutPlane()), cut = await seen(crambin.page);
    const past = cut.map(({ point }) => point.reduce((sum, value, axis) => sum + (value - plane.point[axis]) * plane.normal[axis], 0));
    check(backend, 'a cut leaves nothing past it and closes what it opens', cut.length > 0 && Math.max(...past) < 1e-2 && past.some((away) => Math.abs(away) < 1e-2),
      { hits: cut.length, farthest: Math.max(...past), closed: past.filter((away) => Math.abs(away) < 1e-2).length });
    // Past every atom's middle: what is left of the ribbon still stands where its atoms are.
    await crambin.page.evaluate(() => cavitas.setSettings({ cut: { hkl: [0, 0, 1], distance: -40 } }));
    await crambin.page.evaluate(() => cavitas.settled());
    await crambin.page.waitForTimeout(500);
    check(backend, 'a cut that leaves no atom reads nothing that was let go', said.length === 0, { said: said.length });
    assert.deepEqual(crambin.errors, []);
    await crambin.page.close();

    const trypsin = await open('2ptn', backend, context), before = await seen(trypsin.page);
    const ion = await trypsin.page.evaluate(() => { const { x, y } = cavitas.renderer().project([-10.276, 4.363, 36.93]); return cavitas.hit(x, y); });
    check(backend, 'the ion is drawn beside the ribbon, and no water', kinds(before).join() === 'ribbon' && ion?.kind === 'atom' && ion.site === 1629, { kinds: kinds(before), ion });
    const covers = await trypsin.page.evaluate(async (site) => {
      const views = [];
      for (let turn = 0; turn < 12; turn += 1) {
        cavitas.setCamera({ angles: [40 * (turn % 3), 30 * turn, 0] });
        await cavitas.settled();
        const { covering, target } = cavitas.covering(site), told = new Set(covering.map(({ layer, number }) => `${layer} ${number}`)), { x, y } = cavitas.renderer().project([-10.276, 4.363, 36.93]);
        let over = 0, seen = 0, missed = 0;
        for (let across = -8; across <= 8; across += 2) for (let down = -8; down <= 8; down += 2) {
          const hit = across ** 2 + down ** 2 <= 64 && await cavitas.hit(x + across, y + down);
          if (!hit || (hit.kind === 'atom' && hit.site !== site)) continue;
          over += 1;
          if (hit.kind !== 'piece') continue;
          seen += 1;
          if (!told.has(`${hit.layer} ${hit.number}`)) missed += 1;
        }
        const front = covering.reduce((sum, { front_pixels }) => sum + front_pixels, 0) / target.pixels;
        views.push({ over, seen, missed, front, kinds: [...new Set(covering.map(({ kind }) => kind))].join(), sited: covering.every(({ site: named }) => Number.isInteger(named)) });
      }
      cavitas.setCamera({ angles: [0, 0, 0] });
      return views;
    }, 1629);
    const covered = covers.filter(({ seen }) => seen);
    check(backend, 'what covers the ion is the ribbon seen before it, and no atom Bio put away', covered.length > 1 && covers.every(({ missed, kinds, sited }) => !missed && sited && (!kinds || kinds === 'piece'))
      && covered.every(({ front, seen, over }) => Math.abs(front - seen / over) < 0.25), { covers: covers.map(({ over, seen, missed, front, kinds }) => `${seen}/${over} ${missed} ${front.toFixed(2)} ${kinds}`) });
    await trypsin.page.evaluate(() => cavitas.settled());
    await trypsin.page.evaluate(() => cavitas.setPanel(true, 'structure'));
    await trypsin.page.getByText('Atoms and bonds').first().click();
    const choices = trypsin.page.locator('[data-python="atom-drawing"]').first();
    check(backend, 'Bio stands beside the four ways of drawing atoms', (await choices.innerText()).split(/\s+/).join() === 'Covalent,Whole,Ball,Stick,Bio');
    await shot(trypsin.page, 'panel');
    await choices.getByText('Ball', { exact: true }).click();
    await trypsin.page.evaluate(() => cavitas.settled());
    await trypsin.page.waitForTimeout(600);
    check(backend, 'another choice puts every atom back', kinds(await seen(trypsin.page)).join() === 'atom');
    await trypsin.page.close();
    const again = await open('2ptn', backend, context);
    check(backend, 'the choice is remembered with the structure', kinds(await seen(again.page)).join() === 'atom');
    assert.deepEqual([...trypsin.errors, ...again.errors], []);
    await again.page.close();

    const dna = await open('1bna', backend, context), bases = await seen(dna.page);
    check(backend, 'a nucleic acid is a cord with its bases', kinds(bases).join() === 'lines,mesh,ribbon', { kinds: kinds(bases) });
    await shot(dna.page, '1bna');
    const words = await colours(dna.page, { x: 90, y: 690, width: 160, height: 60 });
    check(backend, 'the key of its two chains is seen on the screen', words > 40, { words });
    await dna.page.close();

    const run = await open('run', backend, context), last = await open('last', backend, context);
    const first = await picture(run.page);
    await run.page.evaluate(() => cavitas.setFrame(2));
    await last.page.evaluate(() => cavitas.setFrame(1));
    const [moved, own] = [await picture(run.page), await picture(last.page)], still = apart(moved, own, 2), travelled = apart(first, moved, 2);
    check(backend, 'the ribbon of a frame is that of its atoms', still.off === 0 && travelled.off > 1000, { off: still.off, movedBy: travelled.off });
    await run.page.close();
    await last.page.close();

    const shapes = {};
    for (const name of ['tube', 'round', 'band', 'turned']) {
      const { page, errors } = await open(name, backend, context);
      shapes[name] = await picture(page);
      await shot(page, name);
      assert.deepEqual(errors, []);
      await page.close();
    }
    const circle = { ...apart(shapes.tube, shapes.round, 24), strays: strays(shapes.round, shapes.tube, 8, 1000) }, turned = apart(shapes.band, shapes.turned, 2);
    check(backend, 'a round ribbon through twelve points of a circle is its tube', circle.drawn > 2000 && circle.off < circle.drawn * 0.04 && circle.strays < circle.drawn * 0.002, circle);
    check(backend, 'a guide and its opposite draw one ribbon', turned.drawn > 2000 && turned.off < turned.drawn * 0.001, turned);

    const crystal = await open('crystal', backend, context);
    await crystal.page.evaluate(() => cavitas.setPanel(true, 'home'));
    check(backend, 'a crystal has nothing of it', await crystal.page.getByText('Bio', { exact: true }).count() === 0);
    await crystal.page.evaluate(() => cavitas.setPanel(true, 'structure'));
    check(backend, 'nor among the ways of drawing its atoms', await crystal.page.getByText('Bio', { exact: true }).count() === 0);
    await context.close();
  }
  if (backends.length === 2) {
    const [first, second] = [pictures['1crn webgl'], pictures['1crn webgpu']], between = { ...apart(first, second, 8), strays: strays(first, second, 4, 1000) };
    // What is left lies on the outlines, whose few samples a pixel stand elsewhere in each.
    check('both', 'the two renderers draw one picture', between.strays < between.drawn * 0.001, between);
  }
} finally {
  await browser.close();
  server.close();
  rmSync(work, { recursive: true, force: true });
}
if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
console.log('proteins and nucleic acids are drawn, moved, cut, named and remembered');
