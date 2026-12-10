import type { Vec3, CellIndex, RegionGridDocument, SceneDocument, AtomRadii } from "../types";
import type { StreamDocument } from "../state/stream-types";
import type { LoopDocument } from "../state/pass-loop";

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
  /**
   * Python's `length_scale`: CSS pixels one ångström is drawn across at the rotation centre, in place of `zoom`, so
   * the scene opens at that scale whatever the canvas and the structure (`gl/camera-math.ts` `distanceForScale`).
   */
  scale?: number;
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
   * The loop played as passes: a fade in on the first frame, a rest, one glide to the last frame, a hold, a fade out,
   * and the next pass's settings applied while faded (`state/pass-loop.ts`). Absent is the plain loop.
   */
  loop?: LoopDocument;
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

