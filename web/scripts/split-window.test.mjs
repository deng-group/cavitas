/**
 * A split page's synchronized window, in a real browser.
 *
 * The page is served inside a frame, as a notebook shows it, so its window
 * control opens a synchronized window rather than going full screen; the
 * window is a popup here, which is the route a notebook host that allows one
 * takes. Then each thing the two copies share is changed on one side and read
 * on the other: the arrangement, which panes are drawn, a pane's camera, a step
 * of the playhead, playing and stopping, and a hand on the rail.
 */
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { pane } from "./panes.mjs";

const REPO = resolve(import.meta.dirname, "../..");
const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

const split_html = execFileSync(
  "python",
  [
    "-c",
    `
import sys
from pymatgen.core import Structure
import cavitas
base = Structure.from_file("tests/data/Al_0co2_empty.cif")
def band(count, reach, name):
    frames = []
    for index in range(count):
        frame = base.copy()
        frame.translate_sites(range(len(frame)), [0, 0, reach * index / count], frac_coords=False)
        frames.append((frame, {"locator": f"{index:02d}", "image": index}))
    return cavitas.View(frames, query=f"{name} band", sort="image", title=name)
page = cavitas.Split(band(3, 0.3, "short"), band(5, 0.6, "long"), band(3, 0.6, "sparse"), align={"sparse": [0, 2, 4]})
sys.stdout.write(page.page_html())
`,
  ],
  { cwd: REPO, maxBuffer: 64 * 1024 * 1024 },
).toString();

const escaped = split_html.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
const outer = `<!doctype html><meta charset="utf-8"><body style="margin:0"><iframe style="border:0;width:1000px;height:700px" srcdoc="${escaped}"></iframe></body>`;
const server = createServer((_, response) => {
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  response.end(outer);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
await page.goto(`http://127.0.0.1:${server.address().port}/`);

const shellOf = (target) => (target === page ? target.frames()[1] : target.mainFrame());
const panesOf = (target) => [0, 1, 2].map((index) => pane(shellOf(target), index));
const ready = async (target) => {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const panes = panesOf(target);
    const up = await Promise.all(panes.map((frame) => frame.evaluate(() => Boolean(window.cavitas?.renderer())).catch(() => false)));
    if (panes.length === 3 && up.every(Boolean)) return;
    await target.waitForTimeout(200);
  }
  throw new Error("the panes never came up");
};
const height = (target, index) => panesOf(target)[index].evaluate(() => window.cavitas.points()[0][2]);
const turn = (target, index) => panesOf(target)[index].evaluate(() => window.cavitas.renderer().getView().slice(4, 8));
const cells = (target) =>
  shellOf(target).$$eval(".shell-pane", (elements) =>
    elements.map((element) => (element.style.visibility === "hidden" ? null : [element.offsetLeft, element.offsetTop])),
  );
await ready(page);

// A panel changed before the window opens is how the window's pane opens.
await panesOf(page)[2].evaluate(() => window.cavitas.setPanel(true));
await page.waitForTimeout(300);
const panelOpen = (target, index) => panesOf(target)[index].locator(".panel-frame-open").count().then((count) => count > 0);

const button = shellOf(page).locator('button[aria-label="Open synchronized window"]');
check("in a notebook's frame the page's row offers a synchronized window", (await button.count()) === 1);
const opening = page.waitForEvent("popup");
await button.click();
const popup = await opening;
popup.on("pageerror", (error) => errors.push(`popup: ${String(error)}`));
await ready(popup);
await popup.waitForTimeout(500);

check("each pane in the window opens on its panel as the page's pane has it", (await panelOpen(popup, 2)) && !(await panelOpen(popup, 1)));
await panesOf(page)[1].evaluate(() => window.cavitas.setPanel(true));
await popup.waitForTimeout(800);
check("a pane's panel changed on the page changes the same pane in the window", await panelOpen(popup, 1));
await panesOf(popup)[0].evaluate(() => window.cavitas.setPanel(true));
await page.waitForTimeout(800);
check("and one changed in the window changes the page's", (await panelOpen(page, 0)) && (await panelOpen(popup, 0)));
await Promise.all([0, 1, 2].map((index) => panesOf(page)[index].evaluate(() => window.cavitas.setPanel(false))));
await popup.waitForTimeout(800);
check("every pane keeps its own: closing them on the page closes them in the window",
  (await Promise.all([0, 1, 2].map((index) => panelOpen(popup, index)))).every((open) => !open));

const choose = async (target, selector) => {
  await shellOf(target).locator('button[aria-label="Panes and camera link"]').click();
  await shellOf(target).locator(selector).click();
  await target.keyboard.press("Escape");
  await target.waitForTimeout(600);
};

await choose(popup, '[role="radio"]:has-text("3×1")');
const stacked = await cells(page);
check(
  "an arrangement chosen in the window is the page's too",
  stacked.every((cell) => cell && cell[0] === 0) && stacked[0][1] < stacked[1][1] && stacked[1][1] < stacked[2][1],
  JSON.stringify(stacked),
);
await choose(page, '.rate-preset:has-text("short")');
const put = await cells(popup);
check("a pane put away on the page is put away in the window", put[0] === null && put[1] !== null, JSON.stringify(put));
await choose(page, '.rate-preset:has-text("short")');

const box = await (await panesOf(page)[1].frameElement()).boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.mouse.down();
for (let step = 1; step <= 8; step += 1) {
  await page.mouse.move(box.x + box.width / 2 + step * 10, box.y + box.height / 2 + step * 6);
}
await page.mouse.up();
await popup.waitForTimeout(800);
const [here, there] = [await turn(page, 1), await turn(popup, 1)];
check(
  "a pane turned on the page is turned alike in the window",
  here.every((value, index) => Math.abs(value - there[index]) < 1e-4) && Math.abs(here[3] - 1) > 1e-3,
  `${here.map((value) => value.toFixed(4))} | ${there.map((value) => value.toFixed(4))}`,
);

await shellOf(popup).locator(".strip-toggle").focus();
await popup.keyboard.press("ArrowRight");
await page.waitForTimeout(1800);
const stepped = [await height(page, 1), await height(popup, 1)];
const origin = await panesOf(page)[1].evaluate(() => window.cavitas.points()[0][2]);
check("a step taken in the window walks the page's panes there too", Math.abs(stepped[0] - stepped[1]) < 1e-6, stepped.join(" "));

const spy = (target) =>
  shellOf(target).evaluate(() => {
    const lines = window.__cavitasLines;
    const receive = lines[1];
    lines[1] = (message) => {
      if (message.kind === "motion" && message.motion.kind === "play") window.__played = JSON.stringify(message.motion.clock);
      receive(message);
    };
  });
await spy(page);
await spy(popup);
const played = (target) => shellOf(target).evaluate(() => window.__played ?? "");
await popup.keyboard.press(" ");
await page.waitForTimeout(500);
const together = [];
for (let sample = 0; sample < 5; sample += 1) {
  together.push(await Promise.all([height(page, 1), height(popup, 1)]));
  await page.waitForTimeout(170);
}
const playingHere = await shellOf(page).locator('button[aria-label^="Stop playback"]').count();
const clocks = [await played(page), await played(popup)];
check(
  "played in the window, the page plays on the same clock, and moves",
  playingHere === 1 && clocks[0] !== "" && clocks[0] === clocks[1] && new Set(together.map(([value]) => value.toFixed(4))).size >= 3,
  `${clocks[0]} ${clocks[0] === clocks[1] ? "=" : "≠"} ${clocks[1]}; ${together.map(([value]) => value.toFixed(3)).join(" ")}`,
);
await shellOf(page).locator(".strip-toggle").focus();
await page.keyboard.press(" ");
await page.waitForTimeout(1800);
const stopped = [await height(page, 1), await height(popup, 1)];
check("stopped on the page, the window stops where the page did", Math.abs(stopped[0] - stopped[1]) < 1e-6, stopped.join(" "));

const track = await shellOf(popup).locator(".frame-rail-track").boundingBox();
await popup.mouse.move(track.x + track.width / 2, track.y);
await popup.mouse.down();
const followed = [];
for (let step = 1; step <= 12; step += 1) {
  await popup.mouse.move(track.x + track.width / 2, track.y + (track.height * 0.5 * step) / 12);
  await page.waitForTimeout(120);
  followed.push((await height(page, 1)).toFixed(5));
}
await popup.mouse.up();
check(
  "a hand on the window's rail moves the page's panes between their frames",
  new Set(followed).size >= 6,
  `${new Set(followed).size} heights: ${followed.join(" ")} (origin ${origin.toFixed(5)})`,
);

check("nothing raised in either copy", errors.length === 0, errors.slice(0, 2).join(" | "));
await browser.close();
server.close();
process.exit(checks.every(Boolean) ? 0 : 1);
