/**
 * The corner's one badge for what is imposed on the picture
 * (`spec/panel/effects-badge.md`), on the scene page, counted from the DOM:
 * the badge stands while anything is imposed, its list names each effect on
 * one line, hovering shows the list opaque, inside the window and in front of
 * the panel, a line opens its page, and with nothing imposed the badge goes.
 *
 * Usage: node scripts/effects-badge.test.mjs [scene.html]  (after `pnpm run prepare:scene`)
 */
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const [source = "../scene.html"] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1200, height: 800 } })).newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
await page.goto(pathToFileURL(resolve(source)).href, { waitUntil: "networkidle" });
await page.waitForSelector("canvas", { timeout: 20_000 });
for (let i = 0; i < 100 && !(await page.evaluate(() => window.cavitas?.points?.().length > 0)); i += 1) await page.waitForTimeout(100);

const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};
const settle = () => page.waitForTimeout(400);
const HEADER = ".panel-header";
const FLOAT = ".corner-extras-float";
/** How many effects badges stand in a row, and the effects its list names. */
const standing = (row) => page.evaluate((row) => {
  const badges = document.querySelectorAll(`${row} .appearing:not([data-away]) .effects-badge`);
  const lines = badges.length === 0 ? [] : [...document.querySelectorAll(".effects-list .effects-line")]
    .map((line) => [...line.classList].find((name) => name.startsWith("effects-line-")).slice("effects-line-".length));
  return `${badges.length}:${lines.join(",")}`;
}, row);
const listShown = () => page.evaluate(() => Number(getComputedStyle(document.querySelector(".effects-list")).opacity));
const heading = () => page.evaluate(() => [...document.querySelectorAll("h2")].map((node) => node.textContent.trim()));
const set = async (patch) => {
  await page.evaluate((patch) => window.cavitas.setSettings(patch), patch);
  await settle();
};
const open = async (row, key) => {
  await page.locator(`${row} .effects-badge`).hover();
  await settle();
  await page.locator(`.effects-list .effects-line-${key}`).click();
  await settle();
};

await page.evaluate(() => window.cavitas.setPanel(true));
await settle();
// The stored cell is a single frame, which has no periodic context (2026-11-06): nothing is imposed, so no badge.
check("the stored cell, a single frame: no periodic context, so no badge", (await standing(HEADER)) === "0:", await standing(HEADER));
check("its list is not shown until the badge is hovered", (await listShown()) === 0);

// setSettings takes Partial<Settings>; a supplied window is a complete value,
// including its required guest-anchor list, rather than a nested partial patch.
await set({ cut: { hkl: [0, 0, 1], distance: 0 }, window: { origin: [0.5, 0, 0], offset: [0, 0, 0], tolerance: 1, guests: [] } });
check("a cut and a moved box join the same badge's list", (await standing(HEADER)) === "1:cut,box", await standing(HEADER));
const said = await page.locator(".effects-list .effects-line-cut").textContent();
check("the cut's line names its plane", said === "Cut plane (0 0 1) at 0.00 Å", said ?? "");
await page.locator(`${HEADER} .effects-badge`).hover();
await settle();
const shown = await page.evaluate(() => {
  const list = document.querySelector(".effects-list");
  const box = list.getBoundingClientRect();
  const lines = [...list.querySelectorAll(".effects-line")].map((line) => Math.round(line.getBoundingClientRect().height));
  const inside = box.left >= 0 && box.top >= 0 && box.right <= window.innerWidth && box.bottom <= window.innerHeight;
  const inFront = lines.length > 0 && [...list.querySelectorAll(".effects-line")].every((line) => {
    const rect = line.getBoundingClientRect();
    return list.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
  });
  const ground = getComputedStyle(list).backgroundColor;
  return { inside, inFront, ground, lines };
});
check("hovered, the list is shown opaque, inside the window and in front of the panel, a line a state",
  (await listShown()) === 1 && shown.inside && shown.inFront && /^rgb\(255, 255, 255\)$/.test(shown.ground) && shown.lines.every((height) => height <= 22),
  JSON.stringify(shown));

await open(HEADER, "cut");
check("the cut's line opens the Cut plane page on the cut there is", (await heading()).includes("Cut plane") &&
  JSON.stringify(await page.evaluate(() => window.cavitas.settings().cut)) === JSON.stringify({ hkl: [0, 0, 1], distance: 0 }), JSON.stringify(await heading()));
await page.keyboard.press("Escape");
await settle();
await open(HEADER, "box");
check("the box's line opens the Lattice box page", (await heading()).includes("Lattice box"), JSON.stringify(await heading()));
await page.keyboard.press("Escape");
await settle();

await set({ window: { origin: [0, 0, 0], offset: [0, 0, 0], tolerance: 1, guests: [] } });
await page.evaluate(() => window.cavitas.setPanel(false));
await settle();
check("with the panel closed the badge stands in the floating row", (await standing(FLOAT)) === "1:cut", await standing(FLOAT));
await open(FLOAT, "cut");
check("the cut's line there opens the panel on the Cut plane page",
  (await page.evaluate(() => window.cavitas.settings().panelOpen)) && (await heading()).includes("Cut plane"), JSON.stringify(await heading()));
await page.keyboard.press("Escape");
await settle();

await set({ cut: null });
check("with nothing imposed the badge goes", (await standing(HEADER)) === "0:", await standing(HEADER));
check("no page errors", errors.length === 0, errors.join(" | "));
await browser.close();
process.exit(checks.every(Boolean) ? 0 : 1);
