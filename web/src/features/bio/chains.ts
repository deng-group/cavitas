/** Which residues of a file are links of a chain, and the atoms a ribbon is hung on (`spec/figure/bio.md`, The ribbon). */
import type { Residues } from "../../feature/public";

/** The atoms looked for in each residue, by the place they take in `Backbone.sites`. */
const SLOTS = { N: 0, CA: 1, C: 2, O: 3, "C4'": 4, "C1'": 5, "O3'": 6, P: 7 } as const;
const WIDTH = 8;
/** The names a chain's last carbonyl oxygen goes by where it is not `O`. */
const OXYGENS = ["OT1", "OC1", "OXT"];
/** The longest bond between two linked residues, and how far apart two trace atoms stand where the file has nothing else, in Å. */
const LINK = 2.5, STEP = { protein: 4.5, nucleic: 8 };

/** A residue's place among the links: the chain's points in order, path after path. */
export interface Chains {
  /** The residue of each point. */
  readonly residues: Uint32Array;
  /** The site of each point, the site its ribbon's wide side turns to, and whether it is of a nucleic acid. */
  readonly traces: Uint32Array;
  readonly guides: Uint32Array;
  readonly nucleic: Uint8Array;
  /** The first point of each path, and one past the last point. */
  readonly paths: Uint32Array;
  /** The backbone's `N`, `CA`, `C` and `O` of each point, four a point, -1 for one the file lacks. */
  readonly backbone: Int32Array;
  /** 1 for a residue that is a link. */
  readonly linked: Uint8Array;
}

/** Each residue's site of an atom name, the first one listed where there are several. */
export function siteNamed(residues: Residues, names: readonly string[]): (residue: number, name: number) => number {
  const { atoms, atomOf, residueOf, count } = residues;
  const slot = Int32Array.from(atoms, (atom) => names.indexOf(atom.replaceAll("*", "'")));
  const sites = new Int32Array(count * names.length).fill(-1);
  for (let site = 0; site < residueOf.length; site += 1) {
    const named = slot[atomOf[site]];
    if (named < 0) continue;
    const at = residueOf[site] * names.length + named;
    if (sites[at] < 0) sites[at] = site;
  }
  return (residue, name) => sites[residue * names.length + name];
}

export function chainsOf(residues: Residues, positions: Float32Array): Chains {
  const { count, chainOf, number, insertions } = residues;
  const names = [...Object.keys(SLOTS), ...OXYGENS], find = siteNamed(residues, names);
  const apart = (first: number, second: number): number =>
    Math.hypot(positions[first * 3] - positions[second * 3], positions[first * 3 + 1] - positions[second * 3 + 1], positions[first * 3 + 2] - positions[second * 3 + 2]);
  const traceOf = (residue: number): { site: number; nucleic: boolean } | null => {
    const [ca, sugar, phosphate] = [SLOTS.CA, SLOTS["C4'"], SLOTS.P].map((slot) => find(residue, slot));
    if (sugar >= 0) return { site: sugar, nucleic: true };
    if (ca >= 0) return { site: ca, nucleic: false };
    return phosphate >= 0 ? { site: phosphate, nucleic: true } : null;
  };
  const isLink = (from: number, to: number, nucleic: boolean, traces: readonly [number, number]): boolean => {
    const [last, first] = nucleic ? [find(from, SLOTS["O3'"]), find(to, SLOTS.P)] : [find(from, SLOTS.C), find(to, SLOTS.N)];
    return last >= 0 && first >= 0 ? apart(last, first) <= LINK : apart(...traces) <= (nucleic ? STEP.nucleic : STEP.protein);
  };

  const runs: number[][] = [];
  const traces = new Map<number, { site: number; nucleic: boolean }>();
  /** The second residue of a place that holds either of two, by the first: not a point, but of the chain. */
  const seconds: [number, number][] = [];
  let before = -1;
  for (let residue = 0; residue < count; residue += 1) {
    const trace = traceOf(residue);
    if (!trace) continue;
    // A place that holds either of two residues is one link: the first listed.
    if (before >= 0 && chainOf[before] === chainOf[residue] && number[before] === number[residue] && insertions.get(before) === insertions.get(residue)) { seconds.push([before, residue]); continue; }
    const last = traces.get(before);
    traces.set(residue, trace);
    if (last && chainOf[before] === chainOf[residue] && last.nucleic === trace.nucleic && isLink(before, residue, trace.nucleic, [last.site, trace.site])) runs.at(-1)!.push(residue);
    else runs.push([residue]);
    before = residue;
  }
  const paths = runs.filter((run) => run.length > 1), links = paths.flat();
  const firsts = [0];
  for (const path of paths) firsts.push(firsts.at(-1)! + path.length);
  const linked = new Uint8Array(count);
  for (const residue of links) linked[residue] = 1;
  for (const [first, second] of seconds) linked[second] = linked[first];
  const oxygen = (residue: number): number => [SLOTS.O, WIDTH, WIDTH + 1, WIDTH + 2].map((slot) => find(residue, slot)).find((site) => site >= 0) ?? -1;
  const guide = (residue: number): number => {
    const { site, nucleic } = traces.get(residue)!;
    const towards = nucleic ? find(residue, SLOTS["C1'"]) : oxygen(residue);
    return towards >= 0 ? towards : site;
  };
  return {
    residues: Uint32Array.from(links),
    traces: Uint32Array.from(links, (residue) => traces.get(residue)!.site),
    guides: Uint32Array.from(links, guide),
    nucleic: Uint8Array.from(links, (residue) => Number(traces.get(residue)!.nucleic)),
    paths: Uint32Array.from(firsts),
    backbone: Int32Array.from(links.flatMap((residue) => [find(residue, SLOTS.N), find(residue, SLOTS.CA), find(residue, SLOTS.C), oxygen(residue)])),
    linked,
  };
}
