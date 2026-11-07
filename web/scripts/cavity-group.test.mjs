/**
 * The cavity list reads as two levels in two materials, and sets both inline.
 *
 * A group is a filled surface; a cavity inside one is a hairline spine and no
 * surface at all. Neither level opens a second layer to be set: the appearance
 * of a group is the first line of its body, in its own tag column.
 *
 * Usage: node scripts/cavity-group.test.mjs [page.html]
 */
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const [source = "../scene.html"] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
const checks = [];
const check = (name, passed, detail = "") =>
  checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);

await page.goto(pathToFileURL(resolve(source)).href, { waitUntil: "networkidle" });
await page.waitForSelector("canvas", { timeout: 20_000 });
await page.getByRole("button", { name: "Cavities", exact: true }).click();

const group = page.locator("[data-cavity-group]").first();
const name = await group.getAttribute("data-cavity-group");
const fold = group.locator(`button[aria-controls="cavities.group.${name}"]`);
if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();

const background = await group.evaluate((node) => getComputedStyle(node).backgroundColor);
check("an expanded group has a quiet grouping surface", background !== "rgba(0, 0, 0, 0)", background);

const tags = group.locator('svg[role="img"]');
const groupTag = await tags.nth(0).boundingBox();
const memberTag = await tags.nth(1).boundingBox();
check(
  "group and member tags share one vertical rail",
  Math.abs(groupTag.x - memberTag.x) <= 0.5,
  `group=${groupTag.x.toFixed(2)} member=${memberTag.x.toFixed(2)}`,
);

// The group's appearance is a line of its body, not a surface of its own: it is
// reachable the moment the group is open, with nothing further to press.
const swatch = group.locator(`button[aria-label="Group ${name} colour"]`);
const groupOpacity = group.locator(`input[aria-label="Group ${name} opacity, as a number"]`);
check("a group's appearance is open when the group is", await swatch.isVisible());
check("it needs no second surface to be reached", (await page.locator("[popover]").count()) === 0);
check("no modal role is introduced", (await page.getByRole("dialog").count()) === 0);

const swatchBox = await swatch.boundingBox();
check(
  "the group swatch sits in the group's own tag column",
  Math.abs(swatchBox.x - groupTag.x) <= 0.5,
  `swatch=${swatchBox.x.toFixed(2)} tag=${groupTag.x.toFixed(2)}`,
);

const chosen = "#f6d365";
// The swatch opens the panel's own picker, whose hex field takes the value.
await swatch.click();
await page.locator(`input[aria-label="Group ${name} colour, as hex"]`).fill(chosen);
await page.keyboard.press("Escape");
const fills = await tags
  .locator("rect")
  .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("fill")));
check(
  "group and member tags take the exact live cavity colour",
  fills.every((fill) => fill === chosen),
  fills.join(", "),
);
check(
  "light cavity colours keep readable tag text",
  (await tags.first().locator("text").getAttribute("fill")) === "#20242a",
);

await groupOpacity.fill("0.42");

// A member is one row with one action on it — the eye — and a press on the
// row is the way to everything else about it, on a page of its own.
const member = group.locator('[data-page-row="nested"]').first();
const label = await member.locator('svg[role="img"]').first().getAttribute("aria-label");
const hide = member.getByLabel(`Hide ${label}`);
const hideBox = await hide.boundingBox();
const rowTag = await member.locator('svg[role="img"]').first().boundingBox();
check(
  "hiding a cavity is a header action, not a settings row",
  Math.abs(hideBox.y + hideBox.height / 2 - (rowTag.y + rowTag.height / 2)) <= 1,
);
check(
  "the eye is the row's only action",
  (await page.getByLabel(/^Frame /).count()) === 0,
);

await member.locator("button[aria-label^='Open']").first().click();
const cavityPage = page.locator(`[data-cavity-page="${label}"]`);
check("a press on a member opens that cavity's page", await cavityPage.isVisible());

const memberOpacity = cavityPage.locator(`input[aria-label="${label} opacity, as a number"]`);
check("group opacity reaches every member atomically", (await memberOpacity.inputValue()) === "0.42");

await cavityPage.getByRole("button", { name: "Marker settings" }).click();
check(
  "a cavity links directly to the shared marker settings",
  (await page.locator(".panel-header h2").textContent())?.trim() === "Cavities" &&
    (await page.locator('button[aria-controls="cavities.markers"]').getAttribute("aria-expanded")) ===
      "true",
);
check("and leaving the page lands on the list with its group open",
  (await group.getAttribute("data-open")) === "true" && (await member.isVisible()));

// Shared Fill is authoritative. A group may depart from it afterwards, but a
// global move must never appear broken because an older group value masks it.
const markerSection = page.locator('[id="cavities.markers"]');
await markerSection.locator('input[aria-label="Fill, as a number"]').fill("0.67");
await member.locator("button[aria-label^='Open']").first().click();
const sharedValue = await memberOpacity.inputValue();
check(
  "shared fill replaces stale group and cavity opacity overrides",
  sharedValue === "0.67",
  sharedValue,
);

await browser.close();
console.log(checks.join("\n"));
process.exit(checks.some((line) => line.startsWith("FAIL")) ? 1 : 0);
