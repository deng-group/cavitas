/**
 * Where `planLabels` stands each text label, checked with an orthographic lens
 * of one angstrom per ten pixels, the canvas centred on the origin, and text
 * measured as a fixed 40 by 14 px box whose main text is centred 7 px down.
 * Every case is built so its answer is known before it runs.
 */

import { check } from "./harness";
import { planLabels, LABEL_HALO, type LabelSpec } from "../src/viewer/labels";
import { planArrows, type ArrowMark, type ArrowSpec, type Ball } from "../src/viewer/arrows";
import type { Vec3 } from "../src/types";

const lens = {
  width: 400,
  height: 400,
  screen: (point: Vec3): [number, number] => [200 + point[0] * 10, 200 - point[1] * 10],
  perPixel: () => 0.1,
};

const atom = (site: number, at: Vec3, radius = 0.6): Ball => ({ site, at, radius });

const label = (sites: number[], overrides: Partial<LabelSpec> = {}): LabelSpec => ({
  text: "CO2",
  sites,
  runs: [{ text: "CO2", italic: false, bold: false, scale: 1, rise: 0 }],
  color: null,
  size: 12,
  margin: 4,
  leader: true,
  at: null,
  ...overrides,
});

function plan(specs: LabelSpec[], balls: Ball[], marks: ArrowMark[] = []) {
  return planLabels({
    specs,
    group: (spec) => balls.filter((ball) => spec.sites.includes(ball.site)),
    balls,
    rods: [],
    lens,
    marks,
    measure: () => ({ width: 40, height: 14, middle: 7, baseline: 11 }),
  });
}

const halo = LABEL_HALO * 12;
const middleOf = ({ box }: { box: { left: number; top: number; width: number; height: number } }) => [box.left + box.width / 2, box.top + box.height / 2];

{
  const [mark] = plan([label([0])], [atom(0, [0, 0, 0])]).labels;
  check("a lone group's label stands to its right, beside it", mark.place === "beside" && mark.leader === null, JSON.stringify(mark));
  check("it clears the group by the margin and its halo", Math.abs(mark.box.left - (200 + 6 + 4 + halo)) < 0.05, String(mark.box.left));
  check("its main text is centred on the group", Math.abs(mark.box.top + 7 - 200) < 0.05, String(mark.box.top));
}

{
  const [mark] = plan([label([0])], [atom(0, [0, 0, 0]), atom(1, [3, 0, 0], 1.2)]).labels;
  check("a side taken by another atom is passed over for the left", mark.box.left + mark.box.width < 200 && Math.abs(mark.box.left + mark.box.width - (200 - 6 - 4 - halo)) < 0.05, JSON.stringify(mark.box));
}

{
  const arrows = (direction: Vec3, sites: number[]) =>
    planArrows({
      specs: [{ sites, style: "solid", color: null, size: 1, length: 3, margin: 3, orientation: "forward", place: "ahead", overlap: true, merge: 0, direction, foreshorten: true, tail: null, ring: null } as ArrowSpec],
      tangent: () => null,
      direct: (d) => d,
      sites: 3,
      home: new Map([[0, atom(0, [0, 0, 0])], [1, atom(1, [0, 0, 0])]]),
      balls: [atom(0, [0, 0, 0])],
      rods: [],
      lens,
      edge: () => null,
    }).marks;
  const marks = [...arrows([1, 0, 0], [0]), ...arrows([-1, 0, 0], [1])];
  const [mark] = plan([label([0])], [atom(0, [0, 0, 0])], marks).labels;
  const [x, y] = middleOf(mark);
  check("a label keeps off the arrows either side and goes above", !mark.crowded && y < 200 && Math.abs(x - 200) < 1, JSON.stringify(mark));
}

{
  const ring = Array.from({ length: 16 }, (_, k) => atom(k + 1, [2.6 * Math.cos((k * Math.PI) / 8), 2.6 * Math.sin((k * Math.PI) / 8), 0], 1.5));
  const frame = [[-15, -15], [15, -15], [15, 15], [-15, 15]].map(([x, y], k) => atom(20 + k, [x, y, 0]));
  const balls = [atom(0, [0, 0, 0]), ...ring, ...frame];
  const [away] = plan([label([0])], balls).labels;
  check("a group closed in all round sends its label out on a leader", away.place === "away" && away.leader !== null, JSON.stringify(away));
  const [x0, y0] = away.leader ?? [[NaN, NaN], [NaN, NaN]];
  const touches = Math.hypot(y0[0] - 200, y0[1] - 200);
  check("the leader ends 2 px off the group's rim", Math.abs(touches - (6 + 2)) < 0.05, String(touches));
  check("the leader starts at the label's facing edge", Math.abs(x0[0] - (away.box.left - halo - 2)) < 0.05 || Math.abs(x0[0] - (away.box.left + away.box.width + halo + 2)) < 0.05 || Math.abs(x0[1] - (away.box.top - halo - 2)) < 0.05 || Math.abs(x0[1] - (away.box.top + away.box.height + halo + 2)) < 0.05, `${x0} ${y0}`);
  const [kept] = plan([label([0], { leader: false })], balls).labels;
  check("leader false keeps it touching its group", kept.place === "beside" && kept.leader === null, JSON.stringify(kept));
}

{
  const [mark] = plan([label([0], { at: [3, 1] })], [atom(0, [0, 0, 0])]).labels;
  const [x, y] = middleOf(mark);
  check("at stands the label's centre where it says", mark.place === "at" && Math.abs(x - 230) < 1e-6 && Math.abs(y - 190) < 1e-6, `${x} ${y}`);
}

{
  const balls = [atom(0, [0, 0, 0]), atom(1, [-12, 3, 0]), atom(2, [-12, -3, 0])];
  const [mark] = plan([label([0])], balls).labels;
  check("a label at the structure's edge stays inside its box rather than widen the picture", mark.box.left + mark.box.width < 200, JSON.stringify(mark.box));
}

{
  const labels = plan([label([0]), label([1])], [atom(0, [0, 0, 0]), atom(1, [0, 1.6, 0])]).labels;
  const [a, b] = labels.map((one) => one.box);
  const apart = a.left + a.width + 2 * halo <= b.left || b.left + b.width + 2 * halo <= a.left || a.top + a.height + 2 * halo <= b.top || b.top + b.height + 2 * halo <= a.top;
  check("two labels never stand over one another", apart && !labels.some((one) => one.crowded), JSON.stringify([a, b]));
}

{
  const { labels, omitted } = plan([label([7])], [atom(0, [0, 0, 0])]);
  check("a label none of whose atoms is drawn is left out, with why", labels.length === 0 && omitted[0]?.text === "CO2", JSON.stringify(omitted));
}

{
  const tall = plan([label([0])], [atom(0, [0, 0, 0])]).labels[0];
  check("a label's baseline is reported from its box's top", tall.baseline === 11, String(tall.baseline));
}
