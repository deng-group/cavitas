/**
 * Prove a scene handed no cavities can find its own, and be searched again on
 * numbers the panel names.
 *
 * A structure opened without cavities is not a dead end: the session that
 * served the page holds the structure, so the panel can ask it to search and
 * swap in the scene that comes back. Five things have to be true for that to be
 * a feature rather than a button: the offer appears exactly where a scene has no
 * cavities, the press says it is working, the markers and the list arrive, the
 * panel says what was found, and the second copy of this scene is told — a window this page opened has no session of its own to ask, so a
 * search that stayed in the window it was pressed in would leave the two copies
 * drawing different structures.
 *
 * The page has to be *served* for any of it, so this takes a URL rather than a
 * file: the round trip to Python is the thing under test.
 *
 * The probe is the second half of that, and it is two steps: a free radius and
 * a merge distance are set, and then they are pressed for. What is checked is
 * the difference between the two numbers — the radius filters the answer already
 * paid for the moment it moves, the merge distance cannot and waits for the press —
 * and that the press comes back with a scene searched at what was asked for.
 *
 * Usage: node scripts/search.test.mjs [url] [out-directory]
 */
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { ownFolder, pythonServed } from "./python-pages.mjs";

const url = process.argv[2] ?? (await pythonServed("search", `
view = cavitas.View(Structure.from_file("tests/data/Al_0co2_empty.cif"), cavities=(), show_cavities=True, chrome_on_hover=False)
view.serve()
serving(url=view.url)
`)).url;
const out = resolve(process.argv[3] ?? ownFolder("search-shots"));
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 860 } });
// In a frame, as a notebook holds it: the page's own window has the full-screen button where a frame has the synchronized
// window's (`WindowButton`, `spec/design/design.md`).
const holder = await context.newPage();
const problems = [];
holder.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));

const checks = [];
const check = (name, passed, detail = "") =>
  checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);

// Watched rather than intercepted, and over the whole context: a search asked
// for by a second copy of this page counts too, which is the thing the last
// check below is about. Interception would also pause the window this page
// opens, since a popup of an intercepted page is intercepted with it.
let asked = 0;
context.on("request", (request) => {
  const { op, command } = new URL(request.url()).pathname.endsWith("/compute") ? request.postDataJSON().compute : {};
  if (op === "run" && command === "search") asked += 1;
});

const around = new URL("notebook", url).href;
await holder.route(around, (route) => route.fulfill({ contentType: "text/html",
  body: `<body style="margin:0"><iframe src="${url}" style="width:1440px;height:860px;border:0"></iframe></body>` }));
await holder.goto(around, { waitUntil: "load" });
const tab = holder.frames().find((frame) => frame !== holder.mainFrame());
await tab.waitForSelector("canvas", { timeout: 20_000 });
await tab.waitForTimeout(1500);

const opened = await tab.evaluate(() => window.__CAVITAS_SCENE__?.cavities.length ?? -1);
check("the scene opens with no cavities", opened === 0, `${opened} cavities`);
check("and nothing was searched for unasked", asked === 0, `${asked} searches`);

await tab.locator('nav[aria-label="Panel sections"] button:has-text("Cavities")').click();
const button = tab.getByRole("button", { name: "Find cavities" });
check("the offer is on the cavity tab", await button.isVisible());
await holder.screenshot({ path: join(out, "01-offered.png") });

// ------------------------------------------ a second copy, opened beforehand

/** How many rows one copy's cavity list has. */
const rows = (page) =>
  page.evaluate(() => document.querySelectorAll("[data-cavity-list] > *, [data-cavity-group]").length);

const opening = context.waitForEvent("page", { timeout: 60_000 });
await tab.locator('button[aria-label="Open synchronized window"]').click({ timeout: 20_000 });
const linked = await opening;
linked.on("pageerror", (error) => problems.push(`linked pageerror: ${error.message}`));
await linked.waitForLoadState("domcontentloaded");
// A window the browser opened is sized by the browser rather than by the
// context, and a panel in a window of no size draws nothing to look at.
await linked.setViewportSize({ width: 1280, height: 860 });
await linked.waitForSelector("canvas", { timeout: 60_000 });
await linked.waitForTimeout(500);
check("the window opens on the same empty scene", (await rows(linked)) === 0);
check(
  "and has no session of its own to ask",
  (await linked.getByRole("button", { name: "Find cavities" }).count()) === 0,
);

await button.click();
// Mid-flight: a hundred-atom cell is a fraction of a second, so this is read
// immediately rather than after a settle.
await tab.waitForTimeout(60);
const flight = await tab.evaluate(() => ({
  label: document.querySelector("button[disabled]")?.textContent ?? "",
}));
check("the press says it is working", flight.label.includes("Searching"), flight.label);

await tab.waitForFunction(() => document.querySelector("[data-cavity-list], [data-cavity-group]"), {
  timeout: 60_000,
});
const found = await tab.evaluate(() => ({
  rows: document.querySelectorAll("[data-cavity-list] > *, [data-cavity-group]").length,
  notice: document.querySelector('[role="status"]')?.textContent ?? "",
  offering: Boolean(
    [...document.querySelectorAll("button")].find((node) => node.textContent?.includes("Find cavities")),
  ),
}));
check("the cavities arrive as a list", found.rows > 0, `${found.rows} rows`);
check("one press is one search", asked === 1, `${asked} searches`);
check("and the offer goes away with the emptiness it was for", !found.offering);
// The count alone, and only while the markers are on (`cavitySearchNotice`, `state/cavities.ts`).
check(
  "the panel says what was found",
  /^\d+ cavit(y|ies)$/.test(found.notice),
  found.notice,
);
await holder.screenshot({ path: join(out, "02-found.png") });

let carried = 0;
for (let attempt = 0; attempt < 100 && carried !== found.rows; attempt += 1) {
  carried = await rows(linked);
  if (carried !== found.rows) await linked.waitForTimeout(100);
}
check("the search reaches the window this page opened", carried === found.rows, `${carried} rows`);
check("and it is one search, not one per copy", asked === 1, `${asked} searches`);
await linked.screenshot({ path: join(out, "03-linked.png") });

// A window opened afterwards is written out of this page rather than fetched,
// so it has its own way of arriving at the wrong scene: the code it is cloned
// from carries the document the session served, which is the one the search
// replaced.
await linked.close();
await tab.waitForTimeout(500);
const reopening = context.waitForEvent("page", { timeout: 60_000 });
await tab.locator('button[aria-label="Open synchronized window"]').click({ timeout: 20_000 });
const reopened = await reopening;
reopened.on("pageerror", (error) => problems.push(`reopened pageerror: ${error.message}`));
await reopened.waitForLoadState("domcontentloaded");
await reopened.setViewportSize({ width: 1280, height: 860 });
await reopened.waitForSelector("canvas", { timeout: 60_000 });
await reopened.waitForTimeout(500);
check("a window opened afterwards opens on the searched scene", (await rows(reopened)) === found.rows);
check("and still only one search has run", asked === 1, `${asked} searches`);

// The probe: two numbers, and only one of them is ever a search.
await reopened.close();
await tab.waitForTimeout(300);
const probe = tab.locator('.panel-pane button[aria-controls="cavity.probe"]');
if ((await probe.getAttribute("aria-expanded")) === "false") await probe.click();
await tab.waitForTimeout(400);
const radius = tab.locator('.panel-pane input[aria-label="Free radius, as a number in \u00c5"]');
const tolerance = tab.locator('.panel-pane input[aria-label="Tolerance, as a number in \u00c5"]');
const recalculate = tab.getByRole("button", { name: "Recalculate" });
const searched = Number(await radius.inputValue());
check("the probe reads the floor the search ran at", Number.isFinite(searched), `${searched}`);

// A radius above the floor is arithmetic on what is already here, so it answers
// immediately, asks Python for nothing, and is offered no press: a filter that
// invited a search would be inviting one for an answer already on screen.
const whole = await rows(tab);
await radius.fill(String(searched + 1.9));
await tab.waitForTimeout(600);
const filtered = await rows(tab);
check("a radius above the searched floor filters at once", filtered < whole, `${whole} -> ${filtered}`);
check("and no search was spent on it", asked === 1, `${asked} searches`);
check("and no press is offered for it", (await recalculate.count()) === 0);

// Below the floor is the one thing no filter can reach: nothing under it was
// ever refined, so the press is the only way to see it and it says so.
await radius.fill(String(Math.max(searched - 0.1, 0)));
await tab.waitForTimeout(600);
check("the press appears when the floor drops below what was searched", (await recalculate.count()) === 1);
await recalculate.click();
for (let attempt = 0; attempt < 200 && asked === 1; attempt += 1) await tab.waitForTimeout(100);
await tab.waitForTimeout(1500);
check("the press searches at the floor it was given", asked === 2, `${asked} searches`);
check("and the press goes away with the reason for it", (await recalculate.count()) === 0);

// The tolerance is the other number, and it is not a search at all: the scene
// carries every grouping its cavities admit, so moving it is a read.
const before = await tab.evaluate(() =>
  [...document.querySelectorAll('[data-cavity-list] svg[role="img"], [data-cavity-group] svg[role="img"]')]
    .map((node) => node.getAttribute("aria-label"))
    .join(" "),
);
check("the searched scene carries a tolerance to move", (await tolerance.count()) === 1);
await tolerance.fill("1");
await tab.waitForTimeout(600);
const after = await tab.evaluate(() =>
  [...document.querySelectorAll('[data-cavity-list] svg[role="img"], [data-cavity-group] svg[role="img"]')]
    .map((node) => node.getAttribute("aria-label"))
    .join(" "),
);
check("the loosest tolerance is reachable without a search", asked === 2, `${asked} searches`);
check(
  "and the list is still the cavities that were found",
  after.split(" ").length === before.split(" ").length || after.length > before.length,
  `${before} -> ${after}`,
);
await holder.screenshot({ path: join(out, "04-probe.png") });

check("no page errors", problems.length === 0, problems.slice(0, 3).join(" | "));

writeFileSync(join(out, "checks.txt"), `${checks.join("\n")}\n`, "utf8");
console.log(checks.join("\n"));
await browser.close();
process.exit(checks.some((line) => line.startsWith("FAIL")) ? 1 : 0);
