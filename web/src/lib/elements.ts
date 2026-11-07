import cordero from "../../../cavitas/data/cordero-2008.json";

/**
 * How big each element is drawn: two tables for two readings of one atom.
 *
 * An atom has no single size. The van der Waals radius is the room it keeps
 * from an atom it is *not* joined to, and the covalent radius is the size it
 * has *while it is joined* -- at the first, two bonded atoms interpenetrate
 * deeply; at the second they just touch. Neither is a presentational
 * preference. Drawn whole, a framework is a solid brick and the linkers, the
 * nodes and the channels that are the subject are all interior; drawn bonded,
 * the same structure is a net you can read, and has stopped being a statement
 * about space. So the scene offers both and says which it is drawing, rather
 * than picking one and letting the picture imply a claim nobody made.
 *
 * The covalent table is not written here. It is imported from
 * `cavitas/data/cordero-2008.json`, the same file the bonding rule decides
 * which pairs are bonded from, because the two must be the same numbers: an
 * atom drawn at the size that earned it its bonds is the one picture where the
 * spheres and the sticks agree. A second copy could only ever drift.
 *
 * What follows is the first table, and the argument for having it at all.
 *
 * Every sphere in the scene is an atom at some fraction of its van der Waals
 * radius, so a radius per element is not decoration — it is the only thing that
 * makes the picture a statement about a structure rather than a diagram of
 * where the atoms are. Until this table existed the radius came from 3Dmol's
 * own `GLModel.vdwRadii`, which is Bondi 1964 as published: fifty-four
 * elements, and a flat 1.5 A for anything else. Bondi never tabulated most
 * metals, so Sc, Ti, V, Cr, Mn, Fe, Co, Y, Zr, Nb, Mo, Ru, Rh, Hf, Ta, W, Re,
 * Os, Ir, every lanthanide and Th were all drawn at that placeholder — in a
 * viewer whose subject is metal-organic frameworks, where the metal node is
 * the whole structural claim. A UiO-66 zirconium and a MIL-101 chromium came
 * out the same size as each other and as nothing in particular.
 *
 * The values are Alvarez, *A cartography of the van der Waals territories*,
 * Dalton Trans. 42 (2013) 8617-8636, DOI 10.1039/C3DT50599E, which derives a
 * radius for every element up to Cm from the interatomic distances actually
 * observed in the Cambridge and inorganic crystal structure databases. It is
 * used whole rather than patched over Bondi's where Bondi has an entry: the
 * two disagree by a lot on metals — Bondi's Cu is 1.40 A against Alvarez's
 * 2.38 A, because Bondi derived his metal radii from a different quantity
 * entirely — and a picture drawing Ni from one table and Fe from the other
 * would put a made-up size difference between two atoms of the same row. One
 * table for every atom is what lets sizes in the scene be compared at all.
 *
 * This is a *drawing* radius, and it is deliberately not the radius the
 * clearance readout measures with. That one travels in the scene document as
 * `contacts.radii` and must equal, to the last digit, what
 * `cavitas.guest.pose_search` used when it placed the guest, or the panel and
 * the search would disagree about the same pose; see `lib/contacts.ts`. This
 * one has the opposite requirement: it must cover every element that can
 * appear, including the ones no collision table knows, because an atom that
 * cannot be measured must still be drawn at some honest size.
 */

/** Van der Waals radius in angstrom, by element symbol. Alvarez 2013. */
export const VAN_DER_WAALS_RADII: Readonly<Record<string, number>> = {
  H: 1.2, He: 1.43,
  Li: 2.12, Be: 1.98, B: 1.91, C: 1.77, N: 1.66, O: 1.5, F: 1.46, Ne: 1.58,
  Na: 2.5, Mg: 2.51, Al: 2.25, Si: 2.19, P: 1.9, S: 1.89, Cl: 1.82, Ar: 1.83,
  K: 2.73, Ca: 2.62,
  Sc: 2.58, Ti: 2.46, V: 2.42, Cr: 2.45, Mn: 2.45, Fe: 2.44, Co: 2.4, Ni: 2.4, Cu: 2.38, Zn: 2.39,
  Ga: 2.32, Ge: 2.29, As: 1.88, Se: 1.82, Br: 1.86, Kr: 2.25,
  Rb: 3.21, Sr: 2.84,
  Y: 2.75, Zr: 2.52, Nb: 2.56, Mo: 2.45, Tc: 2.44, Ru: 2.46, Rh: 2.44, Pd: 2.15, Ag: 2.53, Cd: 2.49,
  In: 2.43, Sn: 2.42, Sb: 2.47, Te: 1.99, I: 2.04, Xe: 2.06,
  Cs: 3.48, Ba: 3.03,
  La: 2.98, Ce: 2.88, Pr: 2.92, Nd: 2.95, Sm: 2.9, Eu: 2.87, Gd: 2.83, Tb: 2.79, Dy: 2.87,
  Ho: 2.81, Er: 2.83, Tm: 2.79, Yb: 2.8, Lu: 2.74,
  Hf: 2.63, Ta: 2.53, W: 2.57, Re: 2.49, Os: 2.48, Ir: 2.41, Pt: 2.29, Au: 2.32, Hg: 2.45,
  Tl: 2.47, Pb: 2.6, Bi: 2.54, Po: 2.93, At: 2.88, Rn: 2.71,
  Fr: 3.02, Ra: 2.84,
  Ac: 2.47, Th: 2.4, Pa: 2.43, U: 2.41, Np: 2.43, Pu: 2.43, Am: 2.44, Cm: 2.45,
};

/**
 * What an element with no tabulated radius is drawn at, in angstrom.
 *
 * Alvarez stops at Cm, and has no entry for Pm, which has no stable isotope and
 * so appears in no crystal structure to measure. Nothing else is missing. A
 * structure containing one of those is drawn rather than refused — the scene is
 * a readout, and losing it entirely over one atom is the larger failure — and
 * 2.0 A is small enough that such an atom cannot dominate the picture.
 */
export const UNTABULATED_RADIUS = 2.0;

/** A dummy atom's symbol and drawn radius in angstrom (`cavitas/radii.py`): a site with no element, such as TIP4P water's massless `MW`, drawn as a small point. */
export const DUMMY_SYMBOL = "X";
export const DUMMY_RADIUS = 0.3;

/** The radius one element is drawn at when atoms are drawn whole, in angstrom. */
export function elementRadius(symbol: string): number {
  if (properCase(symbol) === DUMMY_SYMBOL) return DUMMY_RADIUS;
  return VAN_DER_WAALS_RADII[properCase(symbol)] ?? UNTABULATED_RADIUS;
}

/**
 * Covalent radius in angstrom, by element symbol. Cordero 2008.
 *
 * Cordero et al., *Covalent radii revisited*, Dalton Trans. (2008) 2832-2838,
 * DOI 10.1039/B801115J, in the values ASE distributes -- 96 elements, one more
 * than the van der Waals table, because promethium has a covalent radius
 * derived from its neighbours and no measured van der Waals one.
 *
 * Imported rather than transcribed, from the file `cavitas.bonding` already
 * reads. That import is the only thing making "the two cannot drift" true
 * rather than merely tested for.
 */
export const COVALENT_RADII: Readonly<Record<string, number>> = cordero.radii;

/**
 * What an element with no tabulated covalent radius is drawn at, in angstrom.
 *
 * Cordero reaches curium with no gaps below it, so this is for the elements
 * past the end of the table rather than for holes inside it. It is well under
 * the smallest metal there, because an atom nobody has measured must not come
 * out as the largest thing in the picture.
 */
export const UNTABULATED_COVALENT_RADIUS = 1.6;

/** The radius one element is drawn at when atoms are drawn bonded, in angstrom. */
export function covalentRadius(symbol: string): number {
  if (properCase(symbol) === DUMMY_SYMBOL) return DUMMY_RADIUS;
  return COVALENT_RADII[properCase(symbol)] ?? UNTABULATED_COVALENT_RADIUS;
}

/**
 * A symbol as the tables spell it.
 *
 * An element read back out of a coordinate file may arrive in any case at all,
 * and a missed match is a silently wrong-sized atom rather than an error.
 */
function properCase(symbol: string): string {
  return symbol.charAt(0).toUpperCase() + symbol.slice(1).toLowerCase();
}
