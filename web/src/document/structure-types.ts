import type { Block as VolumeBlock } from "./codec";

export type Vec3 = [number, number, number];
/**
 * Where each site stands, by index: a list of points is one. One read off a
 * column of `x y z` at `3 × site` makes each point at the call, to be read and
 * let go, and hands the column itself over as `column`.
 */
export interface SitePoints {
  readonly length: number;
  at(site: number): Vec3 | undefined;
  readonly column?: Floats;
}

/**
 * A float column as Python sent it: `Float32Array` for display (`f32`, every large scene's sites and bonds), kept as
 * it came rather than widened, since every reader works in numbers and a widened copy only doubled the bytes;
 * `Float64Array` where Python wrote it exact.
 */
export type Floats = Float32Array | Float64Array;
/** Points handed over one at a time, each only for the length of the call: a list of points is one. */
export interface PointSet {
  forEach(visit: (point: Vec3) => void): void;
}
export type Mat3 = [Vec3, Vec3, Vec3];
export type CellIndex = [number, number, number];

export type RepeatMode = "both" | "positive" | "negative";
export type AxisName = "a" | "b" | "c";

export interface AxisRepeat {
  count: number;
  mode: RepeatMode;
}

export interface Repeat {
  a: AxisRepeat;
  b: AxisRepeat;
  c: AxisRepeat;
}

export interface LatticeDocument {
  matrix: Mat3;
  inverse: Mat3;
  lengths: Vec3;
  angles: Vec3;
  volume: number;
}

export interface SiteDocument {
  symbol: string;
  cartesian: Vec3;
  fractional: Vec3;
}

/**
 * Every site of a large scene as columns rather than records: `symbolOf[i]`
 * indexes `symbols`, and `cartesian` and `fractional` hold three values a site.
 * Read through `sitesOf` (`document/sites.ts`), never directly.
 */
export interface SiteTable {
  readonly count: number;
  readonly symbols: readonly string[];
  readonly symbolOf: Uint8Array | Uint16Array | Uint32Array;
  readonly cartesian: Floats;
  readonly fractional: Floats;
}

/** One perceived bond and its presentation-only stretch measurement. */
export interface BondDocument {
  start: number;
  end: number;
  length: number;
  strain: number;
  /** 1 single, 2 double, 3 triple, 4 aromatic/delocalized. Absent means 1. */
  order?: 1 | 2 | 3 | 4;
}

/**
 * The bonds inside one cell of a large scene as columns: `ends` holds two site
 * indices a bond, `order` is 0 where the record had none. Read through
 * `bondsOf` (`document/bonds.ts`), never directly.
 */
export interface BondTable {
  readonly count: number;
  readonly ends: Uint32Array;
  readonly length: Floats;
  readonly strain: Floats;
  readonly order: Uint8Array;
}

export interface CrossBondDocument extends BondDocument {
  image: CellIndex;
}

/** The bonds needing a cell hop as columns, as `BondTable` with `image` (three a bond). Read through `bondsOf`. */
export interface CrossBondTable extends BondTable {
  readonly image: Int32Array;
}

/**
 * One pair the bonding rule turned down, and the cutoff it was measured by.
 *
 * `length` reached `cutoff` and did not clear it. A picture that draws only
 * bonds cannot say that: a metal-oxygen pair 11 mA past its cutoff looks
 * exactly like two atoms that were never near each other. `image` is the hop
 * to the second atom's drawn cell, and is absent when both stand in one.
 */
export interface DeclinedDocument {
  start: number;
  end: number;
  length: number;
  cutoff: number;
  image?: CellIndex;
}

export interface BondingDocument {
  schema: number;
  radii: string;
  scale: number;
  offset: number;
  min_length: number;
  metal_metal: boolean;
  pairs: Record<string, number>;
  sha256: string;
  description: string;
  strainReference: string;
}

/**
 * The cavity search these markers came out of.
 *
 * `probeRadius` is the free radius a clearance maximum had to reach to be
 * reported at all, in angstrom, and it is the floor the panel's own size filter
 * may not go below: nothing under it was ever refined, so no slider can bring
 * it back. Above it the filter is exact rather than approximate — the size gate
 * runs before the separation merge and the merge takes candidates largest
 * first, so hiding the small ones cannot change which of the large ones the
 * search accepted.
 *
 * Null when the scene was handed a bare list of cavities rather than an
 * analysis, and absent in a document written before this field existed. Either
 * way the panel says the floor is not recorded instead of assuming one.
 */
export interface SearchDocument {
  probeRadius: number;
  /** Whether that floor was the package's guard rather than a claim about a guest. */
  everyMaximum: boolean;
  minSeparation: number;
  guest: string | null;
  topK: number | null;
  backend: string;
  /** `low`, `medium` (a clearance grid) or `exact`; absent from a scene written before it existed, which was exact. */
  accuracy?: "low" | "medium" | "exact";
  sha256: string;
}

/**
 * One rung of the tolerance ladder: a grouping of the cavities, and the labels
 * it writes.
 *
 * Which cavities are one symmetry family is a tolerance in angstrom handed to
 * the space-group determination, and it decides every label in the list — `A1
 * A2 B1 …` at one value and `A1 B1 C1 …` at another, for the same cavities in
 * the same places. No default can answer it, because it is a property of the
 * material: a cell relaxed with guests in it is often read as P1 until the
 * tolerance is a third of an angstrom.
 *
 * It is shipped as a ladder rather than asked for because the tolerance changes
 * nothing about the search. The cavities, their radii and their positions are
 * the same on every rung; only the partition over them moves, so Python can
 * compute every rung for about five milliseconds each while it is building the
 * scene, and the panel moves along a table instead of starting a search. A
 * saved page can do it too, which is the other half of the reason.
 */
export interface GroupingRung {
  /** The tolerance in Å this grouping was taken at. */
  symprec: number;
  /** Cavity indices, one list per family, in the order the families are named. */
  families: number[][];
  /** The label each cavity carries at this rung, by cavity index. */
  labels: string[];
}

export interface GroupingDocument {
  rungs: GroupingRung[];
  /** The rung the document's own labels were written at. */
  index: number;
}

export interface CopyDocument {
  sites: number[];
  image: CellIndex;
}

export interface CavityDocument {
  index: number;
  label: string;
  group: string;
  family: number;
  sizeGroup: number;
  radius: number;
  diameter: number;
  fractional: Vec3;
  cartesian: Vec3;
  planeOffset: Vec3;
  boundaryImages: CellIndex[];
  color: string;
  occupied: boolean;
  /** Which cavity this sphere is a maximum of; spheres of one cavity share it (`cavitas/cavity/regions.py`). */
  cavity?: number;
  /** Whether this is its cavity's largest sphere, the one sphere mode draws. Absent on older scenes: every sphere leads. */
  lead?: boolean;
  /** The pore's ID, shared by copies related by a lattice translation; its badge text. Absent: the label. */
  tag?: string;
  /** A badge point (Cartesian Å) for each piece of the cavity's region inside the cell; region mode names each one. */
  segments?: Vec3[];
  /** Each piece's footprint, beside `segments`: the coarse blocks it fills and how far one reaches (Å). */
  segmentAreas?: { radius: number; points: Vec3[] }[];
  /** On a frame of a followed run: the cavities it came from on the frame nearer the reference (its parent, or every parent of a merge). */
  source?: string[];
}

/** One cavity as the space it owns, the triangles of its outline in the stored cell; see `cavitas/studio/document_regions.py`. */
export interface CavityRegionDocument {
  label: string;
  members: string[];
  color: string;
  volume: number;
}

/** Region numbers on a grid over the cell, row-major in `grid` (0 is no region, `r` is the r-th region). */
export type RegionGridDocument = VolumeBlock & { grid: [number, number, number] };

/**
 * One coordination polyhedron: a framework node read as a body rather than atoms.
 *
 * The vertices are the coordinating atoms in the same frame `sites[].cartesian`
 * is written in, so a copy in a neighbouring cell is that list plus the cell's
 * offset — exactly what a repeated atom is. The faces are the triangles of
 * their convex hull, wound so their normals point out of the solid, which is
 * what lets the client shade it without deciding for itself which way is out.
 */
export interface PolyhedronDocument {
  /** The site the polyhedron is centred on, and takes its colour from. */
  site: number;
  symbol: string;
  vertices: Vec3[];
  /**
   * Each vertex as `[site, i, j, k]`: the site it stands on and the cell hop
   * from that site's drawn position, so a played frame moves the corner with
   * its atom. Absent on a scene written before corners followed their sites.
   */
  corners?: [number, number, number, number][];
  faces: [number, number, number][];
  /**
   * Which rule chose this solid's corners, because they are not equal claims.
   *
   * `bonds` is corners the bonding rule accepted. `contacts` adds the near
   * misses it declined by a tenth or less — a cutoff is a cliff, and a metal
   * whose sixth oxygen lands a few thousandths of an angstrom outside it would
   * otherwise draw its octahedron as a wedge. `nearest` takes the nearest
   * neighbours outright and asserts nothing about bonding at all. Absent on a
   * scene written before the rule existed, where it was always `bonds`.
   */
  rule?: "bonds" | "contacts" | "nearest";
  /** How many corners came from a perceived bond. */
  bonded?: number;
  /** How many came from a contact the bonding rule turned down. */
  declined?: number;
}

/**
 * The polyhedra of a large scene as columns: solid `s` owns vertices
 * `vertexStart[s]` up to `vertexStart[s + 1]` (three values each in `vertices`,
 * four in `corners`) and faces `faceStart[s]` up to `faceStart[s + 1]` (three
 * indices into its own vertices each). An optional column is there when every
 * record had its field. Read through `polyhedraOf` (`document/polyhedra.ts`),
 * never directly.
 */
export interface PolyhedronTable {
  readonly count: number;
  readonly site: Uint32Array;
  readonly symbols: readonly string[];
  readonly symbolOf: Uint8Array | Uint16Array | Uint32Array;
  readonly vertexStart: Uint32Array;
  readonly vertices: Float64Array | Float32Array;
  readonly corners?: Int32Array;
  readonly faceStart: Uint32Array;
  readonly faces: Uint8Array | Uint16Array | Uint32Array;
  readonly rules?: readonly PolyhedronDocument["rule"][];
  readonly ruleOf?: Uint8Array | Uint16Array | Uint32Array;
  readonly bonded?: Uint8Array | Uint16Array | Uint32Array;
  readonly declined?: Uint8Array | Uint16Array | Uint32Array;
}

/**
 * Where a guest's reference pose came from.
 *
 * `insertion` is a pose a search reported, so it can be written back out as the
 * `insert_guest` call that pins it. `structure` is a guest the file already held
 * when it was read: nothing reported an orientation for it, so its zero is the
 * structure as it arrived and the call that keeps a pose moves it from there.
 */
export type GuestSource = "insertion" | "structure";

/** A rigid guest, expressed in the body frame its reference pose left it in. */
export interface GuestDocument {
  source?: GuestSource;
  label: string;
  sites: number[];
  /**
   * The atomic mass of each of those sites, for the centre a pose turns about.
   *
   * Only a sequence needs them: there the body frame is read off the frame on
   * screen rather than taken from `bodyOffsets`, and a centre of mass needs
   * weights. A scene written before they travelled has none, and the plain
   * centroid stands in.
   */
  masses?: number[];
  center: Vec3;
  angles: Vec3;
  shift: Vec3;
  bodyOffsets: Vec3[];
}

