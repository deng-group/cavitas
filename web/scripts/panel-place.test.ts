/**
 * The place the panel opens on (`View(panel_place=...)`): the scene's own outranks the remembered one, a place the
 * panel lacks opens home, and the page's handle puts the panel on a place or refuses it by name.
 */
import { describe, expect, it } from "vitest";
import { automationFor } from "../src/lib/automation";
import { createRuntime, disposeRuntime } from "../src/state/runtime";
import { adoptMemory, openingPlace, useScene } from "../src/state/store";
import type { SceneDocument } from "../src/types";

const scene = {
  version: 10,
  title: "water",
  lattice: {
    matrix: [[10, 0, 0], [0, 10, 0], [0, 0, 10]],
    inverse: [[0.1, 0, 0], [0, 0.1, 0], [0, 0, 0.1]],
    lengths: [10, 10, 10],
    angles: [90, 90, 90],
    volume: 1000,
  },
  sites: [
    { symbol: "O", cartesian: [5, 5, 5], fractional: [0.5, 0.5, 0.5] },
    { symbol: "H", cartesian: [5.96, 5, 5], fractional: [0.596, 0.5, 0.5] },
  ],
  guestIndices: [],
  bonds: [{ start: 0, end: 1, length: 0.96, strain: 0 }],
  crossBonds: [],
  copies: [],
  cavities: [],
  guests: [],
  repeat: {},
  style: {},
} as unknown as SceneDocument;

const opened = (document: SceneDocument, body: (runtime: ReturnType<typeof createRuntime>) => void) => {
  const runtime = createRuntime({ __CAVITAS_SCENE__: document });
  try { body(runtime); } finally { disposeRuntime(runtime); }
};

describe("the place the panel opens on", () => {
  it("is the scene's, then the remembered one, then home", () => {
    expect(openingPlace({ panelPlace: "properties" }, "scene")).toBe("properties");
    expect(openingPlace({}, "scene")).toBe("scene");
    expect(openingPlace({}, undefined)).toBe("home");
    expect(openingPlace({}, "tab")).toBe("home");
    expect(openingPlace({ panelPlace: "nowhere" as never }, "export")).toBe("export");
  });

  it("opens the store on the scene's place, and a late memory does not move it", () => {
    opened({ ...scene, panelPlace: "properties" }, (runtime) => {
      expect(useScene.of(runtime).getState().tab).toBe("properties");
      adoptMemory({ enabled: true, shared: { settings: {}, place: "scene" }, snapshot: null }, runtime);
      expect(useScene.of(runtime).getState().tab).toBe("properties");
    });
  });

  it("opens on what was remembered when the scene names no place", () => {
    opened(scene, (runtime) => {
      expect(useScene.of(runtime).getState().tab).toBe("home");
      adoptMemory({ enabled: true, shared: { settings: {}, place: "scene" }, snapshot: null }, runtime);
      expect(useScene.of(runtime).getState().tab).toBe("scene");
    });
  });

  it("is set from the handle with the panel, and a place the panel lacks is refused by name", () => {
    opened(scene, (runtime) => {
      const handle = automationFor(runtime);
      handle.setPanel(true, "summary");
      expect(useScene.of(runtime).getState().tab).toBe("summary");
      expect(useScene.of(runtime).getState().settings.panelOpen).toBe(true);
      handle.setPanel(false);
      expect(useScene.of(runtime).getState().tab).toBe("summary");
      expect(useScene.of(runtime).getState().settings.panelOpen).toBe(false);
      expect(() => handle.setPanel(true, "energy" as never)).toThrow(/use one of home, cavities/);
    });
  });
});
