/**
 * The key `legend=` draws, laid out with a pen whose every character is half an
 * em wide, so the arithmetic is checked without a canvas: where the colour
 * bar's ticks stand, which ticks it leaves out, how labels are rounded, and
 * how blocks stack and box.
 */

import { check } from "./harness";
import { tickTexts } from "../src/engine/legend";
import { colorBar, defaultTitle, ticksOf, type CavityLegendEntry } from "../src/features/cavity/legend";
import { boxed, stack, wrap, wrapWidths, type Block, type Pen } from "../src/viewer/legend/blocks";
import type { PaintScale } from "../src/features/cavity/paint";

const pen: Pen = {
  ink: "#1f1e1c",
  ground: "#ffffff",
  face: "sans-serif",
  measure: (runs, size) => ({ width: runs.reduce((sum, run) => sum + run.text.length * 0.5 * size * run.scale, 0), above: 0.78 * size, below: 0.24 * size }),
  write: () => {},
};

const scale: PaintScale = {
  scale: "viridis",
  range: [1.94, 2.35],
  window: [0, 1],
  automatic: false,
  unit: "Å",
  linked: false,
  valueOf: (cavity) => cavity.radius,
  position: (radius) => (radius - 1.94) / (2.35 - 1.94),
};

const entry = (given: Partial<CavityLegendEntry> = {}): CavityLegendEntry => ({
  kind: "cavities", quantity: "radius", layout: "row", length: 160, thickness: 10, size: 12, ticks: null, title: null, opacity: null, ...given,
});

const ends = ticksOf(entry(), scale);
check("the default ticks are the scale's two ends", ends.ticks.map((tick) => tick.text).join() === "1.94,2.35" && !ends.omitted.length, JSON.stringify(ends));
check("the ends stand at the bar's two ends", ends.ticks[0].along === 0 && Math.abs(ends.ticks[1].along - 1) < 1e-12);

const volume = ticksOf(entry({ quantity: "volume", ticks: [(4 / 3) * Math.PI * 2.15 ** 3] }), scale);
check("a volume tick stands where its radius does", Math.abs(volume.ticks[0].radius - 2.15) < 1e-9 && Math.abs(volume.ticks[0].along - 0.21 / 0.41) < 1e-9, JSON.stringify(volume));
check("a volume is labelled with no decimals", volume.ticks[0].text === "42");
const volumeEnds = ticksOf(entry({ quantity: "volume" }), scale).ticks.map((tick) => tick.text).join();
check("the volume scale's ends are the spheres of its end radii", volumeEnds === "31,54", volumeEnds);

const outside = ticksOf(entry({ ticks: [1.9, 2.0, 2.4] }), scale);
check("a tick outside the scale is left out with why", outside.ticks.length === 1 && outside.omitted.length === 2 && outside.omitted[0].reason.includes("outside the scale"), JSON.stringify(outside.omitted));

check("labels take the fewest decimals that tell them apart", tickTexts([2.001, 2.004], 2).join() === "2.001,2.004" && tickTexts([2.1, 2.2], 2).join() === "2.10,2.20");
check("the volume title carries a superscript 3", defaultTitle("volume").some((run) => run.text === "3" && run.scale < 1));

const row = colorBar(entry({ title: [] }), scale, 0.5, pen).block;
// Labels "1.94" and "2.35" are 24 px wide at 12 px, half of each overhanging an end of the 160 px bar.
check("a row is as wide as the bar and its end labels' overhang", Math.abs(row.width - 184) < 1e-9, String(row.width));
check("a row is as tall as the bar, its ticks and a line of labels", Math.abs(row.height - (10 + 3.6 + 1.8 + 12.24)) < 1e-9, String(row.height));
const column = colorBar(entry({ title: [], layout: "column", length: 120 }), scale, 0.5, pen).block;
check("a column is as tall as the bar and its end labels' overhang", Math.abs(column.height - (120 + 1.02 * 12)) < 1e-9 && Math.abs(column.width - (10 + 3.6 + 4.8 + 24)) < 1e-9, `${column.width} ${column.height}`);
const placed = row.placed(0, 0)[0] as unknown as { ticks: { at: [number, number] }[]; opacity: number };
check("each tick reports where it stands on the bar", Math.abs(placed.ticks[0].at[0] - 12) < 1e-9 && Math.abs(placed.ticks[1].at[0] - 172) < 1e-9 && placed.opacity === 0.5, JSON.stringify(placed.ticks));

const block = (width: number, height: number): Block => ({ width, height, draw: () => {}, placed: (left, top) => [{ kind: "b", left, top, width, height }] });
const column2 = stack([block(40, 10), block(20, 30)], "column", 5, "end", null);
check("a column stacks heights with the gap and is as wide as the widest", column2.width === 40 && column2.height === 45);
check("end alignment puts a narrow block at the right", column2.placed(0, 0)[1].left === 20 && column2.placed(0, 0)[1].top === 15);
const row2 = stack([block(40, 10), block(20, 30)], "row", 5, "center", null);
check("a row centres a short block across", row2.width === 65 && row2.height === 30 && row2.placed(0, 0)[0].top === 10);
const box = boxed(block(40, 10), { fill: "ground", border: "ink", width: 1, padding: 6, radius: 3 }, pen);
check("a box adds its padding and border on every side", box.width === 54 && box.height === 24 && (box.placed(0, 0)[0].parts as { left: number }[])[0].left === 7);
check("no box leaves a block as it is", boxed(block(40, 10), null, pen).width === 40);

const four = [block(40, 10), block(30, 20), block(50, 10), block(20, 10)];
const wrapped = wrap(four, 80, 5, 4, "start", null);
const corners = wrapped.placed(0, 0).map((part) => [part.left, part.top]);
check("a wrap breaks before a block would pass the width", JSON.stringify(corners) === "[[0,0],[45,0],[0,24],[55,24]]", JSON.stringify(corners));
check("a wrapped key is as wide as its widest line and as tall as its lines", wrapped.width === 75 && wrapped.height === 34, `${wrapped.width} ${wrapped.height}`);
check("a block wider than the width stands alone", wrap([block(100, 10), block(10, 10)], 80, 5, 0, "start", null).height === 20);
const widths = wrapWidths([block(40, 10), block(30, 10), block(20, 10)], 5);
check("every run of consecutive blocks is a way to wrap, widest first", JSON.stringify(widths) === "[100,75,55,40,30,20]", JSON.stringify(widths));
