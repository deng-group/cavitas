/**
 * Open a built scene page, wait for the canvas to draw, and save a screenshot.
 *
 * WebGL is what the viewer is, so nothing short of a real browser tells us
 * whether a change to the scene builder works. This drives one, reports
 * anything the page logged to the console, and leaves a PNG to look at.
 *
 * Usage: node scripts/shoot.mjs <page.html> <out.png> [width] [height]
 */
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const [page, out, width = "1280", height = "760"] = process.argv.slice(2);
if (!page || !out) {
  console.error("usage: node scripts/shoot.mjs <page.html> <out.png> [width] [height]");
  process.exit(2);
}

const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
const context = await browser.newContext({
  viewport: { width: Number(width), height: Number(height) },
  deviceScaleFactor: 2,
});
const tab = await context.newPage();

const problems = [];
tab.on("console", (message) => {
  if (message.type() === "error" || message.type() === "warning") {
    problems.push(`${message.type()}: ${message.text()}`);
  }
});
tab.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));

await tab.goto(pathToFileURL(resolve(page)).href, { waitUntil: "networkidle" });
await tab.waitForSelector("canvas", { timeout: 20_000 });
await tab.waitForTimeout(2500);

const canvas = await tab.evaluate(() => {
  const element = document.querySelector("canvas");
  if (!element) return null;
  return { width: element.width, height: element.height, blank: isBlank(element) };

  function isBlank(node) {
    const context = node.getContext("webgl2") ?? node.getContext("webgl");
    if (!context) return "no-webgl-context";
    const pixels = new Uint8Array(node.width * node.height * 4);
    window.cavitas?.renderer?.()?.draw();
    context.readPixels(0, 0, node.width, node.height, context.RGBA, context.UNSIGNED_BYTE, pixels);
    const first = pixels.slice(0, 4).join();
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels.slice(index, index + 4).join() !== first) return false;
    }
    return true;
  }
});

await tab.screenshot({ path: resolve(out), fullPage: false });
await browser.close();

console.log("canvas:", JSON.stringify(canvas));
console.log(problems.length ? `problems:\n  ${problems.join("\n  ")}` : "problems: none");
