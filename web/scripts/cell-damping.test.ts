/** Smooth motion's damping as the host is asked for it (`src/lib/cell-damping.ts`). */
import { describe, expect, it } from "vitest";
import { cellDamping } from "../src/lib/cell-damping";

describe("smooth motion", () => {
  it("asks for the cell damped by the settings' frames, and off as the frames as read", () => {
    expect(cellDamping({ smoothMotion: true, smoothMotionDamping: 40 })).toBe(40);
    expect(cellDamping({ smoothMotion: false, smoothMotionDamping: 40 })).toBe(1);
  });
});
