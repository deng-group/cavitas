import { beforeEach, expect, it, vi } from "vitest";
import type { Runtime } from "../src/state/runtime";

const canvases = vi.hoisted(() => ({ drawn: new Map<object, object>(), live: new Set<object>(), framed: false }));
vi.mock("../src/viewer/gl/frames", () => ({ inSameOriginFrame: () => canvases.framed }));
vi.mock("../src/viewer/handle", () => ({ subscribeViewerHandle: () => () => {} }));
vi.mock("../src/viewer/gl/shared", () => ({
  drawInto: (pane: object, canvas: object) => canvases.drawn.set(pane, canvas),
  sharedCanvasFor: () => {
    const canvas = { resize() {}, place() {}, forget: (pane: object) => canvases.drawn.delete(pane), dispose: () => canvases.live.delete(canvas) };
    canvases.live.add(canvas);
    return canvas;
  },
}));
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });

import { joinPool } from "../src/library/pool";

const page = () => ({ createElement: () => ({ style: {}, remove() {} }), body: { append() {} } });
let host: HTMLElement;
const join = () => {
  const runtime = {} as Runtime;
  return { leave: joinPool(runtime, host), shared: () => canvases.drawn.get(runtime) ?? null };
};
beforeEach(() => {
  canvases.framed = false;
  host = { ownerDocument: page(), clientWidth: 400, clientHeight: 300 } as unknown as HTMLElement;
});

it("gives a page's first mount a canvas of its own and the later ones one between them", () => {
  const [first, second, third] = [join(), join(), join()];
  expect(first.shared()).toBeNull();
  expect(second.shared()).not.toBeNull();
  expect(third.shared()).toBe(second.shared());
  expect(canvases.live.size).toBe(1);
  first.leave();
  expect(second.shared()).toBe(third.shared());
  const fourth = join();
  expect(fourth.shared()).toBeNull();
  second.leave(); third.leave();
  expect(canvases.live.size).toBe(0);
  fourth.leave();
});

it("shares one canvas between every mount of a same-origin frame", () => {
  canvases.framed = true;
  const [first, second] = [join(), join()];
  expect(first.shared()).not.toBeNull();
  expect(second.shared()).toBe(first.shared());
  first.leave(); second.leave();
  expect(canvases.live.size).toBe(0);
});

it("counts each document's mounts on their own", () => {
  const first = join();
  host = { ...host, ownerDocument: page() } as unknown as HTMLElement;
  const other = join();
  expect([first.shared(), other.shared()]).toEqual([null, null]);
  first.leave(); other.leave();
});
