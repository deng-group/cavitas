/**
 * How `planCavityText` prints text on cavity markers, with an orthographic lens
 * of one angstrom per ten pixels and text 0.6 em wide a character.
 */

import { check } from "./harness";
import { planCavityText, type CavitySpot, type CavityTextSpec } from "../src/viewer/cavity-text";
import { planLabels } from "../src/viewer/labels";
import type { Vec3 } from "../src/types";
import type { ArrowMark } from "../src/viewer/arrows";

const lens = {
  width: 400,
  height: 400,
  screen: (point: Vec3): [number, number] => [200 + point[0] * 10, 200 - point[1] * 10],
  perPixel: () => 0.1,
};

const spot = (label: string, at: Vec3, radius: number, own = true): CavitySpot => ({ label, at, radius, own });
const run = (text: string) => [{ text, italic: false, bold: false, scale: 1, rise: 0 }];

function plan(spots: CavitySpot[], labels: string[], texts = labels, overrides: Partial<CavityTextSpec> = {}) {
  return planCavityText({
    specs: [{ labels, texts, runs: texts.map(run), size: null, color: null, periodic: false, leader: false, ...overrides }],
    spots,
    lens,
    widthOf: (runs) => 0.6 * runs.reduce((sum, one) => sum + one.text.length, 0),
  });
}

{
  const { texts } = plan([spot("A1", [3, -2, 0], 2.4)], ["A1"], ["LC"]);
  check("text stands on its marker's drawn centre", texts[0].at[0] === 230 && texts[0].at[1] === 220 && texts[0].text === "LC", String(texts[0].at));
}

{
  const { texts } = plan([spot("A1", [0, 0, 0], 2.4), spot("B1", [8, 0, 0], 0.5)], ["A1", "B1"]);
  const sizes = new Set(texts.map((one) => one.size));
  // B1: 5 px radius: 1.3 x 5 = 6.5 px tall at most -> the floor, 7.
  check("the texts of a spec share one size, fitted to the smallest marker within 7-12 px", sizes.size === 1 && texts[0].size === 7, [...sizes].join());
  const { texts: roomy } = plan([spot("A1", [0, 0, 0], 2.4), spot("B1", [8, 0, 0], 2.0)], ["A1", "B1"], ["LC", "SC"]);
  check("roomy markers take the largest size that fits them all, never above 12", roomy[0].size === 12, String(roomy[0].size));
}

{
  const spots = [spot("A1", [0, 0, 0], 2), spot("A1", [10, 0, 0], 2, false), spot("A1", [0, 10, 0], 2, false)];
  const { texts } = plan(spots, ["A1"]);
  check("only the cavity's own marker carries text by default", texts.length === 1 && !texts[0].copy, JSON.stringify(texts));
  const { texts: every } = plan(spots, ["A1"], ["A1"], { periodic: true });
  check("periodic prints on every copy drawn as well", every.length === 3 && every.filter((one) => one.copy).length === 2, JSON.stringify(every));
}

{
  const { texts, omitted } = plan([spot("A1", [0, 0, 0], 2), spot("B1", [4, 0, 0], 2, false)], ["A1", "B1", "B2"]);
  check("a cavity whose own marker is not drawn is left out with why", texts.length === 1 && omitted.map((one) => one.label).join() === "B1,B2", JSON.stringify(omitted));
}

{
  const { texts } = plan([spot("A1", [0, 0, 0], 2)], ["A1"]);
  check("the ink is near-black by default, for its white border", texts[0].color === "#111111", texts[0].color);
  const { texts: given } = plan([spot("A1", [0, 0, 0], 2)], ["A1"], ["A1"], { color: "#1F1E1C", size: 10 });
  check("a spec's color and size are kept as given", given[0].color === "#1F1E1C" && given[0].size === 10, JSON.stringify(given[0]));
}

{
  // Down an axis: A1 behind B1 on the same centre; the nearer one (larger z, towards the eye) keeps the centre.
  const inLine = [spot("A1", [0, 0, -5], 2.4), spot("B1", [0, 0, 5], 2), spot("B2", [8, 0, 0], 2)];
  const plain = plan(inLine, ["A1", "B1", "B2"], ["LC", "SC", "SC"]);
  check("where two texts would share a centre, the nearer cavity's is printed there", plain.texts.map((one) => one.label).sort().join() === "B1,B2", JSON.stringify(plain.texts));
  check("by default the one behind is left out, naming the one in front and leader=True", !plain.beside.length && plain.omitted.length === 1 && plain.omitted[0].label === "A1" && plain.omitted[0].reason.includes("B1") && plain.omitted[0].reason.includes("leader=True"), JSON.stringify(plain.omitted));
  const { texts, beside, omitted } = plan(inLine, ["A1", "B1", "B2"], ["LC", "SC", "SC"], { leader: true });
  check("with leader, the one behind is handed to the label planner, not left out", texts.length === 2 && beside.length === 1 && beside[0].spec.cavity?.label === "A1" && !omitted.length, JSON.stringify(beside));
  check("as a label on a leader to its own marker, in the look of text on atoms", beside[0].spec.leader && beside[0].marker.radius === 2.4 && beside[0].spec.color === "#111111", JSON.stringify(beside[0]));

  const markerOf = new Map(beside.map(({ spec, marker }) => [spec, marker]));
  const held = texts.map(({ at, size }) => ({ left: at[0] - 0.6 * size, top: at[1] - size / 2, width: 1.2 * size, height: size }));
  const { labels } = planLabels({
    specs: [...markerOf.keys()],
    group: (spec) => [markerOf.get(spec)!],
    balls: [],
    rods: [],
    lens,
    marks: [],
    taken: held,
    measure: (spec) => ({ width: 0.6 * 2 * spec.size, height: spec.size, middle: spec.size / 2, baseline: 0.8 * spec.size }),
  });
  const [moved] = labels;
  const meets = (a: typeof held[0], b: typeof held[0]) => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
  check("the moved text always has a leader, and stands clear of the centred texts", !!moved.leader && moved.place === "away" && !moved.crowded && held.every((box) => !meets(box, moved.box)), JSON.stringify(moved));
  const [, end] = moved.leader!;
  check("its leader ends at its own marker's rim", Math.abs(Math.hypot(end[0] - 200, end[1] - 200) - (24 + 2)) < 0.5, JSON.stringify(moved.leader));
}

{
  // An arrow across B1's centre, as a guest's arrow ahead of it on its way into that cavity.
  const arrow = { site: 0, sites: [0], kind: "arrow", tail: [190, 200], head: [215, 200], ring: 0, spec: { size: 1 } } as unknown as ArrowMark;
  const spots = [spot("B1", [0, 0, 0], 2.4), spot("B2", [10, 0, 0], 2.4)];
  const onArrow = (leader: boolean) => planCavityText({
    specs: [{ labels: ["B1", "B2"], texts: ["SC", "SC"], runs: [run("SC"), run("SC")], size: null, color: null, periodic: false, leader }],
    spots, lens, marks: [arrow],
    widthOf: (runs) => 0.6 * runs.reduce((sum, one) => sum + one.text.length, 0),
  });
  const { texts, beside, omitted } = onArrow(false);
  check("a text whose centre an arrow covers is moved out without leader=True, the arrow kept", texts.map((one) => one.label).join() === "B2" && beside.length === 1 && beside[0].spec.cavity?.label === "B1" && !omitted.length, JSON.stringify(beside));
  const led = onArrow(true);
  check("and the same with leader=True", led.texts.length === 1 && led.beside.length === 1, JSON.stringify(led));
  const stacked = planCavityText({
    specs: [{ labels: ["B1"], texts: ["SC"], runs: [run("SC")], size: null, color: null, periodic: true, leader: false }],
    spots: [spot("B1", [0, 0, 0], 2.4), spot("B1", [0, 0, -10], 2.4, false), spot("B1", [0, 0, -20], 2.4, false)],
    lens, marks: [arrow],
    widthOf: (runs) => 0.6 * runs.reduce((sum, one) => sum + one.text.length, 0),
  });
  const roomy = planCavityText({
    specs: [{ labels: ["B1"], texts: ["SC"], runs: [run("SC")], size: null, color: null, periodic: false, leader: false }],
    spots: [spot("B1", [0, 0, 0], 4)], lens, marks: [arrow],
    widthOf: (runs) => 0.6 * runs.reduce((sum, one) => sum + one.text.length, 0),
  });
  const [inside] = roomy.texts;
  check("a marker with room keeps the text inside it, moved the least way clear of the arrow, no leader", !roomy.beside.length && !!inside?.nudged && inside.at[0] === 200 && Math.abs(inside.at[1] - 200) + 6 < 40 && Math.abs(inside.at[1] - 200) > 6, JSON.stringify(roomy));
  check("copies behind a text moved off an arrow are left out, not moved out too", stacked.beside.length === 1 && !stacked.texts.length && stacked.omitted.length === 2, JSON.stringify(stacked));
  const { labels } = planLabels({
    specs: beside.map(({ spec }) => spec),
    group: () => [beside[0].marker],
    balls: [], rods: [], lens, marks: [arrow],
    measure: (spec) => ({ width: 0.6 * 2 * spec.size, height: spec.size, middle: spec.size / 2, baseline: 0.8 * spec.size }),
  });
  const box = labels[0].box;
  check("and stands clear of the arrow, on a leader", !!labels[0].leader && !labels[0].crowded && (box.top > 202 || box.top + box.height < 198 || box.left > 216 || box.left + box.width < 189), JSON.stringify(labels[0]));
}
