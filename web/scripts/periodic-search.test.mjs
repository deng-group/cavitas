/** Seven-frame C2H2 band with automatic cavity searches and a 1200 ms morph.
 * Usage: node scripts/periodic-search.test.mjs [served-band-url]
 */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { TURNING_BAND, pythonServed } from "./python-pages.mjs";

const url = process.argv[2] ?? (await pythonServed("periodic-search", `${TURNING_BAND}
view = as_documents(band(), find_cavities_on_open=True, transition_duration=1200)
view.serve()
serving(url=view.url)
`)).url;
const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [], answers = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("response", async response => {
    const document = response.url().endsWith("/compute") ? (await response.json()).end?.values?.document : undefined;
    if (document) answers.push({ ok: true, document });
  });
  await page.goto(url);
  await page.waitForFunction(() => window.cavitas?.points().length > 0);
  await page.waitForTimeout(1800);
  const initial = await page.evaluate(() => ({
    documents: structuredClone(window.__CAVITAS_SELECTION__.documents),
    points: window.cavitas.points(), camera: window.cavitas.renderer().getView(),
  }));
  assert.equal(initial.documents.length, 7);
  for (let index = 1; index < 7; index++) {
    const before = await page.evaluate(() => window.cavitas.points());
    await page.evaluate(index => {
      window.searchSamples = [];
      const began = performance.now();
      const sample = () => {
        const elapsed = performance.now() - began;
        window.searchSamples.push({ elapsed, points: window.cavitas.points().map(p => [...p]) });
        if (elapsed < 1550) requestAnimationFrame(sample);
      };
      window.cavitas.setMember(index);
      requestAnimationFrame(sample);
    }, index);
    await page.waitForTimeout(1850);
    const { after, samples, camera } = await page.evaluate(() => ({
      after: window.cavitas.points(), samples: window.searchSamples,
      camera: window.cavitas.renderer().getView(),
    }));
    assert.equal(after.length, initial.points.length);
    assert.deepEqual(camera, initial.camera);
    const late = samples.filter(s => s.elapsed > 700 && s.elapsed < 1150);
    assert.ok(late.some(s => s.points.some((p, i) => distance(p, after[i]) > .02)),
      `frame ${index}: search must not cut the animation short`);
    const guest = initial.documents[index].guestIndices.map(site => {
      const xyz = initial.documents[index].sites[site].cartesian;
      return after.findIndex(p => distance(p, xyz) < 1e-5);
    });
    assert.equal(guest.length, 4);
    assert.ok(guest.every(i => i >= 0), "every primary guest atom remains displayed");
    if (index <= 3) {
      const turn = initial.documents[index].periodicContext.incoming.turns[0];
      const angle = 2 * Math.acos(Math.min(1, Math.abs(turn.quaternion[0]))) * 180 / Math.PI;
      assert.ok(Math.abs(angle - 30) < 1, `frame ${index}: take the 30 degree turn`);
    }
    for (const sample of samples) {
      assert.equal(sample.points.length, after.length);
      for (let a = 0; a < guest.length; a++) for (let b = a + 1; b < guest.length; b++) {
        const i = guest[a], j = guest[b];
        const lo = Math.min(distance(before[i], before[j]), distance(after[i], after[j]));
        const hi = Math.max(distance(before[i], before[j]), distance(after[i], after[j]));
        const measured = distance(sample.points[i], sample.points[j]);
        assert.ok(measured >= lo - .02 && measured <= hi + .02,
          `frame ${index}: search must preserve the rotating molecule's shape`);
      }
    }
  }
  assert.equal(answers.length, 7, "all seven scenes must actually be searched");
  for (const answer of answers) {
    assert.ok(answer.ok);
    const doc = answer.document;
    const original = initial.documents[doc.selectionIndex];
    assert.deepEqual(doc.periodicContext, original.periodicContext);
    assert.deepEqual(doc.sites, original.sites);
  }
  assert.deepEqual(errors, []);
  console.log("PASS seven cavity searches preserve continuous morphs, molecular shape, periodic copies and camera");
} finally {
  await browser.close();
}
