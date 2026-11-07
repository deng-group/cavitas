/**
 * Where `planArrows` puts each motion arrow, checked in camera space with an
 * orthographic lens of one angstrom per ten pixels, the canvas centred on the
 * origin. Every case is built so its answer is known before it runs.
 */

import { check } from "./harness";
import { planArrows, type ArrowInput, type ArrowSpec, type Ball } from "../src/viewer/arrows";
import type { Vec3 } from "../src/types";

const spec: ArrowSpec = {
  sites: "auto",
  style: "solid",
  color: null,
  size: 1,
  length: 1,
  margin: 3,
  orientation: "forward",
  place: "auto",
  overlap: false,
  merge: 12,
  direction: null,
  foreshorten: true,
  tail: null,
  ring: null,
};

const lens = {
  width: 400,
  height: 400,
  screen: (point: Vec3): [number, number] => [200 + point[0] * 10, 200 - point[1] * 10],
  perPixel: () => 0.1,
};

function plan(motions: Record<number, Vec3>, balls: Ball[], overrides: Partial<ArrowSpec> = {}, edged: number[] = []) {
  const input: ArrowInput = {
    specs: [{ ...spec, ...overrides }],
    tangent: (site) => motions[site] ?? null,
    direct: (direction) => direction,
    sites: balls.reduce((most, ball) => Math.max(most, ball.site), 0) + 1,
    home: new Map(balls.map((ball) => [ball.site, ball])),
    balls,
    rods: [],
    lens,
    edge: (site) => (edged.includes(site) ? { color: "#1f6feb", through: true } : null),
  };
  return planArrows(input);
}

const atom = (site: number, at: Vec3, radius = 0.6): Ball => ({ site, at, radius });

{
  const { marks } = plan({ 0: [1, 0, 0], 1: [0.4, 0, 0], 2: [0.1, 0, 0] }, [atom(0, [0, 0, 0]), atom(1, [5, 5, 0]), atom(2, [-5, -5, 0])]);
  check("auto takes every site moving at least half as far as the fastest", marks.map((mark) => mark.site).join() === "0", marks.map((mark) => mark.site).join());
}

{
  const { marks } = plan({ 0: [1, 0, 0] }, [atom(0, [0, 0, 0])]);
  const [mark] = marks;
  check("an in-page motion is an arrow ahead of the atom", mark.kind === "arrow" && mark.place === "ahead");
  check("its tail clears the atom by the margin", Math.abs(mark.tail[0] - (200 + 6 + 3)) < 1e-6, String(mark.tail));
  check("it is the stated length on screen", Math.abs(mark.head[0] - mark.tail[0] - 10) < 1e-6, String(mark.head));
  check("an arrow in the page does not taper", mark.taper[0] === 1 && mark.taper[1] === 1);
}

{
  const { marks } = plan({ 0: [1, 0, 0] }, [atom(0, [0, 0, 0])], { orientation: "backward" });
  check("backward points where the atom came from", marks[0].head[0] < marks[0].tail[0]);
}

{
  const { marks } = plan({ 0: [Math.cos(0.6), 0, Math.sin(0.6)] }, [atom(0, [0, 0, 0])]);
  const [mark] = marks;
  check("a tilt towards the viewer widens the head", mark.taper[1] > 1 && mark.taper[0] < 1);
  check("and foreshortens the arrow", mark.head[0] - mark.tail[0] < 10 && mark.head[0] - mark.tail[0] > 7);
  check("its tail still clears the atom on screen", mark.tail[0] - 200 >= 9 - 1e-6, String(mark.tail));
}

{
  const toward = plan({ 0: [0.1, 0, 1] }, [atom(0, [0, 0, 0])]).marks[0];
  const away = plan({ 0: [0.1, 0, -1] }, [atom(0, [0, 0, 0])]).marks[0];
  check("past head_on, motion towards the viewer is the dot", toward.kind === "toward");
  check("and away from the viewer the cross", away.kind === "away");
  check("the ring stands the margin off the atom", Math.abs(toward.ring - 9) < 1e-6, String(toward.ring));
}

{
  const wall = [0, 1, 2, 3].map((step) => atom(10 + step, [1.2 + step * 0.4, 0, 2]));
  const { marks } = plan({ 0: [1, 0, 0] }, [atom(0, [0, 0, 0]), ...wall], { sites: [0] });
  check("an arrow whose way ahead is hidden moves off it", marks[0].place !== "ahead", marks[0].place);
}

{
  const wall = [0, 1, 2, 3].map((step) => atom(10 + step, [1.2 + step * 0.4, 0, 2]));
  const { marks } = plan({ 0: [1, 0, 0] }, [atom(0, [0, 0, 0]), ...wall], { sites: [0], place: "ahead" });
  check("held ahead, the stretch behind the wall is marked hidden", marks[0].hidden.length === 1, JSON.stringify(marks[0].hidden));
}

{
  const cover = atom(5, [0, 0, 3], 1.5);
  const hidden = plan({ 0: [1, 0, 0] }, [atom(0, [0, 0, 0]), cover], { sites: [0] });
  check("an atom buried with no border gets no arrow", hidden.marks.length === 0 && hidden.omitted[0]?.site === 0);
  check("and the reason names the fix", hidden.omitted[0]?.reason.includes("edge_through") ?? false);
  const bordered = plan({ 0: [1, 0, 0] }, [atom(0, [0, 0, 0]), cover], { sites: [0] }, [0]);
  check("with a border drawn through it keeps its arrow", bordered.marks.length === 1);
  check("in the border's colour", bordered.marks[0]?.color === "#1f6feb");
}

{
  const { marks } = plan({ 0: [1, 0, 0] }, [atom(0, [0, 0, 0])], { color: "#d1495b", sites: [0] }, [0]);
  check("a stated colour outranks the border's", marks[0].color === "#d1495b");
}

{
  const { marks } = plan({ 0: [1, 0, 0], 1: [1, 0, 0] }, [atom(0, [0, 0, 0]), atom(1, [0, 0.3, -1])], { merge: 0 });
  check("unmerged, two overlapping atoms moving alike are not stacked onto one arrow", marks[0].tail[1] !== marks[1].tail[1] || marks[0].place !== marks[1].place, JSON.stringify(marks.map((mark) => [mark.place, mark.tail])));
}

{
  const { marks } = plan({ 0: [1, 0, 0], 1: [1, 0.1, 0] }, [atom(0, [0, 0, -1]), atom(1, [0, 0.3, 0])]);
  check("two close atoms moving alike are drawn once", marks.length === 1, JSON.stringify(marks.map((mark) => mark.sites)));
  check("on the front atom, standing for both", marks[0]?.site === 1 && marks[0]?.sites.join() === "1,0");
}

{
  const cover = atom(9, [0, 0, 2], 0.8);
  const { marks } = plan({ 0: [1, 0, 0], 1: [1, 0, 0] }, [atom(0, [0, 0, 1]), atom(1, [0, 0.3, 0]), cover], { sites: [0, 1], overlap: true });
  check("merged, the arrow stands on the atom in view, not the nearer buried one", marks.length === 1 && marks[0].site === 1, JSON.stringify(marks.map((mark) => [mark.site, mark.buried])));
}

{
  const { marks } = plan({ 0: [1, 0, 0], 1: [-1, 0, 0] }, [atom(0, [0, 0, 0]), atom(1, [0, 0.3, -1])]);
  check("two close atoms moving apart keep an arrow each", marks.length === 2);
}

{
  const { marks } = plan({ 0: [0, 0, 1], 1: [0, 0, -1] }, [atom(0, [0, 0, 0]), atom(1, [0.3, 0, -2])]);
  check("a dot and a cross side by side are never merged", marks.length === 2 && marks.map((mark) => mark.kind).sort().join() === "away,toward");
}

{
  const { marks } = plan({ 0: [0, 0, 1], 1: [0, 0, 1] }, [atom(0, [0, 0, 0]), atom(1, [0.3, 0, -2])]);
  check("two close dots are drawn once", marks.length === 1);
}

{
  const row = [0, 1, 2].map((step) => atom(step, [0, step, -step]));
  const motions = { 0: [1, 0, 0] as Vec3, 1: [1, 0, 0] as Vec3, 2: [1, 0, 0] as Vec3 };
  check("a row ten pixels apart does not chain into one arrow", plan(motions, row).marks.length === 2);
  check("merge 0 draws every arrow", plan(motions, row, { merge: 0 }).marks.length === 3);
}

{
  const wall = [0, 1, 2, 3].map((step) => atom(10 + step, [1.2 + step * 0.4, 0, 2]));
  const { marks } = plan({ 0: [1, 0, 0] }, [atom(0, [0, 0, 0]), ...wall], { sites: [0], overlap: true });
  check("overlapping, an arrow moves off the atoms in front and nothing of it is hollow", marks[0].place !== "ahead" && marks[0].hidden.length === 0, JSON.stringify(marks[0]));
  const buried = plan({ 0: [1, 0, 0] }, [atom(0, [0, 0, 0]), atom(5, [0, 0, 3], 1.5)], { sites: [0], overlap: true });
  check("overlapping, a buried atom keeps its arrow", buried.marks.length === 1 && buried.omitted.length === 0);
}

{
  const column = [0, 1, 2, 3].map((step) => atom(20 + step, [0, 1.2 + step * 0.5, -3]));
  const { marks } = plan({ 0: [0, 1, 0] }, [atom(0, [0, 0, 0]), ...column], { sites: [0], overlap: true });
  check("an atom moving up under a column of atoms behind it gets its arrow off the column", marks[0].place !== "ahead", marks[0].place);
  check("and that arrow still points up", marks[0].head[1] < marks[0].tail[1] && Math.abs(marks[0].head[0] - marks[0].tail[0]) < 1e-6, JSON.stringify(marks[0]));
}

{
  const { marks } = plan({ 0: [0, 1, 0] }, [atom(0, [0, 0, 0])], { sites: [0], overlap: true });
  check("with the way ahead empty, the arrow stays ahead", marks[0].place === "ahead");
}

{
  const cover = atom(5, [0.2, 0, 3], 0.8);
  const { marks } = plan({ 0: [0.1, 0, 1] }, [atom(0, [0, 0, 0]), cover], { sites: [0], overlap: true });
  check("an end-on symbol is drawn on its atom even when the atom is covered", marks[0].kind === "toward" && marks[0].place === "on");
}

{
  const bond = { sites: [30, 31] as [number, number], from: [-2, 1.4, -3] as Vec3, to: [2, 1.4, -3] as Vec3, radius: 0.2 };
  const input: ArrowInput = {
    specs: [{ ...spec, sites: [0], overlap: true }],
    tangent: () => [0, 1, 0],
    sites: 1,
    home: new Map([[0, atom(0, [0, 0, 0])]]),
    balls: [atom(0, [0, 0, 0])],
    rods: [bond],
    lens,
    edge: () => null,
  };
  check("a stick across the way ahead counts as covered", planArrows(input).marks[0].place !== "ahead", planArrows(input).marks[0].place);
  const own = { ...bond, sites: [0, 31] as [number, number] };
  check("the atom's own bond does not", planArrows({ ...input, rods: [own] }).marks[0].place === "ahead");
}

{
  const neighbour = atom(7, [0, 0.5, -1.2], 0.9);
  const { marks } = plan({ 0: [0, 1, 0] }, [atom(0, [0, 0, 0]), neighbour], { sites: [0], overlap: true });
  check("a neighbour touching the atom on screen does not push its arrow aside", marks[0].place === "ahead", marks[0].place);
}

{
  const { marks } = plan({}, [atom(0, [0, 0, 0])], { sites: [0], direction: [0, -1, 0] });
  const [mark] = marks;
  check("a given direction is drawn with no frames to take a tangent from", mark?.kind === "arrow" && mark.head[1] > mark.tail[1], JSON.stringify(mark));
}

{
  const tilted: Vec3 = [Math.cos(Math.PI / 4), 0, Math.sin(Math.PI / 4)];
  const { marks } = plan({ 0: tilted }, [atom(0, [0, 0, 0])], { sites: [0], foreshorten: false });
  const [mark] = marks;
  check("foreshorten false draws a tilted arrow its full length on screen", Math.abs(Math.hypot(mark.head[0] - mark.tail[0], mark.head[1] - mark.tail[1]) - 10) < 1e-6, String([mark.tail, mark.head]));
  check("foreshorten false does not taper", mark.taper[0] === 1 && mark.taper[1] === 1, String(mark.taper));
}

{
  const steep: Vec3 = [0.2, 0, 0.98];
  const { marks } = plan({ 0: steep }, [atom(0, [0, 0, 0])], { sites: [0], foreshorten: false });
  check("foreshorten false still draws motion out of the page as a dot or cross", marks[0]?.kind === "toward", marks[0]?.kind);
}

{
  const { marks } = plan({ 0: [1, 0, 0] }, [atom(0, [0, 0, 0]), atom(1, [1.5, 0, 0])], { sites: [0], tail: [0, 2] });
  const [mark] = marks;
  check("a given tail is where the arrow starts, whatever stands ahead", mark.place === "at" && Math.abs(mark.tail[0] - 200) < 1e-6 && Math.abs(mark.tail[1] - 180) < 1e-6, String(mark.tail));
}

{
  const tilted: Vec3 = [Math.cos(Math.PI / 4), 0, Math.sin(Math.PI / 4)];
  const { foreshorten: _dropped, ...older } = spec;
  const { marks } = plan({ 0: tilted }, [atom(0, [0, 0, 0])], { ...(older as ArrowSpec), sites: [0], foreshorten: undefined as unknown as boolean });
  const [mark] = marks;
  check("a document from before foreshorten= is drawn foreshortened", Math.hypot(mark.head[0] - mark.tail[0], mark.head[1] - mark.tail[1]) < 9, String([mark.tail, mark.head]));
}

{
  const bordered = [0];
  const toward: Vec3 = [0, 0, 1];
  const { marks: given } = plan({ 0: toward }, [atom(0, [0, 0, 0])], { sites: [0], tail: [1, 0.5], ring: 7 }, bordered);
  const [symbol] = given;
  check("a dot given a tail stands there, not on its atom", symbol.kind === "toward" && symbol.place === "at" && Math.abs(symbol.tail[0] - 210) < 1e-6 && Math.abs(symbol.tail[1] - 195) < 1e-6, String(symbol.tail));
  check("a dot given a ring draws that ring of its own, whatever its atom wears", symbol.ring === 7 && !symbol.bordered, `${symbol.ring} ${symbol.bordered}`);
  const { marks: onAtom } = plan({ 0: toward }, [atom(0, [0, 0, 0])], { sites: [0], ring: 7 }, bordered);
  check("a ring with no tail stays on the atom, fixed in size", onAtom[0].place === "on" && onAtom[0].ring === 7 && !onAtom[0].bordered, JSON.stringify(onAtom[0].tail));
  const { marks: plain } = plan({ 0: toward }, [atom(0, [0, 0, 0])], { sites: [0] }, bordered);
  check("with neither, a dot on an outlined atom still borrows the outline", plain[0].place === "on" && plain[0].bordered && Math.abs(plain[0].ring - (6 + spec.margin)) < 1e-6, `${plain[0].ring} ${plain[0].bordered}`);
}

{
  const tilt = (turn: number): Vec3 => {
    const up = (59.8 * Math.PI) / 180;
    const across = (turn * Math.PI) / 180;
    return [Math.cos(up) * Math.cos(across), Math.cos(up) * Math.sin(across), Math.sin(up)];
  };
  const { marks } = plan({ 0: tilt(9.9), 1: tilt(-9.9) }, [atom(0, [0, 0, 0]), atom(1, [0.5, 0, 0])], { sites: [0, 1], overlap: true });
  check("two arrows merged stay an arrow, though their mean leans past 60 degrees", marks.length === 1 && marks[0].kind === "arrow", JSON.stringify(marks.map((mark) => [mark.kind, mark.elevation])));
}

{
  const crowd = Array.from({ length: 300_000 }, (_, index) => atom(index + 1, [10 + (index % 500) * 0.01, Math.floor(index / 500) * 0.01, -5], 0.3));
  let threw = "";
  try {
    plan({ 0: [1, 0, 0] }, [atom(0, [0, 0, 0]), ...crowd], { sites: [0] });
  } catch (error) {
    threw = String(error);
  }
  check("a scene of 300,000 drawn atoms is planned without overflowing the stack", threw === "", threw);
}

{
  const front: Ball = { site: 1, at: [0, 0, 2], radius: 1.5, faint: true };
  const { marks, omitted } = plan({ 0: [1, 0, 0] }, [atom(0, [0, 0, 0]), front], { sites: [0] });
  check("an atom behind a faint one keeps its arrow: the faint one hides nothing", marks.length === 1 && omitted.length === 0, JSON.stringify(omitted));
}
