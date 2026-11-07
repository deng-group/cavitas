/**
 * The page's half of the agent channel (`src/lib/agent.ts`): where a picked copy is drawn, which settings a reader
 * needs, and which picks name no atom.
 */
import { describe, expect, it } from "vitest";
import { pickedAtoms, refusedPicks, settingsChanged } from "../src/lib/agent";
import { DEFAULT_SETTINGS } from "../src/state/defaults";
import type { SceneDocument, Vec3 } from "../src/types";

const positions: Vec3[] = [[6, 6, 6], [6.96, 6, 6.2], [5.7, 6.9, 5.6]];
const document = {
  lattice: {
    matrix: [[12, 0, 0], [0, 10, 0], [1, 0, 8]],
    inverse: [[1 / 12, 0, 0], [0, 1 / 10, 0], [0, 0, 1 / 8]],
    lengths: [12, 10, 8],
    angles: [90, 90, 90],
    volume: 960,
  },
  sites: positions.map((cartesian, at) => ({ symbol: ["O", "H", "H"][at], cartesian, fractional: [0, 0, 0] })),
} as unknown as SceneDocument;

describe("the agent channel's page half", () => {
  it("draws a picked copy one lattice translation from its site", () => {
    const [home, copy] = pickedAtoms(document, [{ site: 0, image: [0, 0, 0] }, { site: 2, image: [1, -1, 1] }]);
    expect(home.offset).toEqual([0, 0, 0]);
    expect(copy).toEqual({ site: 2, image: [1, -1, 1], offset: [13, -10, 8] });
  });

  it("names only the settings that differ from the panel's defaults", () => {
    expect(settingsChanged(DEFAULT_SETTINGS)).toEqual({});
    expect(settingsChanged({ ...DEFAULT_SETTINGS, stickRadius: 0.2 })).toEqual({ stickRadius: 0.2 });
  });

  it("refuses a pick past the last site, and takes the ones that exist", () => {
    expect(refusedPicks(document, [{ site: 2, image: [0, 0, 0] }])).toBeNull();
    expect(refusedPicks(document, [{ site: 3, image: [0, 0, 0] }])).toMatch(/site 3 is not one of this scene's 3 sites/);
  });
});
