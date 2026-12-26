/**
 * Which surfaces a viewer opens by itself (`roomBeside`, `spec/panel/card-or-cover.md`): only those that float beside the
 * structure, whether they open by default or because they were left open, and a caller who names the panel outranks it.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, resolveSettings } from "../src/state/defaults";
import { NOTHING_REMEMBERED, type Remembered } from "../src/state/memory";
import { createRuntime, disposeRuntime, holdRoot } from "../src/state/runtime";
import { covers, LIST_WIDTH, roomBeside } from "../src/viewer/cover-rule";
import type { SceneDocument } from "../src/types";

const scene = (style: SceneDocument["style"] = {}) => ({ style }) as unknown as SceneDocument;
const leftOpen = { enabled: true, shared: { settings: { panelOpen: true } }, snapshot: null } as Remembered;

function opensPanel(width: number, height: number, document = scene(), remembered = NOTHING_REMEMBERED, boot = {}): boolean {
  const runtime = createRuntime({ __CAVITAS_SCENE__: document, ...boot });
  holdRoot(runtime, { clientWidth: width, clientHeight: height } as HTMLElement);
  try { return resolveSettings(document, remembered, runtime).panelOpen; } finally { disposeRuntime(runtime); }
}

describe("the surfaces a viewer opens by itself", () => {
  it("open exactly where a floating card does not cover the viewer, at every width", () => {
    for (let width = 280; width <= 1600; width += 1) {
      const floats = !covers(width, 900, DEFAULT_SETTINGS.panelWidth);
      expect([width, opensPanel(width, 900)]).toEqual([width, floats]);
      expect([width, opensPanel(width, 900, scene(), leftOpen)]).toEqual([width, floats]);
    }
  });

  it("stay shut in a viewer too low for a card, and in one not laid out yet", () => {
    expect(opensPanel(1200, 420)).toBe(false);
    expect(opensPanel(0, 0)).toBe(false);
  });

  it("open at any size when the caller names the panel", () => {
    expect(opensPanel(390, 700, scene({ panelOpen: true }))).toBe(true);
    expect(opensPanel(1600, 900, scene({ panelOpen: false }))).toBe(false);
  });

  it("put the list before the panel, which is judged in the width the list leaves", () => {
    const panelWidth = DEFAULT_SETTINGS.panelWidth;
    expect(roomBeside(880, 900, panelWidth, LIST_WIDTH)).toEqual({ list: false, panel: false });
    expect(roomBeside(1000, 900, panelWidth, LIST_WIDTH)).toEqual({ list: true, panel: false });
    expect(roomBeside(1440, 900, panelWidth, LIST_WIDTH)).toEqual({ list: true, panel: true });
    const set = { __CAVITAS_SELECTION__: { items: [{}, {}], documents: [null, null] } };
    expect(opensPanel(1000, 900, scene(), leftOpen, set)).toBe(false);
    expect(opensPanel(1440, 900, scene(), leftOpen, set)).toBe(true);
  });
});
