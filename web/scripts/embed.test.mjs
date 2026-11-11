/** The small embed in a browser: every feature, a PC's and a Mac's keys, inside a frame (as a Whiteboard holds it) and on a page of its own, and the page with its data apart. `spec/library/embed.md`. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";

const root = resolve(import.meta.dirname, "../..");
const folder = mkdtempSync(join(tmpdir(), "cavitas-embed-"));
const facts = JSON.parse(execFileSync("python", [join(import.meta.dirname, "embed-fixture.py"), folder], { cwd: root }).toString().trim().split("\n").pop());
const browser = await chromium.launch(gpuLaunch());
const MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
let failures = 0;

async function open(name, { framed = true, mac = false, state = null } = {}) {
  const context = await browser.newContext({ viewport: { width: 640, height: 560 }, userAgent: mac ? MAC_UA : undefined });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  const prelude =
    (mac ? `<script>Object.defineProperty(navigator,"platform",{get:()=>"MacIntel"})<\/script>` : "") +
    (state ? `<script>window.appifactEmbed={load:()=>${JSON.stringify(state)},save(){},onLoad(){}}<\/script>` : "");
  const html = prelude + readFileSync(join(folder, `${name}.html`), "utf8");
  let frame = page.mainFrame();
  if (framed) {
    await page.setContent(`<iframe id="f" style="width:600px;height:520px;border:0"></iframe>`);
    await page.evaluate((source) => { document.getElementById("f").srcdoc = source; }, html);
    await page.waitForFunction(() => document.getElementById("f").contentDocument?.querySelector("canvas")?.embed);
    frame = await (await page.$("#f")).contentFrame();
  } else {
    await page.setContent(html);
    await page.waitForFunction(() => document.querySelector("canvas")?.embed);
  }
  await page.waitForTimeout(200);
  const picture = () => frame.evaluate(() => document.querySelector("canvas").toDataURL());
  const camera = () => frame.evaluate(() => JSON.stringify(document.querySelector("canvas").embed.camera()));
  return { context, page, frame, errors, picture, camera };
}

async function check(label, run) {
  try {
    await run();
    console.log(`ok   ${label}`);
  } catch (error) {
    failures++;
    console.log(`FAIL ${label}: ${error.message}`);
  }
}

async function stopped(frame) {
  if ((await frame.evaluate(() => document.querySelector("#m .c button")?.getAttribute("aria-label"))) === "Stop") await frame.click("#m .c button");
}

await check("a still draws its atoms, completion and bonds, with no errors", async () => {
  const { context, frame, errors } = await open("still");
  const drawn = await frame.evaluate(() => document.querySelector("canvas").embed);
  assert.equal(drawn.atoms, facts.still.atoms);
  assert.ok(drawn.bonds > 100);
  assert.equal(await frame.evaluate(() => document.getElementById("m")), null, "a still has no playback bar");
  assert.deepEqual(errors, []);
  await context.close();
});

for (const mac of [false, true]) {
  const keys = mac ? { zoom: "Meta", pan: "Control" } : { zoom: "Control", pan: null };
  await check(`${mac ? "Mac" : "PC"}: in a frame the page's zoom is left to it, plain scroll waits for focus, fog and pan work`, async () => {
    const { context, page, frame, errors, picture, camera } = await open("still", { mac });
    await page.mouse.move(300, 220);
    const start = await picture();
    const opening = await camera();
    await page.mouse.wheel(0, 120);
    await page.waitForTimeout(80);
    assert.equal(await camera(), opening, "a plain scroll before a click leaves the scene");
    await page.keyboard.down(keys.zoom);
    await page.mouse.wheel(0, -200);
    await page.keyboard.up(keys.zoom);
    await page.waitForTimeout(80);
    assert.equal(await camera(), opening, "Ctrl or Command scroll is the page's");
    await page.mouse.click(300, 220);
    await page.keyboard.down("Alt");
    await page.mouse.wheel(0, -1000);
    await page.keyboard.up("Alt");
    await page.waitForTimeout(80);
    const fogged = await picture();
    assert.notEqual(fogged, start, "Alt scroll fogs");
    await page.mouse.wheel(0, 80);
    await page.waitForTimeout(80);
    assert.notEqual(await picture(), fogged, "a focused plain scroll pans");
    const before = await picture();
    if (keys.pan) await page.keyboard.down(keys.pan);
    await page.mouse.move(300, 220);
    await page.mouse.down({ button: keys.pan ? "left" : "right" });
    await page.mouse.move(260, 200, { steps: 4 });
    await page.mouse.up({ button: keys.pan ? "left" : "right" });
    if (keys.pan) await page.keyboard.up(keys.pan);
    await page.waitForTimeout(80);
    assert.notEqual(await picture(), before, "the pan drag moves the scene");
    assert.deepEqual(errors, []);
    await context.close();
  });
  await check(`${mac ? "Mac" : "PC"}: on a page of its own Ctrl or Command scroll zooms`, async () => {
    const { context, page, errors, picture } = await open("still", { mac, framed: false });
    const start = await picture();
    await page.mouse.move(300, 220);
    await page.keyboard.down(keys.zoom);
    await page.mouse.wheel(0, -200);
    await page.keyboard.up(keys.zoom);
    await page.waitForTimeout(80);
    assert.notEqual(await picture(), start);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

await check("drag turns, the zoom buttons zoom, Z looks down c again, X looks along a", async () => {
  const { context, page, frame, errors, picture, camera } = await open("still");
  const start = await picture();
  const opening = await camera();
  await page.mouse.move(300, 220);
  await page.mouse.down();
  await page.mouse.move(360, 260, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(80);
  assert.notEqual(await picture(), start, "a drag turns");
  await page.keyboard.press("z");
  await page.waitForTimeout(80);
  assert.equal(await camera(), opening, "Z looks down c again, as the scene opened");
  await frame.click("button[aria-label='Zoom in']");
  await page.waitForTimeout(80);
  assert.notEqual(await picture(), start, "zoom in");
  await frame.click("button[aria-label='Zoom out']");
  await page.waitForTimeout(80);
  assert.equal(await camera(), opening, "zoom out undoes it");
  await page.mouse.click(300, 220);
  await page.keyboard.press("x");
  await page.waitForTimeout(80);
  assert.notEqual(await camera(), opening, "X looks along a, once the scene has focus");
  const backdrop = await frame.evaluate(() => getComputedStyle(document.querySelector("#z")).backdropFilter);
  assert.equal(backdrop, "none", "no frost a scaled host would draw at the wrong size");
  assert.deepEqual(errors, []);
  await context.close();
});

await check("a run plays, stops, steps, scrubs and takes a rate", async () => {
  const { context, page, frame, errors } = await open("run");
  const label = () => frame.evaluate(() => document.querySelector("#m span").textContent);
  await stopped(frame);
  await frame.click("button[aria-label='Next frame']");
  await page.waitForTimeout(350);
  assert.equal(await label(), "0.025 ps");
  const track = await (await frame.$("#t")).boundingBox();
  await page.mouse.click(track.x + track.width - 19, track.y + 18);
  await page.waitForTimeout(350);
  assert.equal(await label(), "0.125 ps", "a press at the end of the playhead settles on the last frame");
  await frame.click("button[aria-label='Rate']");
  await frame.click("#k button:nth-child(4)");
  await frame.click("#m .c button");
  await page.waitForTimeout(800);
  assert.notEqual(await label(), "0.125 ps", "playing at 3 a second moves on");
  assert.equal(await frame.evaluate(() => document.querySelector("button[aria-label='Next frame']").disabled), true, "the arrows rest while it plays");
  assert.deepEqual(errors, []);
  await context.close();
});

await check("every feature at once: touch pinches and the axes are drawn", async () => {
  const { context, frame, errors, picture } = await open("everything");
  await stopped(frame);
  const start = await picture();
  await frame.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const at = (type, id, x, y) => canvas.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", clientX: x, clientY: y, bubbles: true, isPrimary: id === 1 }));
    at("pointerdown", 1, 250, 200);
    at("pointerdown", 2, 350, 200);
    at("pointermove", 1, 220, 200);
    at("pointermove", 2, 380, 200);
    at("pointerup", 1, 220, 200);
    at("pointerup", 2, 380, 200);
  });
  await frame.waitForTimeout(80);
  assert.notEqual(await picture(), start, "two fingers spreading zoom");
  const red = await frame.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const pixels = canvas.getContext("2d").getImageData(0, 0, Math.round(canvas.width * 0.3), canvas.height).data;
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) if (Math.abs(pixels[i] - 0xdc) < 6 && Math.abs(pixels[i + 1] - 0x63) < 6 && Math.abs(pixels[i + 2] - 0x5f) < 6) count++;
    return count;
  });
  assert.ok(red > 20, `the a arm is drawn in its colour (${red} pixels)`);
  assert.deepEqual(errors, []);
  await context.close();
});

await check("the page with its data in the host's state draws the same run", async () => {
  const state = readFileSync(join(folder, "parts.state.json"), "utf8");
  const { context, frame, errors } = await open("parts", { state });
  const drawn = await frame.evaluate(() => document.querySelector("canvas").embed);
  assert.equal(drawn.atoms, facts.still.atoms);
  assert.ok(await frame.evaluate(() => !!document.getElementById("m")));
  assert.deepEqual(errors, []);
  await context.close();
});

await browser.close();
rmSync(folder, { recursive: true, force: true });
if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("embed: all checks passed");
