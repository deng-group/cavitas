/**
 * A scene layer's marks on the card (`engine/scene-layers.ts`): instanced spheres, one mesh per style however many marks there are, and their badges.
 *
 * Drawn on the imposters the atoms are, after everything else that stands in the scene. **A mark never precedes the
 * polyhedra or the cell's frame, whatever style it is drawn in.** Its depth mask paints nothing and writes depth, so
 * everything translucent drawn after it fails the depth test: drawn here, the only thing a mask can delete is another mark.
 */
import { LessDepth, type DataTexture, type Mesh, Object3D, type ShaderMaterial } from "three";
import type { Mark, MarkLook, Marks } from "../../engine/scene-layers";
import type { Vec3 } from "../../types";
import { PROFILE, sphereMaterial, UNLIT, type DrawPolicy, type SceneUniforms } from "./imposters";
import { ATOM_TEXELS, atomMesh } from "./instances";
import { cellKey } from "../../lib/cells";
import { copiesOf, markKey, shellsOf, type DrawnCopy, type MarkGround, type Shell } from "../marks";
import { markerArrival } from "../shapes";
import { BadgeBatch, type LabelLayer } from "./labels";
import { packed, type ShapeLayer } from "./shapes";
import type { AtomRow, Rows } from "../rows";

// The outline goes in before the masks, so a marker is never a broken circle.
// A mask cuts along the circle where two marker spheres intersect, which
// projects as a straight line across the picture; where the marker in front is
// a wash that has faded to nothing by its own edge, that cut lands in empty
// white with nothing drawn to account for it, and the marker behind reads as
// half an arc somebody rubbed out. The fill is still masked -- two washes that
// compound is the thing the mask is for -- and so is the tag.
const MARKER_LINE = 18;
const MARKER_MASK = 19;
const BLENDED_FILL = 20;

/** How a marker shell is drawn, apart from where it stands: the key it shares a mesh by. */
function styleKey(shell: Shell, blend: boolean): string {
  return `${blend ? "blend" : "mask"} ${shell.mask ? "mask" : shell.rim ? "rim" : "fill"} ${shell.profile} ${shell.opacity}`;
}

/**
 * The material every marker shell of one style is drawn with.
 *
 * **The fill is drawn at exactly its own opacity, and one setting decides what
 * a void in front does to a void behind.** By default a marker carries a depth
 * mask, which is drawn after everything else in the scene and so reaches
 * nothing but another marker: the marker at the back is cut where the one in
 * front covers it, and a lattice of them stays countable instead of becoming a
 * pile of rings. The structure the markers stand in — the coordination hulls,
 * the wire frame, the faded neighbouring cells — is drawn before any of them
 * and is never what a mask deletes.
 *
 * **Blending is the other reading of a void.** The mask is not drawn at all, so
 * two overlapping voids compound rather than one deleting the other — two
 * markers at half opacity reach three quarters where they cross, and a cluster
 * of touching marks can be counted.
 *
 * Under either reading the marker takes part in the depth *test*, so opaque
 * atoms in front of it hide it. A void behind a wall is behind the wall.
 *
 * **The rim is the back faces of a wider sphere, unlit.** Its normals point
 * away from the camera and so away from the light, which under the lighting
 * band would render it almost black whatever colour it carries; a floor of 1 is
 * how a thing is drawn flat. It needs the fill in front of it to be writing
 * depth to be culled into a ring, which is why `shellsOf` refuses to emit
 * one while the markers blend.
 */
function markerMaterial(shell: Shell, shared: Partial<SceneUniforms>): ShaderMaterial {
  const legacy = shell.profile === PROFILE.legacy;
  const policy: DrawPolicy = {
    // Markers are translucent by definition, and even a fill at full strength
    // is blended so that the rim behind it composites rather than being
    // sorted against it as an opaque body.
    transparent: true,
    // The whole of the toggle: a marker that primes depth deletes the
    // translucent things behind it, and one that does not lets them compound.
    depthWrite: shell.mask,
    // Always. A void behind a wall is behind the wall, and a void behind an
    // atom does not paint over it.
    depthTest: true,
  };
  const material = sphereMaterial(
    {
      ...shared,
      // A marker is a position, not an atom: it does not move with a frame.
      useSites: 0,
      groupOpacity: shell.opacity,
      // Unlit, fill and border alike. A marker is a void: there is no
      // surface there to catch the light, and the moment one copy of a
      // mark is shaded differently from the copy beside it, the circle
      // where the two spheres meet becomes a straight bright seam across
      // the picture -- which is what it was.
      lightFloor: UNLIT,
      // A solid marker's rim is the back faces of a wider sphere. A blurred
      // marker's border is a band on its own near surface, at its own depth
      // -- the far surface sits behind this marker's depth mask and would be
      // deleted by it.
      backFace: shell.rim && legacy ? 1 : 0,
      profile: shell.profile,
    },
    policy,
  );
  if (shell.mask) {
    // Coincident periodic copies describe the same surface: the mask lets the
    // first of them win outright rather than letting equal depth through twice.
    material.depthFunc = LessDepth;
    // The mask is depth and nothing else, and a marker's own fill and border
    // stand exactly where it wrote, so they are let through at equal depth.
    material.colorWrite = false;
    material.transparent = false;
  }
  return material;
}

/** One mark's shells in a `MarkerBatch`, moved, widened and faded without a draw of its own. */
export interface MarkerHandle extends ShapeLayer {
  /** The factor it was last faded by. */
  readonly strength: number;
}

interface Held {
  handle: MarkerHandle;
  /** The site its rows are placed from, where the batch's rows name sites: a followed mark's lineage. */
  site: number;
  shells: readonly Shell[];
  blend: boolean;
  grow: number;
  strength: number;
  /** Where its rows were last written from, so an unmoved mark is not written again. */
  written: [number, number, number, number, number];
}

interface Style {
  mesh: Mesh;
  material: ShaderMaterial;
  runs: Run[];
}

/** One mark's shells of a style, whose rows stand one after another in its mesh. */
interface Run { held: Held; shells: Shell[] }

/** The runs' rows where the marks stand, made as they are read: a large repeat has millions. */
function rowsOf(runs: readonly Run[], dimmed: number): Rows<AtomRow> {
  return {
    length: runs.reduce((sum, { shells }) => sum + shells.length, 0),
    forEach(take) {
      const offset: Vec3 = [0, 0, 0], row: AtomRow = { site: 0, offset, radius: 0, color: 0, alpha: 1 };
      let at = 0, ink = "";
      for (const { held, shells } of runs) {
        const { x, y, z } = held.handle.root.position;
        row.site = held.site;
        row.alpha = held.strength * dimmed;
        for (const { center, radius, color } of shells) {
          offset[0] = center[0] + x; offset[1] = center[1] + y; offset[2] = center[2] + z;
          row.radius = radius + held.grow;
          if (color !== ink) row.color = packed((ink = color));
          take(row, at++);
        }
      }
    },
  };
}

/**
 * Every mark, drawn as one mesh per style however many there are.
 *
 * A mark is a handle onto its rows. Moving its `root`, swelling it or fading it rewrites
 * those rows in the row texture on the next `flush`; adding or discarding one
 * rebuilds the meshes, which is once per search answer rather than per frame.
 * A handle's rows are written where the mark stands, `root.position` added:
 * the handle is never itself in the scene.
 *
 * A fade is the rows' own alpha rather than the material's strength, so every
 * mark of one style shares a material; at rest the two are the same picture.
 */
export class MarkerBatch implements ShapeLayer {
  readonly root = new Object3D();
  /** The badges naming the marks, batched the same way. */
  readonly badges = new BadgeBatch();
  private readonly held: Held[] = [];
  private styles: Style[] = [];
  private rebuilt = true;
  private shared: Partial<SceneUniforms> = {};
  private readonly given = new Map<string, unknown>();
  private blend = false;
  /** A pass loop's factor over every marker's own strength (`viewer/pass-fade.ts`); 1 when no pass is fading. */
  private dimmed = 1;

  constructor() {
    this.root.add(this.badges.root);
  }

  /** Lay a pass loop's fade over every marker: their rows are written again at the next flush. */
  dim(value: number): void {
    if (value === this.dimmed) return;
    this.dimmed = value;
    this.flush();
  }

  /** The markers' materials and the badges': a scene-wide uniform (the frames' weights, the haze) reaches both. */
  get materials(): ShaderMaterial[] {
    return [...this.styles.map((style) => style.material), ...this.badges.materials];
  }

  /** A mark's shells, drawn from the next flush on; `site` is where they are placed from when the rows name sites. */
  add(shells: readonly Shell[], blend: boolean, shared: Partial<SceneUniforms>, site = 0): MarkerHandle {
    this.shared = shared;
    const batch = this;
    const held: Held = { handle: undefined as unknown as MarkerHandle, site, shells, blend, grow: 0, strength: 1, written: [0, 0, 0, 0, 1] };
    held.handle = {
      root: new Object3D(),
      materials: [],
      get strength() {
        return held.strength;
      },
      fade(factor: number) {
        held.strength = factor;
      },
      swell(angstroms: number) {
        held.grow = angstroms;
      },
      uniform() {},
      blended() {},
      dispose() {
        const at = batch.held.indexOf(held);
        if (at >= 0) batch.held.splice(at, 1);
        batch.rebuilt = true;
      },
    };
    this.held.push(held);
    this.rebuilt = true;
    return held.handle;
  }

  /** Write every handle's rows as it now stands; rebuild the meshes if a handle came or went. */
  flush(): void {
    if (this.rebuilt) {
      this.rebuild();
      return;
    }
    const moved = new Set<Held>();
    for (const held of this.held) {
      const { x, y, z } = held.handle.root.position;
      const [wx, wy, wz, grow, strength] = held.written;
      if (x !== wx || y !== wy || z !== wz || held.grow !== grow || held.strength * this.dimmed !== strength) moved.add(held);
    }
    if (!moved.size) return;
    for (const style of this.styles) {
      const texture = style.material.uniforms.instanceRows.value as DataTexture;
      const texels = texture.image.data as Float32Array;
      let touched = false, base = 0;
      for (const { held, shells } of style.runs) {
        if (!moved.has(held)) { base += shells.length * ATOM_TEXELS * 4; continue; }
        const { x, y, z } = held.handle.root.position;
        for (const { center, radius } of shells) {
          texels[base + 1] = center[0] + x;
          texels[base + 2] = center[1] + y;
          texels[base + 3] = center[2] + z;
          texels[base + 4] = radius + held.grow;
          texels[base + 8] = held.strength * this.dimmed;
          base += ATOM_TEXELS * 4;
        }
        touched = true;
      }
      if (touched) texture.needsUpdate = true;
    }
    for (const held of moved) this.wrote(held);
  }

  private wrote(held: Held): void {
    const { x, y, z } = held.handle.root.position;
    held.written = [x, y, z, held.grow, held.strength * this.dimmed];
  }

  private rebuild(): void {
    this.rebuilt = false;
    this.clear();
    const grouped = new Map<string, Run[]>();
    for (const held of this.held) {
      this.wrote(held);
      for (const shell of held.shells) {
        // Blending is the reading where overlaps compound, so the mask -- which
        // is what stops them -- is simply not drawn.
        if (held.blend && shell.mask) continue;
        const key = styleKey(shell, held.blend);
        let runs = grouped.get(key);
        if (!runs) grouped.set(key, (runs = []));
        if (runs.at(-1)?.held !== held) runs.push({ held, shells: [] });
        runs.at(-1)!.shells.push(shell);
      }
    }
    for (const runs of grouped.values()) {
      const [shell] = runs[0].shells;
      const material = markerMaterial(shell, this.shared);
      for (const [name, value] of this.given) if (material.uniforms[name]) material.uniforms[name].value = value;
      if (this.blend && !material.transparent) material.transparent = true;
      const mesh = atomMesh(rowsOf(runs, this.dimmed), material);
      // Where in the translucent pass the marker sits. The three keep their
      // order among themselves -- the border, then the mask, then the fill --
      // and all three stand after the structure, which is what keeps a mask
      // off it.
      mesh.renderOrder = shell.mask ? MARKER_MASK : shell.rim ? MARKER_LINE : BLENDED_FILL;
      Object.defineProperty(mesh.userData, "owners", { get: () => runs.flatMap(({ held, shells }) => shells.map(() => held.handle)) });
      mesh.userData.marker = true;
      this.root.add(mesh);
      this.styles.push({ mesh, material, runs });
    }
  }

  fade(): void {}

  swell(): void {}

  uniform(name: string, value: unknown): void {
    this.given.set(name, value);
    for (const style of this.styles) {
      const slot = style.material.uniforms[name];
      if (slot) slot.value = value;
    }
    this.badges.uniform(name, value);
  }

  blended(on: boolean): void {
    this.blend = on;
    for (const style of this.styles) {
      if (!style.material.colorWrite) style.material.transparent = on;
    }
  }

  private clear(): void {
    for (const style of this.styles) {
      style.mesh.geometry.dispose();
      style.material.dispose();
    }
    for (const style of this.styles) this.root.remove(style.mesh);
    this.styles = [];
  }

  dispose(): void {
    this.held.length = 0;
    this.clear();
    this.badges.dispose();
  }
}

/** Everything drawn for one mark, and what it was drawn from. */
export interface DrawnMarker {
  key: string;
  /** When it was first drawn, so it can arrive rather than appear. */
  bornAt: number;
  layer: MarkerHandle;
  labels: LabelLayer;
}

/** The drawn marks, keyed by name, so one of them can be redrawn alone. */
export type MarkerMap = Map<string, DrawnMarker>;

/**
 * When each mark of the scene on screen first appeared, by name.
 *
 * Held apart from the meshes because it outlives them: the map above is emptied whenever the cells are rebuilt, and a
 * birthday is about the mark rather than about the meshes standing for it.
 */
export type Birthdays = Map<string, number>;

/** What a mark is drawn with: its layer's marks, the ground they stand on, and the scene-wide uniforms. */
export interface MarkerMaking { marks: Marks; ground: MarkGround; shared: Partial<SceneUniforms> }

export const cellsKeyOf = ({ cells }: MarkGround): string => cells.map((cell) => cellKey(cell.index)).join(";");

/** What a mark goes by where it has no name of its own. */
export const nameOf = (mark: Mark, at: number): string => mark.name || `#${at}`;

/**
 * Bring the drawn marks up to date, redrawing only what changed.
 *
 * The map handed in is the one the last call returned; the map handed back replaces it. A mark whose key still matches
 * keeps the meshes it already has and its badge is not rasterised again, which is what makes dragging a colour or an
 * opacity slider cost one mark rather than every one in the scene on every pointer event.
 */
export function syncMarkers(root: Object3D, batch: MarkerBatch, { marks, ground, shared }: MarkerMaking, previous: MarkerMap, births: Birthdays, duration: number): MarkerMap {
  const next: MarkerMap = new Map();
  const cellsKey = cellsKeyOf(ground);
  marks.shown(marks.still).forEach((mark, at) => {
    const identity = nameOf(mark, at);
    const key = markKey(mark, marks.paint(mark), marks.look, ground.settings, cellsKey);
    const standing = previous.get(identity);
    if (standing && standing.key === key) {
      next.set(identity, standing);
      return;
    }
    if (standing) discard(root, standing);
    // A mark arrives once: every setting that changes how one is drawn rebuilds it, and a rebuild that took a fresh
    // birthday would fade the whole lattice up again on every press of a toggle. `births` is the same rule surviving a
    // rebuild the map itself does not; only a new scene clears it.
    const bornAt = standing?.bornAt ?? births.get(identity) ?? performance.now();
    const drawn = buildMarker(root, batch, mark, { marks, ground, shared }, { key, bornAt, duration });
    births.set(identity, bornAt);
    next.set(identity, drawn);
  });
  for (const [identity, standing] of previous) if (!next.has(identity)) discard(root, standing);
  return next;
}

/**
 * One mark's copies and badge, built and added under `root`.
 *
 * Where it stands and how large it is are built in; a caller that moves or resizes it afterwards does so through the
 * layer's root and swell, which is what lets a followed mark travel a whole sequence on one build.
 */
export function buildMarker(root: Object3D, batch: MarkerBatch, mark: Mark, { marks, ground, shared }: MarkerMaking,
  { key, bornAt, duration, site, badgeSite }: { key: string; bornAt: number; duration: number; site?: number; badgeSite?: number }): DrawnMarker {
  const { look } = marks, paint = marks.paint(mark);
  const copies = copiesOf(mark, paint, look, ground);
  const layer = batch.add(shellsOf(copies, look), look.blend, shared, site);
  const labels = batch.badges.layer(badgeSite ?? site);
  const drawn: DrawnMarker = { key, bornAt, layer, labels };
  const arrival = () => markerArrival(drawn.bornAt, performance.now(), duration);
  if (look.badges && paint.badge) for (const copy of copies) if (copy.labelled) addBadge(labels, copy, paint.badge, look.badges, arrival);
  root.add(labels.root);
  return drawn;
}

/** The badge naming one copy. */
function addBadge(labels: LabelLayer, { mark, center, color, area }: DrawnCopy, text: string, { opacity, inFront }: NonNullable<MarkLook["badges"]>, arrival: (now: number) => number): void {
  const { radius } = mark, anchor = mark.badgeAt ?? mark.center;
  labels.add(
    // The badge stands at its own strength rather than the mark's, so it names one whose fill has faded to almost nothing.
    { text, color, opacity: Math.min(1, Math.max(0, opacity)), inFront },
    anchor.map((value, axis) => value - mark.center[axis] + center[axis]) as Vec3,
    // A badge held in front of everything stands off its mark by nothing; one sitting in the scene is pushed out to the
    // surface the camera can see, and the depth cue moves it there.
    inFront ? 0 : Math.max(radius * 1.05, radius + 0.15),
    arrival,
    area,
  );
}

export function discard(root: Object3D, drawn: DrawnMarker): void {
  root.remove(drawn.labels.root);
  drawn.layer.dispose();
  drawn.labels.dispose();
}

/** Discard every drawn mark, for a rebuild that can keep none of them. */
export function clearMarkers(root: Object3D, drawn: MarkerMap): MarkerMap {
  for (const standing of drawn.values()) discard(root, standing);
  return new Map();
}
