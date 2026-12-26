import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { join, resolve } from "node:path";

/**
 * The notebook path, end to end: a sandboxed frame with no storage of its own.
 *
 * This is the arrangement the viewer is actually shown in when a cell calls
 * `cavitas.View` without anywidget behind it — an iframe sandboxed without
 * `allow-same-origin`, so the page inside has an opaque origin and touching
 * `localStorage` throws. Everything it remembers has to go through the window
 * holding it. The page under test is the one Python emits, built by Python, so
 * the two halves of that conversation are checked against each other rather
 * than against a copy of one of them.
 */

const REPO = resolve(import.meta.dirname, "../..");
const SCENE = resolve(REPO, "scene.html");
const WRITTEN = 700;

const checks = [];
const check = (name, passed, detail = "") =>
  checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);

/** The exact HTML a notebook cell is handed, asked for from Python itself. */
function notebookOutput() {
  const script = join(mkdtempSync(join(tmpdir(), "cavitas-")), "emit.py");
  writeFileSync(
    script,
    [
      "import json, re, sys",
      "from pathlib import Path",
      // The script is written to a temp directory, so it is that directory and
      // not the working one that lands on the import path.
      `sys.path.insert(0, ${JSON.stringify(REPO)})`,
      "from cavitas.studio.web import View",
      `text = Path(${JSON.stringify(SCENE)}).read_text(encoding="utf-8")`,
      'found = re.search(r"window\\.__CAVITAS_SCENE__=(.*?);</script>", text, re.S)',
      "document = json.loads(found.group(1))",
      'document["style"] = {**document.get("style", {}), "showCavities": True}',
      'sys.stdout.write(View._from_document(document, height=700, width="1100px")._repr_html_())',
    ].join("\n"),
    "utf-8",
  );
  return execFileSync("python", [script], { cwd: REPO, maxBuffer: 64 * 1024 * 1024 }).toString();
}

const page_html = notebookOutput();
check("the notebook output sandboxes the frame", /sandbox="allow-scripts/.test(page_html));
check(
  "the notebook permits an ordinary linked browser window",
  page_html.includes("allow-popups-to-escape-sandbox"),
);
check("the notebook keeps its normal loopback delegation", page_html.includes('allow="local-network-access"'));
check("the notebook output carries the storage bridge", page_html.includes("cavitas:viewer-state:v3"));

// Written beside the scene so the parent is the same file:// origin the rest of
// the checks read `localStorage` from, and taken away again however this ends.
const host = resolve(REPO, "notebook-frame.test.html");
const bare = resolve(REPO, "notebook-bare.test.html");
process.on("exit", () => {
  rmSync(host, { force: true });
  rmSync(bare, { force: true });
});
writeFileSync(host, `<!doctype html><html><body>${page_html}</body></html>`, "utf-8");
const url = pathToFileURL(host).href;

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

async function openNotebook() {
  const page = await context.newPage();
  // Installed before the page runs, because the picture the panel takes of
  // itself is sent as soon as the scene settles — which is well before any
  // check below gets a chance to start listening for it.
  await page.addInitScript(() => {
    window.__previews = [];
    window.addEventListener("message", (event) => {
      if (event.data?.cavitas === "preview") window.__previews.push(event.data.preview);
    });
  });
  await page.goto(url, { waitUntil: "networkidle" });
  const frame = page.frameLocator("iframe");
  await frame.locator("canvas").waitFor({ timeout: 20_000 });
  await page.waitForTimeout(1500);
  return { page, frame };
}

async function openTab(frame, title) {
  await home(frame);
  await frame.locator(`nav[aria-label="Panel sections"] button:has-text("${title}")`).click();
  await new Promise((done) => setTimeout(done, 150));
}

async function waitForNumber(locator, expected, timeout = 5000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (Math.abs(Number(await locator.inputValue()) - expected) < 0.001) return true;
    await new Promise((done) => setTimeout(done, 50));
  }
  return false;
}

let { page, frame } = await openNotebook();
await page.evaluate(() => localStorage.clear());

check(
  "a notebook shows only the open-in-browser button",
  (await frame.locator('button[aria-label="Open synchronized window"]').count()) === 1,
);
check(
  "a notebook does not show the local full-screen button",
  (await frame.locator('button[aria-label="Enter full screen"]').count()) === 0,
);

// The height of a cell's output is whatever Python said, and the grip under the
// frame is the only way to change it without running the cell again. It lives
// in the notebook's document rather than in the page: a sandboxed frame cannot
// resize the element that holds it.
const grip = page.locator('[role="separator"][aria-label="Resize the viewer"]');
check("the notebook output carries a height grip", (await grip.count()) === 1);
const frameHeight = () => page.locator("iframe").evaluate((node) => node.getBoundingClientRect().height);
const startedAt = await frameHeight();
// The frame's own hairline border is on either side of the height Python set.
check("the frame opens at the height Python asked for", Math.abs(startedAt - WRITTEN) <= 2, `${startedAt}`);
// Measured again before each drag, because the grip follows the edge it moves:
// the second press is not where the first one was.
const dragGrip = async (by) => {
  const box = await grip.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  // Through the frame on the way up, which is the drag that would otherwise
  // stop dead: an iframe swallows the moves of a drag that began outside it,
  // and the pointer capture on the grip is what keeps them coming.
  await page.mouse.move(box.x + box.width / 2, box.y + by, { steps: 12 });
  await page.mouse.up();
};
await dragGrip(-200);
const shortened = await frameHeight();
check("dragging the grip up shortens the frame", shortened < startedAt - 150, `${startedAt} to ${shortened}`);
await dragGrip(300);
const lengthened = await frameHeight();
check("and dragging it down lengthens it again", lengthened > shortened + 250, `${shortened} to ${lengthened}`);
await grip.focus();
await page.keyboard.press("ArrowUp");
check("an arrow key moves it too", (await frameHeight()) < lengthened - 30, `${lengthened}`);
check("the scene survives the resize", (await frame.locator("canvas").count()) === 1);

// The browser page reuses that same corner slot for native browser full screen
// plus the scene-first controls. The notebook keeps the link because its frame
// cannot request native full screen reliably.
const browserPage = await context.newPage();
await browserPage.goto(pathToFileURL(SCENE).href, { waitUntil: "networkidle" });
await browserPage.locator("canvas").waitFor({ timeout: 20_000 });
await browserPage.waitForTimeout(1500);
const standaloneFullscreenButton = browserPage.locator('button[aria-label="Enter full screen"]');
check("a browser page uses the link slot for full screen", (await standaloneFullscreenButton.count()) === 1);
check(
  "a browser page does not show the synchronized-window button",
  (await browserPage.locator('button[aria-label="Open synchronized window"]').count()) === 0,
);
// A control fades with the row it stands in, whose opacity its own never
// shows: what is on the screen is the product of every opacity up the tree.
await standaloneFullscreenButton.click();
await browserPage.waitForTimeout(250);
check(
  "the browser full-screen button enters quiet scene mode",
  (await browserPage.locator(".immersive-mode").count()) === 1,
);
check(
  "on entering it the controls stay long enough to be seen going",
  await browserPage.locator(".immersive-mode").evaluate((root) =>
    ((node) => { let seen = 1; for (let at = node; at; at = at.parentElement) seen *= Number(getComputedStyle(at).opacity); return seen; })(root.querySelector('button[aria-label="Exit full screen"]')) === 1),
);
await browserPage.waitForTimeout(2300);
check(
  "then quiet scene mode hides controls and axes",
  await browserPage.locator(".immersive-mode").evaluate((root) => {
    const button = root.querySelector('button[aria-label="Exit full screen"]');
    const toggle = root.querySelector('button[aria-label="Open the panel (P)"]');
    const axis = root.querySelector(".scene-gizmo");
    return [button, toggle, axis].every((node) => node && ((node) => { let seen = 1; for (let at = node; at; at = at.parentElement) seen *= Number(getComputedStyle(at).opacity); return seen; })(node) === 0);
  }),
);
check(
  "an idle full-screen scene hides the mouse cursor",
  await browserPage.locator(".immersive-mode").evaluate((root) => root.classList.contains("immersive-cursor-hidden")),
);
const browserRoot = browserPage.locator("#cavitas-root");
const browserBox = await browserRoot.boundingBox();
const browserWidth = browserBox?.width ?? 1280;
const browserHeight = browserBox?.height ?? 800;
const centre = { x: Math.floor(browserWidth / 2), y: Math.floor(browserHeight / 2) };
await browserRoot.hover({ position: { x: 20, y: 20 } });
await browserPage.waitForTimeout(250);
const exitFullscreenButton = browserPage.locator('button[aria-label="Exit full screen"]');
await exitFullscreenButton.waitFor();
check(
  "touching the top-left edge fades the controls in",
  await exitFullscreenButton.evaluate((button) => ((node) => { let seen = 1; for (let at = node; at; at = at.parentElement) seen *= Number(getComputedStyle(at).opacity); return seen; })(button) === 1),
);
check(
  "moving the mouse restores its cursor",
  await browserPage.locator(".immersive-mode").evaluate((root) => !root.classList.contains("immersive-cursor-hidden")),
);
await browserRoot.hover({ position: centre });
await browserPage.waitForTimeout(250);
check(
  "leaving the edges keeps the controls a moment",
  await exitFullscreenButton.evaluate((button) => ((node) => { let seen = 1; for (let at = node; at; at = at.parentElement) seen *= Number(getComputedStyle(at).opacity); return seen; })(button) === 1),
);
await browserPage.waitForTimeout(2300);
check(
  "and then fades them out",
  await exitFullscreenButton.evaluate((button) => ((node) => { let seen = 1; for (let at = node; at; at = at.parentElement) seen *= Number(getComputedStyle(at).opacity); return seen; })(button) === 0),
);
await browserRoot.hover({ position: { x: Math.floor(browserWidth - 20), y: 20 } });
await browserPage.waitForTimeout(250);
await exitFullscreenButton.waitFor();
check(
  "touching the top-right edge fades the controls in",
  await exitFullscreenButton.evaluate((button) => ((node) => { let seen = 1; for (let at = node; at; at = at.parentElement) seen *= Number(getComputedStyle(at).opacity); return seen; })(button) === 1),
);
await browserPage.locator('button[aria-label="Open the panel (P)"]').click();
await browserPage.locator('button[aria-label="Close the panel (P)"]').waitFor();
await browserRoot.hover({ position: { x: Math.floor(browserWidth - 200), y: centre.y } });
await browserPage.waitForTimeout(250);
check(
  "an open panel keeps the controls visible",
  await exitFullscreenButton.evaluate((button) => ((node) => { let seen = 1; for (let at = node; at; at = at.parentElement) seen *= Number(getComputedStyle(at).opacity); return seen; })(button) === 1),
);
await browserPage.locator('button[aria-label="Close the panel (P)"]').click();
await browserRoot.hover({ position: centre });
await browserPage.waitForTimeout(2300);
await browserRoot.hover({ position: { x: 20, y: centre.y } });
await browserPage.waitForTimeout(250);
await exitFullscreenButton.waitFor();
check(
  "touching the left edge fades the controls in",
  await exitFullscreenButton.evaluate((button) => ((node) => { let seen = 1; for (let at = node; at; at = at.parentElement) seen *= Number(getComputedStyle(at).opacity); return seen; })(button) === 1),
);
await browserRoot.hover({ position: centre });
await browserPage.waitForTimeout(2300);
check(
  "a drag on the scene is followed too",
  await (async () => {
    await browserPage.mouse.move(centre.x, centre.y);
    await browserPage.mouse.down();
    await browserPage.mouse.move(centre.x + 40, centre.y + 10);
    await browserPage.mouse.move(24, centre.y + 10);
    await browserPage.waitForTimeout(250);
    const shown = await exitFullscreenButton.evaluate((button) => ((node) => { let seen = 1; for (let at = node; at; at = at.parentElement) seen *= Number(getComputedStyle(at).opacity); return seen; })(button) === 1);
    await browserPage.mouse.up();
    await browserRoot.hover({ position: centre });
    await browserPage.waitForTimeout(2300);
    return shown;
  })(),
);
await browserRoot.hover({ position: { x: centre.x, y: Math.floor(browserHeight - 20) } });
await browserPage.waitForTimeout(250);
await exitFullscreenButton.waitFor();
check(
  "touching the bottom edge fades the controls in",
  await exitFullscreenButton.evaluate((button) => ((node) => { let seen = 1; for (let at = node; at; at = at.parentElement) seen *= Number(getComputedStyle(at).opacity); return seen; })(button) === 1),
);
await exitFullscreenButton.click();
await browserPage.waitForFunction(() => document.fullscreenElement === null);
check(
  "the browser full-screen button exits quiet scene mode",
  (await browserPage.locator(".immersive-mode").count()) === 0,
);
await browserPage.close();

// The browser's own full screen (F11) says nothing through the Fullscreen API;
// the display-mode query is stood in for, since a headless browser has no F11.
const f11Page = await context.newPage();
await f11Page.addInitScript(() => {
  const listeners = new Set();
  const query = { matches: false, addEventListener: (_, listener) => listeners.add(listener), removeEventListener: (_, listener) => listeners.delete(listener) };
  const real = window.matchMedia.bind(window);
  window.matchMedia = (text) => (text === "(display-mode: fullscreen)" ? query : real(text));
  window.__f11 = (on) => { query.matches = on; for (const listener of listeners) listener(); };
});
await f11Page.goto(pathToFileURL(SCENE).href, { waitUntil: "networkidle" });
await f11Page.locator("canvas").waitFor({ timeout: 20_000 });
await f11Page.waitForTimeout(800);
await f11Page.evaluate(() => window.__f11(true));
await f11Page.waitForTimeout(2600);
check(
  "the browser's own full screen enters quiet scene mode, and the controls go",
  await f11Page.evaluate(() => {
    const root = document.querySelector(".immersive-mode");
    const axis = root?.querySelector(".scene-gizmo");
    return Boolean(root && axis && ((node) => { let seen = 1; for (let at = node; at; at = at.parentElement) seen *= Number(getComputedStyle(at).opacity); return seen; })(axis) === 0);
  }),
);
await f11Page.evaluate(() => window.__f11(false));
await f11Page.waitForTimeout(300);
check("and leaving it leaves the mode", (await f11Page.locator(".immersive-mode").count()) === 0);
await f11Page.close();

// A per-cavity hide, which is the state no earlier release kept anywhere.
const notebookPanelButton = frame.locator('button[aria-label="Open the panel (P)"]');
const notebookClosePanel = frame.locator('button[aria-label="Close the panel (P)"]');
await page.waitForTimeout(200);
if (!(await notebookClosePanel.isVisible())) {
  await notebookPanelButton.click({ force: true });
  await frame.locator(".panel-frame-open").waitFor();
}
await openTab(frame, "Cavities");
const hide = frame.locator('[data-cavity-list] button[aria-label^="Hide "]').first();
const label = (await hide.getAttribute("aria-label")).replace("Hide ", "");
await hide.click();

// And a setting, which earlier releases kept but could not write from here.
const fold = frame.locator('button[aria-controls="cavities.markers"]');
if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
const fill = frame.locator('#cavities\\.markers input[aria-label="Fill, as a number"]').first();
await fill.fill("0.37");
await page.waitForTimeout(WRITTEN);

const record = await page.evaluate(() => JSON.parse(localStorage.getItem("cavitas:viewer-state:v3")));
check("a sandboxed frame reaches the parent's storage", record !== null);
check("the setting arrived", Math.abs(record?.settings?.cavityOpacity - 0.37) < 0.001);
const snapshot = Object.values(record?.scenes ?? {})[0];
check("the hidden cavity arrived", snapshot?.overrides?.[label]?.hidden === true);
await page.close();

writeFileSync(host, `<!doctype html><html><body>${page_html}</body></html>`, "utf-8");
({ page, frame } = await openNotebook());
const reopenedPanelButton = frame.locator('button[aria-label="Open the panel (P)"]');
const reopenedClosePanel = frame.locator('button[aria-label="Close the panel (P)"]');
if (!(await reopenedClosePanel.isVisible())) {
  await reopenedPanelButton.click({ force: true });
  await frame.locator(".panel-frame-open").waitFor();
}
await openTab(frame, "Cavities");
const reopened = frame.locator('button[aria-controls="cavities.markers"]');
if ((await reopened.getAttribute("aria-expanded")) === "false") await reopened.click();
check(
  "a reopened notebook restores the setting",
  Math.abs(
    Number(
      await frame
        .locator('#cavities\\.markers input[aria-label="Fill, as a number"]')
        .first()
        .inputValue(),
    ) - 0.37,
  ) < 0.001,
);
await openTab(frame, "Cavities");
check(
  "a reopened notebook restores the hidden cavity",
  (await frame.locator(`button[aria-label="Show ${label}"]`).count()) === 1,
);

// A real browser window opens from the exact camera at the click, then both
// copies stay live. This is deliberately initiated inside the iframe: in a VS
// Code Remote notebook the kernel is remote, but this click and its window are
// handled by the local notebook UI.
await openTab(frame, "Scene");
const sourceX = frame.locator('input[aria-label="Camera angle x"]');
const sourceY = frame.locator('input[aria-label="Camera angle y"]');
const sourceZoom = frame.locator('input[aria-label="Camera zoom"]');
await sourceX.fill("23");
await sourceZoom.fill("1.7");

const popoutButton = frame.locator('button[aria-label="Open synchronized window"]');
const openPosition = await popoutButton.boundingBox();
check(
  "the linked-window button ends the row in the top-left corner",
  (await frame.locator('.strip-controls button[aria-label="Open synchronized window"]').count()) === 1,
);

const openedWindow = page.waitForEvent("popup");
// The primary path must not depend on a blob: navigation. VS Code notebook
// webviews may reject that scheme even though an ordinary about:blank window
// opened directly by the click is allowed.
await frame.locator("body").evaluate(() => {
  URL.createObjectURL = () => {
    throw new Error("blob navigation disabled by notebook host");
  };
});
await popoutButton.click();
const linked = await openedWindow;
await linked.waitForLoadState("domcontentloaded");
await linked.locator("canvas").waitFor({ timeout: 20_000 });
check("the linked viewer loads without blob navigation", linked.url() === "about:blank");
const linkedX = linked.locator('input[aria-label="Camera angle x"]');
const linkedY = linked.locator('input[aria-label="Camera angle y"]');
const linkedZoom = linked.locator('input[aria-label="Camera zoom"]');
await linkedX.waitFor();
check("the linked window opens on the source viewpoint", await waitForNumber(linkedX, 23));
// The turn travels and the framing does not. An offset and a zoom are both
// measured from `Fit All` inside this window's own canvas, which is not the size
// of the one that sent them, so the window fits the scene for itself.
check(
  "the linked window frames the scene for its own canvas",
  await waitForNumber(linkedZoom, 1),
  `zoom=${await linkedZoom.inputValue()}`,
);

await linkedY.fill("-31");
check("camera motion returns from the linked window", await waitForNumber(sourceY, -31));
await sourceX.fill("42");
check("camera motion reaches the linked window", await waitForNumber(linkedX, 42));

await frame.locator('button[aria-label="Close the panel (P)"]').click();
await page.waitForTimeout(150);
const closedPosition = await popoutButton.boundingBox();
const panelButton = frame.locator('button[aria-label="Open the panel (P)"]');
const panelPosition = await panelButton.boundingBox();
// The close button and the open button share a centre, so the click that just
// closed the panel left the pointer resting on the button about to be compared.
// Reading a hovered skin against an unhovered one says nothing about either.
await page.mouse.move(4, 4);
await page.waitForTimeout(120);
const skinOf = (locator) =>
  locator.evaluate((element) => {
    const style = getComputedStyle(element);
    return [
      style.width,
      style.height,
      style.color,
      style.backgroundColor,
      style.border,
      style.borderRadius,
      style.boxShadow,
    ];
  });
check(
  "the linked-window button matches the original panel button",
  JSON.stringify(await skinOf(popoutButton)) === JSON.stringify(await skinOf(panelButton)),
);
check(
  "the linked-window button does not move when the panel closes",
  Boolean(
    openPosition &&
      closedPosition &&
      Math.abs(openPosition.x - closedPosition.x) < 0.5 &&
      Math.abs(openPosition.y - closedPosition.y) < 0.5,
  ),
);
check(
  "the linked-window button stays left of the open-panel button",
  Boolean(closedPosition && panelPosition && closedPosition.x + closedPosition.width < panelPosition.x),
);
await panelButton.click();
await page.waitForTimeout(150);
const reopenedPosition = await popoutButton.boundingBox();
check(
  "the linked-window button does not move when the panel reopens",
  Boolean(
    openPosition &&
      reopenedPosition &&
      Math.abs(openPosition.x - reopenedPosition.x) < 0.5 &&
      Math.abs(openPosition.y - reopenedPosition.y) < 0.5,
  ),
);
await linked.close();

// The photograph the notebook keeps once this kernel is gone. It has to reach
// the window holding the frame, because that window is the only thing with a
// route to Python; what Python then does with it is checked in the Python
// tests. See `cavitas/studio/preview.py`.
const previews = await page.evaluate(() => window.__previews ?? []);
check("the panel sends a picture of itself", previews.length > 0);
check(
  "the picture is a PNG",
  previews.every((uri) => typeof uri === "string" && uri.startsWith("data:image/png;base64,")),
);
check(
  "the picture is not the whole figure export",
  previews.every((uri) => uri.length < 4 * 1024 * 1024),
);
// Turning the scene is exactly the change the picture exists to keep, so a
// camera that moved has to produce a new one rather than leaving the first.
const before = previews.length;
await openTab(frame, "Scene");
await frame.locator('input[aria-label="Camera angle x"]').fill("57");
await page.waitForTimeout(6000);
const after = await page.evaluate(() => window.__previews ?? []);
check("a turned scene is photographed again", after.length > before);
check("the second picture differs from the first", after[after.length - 1] !== previews[0]);

// A page whose bridge never ran — an untrusted notebook strips it — must still
// draw the scene rather than failing on memory it cannot reach.
writeFileSync(
  bare,
  `<!doctype html><html><body>${page_html.replace(/<script>[\s\S]*?<\/script>$/, "")}</body></html>`,
  "utf-8",
);
const barePage = await context.newPage();
await barePage.goto(pathToFileURL(bare).href, { waitUntil: "networkidle" });
await barePage.frameLocator("iframe").locator("canvas").waitFor({ timeout: 20_000 });
check("a frame nobody answers still draws the scene", true);

await browser.close();
console.log(checks.join("\n"));
process.exit(checks.some((line) => line.startsWith("FAIL")) ? 1 : 0);

/** The panel's sections are reached from its home screen; inside one, Home is the way back to it. */
async function home(context) {
  const button = context.locator(".panel-home:not(.invisible)");
  if (await button.count()) await button.click();
}
