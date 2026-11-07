/**
 * Every control of the panel is reached from Python (`spec/panel/python-parameters.md`).
 *
 * Walks every app with every section open, plus the Lattice box, Cut plane and cavity pages, and fails on any control
 * that is neither inside a settings row nor tagged `data-python` with a name the registry declares. A settings row's
 * key must have a keyword too.
 */
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const parameters = JSON.parse(readFileSync(resolve(REPO_ROOT, "cavitas/studio/assets/python-parameters.json"), "utf-8"));
const declared = new Set(Object.keys(parameters.controls));
const settingKeys = new Set();
for (const keyword of parameters.keywords) if (keyword.key) settingKeys.add(keyword.key);
settingKeys.add("repeat");

const [source = "../scene.html"] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1400, height: 1000 } })).newPage();
await page.goto(pathToFileURL(resolve(source)).href, { waitUntil: "networkidle" });
await page.waitForSelector("canvas", { timeout: 20_000 });
await page.waitForTimeout(1200);

const checks = [];
const check = (name, passed, detail = "") => checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);

async function home() {
  // A page under Settings goes back to Settings in Home's place; Home is one press further.
  const back = page.locator('button[aria-label="Back to settings"]').first();
  if (await back.isVisible().catch(() => false)) await back.click();
  const button = page.locator('button[aria-label="Home"]').first();
  if (await button.isVisible().catch(() => false)) await button.click();
}

async function openEverything() {
  for (let pass = 0; pass < 5; pass += 1) {
    await page.evaluate(() => {
      for (const fold of document.querySelectorAll('.panel-pane button[aria-controls][aria-expanded="false"]:not(.panel-search-open)')) fold.click();
    });
    await page.waitForTimeout(200);
  }
}

/** Each control on screen that Python cannot reach, and each `data-python` name nobody declared. */
async function unreached(where) {
  const found = await page.evaluate(() => {
    const out = { untagged: [], names: [], rows: [] };
    const scroller = document.querySelector(".panel-pane .scroll-stable");
    for (const row of scroller.querySelectorAll("[data-setting]")) out.rows.push(row.getAttribute("data-setting"));
    for (const control of scroller.querySelectorAll('button, input, select, textarea, [role="switch"], [role="radio"]')) {
      if (control.closest("[data-setting]") || control.matches("[aria-controls]")) continue;
      const tagged = control.closest("[data-python]");
      if (tagged) {
        out.names.push(tagged.getAttribute("data-python"));
        continue;
      }
      out.untagged.push(control.getAttribute("aria-label") || control.textContent.trim().slice(0, 40) || control.tagName);
    }
    return out;
  });
  const unknown = [];
  for (const name of new Set(found.names)) if (!declared.has(name)) unknown.push(name);
  const keyless = [];
  for (const key of new Set(found.rows)) if (!settingKeys.has(key)) keyless.push(key);
  check(`${where}: every control is a setting or names its Python parameter`, found.untagged.length === 0, found.untagged.join(" | "));
  check(`${where}: every data-python name is declared`, unknown.length === 0, unknown.join(", "));
  check(`${where}: every settings row has a keyword`, keyless.length === 0, keyless.join(", "));
}

for (const title of ["Cavities", "Structure", "Selection", "Summary", "Properties", "Scene", "Export"]) {
  await home();
  await page.locator(`nav[aria-label="Panel sections"] button:has-text("${title}")`).click();
  await page.waitForTimeout(250);
  await openEverything();
  await unreached(title);
}
// The device's own settings are pages under Settings.
for (const title of ["Preferences", "Interaction", "Cache"]) {
  await home();
  await page.locator('nav[aria-label="Panel sections"] button:has-text("Settings")').click();
  await page.locator(`nav[aria-label="Settings pages"] button:has-text("${title}")`).click();
  await page.waitForTimeout(250);
  await openEverything();
  await unreached(title);
}

await home();
await page.locator('nav[aria-label="Panel sections"] button:has-text("Structure")').click();
await page.waitForTimeout(250);
await openEverything();
await page.locator('[data-python="box"] button').first().click();
await page.waitForTimeout(300);
await unreached("Lattice box page");
await page.keyboard.press("Escape");
await page.waitForTimeout(300);
await openEverything();
await page.locator('[data-python="cut"] button').first().click();
await page.waitForTimeout(300);
await unreached("Cut plane page");
await page.keyboard.press("Escape");
await page.waitForTimeout(300);

await home();
await page.locator('nav[aria-label="Panel sections"] button:has-text("Cavities")').click();
await page.waitForTimeout(250);
await openEverything();
await page.locator('button[aria-label^="Open "][data-python="navigate"]').first().click();
await page.waitForTimeout(300);
await openEverything();
await unreached("Cavity page");

await browser.close();
for (const line of checks) console.log(line);
if (checks.some((line) => line.startsWith("FAIL"))) process.exit(1);
