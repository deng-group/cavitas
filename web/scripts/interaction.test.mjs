/**
 * A scroll over a scene shown in a notebook, as an embedded map takes it
 * (`spec/panel/interaction.md`): a plain wheel is the notebook's — the camera
 * stays, the event is not prevented so the page scrolls, and the overlay says
 * how to reach the scene; Ctrl + wheel zooms; and the Interaction app's Scroll
 * set to Scene makes the next plain wheel the scene's, live.
 *
 * The page is the one Python hands a notebook cell, in a sandboxed frame between
 * two tall spacers so the notebook has somewhere to scroll.
 */
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const REPO = resolve(import.meta.dirname, "../..");
const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

const cell = execFileSync(
  "python",
  [
    "-W",
    "ignore",
    "-c",
    `
import sys, os
from html import escape
import cavitas
view = cavitas.View("tests/data/Al_0co2_empty.cif", cavities=False, height=400, width="900px")
cell = view._repr_html_()
if os.environ.get("MAC") == "1":
    script = '<script>Object.defineProperty(navigator,"platform",{get:()=>"MacIntel"});Object.defineProperty(navigator,"userAgentData",{get:()=>({platform:"macOS"})});</script>'
    cell = cell.replace("&lt;head&gt;", "&lt;head&gt;" + escape(script, quote=True))
sys.stdout.write(cell)
`,
  ],
  { cwd: REPO, maxBuffer: 256 * 1024 * 1024 },
).toString();

if (process.env.MAC === "1") writeFileSync(resolve(REPO, ".scratch/interaction-mac.html"), cell);
const host = resolve(REPO, "interaction.test.html");
process.on("exit", () => rmSync(host, { force: true }));
writeFileSync(
  host,
  `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0"><div style="height:200px"></div>${cell}<div style="height:3000px"></div></body></html>`,
  "utf-8",
);

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1000, height: 800 }, deviceScaleFactor: process.env.MAC === "1" ? 2 : 1 });
const page = await context.newPage();
if (process.env.MAC === "1") {
  const session = await context.newCDPSession(page);
  await session.send("Emulation.setUserAgentOverride", {
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/151.0.0.0 Safari/537.36",
    platform: "MacIntel",
  });
}
await page.goto(pathToFileURL(host).href, { waitUntil: "load" });
const frame = page.frameLocator("iframe");
await frame.locator("canvas").first().waitFor({ timeout: 30_000 });
await page.waitForTimeout(1500);
const inner = page.frames().find((candidate) => candidate !== page.mainFrame());

const view = () => inner.evaluate(() => JSON.stringify(window.cavitas.renderer()?.getView()));
const scrollY = () => page.evaluate(() => window.scrollY);
const hintOpacity = () =>
  inner.evaluate(() => {
    const hint = document.querySelector(".scroll-hint");
    return hint ? Number(getComputedStyle(hint).opacity) : -1;
  });

// Over the left of the scene, clear of the panel on the right.
const overScene = async () => {
  const now = await page.locator("iframe").boundingBox();
  await page.mouse.move(now.x + 150, now.y + now.height / 2);
};

await overScene();
const before = await view();
const scrolledBefore = await scrollY();
await inner.evaluate(() => {
  window.__prevented = [];
  window.addEventListener("wheel", (event) => window.__prevented.push(event.defaultPrevented), { passive: true });
});
await page.mouse.wheel(0, 200);
await page.waitForTimeout(300);
check("a plain wheel in a notebook leaves the camera alone", (await view()) === before);
const reported = await inner.evaluate(() => window.__prevented);
check("a plain wheel in a notebook is not prevented", reported.length > 0 && reported.every((was) => !was), JSON.stringify(reported));
const scrolledAfter = await scrollY();
check("the notebook scrolls under a plain wheel", scrolledAfter > scrolledBefore, `${scrolledBefore} -> ${scrolledAfter}`);
const shown = await hintOpacity();
check("the overlay shows", shown > 0.9, `opacity ${shown}`);
check(
  "the overlay names the key",
  (await frame.locator(".scroll-hint-message").textContent()) === `Use ${process.env.MAC === "1" ? "⌘" : "Ctrl"} + scroll to zoom`,
  JSON.stringify(await inner.evaluate(() => ({ text: document.querySelector(".scroll-hint-message")?.textContent, platform: navigator.platform, data: navigator.userAgentData?.platform }))),
);
await page.waitForTimeout(2600);
const faded = await hintOpacity();
check("the overlay fades again", faded < 0.05, `opacity ${faded}`);

await overScene();
const beforeZoom = await view();
const scrolledBeforeZoom = await scrollY();
await page.keyboard.down("Control");
await page.mouse.wheel(0, -200);
await page.keyboard.up("Control");
await page.waitForTimeout(300);
check("Ctrl + wheel zooms", (await view()) !== beforeZoom);
check("Ctrl + wheel does not scroll the notebook", (await scrollY()) === scrolledBeforeZoom);

// Clicking owns focus. Auto now pans even a straight, integer-delta trackpad burst.
await overScene();
await frame.locator(".viewer-host").click({ position: { x: 150, y: 200 } });
const focusedBefore = JSON.parse(await view());
const focusedScroll = await scrollY();
await page.mouse.wheel(34, 120);
await page.waitForTimeout(200);
const focusedAfter = JSON.parse(await view());
check("focused Auto scroll translates the viewpoint", JSON.stringify(focusedBefore.slice(0, 3)) !== JSON.stringify(focusedAfter.slice(0, 3)));
check("focused scroll preserves zoom and rotation", JSON.stringify(focusedBefore.slice(3)) === JSON.stringify(focusedAfter.slice(3)));
check("focused scroll stays out of the notebook", (await scrollY()) === focusedScroll);

const home = frame.locator(".panel-home:not(.invisible)");
if (await home.count()) await home.click();
if (!(await frame.locator('nav[aria-label="Panel sections"]').isVisible())) {
  await frame.locator('button[aria-label="Open the panel (P)"]').click();
}
await frame.locator('nav[aria-label="Panel sections"] button:has-text("Settings")').click();
await frame.locator('nav[aria-label="Settings pages"] button:has-text("Interaction")').click();
await frame.locator('[role="radiogroup"][aria-label="What a plain scroll over the scene does"] button:has-text("Scene")').click();
// In a cell this low the panel is the whole viewer, so the scene is reached once it is closed.
await frame.locator('button[aria-label="Close the panel (P)"]').click();
await page.waitForTimeout(200);

await overScene();
const beforeScene = await view();
const scrolledBeforeScene = await scrollY();
await page.mouse.wheel(0, 200);
await page.waitForTimeout(300);
check("with Scroll set to Scene, a plain wheel moves the camera", (await view()) !== beforeScene);
check("with Scroll set to Scene, the notebook stays", (await scrollY()) === scrolledBeforeScene);

await browser.close();
process.exit(checks.every(Boolean) ? 0 : 1);
