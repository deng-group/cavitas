import { describe, expect, it } from "vitest";
import type { SceneDocument } from "../src/types";
import type { LabelRun } from "../src/viewer/labels";
import { haloOf } from "../src/viewer/labels";
import { groundOf, inkRuns, layoutLines, linesOf } from "../src/viewer/label-paint";
import { borderOf, paintAtomText } from "../src/viewer/atom-text";
import { shapeLabels } from "../src/viewer/placed-shapes";

/**
 * Text in lines, as every kind of label sets it: `label_runs("O···H–C\n2.620 Å")` gives two runs, the second on line
 * 1. Each line is centred across the widest, the next baseline 1.2 em below, and the block's middle is halfway between
 * the middles of its first and last lines' main text. A width here is 10 px a character, so the layout is exact.
 */

const plain = (text: string, line?: number): LabelRun => ({ text, italic: false, bold: false, scale: 1, rise: 0, ...(line ? { line } : {}) });
const contact = [plain("O···H–C"), plain("2.620 Å", 1)];
const tenEach = (line: readonly LabelRun[]) => line.reduce((sum, run) => sum + 10 * run.text.length, 0);

/** A painter that records where each glyph run is filled and stroked. */
function recorder() {
  const filled: { text: string; x: number; y: number }[] = [];
  const stroked: { text: string; width: number; style: string }[] = [];
  const painter = {
    font: "", fillStyle: "", strokeStyle: "", lineWidth: 0, lineJoin: "", textBaseline: "",
    save() {}, restore() {},
    measureText: (text: string) => ({ width: 10 * text.length }),
    fillText(text: string, x: number, y: number) { filled.push({ text, x, y }); },
    strokeText(text: string) { stroked.push({ text, width: painter.lineWidth, style: painter.strokeStyle }); },
  };
  return { painter: painter as unknown as CanvasRenderingContext2D, filled, stroked };
}

describe("text in lines", () => {
  it("splits runs at their line and keeps a text with no break one line", () => {
    expect(linesOf(contact).map((line) => line.map((run) => run.text))).toEqual([["O···H–C"], ["2.620 Å"]]);
    expect(linesOf([plain("CO"), plain("2")])).toHaveLength(1);
  });

  it("lays a one-line text out as its own box, as before lines existed", () => {
    const block = layoutLines([plain("HCOO")], 12, tenEach);
    expect(block.lines).toHaveLength(1);
    expect(block.width).toBe(40);
    expect(block.baseline).toBeCloseTo(0.78 * 12);
    expect(block.height).toBeCloseTo((0.78 + 0.24) * 12);
    expect(block.middle).toBeCloseTo((0.78 - 0.36) * 12);
  });

  it("stacks lines 1.2 em apart, the block as wide as its widest line", () => {
    const block = layoutLines([plain("O···H–C"), plain("2.62", 1)], 10, tenEach);
    expect(block.lines.map((line) => line.width)).toEqual([70, 40]);
    expect(block.width).toBe(70);
    expect(block.lines[1].baseline - block.lines[0].baseline).toBeCloseTo(12);
    expect(block.height).toBeCloseTo(7.8 + 12 + 2.4);
    expect(block.middle).toBeCloseTo((7.8 + 19.8) / 2 - 3.6);
  });

  it("inks each line centred across the widest, the second a pitch below the first", () => {
    const { painter, filled } = recorder();
    inkRuns(painter, [plain("O···H–C"), plain("2.62", 1)], { left: 100, baseline: 50, size: 10, face: "sans", color: "#000", ground: "#fff", halo: 0.16 });
    const [first, second] = filled;
    expect(first).toMatchObject({ text: "O···H–C", x: 100, y: 50 });
    expect(second.text).toBe("2.62");
    expect(second.x + 40 / 2).toBeCloseTo(first.x + 70 / 2);
    expect(second.y - first.y).toBeCloseTo(12);
  });

  it("strokes every halo before any ink, and none when the border is turned off", () => {
    const on = recorder();
    inkRuns(on.painter, contact, { left: 0, baseline: 0, size: 12, face: "sans", color: "#000", ground: "#ffffff", halo: 0.16 });
    expect(on.stroked.map((run) => [run.text, run.style])).toEqual([["O···H–C", "#ffffff"], ["2.620 Å", "#ffffff"]]);
    expect(on.stroked[0].width).toBeCloseTo(2 * 0.16 * 12);
    const off = recorder();
    inkRuns(off.painter, contact, { left: 0, baseline: 0, size: 12, face: "sans", color: "#000", ground: null, halo: 0 });
    expect(off.stroked).toEqual([]);
    expect(off.filled).toHaveLength(2);
  });

  it("centres printed text in lines on its anchor: the block's middle there, each line centred across", () => {
    const { painter, filled } = recorder();
    paintAtomText(painter, [{ runs: [plain("ab"), plain("abcd", 1)], at: [200, 100], size: 10, color: "#111" }],
      { pixels: 1, face: "sans", widthOf: (line) => tenEach(line) / 10 });
    const [top, bottom] = filled;
    expect(top.x + 20 / 2).toBeCloseTo(200);
    expect(bottom.x + 40 / 2).toBeCloseTo(200);
    expect((top.y - 3.6 + bottom.y - 3.6) / 2).toBeCloseTo(100);
  });
});

describe("one border vocabulary for every kind of text", () => {
  const shape = (extra: object) => ({ shapes: [{ center: [1, 2, 3], radius: 1, text: "O···H–C\n2.620 Å", runs: contact, ...extra }] }) as unknown as SceneDocument;

  it("gives a shape's text the picture's ground at 0.16 em unless it names its own border", () => {
    const [own] = shapeLabels(shape({}));
    expect(groundOf(own, "#ffffff")).toBe("#ffffff");
    expect(groundOf(own, "#000000")).toBe("#000000");
    expect(haloOf(own)).toBeCloseTo(0.16);
    const [white] = shapeLabels(shape({ textHalo: "#ffffff", textHaloWidth: 3, textSize: 12 }));
    expect(groundOf(white, "#000000")).toBe("#ffffff");
    expect(haloOf(white)).toBeCloseTo(3 / 12);
    const [none] = shapeLabels(shape({ textHalo: null }));
    expect(groundOf(none, "#ffffff")).toBeNull();
    expect(haloOf(none)).toBe(0);
  });

  it("puts a shape's text centred on the shape, with no search and no leader, when leader is false", () => {
    expect(shapeLabels(shape({ leader: false }))[0]).toMatchObject({ at: [0, 0], leader: false });
    expect(shapeLabels(shape({}))[0]).toMatchObject({ at: null, leader: true });
  });

  it("keeps a text= label's own border, the ground at 0.08 em, and printed text's white at 0.16 em", () => {
    const label = { text: "A", sites: [0], runs: [plain("A")], color: null, size: 12, margin: 4, leader: true, at: null };
    expect(groundOf(label, "#123456")).toBe("#123456");
    expect(haloOf(label)).toBeCloseTo(0.08);
    expect(haloOf({ ...label, haloWidth: 2.4 })).toBeCloseTo(0.2);
    expect(borderOf({}, 10)).toEqual({ halo: "#ffffff", haloEm: 0.16 });
    expect(borderOf({ halo: "#ffff00", haloWidth: 2 }, 10)).toEqual({ halo: "#ffff00", haloEm: 0.2 });
    expect(borderOf({ halo: null }, 10)).toEqual({ halo: null, haloEm: 0 });
  });
});
