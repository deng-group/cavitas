/**
 * Embedded viewers in a browser (`spec/rendering/contexts.md`, `spec/figure/picture.md`): pictures at 1x, 2x and 4x have
 * the exact size asked and show the scene the screen does, from the mount with a canvas of its own, from one on the
 * shared canvas and from a split's panes, with WebGL alone and with WebGPU; and a page holds at most two WebGL contexts
 * however many mounts it has, through disposal and in same-origin frames.
 *
 * `node scripts/embed-picture.check.mjs [folder]` also writes every picture into `folder`.
 */
import { build } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { chromium } from "playwright";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { gpuLaunch, logAdapter } from "./gpu-browser.mjs";

const web = resolve(import.meta.dirname, "..");
const pictures = process.argv[2] && resolve(process.argv[2]);
if (pictures) mkdirSync(pictures, { recursive: true });
const work = mkdtempSync(join(web, ".embed-picture-"));
const fixture = JSON.parse(readFileSync(join(web, "scripts/contacts.fixture.json"), "utf8")).document;
const input = join(work, "index.html");
writeFileSync(input, '<!doctype html><html><body style="margin:0"><script type="module" src="./entry.ts"></script></body></html>');
writeFileSync(join(work, "entry.ts"), `
  import { mountWithBoot } from '../src/library/mount';
  import { setHtmlBoot } from '../src/state/html-boot';
  if (window.__pointsFrom) setHtmlBoot({ __CAVITAS_POINTS__: window.__pointsFrom });
  const scene = ${JSON.stringify(fixture)};
  const quiet = { panelOpen: false };
  const plain = { ...scene, guestIndices: [], guests: [], copies: [], contacts: undefined, cavities: [] };
  window.mounts = {};
  window.open = async (name, width, height, { split = false, bare = false } = {}) => {
    const host = document.createElement('div');
    host.style.cssText = 'position:relative;width:' + width + 'px;height:' + height + 'px';
    document.body.append(host);
    const drawn = structuredClone(bare ? plain : scene);
    const pane = () => ({ scene: { ...structuredClone(drawn), style: { ...drawn.style, ...quiet } } });
    const boot = split ? { __CAVITAS_PANES__: { version: 1, layout: 'row', grid: [1, 2], panes: [pane(), pane()] }, __CAVITAS_SOURCES__: [undefined, undefined] } : {};
    const handle = mountWithBoot(host, drawn, { settings: quiet }, boot);
    window.mounts[name] = { handle, host };
    await handle.ready;
  };
  window.close = (name) => { window.mounts[name].handle.dispose(); window.mounts[name].host.remove(); delete window.mounts[name]; };
`);

/** The share of pixels a card may round otherwise in a tile of another size: an atom's edge that falls between two. */
const TILE_SLACK = 1e-6;

const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

/** Counts the page's live WebGL contexts, its frames' included, and the sizes each viewer's box takes. */
const watch = (backend) => {
  window.__CAVITAS_RENDERER__ = backend;
  const made = (window.top.__contexts ??= new Set());
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    const context = getContext.call(this, kind, ...rest);
    if (context && /webgl/.test(kind)) made.add(context);
    return context;
  };
};

/** Pictures of one viewer: each one's size, how far it is from the 1x picture once scaled down to it, and how much of it is drawn. */
const shoot = async ([name, scales, pane = null, urls = false]) => {
  const { handle, host } = window.mounts[name];
  const automation = pane === null ? handle.automation() : handle.automation().panes[pane];
  const canvas = automation.renderer().getCanvas();
  const box = canvas.parentElement;
  const sizes = new Set();
  const seen = new ResizeObserver(() => sizes.add(`${box.clientWidth}x${box.clientHeight}`));
  seen.observe(box);
  const until = performance.now() + 60000;
  while (automation.renderedBy().reason && performance.now() < until && window.__CAVITAS_RENDERER__ === "webgpu") {
    automation.renderer().draw();
    await new Promise((done) => setTimeout(done, 100));
  }
  const pixels = async (url, width, height) => {
    const image = await createImageBitmap(await (await fetch(url)).blob());
    const board = new OffscreenCanvas(width ?? image.width, height ?? image.height), pen = board.getContext("2d");
    pen.imageSmoothingQuality = "high";
    pen.drawImage(image, 0, 0, board.width, board.height);
    return { width: image.width, height: image.height, data: pen.getImageData(0, 0, board.width, board.height).data };
  };
  const taken = [];
  let first = null;
  for (const scale of scales) {
    const row = { scale };
    try {
      row.url = await automation.capture({ scale, crop: false, transparent: false });
      const whole = await pixels(row.url);
      Object.assign(row, { width: whole.width, height: whole.height, backend: automation.renderedBy().backend });
      first ??= whole;
      const reduced = await pixels(row.url, first.width, first.height);
      let off = 0, drawn = 0;
      for (let at = 0; at < first.data.length; at += 4) {
        off += Math.abs(first.data[at] - reduced.data[at]) + Math.abs(first.data[at + 1] - reduced.data[at + 1]) + Math.abs(first.data[at + 2] - reduced.data[at + 2]);
        if (Math.min(reduced.data[at], reduced.data[at + 1], reduced.data[at + 2]) < 200) drawn += 1;
      }
      Object.assign(row, { off: (4 * off) / 3 / first.data.length, drawn: (4 * drawn) / first.data.length });
      if (scale === 2) {
        const small = await pixels(await automation.capture({ scale, crop: false, transparent: false, tileSize: 512 }));
        let moved = 0;
        for (let at = 0; at < small.data.length; at += 4) {
          if ([0, 1, 2].some((channel) => Math.abs(small.data[at + channel] - whole.data[at + channel]) > 1)) moved += 1;
        }
        row.tilesOff = moved;
      }
    } catch (error) { row.refused = error.message; }
    taken.push(row);
  }
  if (!urls) for (const row of taken) delete row.url;
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  seen.disconnect();
  return { taken, shared: automation.renderer().paneRatio() !== null, ratio: automation.renderer().paneRatio() ?? devicePixelRatio,
    box: [box.clientWidth, box.clientHeight], sizes: [...sizes], size: [host.clientWidth, host.clientHeight] };
};

const live = (page) => page.evaluate(() => [...window.top.__contexts].filter((context) => !context.isContextLost()).length);
const open = (page, ...args) => page.evaluate((args) => window.open(...args), args);
const close = (page, name) => page.evaluate((name) => window.close(name), name);

let server, browser;
try {
  await build({ configFile: false, root: work, plugins: [react(), tailwindcss()],
    resolve: { alias: [{ find: /^\.\/composer-worker-factory$/, replacement: join(web, "src/state/composer-worker-factory.lib.ts") }] },
    build: { outDir: join(work, "out"), rollupOptions: { input } }, worker: { format: "es" }, logLevel: "warn" });
  server = createServer((request, response) => {
    const path = request.url.split("?")[0];
    if (path === "/frames.html") {
      response.setHeader("Content-Type", "text/html");
      response.end('<!doctype html><body>' + '<iframe src="/" width="420" height="700"></iframe>'.repeat(3) + "</body>");
      return;
    }
    try {
      const file = resolve(work, "out", path === "/" ? "index.html" : path.slice(1));
      if (!file.startsWith(join(work, "out") + "/")) throw new Error("outside the page");
      response.setHeader("Content-Type", ({ ".js": "text/javascript", ".html": "text/html", ".css": "text/css" })[extname(file)] ?? "application/octet-stream");
      response.end(readFileSync(file));
    } catch { response.writeHead(404).end(); }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(gpuLaunch());

  for (const backend of ["webgl", "webgpu"]) {
    const start = async (density = 1, path = "/") => {
      const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: density });
      await context.addInitScript(watch, backend);
      const page = await context.newPage();
      page.errors = [];
      page.on("pageerror", (error) => page.errors.push(error.message));
      await page.goto(url + path);
      if (path === "/") await page.waitForFunction(() => window.open && window.mounts);
      return page;
    };
    const finish = async (page, what) => {
      check(`${backend}: no page errors, ${what}`, page.errors.length === 0, page.errors.slice(0, 3).join(" | "));
      await page.context().close();
    };

    for (const density of [1, 2]) {
      const page = await start(density);
      if (backend === "webgpu") await logAdapter(page);
      await open(page, "own", 900, 620);
      await open(page, "shared", 1100, 760);
      await open(page, "narrow", 900, 620);
      for (const [name, shared] of [["own", false], ["shared", true], ["narrow", true]]) {
        const { taken, box, sizes, ...found } = await page.evaluate(shoot, [name, density === 1 ? [1, 2, 4] : [1, 2], null, true]);
        const what = `${backend}, density ${density}, ${name} at ${box[0]} px`;
        check(`${what}: draws on ${shared ? "the shared canvas" : "a canvas of its own"}`, found.shared === shared);
        for (const { scale, url: picture, ...row } of taken) {
          const asked = box.map((side) => Math.round(side * scale * found.ratio));
          check(`${what}: ${scale}x is ${asked.join(" x ")}, the scene as on screen`,
            !row.refused && row.width === asked[0] && row.height === asked[1] && row.backend === backend && row.drawn > 0.01 && row.off < 3 && !(row.tilesOff > row.width * row.height * TILE_SLACK),
            JSON.stringify(row));
          if (pictures && picture) writeFileSync(join(pictures, `${backend}-${density}-${name}-${scale}x.png`), Buffer.from(picture.split(",")[1], "base64"));
        }
        if (shared) check(`${what}: its box keeps its size while pictures are taken`, sizes.length === 1, sizes.join(", "));
      }
      await finish(page, `pictures at density ${density}`);
    }

    {
      const page = await start();
      await open(page, "split", 1100, 760, { split: true });
      for (const pane of [0, 1]) {
        const { taken, box, sizes, ratio } = await page.evaluate(shoot, ["split", [1, 2, 4], pane, true]);
        for (const { scale, url: picture, ...row } of taken) {
          const asked = box.map((side) => Math.round(side * scale * ratio));
          check(`${backend}, split pane ${pane} at ${box[0]} px: ${scale}x is ${asked.join(" x ")}, the scene as on screen`,
            !row.refused && row.width === asked[0] && row.height === asked[1] && row.drawn > 0.01 && row.off < 3 && !(row.tilesOff > row.width * row.height * TILE_SLACK), JSON.stringify(row));
          if (pictures && picture) writeFileSync(join(pictures, `${backend}-split${pane}-${scale}x.png`), Buffer.from(picture.split(",")[1], "base64"));
        }
        check(`${backend}, split pane ${pane}: its box keeps its size while pictures are taken`, sizes.length === 1, sizes.join(", "));
      }
      await finish(page, "a split's pictures");
    }

    {
      const page = await start();
      const counts = [];
      for (const name of ["a", "b", "c"]) { await open(page, name, 420, 320); counts.push(await live(page)); }
      check(`${backend}: one, two and three mounts hold 1, 2 and 2 contexts`, counts.join() === "1,2,2", counts.join());
      await close(page, "a");
      check(`${backend}: the first gone leaves the shared context`, (await live(page)) === 1, String(await live(page)));
      const still = await page.evaluate(shoot, ["b", [1]]);
      check(`${backend}: the others still draw`, still.shared && still.taken[0].drawn > 0.01, JSON.stringify(still.taken[0]));
      await open(page, "d", 420, 320);
      const next = await page.evaluate(shoot, ["d", [1]]);
      check(`${backend}: the next mount takes the free canvas`, !next.shared && next.taken[0].drawn > 0.01 && (await live(page)) === 2, String(await live(page)));
      for (const name of ["b", "c"]) await close(page, name);
      check(`${backend}: the shared context goes with its last mount`, (await live(page)) === 1, String(await live(page)));
      await close(page, "d");
      check(`${backend}: no mount holds none`, (await live(page)) === 0, String(await live(page)));
      await page.evaluate(() => document.body.insertAdjacentHTML("beforeend", '<div style="height:4000px"></div>'));
      await open(page, "below", 420, 320);
      await page.waitForTimeout(3500);
      const below = await page.evaluate(shoot, ["below", [1, 2]]);
      check(`${backend}: a viewer below the fold is ready and gives its picture`, below.taken.every((row) => row.drawn > 0.01), JSON.stringify(below.taken));
      await finish(page, "contexts");
    }

    {
      const page = await start(1, "/frames.html");
      const frames = page.frames().slice(1);
      for (const frame of frames) {
        await frame.waitForFunction(() => window.open && window.mounts);
        for (const name of ["a", "b"]) await open(frame, name, 400, 300);
      }
      check(`${backend}: three frames of two mounts each share one context`, (await live(page)) === 1, String(await live(page)));
      const shots = [];
      for (const frame of frames) for (const name of ["a", "b"]) shots.push(...(await frame.evaluate(shoot, [name, [1, 2]])).taken);
      check(`${backend}: every mount in a frame gives its pictures`, shots.length === 12 && shots.every((row) => row.drawn > 0.01 && row.off < 3 && row.width === 400 * row.scale),
        JSON.stringify(shots));
      await finish(page, "frames");
    }
  }

  {
    const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
    await context.addInitScript(watch, "webgpu");
    await context.addInitScript(() => { window.__pointsFrom = 10; });
    const page = await context.newPage();
    await page.goto(url);
    await page.waitForFunction(() => window.open && window.mounts);
    const drawnBy = async (name) => {
      await open(page, name, 420, 320, { bare: true });
      return page.evaluate(async (name) => {
        const automation = window.mounts[name].handle.automation();
        for (let turn = 0; turn < 300 && !(automation.renderedBy().points && !automation.renderedBy().pointsPending) && !automation.renderedBy().pointsRefused?.length; turn += 1)
          await new Promise((done) => setTimeout(done, 50));
        return automation.renderedBy();
      }, name);
    };
    const own = await drawnBy("own");
    check("the mount with a canvas of its own takes the points path", own.points === true && !own.pointsRefused?.length, JSON.stringify(own));
    const shared = await drawnBy("shared");
    check("a mount on the shared canvas is refused it by name", shared.pointsRefused?.join() === "a viewer on a canvas its page shares", JSON.stringify(shared.pointsRefused));
    await context.close();
  }
} finally {
  await browser?.close();
  if (server) { server.closeAllConnections(); await new Promise((done) => server.close(done)); }
  rmSync(work, { recursive: true, force: true });
}
const failed = checks.filter((passed) => !passed).length;
console.log(failed ? `${failed} of ${checks.length} FAILED` : `all ${checks.length} passed`);
process.exit(failed ? 1 : 0);
