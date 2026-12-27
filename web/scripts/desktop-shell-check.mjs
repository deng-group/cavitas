/**
 * The app's own page without a platform window (`spec/desktop/app.md`): its menu, its dialogs and its drops driven as the
 * system drives them, with the actual Rust handler reading, stepping, exporting and remembering the files.
 */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

export async function shellChecks({ context, origin, call, temp, root }) {
  const page = await context.newPage();
  await page.setViewportSize({ width: 1100, height: 760 });
  const cache = join(temp, "shell-cache");
  const reports = [];
  await page.exposeFunction("nativeCommand", async (command, args = {}) => {
    if (command === "open_file") return call({ command: "open", ...args, cache });
    if (command === "warm_file") throw new Error("nothing to warm up with");
    if (command === "seek_file") return call({ command: "seek", ...args });
    if (command === "close_file") return call({ command: "close", ...args });
    if (command === "recent_files") return call({ command: "recents" });
    if (command === "save_image") return call({ command: "image", ...args });
    if (command === "export_static") return call({ command: "export", ...args });
    if (command === "file_identity") return { run: null, pending: false, cacheRefused: null };
    if (["take_pending_paths", "take_handed"].includes(command)) return [];
    if (command === "issue_setting") return { version: "0.0.0", system: "test", home: temp, user: "tester" };
    if (command === "issue_login") return "octocat";
    if (command === "issue_submit") { reports.push(args); return "https://github.com/deng-group/cavitas/issues/0"; }
    if (command === "feature_ask") return call({ command: "feature", ask: args.ask });
    return null;
  });
  await page.addInitScript(() => {
    window.__choices = [];
    window.__events = {};
    window.__TAURI__ = {
      core: {
        invoke: (command, args) => (command.startsWith("plugin:dialog|") ? Promise.resolve(window.__choices.shift() ?? null) : window.nativeCommand(command, args)),
        convertFileSrc: (path) => `http://cavitas.localhost/${encodeURIComponent(path)}`,
      },
      event: { listen: (type, heard) => { window.__events[type] = heard; return Promise.resolve(() => delete window.__events[type]); } },
      window: { getCurrentWindow: () => ({ label: "main", isFullscreen: async () => false, isMaximized: async () => false, minimize: async () => {}, toggleMaximize: async () => {}, close: async () => {}, onResized: async () => () => {} }) },
    };
  });
  await page.goto(`${origin}/app/index.html`);
  await page.locator(".ws-open").waitFor();
  await page.waitForFunction(() => window.__events.menu && window.__events["tauri://drag-drop"]);

  /** A menu item pressed, with what the person then answers in the system's dialog. */
  const menu = (item, answer) => page.evaluate(([item, answer]) => {
    if (answer) window.__choices.push(answer);
    window.__events.menu({ payload: item });
  }, [item, answer]);
  const notice = async (words) => page.waitForFunction((words) => {
    const pill = document.querySelector("#notice");
    return !pill.hidden && pill.textContent.includes(words);
  }, words);
  const front = page.locator(".ws-tab[data-focused] .ws-tab-title");
  /** How many pixels of a picture are not the light ground. */
  const inkOf = (picture) => page.evaluate(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const canvas = new OffscreenCanvas(image.width, image.height), painter = canvas.getContext("2d");
    painter.drawImage(image, 0, 0);
    const pixels = painter.getImageData(0, 0, image.width, image.height).data;
    let count = 0;
    for (let at = 0; at < pixels.length; at += 4) if (Math.min(pixels[at], pixels[at + 1], pixels[at + 2]) < 200) count += 1;
    return count;
  }, picture.toString("base64"));
  /** The file named stands in the tab showing, its atoms drawn. */
  const ready = async (name) => {
    await page.waitForFunction((name) => {
      const root = document.querySelector("#workspace").shadowRoot;
      return root.querySelector(".ws-tab[data-focused] .ws-tab-title")?.textContent === name && !root.querySelector(".ws-loading[data-on]");
    }, name);
    const pane = page.locator(`.shell-pane[data-pane="${(await page.locator(".ws-tab[data-focused]").getAttribute("data-pane")).slice(1)}"]`);
    const { x, y, width, height } = await pane.boundingBox();
    // Its first picture waits on programs that take seconds to compile in software.
    let inked = 0;
    for (const until = Date.now() + 30_000; inked <= 100 && Date.now() < until; ) {
      await page.waitForTimeout(300);
      inked = await inkOf(await page.screenshot({ clip: { x: x + width / 4, y: y + height / 4, width: width / 2, height: height / 2 } }));
    }
    assert.ok(inked > 100, `${name}: the window must draw atoms (${inked} pixels that are not ground)`);
  };

  const structure = join(root, "desktop/fixtures/triclinic.vasp");
  await menu("open", structure);
  await ready("triclinic.vasp");
  await menu("graphics");
  await page.locator("#sheet").waitFor();
  assert.match(await page.locator("#sheet-body").innerText(), /WebGL[\s\S]*Maximum texture size/);
  await page.locator("#sheet-close").click();

  await menu("open", join(temp, "missing.cif"));
  const problem = page.locator("#problem");
  await problem.filter({ hasText: "missing.cif" }).waitFor();
  assert.equal((await page.locator("#problem-text").innerText()).split("missing.cif").length, 2, "the error names its path once");
  await page.locator("#problem-report").click();
  await page.locator("#issue-state").filter({ hasText: "octocat" }).waitFor();
  assert.doesNotMatch(await page.locator("#issue-text").inputValue(), /missing|[\\/]/, "the report names no path");
  await page.locator("#issue-text").fill("Opened a file that is not there.");
  assert.deepEqual(reports, [], "nothing is sent before the press");
  await page.locator("#issue-send").click();
  await page.locator("#issue-state").filter({ hasText: "issues/0" }).waitFor();
  assert.deepEqual(reports.map((report) => report.text), ["Opened a file that is not there."], "the words on the card are the words sent");
  await page.locator("#issue-close").click();
  assert.equal(await front.textContent(), "triclinic.vasp", "a file that will not open leaves the one showing");

  const png = join(temp, "native-image.png");
  await menu("save-image", png);
  await notice("Saved native-image.png");
  assert.ok(existsSync(png));
  assert.equal(readFileSync(png).subarray(1, 4).toString(), "PNG");
  assert.ok(readFileSync(png).length > 2000, "the saved image contains the scene");
  const folder = join(temp, "shell-export");
  await menu("export-static", folder);
  await notice("Exported shell-export");
  assert.equal(JSON.parse(readFileSync(join(folder, "manifest.json"))).format, "cavitas-static/1");

  // A run whose cell changes, dropped as the system says it, then stepped to its end and played.
  await page.evaluate((path) => window.__events["tauri://drag-drop"]({ payload: { paths: [path], position: { x: 550, y: 400 } } }), join(root, "desktop/fixtures/variable.extxyz"));
  await ready("variable.extxyz");
  const frame = () => page.evaluate(() => Number([...document.querySelector("#workspace").shadowRoot.querySelectorAll(".frame-rail")].at(-1)?.getAttribute("aria-valuenow")));
  const last = await page.evaluate(() => Number([...document.querySelector("#workspace").shadowRoot.querySelectorAll(".frame-rail")].at(-1).getAttribute("aria-valuemax")));
  assert.ok(last > 1, "the run lists its frames");
  for (let step = 1; step < last; step += 1) await page.locator('.strip-controls button[aria-label^="Next"]').click();
  assert.equal(await frame(), last, "the arrows step to its last frame");
  await page.locator('button[aria-label="Play frames (space)"]').click();
  await page.waitForFunction((last) => Number([...document.querySelector("#workspace").shadowRoot.querySelectorAll(".frame-rail")].at(-1).getAttribute("aria-valuenow")) !== last, last);
  await page.locator('button[aria-label="Stop playback (space)"]').click();

  await menu("new-tab");
  await page.locator(".ws-empty[data-fresh] .ws-recent-item", { hasText: "triclinic.vasp" }).click();
  await ready("triclinic.vasp");
  await page.close();
  console.log("Shell: open, drop and recent, refusal, its report, image and static export, changing-cell play and graphics passed");
}
