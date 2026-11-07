/**
 * The panel's scrollbar never moves a row.
 *
 * Every level the panel can show (each tab, every Settings page, the search
 * results, a cavity's page, the box page and the cut page) is put in two
 * states: content that fits, and content that overflows. The window's height
 * does that for every level alike, and the folds of a level do it the way a
 * person does. Every element in the panel's body drawn in both states must end
 * at the same x, to the pixel. The checks themselves are in
 * `panel-scrollbar.page.js`, run inside the page, so the same lines run in
 * Chromium here and in a WKWebView (the Mac app's engine) through
 * `wkwebview.swift`:
 *
 *   node scripts/panel-scrollbar.test.mjs [page.html]                  # Chromium
 *   BROWSER=webkit node scripts/panel-scrollbar.test.mjs [page.html]   # playwright's WebKit
 *   swiftc -O scripts/wkwebview.swift -o /tmp/wkwebview \
 *     && /tmp/wkwebview ../scene.html scripts/panel-scrollbar.page.js  # WKWebView, macOS
 *
 * Chromium's `scrollbar-gutter: stable` alone passed this; WKWebView's did not
 * (it reports `stable` and lays the body out across the gutter all the same),
 * which is why the scroller is `overflow-y: scroll`: see `.scroll-stable`.
 * CHROME_PATH runs a system Chrome instead of playwright's Chromium.
 */
import { chromium, webkit } from "playwright";
import { pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";
import { readFileSync } from "node:fs";

const HERE = dirname(new URL(import.meta.url).pathname);
const [source = "../scene.html"] = process.argv.slice(2);
const url = pathToFileURL(resolve(source)).href;
const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
const browser = await engine.launch(
  process.env.CHROME_PATH && engine === chromium ? { executablePath: process.env.CHROME_PATH } : {},
);
const page = await (await browser.newContext({ viewport: { width: 1200, height: 1600 } })).newPage();
await page.exposeFunction("__resize", (height) => page.setViewportSize({ width: 1200, height }));
await page.goto(url, { waitUntil: "networkidle" });
await page.waitForSelector("canvas", { timeout: 20_000 });
await page.waitForTimeout(1200);

const script = readFileSync(resolve(HERE, "panel-scrollbar.page.js"), "utf8");
const result = await page.evaluate(`(async () => {\n${script}\n})()`);
await browser.close();
console.log(`${engine.name()}\n${result}`);
if (result.includes("FAIL")) process.exit(1);
