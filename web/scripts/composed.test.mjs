/**
 * Prove a set whose members are sequences works, and that the playhead resets.
 *
 * The two features are meant to compose without either special-casing the
 * other, which is the evidence the split between them is in the right place.
 * So: pick a member, play it, pick another, and the frames are the second
 * member's — because frame thirty-seven of one structure has nothing to do
 * with frame thirty-seven of another, and a playhead that stayed put would be
 * pointing at a coincidence.
 *
 * Usage: node scripts/composed.test.mjs [page.html] [out-directory]
 */
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { ownFolder, pythonPage } from "./python-pages.mjs";

const page = process.argv[2] ?? pythonPage("composed", `
base = Structure.from_file("tests/data/Al_0co2_empty.cif")
def run(count):
    return cavitas.Trajectory(base, np.array([base.cart_coords + [0, 0, 0.1 * index] for index in range(count)]))
view = cavitas.View([(run(6), {"locator": "six"}), (run(9), {"locator": "nine"})], query="every run", chrome_on_hover=False)
(out / "page.html").write_text(view.page_html())
`);
const out = resolve(process.argv[3] ?? ownFolder("composed-shots"));
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
const tab = await (await browser.newContext({ viewport: { width: 1440, height: 860 } })).newPage();
const problems = [];
tab.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));

const checks = [];
const check = (name, passed, detail = "") =>
  checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);

await tab.goto(pathToFileURL(resolve(page)).href, { waitUntil: "networkidle" });
await tab.waitForSelector("canvas", { timeout: 20_000 });
await tab.waitForTimeout(2500);

const carried = await tab.evaluate(() => ({
  members: window.__CAVITAS_SELECTION__?.items.length ?? 0,
  frames: (window.__CAVITAS_SELECTION__?.documents ?? []).map((d) => d?.frames?.count ?? 0),
}));
check(
  "each member carries its own sequence",
  carried.members === 2 && carried.frames[0] !== carried.frames[1],
  JSON.stringify(carried),
);

// The page's own automation handle reports what the scene on screen holds, so
// it is what says whether the frames followed the member.
const held = () => tab.evaluate(() => ({ frames: window.cavitas.frames, members: window.cavitas.members }));
const first = await held();
check("the first member's frames are the ones on screen", first.frames === carried.frames[0], JSON.stringify(first));

// Step it off zero, then move to the next member. The playhead is read off the
// rail, which is the one place it is shown: there is no frame field in the
// settings panel and there must never be one again.
const frameNow = () => tab.locator(".frame-rail").getAttribute("aria-valuenow");
await tab.evaluate(() => window.cavitas.setFrame(3));
await tab.waitForTimeout(500);
const moved = await frameNow();
check("the playhead moves within a member", moved === "4", `frame ${moved}`);
await tab.screenshot({ path: join(out, "01-member-one-playing.png") });

// The arrows step the one playhead, which is inside the member that is open (`state/frame-list.ts`); a member is chosen by its row.
await tab.locator(".strip-list li").nth(1).locator("button").first().click();
await tab.waitForTimeout(1500);
const second = await held();
check(
  "the second member's frames replace the first member's",
  second.frames === carried.frames[1],
  `${first.frames} then ${second.frames}`,
);
const reset = await frameNow();
check("and the playhead resets rather than carrying over", reset === "1", `frame ${reset}`);
await tab.screenshot({ path: join(out, "02-member-two.png") });

check("no page errors", problems.length === 0, problems.slice(0, 3).join(" | "));

writeFileSync(join(out, "checks.txt"), `${checks.join("\n")}\n`, "utf8");
console.log(checks.join("\n"));
await browser.close();
process.exit(checks.some((line) => line.startsWith("FAIL")) ? 1 : 0);
