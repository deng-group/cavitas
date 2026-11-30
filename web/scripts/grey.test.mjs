/**
 * A notebook split draws its scene, on a screen scaled as Windows scales one,
 * and draws it again after the browser takes its context away.
 *
 * Scaled past 100%, the page's canvas changes density when the first pane
 * attaches and redraws every pane at once; the copy a sandboxed pane once
 * sent its page threw, its first frame — the whole scene — was lost, and the
 * split stood grey with its chrome standing until a resize.
 *
 * Chromium keeps 16 live contexts a process and takes the oldest for the
 * seventeenth, and never hands it back on its own, even once slots free. In
 * VS Code every open notebook's viewers share that cap, so a split could open,
 * draw, lose its context to another notebook and stay grey with its chrome
 * still standing. `gl/visibility.ts` asks again for a context taken while seen.
 */
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const REPO = resolve(import.meta.dirname, "../..");
const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(
    `${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`,
  );
};

const cell = execFileSync(
  "python",
  [
    "-c",
    `
import sys
from pymatgen.core import Structure
import cavitas
base = Structure.from_file("tests/data/Al_0co2_empty.cif")
def band(name):
    return cavitas.View([(base.copy(), {"locator": f"{i:02d}", "image": i}) for i in range(3)],
                        query=f"{name} band", sort="image", title=name, height=400, width="900px")
sys.stdout.write(cavitas.Split(band("left"), band("right"), height=400, width="900px")._repr_html_())
`,
  ],
  { cwd: REPO, maxBuffer: 256 * 1024 * 1024 },
).toString();

const host = resolve(REPO, "evicted.test.html");
process.on("exit", () => rmSync(host, { force: true }));
writeFileSync(
  host,
  `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0">${cell}</body></html>`,
  "utf-8",
);

const browser = await chromium.launch();
for (const scale of [1, 2]) {
  const page = await browser.newPage({
    viewport: { width: 1000, height: 600 },
    deviceScaleFactor: scale,
  });
  await page.addInitScript(() => {
    window.__CAVITAS_RENDERER__ = "webgl";
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(pathToFileURL(host).href);
  const shell = () =>
    page.frames().find((frame) => frame.parentFrame() === page.mainFrame());
  const canvas = async () =>
    shell().evaluate(() => {
      const element = document.querySelector(".shell-canvas");
      const gl = element.getContext("webgl2");
      if (gl.isContextLost()) return { lost: true, drawn: 0 };
      const pixels = new Uint8Array(element.width * element.height * 4);
      gl.readPixels(
        0,
        0,
        element.width,
        element.height,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        pixels,
      );
      let drawn = 0;
      for (let i = 0; i < pixels.length; i += 4)
        if (pixels[i] > 150 && pixels[i + 1] < 100 && pixels[i + 3] > 0)
          drawn += 1;
      return { lost: false, drawn };
    });

  await page.waitForTimeout(4000);
  const before = await canvas();
  check(
    `at ${scale}x the split draws its oxygens`,
    !before.lost && before.drawn > 1000,
    `${before.drawn} red pixels`,
  );

  await page.evaluate(() => {
    window.hogs = Array.from({ length: 16 }, () =>
      document.createElement("canvas").getContext("webgl2"),
    );
  });
  await page.waitForTimeout(3000);
  const after = await canvas();
  check("the context taken while on screen is asked back", !after.lost);
  check(
    "and the split draws again",
    after.drawn > before.drawn * 0.9,
    `${after.drawn} red pixels, ${before.drawn} before`,
  );
  check("no page errors", errors.length === 0, errors.join("; "));
  await page.close();
}

await browser.close();
process.exit(checks.every(Boolean) ? 0 : 1);
