/**
 * Callouts (`text=` with `callout`, or naming a point or a cavity), placed by `planLabels` and kept steady on the live
 * canvas by `placeCallouts`. An orthographic lens of one angstrom per ten pixels, the canvas centred on the origin,
 * text measured as a fixed 40 by 14 px box. Every case is built so its answer is known before it runs.
 */

import { check } from "./harness";
import { planLabels, STAY, type LabelSpec, type Slot } from "../src/viewer/labels";
import { CalloutMemory, glide, placeCallouts, REPLAN_MS, type LiveCallout } from "../src/viewer/live-callouts";
import { segmentsCross } from "../src/viewer/label-geometry";
import type { Ball } from "../src/viewer/arrows";
import type { Vec3 } from "../src/types";

const lens = {
  width: 400,
  height: 400,
  screen: (point: Vec3): [number, number] => [200 + point[0] * 10, 200 - point[1] * 10],
  perPixel: () => 0.1,
};

const atom = (site: number, at: Vec3, radius = 0.6): Ball => ({ site, at, radius });
const spot = (at: Vec3): Ball => ({ site: -1, at, radius: 0 });
/** Four far atoms whose box holds every label, so no place widens the picture more than another. */
const frame = [[-15, -15], [15, -15], [15, 15], [-15, 15]].map(([x, y], k) => atom(90 + k, [x, y, 0]));

const callout = (text: string, overrides: Partial<LabelSpec> = {}): LabelSpec => ({
  text,
  sites: [],
  runs: [{ text, italic: false, bold: false, scale: 1, rise: 0 }],
  color: null,
  size: 12,
  margin: 4,
  leader: true,
  at: null,
  callout: true,
  ...overrides,
});

const measure = () => ({ width: 40, height: 14, middle: 7, baseline: 11 });

function plan(specs: LabelSpec[], targets: Map<LabelSpec, Ball[]>, balls: Ball[], kept?: (spec: LabelSpec) => Slot | null) {
  return planLabels({ specs, group: (spec) => targets.get(spec) ?? [], balls, rods: [], lens, marks: [], measure, kept });
}

{
  const spec = callout("CO2", { sites: [0], target: undefined });
  const [mark] = plan([spec], new Map([[spec, [atom(0, [0, 0, 0])]]]), [atom(0, [0, 0, 0]), ...frame]).labels;
  check("a callout to atoms never stands beside them: it is out on its leader", mark.place === "away" && mark.leader !== null && mark.slot.reach >= 0, JSON.stringify(mark));
  check("a callout to atoms marks no dot, since its atoms are drawn", mark.pointer === null, JSON.stringify(mark.pointer));
}

{
  const spec = callout("site", { target: { point: [1, 2, 0] } });
  const [mark] = plan([spec], new Map([[spec, [spot([1, 2, 0])]]]), [...frame]).labels;
  const [, end] = mark.leader!;
  check("a callout to a point puts its dot on the point", mark.pointer !== null && mark.pointer[0] === 210 && mark.pointer[1] === 180, JSON.stringify(mark.pointer));
  check("its leader ends 2 px off the point", Math.abs(Math.hypot(end[0] - 210, end[1] - 180) - 2) < 1e-6, JSON.stringify(end));
}

{
  const points: Vec3[] = [[-1, 0.5, 0], [1, 0.5, 0], [-1, -0.5, 0], [1, -0.5, 0], [0, 1.2, 0], [0, -1.2, 0]];
  const cluster = points.map((at, k) => atom(k, at, 0.4));
  const specs = points.map((at, k) => callout(`P${k}`, { target: { point: at } }));
  const { labels } = plan(specs, new Map(specs.map((spec, k) => [spec, [spot(points[k])]])), [...cluster, ...frame]);
  let crossings = 0;
  for (let a = 0; a < labels.length; a += 1) {
    for (let b = a + 1; b < labels.length; b += 1) {
      const [p, q] = [labels[a].leader!, labels[b].leader!];
      if (segmentsCross(p[0], p[1], q[0], q[1])) crossings += 1;
    }
  }
  check("six callouts into one tight cluster: no two leaders cross", crossings === 0, JSON.stringify(labels.map((label) => label.leader)));
  check("and none is crowded", !labels.some((label) => label.crowded), JSON.stringify(labels.map((label) => label.crowded)));
}

{
  // The place to the right, one em out, has its top right corner over a small atom: worse than the left by less than STAY.
  const spec = callout("A", { target: { point: [0, 0, 0] } });
  const targets = new Map([[spec, [spot([0, 0, 0])]]]);
  const right: Slot = { direction: 0, reach: 0 };
  const free = plan([spec], targets, [...frame]).labels[0];
  const corner: Vec3 = [(free.box.left + free.box.width - 200) / 10, (200 - free.box.top) / 10, 0];
  const speck = atom(50, corner, 0.5);
  const unheld = plan([spec], targets, [speck, ...frame]).labels[0];
  const held = plan([spec], targets, [speck, ...frame], () => right).labels[0];
  check("with nothing in the way a callout stands to the right, one em out", free.slot.direction === 0 && free.slot.reach === 0, JSON.stringify(free.slot));
  check("a speck under that place sends a fresh callout elsewhere", !(unheld.slot.direction === 0 && unheld.slot.reach === 0), JSON.stringify(unheld.slot));
  check(`a callout already there stays (hysteresis worth ${STAY})`, held.slot.direction === 0 && held.slot.reach === 0, JSON.stringify(held.slot));
  const block = atom(51, [(free.box.left + free.box.width / 2 - 200) / 10, 0, 0], 3);
  const moved = plan([spec], targets, [block, ...frame], () => right).labels[0];
  check("an atom over the whole place moves it all the same", !(moved.slot.direction === 0 && moved.slot.reach === 0), JSON.stringify(moved.slot));
}

{
  const first = glide([0, 0], [10, 0], 90);
  check("a glide closes 1 - 1/e of the way in one time constant", Math.abs(first[0] - 10 * (1 - Math.exp(-1))) < 1e-9 && first[1] === 0, JSON.stringify(first));
  const goal: [number, number] = [10, 0];
  let shown: [number, number] = [0, 0];
  for (let step = 0; step < 20; step += 1) shown = glide(shown, goal, 16);
  check("it arrives, and is then set on the goal itself", shown === goal, JSON.stringify(shown));
  check("no time, no move", glide([3, 4], [10, 0], 0)[0] === 3, "");
}

{
  const live = (point: Vec3): LiveCallout[] => {
    const spec = liveSpec;
    return [{ key: "0:A", spec, own: [spot(point)] }];
  };
  const liveSpec = callout("A", { target: { point: [0, 0, 0] } });
  const memory = new CalloutMemory();
  const scene = (point: Vec3) => ({ callouts: live(point), balls: [...frame], rods: [], taken: [], lens, measure });
  const [atRest] = placeCallouts(memory, 0, scene([0, 0, 0]));
  check("a first draw plans at once and asks for no further draw", memory.again === null && atRest.slot.reach >= 0, JSON.stringify(memory.again));
  const [moved] = placeCallouts(memory, 50, scene([1, 0, 0]));
  check("between plans a callout follows its target exactly", Math.abs(moved.box.left - atRest.box.left - 10) < 1e-9 && moved.box.top === atRest.box.top, `${moved.box.left} ${atRest.box.left}`);
  check("and asks to be drawn again when the plan is due", memory.again === REPLAN_MS - 50, String(memory.again));
  const [planned] = placeCallouts(memory, REPLAN_MS + 10, scene([1, 0, 0]));
  check("the next plan keeps its place", planned.slot.direction === atRest.slot.direction && planned.slot.reach === atRest.slot.reach && memory.again === null, JSON.stringify(planned.slot));
}

{
  const cluster = [atom(0, [0, 0, 0], 0.8), atom(1, [1.4, 0, 0], 0.8), atom(2, [0, 1.4, 0], 0.8), atom(3, [-1.4, -0.4, 0], 0.8)];
  const turned = (angle: number) => cluster.map((ball) => {
    const [x, y] = ball.at;
    return { ...ball, at: [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle), 0] as Vec3 };
  });
  const specs = cluster.map((ball, k) => callout(`S${k}`, { sites: [ball.site] }));
  const scene = (angle: number) => {
    const balls = turned(angle);
    return {
      callouts: specs.map((spec, k) => ({ key: `${k}:${spec.text}`, spec, own: [balls[k]] })),
      balls: [...balls, ...frame], rods: [], taken: [], lens, measure,
    };
  };
  const memory = new CalloutMemory();
  const before = placeCallouts(memory, 0, scene(0)).map((mark) => mark.slot);
  let kept = true;
  for (let step = 1; step <= 4; step += 1) {
    const after = placeCallouts(memory, step * (REPLAN_MS + 1), scene((step * 2 * Math.PI) / 180)).map((mark) => mark.slot);
    kept &&= after.every((slot, k) => slot.direction === before[k].direction && slot.reach === before[k].reach);
  }
  check("turning the view 2 degrees at a time for 8 degrees moves no callout to another place", kept, JSON.stringify(before));
}
