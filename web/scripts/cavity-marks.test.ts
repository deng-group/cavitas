/** The eye of a cavity says what is drawn, and a change made by hand draws the markers (`features/cavity/by-hand.ts`, `spec/design/design.md`). */
import { describe, expect, it } from "vitest";
import { changeMarks, markDrawn, paintMarks } from "../src/features/cavity/by-hand";
import { sceneAccess } from "../src/feature/scene";
import { createRuntime, disposeRuntime, type Runtime } from "../src/state/runtime";
import { useScene } from "../src/state/store";
import type { SceneDocument } from "../src/types";

const cavities = ["A1", "A2"].map((label, index) => ({ index, label, group: "A", radius: 2, cartesian: [5, 5, 5], fractional: [0.5, 0.5, 0.5] }));
const scene = {
  version: 10,
  title: "two cavities",
  lattice: { matrix: [[10, 0, 0], [0, 10, 0], [0, 0, 10]], inverse: [[0.1, 0, 0], [0, 0.1, 0], [0, 0, 0.1]], lengths: [10, 10, 10], angles: [90, 90, 90], volume: 1000 },
  sites: [], guestIndices: [], bonds: [], crossBonds: [], copies: [], cavities, guests: [], repeat: {}, style: {},
} as unknown as SceneDocument;

const opened = (body: (runtime: Runtime, eyeOpen: (label: string) => boolean) => void) => {
  const runtime = createRuntime({ __CAVITAS_SCENE__: scene });
  const eyeOpen = (label: string) => {
    const { settings, cavityOverrides } = useScene.of(runtime).getState();
    return markDrawn(settings, { hidden: cavityOverrides[label]?.hidden ?? false });
  };
  try { body(runtime, eyeOpen); } finally { disposeRuntime(runtime); }
};

describe("a cavity's eye", () => {
  it("is shut while the markers are off, and pressing it draws them with that cavity shown", () => {
    opened((runtime, eyeOpen) => {
      useScene.of(runtime).getState().setOverride("A1", { hidden: true });
      expect([eyeOpen("A1"), eyeOpen("A2")]).toEqual([false, false]);
      changeMarks(sceneAccess(runtime, []), ["A1"], { hidden: eyeOpen("A1") });
      expect([eyeOpen("A1"), eyeOpen("A2")]).toEqual([true, true]);
      changeMarks(sceneAccess(runtime, []), ["A1"], { hidden: eyeOpen("A1") });
      expect([eyeOpen("A1"), eyeOpen("A2")]).toEqual([false, true]);
      expect(useScene.of(runtime).getState().settings.showCavities).toBe(true);
    });
  });

  it("opens when a colour or an opacity is changed by hand, not when a call names one", () => {
    opened((runtime, eyeOpen) => {
      useScene.of(runtime).getState().setOverride("A1", { opacity: 0.5 });
      expect(eyeOpen("A1")).toBe(false);
      changeMarks(sceneAccess(runtime, []), ["A1"], { opacity: 0.4 });
      expect(eyeOpen("A1")).toBe(true);
    });
    opened((runtime, eyeOpen) => {
      paintMarks(sceneAccess(runtime, []), { cavityColorBy: "size" });
      expect(eyeOpen("A2")).toBe(true);
    });
  });
});
