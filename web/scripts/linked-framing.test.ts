import { describe, expect, it } from "vitest";
import { fromRelative, relativeTo, type Framing } from "../src/viewer/gl/camera-math";

const Z = 1000;
const small: Framing = { t: [0, 0, 0], depth: 40 };
const large: Framing = { t: [5, -3, 2], depth: 800 };
const q = [0, 0, 0, 1];

describe("a linked view measured against each pane's own framing", () => {
  it("zooms every pane by the same multiple of its own framing", () => {
    const zoomedSmall = [0, 0, 0, Z - 40 / 3, ...q];
    const there = fromRelative(relativeTo(zoomedSmall, small, Z), large, Z);
    expect(Z - there[3]).toBeCloseTo(800 / 3, 6);
  });

  it("pans every pane by the same share of its view, so a small and a large structure move at one pace", () => {
    const pannedSmall = [4, 0, 0, Z - 40, ...q];
    const there = fromRelative(relativeTo(pannedSmall, small, Z), large, Z);
    expect(there[0] - large.t[0]).toBeCloseTo(4 * (800 / 40), 6);
    expect(there.slice(4)).toEqual(q);
  });

  it("gives a pane back its own view, and its own framing when the other sits on its framing", () => {
    const view = [1.5, -2, 0.25, Z - 120, 0.1, 0.2, 0.3, 0.927];
    const back = fromRelative(relativeTo(view, large, Z), large, Z);
    back.forEach((value, index) => expect(value).toBeCloseTo(view[index], 9));
    const home = fromRelative(relativeTo([0, 0, 0, Z - 40, ...q], small, Z), large, Z);
    expect(home.slice(0, 4)).toEqual([5, -3, 2, Z - 800]);
  });
});
