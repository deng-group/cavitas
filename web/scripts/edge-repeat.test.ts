/**
 * Dragging an outer edge of the cell box repeats the cell (`spec/panel/edge-repeat.md`): friction before the first
 * cell, a cell for each cell's width the hand goes on, never below one cell, and the repeat written on the face pulled.
 */
import { describe, expect, it } from "vitest";
import {
  blockEdges, cellsDragged, draggedSpan, edgeAt, edgeDrag, EDGE_FRICTION_PX, repeatFor, spanOf, type RepeatAxis,
} from "../src/viewer/edge-repeat";
import type { AxisRepeat, LatticeDocument, Repeat, Vec3 } from "../src/types";

const lattice = { matrix: [[10, 0, 0], [0, 10, 0], [0, 0, 10]] } as unknown as LatticeDocument;
const one: AxisRepeat = { count: 1, mode: "both" };
const single: Repeat = { a: one, b: one, c: one };
const settings = { repeat: single, window: { origin: [0, 0, 0], offset: [0, 0, 0] } } as never;
/** Looking down c, ten pixels to the angstrom, y down the screen. */
const project = (point: Vec3) => ({ x: point[0] * 10, y: -point[1] * 10 });

describe("dragging a cell edge", () => {
  it("does nothing inside the friction, then adds a cell half a cell past it", () => {
    expect(cellsDragged(EDGE_FRICTION_PX - 1, 100)).toBe(0);
    expect(cellsDragged(EDGE_FRICTION_PX + 49, 100)).toBe(0);
    expect(cellsDragged(EDGE_FRICTION_PX + 50, 100)).toBe(1);
    expect(cellsDragged(EDGE_FRICTION_PX + 150, 100)).toBe(2);
    expect(cellsDragged(-(EDGE_FRICTION_PX + 50), 100)).toBe(-1);
  });

  it("never goes below one cell", () => {
    expect(draggedSpan({ low: 0, high: 0 }, 1, -3)).toEqual({ low: 0, high: 0 });
    expect(draggedSpan({ low: -1, high: 1 }, -1, -5)).toEqual({ low: 1, high: 1 });
  });

  it("writes the repeat that draws the span, keeping the mode when it can", () => {
    expect(repeatFor({ low: 0, high: 1 }, "both")).toEqual({ count: 2, mode: "both", shift: 0 });
    expect(repeatFor({ low: -1, high: 0 }, "both")).toEqual({ count: 2, mode: "negative", shift: 0 });
    expect(repeatFor({ low: 0, high: 2 }, "positive")).toEqual({ count: 3, mode: "positive", shift: 0 });
    expect(repeatFor({ low: -1, high: 1 }, "positive")).toEqual({ count: 3, mode: "both", shift: 0 });
    expect(spanOf({ count: 3, mode: "negative" })).toEqual({ low: -2, high: 0 });
  });

  it("moves the box by whole cells when the span leaves the cell under study, so every cell is equal", () => {
    expect(repeatFor({ low: 1, high: 2 }, "positive")).toEqual({ count: 2, mode: "positive", shift: 1 });
    expect(repeatFor({ low: 1, high: 1 }, "both")).toEqual({ count: 1, mode: "both", shift: 1 });
    expect(repeatFor({ low: -3, high: -2 }, "negative")).toEqual({ count: 2, mode: "negative", shift: -2 });
    expect(repeatFor({ low: -3, high: 1 }, "both")).toEqual({ count: 5, mode: "both", shift: -1 });
  });

  it("pulling the near face in past the cell under study takes that cell away and leaves the far face where it is", () => {
    const three: Repeat = { a: { count: 3, mode: "positive" }, b: one, c: one };
    const block = { repeat: three, window: { origin: [0, 0, 0], offset: [0, 0, 0] } } as never;
    const left = edgeAt(blockEdges(lattice, block), project, { x: 0, y: -50 }, 6)!;
    const written: [RepeatAxis, AxisRepeat, number][] = [];
    const drag = edgeDrag(left, lattice, three, project, (axis, value, shift) => written.push([axis, value, shift]));
    drag.move(EDGE_FRICTION_PX + 60, 0);
    expect(written.at(-1)).toEqual(["a", { count: 2, mode: "positive" }, 1]);
    drag.move(EDGE_FRICTION_PX + 160, 0);
    expect(written.at(-1)).toEqual(["a", { count: 1, mode: "positive" }, 1]);
    drag.move(0, 0);
    expect(written.at(-1)).toEqual(["a", { count: 3, mode: "positive" }, -2]);
    let moved = 0;
    for (const [, , shift] of written) moved += shift;
    expect(moved).toBe(0);
  });

  it("finds the twelve outer edges and the one under the pointer", () => {
    const edges = blockEdges(lattice, settings);
    expect(edges).toHaveLength(12);
    const right = edgeAt(edges, project, { x: 102, y: -50 }, 6);
    expect(right).not.toBeNull();
    expect(right!.faces.some((face) => face.axis === 0 && face.side === 1)).toBe(true);
    expect(edgeAt(edges, project, { x: 50, y: -50 }, 6)).toBeNull();
  });

  it("pulled out to the right grows a; pushed back in, shrinks it again", () => {
    const edges = blockEdges(lattice, settings);
    const right = edgeAt(edges, project, { x: 100, y: -50 }, 6)!;
    const written: [RepeatAxis, AxisRepeat][] = [];
    const drag = edgeDrag(right, lattice, single, project, (axis, value) => written.push([axis, value]));
    drag.move(EDGE_FRICTION_PX - 2, 0);
    expect(written).toEqual([]);
    drag.move(EDGE_FRICTION_PX + 60, 0);
    expect(written.at(-1)).toEqual(["a", { count: 2, mode: "both" }]);
    drag.move(0, 0);
    expect(written.at(-1)).toEqual(["a", { count: 1, mode: "both" }]);
  });

  it("pulled out to the left grows a on its near side", () => {
    const edges = blockEdges(lattice, settings);
    const left = edgeAt(edges, project, { x: 0, y: -50 }, 6)!;
    const written: [RepeatAxis, AxisRepeat][] = [];
    const drag = edgeDrag(left, lattice, single, project, (axis, value) => written.push([axis, value]));
    drag.move(-(EDGE_FRICTION_PX + 60), 0);
    expect(written.at(-1)).toEqual(["a", { count: 2, mode: "negative" }]);
  });

  it("pushed in at one cell changes nothing", () => {
    const edges = blockEdges(lattice, settings);
    const right = edgeAt(edges, project, { x: 100, y: -50 }, 6)!;
    const written: [RepeatAxis, AxisRepeat][] = [];
    edgeDrag(right, lattice, single, project, (axis, value) => written.push([axis, value])).move(-(EDGE_FRICTION_PX + 200), 0);
    expect(written).toEqual([]);
  });
});
