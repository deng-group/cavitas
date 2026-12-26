/**
 * Helices and strands from the backbone's hydrogen bonds, after Kabsch and Sander, "Dictionary of protein secondary
 * structure" (1983, https://doi.org/10.1002/bip.360221211), with the ladders' bulges and the order of helices of DSSP 4
 * (https://doi.org/10.1002/pro.70208). Used where a file records none.
 */
import type { Residues } from "../../feature/public";
import type { Chains } from "./chains";

export const COIL = 0, HELIX = 1, STRAND = 2;

/** What a hydrogen bond is worth: the charges' product in kcal Å/mol, the energy it has to be under, and the least a pair standing on one another is given. */
const CHARGES = 27.888, BOND_ENERGY = -0.5, LEAST_ENERGY = -9.9;
/** `CA` atoms farther apart than this, in Å, have no bond between their residues. */
const REACH = 9;

/** A class for every point of `chains`, and which helix or strand it is of: 0 for none, else a number of its own. */
export interface Elements { kind: Uint8Array; element: Uint32Array }

/** The elements the file records, or, where it records none, those its first frame's bonds make. */
export function elementsOf(residues: Residues, chains: Chains, positions: Float32Array): Elements {
  const { helices, strands } = residues, links = chains.residues;
  const kind = new Uint8Array(links.length), element = new Uint32Array(links.length);
  if (helices.length || strands.length) {
    const point = new Int32Array(residues.count).fill(-1);
    links.forEach((residue, at) => { point[residue] = at; });
    let named = 0;
    for (const [ranges, which] of [[strands, STRAND], [helices, HELIX]] as const) for (const [first, last] of ranges) {
      named += 1;
      for (let residue = first; residue <= last; residue += 1) if (point[residue] >= 0 && !(which === STRAND && element[point[residue]])) { kind[point[residue]] = which; element[point[residue]] = named; }
    }
  } else {
    kind.set(assigned(residues, chains, positions));
    for (let at = 0, named = 0; at < kind.length; at += 1) if (kind[at]) element[at] = at && kind[at - 1] === kind[at] ? named : (named += 1);
  }
  return { kind, element };
}

/** Pairs of points whose `CA` atoms stand within `REACH`, each once, the lower first. */
function* near(carbons: Float32Array): Generator<[number, number]> {
  const cells = new Map<string, number[]>(), place = (at: number) => [0, 1, 2].map((axis) => Math.floor(carbons[at * 3 + axis] / REACH));
  for (let at = 0; at < carbons.length / 3; at += 1) {
    if (Number.isNaN(carbons[at * 3])) continue;
    const [x, y, z] = place(at);
    for (let dx = -1; dx <= 1; dx += 1) for (let dy = -1; dy <= 1; dy += 1) for (let dz = -1; dz <= 1; dz += 1) {
      for (const other of cells.get(`${x + dx} ${y + dy} ${z + dz}`) ?? []) {
        const off = [0, 1, 2].map((axis) => carbons[at * 3 + axis] - carbons[other * 3 + axis]);
        if (off[0] ** 2 + off[1] ** 2 + off[2] ** 2 < REACH ** 2) yield [other, at];
      }
    }
    const key = `${x} ${y} ${z}`;
    cells.set(key, [...cells.get(key) ?? [], at]);
  }
}

interface Ladder { parallel: boolean; i: number[]; j: number[] }

function assigned(residues: Residues, chains: Chains, positions: Float32Array): Uint8Array {
  const { residues: links, paths, backbone, nucleic } = chains, count = links.length;
  /** Which path a point is of, or -1 where its backbone is not whole. */
  const path = new Int32Array(count);
  for (let at = 0; at + 1 < paths.length; at += 1) path.fill(at, paths[at], paths[at + 1]);
  const atom = [0, 1, 2, 3].map(() => new Float32Array(count * 3).fill(NaN)), [nitrogen, carbon, carbonyl, oxygen] = atom;
  for (let point = 0; point < count; point += 1) {
    const sites = backbone.subarray(point * 4, point * 4 + 4);
    if (nucleic[point] || sites.some((site) => site < 0)) { path[point] = -1 - point; continue; }
    sites.forEach((site, which) => atom[which].set(positions.subarray(site * 3, site * 3 + 3), point * 3));
  }
  const whole = (from: number, to: number) => from >= 0 && to < count && path[from] >= 0 && path[from] === path[to];
  // The hydrogen stands 1 Å from its nitrogen, opposite the carbonyl before it; a proline has none.
  const hydrogen = nitrogen.slice();
  for (let point = 0; point < count; point += 1) {
    if (!whole(point - 1, point) || residues.names[residues.nameOf[links[point]]] === "PRO") continue;
    const before = (point - 1) * 3, off = [0, 1, 2].map((axis) => carbonyl[before + axis] - oxygen[before + axis]), span = Math.hypot(...off);
    for (let axis = 0; axis < 3; axis += 1) hydrogen[point * 3 + axis] += off[axis] / span;
  }

  // Each residue keeps the two best bonds its nitrogen gives and the two best its oxygen takes.
  const gives = new Int32Array(count * 2).fill(-1), given = new Float32Array(count * 2), takes = new Int32Array(count * 2).fill(-1), taken = new Float32Array(count * 2);
  const keep = (partner: Int32Array, energies: Float32Array, at: number, other: number, energy: number) => {
    if (energy < energies[at * 2]) {
      partner[at * 2 + 1] = partner[at * 2]; energies[at * 2 + 1] = energies[at * 2];
      partner[at * 2] = other; energies[at * 2] = energy;
    } else if (energy < energies[at * 2 + 1]) { partner[at * 2 + 1] = other; energies[at * 2 + 1] = energy; }
  };
  const apart = (a: Float32Array, i: number, b: Float32Array, j: number) => Math.hypot(a[i * 3] - b[j * 3], a[i * 3 + 1] - b[j * 3 + 1], a[i * 3 + 2] - b[j * 3 + 2]);
  const bond = (donor: number, acceptor: number) => {
    if (residues.names[residues.nameOf[links[donor]]] === "PRO") return;
    const [ho, hc, nc, no] = [apart(hydrogen, donor, oxygen, acceptor), apart(hydrogen, donor, carbonyl, acceptor), apart(nitrogen, donor, carbonyl, acceptor), apart(nitrogen, donor, oxygen, acceptor)];
    const energy = Math.min(ho, hc, nc, no) < 0.5 ? LEAST_ENERGY : Math.max(LEAST_ENERGY, Math.round(CHARGES * (1 / hc + 1 / no - 1 / ho - 1 / nc) * 1000) / 1000);
    keep(gives, given, donor, acceptor, energy);
    keep(takes, taken, acceptor, donor, energy);
  };
  const pairs = [...near(carbon)].sort(([a, b], [c, d]) => a - c || b - d);
  for (const [first, second] of pairs) {
    bond(first, second);
    if (second !== first + 1) bond(second, first);
  }
  const bonded = (donor: number, acceptor: number) => [0, 1].some((which) => gives[donor * 2 + which] === acceptor && given[donor * 2 + which] < BOND_ENERGY);

  const kind = new Uint8Array(count);
  const bridge = (i: number, j: number): boolean | null => {
    if (!whole(i - 1, i + 1) || !whole(j - 1, j + 1)) return null;
    if (bonded(i + 1, j) && bonded(j, i - 1) || bonded(j + 1, i) && bonded(i, j - 1)) return true;
    return bonded(i + 1, j - 1) && bonded(j + 1, i - 1) || bonded(j, i) && bonded(i, j) ? false : null;
  };
  const ladders: Ladder[] = [];
  for (const [i, j] of pairs) {
    if (path[i] === path[j] && j < i + 3) continue;
    const parallel = bridge(i, j);
    if (parallel === null) continue;
    const goesOn = ladders.find((ladder) => ladder.parallel === parallel && ladder.i.at(-1)! + 1 === i && (parallel ? ladder.j.at(-1)! + 1 === j : ladder.j[0] - 1 === j));
    if (!goesOn) ladders.push({ parallel, i: [i], j: [j] });
    else { goesOn.i.push(i); if (parallel) goesOn.j.push(j); else goesOn.j.unshift(j); }
  }
  // Two ladders with a bulge between them, of at most one residue on one strand and four on the other, are one.
  ladders.sort((a, b) => path[a.i[0]] - path[b.i[0]] || a.i[0] - b.i[0]);
  for (let first = 0; first < ladders.length; first += 1) for (let second = first + 1; second < ladders.length; second += 1) {
    const a = ladders[first], b = ladders[second], [ai, aj, bi, bj] = [a.i, a.j, b.i, b.j].map((side) => [side[0], side.at(-1)!]);
    if (a.parallel !== b.parallel || !whole(Math.min(ai[0], bi[0]), Math.max(ai[1], bi[1])) || !whole(Math.min(aj[0], bj[0]), Math.max(aj[1], bj[1]))) continue;
    if (bi[0] - ai[1] >= 6 || ai[1] >= bi[0] && ai[0] <= bi[1]) continue;
    const across = a.parallel ? bj[0] - aj[1] : aj[0] - bj[1];
    if (!(across < 6 && bi[0] - ai[1] < 3 || across < 3) || across < 0) continue;
    a.i.push(...b.i);
    if (a.parallel) a.j.push(...b.j); else a.j.unshift(...b.j);
    ladders.splice(second, 1);
    second -= 1;
  }
  for (const { i, j } of ladders) if (i.length > 1) for (const side of [i, j]) kind.fill(STRAND, side[0], side.at(-1)! + 1);

  // Two turns in a row make a helix. The 4-turn comes first and takes what it needs; a 3-turn takes only what no other has, and a 5-turn a 4-turn's too.
  const turns = (start: number, span: number) => whole(start, start + span) && bonded(start + span, start);
  const by = Uint8Array.from(kind, (which) => (which === STRAND ? 1 : 0));
  for (const span of [4, 3, 5]) for (let start = 1; start + span < count; start += 1) {
    if (!turns(start, span) || !turns(start - 1, span)) continue;
    const stretch = by.subarray(start, start + span);
    if (span === 4 || stretch.every((held) => !held || held === span || span === 5 && held === 4)) stretch.fill(span);
  }
  by.forEach((span, point) => { if (span > 1) kind[point] = HELIX; });
  return kind;
}
