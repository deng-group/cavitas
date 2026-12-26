/**
 * `window.cavitas.settled()`: the picture a driver captures once it resolves is
 * the picture it would have captured after waiting as long as a slow scene
 * might take, and it resolves long before that wait would have ended.
 *
 * Usage: node scripts/settled.test.mjs [page.html]
 */
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const [source = "../scene.html"] = process.argv.slice(2);
const url = pathToFileURL(resolve(source)).href;

const checks = [];
const check = (name, passed, detail = "") =>
  checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);

const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
const page = await (await browser.newContext({ viewport: { width: 900, height: 700 } })).newPage();
await page.goto(url, { waitUntil: "networkidle" });
await page.waitForSelector("canvas", { timeout: 20_000 });
const capture = () => page.evaluate(() => window.cavitas.capture({ scale: 1, transparent: false, crop: false }));
const settled = async () => {
  const started = Date.now();
  await page.evaluate(() => window.cavitas.settled());
  return Date.now() - started;
};

const opening = await settled();
const early = await capture();
await page.waitForTimeout(2500);
const late = await capture();
check("the opening settles in well under the fixed wait it replaces", opening < 2000, `${opening} ms`);
check("and the picture then is the picture 2.5 s later", early.length > 1000 && early === late);

await page.evaluate(() => window.cavitas.setChrome(false));
const chrome = await settled();
const bare = await capture();
await page.waitForTimeout(1500);
check("with the chrome taken off it settles again after the re-fit, on the same picture as later",
  bare === (await capture()), `${chrome} ms`);

// A camera asked for as the page's handle appears, before there is a scene to frame, is where the scene opens.
const asking = await browser.newPage({ viewport: { width: 900, height: 700 } });
await asking.addInitScript(() => {
  let handle;
  Object.defineProperty(window, "cavitas", {
    configurable: true,
    get: () => handle,
    set: (made) => { handle = made; window.framedWhenAsked = Boolean(made.renderer()); made.setCamera({ angles: [20, 30, 0] }); },
  });
});
await asking.goto(url, { waitUntil: "networkidle" });
await asking.waitForFunction(() => window.cavitas?.renderer());
const opened = await asking.evaluate(async () => { await cavitas.settled(); return { framed: framedWhenAsked, angles: cavitas.camera().angles.map(Math.round) }; });
check("a camera set before the scene is framed is where it opens", !opened.framed && opened.angles.join() === "20,30,0", JSON.stringify(opened));

await browser.close();
for (const line of checks) console.log(line);
if (checks.some((line) => line.startsWith("FAIL"))) process.exit(1);
