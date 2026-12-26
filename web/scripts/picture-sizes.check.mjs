/**
 * What is sized in CSS pixels keeps its size against the structure in a picture (`spec/figure/picture.md`): a density
 * cloud's dots, a cavity region's outline, the cavities' badges and the scene's contour ink the same share of a picture of 2x or 4x the page's pixels, whether it
 * is denser (`density`), as a page on such a screen is drawn, enlarged (`scale`) or in tiles, with each renderer; and
 * WebGPU's contour, found from depth, inks what WebGL's widened copy does.
 *   node scripts/picture-sizes.check.mjs [folder]   (after pnpm build; writes the pictures into `folder`)
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { gpuLaunch, logAdapter } from './gpu-browser.mjs';

const root = resolve(import.meta.dirname, '../..'), folder = process.argv[2] && resolve(process.argv[2]);
if (folder) mkdirSync(folder, { recursive: true });
const bundle = readFileSync(process.env.BUNDLE ?? join(root, 'cavitas/studio/assets/cavitas-ui.html'), 'utf8');
const documents = JSON.parse(execFileSync(process.env.PYTHON ?? 'python', ['-W', 'ignore', '-c', `
import json
import numpy as np
from pymatgen.core import Lattice, Structure
import cavitas
quiet = {"panel_open": False, "show_chrome": False, "show_panel_toggle": False, "background_color": "#ffffff", "show_unit_cell": False, "camera_angles": (20, 30, 0)}
cell = np.eye(3) * 10
at = np.stack(np.meshgrid(*[np.arange(24) / 24] * 3, indexing="ij"), -1)
density = cavitas.Density(np.exp(-np.sum(((at - 0.5) @ cell) ** 2, -1) / 4.5), cell=cell)
cloud = cavitas.View(Structure(Lattice(cell), ["He"], [[0.95] * 3]), cavities=[], volume=density, volume_mode="cloud", volume_style={"density": 4000}, volume_color="#000000", **quiet)
regions = cavitas.View("sample_data/Al_0co2-1.cif", show_cavities=True, label_cavities=False, cavity_mode="regions", region_outline_color="#ff00ff", region_outline_width=2, **quiet)
badges = cavitas.View("sample_data/Al_0co2-1.cif", show_cavities=True, **quiet)
contour = cavitas.View("sample_data/Al_0co2-1.cif", show_outline=True, camera_zoom=6, **quiet)
print(json.dumps({"cloud": cloud.document, "regions": regions.document, "badges": badges.document, "contour": contour.document}))
`], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }).trim().split('\n').at(-1));

/** The setting that draws a scene's marks, where they are found by what the picture loses without them. */
const switches = { badges: 'labelCavities', contour: 'showOutline' };
/** The share of a picture its marks ink: a cloud's darkness, an outline's magenta, else the pixels `without` draws otherwise. */
const inked = async (url, kind, without) => {
  const read = async (from) => {
    const image = await createImageBitmap(await (await fetch(from)).blob()), context = new OffscreenCanvas(image.width, image.height).getContext('2d');
    context.drawImage(image, 0, 0);
    return { width: image.width, data: context.getImageData(0, 0, image.width, image.height).data };
  };
  const { width, data } = await read(url), bare = without && (await read(without)).data;
  let ink = 0;
  for (let at = 0; at < data.length; at += 4) {
    ink += bare ? Number([0, 1, 2].some((channel) => Math.abs(data[at + channel] - bare[at + channel]) > 40))
      : kind === 'cloud' ? (255 - data[at + 1]) / 255 : Number(data[at] > 200 && data[at + 1] < 90 && data[at + 2] > 200);
  }
  return { width, share: 4 * ink / data.length };
};

const ways = (times) => [{ scale: 1, density: times }, { scale: times, density: 1 }, { scale: times, density: 1, tileSize: 256 }, { scale: 1, density: times, tileSize: 256 }];
let html = '';
const server = createServer((_, response) => response.writeHead(200, { 'Content-Type': 'text/html' }).end(html));
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
const browser = await chromium.launch(gpuLaunch()), failures = [], drawnByWebGl = {};
try {
  for (const [kind, document] of Object.entries(documents).filter(([kind]) => !process.env.KINDS || process.env.KINDS.split(",").includes(kind))) for (const backend of kind === 'cloud' ? ['webgl'] : ['webgl', 'webgpu']) {
    html = bundle.replace('<head>', `<head><script>Object.assign(window,${JSON.stringify({ __CAVITAS_SCENE__: document, __CAVITAS_RENDERER__: backend }).replace(/</g, '\\u003c')});</script>`);
    const page = await browser.newPage({ viewport: { width: 480, height: 400 } });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.cavitas?.renderer?.());
    await logAdapter(page);
    let reference;
    await page.evaluate(async () => { await window.cavitas.ready(); await window.cavitas.settled(); });
    for (const times of [2, 4]) for (const options of ways(times)) {
      const take = () => page.evaluate((options) => window.cavitas.capture({ crop: false, margin: 0, transparent: false, part: 'scene', ...options }), options);
      const show = (on) => page.evaluate(async ([name, on]) => { window.cavitas.setSettings({ [name]: on }); await window.cavitas.settled(); }, [switches[kind], on]);
      const url = await take();
      let without = null;
      if (switches[kind]) { await show(false); without = await take(); await show(true); }
      const { width, share } = await page.evaluate(([source, ...given]) => new Function(`return (${source})`)()(...given), [inked.toString(), url, kind, without]);
      if (options.density === times && !options.tileSize) reference = share;
      const kept = share / reference;
      console.log(JSON.stringify({ kind, backend, ...options, share: +share.toFixed(5), kept: +kept.toFixed(3) }));
      if (folder) writeFileSync(join(folder, `${kind}-${backend}-${Object.values(options).join('-')}.png`), Buffer.from(url.split(',')[1], 'base64'));
      if (kind === 'contour' && backend === 'webgl') drawnByWebGl[JSON.stringify(options)] = share;
      const other = drawnByWebGl[JSON.stringify(options)];
      if (kind === 'contour' && Math.abs(share / other - 1) > 0.12) failures.push(`the contour with ${backend} at ${JSON.stringify(options)} inks ${(share / other).toFixed(2)} of what WebGL's does`);
      if (width !== 480 * times || !(share > 0.001) || Math.abs(kept - 1) > 0.01) failures.push(`${kind} with ${backend} at ${JSON.stringify(options)}: ${width} px wide, its marks at ${kept.toFixed(2)} of their share`);
    }
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
assert.deepEqual(failures, []);
