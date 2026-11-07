/**
 * A scene's per-frame properties as the plot reads them: where each frame
 * stands, the way back from a point on the axis to a frame, and the rows.
 */
import { describe, expect, it } from "vitest";
import { frameToX, plotted, readProperties, seriesAvailable, valuesAt, xToFrame } from "../src/state/properties";
import type { SceneDocument } from "../src/types";

const scene = (properties: SceneDocument["properties"]) => ({ properties }) as SceneDocument;

describe("a scene's properties", () => {
  const band = readProperties(scene({
    count: 4,
    sites: 10,
    x: [0, 0.5, 2, 2.5],
    xLabel: "Reaction coordinate",
    series: { energy: [-10, -9.5, -9, -10], fmax: [0.1, null, 0.3, 0.2] },
  }))!;

  it("places frames where the scene said, and at their index otherwise", () => {
    expect(band.xs).toEqual([0, 0.5, 2, 2.5]);
    expect(readProperties(scene({ count: 3, sites: 1, series: { energy: [1, 2, 3] } }))!.xs).toEqual([0, 1, 2]);
  });

  it("carries a fractional frame onto the axis and back", () => {
    for (const frame of [0, 0.25, 1, 1.5, 2.9, 3]) expect(xToFrame(band, frameToX(band, frame))).toBeCloseTo(frame, 12);
    expect(frameToX(band, 1.5)).toBeCloseTo(1.25, 12);
    expect(xToFrame(band, -1)).toBe(0);
    expect(xToFrame(band, 9)).toBe(3);
  });

  it("offers only the series it has, and measures energy from the first frame", () => {
    expect(seriesAvailable(band)).toEqual(["energy", "fmax"]);
    expect(plotted(band, "energy", true)).toEqual([0, 0.5, 1, 0]);
    expect(plotted(band, "energy", false)).toEqual([-10, -9.5, -9, -10]);
  });

  it("lists a frame's values, and nothing it lacks", () => {
    expect(valuesAt(band, 1).map((row) => row.key)).toEqual(["energy", "energyPerAtom"]);
    const one = readProperties(scene({
      count: 1,
      sites: 2,
      series: { energy: [-4], pressure: [1.5], stress: [[1, 2, 3, 4, 5, 6]] },
    }))!;
    const rows = valuesAt(one, 0);
    expect(rows.map((row) => row.key)).toEqual([
      "energy", "energyPerAtom", "pressure",
      "stress.xx", "stress.yy", "stress.zz", "stress.yz", "stress.xz", "stress.xy",
    ]);
    expect(rows[1].value).toBe(-2);
  });
});
