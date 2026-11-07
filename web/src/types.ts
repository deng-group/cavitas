import type { ArrowSpec } from "./viewer/arrows";
import type { LabelRun, LabelSpec } from "./viewer/labels";
import type { AtomTextSpec } from "./viewer/atom-text";
import type { CavityTextSpec } from "./viewer/cavity-text";
import type { ArrowLegendDocument } from "./viewer/arrow-legend";
import type { LegendDocument } from "./viewer/legend/legend";
import type { StreamDocument } from "./state/stream-types";
/** The scene document produced by `cavitas.studio.document.build_scene_document`. */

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

/**
 * The camera a caller asked the scene to open at, in the panel's own numbers.
 *
 * It sits beside the style rather than inside it because it is not a setting:
 * the camera moves on every drag, and a value that is only ever read once — at
 * the moment the scene is framed — has no business in a store the whole panel
 * subscribes to. See `viewer/frame.ts` for what the three mean.
 */
export interface CameraRequest {
  angles?: Vec3;
  offset?: Vec3;
  zoom?: number;
  /** Python's `camera_view`: the direction the scene opens looking down, before any `angles`. */
  view?: "x" | "y" | "z" | "iso";
  /** Python's `camera_fit`: frame everything drawn, or only the central cell. */
  fit?: "all" | "central";
}

/**
 * What a collision margin is measured with.
 *
 * The panel shows the margin of a pose while an angle is being typed, so the
 * arithmetic happens here rather than in Python — a round trip per keystroke is
 * a wait, not a readout. These are the two things the browser cannot derive: the
 * van der Waals radius of each element present, read from the same table an
 * insertion search reads, and the factor that turns a radius sum into a
 * collision diameter. See `cavitas/studio/contacts.py`.
 */
export interface ContactDocument {
  scale: number;
  radii: Record<string, number>;
}

/**
 * One structure's coordinate sequence, as bytes rather than JSON numbers.
 *
 * A site costs about a hundred and twelve bytes written as JSON — a symbol and
 * six floats — and twelve as `Float32`. The notebook path also passes the page
 * through HTML escaping, where every JSON quote inflates sixfold inside
 * `srcdoc`; base64 survives that unchanged. So a hundred-and-twenty-five atom
 * cell fits some four thousand frames in twenty mebibytes, and the frames ride
 * in the page rather than being fetched — which is what makes playback work
 * inline in a notebook, in a saved notebook, in a written HTML file and over a
 * single forwarded port.
 *
 * `positions` decodes to `count × sites × 3` little-endian `Float32`, in the
 * same frame as `sites[].cartesian` and continuous across the sequence: the
 * step between consecutive frames was reduced through the minimum image in
 * Python, so nothing here teleports by a lattice vector.
 *
 * `present` is `count × sites` bytes and is absent in the common case, where
 * every frame holds every site. It exists for a loading series, whose rungs
 * hold different numbers of guest atoms: the site list is the union and this
 * says which of them each rung actually has.
 */
export interface FramesDocument {
  count: number;
  sites: number;
  /**
   * Base64 as Python writes it; in a packed document `{"same": "sites.cartesian"}`
   * for one frame that is the sites' cartesians in `Float32`, which
   * `decodeDocument` turns into that `Float32Array`.
   */
  positions: string | Float32Array;
  present?: string;
  /** One caption per frame, in Python's own words: "3 guests", "step 40". */
  labels: string[];
  /** One formula per frame, where the frames were a set's members; a split page's list carries them. */
  formulas?: string[];
  fps: number;
  autoplay: boolean;
  /**
   * What happens at the ends. Absent means a loop, which is the default.
   *
   * There is no control for it: the transport is Play, the playhead and the
   * rate, and a figure that wants to stop on its last frame says so in the call
   * that built it rather than in a button nobody pressed twice.
   */
  mode?: "once" | "loop" | "ping-pong";
  /**
   * Whether anything but a guest moves across the sequence.
   *
   * When it does, the cavity markers are the *reference* frame's cavities and
   * the panel says so: a cavity is never recomputed per frame and a clearance
   * is never interpolated, because a margin on screen has to name the frame
   * and the settings it was measured at.
   */
  movingFramework: boolean;
  /** The frame the scene's own cavities were found on. Absent on older scenes. */
  reference?: number;
  /** The frame the page opens on, from a frame card (`spec/panel/frame-card.md`); 0 if absent. */
  start?: number;
  /** Every frame's cavities, followed from the reference frame; see `cavity_track.py`. */
  cavityTrack?: CavityTrackDocument;
  /** One verdict per gap, so `steps.length === count - 1`. Absent on old scenes. */
  steps?: StepDocument[];
  /** The molecules bond perception found, in site indices, shipped once. */
  rigidUnits?: number[][];
  /** Per gap, the units that turned far enough to need a rotation rather than a chord. */
  rigidMoves?: RigidMoveDocument[][];
  /**
   * Where the frames come from when they do not ride in the page: `positions`
   * then holds the first frame only, and the rest are fetched as they play.
   * See `state/stream.ts` and `cavitas/studio/streams.py`.
   */
  stream?: StreamDocument;
}

/**
 * How one step between two adjacent frames was matched, and how well.
 *
 * `rung` is `identical` or `prefix` when the site list already said which atom
 * is which, `displacement` when a correspondence was inferred, and `none` when
 * none could be and the step cuts. The distinction is drawn on the track and
 * named in the panel, because an inferred correspondence is a claim and a
 * given one is not.
 */
/** One cavity on one frame of a track, under the label the track gives it. */
export interface TrackedCavityDocument {
  label: string;
  cartesian: Vec3;
  fractional: Vec3;
  radius: number;
  boundaryImages: CellIndex[];
  /** How it arrived from the frame nearer the reference. */
  event: "carried" | "split" | "merged" | "born";
  /** The labels it came from: its parent, or every parent of a merge. */
  source: string[];
  /** Its symmetry family's colour; absent from a track written before colours were the family's. */
  color?: string;
}

/** A sequence's cavities, frame by frame, and which one each guest is in. */
export interface CavityTrackDocument {
  reference: number;
  policy: { linkOverlap: number; version: number; digest: string };
  labels: string[];
  frames: TrackedCavityDocument[][];
  /** Per guest label, the tracked cavity holding its centre on each frame, or null. */
  homes: Record<string, (string | null)[]>;
  /** Per frame, each cavity's region under its tracked label, for region mode; absent on older scenes. */
  regions?: ({ grid: RegionGridDocument; labels: (string | null)[] } | null)[];
}

export interface StepDocument {
  rung: "identical" | "prefix" | "displacement" | "none";
  matched: number;
  arrived: number;
  departed: number;
  /** The largest displacement of any matched pair, which is where a wrong match hides. */
  worst: number;
  note: string;
  /** The line the panel shows, composed in Python so both copies say the same thing. */
  describe: string;
}

/** One rigid unit's turn across one step: a quaternion and the two centroids. */
export interface RigidMoveDocument {
  sites: number[];
  /** `(w, x, y, z)` with `w >= 0`, so a slerp takes the short arc. */
  quaternion: number[];
  start: number[];
  end: number[];
}

/** One member of a selection: what to call it, and why it is in the list. */
export interface SelectionRow {
  name: string;
  /**
   * The caller's own words for this member, when the identifier is not what a
   * reader recognises it by. Empty on a set that handed over none, and then the
   * row is the identifier and the formula it has always been.
   */
  title?: string;
  formula: string;
  values: Record<string, string | number | boolean>;
}

/**
 * A set of independent structures somebody was handed, and the reason they were.
 *
 * It is not a trajectory and shares nothing with one but a list index: the
 * members have different formulas, different atom counts and different
 * cavities, so each carries a whole scene document of its own. `query` is what
 * produced the set and is the caller's, because no tool can know what a
 * filter tested; everything else — which value a row leads with, the sort —
 * was worked out from the values handed over.
 */
export interface SelectionManifest {
  query: string;
  of: number | null;
  value: string | null;
  sort: string | null;
  items: SelectionRow[];
  documents: SceneDocument[];
  /**
   * Whether the members ride as frames rather than as documents of their own.
   *
   * A set whose structures correspond is carried packed — one scene and a block
   * of coordinates — so that the playhead can draw the motion between two of
   * them instead of cutting to each in turn. The rows, the query, the sort and
   * the value are the same either way; only where the coordinates live moved,
   * which is why this is a fact about storage and never a mode to branch the
   * interface on.
   *
   * The one thing that does branch on it is asking for a member: a packed page
   * has none to ask for. Every entry of `documents` is null and nothing may
   * fetch one. Test *this* rather than testing for `frames`, because a set
   * whose members are themselves sequences legitimately has both.
   */
  packed?: boolean;
}

/**
 * How one part is traced, in the ink and at the width somebody chose.
 *
 * The same four numbers the guest edge has always had, per part rather than
 * once for the scene: see `showGuestEdge` and the four settings beside it.
 * `width` is in angstrom rather than pixels, because it is a statement about
 * the structure and not about the canvas it happens to be drawn on.
 */
export interface PartEdgeDocument {
  color: string;
  width: number;
  /**
   * `true` shows through every atom in front of the part, `false` is hidden by
   * them, and `"parts"` shows through every atom except those of the edged
   * parts nearer the camera at each pixel (`gl/edge-depth.ts`).
   */
  through: boolean | "parts";
  opacity: number;
  /**
   * A silhouette shared with every other part naming it, rather than one cut
   * from this part alone. Parts in a group take one stencil bit between them,
   * so they are traced as a single shape while each keeps its own fill.
   */
  group?: string;
  /**
   * `"one"`: the edge goes round one whole drawn copy of each of the part's
   * molecules, not round every copy; absent for every copy.
   */
  copies?: "one";
}

/** Selective departures from the style a part's atoms otherwise inherit. */
export interface PartStyleDocument {
  opacity?: number;
  periodicOpacity?: number;
  fog?: number;
  atomRadii?: AtomRadii;
  atomScale?: number;
  stickRadius?: number;
  /** `#rrggbb`: every atom and stick end of the part in this one colour instead of its element's. */
  color?: string;
  /** `#rrggbb`: every polyhedron centred on the part's atoms in this colour, over the scene's `polyhedraColor`. */
  polyhedraColor?: string;
  /** `false` leaves out the polyhedra centred on the part's atoms. */
  polyhedra?: boolean;
}

/**
 * A named set of atoms and bonds, and how it departs from the rest of the scene.
 *
 * The line traced around a guest used to be a consequence of which of four draw
 * buckets an atom fell into. A part makes it a property of the scene: any set of
 * sites can be named and any named set can carry a mark. `guest` and `framework`
 * are shortcuts Python resolves before the document is written, so nothing here
 * has to know what a guest is.
 *
 * **An atom belongs to at most one part.** Python refuses the overlap rather
 * than arbitrating it, which is what lets the page key a draw group by part name
 * and never ask which of two parts wins.
 *
 * `fingerprints` is what a site *is* — its element and where it sits in the cell
 * — recorded so Python can tell, on a later run, that an index now points at a
 * different atom. The page never reads it: inside one document an index is
 * simply true, and the check belongs where the structure is.
 */
export interface PartDocument {
  name: string;
  sites: number[];
  /** Bonds the part names outright; `image` for one crossing a cell face. */
  bonds?: { start: number; end: number; image?: CellIndex }[];
  /** `(symbol, fractional xyz)` per site, for Python's own drift check. */
  fingerprints?: string[];
  /** How this part is traced, or absent when it asked not to be. */
  edge?: PartEdgeDocument | null;
  /** Only the atom/bond draw fields this part explicitly overrides. */
  style?: PartStyleDocument;
  /**
   * Paint this part over the scene rather than into it, at this position in
   * the stack.
   *
   * A stacked part keeps its place in the scene and loses its place among the
   * other stacked parts. It is still depth-tested against the structure, so a
   * wall it stands behind still hides it and the part of it that comes out past
   * that wall is the part you see; but one stacked part never occludes another
   * however the geometry lies. The paint order decides between them instead: a
   * later one lands on top of an earlier one, and wherever the earlier one
   * reaches out past it, it is still there to be seen. Where every later part is
   * outlined through, opaque and on a stencil bit of its own, a part is drawn
   * only outside their silhouettes and its own atoms hide one another by depth;
   * otherwise it writes no depth and paints in order (`bodyCut`).
   *
   * This is what turns a set of positions into layers somebody can read the
   * shape of. It is also a claim about the picture and not about the structure:
   * a stacked part is no longer where the geometry says it is on screen.
   */
  stack?: number;
}

export interface ShownWithDocument {
  /** Every distinct free radius over every scene and frame, in ångström, in order. */
  cavityRadii?: number[];
}

/**
 * What each frame's calculation said, as `cavitas/studio/properties.py` wrote
 * it: eV, eV/Å and GPa, one value per frame and `null` where a frame has none.
 */
export interface PropertiesDocument {
  count: number;
  sites: number;
  series: {
    energy?: (number | null)[];
    fmax?: (number | null)[];
    frms?: (number | null)[];
    pressure?: (number | null)[];
    /** Voigt xx, yy, zz, yz, xz, xy, in ASE's sign. */
    stress?: (number[] | null)[];
  };
  /** Where each frame stands on the abscissa, strictly increasing; frame i at i if absent. */
  x?: number[];
  xLabel?: string;
  /** dE/dx at each frame, which the curve takes as its tangents. */
  slopes?: (number | null)[];
}

/** The file a scene was read from, which the frame card names (`cavitas/studio/frame_card.py`). */
export interface SourceDocument {
  host: string;
  /** Absolute, as the caller spelled it: symlinks are kept. */
  path: string;
  /** Of the file's raw bytes. */
  sha256: string;
  /** How many frames the file holds; absent for a file read as one structure. */
  frames?: number;
}

/** How cavitas was launched when the view was built (`launch_document` in `cavitas/studio/frame_card.py`). */
export interface LaunchDocument {
  kind: "notebook" | "kernel" | "ipython" | "script" | "python";
  host: string;
  /** The notebook or script; the working directory for the other kinds. */
  path: string;
  /** The script's line that built the view. */
  line?: number;
  /** The cell (whole up to three lines, else its last line and its length), or the script's line. */
  code?: string;
}

/** The document fields only a picture reads, when it inks its marks; a live page can be handed new ones (`ViewerHandle.setMarks`). */
export type MarkFields = Partial<Pick<SceneDocument, "arrows" | "arrowLegend" | "legend" | "text" | "atomText" | "cavityText">>;

export interface SceneDocument {
  source?: SourceDocument;
  launch?: LaunchDocument;
  /** The atoms picked when the page opens, from a frame card. */
  picked?: { site: number; image: CellIndex }[];
  /** Energies, forces and stresses per frame; absent when the frames carried none. */
  properties?: PropertiesDocument;
  periodicContext?: PeriodicContext;
  /** The atoms Python anchored the lattice box on (`window={"origo": [...]}`), for the Lattice box page. */
  windowAnchor?: { sites: number[] };
  selectionIndex?: number;
  selectionCut?: string;
  /**
   * The run a member is a frame of, where the members of a set are the frames of one run whose cell changes: two
   * members of one run agree site for site, so a step between them slides its atoms and carries its cavities by name
   * across the change of cell (`spec/desktop/app.md`).
   */
  selectionRun?: string;
  version: number;
  title: string;
  lattice: LatticeDocument;
  /** Read through `sitesOf` (`document/sites.ts`). */
  sites: SiteDocument[] | SiteTable;
  mixedSites?: Record<string, { symbol: string; fraction: number }[]>;
  guestIndices: number[];
  /**
   * The bonds Python perceived inside one cell.
   *
   * Absent in a document written before version 3, and then the page falls back
   * to the bonds 3Dmol assigns from the atom positions -- which is the older
   * behaviour and not a better one.
   */
  bonds?: BondDocument[] | BondTable;
  bonding?: BondingDocument;
  /** Read through `bondsOf` (`document/bonds.ts`). */
  crossBonds: CrossBondDocument[] | CrossBondTable;
  /** The metal and metalloid sites, where a linker completed across a face stops. Absent before cavitas wrote it. */
  metalSites?: number[] | Uint32Array;
  /** Contacts the rule declined. Absent in a scene written before version 5. */
  declined?: DeclinedDocument[];
  /** How far past its cutoff `declined` was gathered, as a fraction of it. */
  declinedEnvelope?: number;
  copies: CopyDocument[];
  cavities: CavityDocument[];
  /**
   * What the scenes shown with this one hold between them — members of one
   * list, or panes of one page — so a scale read in one of them is read the
   * same in all. Absent on a scene shown alone; written by
   * `cavitas/studio/together.py`, where each fact is computed.
   */
  shownWith?: ShownWithDocument;
  search?: SearchDocument | null;
  /** Every grouping these cavities admit. Absent in a scene written before it. */
  grouping?: GroupingDocument | null;
  polyhedra?: PolyhedronDocument[] | PolyhedronTable;
  /** `false` when the scene was opened without its polyhedra, which are built when first shown; absent means built. */
  polyhedraBuilt?: false;
  /** A probability density over the cell, prepared in Python (`spec/rendering/volume-data.md`). */
  volume?: VolumeDocument;
  /** Shapes placed by hand, Python's `shapes=`; see `viewer/placed-shapes.ts`. */
  shapes?: ShapeDocument[];
  /** Each cavity as a region, for `cavityMode: "regions"`; `reason` says why there are none when there are none. */
  cavityRegions?: { grid: RegionGridDocument | null; regions: CavityRegionDocument[]; reason: string | null };
  guests: GuestDocument[];
  /**
   * Named sets of atoms and bonds, each carrying how it is drawn.
   *
   * Absent in a scene written before version 6, and then there are none — which
   * is also what an ordinary scene carries, so there is nothing to tell apart.
   */
  parts?: PartDocument[];
  /** Motion arrows a picture inks over the frame on screen; see `viewer/arrows.ts`. */
  arrows?: ArrowSpec[];
  /** False draws with no multisampling, for a picture taken in half the time; see `rendererFor`. Read when the viewer starts. */
  antialias?: false;
  /** What the marks mean, set on the picture beside them; absent when off. See `viewer/arrow-legend.ts`. */
  arrowLegend?: ArrowLegendDocument;
  /** A picture that is only a key: cavity colours, atoms, parts, marks, words. Absent when off. See `viewer/legend/legend.ts`. */
  legend?: LegendDocument;
  /** Text set beside groups of atoms on a picture, Python's `text=`; see `viewer/labels.ts`. */
  text?: LabelSpec[];
  /** Text printed on atoms, Python's `atom_text=`; see `viewer/atom-text.ts`. */
  atomText?: AtomTextSpec[];
  /** Text printed on cavity markers, Python's `cavity_text=`; see `viewer/cavity-text.ts`. */
  cavityText?: CavityTextSpec[];
  /** One structure's coordinate frames, when the scene is a sequence. */
  frames?: FramesDocument;
  contacts?: ContactDocument;
  repeat: Repeat;
  style: Partial<Settings>;
  camera?: CameraRequest;
  /** Python's `cavity_overrides`: by family ("A") or cavity ("A1") label at the document's tolerance. */
  cavityOverrides?: Record<string, CavityOverride>;
  /** Python's `poses`: each guest's pose, by the cavity label it sits in at the document's tolerance. */
  poses?: Record<string, Partial<Pose>>;
}

/**
 * Shared across a compatible frame run; arrays use this document's site order.
 *
 * Its per-site lists are records or, in a large scene, typed columns (three a
 * site for a point): read them through `envelopeOf` (`document/context.ts`).
 */
export interface PeriodicContext {
  id: string;
  index: number;
  tracks: number[] | Uint32Array;
  fractionalLow: Vec3[] | Floats;
  fractionalHigh: Vec3[] | Floats;
  low: Vec3[] | Floats;
  high: Vec3[] | Floats;
  units: number[][];
  required: { site: number; image: CellIndex }[];
  incoming?: { mapping: number[]; turns: RigidMoveDocument[]; step: StepDocument } | null;
}

export type Projection = "perspective" | "orthographic";

/**
 * What a plain scroll over the scene does.
 *
 * A wheel and a trackpad's two fingers arrive as the same event, and the viewer
 * guesses which it is from how finely the deltas are reported. `auto` trusts
 * that guess — zoom from a wheel, pan from a surface — and the other two settle
 * it for a device that manages to look like both. A pinch always zooms, and
 * holding ctrl or command always zooms, whichever is chosen here.
 */
export type ScrollGesture = "auto" | "zoom" | "pan";

/** Whose a plain scroll over the scene is: `auto` is the page's in a notebook frame, the scene's elsewhere. */
export type PlainScroll = "auto" | "page" | "scene";

/** What Ctrl + scroll (⌘ + scroll on a Mac) does. */
export type CtrlScroll = "zoom" | "pan";

/** What Alt + scroll (⌥ + scroll on a Mac) does. */
export type AltScroll = "fog" | "off";

/**
 * What a drag turns the scene about.
 *
 * `center` turns it about the middle of what is on the canvas, so the picture
 * stays where it is however far it is turned, which is what framing a figure
 * asks for. `pointer` turns it about whatever the drag started from, so a bond
 * dragged from stays under the finger while the structure swings around it,
 * which is how one site is inspected from every side without chasing it back
 * to the middle each time.
 */
export type RotationPivot = "center" | "pointer";

/**
 * How hard the light falls across an atom, a stick and a polyhedron.
 *
 * `shaded` is 3Dmol's own lighting, kept so a figure made before this setting
 * existed still reproduces: one directional light, no ambient term, and so a
 * hard-edged crescent of pure black across the unlit half of every sphere.
 * `soft` and `matte` spread that light over the whole sphere and lift its
 * darkest point onto a floor, which takes the crescent out without taking the
 * modelling out with it. See `design-rendering.md`.
 */
export type RenderStyle = "shaded" | "soft" | "matte";

/**
 * Which table an atom is drawn at the size of, which is a claim before it is a look.
 *
 * `vdw` is the van der Waals radius -- the room an atom keeps from an atom it is
 * not joined to, and the surface the cavity search measured its voids against.
 * Drawn at it, a marker stands in exactly the room the atoms leave and the
 * picture and the reported radius are one claim. It is the only setting under
 * which the scene is a statement about space.
 *
 * `covalent` is the size an atom has while it is *joined*: two bonded atoms just
 * touch, where at their van der Waals radii they interpenetrate deeply. It says
 * nothing about room and it is how a structure is read -- at full van der Waals
 * a framework is a solid brick with the linkers, the nodes and the channels that
 * are the whole subject buried inside it. That is why it is the default, and it
 * is the only reason.
 *
 * The scale means the same under both -- the whole radius, undiminished, at 1.00
 * -- so changing table is never a change in what the number beside it means.
 */
export type AtomRadii = "vdw" | "covalent";

/** How the edge of a cavity marker is separated from the scene around it. */
export type CavityBorderMode = "rim" | "none";

/**
 * How a cavity marker is painted, which is a claim about what a void is.
 *
 * `blur` is a Gaussian in the distance from the middle of the marker's disc, so
 * it is densest where the void is deepest and has faded to nothing by the
 * silhouette. The colour has no wall anywhere -- which is the whole argument,
 * because a wall is what makes a lattice of markers read as a heap of bubbles,
 * and two of these overlapping add two faint tails rather than stacking one
 * wash on another. Its border is a hairline in its own colour at its own
 * radius, which is the only line it has.
 *
 * `acrylic` is the same disc painted evenly, with a fine grain in the colour so
 * that a large flat translucent area does not read as a hole cut in the page.
 *
 * `solid` is the even wash at full colour, drawn the old way -- it hides the
 * marker behind it, and its border is a wider sphere at a width in angstrom. It
 * is what every figure made before this setting existed was drawn with.
 */
export type CavityStyle = "blur" | "acrylic" | "solid";

/** How a step between two structures is drawn. */
export type TransitionMode = "morph" | "cut";

/** What path a playing sequence takes between its frames. */
export type PlaybackPath = "curve" | "straight";

/**
 * What the panel holds.
 *
 * Declared in `state/schema.ts` and inferred from it, so there is no second
 * description of a setting to fall out of step with the first. The doc comments
 * that used to live on this interface moved there, beside the default and the
 * validation they belong with.
 */
import type { Settings } from "./settings/schema";

export type { Settings };

/** Per-cavity departures from the shared cavity settings. */
export interface CavityOverride {
  color?: string;
  opacity?: number;
  hidden?: boolean;
}

/** A guest pose as the panel currently has it, in degrees and angstroms. */
export interface Pose {
  angles: Vec3;
  shift: Vec3;
}

/**
 * A sequence's poses, by frame index and then by guest label, holding only the
 * guests a hand has moved on that frame. Each is read against its own frame.
 */
export type FramePoses = Record<string, Record<string, Pose>>;

/** One drawn cell: which lattice image it is, where it sits, how faint it is. */
export interface Cell {
  index: CellIndex;
  offset: Vec3;
  opacity: number;
  central: boolean;
}

/** How the atoms of one element inside a model are drawn, sized from that element. */
export interface ElementStyle {
  element: string;
  style: Record<string, unknown>;
}

/** The atoms of one 3Dmol model, so an edited site can be found again in it. */
export interface ModelEntry {
  model: number;
  entries: { site: number; offset: Vec3; completion?: boolean }[];
  /** Every element the model holds, named once, in the order it was first met. */
  elements: string[];
  /** One style per element: a sphere takes its radius from the element it draws. */
  styles: ElementStyle[];
  /** Whether they stand in the cell under study, which decides how far they fade. */
  central: boolean;
  /** Whether they are a guest, which is styled and faded apart from the framework. */
  guest: boolean;
}

/** A packed block as `document/codec.ts` reads it. */
type VolumeBlock = import("./document/codec").Block;

/** One shape placed by hand (`cavitas/studio/shapes.py`): its triangles where they stand, and its label if it has one. */
export interface ShapeDocument {
  center: Vec3;
  /** Its circumradius, Å: how far a label stands clear of it. */
  radius: number;
  color: string;
  opacity: number;
  /** The words `legend={"shapes": ...}` sets beside its colour; shapes with the same label share one swatch. */
  label?: string;
  /** Present on a line: its ends as given, cartesian Å, its diameter, style, and how many rods (dashes) draw it. */
  line?: { from: Vec3; to: Vec3; width: number; style: "solid" | "dashed"; pieces: number };
  positions: VolumeBlock;
  normals: VolumeBlock;
  /** "both" on a mesh: drawn from either side, as an open sheet must be. Absent on a solid and a line: front faces only. */
  sides?: "both";
  /** A mesh's `vertex_colors`: an RGB in 0–1 a corner, blended across each triangle in place of `color`. */
  colors?: VolumeBlock;
  text?: string;
  runs?: LabelRun[];
  textSize?: number;
  textColor?: string | null;
  textMargin?: number;
  /** The border round its text: a CSS colour, or null for none; absent for the picture's ground. */
  textHalo?: string | null;
  /** How far that border reaches beyond the glyphs, CSS pixels; absent for 0.16 em. */
  textHaloWidth?: number;
  /** False: its text stands centred on the shape (a line's middle), with no search and no leader. */
  leader?: boolean;
}

/** The document's `volume` record (`cavitas/studio/volume_layer.py`): every geometry cartesian, Å, in the cell. */
export interface VolumeDocument {
  version: number;
  cell: number[][];
  /** A dot's diameter, CSS pixels. */
  dot: number;
  /** The dots' fractional coordinates in the cell, `u16` steps of 1/65535. */
  cloud: { points: VolumeBlock; count: number; source: string; of: number | null };
  peak?: number;
  integral?: number;
  grid?: number[];
  /** Each level's triangles, three corners a triangle. */
  surfaces?: { fraction: number; value: number; enclosed: number; positions: VolumeBlock; normals: VolumeBlock }[];
}
