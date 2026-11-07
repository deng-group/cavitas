/**
 * Screenshot every panel tab, plus the panel closed, for a look over the whole
 * surface rather than the one section a feature test happens to open.
 *
 * Usage: node scripts/tabs.mjs <page.html> <out-directory>
 */
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { mkdirSync } from "node:fs";
import { resolve, join } from "node:path";

const [page, outDir] = process.argv.slice(2);
mkdirSync(resolve(outDir), { recursive: true });

const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
const context = await browser.newContext({ viewport: { width: 1340, height: 780 }, deviceScaleFactor: 2 });
const tab = await context.newPage();
const problems = [];
tab.on("pageerror", (error) => problems.push(error.message));
tab.on("console", (message) => {
  if (message.type() === "error") problems.push(message.text());
});

await tab.goto(pathToFileURL(resolve(page)).href, { waitUntil: "networkidle" });
await tab.waitForSelector("canvas", { timeout: 20_000 });
await tab.waitForTimeout(1800);

for (const title of ["Cavities", "Structure", "Selection", "Scene", "Export"]) {
  await home(tab);
  await tab.locator(`nav[aria-label="Panel sections"] button:has-text("${title}")`).click();
  await tab.waitForTimeout(400);
  await tab.screenshot({ path: join(resolve(outDir), `tab-${title.toLowerCase()}.png`) });
}

// The cavity list with one cavity open, which is where the pose editor lives.
// Taken from the list itself rather than from the first disclosure on the tab:
// the settings above it fold too, and the pose editor is the point of the shot.
await home(tab);
await tab.locator(`nav[aria-label="Panel sections"] button:has-text("Cavities")`).click();
await tab.waitForTimeout(300);
const first = tab.locator("[data-cavity-list] [data-page-row] button[aria-label^='Open']").first();
if (await first.count()) {
  await first.click();
  await tab.waitForTimeout(400);
  await tab.screenshot({ path: join(resolve(outDir), "cavity-open.png") });
}

await tab.locator('button[aria-label="Close the panel (P)"]').click();
await tab.waitForTimeout(500);
await tab.screenshot({ path: join(resolve(outDir), "panel-closed.png") });

await browser.close();
console.log(problems.length ? `problems:\n  ${problems.join("\n  ")}` : "problems: none");

/** The panel's sections are reached from its home screen; inside one, Home is the way back to it. */
async function home(context) {
  const button = context.locator(".panel-home:not(.invisible)");
  if (await button.count()) await button.click();
}
