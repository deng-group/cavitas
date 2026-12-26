/**
 * A fetched sequence buffered as a video is (`spec/rendering/trajectories.md`): a seek cancels what the
 * playhead left, playing waits while the frames ahead are missing and says so, the budget once full keeps
 * fetching ahead, and the rail's buffered band is the frames held exact.
 *
 * Usage: node scripts/stream-buffer.test.mjs   (its Python test builds the page and starts this again), or
 *   node scripts/stream-buffer.test.mjs <url> <expected.json>
 *
 * `url` is a served page of a streamed run of tens of thousands of sites, played at 30 frames a second, and
 * `expected.json` says `{ "sites": N, "span": frames a chunk spans, "budget": bytes }`; the page's bound is
 * set to `budget` (`window.__CAVITAS_STREAM_BUDGET__`), so it fills at a size SwiftShader draws fast. The
 * driver in `tests/test_viewer_streams.py` writes both and keeps the kernel's server up while this runs.
 * What is checked is read from the page's own record (`lib/probe.ts`) and the requests it made.
 */
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { throughPytest } from "./through-pytest.mjs";

if (!process.argv[2]) throughPytest("tests/test_viewer_streams.py", "test_a_streamed_run_buffers_ahead");

const [url, expectedPath] = process.argv.slice(2);
const { sites, span, budget } = JSON.parse(readFileSync(expectedPath, "utf8"));
const failures = [];
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
  if (!ok) failures.push(name);
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
await page.addInitScript((budget) => ((window.__CAVITAS_PROBE__ = true), (window.__CAVITAS_STREAM_BUDGET__ = budget)), budget);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const requested = [];
const finished = [];
const failed = [];
page.on("request", (request) => requested.push(request.url()));
page.on("requestfinished", (request) => finished.push({ url: request.url(), at: Date.now() }));
page.on("requestfailed", (request) => failed.push({ url: request.url(), error: request.failure()?.errorText ?? "" }));
await page.goto(url);
await page.waitForFunction(() => window.cavitas?.renderer?.() && window.cavitas.frames > 0, null, { timeout: 60_000 });
await page.waitForFunction(() => window.cavitas.frameStream().exact(0), null, { timeout: 60_000 });

/** Hold every request for a chunk whose path matches `pattern` until the returned function is called. */
const holdBack = async (pattern) => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const handler = async (route) => {
    await gate;
    await route.continue().catch(() => {});
  };
  await page.route(pattern, handler);
  return async () => {
    release();
    await page.unroute(pattern, handler);
  };
};
const playhead = () => page.evaluate(() => Number(document.querySelector('[role="slider"][aria-valuenow]')?.getAttribute("aria-valuenow") ?? 0) - 1);
const exact = (frame) => page.evaluate((frame) => window.cavitas.frameStream().exact(frame), frame);
const said = () =>
  page.evaluate(() => (document.querySelector(".buffering-badge[data-buffering]") ? "Buffering" : document.querySelector(".effects-line-preview")?.textContent ?? null));
const mark = () => page.evaluate(() => ({ bound: window.cavitas.probe().bound.length, waits: window.cavitas.probe().waits?.length ?? 0 }));
const since = (at) =>
  page.evaluate((at) => ({ bound: window.cavitas.probe().bound.slice(at.bound), waits: (window.cavitas.probe().waits ?? []).slice(at.waits) }), at);
const toggle = async () => {
  await page.locator("canvas").first().click({ position: { x: 450, y: 300 } });
  await page.keyboard.press("Space");
};

// A seek away from frames whose chunks are still on their way cancels them, and the new frame is exact first.
{
  const left = span * 10 + 5;
  const sought = span * 25 + 5;
  const leftChunk = new RegExp(`/chunk/${Math.floor(left / span)}/`);
  const soughtChunk = new RegExp(`/chunk/${Math.floor(sought / span)}/`);
  const release = await holdBack(/\/chunk\//);
  await page.evaluate((frame) => window.cavitas.setFrame(frame), left);
  // Sought only once the frame left has asked for its chunk, which is held: then there is a request to cancel.
  const asked = Date.now();
  while (!requested.some((url) => leftChunk.test(url)) && Date.now() - asked < 15_000) await page.waitForTimeout(50);
  await page.waitForTimeout(400);
  const leftAsked = requested.filter((url) => leftChunk.test(url)).length;
  const before = finished.length;
  await page.evaluate((frame) => window.cavitas.setFrame(frame), sought);
  await page.waitForTimeout(400);
  await release();
  await page.waitForFunction((frame) => window.cavitas.frameStream().exact(frame), sought, { timeout: 30_000 });
  await page.waitForTimeout(500);
  const cancelled = failed.filter(({ url, error }) => leftChunk.test(url) && /ABORTED/i.test(error)).length;
  const order = finished.slice(before).filter(({ url }) => leftChunk.test(url) || soughtChunk.test(url)).map(({ url }) => (leftChunk.test(url) ? "left" : "sought"));
  const leftFailed = failed.filter(({ url }) => leftChunk.test(url)).map(({ error }) => error);
  check(
    "a seek cancels the requests for the frames it left",
    cancelled > 0,
    `${cancelled} cancelled of ${leftAsked} asked for before the seek${leftFailed.length > cancelled ? ` (failed: ${[...new Set(leftFailed)].join(", ")})` : ""}`,
  );
  check(
    `the frame sought, ${sought}, is exact before any piece of the frame left arrives`,
    !order.includes("left") || (order.includes("sought") && order.lastIndexOf("sought") < order.indexOf("left")),
    order.join(" ") || "nothing of either chunk arrived yet",
  );
}

// Played into a chunk held back, the playhead waits on its last exact frame and the page says it is
// buffering; let through, it moves on, and no frame drawn while it played was a preview.
{
  const start = span * 16;
  const release = await holdBack(new RegExp(`/chunk/${start / span + 1}/`));
  await page.evaluate((frame) => window.cavitas.setFrame(frame), start);
  await page.waitForFunction((frame) => [frame - 1, frame].every((at) => window.cavitas.frameStream().exact(at)), start, { timeout: 30_000 });
  const at = await mark();
  await toggle();
  const buffering = await page
    .waitForFunction(() => document.querySelector(".buffering-badge[data-buffering]") !== null, null, { timeout: 15_000 })
    .then(() => true, () => false);
  const held = await playhead();
  await page.waitForTimeout(600);
  const stillHeld = await playhead();
  check("played into frames held back, the buffering spinner shows", buffering, String(await said()));
  check(
    "and the playhead waits within the frames that have arrived",
    buffering && held === stillHeld && held > start && held < start + span,
    `at ${held}, then ${stillHeld}`,
  );
  await release();
  const resumed = await page
    .waitForFunction((past) => Number(document.querySelector('[role="slider"]').getAttribute("aria-valuenow")) - 1 > past, start + span + 8, { timeout: 30_000 })
    .then(() => true, () => false);
  // The record as it stands at the resume: paused after it, the playhead may already have caught up with what
  // is buffered ahead and be waiting again, which is the next wait rather than this one.
  const { waits } = await since(at);
  const lineGone = (await said()) !== "Buffering";
  await toggle();
  const { bound } = await since(at);
  const previews = bound.filter(([, , exact]) => !exact).map(([, frame]) => frame);
  check("let through, it plays on past the chunk it waited for", resumed && lineGone, `at ${await playhead()}, line ${await said()}`);
  check("the probe records the wait and the resume", waits.some(([, on]) => on) && waits.at(-1)?.[1] === false, JSON.stringify(waits.map(([, on]) => on)));
  check(
    "no frame drawn while playing was a preview",
    bound.length > 0 && previews.length === 0,
    `${bound.length} bound, ${previews.length} previews${previews.length ? ` (${previews.slice(0, 5).join(", ")})` : ""}`,
  );
}

// Played into chunks let through one piece at a time, as a slow link brings them, the ring's arc rises toward the
// moment play resumes, and its tooltip says how far it is and how fast frames arrive.
{
  const start = span * 20;
  const pattern = new RegExp(`/chunk/${start / span + 1}/`);
  let open;
  let previous = new Promise((resolve) => (open = resolve));
  const trickle = (route) => {
    previous = previous.then(() => new Promise((resolve) => setTimeout(resolve, 500))).then(() => route.continue().catch(() => {}));
    return previous;
  };
  await page.route(pattern, trickle);
  await page.evaluate((frame) => window.cavitas.setFrame(frame), start);
  await page.waitForFunction((frame) => [frame - 1, frame].every((at) => window.cavitas.frameStream().exact(at)), start, { timeout: 30_000 });
  await toggle();
  const ringing = await page.waitForFunction(() => document.querySelector(".buffering-badge[data-buffering]") !== null, null, { timeout: 15_000 }).then(() => true, () => false);
  // Held back until the ring shows, then let through a piece every half second.
  open();
  const readings = [];
  let tooltip = null;
  for (let turn = 0; turn < 60 && ringing; turn += 1) {
    const reading = await page.evaluate(() => {
      const badge = document.querySelector(".buffering-badge[data-buffering]");
      return badge ? { progress: Number(badge.dataset.progress), determinate: badge.querySelector('[data-ring="progress"][role="progressbar"]') !== null } : null;
    });
    if (!reading) break;
    readings.push(reading);
    if (turn === 1) {
      await page.locator(".buffering-badge[data-buffering]").hover();
      await page.waitForTimeout(300);
      tooltip = await page.evaluate(() => document.querySelector(".buffering-status")?.textContent ?? null);
      await page.mouse.move(5, 300);
    }
    await page.waitForTimeout(150);
  }
  await toggle();
  await page.unroute(pattern, trickle);
  const progress = readings.map(({ progress }) => progress);
  const rises = progress.some((value, at) => at > 0 && value > progress[at - 1]) && progress.every((value, at) => at === 0 || value >= progress[at - 1] - 1e-9);
  check("while a slow link fills what playing waits for, the ring shows", ringing && readings.length > 0, `${readings.length} readings`);
  check("its arc rises and never falls back", rises && progress.at(-1) > progress[0], progress.map((value) => value.toFixed(2)).join(" "));
  check("known frame progress uses a determinate ring", readings.length > 0 && readings.every(({ determinate }) => determinate));
  check(
    "and its tooltip says how far it is and how fast frames arrive",
    /^Loading view — (\d+(?:\.\d+)?|< 0\.01) % · (\d+\.\d MB\/s|\d+ kB\/s)$/.test(tooltip ?? "") && !/ 0 kB\/s$/.test(tooltip),
    JSON.stringify(tooltip),
  );
}

// With the budget full, playing forward keeps fetching what lies ahead: bytes keep arriving, the frames
// ahead become exact, and what lies behind is what goes.
{
  const start = span * 3;
  await page.evaluate((frame) => window.cavitas.setFrame(frame), start);
  await page.waitForFunction((frame) => [frame - 1, frame].every((at) => window.cavitas.frameStream().exact(at)), start, { timeout: 30_000 });
  const at = await mark();
  await toggle();
  const samples = await page.evaluate(async () => {
    const out = [];
    const began = performance.now();
    while (performance.now() - began < 9000) {
      const stream = window.cavitas.frameStream();
      out.push({ ms: performance.now() - began, held: stream.held, budget: stream.budget, received: stream.received });
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return out;
  });
  await toggle();
  const reached = await playhead();
  const { bound } = await since(at);
  const full = samples.findIndex(({ held, budget }) => held >= 0.85 * budget);
  const after = full < 0 ? [] : samples.slice(full);
  const arriving = after.length > 1 ? after.at(-1).received - after[0].received : 0;
  const previews = bound.filter(([, , exact]) => !exact).length;
  check("played on, what the page holds reaches its budget", full >= 0, `${(Math.max(...samples.map(({ held }) => held)) / 1e6).toFixed(1)} of ${(budget / 1e6).toFixed(1)} MB`);
  check(
    "after it is full, the pieces ahead keep arriving",
    arriving >= 2 * span * sites * 6,
    `${(arriving / 1e6).toFixed(1)} MB in the ${after.length ? ((after.at(-1).ms - after[0].ms) / 1000).toFixed(1) : 0} s after`,
  );
  check(
    "and the playhead plays on through frames that are exact",
    reached - start >= 3 * span && previews === 0,
    `frame ${start} to ${reached}, ${bound.length} bound, ${previews} previews`,
  );
  check("what is held stays within the budget", Math.max(...samples.map(({ held }) => held)) <= budget * 1.05);
}

// Scrubbed over every frame, as fast as a hand drags, then played from near the start: the frame lands exact
// and the chunks ahead arrive, so the playhead passes the chunk after the one it started in.
{
  const count = await page.evaluate(() => window.cavitas.frameStream().count);
  await page.evaluate(async (count) => {
    for (let frame = 0; frame < count; frame += 8) {
      window.cavitas.setFrame(frame);
      await new Promise((resolve) => setTimeout(resolve, 4));
    }
  }, count);
  const start = 2;
  await page.evaluate((frame) => window.cavitas.setFrame(frame), start);
  const landed = await page.waitForFunction((frame) => window.cavitas.frameStream().exact(frame), start, { timeout: 30_000 }).then(() => true, () => false);
  const at = await mark();
  const before = await page.evaluate(() => window.cavitas.frameStream().received);
  await toggle();
  const passed = await page
    .waitForFunction((past) => Number(document.querySelector('[role="slider"]').getAttribute("aria-valuenow")) - 1 > past, 2 * span + 8, { timeout: 30_000 })
    .then(() => true, () => false);
  await toggle();
  const arrived = (await page.evaluate(() => window.cavitas.frameStream().received)) - before;
  const { bound } = await since(at);
  check(
    "scrubbed over every frame, then played, the chunks ahead arrive and the playhead passes the first buffer",
    landed && passed && arrived >= span * sites * 6 && bound.every(([, , exact]) => exact),
    `at ${await playhead()}, ${(arrived / 1e6).toFixed(1)} MB arrived, ${bound.filter(([, , exact]) => !exact).length} previews`,
  );
}

// The rail's buffered band is exactly the frames the page holds exact.
{
  await page.waitForTimeout(1500);
  const band = await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const stream = window.cavitas.frameStream();
    const drawn = [...document.querySelectorAll(".frame-rail-buffered")].map((node) => [Number(node.dataset.first), Number(node.dataset.last)]);
    const exactFrames = [];
    for (let frame = 0; frame < stream.count; frame += 1) if (stream.exact(frame)) exactFrames.push(frame);
    return { drawn, exactFrames };
  });
  const covered = new Set(band.drawn.flatMap(([first, last]) => Array.from({ length: last - first + 1 }, (_, at) => first + at)));
  const same = covered.size === band.exactFrames.length && band.exactFrames.every((frame) => covered.has(frame));
  check(
    "the rail's buffered band covers exactly the frames that are exact",
    band.drawn.length > 0 && same,
    `${band.drawn.length} runs over ${covered.size} frames, ${band.exactFrames.length} exact`,
  );

  // Scrubbed back into what was played, the frame is exact at once.
  const back = band.drawn.at(-1)[0] + 3;
  const landed = await page.evaluate(async (frame) => {
    const bound = window.cavitas.probe().bound;
    const before = bound.length;
    window.cavitas.setFrame(frame);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    return bound.slice(before).filter(([, at]) => at === frame).map(([, , exact]) => exact);
  }, back);
  check(`scrubbed back to frame ${back}, inside what is buffered, it is drawn exact at once`, landed.length > 0 && landed.every(Boolean), JSON.stringify(landed));
}

check("no page errors", errors.length === 0, errors.join(" | "));
await browser.close();
process.exit(failures.length ? 1 : 0);
