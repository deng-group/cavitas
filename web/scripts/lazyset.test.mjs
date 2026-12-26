/**
 * Prove a set too large to carry still works, and that the rows say so.
 *
 * A set of five to fifty members rides in the page whole. A set of ten
 * thousand would be two hundred megabytes, so the page carries the list and
 * asks for a structure when somebody opens one. Three things have to be true
 * for that to be a feature rather than a regression: nothing is fetched for a
 * member nobody looked at, the row shows that it is being opened while the
 * answer is in flight, and a member that cannot be fetched says so instead of
 * leaving the scene on the wrong structure.
 *
 * The page has to be *served* for any of it, so this takes a URL rather than a
 * file: the fetch is the thing under test.
 *
 * Usage: node scripts/lazyset.test.mjs [url] [out-directory]
 */
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { ownFolder, pythonServed } from "./python-pages.mjs";

const url = process.argv[2] ?? (await pythonServed("lazyset", `
base = Structure.from_file("tests/data/Al_0co2_empty.cif")
items = []
for index in range(5):
    member = base.copy()
    member.translate_sites(range(len(member)), [0.02 * index, 0, 0])
    items.append((member, {"locator": f"member {index}", "margin": 0.1 * index}))
view = cavitas.View(items, query="every one", embed=False, chrome_on_hover=False)
view.serve()
serving(url=view.url)
`)).url;
const out = resolve(process.argv[3] ?? ownFolder("lazyset-shots"));
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
const tab = await (await browser.newContext({ viewport: { width: 1440, height: 860 } })).newPage();
const problems = [];
tab.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));

const checks = [];
const check = (name, passed, detail = "") =>
  checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);

// Held back deliberately, so the row's own "opening" state is observable
// rather than a frame that flickers past on a fast loopback answer.
let asked = 0;
let hold = 900;
await tab.route("**/item", async (route) => {
  asked += 1;
  await new Promise((done) => setTimeout(done, hold));
  await route.continue();
});

await tab.goto(url, { waitUntil: "load" });
await tab.waitForSelector("canvas", { timeout: 20_000 });
await tab.waitForTimeout(2500);

const manifest = await tab.evaluate(() => {
  const held = window.__CAVITAS_SELECTION__;
  return held
    ? {
        members: held.items.length,
        embedded: held.documents.filter(Boolean).length,
        carried: held.documents.map((document) => document !== null),
        manifestBytes: JSON.stringify({ ...held, documents: [] }).length,
      }
    : null;
});
check("the page carries a set", Boolean(manifest), JSON.stringify(manifest?.carried));
if (!manifest) {
  console.log(checks.join("\n"));
  await browser.close();
  process.exit(1);
}

check(
  "only what fits rides in the page",
  manifest.embedded < manifest.members && manifest.embedded >= 1,
  `${manifest.embedded} of ${manifest.members}`,
);
check(
  "the scene the page opens on is always one of them",
  manifest.carried[0] === true,
  "a page that opened on nothing would wait for a server it may not have",
);
check("nothing is fetched for a member nobody opened", asked === 0, `${asked} fetches`);

const forward = tab.locator('.strip-steps button[aria-label^="Next"]');
await forward.click();
// Mid-flight: the answer is held back, so this is the row's loading state.
await tab.waitForTimeout(350);
const flight = await tab.evaluate(() => ({
  states: [...document.querySelectorAll("li[data-state]")].map((li) => li.getAttribute("data-state")),
  busy: document.querySelectorAll('li[aria-busy="true"]').length,
  says: [...document.querySelectorAll("li[data-state='loading']")].map((li) => li.textContent),
}));
check("the row says it is being opened", flight.states[1] === "loading", JSON.stringify(flight.states));
check("and says so to a screen reader", flight.busy === 1, `${flight.busy} busy rows`);
check("in words as well as in state", (flight.says[0] ?? "").includes("opening"), flight.says[0] ?? "");
await tab.screenshot({ path: join(out, "01-opening.png") });

await tab.waitForTimeout(1600);
const arrived = await tab.evaluate(() => ({
  states: [...document.querySelectorAll("li[data-state]")].map((li) => li.getAttribute("data-state")),
  sites: window.__CAVITAS_SELECTION__.documents[1]?.sites.length ?? 0,
}));
check("the member arrives and is kept", arrived.sites > 0, `${arrived.sites} sites`);
check("and the row goes back to being a row", arrived.states[1] === "selected", JSON.stringify(arrived.states));
check("one step is one fetch", asked === 1, `${asked} fetches`);
await tab.screenshot({ path: join(out, "02-arrived.png") });

// Stepping back to a member already fetched costs nothing more.
await tab.locator('.strip-steps button[aria-label^="Previous"]').click();
await tab.waitForTimeout(500);
await forward.click();
await tab.waitForTimeout(700);
check("a member already fetched is not fetched again", asked === 1, `${asked} fetches`);

// A member that cannot be fetched says so, rather than leaving the scene on
// the wrong structure with no sign that anything went wrong.
hold = 0;
await tab.unroute("**/item");
await tab.route("**/item", (route) => route.abort());
await forward.click();
await tab.waitForTimeout(1200);
const broken = await tab.evaluate(() => ({
  states: [...document.querySelectorAll("li[data-state]")].map((li) => li.getAttribute("data-state")),
  says: [...document.querySelectorAll("li[data-state='error']")].map((li) => li.textContent),
}));
check("a member that cannot be opened says so", broken.states[2] === "error", JSON.stringify(broken.states));
check("in words, not in colour alone", (broken.says[0] ?? "").includes("unavailable"), broken.says[0] ?? "");
await tab.screenshot({ path: join(out, "03-unavailable.png") });

check("no page errors", problems.length === 0, problems.slice(0, 3).join(" | "));

writeFileSync(join(out, "checks.txt"), `${checks.join("\n")}\n`, "utf8");
console.log(checks.join("\n"));
await browser.close();
process.exit(checks.some((line) => line.startsWith("FAIL")) ? 1 : 0);
