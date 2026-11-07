/**
 * Address the panes of a split page, which all run in the page's own document.
 *
 * A pane is the element `.shell-pane[data-pane="i"]` and its handle is
 * `window.cavitas.panes[i]`, null until the pane is first shown. `evaluate`
 * runs a function as if the pane were its own window: inside it, `window.cavitas`
 * is the pane's handle, `document` answers queries under the pane's root, and
 * a global the function sets is the pane's own.
 *
 * `where` is a Playwright page, or the frame holding the split where a
 * notebook puts its output in a frame of its own; `shellOf` finds that frame.
 */
const inPane = ([index, source, arg]) => {
  const root = document.querySelector(`.shell-pane[data-pane="${index}"]`);
  const handle = window.cavitas?.panes?.[index] ?? undefined;
  const bound = (target, value, key) =>
    typeof value === "function" && !/^[A-Z]/.test(String(key)) ? value.bind(target) : value;
  const own = ((window.__paneGlobals ??= {})[index] ??= {});
  const paneWindow = new Proxy(window, {
    get: (target, key) =>
      key === "cavitas" ? handle : key in own ? own[key] : bound(target, Reflect.get(target, key), key),
    set: (_, key, value) => {
      own[key] = value;
      return true;
    },
  });
  const scoped = {
    documentElement: root,
    body: root,
    querySelector: (selector) => root?.querySelector(selector) ?? null,
    querySelectorAll: (selector) => root?.querySelectorAll(selector) ?? document.createDocumentFragment().querySelectorAll("*"),
    getElementById: (id) => root?.querySelector(`#${CSS.escape(id)}`) ?? null,
  };
  const paneDocument = new Proxy(document, {
    get: (target, key) => (key in scoped ? scoped[key] : bound(target, Reflect.get(target, key), key)),
  });
  const run = new Function("window", "document", `return (${source});`)(paneWindow, paneDocument);
  return run(arg);
};

export const pane = (where, index) => ({
  index,
  evaluate: (fn, arg) => where.evaluate(inPane, [index, String(fn), arg]),
  locator: (selector, options) => where.locator(`.shell-pane[data-pane="${index}"]`).locator(selector, options),
  root: () => where.locator(`.shell-pane[data-pane="${index}"]`),
  frameElement: () => where.locator(`.shell-pane[data-pane="${index}"]`).elementHandle(),
  waitForTimeout: (ms) => where.waitForTimeout(ms),
});

export const paneCount = (where) => where.evaluate(() => document.querySelectorAll(".shell-pane[data-pane]").length);

export const panes = async (where) => {
  const count = await paneCount(where);
  return Array.from({ length: count }, (_, index) => pane(where, index));
};

/** The panes whose scene has been made, which is every pane once shown. */
export const loadedPanes = async (where) => {
  const made = await where.evaluate(() => (window.cavitas?.panes ?? []).map(Boolean));
  return made.flatMap((on, index) => (on ? [pane(where, index)] : []));
};

export const loaded = (where, index) => where.evaluate((at) => Boolean(window.cavitas?.panes?.[at]), index);

export const shellOf = async (page) => {
  for (const frame of page.frames()) {
    if (await frame.evaluate(() => Boolean(window.__CAVITAS_PANES__)).catch(() => false)) return frame;
  }
  return page.mainFrame();
};
