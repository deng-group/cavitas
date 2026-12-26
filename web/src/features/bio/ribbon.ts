/** Bio's one layer: the ribbons, the bases, and which atoms they stand for (`spec/figure/bio.md`, The ribbon). */
import type { LayerDescription, Residues, Shapes } from "../../feature/public";
import { siteNamed, type Chains } from "./chains";
import type { Coloring } from "./colors";
import { STRAND, type Elements } from "./secondary";

export interface Look { width: number; thickness: number; ligands: boolean; waters: boolean }

/** An arrowhead's base and a nucleic acid's cord, as shares of the strand's width and of the thickness. */
const ARROW = 1.5, CORD = 2;
const WATERS = new Set(["HOH", "DOD", "WAT", "H2O", "OH2", "SOL", "TIP", "TIP3", "TIP4", "TIP5", "TP3", "TP4", "SPC"]);
/** A base's two rings; a pyrimidine has the first alone. */
const RINGS = [["N1", "C2", "N3", "C4", "C5", "C6"], ["C4", "C5", "N7", "C8", "N9"]];
const RING_ATOMS = [...new Set(RINGS.flat())];

/** The sites whose atoms are not drawn: those the ribbons stand for, and what was put away. */
export function hiddenSites({ count, names, nameOf, residueOf }: Residues, { linked }: Chains, { ligands, waters }: Look): Uint32Array {
  const water = names.map((name) => WATERS.has(name)), away = new Uint8Array(count);
  for (let residue = 0; residue < count; residue += 1) away[residue] = Number(linked[residue] === 1 || !(water[nameOf[residue]] ? waters : ligands));
  const sites: number[] = [];
  for (let site = 0; site < residueOf.length; site += 1) if (away[residueOf[site]]) sites.push(site);
  return Uint32Array.from(sites);
}

/** The width and thickness every point's stretch begins and ends with, which stretches are square, and which points are smoothed. */
export function sections({ paths, nucleic }: Chains, { kind, element }: Elements, { width, thickness }: Pick<Look, "width" | "thickness">) {
  const count = nucleic.length, widths = new Float32Array(count * 2), thicknesses = new Float32Array(count * 2).fill(thickness);
  const square = new Uint32Array(count), smooth = new Float32Array(count), last = new Set(paths.subarray(1));
  /** Whether the stretch after a point lies in one helix or strand. */
  const within = (point: number) => point >= 0 && element[point] > 0 && element[point] === element[point + 1] && !last.has(point + 1);
  for (let point = 0; point < count; point += 1) {
    const cord = nucleic[point] ? CORD * thickness : thickness;
    let ends = [cord, cord];
    thicknesses.fill(cord, point * 2, point * 2 + 2);
    if (within(point)) {
      const first = !within(point - 1) || element[point - 1] !== element[point], tip = !within(point + 1) || element[point + 1] !== element[point];
      if (kind[point] === STRAND) {
        ends = tip ? [ARROW * width, thickness] : [width, width];
        square[point] = smooth[point] = smooth[point + 1] = 1;
      } else ends = [first ? thickness : width, tip ? thickness : width];
    }
    widths.set(ends, point * 2);
  }
  return { widths, thicknesses, square, smooth };
}

const still = (sites: ArrayLike<number>) => ({ sites: Uint32Array.from(sites), images: new Int32Array(sites.length * 3) });

/** The bases' rings, filled, and the bonds round them with the stem each stands on; the residue of each corner and each end. */
export function basesOf(residues: Residues, { residues: links, traces, nucleic }: Chains) {
  const find = siteNamed(residues, [...RING_ATOMS, "C1'"]), sugar = RING_ATOMS.length;
  const corners: number[] = [], triangles: number[] = [], ends: number[] = [], cornerOf: number[] = [], endOf: number[] = [];
  const stick = (from: number, to: number, residue: number) => { ends.push(from, to); endOf.push(residue, residue); };
  links.forEach((residue, point) => {
    if (!nucleic[point]) return;
    const rings = RINGS.map((ring) => ring.map((atom) => find(residue, RING_ATOMS.indexOf(atom)))).filter((ring) => ring.every((site) => site >= 0));
    if (!rings.length) return;
    for (const ring of rings) {
      const first = corners.length;
      corners.push(...ring);
      ring.forEach((site, at) => { cornerOf.push(residue); stick(site, ring[(at + 1) % ring.length], residue); });
      for (let at = 1; at + 1 < ring.length; at += 1) triangles.push(first, first + at, first + at + 1);
    }
    // The stem: the backbone to the sugar, and the sugar to the ring atom it is bonded to, N9 of a purine and N1 of a pyrimidine.
    const joined = find(residue, sugar), root = rings.length > 1 ? find(residue, RING_ATOMS.indexOf("N9")) : rings[0][0];
    if (joined >= 0) { stick(traces[point], joined, residue); stick(joined, root, residue); } else stick(traces[point], root, residue);
  });
  return corners.length ? { corners: still(corners), triangles: Uint32Array.from(triangles), ends: still(ends), cornerOf, endOf } : null;
}
export type Bases = ReturnType<typeof basesOf>;

/** Everything of the layer that does not change with its settings. */
export function drawnOf(residues: Residues, chains: Chains, elements: Elements) {
  return { residues, chains, elements, points: still(chains.traces), guides: still(chains.guides), bases: basesOf(residues, chains) };
}

export function ribbonLayer(shapes: Shapes, { residues, chains, elements, points, guides, bases }: ReturnType<typeof drawnOf>, look: Look, coloring: Coloring, visible: { setting: string }): LayerDescription {
  const { values, ...paint } = coloring, at = (rows: ArrayLike<number>) => ({ ...paint, values: Float32Array.from(rows, (residue) => values[residue]) });
  const { widths, thicknesses, square, smooth } = sections(chains, elements, look);
  // One key names the colours of the chain and of its bases.
  const unnamed = (rows: ArrayLike<number>) => ({ ...at(rows), label: undefined, unit: undefined });
  const made = [
    ...(chains.residues.length ? [shapes.ribbon(points, guides, { width: widths, thickness: thicknesses, square, smooth, paths: chains.paths.slice(0, -1), ...at(chains.residues) })] : []),
    ...(bases ? [shapes.mesh(bases.corners, bases.triangles, unnamed(bases.cornerOf)), shapes.lines(bases.ends, { width: look.thickness, ...unnamed(bases.endOf) })] : []),
  ];
  const primitives = made.flatMap(({ time }) => (time as { data: { primitives: unknown[] } }).data.primitives);
  const sites = hiddenSites(residues, chains, look);
  const atomChannels = sites.length ? [{ target: "visibility", sites, values: new Float32Array(sites.length), threshold: 0.5 }] : [];
  return { engineApi: "0.2.0", periodicity: "unwrapped", visible, time: { mode: "static", data: { primitives, atomChannels } } } as LayerDescription;
}
