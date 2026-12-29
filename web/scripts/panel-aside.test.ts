/**
 * The scene follows every change that decides where it stands beside the panel (`src/viewer/panel-aside.ts`): a viewer
 * that measures as covered while its iframe is laid out and then grows past the threshold ends framed beside the open
 * floating panel, whether the cover turns off alone or with the viewer's size.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useDrawer } from "../src/state/drawer";
import { createRuntime, disposeRuntime, type Runtime } from "../src/state/runtime";
import { lensBeside, NO_LENS, type Lens } from "../src/viewer/lens";
import { watchPanelAside } from "../src/viewer/panel-aside";
import type { Viewer } from "../src/viewer/gl/viewer";

type Rect = { left: number; right: number; top: number; bottom: number; width: number; height: number };
const rect = (left: number, width: number, height: number): Rect => ({ left, right: left + width, top: 0, bottom: height, width, height });

const globals = globalThis as Record<string, unknown>;
const saved = new Map<string, unknown>();
const frames = new Map<number, () => void>();
let nextFrame = 0;
let resizeCallbacks: Array<{ targets: object[]; callback: () => void }> = [];
let mutationCallbacks: Array<{ target: object; filter: string[]; callback: () => void }> = [];

const runFrames = () => {
  const due = [...frames.values()];
  frames.clear();
  for (const frame of due) frame();
};

beforeEach(() => {
  for (const name of ["ResizeObserver", "MutationObserver"]) saved.set(name, globals[name]);
  saved.set("requestAnimationFrame", (globals.window as Record<string, unknown>).requestAnimationFrame);
  saved.set("cancelAnimationFrame", (globals.window as Record<string, unknown>).cancelAnimationFrame);
  frames.clear();
  resizeCallbacks = [];
  mutationCallbacks = [];
  const window = globals.window as Record<string, unknown>;
  window.requestAnimationFrame = (frame: () => void) => {
    nextFrame += 1;
    frames.set(nextFrame, frame);
    return nextFrame;
  };
  window.cancelAnimationFrame = (id: number) => frames.delete(id);
  globals.ResizeObserver = class {
    entry: { targets: object[]; callback: () => void };
    constructor(callback: () => void) {
      this.entry = { targets: [], callback };
      resizeCallbacks.push(this.entry);
    }
    observe(target: object) {
      this.entry.targets.push(target);
    }
    disconnect() {
      this.entry.targets = [];
    }
  };
  globals.MutationObserver = class {
    callback: () => void;
    constructor(callback: () => void) {
      this.callback = callback;
    }
    observe(target: object, options: { attributeFilter?: string[] }) {
      mutationCallbacks.push({ target, filter: options.attributeFilter ?? [], callback: this.callback });
    }
    disconnect() {
      mutationCallbacks = mutationCallbacks.filter((entry) => entry.callback !== this.callback);
    }
  };
});

afterEach(() => {
  for (const name of ["ResizeObserver", "MutationObserver"]) globals[name] = saved.get(name);
  const window = globals.window as Record<string, unknown>;
  window.requestAnimationFrame = saved.get("requestAnimationFrame");
  window.cancelAnimationFrame = saved.get("cancelAnimationFrame");
});

/** A lone viewer `width` by `height`, its panel `panelWidth` wide and open: the whole viewer while covered, a card at the right otherwise. */
function page(width: number, height: number, panelWidth: number) {
  const layout = { width, height, covered: true };
  const panel = { getBoundingClientRect: () => (layout.covered ? rect(0, layout.width, layout.height) : rect(layout.width - panelWidth - 8, panelWidth, layout.height)) };
  const root = {
    style: { getPropertyValue: () => "" },
    hasAttribute: (name: string) => name === "data-cover" && layout.covered,
    querySelector: (selector: string) => (selector === ".panel-frame-open .panel-pane" ? panel : null),
  };
  const canvas = {
    closest: () => root,
    getBoundingClientRect: () => rect(0, layout.width, layout.height),
    get clientWidth() {
      return layout.width;
    },
    get clientHeight() {
      return layout.height;
    },
  };
  let lens: Lens = NO_LENS;
  const viewer = {
    getCanvas: () => canvas,
    lens: () => lens,
    setLens: (next: Lens) => {
      lens = next;
    },
  } as unknown as Viewer;
  const beside = () => lensBeside(rect(0, layout.width, layout.height), { from: 0, to: layout.width }, layout.width - panelWidth - 8);
  return { layout, root, canvas, viewer, lensNow: () => lens, beside };
}

const changed = (target: object) => {
  for (const entry of resizeCallbacks) if (entry.targets.includes(target)) entry.callback();
};

const coverChanged = (target: object) => {
  for (const entry of mutationCallbacks) if (entry.target === target && entry.filter.includes("data-cover")) entry.callback();
};

describe("the scene beside a panel whose viewer was covered first", () => {
  let runtime: Runtime;
  beforeEach(() => {
    runtime = createRuntime({});
  });
  afterEach(() => disposeRuntime(runtime));

  it("moves nothing while the panel covers the viewer", () => {
    const view = page(900, 300, 400);
    const stop = watchPanelAside(runtime, view.viewer);
    runFrames();
    expect(view.lensNow()).toEqual(NO_LENS);
    stop();
  });

  it("moves the scene beside the panel once the cover turns off, though no size changed", () => {
    const view = page(900, 600, 400);
    const stop = watchPanelAside(runtime, view.viewer);
    runFrames();
    expect(view.lensNow()).toEqual(NO_LENS);
    view.layout.covered = false;
    coverChanged(view.root);
    runFrames();
    expect(view.lensNow()).toEqual(view.beside());
    expect(view.lensNow().x).toBeLessThan(0);
    stop();
  });

  it("moves the scene beside the panel once the viewer grows past the threshold", () => {
    const view = page(900, 300, 400);
    const stop = watchPanelAside(runtime, view.viewer);
    runFrames();
    view.layout.height = 600;
    view.layout.covered = false;
    changed(view.root);
    runFrames();
    expect(view.lensNow()).toEqual(view.beside());
    stop();
  });

  it("carries the scene above a drawer, and along with it while it is dragged", () => {
    const view = page(400, 800, 400);
    let top = 400;
    view.root.hasAttribute = (name: string) => name === "data-drawer";
    view.root.querySelector = ((selector: string) =>
      selector === ".strip-frame-open .strip-pane" ? { getBoundingClientRect: () => ({ ...rect(0, 400, 800 - top), top, bottom: 800 }) } : null) as typeof view.root.querySelector;
    const stop = watchPanelAside(runtime, view.viewer);
    runFrames();
    expect(view.lensNow()).toEqual({ scale: 1, x: 0, y: 0.5 });
    top = 200;
    useDrawer.of(runtime).getState().hold(600);
    runFrames();
    expect(view.lensNow()).toEqual({ scale: 0.5, x: 0, y: 0.75 });
    stop();
  });

  it("stops following once stopped", () => {
    const view = page(900, 600, 400);
    const stop = watchPanelAside(runtime, view.viewer);
    runFrames();
    stop();
    view.layout.covered = false;
    coverChanged(view.root);
    changed(view.root);
    runFrames();
    expect(view.lensNow()).toEqual(NO_LENS);
  });
});
