/**
 * The structure stays where its opening fit put it.
 *
 * The canvas is full-bleed and the panel and the list float over it, so the
 * middle of the picture is not the middle of the canvas: it is the middle of
 * the band between whatever surfaces are standing on it. A scene is fitted to
 * that band once, when it is built. After that the surfaces are overlays: they
 * can open and close without rewriting the camera under them.
 *
 * This checks both halves: the opening fit respects the open panel, and later
 * panel toggles leave the drawn pixels and the camera's own numbers alone.
 *
 * Usage: node scripts/framing.test.mjs [page.html]
 */
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const [source = "../scene.html"] = process.argv.slice(2);
const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
const context = await browser.newContext({ viewport: { width: 1280, height: 820 } });
const page = await context.newPage();

const checks = [];
const check = (name, passed, detail = "") =>
  checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);

await page.goto(pathToFileURL(resolve(source)).href, { waitUntil: "networkidle" });
await page.waitForSelector("canvas", { timeout: 20_000 });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector("canvas", { timeout: 20_000 });
await page.waitForTimeout(2000);

/** Where the drawn scene sits across the canvas, in CSS pixels. */
const drawn = () =>
  page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    const pixels = new Uint8Array(canvas.width * canvas.height * 4);
    window.cavitas?.renderer?.()?.draw();
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let left = canvas.width;
    let right = -1;
    // Every fourth row: the question is where the structure is, not what it is,
    // and a quarter of the buffer answers it to the pixel either way.
    for (let y = 0; y < canvas.height; y += 4) {
      for (let x = 0; x < canvas.width; x += 1) {
        const at = (y * canvas.width + x) * 4;
        if (pixels[at + 3] < 8) continue;
        if (pixels[at] > 245 && pixels[at + 1] > 245 && pixels[at + 2] > 245) continue;
        if (x < left) left = x;
        if (x > right) right = x;
      }
    }
    if (right < 0) return null;
    const perPixel = canvas.width / canvas.clientWidth;
    return (left + right) / 2 / perPixel;
  });

/** The middle of the band the surfaces leave, which is what that has to equal. */
const middle = () =>
  page.evaluate(() => {
    const strip = document.querySelector(".strip-frame-open .strip-pane");
    const panel = document.querySelector(".panel-frame-open .panel-pane");
    const from = strip ? strip.getBoundingClientRect().right : 0;
    const to = panel ? panel.getBoundingClientRect().left : window.innerWidth;
    return (from + to) / 2;
  });

const camera = () =>
  page.evaluate(() =>
    ["Camera angle x", "Camera offset x", "Zoom"]
      .map((label) => document.querySelector(`input[aria-label="${label}"]`)?.value ?? "")
      .join(" "),
  );

/** Within a couple of pixels: the picture is centred, not merely near the middle. */
const TOLERANCE = 8;

const centred = async (what) => {
  const at = await drawn();
  const want = await middle();
  check(
    what,
    at !== null && Math.abs(at - want) < TOLERANCE,
    `drawn ${at?.toFixed(0)} against ${want.toFixed(0)}`,
  );
};

await centred("a scene opens centred on the band beside the panel");
const openingPosition = await drawn();

await home(page);
await page.locator('nav[aria-label="Panel sections"] button:has-text("Scene")').click();
await page.waitForTimeout(200);
const before = await camera();

const stayed = async (what) => {
  const at = await drawn();
  check(
    what,
    at !== null && openingPosition !== null && Math.abs(at - openingPosition) < TOLERANCE,
    `drawn ${at?.toFixed(0)} against opening ${openingPosition?.toFixed(0)}`,
  );
};

// `p` is the panel. It floats over the picture rather than laying it out again.
await page.keyboard.press("p");
await page.waitForTimeout(700);
await stayed("closing the panel leaves the picture where it opened");

await page.keyboard.press("p");
await page.waitForTimeout(700);
await stayed("opening the panel again leaves the picture where it opened");

check(
  "and the camera's own numbers did not move",
  (await camera()) === before,
  `${before} then ${await camera()}`,
);

await browser.close();
console.log(checks.join("\n"));
process.exit(checks.some((line) => line.startsWith("FAIL")) ? 1 : 0);

/** The panel's sections are reached from its home screen; inside one, Home is the way back to it. */
async function home(context) {
  const button = context.locator(".panel-home:not(.invisible)");
  if (await button.count()) await button.click();
}
