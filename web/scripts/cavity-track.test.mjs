/**
 * Cavities followed through the frames of a band whose framework moves.
 *
 * The session is stood in for: its plain search answers with the band's
 * reference cavities, and a search that asks for a track answers with every
 * frame's own, in which A2 splits into A2a and A2b from frame three on and the
 * guest leaves A1 on the last frame. What is checked is what that must do on
 * the page: the markers drawn are the frame's own, the poses already set
 * survive the track arriving, the page says which cavity the guest is in, and a
 * pose can be copied to exactly the frames the guest is still in that cavity.
 *
 * Usage: node scripts/cavity-track.test.mjs   (prepares ../band.html itself)
 */
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { searchSession } from "./search-session.mjs";

const HERE = import.meta.dirname;
const PAGE = resolve(HERE, "../../band.html");
const ANSWER = resolve(HERE, "../../band-search.json");
execFileSync("node", [resolve(HERE, "prepare-band.mjs")], { stdio: "inherit" });

const ORIGIN = "http://band.test";
const answer = JSON.parse(readFileSync(ANSWER, "utf8"));
answer.document.frames.movingFramework = true;
answer.document.frames.reference = 0;

function trackFor(document) {
  const { count } = document.frames;
  const inverse = document.lattice.inverse;
  const fractional = (point) =>
    [0, 1, 2].map((column) => (point[0] * inverse[0][column] + point[1] * inverse[1][column] + point[2] * inverse[2][column] + 1) % 1);
  const tracked = (cavity, label, shift, radius, event, source) => {
    const cartesian = cavity.cartesian.map((value, axis) => value + (axis === 0 ? shift : 0));
    return { label, cartesian, fractional: fractional(cartesian), radius, boundaryImages: [], event, source };
  };
  const frames = Array.from({ length: count }, (_, frame) =>
    document.cavities.flatMap((cavity) => {
      if (cavity.label === "A2" && frame >= 3) {
        return [
          tracked(cavity, "A2a", 1.0, 1.5, frame === 3 ? "split" : "carried", frame === 3 ? ["A2"] : ["A2a"]),
          tracked(cavity, "A2b", -1.0, 1.3, frame === 3 ? "split" : "carried", frame === 3 ? ["A2"] : ["A2b"]),
        ];
      }
      return [tracked(cavity, cavity.label, 0, cavity.radius, "carried", frame ? [cavity.label] : [])];
    }),
  );
  return {
    reference: 0,
    policy: { linkOverlap: 0.3, version: 1, digest: "test" },
    labels: [...document.cavities.map((cavity) => cavity.label), "A2a", "A2b"],
    frames,
    homes: { A1: ["A1", "A1", "A1", "A1", null] },
  };
}

const checks = [];
const check = (name, passed, detail = "") =>
  checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);

const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
const context = await browser.newContext({ viewport: { width: 1360, height: 800 } });
await context.addInitScript(() => {
  window.__CAVITAS_RETURN__ = "state";
});
let tracked = 0;
let releaseTrack;
const trackHeld = new Promise((resolve) => (releaseTrack = resolve));
const session = searchSession(async (asked) => {
  const document = structuredClone(answer.document);
  if (asked.track) {
    tracked += 1;
    await trackHeld;
    document.frames.cavityTrack = trackFor(document);
  }
  return { ok: true, document };
});
await context.route(`${ORIGIN}/**`, async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname;
  if (path === "/") return route.fulfill({ contentType: "text/html", body: readFileSync(PAGE, "utf8") });
  if (path === "/compute") return route.fulfill({ json: await session(request.postDataJSON()) });
  if (path === "/pull") return route.fulfill({ contentType: "application/json", body: '{"pull":0}' });
  return route.fulfill({ contentType: "application/json", body: "{}" });
});
const tab = await context.newPage();
const problems = [];
tab.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
await tab.goto(`${ORIGIN}/`, { waitUntil: "load" });
await tab.waitForSelector("canvas", { timeout: 20_000 });
await tab.waitForTimeout(2500);

const pane = tab.locator(".panel-pane");
await pane.locator('nav button:has-text("Cavities")').click();
await tab.locator('button:has-text("Find cavities")').first().click();
await tab.waitForFunction(() => !document.body.innerText.includes("Searching"), null, { timeout: 20_000 });
await tab.waitForTimeout(600);

const drawn = () => tab.evaluate(() => Object.keys(window.cavitas.markers()).sort());
await tab.evaluate(() => window.cavitas.setFrame(3));
await tab.waitForTimeout(500);
check("before following, frame three draws the reference frame's cavities", (await drawn()).includes("A2"));

// A pose set before the track arrives must still be there after it.
await pane.locator('[data-page-row] button[aria-label$="and its guest"]').first().click();
await tab.waitForTimeout(300);
await tab.locator('input[aria-label$="offset x"]').first().fill("0.4");
await tab.evaluate(() => document.activeElement?.blur());
await tab.waitForTimeout(300);
await pane.locator('button[aria-label^="Back to cavities"]').click();
await tab.waitForTimeout(200);

check("the tab offers no follow button and says nothing about the markers",
  !(await pane.innerText()).includes("Follow cavities") && !(await pane.innerText()).includes("reference frame's cavities"));
check("pressing Find cavities with Auto search off asks for every frame's cavities, once", tracked === 1, `tracked ${tracked}`);
const auto = tab.locator('button[role="switch"][aria-label="Search every scene that opens without cavities"]');
const probe = pane.locator('button[aria-controls="cavity.probe"]');
releaseTrack();
await tab.waitForFunction(() => Object.keys(window.cavitas.markers()).includes("A2a"), null, { timeout: 20_000 }).catch(() => {});
await tab.waitForTimeout(400);

const three = await drawn();
check("frame three draws the two halves of the split cavity", three.includes("A2a") && three.includes("A2b") && !three.includes("A2"),
  three.join(" "));
await tab.evaluate(() => window.cavitas.setFrame(0));
await tab.waitForTimeout(600);
const zero = await drawn();
check("frame zero draws the cavity before it split", zero.includes("A2") && !zero.includes("A2a"), zero.join(" "));

await pane.locator('[data-page-row] button[aria-label$="and its guest"]').first().click();
await tab.waitForTimeout(300);
check("the page says which followed cavity the guest is in",
  (await tab.locator("[data-guest-home]").getAttribute("data-guest-home")) === "A1");
await tab.evaluate(() => window.cavitas.setFrame(4));
await tab.waitForTimeout(400);
check("and that it has left it on the last frame",
  (await tab.locator("[data-guest-home]").getAttribute("data-guest-home")) === "");
await tab.evaluate(() => window.cavitas.setFrame(3));
await tab.waitForTimeout(400);
check("the pose set before following survived it", (await tab.locator('input[aria-label$="offset x"]').first().inputValue()) === "0.4");

const copyHome = tab.locator('button:has-text("In A1")');
check("a pose can be copied to the frames the guest is still in A1", await copyHome.isVisible(),
  await copyHome.innerText().catch(() => "missing"));
await copyHome.click();
await tab.waitForTimeout(400);
check("which is frames nought to three and not four",
  (await tab.locator("[data-edited-frames]").getAttribute("data-edited-frames")) === "4");

await pane.locator('button[aria-label^="Back to cavities"]').click();
if ((await probe.getAttribute("aria-expanded")) === "false") await probe.click();
await auto.click();
await auto.click();
await tab.waitForTimeout(600);
check("the switch carries no busy sweep", (await auto.locator(".animate-sweep").count()) === 0 && (await auto.getAttribute("aria-busy")) === null);
check("turning the switch on and off again does not follow the same scene twice", tracked === 1, `tracked ${tracked}`);

check("nothing threw", problems.length === 0, problems.join("; "));
console.log(checks.join("\n"));
await browser.close();
process.exit(checks.some((line) => line.startsWith("FAIL")) ? 1 : 0);
