/**
 * How `planAtomText` prints text on atoms, with an orthographic lens of one
 * angstrom per ten pixels and text 0.6 em wide a character.
 */

import { check } from "./harness";
import type { Ball } from "../src/viewer/arrows";
import { planAtomText, type AtomTextSpec } from "../src/viewer/atom-text";
import type { Vec3 } from "../src/types";

const lens = {
  width: 400,
  height: 400,
  screen: (point: Vec3): [number, number] => [200 + point[0] * 10, 200 - point[1] * 10],
  perPixel: () => 0.1,
};

const atom = (site: number, at: Vec3, radius: number): Ball => ({ site, at, radius });
const run = (text: string) => [{ text, italic: false, bold: false, scale: 1, rise: 0 }];

function plan(balls: Ball[], sites: number[], overrides: Partial<AtomTextSpec> = {}, symbols = new Map<number, { at: [number, number]; ring: number }>()) {
  const texts = sites.map(String);
  return planAtomText({
    specs: [{ sites, texts, runs: texts.map(run), size: null, color: null, ...overrides }],
    home: new Map(balls.map((ball) => [ball.site, ball])),
    lens,
    widthOf: (runs) => 0.6 * runs.reduce((sum, one) => sum + one.text.length, 0),
    symbols,
  });
}

{
  const { texts } = plan([atom(0, [1, 2, 0], 0.8)], [0]);
  check("text stands on its atom's centre", texts[0].at[0] === 210 && texts[0].at[1] === 180, String(texts[0].at));
}

{
  const { texts } = plan([atom(0, [0, 0, 0], 0.8), atom(1, [5, 0, 0], 0.5), atom(12, [-5, 0, 0], 2)], [0, 1, 12]);
  const sizes = new Set(texts.map((one) => one.size));
  // atom 1: 5 px radius: 1.3 x 5 = 6.5 px tall at most -> the floor, 7.
  check("the texts of a spec share one size, fitted to the smallest atom within 7-12 px", sizes.size === 1 && texts[0].size === 7, [...sizes].join());
  const { texts: roomy } = plan([atom(0, [0, 0, 0], 1.2), atom(3, [5, 0, 0], 1.0)], [0, 3]);
  check("roomy atoms take the largest size that fits them all, never above 12", roomy[0].size === 12, String(roomy[0].size));
}

{
  const { texts, omitted } = plan([atom(0, [0, 0, 0], 0.6), atom(1, [0.2, 0, 2], 1.2)], [0, 1, 7]);
  check("an atom covered by another is printed all the same", texts.map((one) => one.site).join() === "0,1", JSON.stringify(texts.map((one) => one.site)));
  check("an atom not drawn is left out with why", omitted.length === 1 && omitted[0].site === 7, JSON.stringify(omitted));
}

{
  const { texts } = plan([atom(0, [0, 0, 0], 1)], [0]);
  check("the ink is near-black by default, for its white border", texts[0].color === "#111111", texts[0].color);
  const { texts: given } = plan([atom(0, [0, 0, 0], 1)], [0], { color: "#d1495b", size: 9 });
  check("a spec's color and size are kept as given", given[0].color === "#d1495b" && given[0].size === 9, JSON.stringify(given[0]));
}

{
  const { texts } = plan([atom(0, [0, 0, 0], 1)], [0], { size: 10 }, new Map([[0, { at: [200, 200] as [number, number], ring: 12 }]]));
  const [mark] = texts;
  check("an atom carrying a dot or cross has its text outside the ring, lower right", mark.beside && mark.at[0] > 200 + 12 * Math.SQRT1_2 && mark.at[1] > 200 + 12 * Math.SQRT1_2, JSON.stringify(mark));
}
