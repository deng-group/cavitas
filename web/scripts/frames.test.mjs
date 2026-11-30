/**
 * Sixty exported views in sixty same-origin frames of one page, as a board lays them.
 *
 * A browser keeps sixteen live WebGL contexts per renderer process and takes the oldest away for the seventeenth, and
 * same-origin frames share their host's process. The frames draw through the one context the top window holds
 * (`gl/frames.ts`): none may be lost, every viewer must draw its atoms, and a frame that goes gives its GPU objects
 * back. `CAVITAS_BACKEND=webgl|webgpu` asks the pages for a backend and `CAVITAS_NOGPU=1` takes `navigator.gpu` away; the
 * default is whatever cavitas picks (WebGPU where the browser has it, WebGL otherwise).
 */
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO = resolve(import.meta.dirname, "../..");
const FRAMES = Number(process.env.CAVITAS_FRAMES ?? 60);
const BACKEND = process.env.CAVITAS_BACKEND ?? "";
const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

const folder = mkdtempSync(join(tmpdir(), "cavitas-frames-"));
execFileSync(
  process.env.CAVITAS_PYTHON ?? "/home/li.fuzhi/venv312-gpu/bin/python3",
  [
    "-c",
    `
import cavitas
for index in range(${FRAMES}):
    view = cavitas.View("tests/data/Al_0co2_empty.cif", title=f"v{index}", height=300, width="320px", camera_angles=(index * 6, 20, 0))
    view.export("${folder}/v" + str(index) + ".html")
`,
  ],
  { cwd: REPO, maxBuffer: 256 * 1024 * 1024, env: { ...process.env, PYTHONPATH: REPO } },
);

const frames = [];
for (let index = 0; index < FRAMES; index += 1) frames.push(`<iframe id="f${index}" src="v${index}.html" width="320" height="300" style="border:0"></iframe>`);
const hostPage = `<!doctype html><html><body style="margin:0">${frames.join("")}</body></html>`;
const server = createServer((request, response) => {
  const name = request.url === "/" ? "" : request.url.slice(1).split("?")[0];
  if (!name) {
    response.setHeader("content-type", "text/html");
    response.end(hostPage);
    return;
  }
  response.setHeader("content-type", "text/html");
  response.end(readFileSync(join(folder, name)));
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${server.address().port}/`;

const args = (process.env.CHROME_ARGS ?? "").split(" ").filter(Boolean);
const browser = await chromium.launch({ args });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await context.addInitScript(([backend, nogpu]) => {
  if (backend) window.__CAVITAS_RENDERER__ = backend;
  if (nogpu) Object.defineProperty(Navigator.prototype, "gpu", { value: undefined, configurable: true });
  const top = window.top;
  top.__gpuStats ??= { devices: 0, gpuContexts: 0 };
  if (window.GPUAdapter) {
    const requestDevice = GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.requestDevice = function (...args) {
      top.__gpuStats.devices += 1;
      return requestDevice.apply(this, args);
    };
  }
  const own = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    if (kind === "webgpu") top.__gpuStats.gpuContexts += 1;
    return own.call(this, kind, ...rest);
  };
  if (window.top !== window) return;
  const stats = { made: 0, lost: 0 };
  window.__glStats = stats;
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    const made = getContext.call(this, kind, ...rest);
    if (made && /webgl/.test(kind) && !this.__counted) {
      this.__counted = true;
      stats.made += 1;
      this.addEventListener("webglcontextlost", () => (stats.lost += 1));
    }
    return made;
  };
}, [BACKEND, process.env.CAVITAS_NOGPU ?? ""]);
const page = await context.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
if (process.env.CAVITAS_LOG) page.on("console", (message) => console.log("console", message.type(), message.text().slice(0, 300)));
await page.goto(url);

const drawn = () =>
  page.evaluate(() => {
    const result = { drawn: 0, blank: 0, webgpu: 0, webgl: 0 };
    for (const frame of document.querySelectorAll("iframe")) {
      const by = frame.contentWindow.cavitas?.renderedBy?.();
      if (by?.backend === "webgpu" && by.drawnAt) {
        result.webgpu += 1;
        result.drawn += 1;
        continue;
      }
      let ok = false;
      for (const canvas of frame.contentDocument.querySelectorAll("canvas:not([data-backend])")) {
        if (!canvas.width || !canvas.height) continue;
        const copy = document.createElement("canvas");
        copy.width = Math.min(canvas.width, 160);
        copy.height = Math.min(canvas.height, 160);
        const painter = copy.getContext("2d", { willReadFrequently: true });
        painter.drawImage(canvas, 0, 0, copy.width, copy.height);
        const data = painter.getImageData(0, 0, copy.width, copy.height).data;
        const first = data.slice(0, 4).join();
        for (let at = 4; at < data.length; at += 4) {
          if (data.slice(at, at + 4).join() !== first) {
            ok = true;
            break;
          }
        }
      }
      if (ok) {
        result.webgl += 1;
        result.drawn += 1;
      } else result.blank += 1;
    }
    return result;
  });

let state = { drawn: 0, blank: FRAMES, webgpu: 0, webgl: 0 };
const started = Date.now();
while (Date.now() - started < 120_000) {
  await page.waitForTimeout(1000);
  state = await drawn();
  if (state.drawn === FRAMES) break;
}
const stats = await page.evaluate(() => ({ ...window.__glStats, ...window.__gpuStats, members: window.__cavitasFrameContext?.members.size ?? null }));
check(`all ${FRAMES} viewers draw`, state.drawn === FRAMES, JSON.stringify(state));
check("no WebGL context lost", stats.lost === 0, JSON.stringify(stats));
check("one page-wide WebGL context at most", stats.made <= 1, `made ${stats.made}`);
check("every frame holds the page-wide context", stats.members === FRAMES, `members ${stats.members}`);
if (state.webgpu) check("one WebGPU device for every frame", stats.devices === 1, `devices ${stats.devices}, webgpu canvases ${stats.gpuContexts}`);
console.log(`backends: ${state.webgpu} frames drew with WebGPU, ${state.webgl} with WebGL`);

{
  await page.evaluate((half) => {
    for (let index = 0; index < half; index += 1) document.getElementById(`f${index}`).remove();
  }, FRAMES / 2);
  await page.waitForTimeout(500);
  const after = await page.evaluate(() => window.__cavitasFrameContext.members.size);
  check("a frame that goes leaves the shared context", after === FRAMES / 2, `members ${after}`);
}
{
  const shown = (index) => page.evaluate((index) => {
    const find = (root) => {
      const found = root.querySelector(".panel-toggle");
      if (found) return found;
      for (const element of root.querySelectorAll("*")) {
        const inner = element.shadowRoot && find(element.shadowRoot);
        if (inner) return inner;
      }
      return null;
    };
    const button = find(document.getElementById(`f${index}`).contentDocument);
    return button ? getComputedStyle(button).display : "absent";
  }, index);
  const focusScene = async (index) => {
    await page.evaluate((index) => document.getElementById(`f${index}`).contentWindow.focus(), index);
    for (let press = 0; press < 3 && (await shown(index)) === "none"; press += 1) {
      await page.keyboard.press("Tab");
      await page.waitForTimeout(300);
    }
  };
  const last = `#f${FRAMES - 1}`;
  await page.locator(last).scrollIntoViewIfNeeded();
  const where = await page.locator(last).boundingBox();
  await page.mouse.move(2, 2);
  await page.waitForTimeout(1800);
  const away = await shown(FRAMES - 1);
  await page.mouse.move(where.x + 100, where.y + 100);
  await page.waitForTimeout(700);
  const over = await shown(FRAMES - 1);
  await page.mouse.move(2, 2);
  await page.waitForTimeout(1800);
  await focusScene(FRAMES - 1);
  await page.waitForTimeout(700);
  const focused = await shown(FRAMES - 1);
  check("faded controls are not rendered, and come back over the view and to keyboard focus", away === "none" && over !== "none" && focused !== "none", JSON.stringify({ away, over, focused }));
}
check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));

await browser.close();
server.close();
rmSync(folder, { recursive: true, force: true });
const failed = checks.filter((passed) => !passed).length;
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
