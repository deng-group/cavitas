import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * The linked viewer in a host that allows neither a window nor a connection.
 *
 * VS Code sandboxes every notebook output without `allow-popups`, so
 * `window.open` inside one returns null and no browser setting changes it. Its
 * webview then declares `connect-src https:`, and a frame written with `srcdoc`
 * inherits its parent's content security policy, so the viewer may not open a
 * connection to the loopback session serving its linked window either. Both
 * restrictions are the host's, and nothing inside the frame can lift them.
 *
 * What remains is the kernel. The frame speaks to the page holding it, that page
 * speaks to Python, and Python speaks to the session. This exercises that road,
 * one layer at a time, in VS Code's own shape:
 *
 *   top.html      the workbench. Unsandboxed and unrestricted, so it stands in
 *                 for the two things only VS Code can do: open an external
 *                 window, and reach the session on the kernel's behalf.
 *   cell.html     the webview, sandboxed and carrying VS Code's policy. Stands
 *                 in for the widget's front end and relays in both directions.
 *   the frame     the viewer, written with `srcdoc` so it inherits that policy
 *                 exactly as it does in a notebook.
 *
 * Both pages are served over HTTP rather than opened from disk. A `file://` page
 * is a cross-origin request Chromium refuses outright, which would make the two
 * ends fail to reach each other for a reason that has nothing to do with them.
 *
 * The page, the session and the address are all real, from `View`. Python's
 * own half of the relay is a thread and a queue and is tested in Python; see
 * `tests/test_viewer_session.py`.
 */

const REPO = resolve(import.meta.dirname, "../..");
const SCENE = resolve(REPO, "scene.html");
const work = mkdtempSync(join(tmpdir(), "cavitas-link-"));

// Everything is said as it happens. A run that hangs or throws halfway is a
// result too, and one that reports only at the end reports nothing at all.
const checks = [];
const check = (name, passed, detail = "") => {
  const line = `${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`;
  checks.push(line);
  console.log(line);
};
const stage = (name) => console.log(`\n--- ${name}`);

const WATCHDOG = 180_000;
const watchdog = setTimeout(() => {
  check("the run finished inside four minutes", false);
  process.exit(1);
}, WATCHDOG);
watchdog.unref();

process.on("exit", () => rmSync(work, { recursive: true, force: true }));
process.on("uncaughtException", (error) => {
  check("the run reached the end", false, String(error).split("\n")[0]);
  process.exit(1);
});
process.on("unhandledRejection", (error) => {
  check("the run reached the end", false, String(error).split("\n")[0]);
  process.exit(1);
});

/** VS Code's notebook webview policy, from `backLayerWebView.ts`. */
const POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' https: blob: data:",
  "style-src 'unsafe-inline' https:",
  "img-src https: http: data: blob:",
  "font-src https: data:",
  "connect-src https:",
  "child-src https: data:",
  "worker-src blob: data:",
].join("; ");

const attribute = (text) =>
  text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

// ------------------------------------------------------------- the kernel ---

stage("starting a real session from View");

const helper = join(work, "session.py");
writeFileSync(
  helper,
  [
    "import json, re, sys, time",
    "from pathlib import Path",
    `sys.path.insert(0, ${JSON.stringify(REPO)})`,
    "from cavitas.studio.web import View",
    `text = Path(${JSON.stringify(SCENE)}).read_text(encoding="utf-8")`,
    'found = re.search(r"window\\.__CAVITAS_SCENE__=(.*?);</script>", text, re.S)',
    "document = json.loads(found.group(1))",
    // The markers are off unless a scene turns them on, and a cavity's eye is then shut (`spec/rendering/cavities.md`).
    'document["style"]["showCavities"] = True',
    // A set of two, so the left strip is drawn and has somewhere to step to.
    // The members are the same structure under two names: what is being tested
    // is which member each copy is showing, not the geometry of either.
    'other = json.loads(json.dumps(document))',
    'other["title"] = "member two"',
    'manifest = {"query": "margin < 0.5", "of": 2, "value": "margin", "sort": "margin",',
    '            "items": [{"name": "member one", "formula": "C", "values": {"margin": 0.3}},',
    '                      {"name": "member two", "formula": "N", "values": {"margin": 0.1}}],',
    '            "documents": [document, other], "embedded": 2}',
    'viewer = View._from_document(document, height=620, width="1000px", selection=manifest)',
    "url = viewer.open_link(None)",
    'sys.stdout.write(json.dumps({"url": url, "session": viewer._link.session,',
    '                             "page": viewer.page_html()}) + "\\n")',
    "sys.stdout.flush()",
    "while True: time.sleep(3600)",
  ].join("\n"),
  "utf-8",
);

const kernel = spawn("python", [helper], { cwd: REPO });
process.on("exit", () => kernel.kill());
kernel.stderr.on("data", (chunk) => process.stderr.write(chunk));

const announced = await new Promise((done, fail) => {
  let buffered = "";
  kernel.stdout.on("data", (chunk) => {
    buffered += chunk.toString();
    const line = buffered.indexOf("\n");
    if (line >= 0) done(JSON.parse(buffered.slice(0, line)));
  });
  kernel.on("exit", (code) => fail(new Error(`the session helper exited with ${code}`)));
  setTimeout(() => fail(new Error("the session helper never announced a URL")), 60_000);
});

// Every scene a notebook draws shares one port, each under a token of its own behind the prefix the pages' server knows
// (`TOKEN_PREFIX`, `cavitas/studio/link_session.py`).
check(
  "Python serves a link session",
  /^http:\/\/127\.0\.0\.1:\d+\/cavitas-[0-9a-f]+\/$/.test(announced.url),
  announced.url,
);

// -------------------------------------------------------------- the pages ---

const CELL = `<!doctype html><html><head>
<meta http-equiv="Content-Security-Policy" content="${POLICY}">
</head><body style="margin:0">
<iframe id="viewer" style="width:1000px;height:620px;border:0"
  sandbox="allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox allow-modals"
  allow="local-network-access" title="Cavitas viewer"
  srcdoc="${attribute(announced.page)}"></iframe>
<script>
  const host = "cavitas:link-host";
  const frame = document.getElementById("viewer");

  // Standing in for the widget: everything the frame says goes to the page above,
  // which is the only one here with a route to the session.
  addEventListener("message", (event) => {
    if (event.source === frame.contentWindow) {
      const data = event.data;
      if (data?.cavitas !== host) return;
      if (data.kind === "relay") {
        parent.postMessage({ cavitas: "test:relay", messages: data.messages }, "*");
        return;
      }
      if (data.kind === "request") {
        frame.contentWindow.postMessage({ cavitas: host, kind: "accepted" }, "*");
        frame.contentWindow.postMessage({ cavitas: host, kind: "opened",
          url: ${JSON.stringify(announced.url)}, session: ${JSON.stringify(announced.session)} }, "*");
        parent.postMessage({ cavitas: "test:open", url: ${JSON.stringify(announced.url)} }, "*");
      }
      return;
    }
    if (event.source === parent && event.data?.cavitas === "test:inbound") {
      frame.contentWindow.postMessage({ cavitas: host, kind: "relay", messages: event.data.messages }, "*");
    }
  });
</script>
</body></html>`;

const TOP = `<!doctype html><html><body style="margin:0">
<iframe id="webview" src="cell.html" style="width:100%;height:900px;border:0"
  sandbox="allow-same-origin allow-pointer-lock allow-scripts allow-downloads"></iframe>
<script>
  const base = ${JSON.stringify(announced.url)};
  const session = ${JSON.stringify(announced.session)};
  const cell = document.getElementById("webview");
  window.__relayed = 0;

  // Standing in for Python: joined to the session as the peer the notebook
  // cannot be, carrying each direction between the session and the webview.
  const stream = new EventSource(base + "events?session=" + session + "&peer=source");
  stream.onmessage = (event) => {
    cell.contentWindow.postMessage(
      { cavitas: "test:inbound", messages: [JSON.parse(event.data)] }, "*");
  };
  addEventListener("message", (event) => {
    if (event.data?.cavitas === "test:open") { window.open(event.data.url, "_blank"); return; }
    if (event.data?.cavitas !== "test:relay") return;
    window.__relayed += 1;
    fetch(base + "publish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session, peer: "source", messages: event.data.messages }),
    }).catch(() => undefined);
  });
</script>
</body></html>`;

const pages = { "/top.html": TOP, "/cell.html": CELL };
const host = createServer((request, reply) => {
  const body = pages[request.url.split("?")[0]];
  if (body === undefined) {
    reply.writeHead(404).end();
    return;
  }
  reply.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(body);
});
await new Promise((done) => host.listen(0, "127.0.0.1", done));
const workbench = `http://127.0.0.1:${host.address().port}/top.html`;
process.on("exit", () => host.close());

// --------------------------------------------------------------- the test ---

stage("opening the notebook's half");

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 950 } });
const page = await context.newPage();
const refusals = [];
page.on("console", (message) => {
  const text = message.text();
  if (text.includes("allow-popups")) refusals.push(`popup: ${text}`);
});

await page.goto(workbench, { waitUntil: "load" });
const cell = page.frameLocator("#webview");
const viewer = cell.frameLocator("#viewer");
await viewer.locator("canvas:not([data-backend])").waitFor({ timeout: 60_000 });
await page.waitForTimeout(1200);
check("the viewer draws under the host's content policy", true);

/** Whatever `work` answers within `ms`, or `fallback` — never a hang. */
async function within(ms, work, fallback) {
  let timer;
  const capped = new Promise((done) => {
    timer = setTimeout(() => done(fallback), ms);
  });
  try {
    return await Promise.race([work(), capped]);
  } catch (error) {
    return `threw: ${String(error).split("\n")[0]}`;
  } finally {
    clearTimeout(timer);
  }
}

async function openTab(frame, title) {
  // A window too narrow for a set's list and its panel together opens with the
  // panel shut; open it the way a reader does, then go to its home screen.
  if (!(await frame.locator(".panel-frame-open").count())) {
    await frame.locator('button[aria-label="Open the panel (P)"]').click({ timeout: 20_000 });
  }
  await home(frame);
  const tab = frame.locator(`nav[aria-label="Panel sections"] button:has-text("${title}")`);
  try {
    await tab.click({ timeout: 20_000 });
  } catch (error) {
    // Which of the two it is matters: a tile that is not there is a panel drawn
    // wrong, and a tab that is there and never settles is a viewer still being
    // re-rendered by traffic that should have stopped.
    const nav = frame.locator('nav[aria-label="Panel sections"]');
    const labels = await nav.locator("button").allInnerTexts().catch(() => ["(unreadable)"]);
    throw new Error(
      `could not open the ${title} tab (${String(error).split("\n")[0]}); nav offers ${JSON.stringify(labels)}`,
    );
  }
  await new Promise((done) => setTimeout(done, 150));
}

/** How many readings go on the wire over `span`, with a label for the report. */
async function measure(span) {
  let traffic = 0;
  const count = (request) => {
    if (request.method() === "POST" && request.url().includes("publish")) traffic += 1;
  };
  context.on("request", count);
  await page.waitForTimeout(span);
  context.off("request", count);
  return traffic;
}

async function waitForNumber(locator, expected, timeout = 10_000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (Math.abs(Number(await locator.inputValue()) - expected) < 0.001) return true;
    await new Promise((done) => setTimeout(done, 50));
  }
  return false;
}

await openTab(viewer, "Scene");
const sourceX = viewer.locator('input[aria-label="Camera angle x"]');
const sourceY = viewer.locator('input[aria-label="Camera angle y"]');
const sourceZoom = viewer.locator('input[aria-label="Camera zoom"]');
await sourceX.fill("23");
await sourceZoom.fill("1.7");
await page.waitForTimeout(200);

stage("asking the host for a window it will not open");

// Attached to the window before it exists. A page that fails while it is drawing
// has already failed by the time anything can be asked of it, and the listener
// that would have said why is the one attached afterwards.
context.on("page", (opened) => {
  opened.on("pageerror", (error) => console.log("  > linked threw:", String(error).split("\n")[0]));
  opened.on("crash", () => console.log("  > linked crashed"));
  opened.on("console", (message) => {
    if (message.type() === "error") console.log("  > linked logged:", message.text().slice(0, 200));
  });
});

const opening = context.waitForEvent("page", { timeout: 60_000 });
await viewer.locator('button[aria-label="Open synchronized window"]').click({ timeout: 20_000 });
const linked = await opening;
await linked.waitForLoadState("domcontentloaded");
// A window the browser opened is sized by the browser, not by the context, and
// the panel's tabs sit at the bottom of whatever it decided on.
await linked.setViewportSize({ width: 1280, height: 950 });

check("the host does refuse the window this test is about", refusals.some((r) => r.startsWith("popup")));
check("the linked viewer is served from the session", linked.url().startsWith(announced.url), linked.url());

// A window whose renderer has stopped answering looks, from out here, exactly
// like a window that drew nothing — and the two want opposite fixes. So the
// first thing asked of it is the most trivial question there is, capped.
const answers = await within(20_000, () => linked.evaluate(() => document.readyState), "(no answer)");
check("the linked window's renderer answers", answers !== "(no answer)", `readyState=${answers}`);

const drew = await within(45_000, async () => {
  await linked.locator("canvas:not([data-backend])").waitFor({ timeout: 40_000 });
  return `buttons=${await linked.locator("button").count()}`;
}, "(no answer)");
check("the linked window drew the panel", String(drew).startsWith("buttons="), String(drew));

stage("the two copies, left alone");

// A reading applied to a viewport does not come back out of it unchanged, and
// sending that difference back starts the two copies chasing each other: a drift
// too small to see, and enough traffic to lock up a notebook and the window both.
// Measured before anything else is asked of the window, because a viewer that is
// still being re-rendered by that traffic never holds still long enough to click.
const idle = await measure(3000);
check("the two copies settle when nobody touches them", idle <= 2, `publishes in 3s = ${idle}`);

await openTab(linked, "Scene");
const linkedX = linked.locator('input[aria-label="Camera angle x"]');
const linkedY = linked.locator('input[aria-label="Camera angle y"]');
const linkedZoom = linked.locator('input[aria-label="Camera zoom"]');
await linkedX.waitFor({ timeout: 20_000 });
check("the linked window opens on the source viewpoint", await waitForNumber(linkedX, 23));
// The turn travels and the framing does not. An offset and a zoom are both
// measured from `Fit All` inside this window's own canvas, which is not the size
// of the one that sent them, so the window fits the scene for itself.
check(
  "the linked window frames the scene for its own canvas",
  await waitForNumber(linkedZoom, 1),
  `zoom=${await linkedZoom.inputValue()}`,
);

stage("carrying what each end does");

await sourceX.fill("42");
check("camera motion reaches the linked window", await waitForNumber(linkedX, 42));

await linkedY.fill("-31");
check("camera motion returns to the notebook", await waitForNumber(sourceY, -31));

// Each window keeps its own framing while both are turned together. This is
// what the link used to get wrong: the camera reading carried an offset and a
// zoom measured from one window's fit, the other applied them to its own, and
// the structure slid across the far canvas every time a scene was re-fitted.
const linkedOffsetY = linked.locator('input[aria-label="Camera offset y"]');
await linkedZoom.fill("2.4");
await linkedOffsetY.fill("3");
await sourceX.fill("17");
check("turning one window turns the other", await waitForNumber(linkedX, 17));
check(
  "a zoom made in the window stays in the window",
  Math.abs(Number(await linkedZoom.inputValue()) - 2.4) < 0.001 &&
    Math.abs(Number(await sourceZoom.inputValue()) - 1.7) < 0.001,
  `linked=${await linkedZoom.inputValue()} source=${await sourceZoom.inputValue()}`,
);
check(
  "a pan made in the window stays in the window",
  Math.abs(Number(await linkedOffsetY.inputValue()) - 3) < 0.001 &&
    Math.abs(Number(await viewer.locator('input[aria-label="Camera offset y"]').inputValue())) < 0.001,
  `linked=${await linkedOffsetY.inputValue()}`,
);

// A per-cavity edit, to show the relay carries the scene and not only the camera.
await openTab(linked, "Cavities");
// A cavity row's own eye; the tab's "Hide the marker behind" switch is a setting.
const hide = linked.locator('button.icon-btn[aria-label^="Hide "]').first();
const label = (await hide.getAttribute("aria-label")).replace("Hide ", "");
await hide.click({ timeout: 20_000 });
await openTab(viewer, "Cavities");
const shown = viewer.locator(`button[aria-label="Show ${label}"]`);
let carried = false;
for (let attempt = 0; attempt < 60 && !carried; attempt += 1) {
  carried = (await shown.count()) === 1;
  if (!carried) await page.waitForTimeout(100);
}
check("a scene edit returns to the notebook", carried);

stage("the list on the left edge");

/** Which member a copy is showing, as its strip and its title field report it. */
async function showing(frame) {
  return {
    cursor: Number(await frame.locator(".strip-controls[data-cursor]").getAttribute("data-cursor")),
    // The list names no member in a header of its own; its row for the member
    // on screen is the one marked selected, and its first line is the name.
    name: (await frame.locator('.strip-list li[data-selected="true"] button[aria-current] span').first().textContent())?.trim(),
    title: (await frame.locator('button[aria-description="Rename this scene"]').innerText()).trim(),
  };
}

/** Wait for a copy to be showing `cursor`, and report what it ended up on. */
async function waitForMember(frame, cursor, timeout = 15_000) {
  const started = Date.now();
  let seen;
  while (Date.now() - started < timeout) {
    seen = await showing(frame);
    if (seen.cursor === cursor) return seen;
    await page.waitForTimeout(100);
  }
  return seen;
}

check(
  "the linked window drew the list",
  (await linked.locator(".strip-pane").count()) === 1,
);

// Stepping the set is the one panel action that changes what is on screen
// rather than how it is drawn, so it is checked by the scene as well as by the
// cursor: a window that moved its cursor and kept the first structure would
// report the wrong member's clearances under the right member's name.
// The arrows stand in the row over the list, not in the list itself.
await viewer.locator('.strip-controls button[aria-label^="Next"]').click({ timeout: 20_000 });
const stepped = await waitForMember(linked, 1);
check(
  "stepping the notebook's list steps the window's",
  stepped?.cursor === 1 && stepped.name === "member two",
  JSON.stringify(stepped),
);
check("the window swapped the structure with it", stepped?.title === "member two", stepped?.title);

// And back, from the other end, by clicking a row rather than the arrow.
// A window too narrow for the list and the panel together opens with the list
// shut; open it the way a reader does.
if (!(await linked.locator(".strip-pane").isVisible())) {
  await linked.locator('button[aria-label="Open the list (L)"]').click({ timeout: 20_000 });
}
await linked.locator(".strip-pane li button").first().click({ timeout: 20_000 });
const returned = await waitForMember(viewer, 0);
check(
  "picking a row in the window returns the notebook to that member",
  returned?.cursor === 0 && returned.name === "member one",
  JSON.stringify(returned),
);

// The list is a surface as well as a cursor, and the panel opposite it already
// carries its own open state across; both edges of the window behave alike.
await linked.locator('button[aria-label="Close the list (L)"]').click({ timeout: 20_000 });
let closed = false;
for (let attempt = 0; attempt < 60 && !closed; attempt += 1) {
  closed = !(await viewer.locator(".strip-pane").isVisible());
  if (!closed) await page.waitForTimeout(100);
}
check("closing the list in the window closes it in the notebook", closed);

stage("closing the window");

// Closing is the last thing that has to arrive: a reading taken while the window
// is going away, which the rate limit would otherwise still be holding.
await openTab(linked, "Scene");
await linked.locator('input[aria-label="Camera angle y"]').fill("77");
await linked.close({ runBeforeUnload: true });
check("the closing reading arrives before the window goes", await waitForNumber(sourceY, 77, 15_000));

await browser.close();
kernel.kill();
host.close();
console.log("");
process.exit(checks.some((line) => line.startsWith("FAIL")) ? 1 : 0);

/** The panel's sections are reached from its home screen; inside one, Home is the way back to it. */
async function home(context) {
  const button = context.locator(".panel-home:not(.invisible)");
  if (await button.count()) await button.click();
}
