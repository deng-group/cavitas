/**
 * A streamed run past the points path's threshold, whose first frame declines a contact, opens and plays through the
 * points path: drawn first within a minute, its dashes read from textures of their own (nothing of the run mirrored
 * whole onto the card), its frames held within the bound while it plays.
 *
 * Usage: node scripts/points-md.test.mjs   (its Python test builds the page and starts this again), or
 *   node scripts/points-md.test.mjs <url> <expected.json>
 *
 * `url` is a served page of a streamed run of about 10⁵ sites playing at 30 frames a second, which declines at least
 * one contact, and `expected.json` says `{ "count": frames, "sites": n, "declined": contacts, "dash": [x, y, z] }`, the
 * last the middle of a declined contact within the cell. The threshold is lowered to take the run
 * (`__CAVITAS_POINTS__ = 1`), which is the same path a 10⁷-site run takes. The driver in
 * `tests/test_viewer_points_md.py` writes both and keeps the kernel's server up while this runs.
 *
 * The 10.1 M-site run M4 once drew nothing: its declined contacts sent it
 * to the WebGL scene, which at 10⁷ sites failed to allocate and outgrew the largest texture.
 */
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { gpuLaunch, logAdapter } from "./gpu-browser.mjs";
import { installDashAudit, interiorDashSample, compactDashChecks } from "./points-md-audit.mjs";
import { throughPytest } from "./through-pytest.mjs";

if (!process.argv[2]) throughPytest("tests/test_viewer_points_md.py", "test_a_streamed_run_declining_contacts");

const [url, expectedPath] = process.argv.slice(2);
const { count, dash } = JSON.parse(readFileSync(expectedPath, "utf8"));
const failures = [];
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
  if (!ok) failures.push(name);
};

const browser = await chromium.launch(gpuLaunch());
const page = await browser.newPage({ viewport: { width: 400, height: 260 } });
await page.addInitScript(() => Object.assign(window, { __CAVITAS_PROBE__: true, __CAVITAS_POINTS__: 1 }));
await page.addInitScript(installDashAudit);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (message) => /exceeds|Invalid|validation/i.test(message.text()) && errors.push(message.text().slice(0, 200)));
try {
  const opened = Date.now();
  await page.goto(url);
  const drew = await page.waitForFunction(() => window.cavitas?.renderedBy?.()?.pointsAt || window.cavitas?.timeline?.()?.[0]?.draw > 0,
    null, { timeout: 60_000, polling: 100 }).then(() => true, () => false);
  check("the first picture is drawn within a minute", drew, `${((Date.now() - opened) / 1000).toFixed(1)} s`);
  await logAdapter(page);
  const loaded = await page.evaluate(() => ({ ...window.cavitas.renderedBy(), frames: window.cavitas.frameStream()?.count }));
  check("the page names every frame of the run", loaded.frames === count, `${loaded.frames} of ${count}`);
  check("the run is drawn by the points path", JSON.stringify(loaded.pointsRefused) === "[]", JSON.stringify(loaded.pointsRefused));
  if (!drew || failures.length) {
    throw new Error("the points scene did not open");
  }
  await page.waitForFunction(() => window.cavitas.renderedBy().pointsAt, null, { timeout: 60_000 });

  await page.locator("canvas").first().click({ position: { x: 200, y: 130 } });
  await page.keyboard.press("Space");
  const played = await page.evaluate(async () => {
    const stream = window.cavitas.frameStream();
    const began = performance.now();
    let over = 0;
    // At least 12 s, and up to 60 until four frames have come: a busy machine draws them slowly.
    const advanced = () => window.cavitas.probe().ticks.filter(([, steps]) => steps > 0).length;
    while (performance.now() - began < 12_000 || (advanced() < 4 && performance.now() - began < 60_000)) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      if (stream.held > stream.budget) over += 1;
    }
    return { advanced: advanced(), over, drawn: window.cavitas.renderedBy(),
      audit: window.__pointsDashAudit() };
  });
  await page.keyboard.press("Space");
  check("it plays", played.advanced >= 4 && played.drawn.played?.moving === true, `${played.advanced} frames advanced, ${JSON.stringify(played.drawn.played)}`);
  const audit = (name, sample) => {
    const result = compactDashChecks(sample);
    check(`${name}: dash materials hold only the generated geometry's compact textures`, result.compact, result.detail);
    check(`${name}: GPU bindings read those compact textures`, result.bindings);
    check(`${name}: padded positions and retained spares stay within four compact frames`, result.bounded, result.detail);
  };
  audit("playback", played.audit);
  const interior = await interiorDashSample(page);
  check("the sampled interior curve reads all four frames", interior.live.length === 4 &&
    interior.groups.every(group => group.weights.every(weight => weight !== 0)));
  audit("interior", interior);
  // Close up on the declined contact, so its dashes pass the size rule: drawn from the textures of their sites alone.
  const close = await page.evaluate(async (dash) => {
    const viewer = window.cavitas.renderer();
    const view = viewer.getView();
    viewer.setView([-dash[0], -dash[1], -dash[2], view[3] / 60, ...view.slice(4)]);
    for (let present = 0; present < 3; present += 1) viewer.draw(), await new Promise((resolve) => requestAnimationFrame(resolve));
    return { drawn: window.cavitas.renderedBy(), audit: window.__pointsDashAudit() };
  }, dash);
  check("close up, the dashes are drawn beside the points, from a few texels of their own",
    close.drawn.batches >= 2, `${close.drawn.batches} batches`);
  audit("close up", close.audit);
  check("what it holds stays within the bound", played.over === 0, `${played.over} presents over`);
  check("no page errors", errors.length === 0, errors.join(" | "));
} finally {
  await browser.close();
}
process.exit(failures.length ? 1 : 0);
