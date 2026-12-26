/** Browser regression for asynchronous cavity results, using a served frame band.
 * The transport returns controlled cavity changes over the real structures. The morph is the longest there is, so that an
 * answer meant to land inside it does while the machine is busy with other suites.
 * Usage: node scripts/cavity-continuity.test.mjs [served-band-url]
 */
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { TURNING_BAND, pythonServed } from "./python-pages.mjs";
const url = process.argv[2] ?? (await pythonServed('continuity', `${TURNING_BAND}
view = as_documents(band(), find_cavities_on_open=True, show_cavities=True, transition_duration=2000)
view.serve()
serving(url=view.url)
`)).url;
const browser = await chromium.launch({ args: ['--use-gl=angle', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const answers = [];
  await page.route('**/compute', async route => {
    const response = await route.fetch();
    const told = await response.json(), answer = told.end?.values;
    if (!answer?.document) return route.fulfill({ response, json: told });
    const index = answer.document.selectionIndex;
    const rows = index === 2 ? [['E1', 3.2], ['E2', 3.6], ['D1', 8.2]]
      : index === 1 ? [['B1', 3.4], ['D1', 8.1]] : [['A1', 3], ['C1', 8]];
    answer.document.grouping = null;
    answer.document.cavities = rows.map(([label, x], at) => ({
      label, index: at, group: label[0], family: at, sizeGroup: 0, radius: 2,
      diameter: 4, cartesian: [x, 5, 5], fractional: [.2, .3, .4],
      planeOffset: [0, 0, 0], boundaryImages: [], color: '#00aaff', occupied: false,
    }));
    await new Promise(resolve => setTimeout(resolve, index === 2 ? 2600 : 450));
    await route.fulfill({ response, json: told });
    answers.push(index);
  });
  await page.goto(url);
  await page.waitForFunction(() => window.cavitas?.markers().A1);
  await page.waitForTimeout(2200);
  await page.evaluate(() => {
    window.readDrawing = () => {
      const renderer = window.cavitas.renderer();
      const atoms = renderer.subject.children.find(root => root.children.some(mesh =>
        mesh.userData?.batch && mesh.material?.uniforms?.useSites.value === 1));
      const markers = [];
      // Every cavity is rows of one mesh per style: each cavity's first row
      // of each style, read where the batch last wrote it.
      renderer.subject.traverse(mesh => {
        if (!mesh.userData?.owners || !mesh.material.colorWrite) return;
        const texels = mesh.material.uniforms.instanceRows.value.image.data;
        const seen = new Set();
        mesh.userData.owners.forEach((owner, row) => {
          if (seen.has(owner)) return;
          seen.add(owner);
          markers.push({ x: texels[row * 12 + 1], alpha: texels[row * 12 + 8] * mesh.material.uniforms.groupOpacity.value });
        });
      });
      return { atoms: atoms.uuid, markers, shifts: window.cavitas.markers(),
        points: window.cavitas.points().map(point => [...point]), camera: renderer.getView() };
    };
    window.startSamples = index => {
      window.samples = [];
      const start = performance.now();
      window.cavitas.setMember(index);
      const read = () => {
        window.samples.push({ time: performance.now() - start, ...window.readDrawing() });
        if (performance.now() - start < 4200) requestAnimationFrame(read);
      };
      requestAnimationFrame(read);
    };
  });
  const initial = await page.evaluate(() => window.readDrawing());
  await page.evaluate(() => window.startSamples(1));
  await page.waitForTimeout(4300);
  const samples = await page.evaluate(() => window.samples);
  const drawn = samples.filter(sample => sample.time > 100);
  assert.equal(new Set(drawn.map(sample => sample.atoms)).size, 1, 'search must preserve framework buffers');
  for (const sample of drawn) {
    assert.equal(sample.markers.length, initial.markers.length, 'pending search must keep visible cavities');
    assert.deepEqual(sample.markers.map(m => m.alpha), initial.markers.map(m => m.alpha), 'matched cavities never fade');
    assert.deepEqual(sample.camera, initial.camera);
  }
  assert.ok(drawn.some(s => s.markers.some(m => m.x > 3.01 && m.x < 3.39)), 'cavity moves continuously after late result');

  await page.evaluate(() => window.startSamples(2));
  await page.waitForTimeout(4300);
  const split = await page.evaluate(() => window.samples);
  assert.equal(new Set(split.filter(s => s.time > 100).map(s => s.atoms)).size, 1);
  assert.ok(split.filter(s => s.time > 2100 && s.time < 2500).every(s => s.markers.length === initial.markers.length), 'retain markers even when search outlasts atomic morph');
  assert.ok(split.some(s => s.markers.length > 6), 'split keeps departing parent during cross-fade');
  assert.deepEqual(errors, []);
  assert.deepEqual(answers.slice(0, 3), [0, 1, 2]);

  // A result for a member already left must be cached without replacing the
  // current member. Both requests finish; compare actual drawn coordinates.
  await page.evaluate(() => window.cavitas.setMember(3));
  await page.waitForTimeout(100);
  await page.evaluate(() => window.cavitas.setMember(4));
  await page.waitForTimeout(3600);
  const landed = await page.evaluate(() => ({ points: window.cavitas.points(),
    wanted: window.__CAVITAS_SELECTION__.documents[4].sites.map(site => site.cartesian),
    previous: window.__CAVITAS_SELECTION__.documents[3].cavities.length }));
  assert.ok(landed.previous > 0, 'old answer is still cached');
  for (const point of landed.wanted) assert.ok(landed.points.some(p => Math.hypot(...p.map((v, i) => v - point[i])) < 1e-5), 'old search must not return the view to its member');
  await home(page);
  await page.getByRole('navigation', { name: 'Panel sections' }).getByRole('button', { name: 'Scene', exact: true }).click();
  const transition = page.locator('button[aria-controls="scene.transition"]');
  if (await transition.getAttribute('aria-expanded') !== 'true') await transition.click();
  await page.getByRole('radio', { name: 'Swap the scene outright', exact: true }).click();
  await page.evaluate(() => window.startSamples(5));
  await page.waitForTimeout(4300);
  // From the first frame that has the new member's cavities, a second away at the most on a busy machine, none may be without them.
  const swapped = await page.evaluate(() => window.samples), whole = swapped.findIndex(s => s.time > 100 && s.markers.length === initial.markers.length);
  assert.ok(whole >= 0 && swapped[whole].time < 1000, 'the member swapped in shows its cavities within a second');
  const cut = swapped.slice(whole);
  assert.equal(new Set(cut.map(s => s.atoms)).size, 1, 'cut mode must also preserve buffers when search finishes');
  assert.ok(cut.every(s => s.markers.length === initial.markers.length), 'cut mode keeps the cavity layer while waiting');
  for (const sample of cut) assert.deepEqual(sample.markers.map(m => m.alpha), initial.markers.map(m => m.alpha));
  assert.deepEqual(errors, []);
  console.log('PASS cavity results preserve framework buffers; matched voids move without fading; splits fade; stale replies stay cached');
} finally { await browser.close(); }

/** The panel's sections are reached from its home screen; inside one, Home is the way back to it. */
async function home(context) {
  const button = context.locator(".panel-home:not(.invisible)");
  if (await button.count()) await button.click();
}
