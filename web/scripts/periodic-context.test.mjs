/** A seven-frame band, served as a selection and as a trajectory.
 * Usage: node scripts/periodic-context.test.mjs [selection-url] [trajectory-url]
 */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { TURNING_BAND, pythonServed } from "./python-pages.mjs";

const served = process.argv[3] ? { selection: process.argv[2], trajectory: process.argv[3] } : await pythonServed("periodic-context", `${TURNING_BAND}
selection = as_documents(band(), transition_duration=600)
selection.serve()
trajectory = cavitas.View(band(), cavities=(), chrome_on_hover=False)
trajectory.serve()
serving(selection=selection.url, trajectory=trajectory.url)
`);
const { selection: selectionUrl, trajectory: trajectoryUrl } = served;
const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const open = async url => {
    await page.goto(url);
    await page.waitForFunction(() => window.cavitas?.points().length > 0);
    await page.waitForTimeout(400);
  };
  const points = () => page.evaluate(() => window.cavitas.points().map(p => [...p]));
  await open(selectionUrl);
  const count = (await points()).length;
  const camera = await page.evaluate(() => window.cavitas.renderer().getView());
  for (const index of [1, 2, 3, 4, 5, 6, 5, 4, 0]) {
    await page.evaluate(i => window.cavitas.setMember(i), index);
    await page.waitForTimeout(850);
    assert.equal((await points()).length, count);
    assert.deepEqual(await page.evaluate(() => window.cavitas.renderer().getView()), camera);
  }
  await page.evaluate(() => window.cavitas.setMember(3));
  await page.waitForTimeout(850);
  const before = await points();
  await page.evaluate(() => window.cavitas.setMember(4));
  await page.waitForTimeout(220);
  const middle = await points();
  await page.waitForTimeout(650);
  const after = await points();
  const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
  const moving = middle.filter((p, i) => distance(p, before[i]) > .001 && distance(p, after[i]) > .001).length;
  assert.ok(moving > 0, "translation must interpolate, not cut to the destination");
  console.log(`PASS fixed ${count} instances, fixed camera, ${moving} interpolating instances`);

  await page.getByRole("navigation", { name: "Panel sections" }).getByRole("button", { name: "Structure", exact: true }).click();
  for (const id of ["structure.neighbours", "structure.periodic-context"]) {
    const fold = page.locator(`button[aria-controls="${id}"]`);
    if (await fold.getAttribute("aria-expanded") !== "true") await fold.click();
  }
  await page.getByRole("radio", { name: "Manual", exact: true }).click();
  await page.waitForTimeout(450);
  const padded = (await points()).length;
  assert.ok(padded > count);
  await open(selectionUrl);
  assert.equal((await points()).length, padded);
  assert.equal(await page.getByRole("radio", { name: "Manual", exact: true }).getAttribute("aria-checked"), "true");
  console.log(`PASS manual padding restores ${padded} instances after reload`);

  await open(trajectoryUrl);
  const trajectory = await page.evaluate(() => {
    const c = window.cavitas;
    const count = c.points().length;
    const forward = c.setPhase(3, 4, .5);
    const mid = c.points().map(p => [...p]);
    const reverse = c.setPhase(4, 3, .5);
    const back = c.points();
    return { count, forward, reverse,
      difference: Math.max(...mid.map((p, i) => Math.hypot(...p.map((v, j) => v - back[i][j])))) };
  });
  assert.ok(trajectory.forward && trajectory.reverse);
  assert.ok(trajectory.difference < 1e-5);
  assert.deepEqual(errors, []);
  console.log(`PASS trajectory forward/reverse agree; ${trajectory.count} instances; no browser errors`);
} finally {
  await browser.close();
}
