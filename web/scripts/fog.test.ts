import { describe, expect, it } from "vitest";
import { bandFor } from "../src/viewer/fog";
import { normalized } from "../src/viewer/rigid";
import { toCamera } from "../src/viewer/pivot";
import type { Vec3 } from "../src/types";

describe("the fog depth band", () => {
  it("matches the general camera transform without per-point projection objects", () => {
    const points: Vec3[] = [
      [-7.25, 2.5, 0.125],
      [1, -4, 9],
      [11.5, 3.75, -6],
      [0, 0, 0],
    ];
    const turns = [
      [1, 0, 0, 0],
      normalized([0.81, 0.2, -0.43, 0.31]),
      normalized([0.32, -0.67, 0.12, 0.49]),
    ];

    for (const turn of turns) {
      const view = [2.5, -3.25, 4.75, -120, turn[1], turn[2], turn[3], turn[0]];
      const depths = points.map((point) => toCamera(view, point)[2]);
      const front = Math.max(...depths);
      const back = Math.min(...depths);
      const band = bandFor(view, 1.5, points, 150);
      expect(band).not.toBeNull();
      expect(band!.near).toBeCloseTo(270 - front, 12);
      expect(band!.far).toBeCloseTo(270 - back, 12);
      expect(band!.level).toBe(1.5);
    }
  });
});
