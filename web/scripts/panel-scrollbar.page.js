// The body of an async function run inside the viewer's page by
// `panel-scrollbar.test.mjs` (playwright) and `wkwebview.swift` (WKWebView).
// It needs `window.__resize(height)` from its runner, and returns the checks
// as lines of text. See `panel-scrollbar.test.mjs` for what it proves.

const TALL = 1600;
// The least a card is drawn in (`CARD_HEIGHT`, `spec/panel/card-or-cover.md`): any shorter, the panel is the whole viewer.
const SHORT = 430;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const settle = () => sleep(150);
const pane = document.querySelector(".panel-pane");
const body = () => [...pane.querySelectorAll("*")].find((el) => /auto|scroll/.test(getComputedStyle(el).overflowY));
const visible = (el) => Boolean(el && el.getClientRects().length);
const button = (selector, text = "") =>
  [...document.querySelectorAll(selector)].find((el) => visible(el) && el.textContent.trim().startsWith(text));
const click = async (el) => {
  if (!el) throw new Error("nothing to click");
  el.click();
  await settle();
};
const resize = async (height) => {
  await window.__resize(height);
  await sleep(250);
};

const checks = [];
const check = (name, passed, detail = "") =>
  checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);

let ends = new Map();
/** Where every drawn HTML box in the body ends, by the element itself. */
function record() {
  const scroller = body();
  for (const el of scroller.querySelectorAll("*")) {
    // HTML boxes only: a glyph turning inside a fold's chevron changes its own
    // bounds without anything having been laid out again.
    if (!(el instanceof HTMLElement) || !visible(el)) continue;
    const seen = ends.get(el) ?? new Set();
    seen.add(el.getBoundingClientRect().right);
    ends.set(el, seen);
  }
  return { overflows: scroller.scrollHeight > scroller.clientHeight, width: scroller.clientWidth };
}

async function level(name, open, { crosses = true } = {}) {
  await resize(TALL);
  await open();
  await settle();
  ends = new Map();
  const states = [record()];
  await resize(SHORT);
  states.push(record());
  if (!states.at(-1).overflows) {
    // A level too short to overflow the shortest card, made longer than it.
    const block = body().appendChild(document.createElement("div"));
    block.style.cssText = `height:${SHORT}px;flex:none`;
    await settle();
    states.push(record());
    block.remove();
  }
  await resize(TALL);
  states.push(record());
  // Each closed fold opened in turn, then all shut again: the level crossing
  // its own height under a click, not under a resize.
  const closed = [...body().querySelectorAll('button[aria-expanded="false"][aria-controls]')]
    .filter(visible)
    .map((el) => el.getAttribute("aria-controls"))
    .slice(0, 12);
  const fold = (id) => pane.querySelector(`button[aria-controls="${CSS.escape(id)}"]`);
  for (const id of closed) {
    if (fold(id)?.getAttribute("aria-expanded") !== "false") continue;
    await click(fold(id));
    states.push(record());
  }
  for (const id of closed.reverse()) {
    if (fold(id)?.getAttribute("aria-expanded") !== "true") continue;
    await click(fold(id));
    states.push(record());
  }
  const widths = new Set(states.map((state) => state.width));
  const moved = [...ends]
    .filter(([el, seen]) => seen.size > 1 && el.isConnected)
    .map(([el, seen]) => `${el.tagName.toLowerCase()}.${el.className.slice(0, 30)} ${[...seen].join("/")}`);
  // A level with one line to show (Properties, for a scene with none) cannot
  // overflow; it is still read, for the width.
  if (crosses) {
    const both = states.some((state) => state.overflows) && states.some((state) => !state.overflows);
    check(`${name}: fits and overflows`, both, `${states.length} states`);
  }
  check(`${name}: the body keeps one width`, widths.size === 1, [...widths].join("/"));
  check(`${name}: no row moves`, moved.length === 0, moved.slice(0, 3).join("; "));
}

async function home() {
  // A Settings page has no Home: it goes back to Settings first.
  const back = button('.panel-pane button[aria-label="Back to settings"]');
  if (back) await click(back);
  const house = button('.panel-pane button[aria-label="Home"]');
  if (house) await click(house);
}
async function openTab(title) {
  await home();
  await click(button('nav[aria-label="Panel sections"] button', title));
}
async function leavePage() {
  document.activeElement?.blur?.();
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle();
}

for (const title of ["Cavities", "Structure", "Selection", "Summary", "Properties", "Scene", "Export", "Settings"]) {
  await level(title, () => openTab(title), { crosses: title !== "Properties" });
}
for (const title of ["Preferences", "Interaction", "Cache"]) {
  await level(`Settings › ${title}`, async () => {
    await openTab("Settings");
    await click(button('nav[aria-label="Settings pages"] button', title));
  });
}
await level("search results", async () => {
  await openTab("Scene");
  await click(button('button[aria-label="Search all settings"]'));
  const field = document.querySelector('input[aria-label="Search all settings"]');
  // React reads a typed value through the native setter, not the property.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, "fog");
  field.dispatchEvent(new Event("input", { bubbles: true }));
});
await click(button('button[aria-label="Close settings search"]'));
await level("cavity page", async () => {
  await openTab("Cavities");
  await click(button('.panel-pane button[aria-label^="Open "]'));
});
await leavePage();
await level("box page", async () => {
  await openTab("Structure");
  await click(button(".panel-pane button", "Move box"));
});
await leavePage();
await level("cut page", async () => {
  await openTab("Structure");
  await click(button(".panel-pane button", "Cut"));
});

return checks.join("\n");
