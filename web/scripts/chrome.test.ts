import { describe, expect, it } from "vitest";
import { CORNER, BUTTON, GAP, layoutChrome } from "../src/shell/chrome";

// A split page's row as the page draws it: frame arrows 77, window 36, transport 77.
const PIECES = [77, 36, 77];
const RAIL = 61;

function threeAcross(width: number) {
  const first = Math.round((width - 2) / 3 + 36);
  const rest = Math.round((width - first - 2) / 2);
  return [
    { x: 0, y: 0, width: first, height: 600 },
    { x: first + 1, y: 0, width: rest, height: 600 },
    { x: first + rest + 2, y: 0, width: rest, height: 600 },
  ];
}

describe("layoutChrome", () => {
  it("puts the row's pieces away one at a time as the panes narrow", () => {
    const folds = [900, 800, 700].map(
      (width) => layoutChrome({ panes: threeAcross(width), sheets: [], edge: RAIL, rail: RAIL, pieces: PIECES }).folded,
    );
    expect(folds).toEqual([1, 2, 3]);
  });

  it("tells only the panes under the row how far it reaches", () => {
    const plan = layoutChrome({ panes: threeAcross(900), sheets: [], edge: RAIL, rail: RAIL, pieces: PIECES });
    const rowEnd = CORNER + BUTTON + GAP + (36 + GAP) + (77 + GAP) + BUTTON;
    expect(plan.insets[0]).toEqual({ edge: RAIL + GAP, rail: RAIL + GAP, top: CORNER + BUTTON + GAP, reach: rowEnd + GAP, corner: false });
    expect(plan.insets[1]).toEqual({ edge: 0, rail: 0, top: 0, reach: 0, corner: false });
  });

  it("tells a pane the rail apart from an open list, which is an overlay", () => {
    const plan = layoutChrome({ panes: threeAcross(900), sheets: [], edge: 400, rail: RAIL, pieces: PIECES });
    expect(plan.insets[0].edge).toBe(400 + GAP);
    expect(plan.insets[0].rail).toBe(RAIL + GAP);
  });

  it("gives way to a sheet under it, all but the list's button", () => {
    const plan = layoutChrome({ panes: threeAcross(900), sheets: [true], edge: RAIL, rail: RAIL, pieces: PIECES });
    expect(plan.covered).toBe(true);
    expect(plan.insets[0].top).toBe(0);
  });

  it("drops the corner buttons of a pane too narrow even for the list and the settings", () => {
    const plan = layoutChrome({ panes: [{ x: 0, y: 0, width: 150, height: 600 }], sheets: [], edge: RAIL, rail: RAIL, pieces: PIECES });
    expect(plan.folded).toBe(3);
    expect(plan.insets[0].corner).toBe(true);
  });

  it("leaves a pane not drawn alone", () => {
    const plan = layoutChrome({ panes: [undefined, { x: 0, y: 0, width: 900, height: 600 }], sheets: [], edge: RAIL, rail: RAIL, pieces: PIECES });
    expect(plan.insets[0]).toEqual({ edge: 0, rail: 0, top: 0, reach: 0, corner: false });
    expect(plan.folded).toBe(0);
  });
});
