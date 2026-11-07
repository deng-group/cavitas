/** Five launches of five rounds, production planner/shader against drawing every row. */
import assert from "node:assert/strict";
import { build } from "../node_modules/.pnpm/esbuild@0.25.12/node_modules/esbuild/lib/main.js";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";

const bundle = await build({ entryPoints: [resolve(import.meta.dirname, "burial-picture.fixture.ts")],
  bundle: true, format: "esm", write: false, logLevel: "error",
  plugins: process.env.CAVITAS_BURIAL_BASELINE ? [{ name: "historical-burial", setup(build) {
    build.onResolve({ filter: /\/gl\/detail$/ }, () => ({
      path: resolve(process.env.CAVITAS_BURIAL_BASELINE, "web/src/viewer/gl/detail.ts") }));
  } }] : [] });
const server = createServer((req, res) => {
  if (req.url === "/fixture.js") { res.setHeader("Content-Type", "text/javascript"); res.end(bundle.outputFiles[0].contents); }
  else { res.setHeader("Content-Type", "text/html"); res.end('<script type="module" src="/fixture.js"></script>'); }
});
await new Promise((resolve, reject) => { server.once("error", reject); server.listen(9884, "127.0.0.1", resolve); });
try {
  for (let launch = 0; launch < 5; launch++) {
    const browser = await chromium.launch(gpuLaunch());
    try {
      const page = await browser.newPage(); const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto("http://127.0.0.1:9884"); await page.waitForFunction(() => window.checkBurial);
      const exercised = { dense: 0, disordered: 0 };
      let frustumLists = 0;
      for (let round = 0; round < 5; round++) for (const kind of ["corners", "covered", "dense", "disordered"]) {
        const result = await page.evaluate(({ kind, round }) => window.checkBurial(kind, round), { kind, round });
        console.log(JSON.stringify({ launch, ...result }));
        assert(result.visible > 0, "oracle must contain geometry");
        assert(result.samples >= 4, "MSAA remains enabled");
        assert.equal(result.changed, 0, "budgeted drawing must preserve every exact pixel");
        assert.equal(result.fastChanged, 0, "burial-disabled drawing must preserve every exact pixel");
        if (!result.fastPlan.full) frustumLists++;
        if (kind in exercised && result.planned.cost < result.frustumCost) exercised[kind]++;
        if (kind === "corners") assert(result.red > 0, "the foreground discs must leave the red target visible");
        if (kind === "covered") assert(result.planned.cost < result.planned.whole, "valid burial remains active");
      }
      assert(exercised.dense > 0 && exercised.disordered > 0, "both general scenes must exercise actual burial");
      assert(frustumLists > 0, "burial-disabled checks must exercise an actual row list");
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  }
} finally { await new Promise(resolve => server.close(resolve)); }
console.log("PASS: 100 paired burial/exact pictures, 25 visible-target and 25 real-burial checks");
