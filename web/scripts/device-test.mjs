/**
 * The device test on this machine's browser (`spec/rendering/device-profile.md`), printed and written as JSON:
 * `node scripts/device-test.mjs URL OUT.json`. Any cavitas page will do; the test draws its own generated scenes.
 * `POINTS` and `FILLS` (comma separated) shrink it for a quick check; `VIEWPORT` and `RATIO` set the frames' size.
 */
import { writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { gpuLaunch, logAdapter } from "./gpu-browser.mjs";

const [url, output] = process.argv.slice(2);
if (!url || !output) throw new Error("Usage: node scripts/device-test.mjs URL OUT.json");
const [width, height] = (process.env.VIEWPORT ?? "1000x620").split("x").map(Number);
const ratio = Number(process.env.RATIO ?? 2);
const options = {
  ...(process.env.POINTS ? { points: Number(process.env.POINTS) } : {}),
  ...(process.env.FILLS ? { fills: process.env.FILLS.split(",").map(Number) } : {}),
};
const browser = await chromium.launch(gpuLaunch());
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: ratio });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.text().startsWith("device test")) console.log(message.text()); });
  await page.goto(url);
  await page.waitForFunction(() => Boolean(window.cavitas?.testDevice), null, { timeout: 120_000 });
  await logAdapter(page);
  const started = Date.now();
  const profile = await page.evaluate(async (options) => window.cavitas.testDevice({
    ...options, onStep: ({ step, steps, view, fill }) => { if (step % 40 === 0 || step === steps) console.log(`device test ${step}/${steps} ${view} fill ${fill}`); },
  }), options);
  const seconds = (Date.now() - started) / 1000;
  writeFileSync(output, JSON.stringify({ url, viewport: { width, height, ratio }, options, seconds, errors, profile }, null, 2) + "\n");
  console.log(`device: ${profile.device}; ${seconds.toFixed(1)} s`);
  for (const entry of profile.entries) {
    const cost = (record, key) => record[key] ? `${record[key].median.toFixed(2)}` : "-";
    console.log(`${entry.view.padEnd(17)} fill ${entry.fill.toFixed(1).padStart(5)}  batch ${String(entry.batch).padStart(2)} ` +
      `(${Object.keys(entry.batches).map((key) => `${key}:${cost(entry.batches, key)}`).join(" ")})  writer ${entry.writer} ` +
      `(${Object.keys(entry.writers).map((key) => `${key}:${cost(entry.writers, key)}`).join(" ")})`);
  }
  if (errors.length) throw new Error(`page errors: ${errors.join("; ")}`);
} finally {
  await browser.close();
}
