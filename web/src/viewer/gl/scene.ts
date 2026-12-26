import { arrowMaterial, arrowMesh, freeArrowMesh } from "./arrows";
import { freeArrowTexture, freeArrows, vectorTexture } from "../vectors";
import {
  AlwaysStencilFunc,
  EqualStencilFunc,
  Object3D,
  ReplaceStencilOp,
  Vector3,
  type ShaderMaterial,
} from "three";
import type { SceneLayer } from "../../engine/scene-layers";
import type { Cell, PartEdgeDocument, SceneDocument, Settings, Vec3 } from "../../types";
import { channels } from "../../lib/color";
import { drawStyleFor, partStack, partStyle } from "../../lib/draw-style";
import { drawnGroups, groupOpacity, type DrawnGroup, type Entry } from "../drawn";
import { atomRows, bondRows, type BondRow, type Rows } from "../rows";
import type { Band } from "../fog";
import { detailFor, type Detail, type DetailGroup } from "./detail";
import { cutByPartsDepth, feedsPartsDepth } from "./edge-depth";
import { cylinderMaterial, sphereMaterial, UNLIT, type SceneUniforms } from "./imposters";
import { partsDepthPass } from "./parts-depth";
import { atomMesh, atomPoints, bondMesh, coverageRows, bondTexels, STICK_CORNERS, type Pulled } from "./instances";
import { coverageMaterial, coverageOf } from "./coverage";
import { HIDDEN_PIXELS, twin } from "./primitives";
import type { Positions } from "./positions";
import { sitesOf } from "../../document/sites";
import { bakeFarCells, farCellsMesh } from "../far-cells-mesh";
import { openingTimes, timeOpening } from "../../lib/open-timing";
import { preparationOf, preparedRows, type PreparedRows } from "./prepared-rows";
import { preparedScene, type PreparedScene } from "./prepared-scene";
import { prepareGeometry } from "./prepared-geometry";
import { packGroups } from "../packed-groups";
import { groupOwner } from "../group-owner";
import type { Travels } from "../travelling";

/**
 * The scene document, standing up as groups of instanced imposters.
 *
 * `viewer/drawn.ts` decides *what* is drawn and this decides how, which is the
 * split that makes changing renderers a bounded job: nothing about cells,
 * copies, molecules carried across a face or which pairs are bonded appears
 * below this line.
 *
 * **One mesh per draw group, however far the lattice is repeated.** A 3×3×3
 * repeat of a hundred-atom cell is 2,700 atoms in a bounded set of draw calls
 * rather than fifty-four models each with its own mesh and material. The
 * grouping is by *how* a thing is drawn — central or image, framework or guest,
 * and any named part — because opacity and the other draw uniforms are per
 * group.
 *
 * **A group's opacity is a uniform, which is what finally makes an arriving
 * guest able to fade.** Under the renderer this replaces a model drew as
 * nothing at all at any alpha below 1 — measured across five alphas, each
 * pixel-identical to the model hidden outright — so the fade had to be faked by
 * landing rather than fading. Here it is one number per group per frame.
 *
 * **Opaque groups are drawn opaque, and that is load-bearing rather than an
 * optimisation.** A stick always ends inside the two atoms it joins, and the
 * half of it inside a sphere is hidden only because the sphere wrote its own
 * surface depth first. A group pushed into the blended pass loses that and the
 * stick starts showing through the ball, so `transparent` follows the group's
 * actual opacity rather than being set once for everything.
 *
 * **The outline is the same geometry drawn twice.** Each group carries a second
 * pair of meshes, widened and flooded with the contour colour and drawn first;
 * the real solids then cover the middle of each and leave a ring. See
 * `viewer/outline.ts` for why that is the contour this viewer wants and what it
 * is not.
 */

export interface GroupLooks {
  opacity: number;
  veil: number;
  blended: boolean;
  shown: boolean;
  /** The colour a veil and the depth fog take the group towards, 0 to 1 a channel. */
  fog: [number, number, number];
}

/**
 * One group's atoms or bonds as another backend draws them (`viewer/gpu/`): the
 * mesh and its stand-in and the material whose uniforms say how, its rows in
 * the material's `instanceRows` as `gl/instances.ts` packed them. Listed in draw
 * order.
 */
export interface Batch {
  readonly kind: "atoms" | "bonds";
  readonly mesh: Object3D;
  readonly twin: Object3D;
  readonly material: ShaderMaterial;
  readonly count: number;
  /** A stacked part: drawn in its stack's order, its sticks untrimmed (`edge_through`). */
  readonly stacked: boolean;
  /** Its rows are written anew as the run plays (`restock`). */
  readonly travels?: boolean;
}

export interface DrawnScene {
  /** What to hang off the renderer's subject. */
  readonly root: Object3D;
  /** Every group's atoms and bonds, in draw order, for another backend. */
  readonly batches: readonly Batch[];
  readonly cells: Cell[];
  readonly groups: readonly DrawnGroup[];
  /** Which rows each frame draws, and how; see `gl/detail.ts`. */
  readonly detail: Detail;
  /** The groups of travelling bodies (`viewer/travelling.ts`) drawn from their entries as they now stand. */
  restock(): void;
  /** Set one group's alpha, which is how an arriving guest fades. */
  opacity(key: string, alpha: number): void;
  /** Hand every material the same scene-wide uniform, in one call. */
  uniform(name: string, value: unknown): void;
  /** Every material `uniform` reaches. */
  readonly materials: readonly ShaderMaterial[];
  /** The haze, solved for the camera about to draw. Null switches it off. */
  fog(band: Band | null, color: string, defaultLevel?: number): void;
  /** How hard the light falls and where from: two uniforms per material. */
  light(floor: number, direction: readonly [number, number, number]): void;
  /** Turn the contour on or off, in the colour and width asked for. */
  outline(enabled: boolean, color: string, width: number): void;
  /** The far cells' volume baked again with the scene layers as they are now drawn (`viewer/far-cells-mesh.ts`). */
  farLayers(document: SceneDocument, settings: Settings, layers: readonly SceneLayer[]): void;
  /**
   * How every guest is traced: whether at all, whether through what is in front
   * of it, and in what ink and width.
   *
   * Separate from `outline` because the two are different subjects that happen
   * to share a mesh — one is a contour on everything, read off the background,
   * refreshed every frame from a pixel-capped width; the other is a mark on the
   * guests alone, in a colour somebody chose, at a stated distance in angstrom.
   * Where both are asked for, the guests wear this one.
   */
  guestEdge(shown: boolean, through: boolean, color: string, width: number): void;
  /** One guest group's edge alpha, which does not follow that guest's own fade. */
  edgeOpacity(key: string, alpha: number): void;
  /**
   * Force every group into the blended pass, for a step where atoms fade.
   *
   * A site arriving or leaving ramps its own alpha, and an alpha between 0 and
   * 1 in the opaque pass is simply ignored. It is switched back off the moment
   * the step lands, because an opaque group that stays blended is a group whose
   * sticks show through its spheres.
   */
  blended(on: boolean): void;
  /**
   * How far one group is drawn towards the background colour, 0 clear to 1
   * gone into it: how an atom fades in and out (`viewer/fade.ts`). The group
   * stays opaque, in the opaque pass.
   */
  veil(key: string, amount: number): void;
  /** Draw one group or leave it out, its contour and edge with it: the atoms around a moving box at rest. */
  shown(key: string, on: boolean): void;
  /** How one group's atoms are drawn now, read off its sphere material, for a driver to count. */
  looks(key: string): GroupLooks | undefined;
  dispose(): void;
}

/**
 * Where the contour sits in the draw order: after every solid in the scene.
 *
 * Every group's solids are at zero, so one number puts all the contours behind
 * all the atoms rather than only behind their own group's.
 */
const OUTLINE_ORDER = 1;

/**
 * Where a guest lays down the mark its edge is cut from.
 *
 * After the solids and before the edge, and a pass of its own rather than a
 * stencil write hung off the solids. The solids can do it -- they cover the
 * same pixels, and with `Replace` on both the depth-pass and the depth-fail
 * path they mark whether or not they are occluded -- but then the mark depends
 * on how the solids happen to be drawn: which pass they sort into once a guest
 * is faded, and what their depth policy is. Both are things somebody will
 * reasonably change one day, and the failure they would cause is quiet and odd
 * to read: a buried molecule traced atom by atom instead of as one shape.
 * Turning the depth test off in a pass that does nothing else makes the mark
 * depend on nothing but where the guest is.
 *
 * It paints nothing. `colorWrite` is off and no depth is written, so the only
 * trace it leaves is one bit per covered pixel.
 */
const GUEST_MARK_ORDER = 2;

/**
 * Where a guest's own edge sits: after its mark, and before everything else.
 *
 * It has to follow the solids it traces, because under `through` it is drawn
 * with the depth test off and composites over whatever is already there. It
 * stays well below the hulls and the cell frame at `OTHER_LAYERS`, and below
 * the markers, because it writes no depth and so has nothing to take from them.
 */
const GUEST_EDGE_ORDER = 3;

/**
 * Where the stacked parts begin, and how much room each one takes.
 *
 * Above every order the scene uses for itself, so a layer lands over the
 * structure rather than among it, and spaced so a layer's own contour, mark and
 * edge stay with the layer they belong to instead of with the layer above.
 */
const STACK_ORDER = 100;
const STACK_STRIDE = 8;

/**
 * Where every stacked layer's mark is written, before any of them is drawn.
 *
 * A layer's ink is cut by the layers above it as well as by itself, and a
 * stencil can only cut against what is already in the buffer, so the whole
 * stack's coverage has to be recorded before the first layer's edge is drawn.
 * A mark writes no colour and no depth and ignores the depth test, so moving it
 * earlier costs nothing and changes nothing else.
 */
const STACK_MARKS = STACK_ORDER - 1;

/** Within one stacked layer: its sticks, then its atoms over them, then its ink. */
const STACK_BONDS = 0;
const STACK_ATOMS = 1;
const STACK_INK = 4;

/** One group's four materials: the solids, and the contour drawn over them. */
interface GroupMaterials {
  /** The group's bricks, told its opacity so only a group at full strength hides what is behind it. */
  bricked: DetailGroup;
  solid: ShaderMaterial[];
  /** Its atoms and sticks, which a stacked layer draws by depth among themselves once every later layer is marked. */
  body: ShaderMaterial[];
  /** The solid sticks, which leave out what their atoms bury only while the atoms can bury it. */
  sticks: ShaderMaterial[];
  /**
   * The second, widened copy — the scene contour, and a guest's own edge.
   *
   * One pair of meshes and not two, because the two are the same drawing under
   * different uniforms and a guest never wears both: with an edge on, the
   * contour is held back on the guests and said to be, which is cheaper than a
   * third mesh per group and is also the only arrangement in which the two
   * cannot be drawn over one another.
   */
  outline: ShaderMaterial[];
  /** The stencil-only pass a guest's edge is cut from; empty for a framework. */
  mark: ShaderMaterial[];
  /** Whether this group is a guest's, which is what may carry an edge. */
  guest: boolean;
  /** The named part these atoms belong to, when they belong to one. */
  part?: string;
  /**
   * How this group is traced, when its part says so.
   *
   * Read off the document at build time rather than written by a caller: a part
   * carries its own ink the way a cavity carries its own colour, and there is no
   * control for it to follow. A group with no part leaves this undefined and
   * falls back to the scene's guest edge.
   */
  spec?: PartEdgeDocument;
  /** Which stencil bit this group sets, so its edge is cut from its own union. */
  stencilBit: number;
  /** Which bits cut this group's edge: its own, and every layer above it. */
  cut: number;
  /**
   * Its widened silhouette in the parts depth, for a scene with an
   * `edge_through="parts"` border; empty otherwise (`gl/parts-depth.ts`).
   */
  depth: ShaderMaterial[];
  /** What this group's alpha is when nothing is fading, so it can be restored. */
  resting: number;
  /** Left out, contour and edge too (`shown`). */
  hidden?: boolean;
  /** The edge's own alpha, which deliberately does not follow `resting`. */
  edgeAlpha: number;
  /** An explicit part fog level, or undefined to follow the scene setting. */
  fogLevel?: number;
  /**
   * Which stacked layer this group is, or undefined for a group in the scene.
   *
   * The edge reads it, because paint order is the only thing deciding between
   * two stacked layers and an edge that leaves the opaque pass leaves that
   * order behind.
   */
  stacked?: number;
}

/**
 * A pass that paints nothing and records where a guest is.
 *
 * The mark is the whole trick behind an edge that follows the *molecule*. An
 * outline carved per sphere draws a ring around each atom, so a CO2 comes out
 * as three overlapping circles with two stick rectangles through them -- every
 * internal join showing, and the oxygen's ring lying almost wholly inside the
 * carbon's disc. What is wanted is the outline of the shape the guest presents,
 * which is the union of all of that, and a union is not something geometry can
 * be widened into. The stencil is where it already exists: one bit per pixel
 * saying "a guest is here", and the edge is then drawn everywhere just outside
 * it.
 *
 * `depthTest` is off, and that is the part that matters. A guest deep in a pore
 * has every fragment behind the framework, and a mark that only survived where
 * the guest was visible would leave exactly the buried molecules -- the ones
 * this feature exists for -- traced atom by atom instead of as one shape. With
 * the test off there is no such case to reason about.
 *
 * Fragments the imposter discards -- the corners of every quad, which is most
 * of it -- never reach the stencil, so what is recorded is the true silhouette
 * and not the boxes the spheres were drawn in.
 */
function markMaterial(material: ShaderMaterial, mark: number): ShaderMaterial {
  material.colorWrite = false;
  material.depthTest = false;
  material.depthWrite = false;
  material.transparent = false;
  material.stencilWrite = true;
  material.stencilRef = mark;
  material.stencilFunc = AlwaysStencilFunc;
  material.stencilFail = ReplaceStencilOp;
  material.stencilZFail = ReplaceStencilOp;
  material.stencilZPass = ReplaceStencilOp;
  // The write is masked to this set's own bit, which is what makes the buffer a
  // record of every set covering a pixel rather than of the last one to reach
  // it. `Replace` under a mask touches the masked bits and leaves the rest, so
  // two sets overlapping on screen each come away with their own coverage
  // recorded and neither erases the other's.
  material.stencilWriteMask = mark;
  return material;
}

/**
 * The bit the guests set in the stencil where they cover a pixel.
 *
 * One bit was enough while the guests were the only thing that could be traced.
 * Now that any named part can be, each traced set gets **a bit of its own** and
 * a pixel carries every set that covers it.
 *
 * **It has to be a bit and not a number, and the difference is visible.** An
 * ordinal -- the guests 1, the first part 2, the next 3 -- lets a pixel record
 * only the last set that covered it, and a set's edge is drawn wherever the
 * pixel does not hold its own value. Where two traced parts interpenetrate,
 * every pixel of the overlap holds one of the two, so the other reads the whole
 * overlap as "not mine" and floods it: two atoms marked separately come out with
 * the lens between them filled in solid rather than outlined. A bit per set
 * makes the overlap hold both, and each edge is then cut by its own coverage
 * exactly as it is everywhere else.
 *
 * The cost is the count. A byte is eight sets -- the guests and seven
 * silhouettes -- where an ordinal would have been two hundred and fifty-five.
 * Past the seventh a silhouette shares a bit with an earlier one, which is only
 * visible where those two overlap on screen, and is the same picture the ordinal
 * would have given. A set here is a silhouette and not a part: parts whose edge
 * names the same group are one set and spend one bit between them.
 */
const GUEST_MARK = 0b0000_0001;

/** The bits left for the parts, the guests having taken the first. */
const PART_MARKS = [
  0b0000_0010,
  0b0000_0100,
  0b0000_1000,
  0b0001_0000,
  0b0010_0000,
  0b0100_0000,
  0b1000_0000,
];

/**
 * Which stencil bit each traced part reads and writes, by part name.
 *
 * One bit per traced *silhouette*, handed out in the order the document lists
 * them so the same scene always marks the same sets the same way. A part is its
 * own silhouette unless its edge names a group, in which case every part in that
 * group shares one bit and they are traced as one shape -- one line around the
 * union rather than one around each, while each keeps its own fill.
 *
 * Past the seventh the bits are reused from the start, which costs a shared
 * silhouette between two sets that overlap on screen and costs nothing at all
 * otherwise. A group is what a caller with more sets than bits reaches for,
 * since a group of any size still spends one.
 */
export function silhouetteMarks(
  parts: SceneDocument["parts"],
): Map<string, { mark: number; spec: PartEdgeDocument }> {
  const marks = new Map<string, number>();
  const traced = new Map<string, { mark: number; spec: PartEdgeDocument }>();
  for (const part of parts ?? []) {
    if (!part.edge) continue;
    const silhouette = part.edge.group ?? part.name;
    let mark = marks.get(silhouette);
    if (mark === undefined) {
      mark = PART_MARKS[marks.size % PART_MARKS.length];
      marks.set(silhouette, mark);
    }
    traced.set(part.name, { mark, spec: part.edge });
  }
  return traced;
}

/**
 * Whether a second copy is blended, which is the same as which pass it lands in.
 *
 * Every transparent object is drawn after every opaque one, whatever render
 * order either was given: the two are separate lists and the order only sorts
 * within a list. So a stacked layer's edge that goes translucent merely for
 * carrying ink comes out over the layers painted after it -- the first pose's
 * white line lying across the last pose's atoms, which is the one thing the
 * stack exists to prevent. An opaque edge on a stacked layer therefore stays in
 * the opaque pass, where its order still decides. Its depth test is untouched,
 * so under `through` it crosses the framework exactly as before; it is only the
 * layers above it that now cover it.
 */
export function edgeBlends(group: {
  drawn: boolean;
  alpha: number;
  stacked: boolean;
  resting: number;
  forced: boolean;
}): boolean {
  const ink = group.drawn && (!group.stacked || group.alpha < 1);
  return ink || group.resting < 1 || group.forced;
}

/**
 * The stencil each traced part's edge is cut by: its own body, and the bodies
 * of the layers painted after it.
 *
 * Paint order alone settles a stack only where the later layer is *drawn*. A
 * layer's fill is depth-tested against the structure, so a pose buried behind a
 * framework atom paints nothing there -- while its edge, drawn through, paints
 * regardless. Where two poses are both buried, neither fill lands and both
 * edges do, so the earlier pose's line is left lying across the later pose's
 * body with nothing to cover it. That is the one case paint order cannot reach,
 * and it is the common one: a guest in a pore is behind something almost
 * everywhere.
 *
 * The mark records a layer's true silhouette with the depth test off, so it
 * knows where the buried body is even though nothing was painted there. Cutting
 * a layer's edge by the union of the marks above it therefore hides that edge
 * exactly where a later pose stands, buried or not, and leaves the rest of it --
 * including the part that crosses the framework, which is what the edge is
 * drawn through for.
 *
 * A part that is not a stacked layer is cut by its own bit alone, as before: two
 * molecules that are not a sequence do not occlude one another's ink.
 */
/**
 * Whether a group is traced at all: it has ink, and it is actually drawn.
 *
 * A part's edge belongs to the part, and a part is drawn several times over --
 * once in the cell under study, again in every lattice repeat, again in the
 * periodic context that completes a face. Those copies have their own strength,
 * and a trace layer sets its copies to nothing, because a pose repeated at every
 * face is a picture of the cell rather than of the motion. The fill obeyed that
 * and the edge did not, so each layer left a ring of ink standing at the faces
 * around a body that was never painted -- a lone outlined atom beside the
 * framework, belonging to no pose the reader can see.
 *
 * An edge does not outlive its body: a group drawn at nothing is traced at
 * nothing. Anything with strength left keeps its edge at full ink, so a faded
 * periodic guest is still outlined as firmly as it always was.
 */
export function edgeShows(group: { inked: boolean; resting: number }): boolean {
  return group.inked && group.resting > 0;
}

export function edgeCuts(
  parts: readonly { name: string; mark: number; stack?: number }[],
): Map<string, number> {
  const cuts = new Map<string, number>();
  for (const part of parts) {
    let cut = part.mark;
    if (part.stack !== undefined) {
      for (const other of parts) {
        if (other.stack !== undefined && other.stack > part.stack) cut |= other.mark;
      }
    }
    cuts.set(part.name, cut);
  }
  return cuts;
}

/**
 * Whether a stacked layer's body may write depth, and the stencil bits it is cut by: every later layer that is drawn.
 *
 * Depth lets a layer's own atoms hide one another, and it is safe only where no later layer can be hidden by it, which
 * the cut makes so: the layer is drawn only where no later layer is marked. A later layer drawn at nothing covers
 * nothing. One with no mark in the stencil, a bit shared with this layer (a merged trace), or a body that lets what is
 * under it show (a faded layer) cannot be cut around, and the layer then paints in order with no depth.
 */
export function bodyCut(
  layer: { stack: number; bit: number },
  layers: readonly { stack: number; bit: number; marked: boolean; opacity: number }[],
): { depth: boolean; cut: number } {
  const later = layers.filter((other) => other.stack > layer.stack && other.opacity > 0);
  const depth = later.every((other) => other.marked && (other.bit & layer.bit) === 0 && other.opacity >= 1);
  return { depth, cut: depth ? later.reduce((bits, other) => bits | other.bit, 0) : 0 };
}

function widest(rows: Rows<{ radius: number }>): number {
  const prepared = preparationOf(rows);
  if (prepared.widest !== undefined) return prepared.widest;
  let most = 0;
  rows.forEach((row) => {
    if (row.radius > most) most = row.radius;
  });
  return (prepared.widest = most);
}

const snapshots = new WeakMap<DrawnScene, () => PreparedScene>();
/** The exact builder's output, reduced to transferable columns after its CPU work has finished. */
export function prepareScene(scene: DrawnScene): PreparedScene { return snapshots.get(scene)!(); }

/** The bonds' columns are made here where no draw has asked for them yet: whoever is handed them has no rows to make them from. */
function stickSnapshot(rows: Rows<BondRow>): PreparedRows {
  bondTexels(rows);
  return rowSnapshot(rows);
}

function rowSnapshot(rows: Rows<unknown>): PreparedRows {
  const { length, texels, sectors, widest, footprint, coverage, detail } = preparationOf(rows);
  return { length, texels, sectors, widest, footprint, coverage: coverage && { ...coverage, list: coverageRows(rows as Rows<import("../rows").AtomRow>) }, ...(detail ? { detail: {
    brickOf: detail.brickOf, start: detail.start, perBrick: detail.perBrick, site: detail.site, radius: detail.radius, alpha: detail.alpha,
  } } : {}) };
}

export function buildScene(
  document: SceneDocument,
  settings: Settings,
  positions: Positions,
  shared: Partial<SceneUniforms> = {},
  tiles?: Int32Array,
  frames?: Iterable<readonly Vec3[]>,
  drawnBy: () => { groups: DrawnGroup[]; cells: Cell[] } = () => drawnGroups(document, settings, frames),
  prepared?: ReturnType<typeof preparedScene>,
  travels?: Travels | null,
): DrawnScene {
  const building = performance.now();
  const { groups: standing, cells } = prepared ? { groups: prepared.groups, cells: prepared.data.cells } : timeOpening(document, "groups", drawnBy);
  const groups = travels ? [...standing, ...travels.groups] : standing;
  const refills: (() => void)[] = [];
  const rowGroups: { atoms: Rows<import("../rows").AtomRow>; sticks: Rows<import("../rows").BondRow>; sealed?: Rows<import("../rows").BondRow>; mixed: boolean }[] = [];
  // Which group draws each entry, built only when a stick first ends in another group's atom.
  let owners: Map<Entry, DrawnGroup> | undefined;
  const groupOf = (entry: Entry): DrawnGroup | undefined => {
    const known = groupOwner(standing, entry) ?? travels?.groupOf(entry);
    if (known) return known;
    if (!owners) {
      owners = new Map();
      for (const group of groups) for (const entry of group.entries) owners.set(entry, group);
    }
    return owners.get(entry);
  };

  const traced = silhouetteMarks(document.parts);
  const cuts = edgeCuts(
    [...traced].map(([name, held]) => ({
      name,
      mark: held.mark,
      stack: partStack(document, name),
    })),
  );

  const root = new Object3D();
  /** Whether any part asked for `edge_through="parts"`; without one the scene is drawn exactly as before. */
  const byParts = [...traced.values()].some((held) => held.spec.through === "parts");
  const partsDepth = byParts ? partsDepthPass() : null;
  if (partsDepth) root.add(partsDepth.hook);
  const everyMaterial: ShaderMaterial[] = [];
  const batches: Batch[] = [];
  const byGroup = new Map<string, GroupMaterials>();
  let forced = false;
  /** A group at no opacity is not drawn: a sphere nobody sees costs what a seen one does, and its depth would hide what blends behind it. */
  function showSolids(own: GroupMaterials): void {
    for (const material of own.solid) material.visible = !own.hidden && own.resting > 0;
  }
  /** What of a stick is inside its atoms is never drawn, translucent or not (`cylinderMaterial`); a stacked part keeps its whole quad. */
  function trims(own: GroupMaterials): void {
    for (const material of own.sticks) material.uniforms.trim.value = own.stacked === undefined ? 1 : 0;
  }
  const meshes: Pulled[] = [];

  const detail = detailFor(
    sitesOf(document).coordinates(),
    positions,
    root,
    tiles,
    prepared?.data.geometry,
  );

  const base: Partial<SceneUniforms> = {
    positionsBefore: positions.before,
    positionsFrom: positions.from,
    positionsTo: positions.to,
    positionsAfter: positions.after,
    positionsShape: positions.shape,
    ...shared,
  };

  // One vector texture for every group's arrows, read by site.
  const arrowVectors = document.vectors && !document.vectors.origins ? vectorTexture(document.vectors, sitesOf(document).length) : null;
  // Arrows at points of their own stand once, apart from any atom group.
  if (document.vectors?.origins) {
    const material = arrowMaterial({ ...base, groupOpacity: 1 }, freeArrowTexture(document.vectors), true);
    const arrows = freeArrowMesh(freeArrows(document.vectors), material);
    root.add(arrows);
    meshes.push(arrows);
    everyMaterial.push(material);
  }
  for (const [groupIndex, group] of groups.entries()) {
    const readyRows = group.travels ? undefined : prepared?.data.rows[groupIndex];
    const alpha = groupOpacity(settings, document, group);
    const style = drawStyleFor(settings, document, group);
    const ownPartStyle = partStyle(document, group.part);
    // Opaque groups stay in the opaque pass so a stick inside an atom is hidden
    // by the atom. Only a group that is actually translucent is blended.
    const policy = { transparent: alpha < 1, depthWrite: true, depthTest: true };
    // A stacked part keeps its place in the scene and loses its place among the
    // other stacked parts.
    //
    // The depth **test** stays on, so the structure still occludes it: a layer
    // behind a wall is behind that wall, and the part of it that comes out past
    // the wall is the part you see. The depth **write** is off, so one layer
    // never occludes another however the geometry happens to lie, and the paint
    // order decides between them instead -- a later position always lands on top
    // of an earlier one, and wherever the earlier one reaches out past it, it is
    // still there to be seen. That is the overlay, and it is the whole reason
    // several positions of one molecule read as a sequence rather than as one
    // interpenetrating solid.
    const stacked = partStack(document, group.part);
    const layer = stacked === undefined ? 0 : STACK_ORDER + stacked * STACK_STRIDE;
    if (stacked !== undefined) policy.depthWrite = false;
    const named = group.part && !group.untraced ? traced.get(group.part) : undefined;
    // Whether this group could ever be traced -- a guest, or a part that asked
    // for an edge. The meshes below are built on it, because whether the guests
    // are traced is a setting that moves under the pointer and a mesh is not
    // something to build then.
    const markable = group.guest || named !== undefined;
    const own: GroupMaterials = {
      // A stacked layer writes no depth, so it hides nothing behind it.
      bricked: detail.group(alpha, stacked === undefined),
      solid: [],
      body: [],
      sticks: [],
      outline: [],
      mark: [],
      guest: group.guest,
      part: group.part,
      spec: named?.spec,
      // A part's own bit where it has one, the guests' shared bit otherwise.
      // A group that is neither never writes and never reads.
      stencilBit: named?.mark ?? GUEST_MARK,
      // What hides this edge: its own body, and every layer painted over it.
      cut: (named && group.part ? cuts.get(group.part) : undefined) ?? named?.mark ?? GUEST_MARK,
      depth: [],
      resting: alpha,
      edgeAlpha: 1,
      fogLevel: ownPartStyle?.fog,
      stacked,
    };

    const atoms = readyRows ? preparedRows<import("../rows").AtomRow>(readyRows.atoms) : atomRows(group, document, settings);
    let mixed = readyRows?.mixed ?? false;
    if (!readyRows && document.mixedSites) atoms.forEach((atom) => (mixed ||= atom.sectors !== undefined));
    const sticks = readyRows ? preparedRows<import("../rows").BondRow>(readyRows.sticks) : bondRows(group, document, settings, false, groupOf);
    const captured = { atoms, sticks, mixed } as (typeof rowGroups)[number];
    const renewed: { mesh: Pulled; make: (rows: typeof captured) => Pulled }[] = [];
    /** A mesh of the group's rows, made again from its rows as they then stand where its bodies travel (`restock`). */
    const pull = <Made extends Pulled>(make: (rows: typeof captured) => Made): Made => {
      const mesh = make(captured);
      if (group.travels) renewed.push({ mesh, make });
      return mesh;
    };
    rowGroups.push(captured);
    const { bricked } = own;
    const atomMeshes: Pulled[] = [];

    const groupBase = { ...base, fogLevel: style.fog, stickRadius: style.stick, hideStickBelow: HIDDEN_PIXELS, hideAtomBelow: HIDDEN_PIXELS };
    const sphere = sphereMaterial({ ...groupBase, groupOpacity: alpha }, policy, false, mixed);
    own.solid.push(sphere);
    own.body.push(sphere);
    const drawnAtoms = pull((rows) => atomMesh(rows.atoms, sphere));
    // Its own sticks are drawn before it, and depth-tested against it only where `bodyCut` lets the layer write depth,
    // which is what writing no depth costs and all that it costs.
    if (stacked !== undefined) drawnAtoms.renderOrder = layer + STACK_ATOMS;
    root.add(drawnAtoms);
    meshes.push(drawnAtoms);
    atomMeshes.push(drawnAtoms);
    if (arrowVectors) {
      const arrowing = arrowMaterial({ ...groupBase, groupOpacity: alpha }, arrowVectors);
      // With the group's other materials, so the frame's positions, fog and opacity reach it as they reach the atoms.
      own.solid.push(arrowing);
      const arrows = arrowMesh(drawnAtoms, arrowing);
      arrows.userData.copies = !group.central;
      root.add(arrows);
      meshes.push(arrows);
    }
    const pointed = sphereMaterial({ ...groupBase, groupOpacity: alpha }, policy, true, mixed);
    own.solid.push(pointed);
    own.body.push(pointed);
    const pointAtoms = pull((rows) => atomPoints(rows.atoms, pointed));
    const atomBatch: Batch = { kind: "atoms", mesh: drawnAtoms, twin: pointAtoms, material: sphere, count: atoms.length, stacked: stacked !== undefined, travels: group.travels };
    batches.push(atomBatch);
    drawnAtoms.userData.batch = atomBatch;
    pointAtoms.userData.batchOfTwin = atomBatch;
    // Periodic copies: WebGPU draws a translucent copy group as one layer at its opacity (`spec/rendering/webgpu.md`).
    drawnAtoms.userData.copies = pointAtoms.userData.copies = !group.central;
    if (!group.central) drawnAtoms.userData.lattice = document.lattice.matrix;
    pointAtoms.renderOrder = drawnAtoms.renderOrder;
    twin(drawnAtoms, pointAtoms, "points", widest(atoms));
    root.add(pointAtoms);
    meshes.push(pointAtoms);
    atomMeshes.push(pointAtoms);
    const covering = coverageMaterial({ ...groupBase, groupOpacity: alpha }, mixed);
    own.solid.push(covering);
    const covered = pull((rows) => coverageOf(rows.atoms, covering));
    covered.renderOrder = drawnAtoms.renderOrder;
    root.add(covered);
    meshes.push(covered);

    // The contour is the same atoms again, widened, flooded with one colour,
    // and drawn from its **back** faces after the solids.
    //
    // The back face is the whole trick and the front face does not work. A
    // wider sphere's *near* surface is nearer than the atom's, so it passes the
    // depth test everywhere over the atom and the structure comes out as a
    // field of flat grey blobs — drawing it first or last makes no difference,
    // because nearer is nearer. Its *far* surface is behind the atom
    // everywhere over the atom's own disc, so it fails the test there and
    // survives only in the ring standing past the silhouette, where there is
    // nothing in front of it. That is a back-face pushback outline, which is
    // what the renderer this replaces drew, arrived at here without a second
    // pass or a stencil.
    const atomOutline = sphereMaterial(
      { ...groupBase, groupOpacity: alpha, lightFloor: UNLIT, tinted: 1, grow: 0, backFace: 1 },
      policy,
    );
    atomOutline.visible = false;
    const outlinedAtoms = pull((rows) => atomMesh(rows.atoms, atomOutline));
    outlinedAtoms.userData.copies = !group.central;
    outlinedAtoms.renderOrder =
      layer + (stacked === undefined ? 0 : STACK_INK) + (markable ? GUEST_EDGE_ORDER : OUTLINE_ORDER);
    root.add(outlinedAtoms);
    meshes.push(outlinedAtoms);
    atomMeshes.push(outlinedAtoms);
    own.outline.push(atomOutline);
    // Under `edge_through="parts"`: a `"parts"` ring is cut by the parts depth,
    // and every unstacked edged part writes its widened atoms into it.
    const perPixel = named !== undefined && cutByPartsDepth({ through: named.spec.through, stacked: stacked !== undefined });
    if (partsDepth && perPixel) partsDepth.occlude(atomOutline);
    const writes = partsDepth !== null && named !== undefined && stacked === undefined;
    if (writes) {
      const depthAtoms = sphereMaterial({ ...groupBase, groupOpacity: 1 }, {});
      const written = pull((rows) => atomMesh(rows.atoms, depthAtoms));
      partsDepth.writer(written, depthAtoms);
      root.add(written);
      meshes.push(written);
      atomMeshes.push(written);
      own.depth.push(depthAtoms);
    }

    if (markable) {
      const mark = markMaterial(sphereMaterial({ ...groupBase, groupOpacity: 1 }, {}), own.stencilBit);
      mark.visible = false;
      const marked = pull((rows) => atomMesh(rows.atoms, mark));
      marked.renderOrder =
        stacked === undefined ? layer + GUEST_MARK_ORDER : STACK_MARKS;
      root.add(marked);
      meshes.push(marked);
      atomMeshes.push(marked);
      own.mark.push(mark);
    }
    if (!group.travels) bricked.atoms(atoms, atomMeshes);

    if (sticks.length) {
      const cylinder = cylinderMaterial({ ...groupBase, groupOpacity: alpha }, policy);
      const triangled = cylinderMaterial({ ...groupBase, groupOpacity: alpha }, policy, STICK_CORNERS);
      own.solid.push(cylinder, triangled);
      own.body.push(cylinder, triangled);
      own.sticks.push(cylinder, triangled);
      trims(own);
      const bonds = pull((rows) => bondMesh(rows.sticks, cylinder));
      if (stacked !== undefined) bonds.renderOrder = layer + STACK_BONDS;
      const smallBonds = pull((rows) => bondMesh(rows.sticks, triangled, STICK_CORNERS));
      const bondBatch: Batch = { kind: "bonds", mesh: bonds, twin: smallBonds, material: cylinder, count: sticks.length, stacked: stacked !== undefined, travels: group.travels };
      batches.push(bondBatch);
      bonds.userData.batch = bondBatch;
      smallBonds.userData.batchOfTwin = bondBatch;
      bonds.userData.copies = smallBonds.userData.copies = !group.central;
      // The lattice a copy's bond is placed in, for the lighter far copies while the governor draws a moving frame smaller.
      if (!group.central) bonds.userData.lattice = smallBonds.userData.lattice = document.lattice.matrix;
      smallBonds.renderOrder = bonds.renderOrder;
      twin(bonds, smallBonds, "triangle", widest(sticks), style.stick);
      root.add(bonds, smallBonds);
      meshes.push(bonds, smallBonds);

      const bondOutline = cylinderMaterial(
        { ...groupBase, groupOpacity: alpha, lightFloor: UNLIT, tinted: 1, grow: 0, backFace: 1 },
        policy,
      );
      bondOutline.visible = false;
      const outlinedBonds = pull((rows) => bondMesh(rows.sticks, bondOutline));
      outlinedBonds.userData.copies = !group.central;
      if (!group.central) outlinedBonds.userData.lattice = document.lattice.matrix;
      outlinedBonds.renderOrder =
      layer + (stacked === undefined ? 0 : STACK_INK) + (markable ? GUEST_EDGE_ORDER : OUTLINE_ORDER);
      root.add(outlinedBonds);
      meshes.push(outlinedBonds);
      own.outline.push(bondOutline);
      if (partsDepth && perPixel) partsDepth.occlude(bondOutline);
      const drawnBy: Pulled[] = [bonds, smallBonds, outlinedBonds];
      if (writes) {
        const depthBonds = cylinderMaterial({ ...groupBase, groupOpacity: 1 }, {});
        const written = pull((rows) => bondMesh(rows.sticks, depthBonds));
        partsDepth.writer(written, depthBonds);
        root.add(written);
        meshes.push(written);
        drawnBy.push(written);
        own.depth.push(depthBonds);
      }
      if (!group.travels) bricked.bonds(sticks, drawnBy);

      if (markable) {
        const mark = markMaterial(
          cylinderMaterial({ ...groupBase, groupOpacity: 1 }, {}),
          own.stencilBit,
        );
        mark.visible = false;
        // Sealed: the strips between a multiple bond's lanes are marked along
        // with the lanes, so the edge traces the bond rather than each stick of
        // it. Only the stencil is sealed -- the gaps are still drawn, because
        // they are what says the bond has an order.
        const sealed = readyRows?.sealed ? preparedRows<import("../rows").BondRow>(readyRows.sealed) : bondRows(group, document, settings, true, groupOf);
        captured.sealed = sealed;
        const marked = pull((rows) => bondMesh(rows.sealed!, mark));
        if (!group.travels) bricked.bonds(sealed, [marked]);
        marked.renderOrder =
          stacked === undefined ? layer + GUEST_MARK_ORDER : STACK_MARKS;
        root.add(marked);
        meshes.push(marked);
        own.mark.push(mark);
      }
    }

    if (group.travels) refills.push(() => {
      const rows = { atoms: atomRows(group, document, settings), sticks: bondRows(group, document, settings, false, groupOf),
        sealed: captured.sealed && bondRows(group, document, settings, true, groupOf), mixed };
      for (const { mesh, make } of renewed) {
        const { geometry, userData } = make(rows), left = mesh.geometry;
        mesh.geometry = geometry;
        if (userData.coverage) mesh.userData.coverage = { ...userData.coverage, smallest: mesh.userData.coverage.smallest };
        root.traverse((object) => { if (object.userData.arrowsOf === mesh) (object as Pulled).geometry = geometry; });
        left.dispose();
      }
    });
    byGroup.set(group.key, own);
    showSolids(own);
    everyMaterial.push(...own.solid, ...own.outline, ...own.mark, ...own.depth);
    for (const material of [...own.solid, ...own.outline, ...own.mark, ...own.depth]) material.userData.body = sphere;
  }

  // A cut may leave no atom and a part of a layer, which is placed, lit and hazed as the atoms are: by a material nothing is drawn with.
  const bare = byGroup.size ? null : sphereMaterial({ ...base, groupOpacity: 1 }, {});
  if (bare) {
    bare.userData.body = bare;
    everyMaterial.unshift(bare);
  }

  // The far copies of a large repeat as one baked volume, for a moving frame drawn smaller (`gpu/far-volume.ts`).
  const homeIndex = groups.findIndex((group) => group.central && !group.guest && !group.part);
  const copiesGroup = groups.find((group) => !group.central && !group.guest && !group.part && !group.context);
  const farCells = homeIndex >= 0 && copiesGroup && byGroup.get(copiesGroup.key)?.solid[0]
    ? farCellsMesh(document, settings, cells, rowGroups[homeIndex].atoms, rowGroups[homeIndex].sticks, byGroup.get(copiesGroup.key)!.solid[0]) : null;
  if (farCells) root.add(farCells);

  const fogColor = new Vector3(1, 1, 1);
  openingTimes(document).scene = performance.now() - building;

  /** The scene-wide contour, as the last caller left it. */
  let contour = { enabled: false, color: "#000000", width: 0 };
  /** The guests' own edge, as the last caller left it. */
  let edge = { shown: false, through: true, color: "#ffffff", width: 0 };

  /**
   * Write the second pair of meshes, which is a contour or an edge but never both.
   *
   * There is one of these rather than two writers because the two settings
   * arrive from different places at different times -- the contour is refreshed
   * every frame from the live camera, the edge only when somebody moves a
   * control -- and two writers over one material means whichever ran last wins,
   * which on a per-frame contour means the contour always wins. A guest asked to
   * carry an edge would have flickered and then stopped.
   *
   * Holding the contour back on a guest that has an edge is the other half. Both
   * at once is two concentric rings on every guest atom, an outer one in the ink
   * read off the background and an inner one in the colour somebody chose, which
   * is a picture nobody asked for. The panel says the contour is being held
   * rather than leaving it to be noticed.
   */
  function applyEdges(): void {
    const contourInk = channels(contour.color) ?? [0, 0, 0];
    for (const own of byGroup.values()) {
      // A part's own edge outranks the scene's guest edge, and an atom belongs
      // to at most one part, so this is the whole of the arbitration: a part
      // says how its atoms are traced, and the guests' setting answers for
      // everything the parts did not claim. The alternative -- letting both
      // draw -- is two concentric rings on one atom, which is the picture the
      // contour is already held back to avoid.
      // The guest edge carries no opacity of its own here: `edgeOpacity` has
      // already folded `guestEdgeOpacity` into `edgeAlpha` for those groups, so
      // asking for it twice would square it. A part's opacity is its own and
      // arrives with the rest of its spec.
      const spec: PartEdgeDocument | null =
        own.spec ?? (own.guest && edge.shown ? { ...edge, opacity: 1 } : null);
      const drawn = edgeShows({ inked: spec !== null, resting: own.resting });
      // `"parts"` is drawn through as `true` is; it differs only in what cuts it.
      const through = drawn && spec !== null && spec.through !== false;
      const rgb = drawn && spec !== null ? (channels(spec.color) ?? [255, 255, 255]) : contourInk;
      // The mark is only worth drawing when something is going to be cut from
      // it, and it is only the `through` reading that cuts: occluded, the edge
      // is carved by the depth test the way every contour in this scene is.
      for (const material of own.mark) material.visible = !own.hidden && through;
      // What a `"parts"` border is cut by: every drawn edged part's silhouette,
      // widened by its own border, in a depth of its own (`gl/parts-depth.ts`).
      const feeds = feedsPartsDepth({
        edged: own.spec !== undefined,
        drawn,
        hidden: own.hidden === true,
        stacked: own.stacked !== undefined,
      });
      for (const material of own.depth) {
        material.visible = feeds;
        material.uniforms.grow.value = own.spec?.width ?? 0;
      }
      for (const material of own.outline) {
        material.visible = !own.hidden && (drawn || (contour.enabled && own.resting > 0));
        material.uniforms.grow.value = drawn && spec !== null ? spec.width : contour.width;
        material.uniforms.tint.value.set(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
        material.uniforms.groupOpacity.value =
          drawn && spec !== null ? own.edgeAlpha * spec.opacity : own.resting;
        // The pushback only works from the back faces, and only while the depth
        // test is on to carve them: a wider sphere's far surface lies behind the
        // atom everywhere over its own disc and survives as the ring outside it.
        // Drawn through, there is no depth test left to carve with, so the front
        // face is taken and the stencil does the carving instead.
        material.uniforms.backFace.value = through ? 0 : 1;
        material.depthTest = !through;
        // Never primes depth. An edge carries its own alpha and a translucent
        // thing that writes depth deletes whatever is blended behind it -- here
        // the hulls, the cell frame, and every cavity marker, which is the one
        // layer a guest is most often standing in front of.
        material.depthWrite = !drawn;
        material.transparent = edgeBlends({
          drawn,
          alpha: drawn && spec !== null ? own.edgeAlpha * spec.opacity : own.resting,
          stacked: own.stacked !== undefined,
          resting: own.resting,
          forced,
        });
        material.stencilWrite = through;
        // The scene's contour, which WebGPU's effects stage draws from depth instead (`gpu/screen-effects-view.ts`).
        material.userData.sceneContour = !drawn && contour.enabled && own.stacked === undefined;
        // Read against its own bit alone, so a part's edge is cut by the union
        // of that part and by nothing else. Another part covering the same
        // pixels sets a different bit and is invisible to this test, which is
        // what keeps two overlapping parts from eating into one another.
        material.stencilRef = 0;
        material.stencilFuncMask = own.cut;
        material.stencilWriteMask = own.stencilBit;
        // Everywhere none of those sets marked, which outside its own silhouette
        // and outside every later layer's is everywhere the widened copy
        // reaches. For a part that is not a stacked layer the mask is its own
        // bit alone, so this is the same test it has always made.
        material.stencilFunc = EqualStencilFunc;
      }
    }
    layerBodies();
  }

  /**
   * Let a stacked layer's atoms and sticks hide one another by depth, where it can do so without hiding another layer.
   *
   * A stacked layer writes no depth so that a later layer is never hidden by an earlier one, and that left a layer's
   * own atoms painted in order: seen end-on, a CO2's far O covered its C. Every later layer's mark is in the stencil
   * before any layer is drawn, so a layer drawn only where no later layer covers a pixel shares no pixel with the
   * layers over it, and may write depth like any other molecule. Where a later layer has no mark (no edge, or not
   * drawn through), shares this layer's bit (a merged trace) or lets what is under it show (a faded layer), there is
   * nothing to cut with, and the layer keeps painting in order.
   */
  function layerBodies(): void {
    const layers = [...byGroup.values()]
      .filter((own) => own.stacked !== undefined)
      .map((own) => ({
        own,
        stack: own.stacked as number,
        bit: own.stencilBit,
        marked: own.mark.length > 0 && own.mark.every((material) => material.visible),
        opacity: own.hidden ? 0 : own.resting,
      }));
    for (const layer of layers) {
      const { depth, cut } = bodyCut(layer, layers);
      for (const material of layer.own.body) {
        material.depthWrite = depth;
        material.stencilWrite = depth && cut !== 0;
        material.stencilRef = 0;
        material.stencilFuncMask = cut;
        material.stencilWriteMask = 0;
        material.stencilFunc = EqualStencilFunc;
      }
    }
  }

  const made: DrawnScene = {
    root,
    cells,
    groups,
    detail,
    restock: () => refills.forEach((refill) => refill()),

    opacity(key, alpha): void {
      const own = byGroup.get(key);
      if (!own) return;
      own.resting = alpha;
      own.bricked.opacity(own.hidden ? 0 : alpha);
      for (const material of own.solid) {
        material.uniforms.groupOpacity.value = alpha;
        // A group crossing into or out of full strength changes which pass it
        // belongs in.
        material.transparent = alpha < 1 || forced;
      }
      showSolids(own);
      trims(own);
      // The second pair follows, because a contour moves with the solid it
      // traces -- an opaque contour under a blended atom would be drawn first
      // and then painted over -- and because under an edge it does not follow
      // at all. One writer decides which, rather than two taking turns.
      applyEdges();
    },

    materials: everyMaterial,
    batches,

    uniform(name, value): void {
      for (const material of everyMaterial) {
        const slot = material.uniforms[name];
        if (slot) slot.value = value;
      }
    },

    fog(band, color, defaultLevel = band?.level ?? 0): void {
      const rgb = channels(color) ?? [255, 255, 255];
      fogColor.set(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
      const haze = (material: ShaderMaterial, level: number): void => {
        material.uniforms.fogColor.value = fogColor;
        material.uniforms.fogLevel.value = level;
        material.uniforms.fogNear.value = band ? band.near : 0;
        material.uniforms.fogFar.value = band ? band.far : 1;
      };
      if (bare) haze(bare, band ? defaultLevel : 0);
      for (const own of byGroup.values()) for (const material of [...own.solid, ...own.outline, ...own.mark]) haze(material, band ? own.fogLevel ?? defaultLevel : 0);
    },

    light(floor, direction): void {
      for (const material of [...(bare ? [bare] : []), ...[...byGroup.values()].flatMap((own) => own.solid)]) {
        material.uniforms.lightFloor.value = floor;
        material.uniforms.lightDirection.value.set(...direction);
      }
    },

    farLayers(now, settings, layers): void {
      if (farCells) bakeFarCells(farCells, now, settings, layers);
    },

    outline(enabled, color, width): void {
      contour = { enabled, color, width };
      applyEdges();
    },

    guestEdge(shown, through, color, width): void {
      edge = { shown, through, color, width };
      applyEdges();
    },

    edgeOpacity(key, alpha): void {
      const own = byGroup.get(key);
      if (!own) return;
      own.edgeAlpha = alpha;
      applyEdges();
    },

    veil(key, amount): void {
      const own = byGroup.get(key);
      if (!own) return;
      for (const material of [...own.solid, ...own.outline]) material.uniforms.groupVeil.value = amount;
    },

    shown(key, on): void {
      const own = byGroup.get(key);
      if (!own || !own.hidden === on) return;
      own.hidden = !on;
      own.bricked.opacity(on ? own.resting : 0);
      showSolids(own);
      applyEdges();
    },

    looks(key): GroupLooks | undefined {
      const sphere = byGroup.get(key)?.solid[0];
      if (!sphere) return undefined;
      const fog = sphere.uniforms.fogColor.value as Vector3;
      return {
        opacity: sphere.uniforms.groupOpacity.value,
        veil: sphere.uniforms.groupVeil.value,
        blended: sphere.transparent,
        shown: sphere.visible,
        fog: [fog.x, fog.y, fog.z],
      };
    },

    blended(on): void {
      if (forced === on) return;
      forced = on;
      for (const own of byGroup.values()) {
        for (const material of own.solid) material.transparent = on || own.resting < 1;
        trims(own);
      }
      applyEdges();
    },

    dispose(): void {
      for (const mesh of meshes) mesh.geometry.dispose();
      for (const material of everyMaterial) material.dispose();
      partsDepth?.dispose();
      detail.dispose();
      root.clear();
    },
  };
  if (!prepared) snapshots.set(made, () => {
    const geometry = prepareGeometry(detail);
    return { settings: JSON.stringify(settings), groups: packGroups(groups), cells, geometry,
      rows: rowGroups.map(({ atoms, sticks, sealed, mixed }) => ({ atoms: rowSnapshot(atoms), sticks: stickSnapshot(sticks),
        ...(sealed ? { sealed: stickSnapshot(sealed) } : {}), mixed })) };
  });
  return made;
}

export { opaqueCenter } from "../drawn";
