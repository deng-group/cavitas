/** Self-contained: exports fixtures, serves kernel references, closes its server and browser. */
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";

const root = resolve(import.meta.dirname, "../..");
const folder = mkdtempSync(join(tmpdir(), "cavitas-static-"));
const fixture = spawn("python", [join(import.meta.dirname, "static-fixture.py"), folder], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
let stderr = "";
fixture.stderr.on("data", (chunk) => { stderr += chunk; });
let browser;
let port;
let clean = false;
try {
  port = await new Promise((resolvePort, reject) => {
    let output = "";
    const timeout = setTimeout(() => reject(new Error(`Fixture timeout: ${stderr}`)), 120000);
    fixture.on("exit", (code) => { clearTimeout(timeout); reject(new Error(`Fixture exited ${code}: ${stderr}`)); });
    fixture.stdout.on("data", (chunk) => {
      output += chunk;
      for (const line of output.split("\n")) {
        if (line.startsWith('{"port":')) { clearTimeout(timeout); resolvePort(JSON.parse(line).port); return; }
      }
    });
  });
  const origin = `http://127.0.0.1:${port}`;
  console.log(`static export server: ${port}`);
  browser = await chromium.launch(gpuLaunch());
  const errors = [];
  const outside = [];
  const page = async (url, exported = false) => {
    const context = await browser.newContext({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
    const opened = await context.newPage();
    opened.on("pageerror", (error) => { errors.push(`${url}: ${error.message}`); console.error(error); });
    opened.on("console", (message) => { if (message.type() === "error") console.error(message.text()); });
    if (exported && url.startsWith("http")) {
      const base = new URL("./", url).href;
      await opened.route("**/*", (route) => {
        if (!route.request().url().startsWith(base)) { outside.push(route.request().url()); return route.abort(); }
        return route.continue();
      });
    }
    await opened.goto(url);
    if (exported && !url.startsWith("file:")) await opened.waitForFunction(() => document.querySelector("#player")?.hasAttribute("data-ready"));
    return opened;
  };
  // Nothing is drawn while a page's WebGPU starts, which takes seconds in software, so a fixed wait can end before the first picture.
  const settle = async (opened) => {
    await opened.evaluate(() => window.cavitas.settled?.());
    await opened.waitForTimeout(1500);
    const screenshot = await opened.screenshot({ animations: "disabled" });
    return screenshot;
  };
  const reference = async (name, frame) => {
    const opened = await page(`${origin}/kernel-${name}.html`);
    await opened.waitForFunction(() => Boolean(window.cavitas));
    if (name.includes("split")) {
      await opened.evaluate(() => window.cavitas.start());
      try { await opened.waitForSelector('[data-revealed]'); }
      catch (error) { console.error(await opened.locator("body").innerText()); throw error; }
    }
    else await opened.evaluate(() => window.cavitas.ready());
    if (frame !== undefined) {
      await opened.evaluate((at) => window.cavitas.setFrame(at), frame);
      await opened.waitForFunction((at) => window.cavitas.frameStream().exact(at), frame);
      // The kernel's exact-frame capture waits for all pieces.
      await opened.evaluate(() => window.cavitas.capture());
    }
    const image = await settle(opened);
    await opened.context().close();
    return image;
  };
  const same = async (opened, actual, expected, name, message) => {
    if (!actual.equals(expected)) {
      writeFileSync(join(folder, `${name}-actual.png`), actual);
      writeFileSync(join(folder, `${name}-expected.png`), expected);
      console.error(JSON.stringify(await opened.evaluate(() => ({ snapshot: document.querySelector("#player").handle.snapshot(),
        canvas: [...document.querySelector("#player").shadowRoot.querySelectorAll("canvas")].map((canvas) => [canvas.width, canvas.height, canvas.getBoundingClientRect().toJSON()]) }))));
    }
    assert(actual.equals(expected), message);
  };
  const scene = await reference("scene");
  assert.deepEqual(await reference("scene"), scene, "kernel reference must be reproducible");
  for (const name of ["scene", "split", "stream-split", "paged-scene"]) {
    const expected = name === "scene" ? scene : await reference(name);
    const opened = await page(`${origin}/${name}/index.html`, true);
    const actual = await settle(opened);
    await same(opened, actual, expected, name, `${name}: folder picture differs from kernel`);
    await opened.context().close();
    console.log(`${name}: exact folder/kernel pixels`);
  }
  const run = await page(`${origin}/run/index.html`, true);
  await run.evaluate(() => document.querySelector("#player").handle.seek(130));
  const last = await reference("run", 130);
  await same(run, await settle(run), last, "last-chunk", "last chunk: exact frame differs from kernel");
  await run.locator("#player").click({ position: { x: 160, y: 180 } });
  const before = await run.evaluate(() => document.querySelector("#player").handle.snapshot().frame);
  await run.keyboard.press("Space");
  await run.waitForFunction((at) => document.querySelector("#player").handle.snapshot().frame !== at, before);
  await run.keyboard.press("Space");
  await run.context().close();
  console.log("stream: last chunk exact; playback advances offline");
  const file = await page(pathToFileURL(join(folder, "scene/index.html")).href, true);
  const input = file.locator('input[type="file"][webkitdirectory]');
  await input.waitFor({ state: "visible" });
  await file.setViewportSize({ width: 390, height: 700 });
  await file.screenshot({ path: "/tmp/cavitas-static-picker-mobile.png" });
  await file.setViewportSize({ width: 640, height: 480 });
  await file.screenshot({ path: "/tmp/cavitas-static-picker-desktop.png" });
  await input.setInputFiles(join(folder, "scene"));
  await file.waitForFunction(() => document.querySelector("#player")?.hasAttribute("data-ready"));
  assert.deepEqual(await settle(file), scene, "file picker: picture differs from kernel");
  await file.context().close();
  console.log("file folder: picker and exact pixels");
  const inlineContext = await browser.newContext({ viewport: { width: 640, height: 480 } });
  const inline = await inlineContext.newPage();
  const resources = [];
  inline.on("request", (request) => { if (!request.isNavigationRequest()) resources.push(request.url()); });
  inline.on("pageerror", (error) => errors.push(error.message));
  await inline.goto(pathToFileURL(join(folder, "inline.html")).href);
  await inline.waitForFunction(() => document.querySelector("#player")?.hasAttribute("data-ready"));
  assert.deepEqual(await settle(inline), scene, "inline: picture differs from kernel");
  assert.deepEqual(resources, [], "inline made resource requests");
  await inlineContext.close();
  assert.deepEqual(outside, [], "player requested outside its folder");
  assert.deepEqual(errors, [], "page errors");
  console.log("inline: exact pixels and zero requests; no off-folder requests or page errors");
  clean = true;
} finally {
  await browser?.close();
  if (fixture.exitCode === null && fixture.signalCode === null) {
    if (port) {
      const listening = execFileSync("ss", ["-ltnp"], { encoding: "utf8" });
      assert(listening.includes(`127.0.0.1:${port} `), `fixture disappeared from port ${port}`);
    }
    const exited = new Promise((done) => fixture.once("exit", done));
    fixture.kill("SIGTERM");
    await exited;
  }
  if (port) {
    const listeners = execFileSync("ss", ["-ltnp"], { encoding: "utf8" });
    assert(!listeners.split("\n").some((line) => line.includes(`127.0.0.1:${port} `)), `server still listens on ${port}`);
    console.log(`port ${port}: stopped and confirmed`);
  }
  if (clean) rmSync(folder, { recursive: true, force: true });
  else console.error(`Failure fixtures retained: ${folder}\n${stderr}`);
}
