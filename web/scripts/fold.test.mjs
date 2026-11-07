/**
 * A split page's row, folding as its first pane narrows.
 *
 * Five bands side by side, as a notebook cell draws a comparison, at widths
 * that leave the first pane less and less room beside the row. The row puts
 * its pieces away one at a time — the frame arrows, the window's control, the
 * transport — so the first pane keeps its panel button in its own corner, and
 * what the row put away is found in the page's settings.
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

const page_html = execFileSync(
  "python",
  [
    "-c",
    `
import sys
from pymatgen.core import Structure
import cavitas
base = Structure.from_file("tests/data/Al_0co2_empty.cif")
def band(name):
    frames = []
    for index in range(3):
        frame = base.copy()
        frame.translate_sites(range(len(frame)), [0, 0, 0.1 * index], frac_coords=False)
        frames.append((frame, {"locator": f"{index:02d}", "image": index}))
    return cavitas.View(frames, query=f"{name} band", sort="image", title=name)
sys.stdout.write(cavitas.Split(*(band(f"p{index}") for index in range(5))).page_html())
`,
  ],
  { cwd: REPO, maxBuffer: 64 * 1024 * 1024 },
).toString();

const server = createServer((_, response) => {
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  response.end(page_html);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch();
const errors = [];

const shown = (page, selector) => page.locator(`.strip-controls ${selector}`).first().isVisible();

let previous = -1;
for (const width of [2400, 1700, 1300, 1000]) {
  const page = await browser.newPage({ viewport: { width, height: 600 } });
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(url);
  await page.locator(".strip-controls").waitFor();
  await page.waitForTimeout(1500);
  const folded = Number(await page.evaluate(() => document.querySelector(".shell")?.dataset.fold ?? 0));
  const dropped = await pane(page, 0).evaluate(() => document.documentElement.hasAttribute("data-corner-under"));
  check(`at ${width}px the row folds no less than it did wider, and the first pane keeps its corner`, folded >= previous && !dropped, `fold ${folded}`);
  check(
    `at ${width}px the list's button and the settings always stand`,
    (await shown(page, ".strip-toggle")) && (await shown(page, 'button[aria-label="Panes and camera link"]')),
  );
  previous = folded;

  if (width === 1000) {
    check("the narrowest row has put all three pieces away", folded === 3, `fold ${folded}`);
    check(
      "and none of them stands in it",
      !(await shown(page, ".strip-steps")) && !(await shown(page, ".window-toggle")) && !(await shown(page, ".playback-split")),
    );
    await page.locator('button[aria-label="Panes and camera link"]').click();
    const popover = page.locator('[role="dialog"][aria-label="Panes and camera link"]');
    check("the settings carry the transport the row put away", (await popover.locator('button[aria-label="Play frames (space)"]').count()) === 1);
    check("and its rate", (await popover.locator('input[aria-label="Frames a second"]').count()) === 1);
    check("and the window's control", (await popover.locator('button[aria-label="Open synchronized window"], button[aria-label="Enter full screen"]').count()) === 1);
  }
  if (width === 2400) {
    check("a row with room folds nothing", folded === 0, `fold ${folded}`);
    await page.locator('button[aria-label="Panes and camera link"]').click();
    const popover = page.locator('[role="dialog"][aria-label="Panes and camera link"]');
    check("and its settings carry nothing the row still holds", (await popover.locator('button[aria-label="Play frames (space)"]').count()) === 0);
  }
  await page.close();
}

check("nothing raised on the page", errors.length === 0, errors.slice(0, 2).join(" | "));

await browser.close();
server.close();
process.exit(checks.every(Boolean) ? 0 : 1);
