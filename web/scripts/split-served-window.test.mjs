/**
 * A split page's synchronized window as a notebook host opens it: fetched from
 * the session hub beside the kernel, rather than written into a popup.
 *
 * The hub serves every window from one address, so the browser keeps one
 * record for all of them, and it allows that address six connections. The
 * window must open each pane on what the page it copies sent, never on that
 * record, and must hold one stream to the hub however many panes it has.
 */
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { pane } from "./panes.mjs";

const REPO = resolve(import.meta.dirname, "../..");
const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

const PANES = 3;
const python = spawn(
  "python",
  [
    "-c",
    `
import sys
from pymatgen.core import Structure
import cavitas
views = [cavitas.View(Structure.from_file(f"tests/data/Al_0co2_{name}.cif"), title=f"{name} {index}", cavities=False)
         for index, name in enumerate(["empty", "optimized", "empty"][:${PANES}])]
print(cavitas.Split(*views).open_link(), flush=True)
sys.stdin.read()
`,
  ],
  { cwd: REPO, stdio: ["pipe", "pipe", "inherit"] },
);
process.on("exit", () => python.kill());
const url = await new Promise((done) => createInterface({ input: python.stdout }).once("line", done));

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1200, height: 700 } });
await context.addInitScript(() => {
  const Original = window.EventSource;
  window.__streams = 0;
  window.EventSource = class extends Original {
    constructor(...args) {
      super(...args);
      window.__streams += 1;
    }
  };
});
const page = await context.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));

// What a page served from this address once left: every setting shared, on dark, panels open.
await page.goto(new URL("/", url).href);
await page.evaluate(() =>
  localStorage.setItem(
    "cavitas:viewer-state:v3",
    JSON.stringify({
      version: 4,
      enabled: true,
      sharedAt: Date.now(),
      settings: { background: "#181818", syncSettings: "all", panelOpen: true },
      forced: { background: "#181818" },
      scenes: {},
    }),
  ),
);

await page.goto(url);
const panes = Array.from({ length: PANES }, (_, index) => pane(page, index));
for (let attempt = 0; attempt < 100; attempt += 1) {
  const up = await page.evaluate(() => (window.cavitas?.panes ?? []).filter((handle) => handle?.renderer()).length);
  if (up === PANES) break;
  await page.waitForTimeout(200);
}
await page.waitForTimeout(800);

const grounds = await Promise.all(panes.map((one) => one.evaluate(() => window.cavitas.settings().background)));
check("every pane opens on the page's own background, not the address's stored one", grounds.every((ground) => ground === "#ffffff"), grounds.join(" "));
const open = await Promise.all(panes.map((one) => one.evaluate(() => window.cavitas.settings().panelOpen)));
check("every pane opens with its panel closed", open.every((on) => on === false), open.join(" "));
const streams = await page.evaluate(() => window.__streams);
check(`a window of ${PANES} panes holds one stream to the hub`, streams === 1, `${streams} streams`);

check("nothing raised", errors.length === 0, errors.join(" | "));
await browser.close();
python.stdin.end();
const failed = checks.filter((passed) => !passed).length;
console.log(`\n${checks.length - failed}/${checks.length} passed`);
process.exit(failed ? 1 : 0);
