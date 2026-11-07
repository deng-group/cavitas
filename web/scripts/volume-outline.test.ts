import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { outlineArrays } from "../src/viewer/volume";
import type { VolumeDocument } from "../src/types";

/**
 * A periodic Gaussian (sigma 0.8 Å) centred on the corner of a triclinic cell, its surfaces at 20 % and 60 % of the
 * peak as `volume_record` writes them (`tests/test_volume.py`'s `gaussian(centre=(0, 0, 0))`): each is a sphere of
 * radius sigma·sqrt(-2 ln f) cut into eight pieces by the cell faces.
 */
const fixture = JSON.parse(readFileSync(new URL("./volume-outline.fixture.json", import.meta.url), "utf8"));
const record = { surfaces: fixture.surfaces } as VolumeDocument;
const { ends, others, normalsA, normalsB, levels } = outlineArrays(record, fixture.inverse);
const triangles = fixture.surfaces.map((surface: { positions: { shape: number[] } }) => surface.positions.shape[0] / 3);

const dot = (a: ArrayLike<number>, at: number, b: number[]) => a[at] * b[0] + a[at + 1] * b[1] + a[at + 2] * b[2];
const wrapped = (x: number, y: number, z: number): number[] => {
  const f = [0, 1, 2].map((axis) => x * fixture.inverse[0][axis] + y * fixture.inverse[1][axis] + z * fixture.inverse[2][axis]);
  const centred = f.map((value) => value - Math.round(value));
  return [0, 1, 2].map((axis) => centred.reduce((sum, value, k) => sum + value * fixture.matrix[k][axis], 0));
};

/**
 * The quads the card keeps for an orthographic camera looking along `-toCamera`, as the vertex shader decides, each
 * with its middle's distance from the sphere's centre along `measured` and off that axis.
 */
function outline(toCamera: number[], measured = toCamera): { level: number; distanceAlongView: number; radius: number }[] {
  const kept = [];
  for (let corner = 0; corner < levels.length; corner += 6) {
    if (dot(normalsA, corner * 3, toCamera) * dot(normalsB, corner * 3, toCamera) > 0) continue;
    const middle = wrapped(...([0, 1, 2].map((axis) => (ends[corner * 3 + axis] + others[corner * 3 + axis]) / 2) as [number, number, number]));
    const along = middle[0] * measured[0] + middle[1] * measured[1] + middle[2] * measured[2];
    kept.push({ level: levels[corner], distanceAlongView: along, radius: Math.sqrt(Math.hypot(...middle) ** 2 - along ** 2) });
  }
  return kept;
}

describe("contour lines: each level's outline from the camera", () => {
  it("welds every edge of the cut sphere to two triangles, across the cell faces", () => {
    const total = triangles.reduce((sum: number, count: number) => sum + count, 0);
    expect(levels.length / 6).toBe((3 / 2) * total);
  });

  for (const toCamera of [[0, 0, 1], [1, 0, 0], [0.6, 0.48, 0.64]]) {
    it(`keeps a ring at each level's radius, square to the view ${toCamera}`, () => {
      const kept = outline(toCamera);
      fixture.surfaces.forEach((surface: { fraction: number }, index: number) => {
        const ring = kept.filter((quad) => quad.level === index);
        const radius = fixture.sigma * Math.sqrt(-2 * Math.log(surface.fraction));
        expect(ring.length).toBeGreaterThan(30);
        for (const quad of ring) {
          expect(Math.abs(quad.radius - radius)).toBeLessThan(0.04);
          expect(Math.abs(quad.distanceAlongView)).toBeLessThan(0.2);
        }
      });
    });
  }

  it("does not hold for a view the outline was not drawn for (negative control)", () => {
    const largest = Math.max(...outline([0, 0, 1], [1, 0, 0]).map((quad) => Math.abs(quad.distanceAlongView)));
    expect(largest).toBeGreaterThan(1);
  });
});
