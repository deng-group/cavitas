/**
 * The one route an agent, Python and the app share (`src/lib/keywords.ts`): every typed View keyword lands on the
 * setter its panel control calls, all or none, and anything that does not fit is refused by name.
 */
import { describe, expect, it } from "vitest";
import { applyKeywords, keywordsByName } from "../src/lib/keywords";
import { createRuntime, disposeRuntime } from "../src/state/runtime";
import { useScene } from "../src/state/store";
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

const withScene = (body: (runtime: ReturnType<typeof createRuntime>) => void) => {
  const runtime = createRuntime({ __CAVITAS_SCENE__: scene });
  try { body(runtime); } finally { disposeRuntime(runtime); }
};

describe("view.set's keywords", () => {
  it("knows every setting by its Python name and its browser key", () => {
    const known = keywordsByName();
    expect(known.get("stick_radius")?.key).toBe("stickRadius");
    expect(known.has("stickRadius")).toBe(false);
    expect(known.get("cavity_overrides")?.kind).toBe("scene");
    expect(known.get("camera_view")?.kind).toBe("camera");
  });

  it("applies settings by their Python names", () => {
    withScene((runtime) => {
      expect(applyKeywords(runtime, { stick_radius: 0.21, camera_projection: "orthographic" })).toEqual({ applied: ["stick_radius", "camera_projection"] });
      const { settings } = useScene.of(runtime).getState();
      expect(settings.stickRadius).toBe(0.21);
      expect(settings.projection).toBe("orthographic");
    });
  });

  it("refuses an unknown keyword or a wrong value, and applies none of the call", () => {
    withScene((runtime) => {
      const before = useScene.of(runtime).getState().settings.stickRadius;
      const unknown = applyKeywords(runtime, { stick_radius: 0.3, border_colour: "red" });
      expect(unknown).toMatchObject({ error: "no keyword is called border_colour" });
      const wrong = applyKeywords(runtime, { camera_projection: "fisheye" });
      expect("error" in wrong && wrong.error).toMatch(/^camera_projection takes .*"fisheye" is not one/);
      expect(useScene.of(runtime).getState().settings.stickRadius).toBe(before);
      expect(applyKeywords(runtime, { stickRadius: 0.3 })).toEqual({ error: "stickRadius is the browser's name for a setting; its keyword is stick_radius", fix: "stick_radius=…" });
    });
  });

  it("checks scene keywords against what the scene holds", () => {
    withScene((runtime) => {
      expect(applyKeywords(runtime, { title: "wet" })).toEqual({ applied: ["title"] });
      expect(useScene.of(runtime).getState().title).toBe("wet");
      expect(applyKeywords(runtime, { cavity_overrides: { A1: { color: "#ff0000" } } })).toMatchObject({ error: expect.stringMatching(/no cavity or family A1/) });
      expect(applyKeywords(runtime, { camera_view: "w" })).toMatchObject({ error: 'camera_view takes "x", "y", "z" or "iso"' });
    });
  });
});
