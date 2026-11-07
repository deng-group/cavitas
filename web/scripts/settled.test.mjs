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

await browser.close();
for (const line of checks) console.log(line);
if (checks.some((line) => line.startsWith("FAIL"))) process.exit(1);
