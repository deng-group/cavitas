/**
 * Where the panel and the list are a drawer (`fitOf`), how tall it stands, where the picture goes above it (`lensAbove`), and the corner buttons on one line at every width (`cornerRoom`); `spec/panel/card-or-cover.md`.
 */
import { describe, expect, it } from "vitest";
import { cornerRoom, type CornerRow } from "../src/panels/corner-room";
import { useDrawer } from "../src/state/drawer";
import { createRuntime, disposeRuntime } from "../src/state/runtime";
import { covers, DRAWER_CLEARANCE, DRAWER_LEAST, DRAWER_SHARE, drawerHeight, drawerMost, fitOf } from "../src/viewer/cover-rule";
import { lensAbove, NO_LENS } from "../src/viewer/lens";

describe("how the surfaces open", () => {
  it("is a card exactly where one fits, a drawer where the width is short, and the whole viewer where the height is", () => {
    for (let width = 280; width <= 1600; width += 7) {
      for (const height of [300, 399, 400, 560, 900]) {
        const fit = fitOf(width, height, 400);
        expect(fit === "card").toBe(!covers(width, height, 400));
        if (fit === "drawer") expect([width < 889, height >= 400]).toEqual([true, true]);
      }
    }
    expect(fitOf(744, 1133, 400)).toBe("drawer");
    expect(fitOf(405, 450, 400)).toBe("drawer");
    expect(fitOf(744, 360, 400)).toBe("whole");
    expect(fitOf(1200, 420, 400)).toBe("whole");
    expect(fitOf(1200, 800, 400)).toBe("card");
  });

  it("stands a drawer at half the viewer, and never lower than its least or over the corner rows", () => {
    for (let height = 400; height <= 1400; height += 50) {
      expect(drawerHeight(height, DRAWER_SHARE)).toBe(height / 2);
      expect(drawerHeight(height, 0)).toBe(DRAWER_LEAST);
      expect(drawerHeight(height, 1)).toBe(height - DRAWER_CLEARANCE);
      expect(drawerMost(height)).toBe(height - DRAWER_CLEARANCE);
    }
  });

  it("rests where it is let go, and where it stood when it is let go with no height", () => {
    const runtime = createRuntime({});
    const drawer = useDrawer.of(runtime);
    drawer.getState().hold(300);
    expect(drawer.getState().held).toBe(300);
    drawer.getState().rest(0.7);
    drawer.getState().hold(20);
    drawer.getState().rest();
    expect([drawer.getState().held, drawer.getState().share]).toEqual([null, 0.7]);
    disposeRuntime(runtime);
  });
});

describe("the picture above a drawer", () => {
  const box = { top: 100, width: 400, height: 800 };

  it("does not move with no drawer open", () => {
    expect(lensAbove(box, null)).toEqual(NO_LENS);
  });

  it("puts its middle on the middle of what is left, upwards, and keeps its size while the width still decides it", () => {
    const lens = lensAbove(box, 500);
    expect(lens).toEqual({ scale: 1, x: 0, y: 0.5 });
  });

  it("shrinks it once less is left than the viewer is wide", () => {
    expect(lensAbove(box, 300)).toEqual({ scale: 0.5, x: 0, y: 0.75 });
    expect(lensAbove(box, 110)).toEqual(lensAbove(box, 260));
  });
});

describe("the buttons along the top", () => {
  const row: CornerRow = { inset: 20, gap: 5, button: 36, list: 36, pieces: [77, 36, 77] };
  const across = (folded: number) => 20 + 36 + [77, 36, 77].slice(folded).reduce((sum, piece) => sum + 5 + piece, 0);

  it("keep the panel's button clear of the row on one line, putting away only what has no room", () => {
    for (let width = 180; width <= 1600; width += 1) {
      const { folded } = cornerRoom(width, row);
      expect(across(folded) + 8 <= width - 20 - 36).toBe(true);
      if (folded) expect(across(folded - 1) + 8 > width - 20 - 36).toBe(true);
    }
  });

  it("fit a phone with nothing put away, the badges under the panel's button", () => {
    expect(cornerRoom(360, row)).toEqual({ stacked: true, folded: 0 });
    expect(cornerRoom(744, row)).toEqual({ stacked: false, folded: 0 });
  });

  it("leave a page with one structure its only button and the badges beside the panel's", () => {
    expect(cornerRoom(280, { ...row, list: 0, pieces: [0, 36, 0] })).toEqual({ stacked: false, folded: 0 });
  });
});
