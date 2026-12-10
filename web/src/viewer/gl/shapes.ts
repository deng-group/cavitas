import { cavityLabelAnchor } from "../../state/cavity-label-anchor";
import {
  BufferAttribute,
  BufferGeometry,
  type DataTexture,
  LineSegments,
  LessDepth,
  Mesh,
  Object3D,
  type Camera,
  type ShaderMaterial,
} from "three";
import { backToFront } from "./back-to-front";
import type { Cell, CavityDocument, CavityOverride, SceneDocument, Settings, Vec3 } from "../../types";
import { channels } from "../../lib/color";
import {
  cylinderMaterial,
  lineMaterial,
  PROFILE,
  sphereMaterial,
  surfaceMaterial,
  UNLIT,
  type DrawPolicy,
  type SceneUniforms,
} from "./imposters";
import { ATOM_TEXELS, atomMesh, bondMesh, type BondRow } from "./instances";
import {
  admitted,
  arrivalDuration,
  cavityKey,
  CELL_EDGE_COLOR,
  edgeBars,
  markerArrival,
  markerShells,
  markersBlend,
  markersFor,
  type EdgeSegment,
  type FrameStick,
  type HullMesh,
  type Marker,
  type Shell,
} from "../shapes";
import { cellKey } from "../../lib/cells";
import { BadgeBatch, type LabelLayer } from "./labels";
import type { RegionStage } from "./region-layer";
import type { Tag } from "../fog";

/**
 * The layers that stand among the atoms, drawn on the imposters.
 *
 * `viewer/shapes.ts` decides what these are and this decides how they are put
 * on the card, which is the same split the atoms go through. What is here is
 * the part that would be different under another renderer: instanced spheres
 * for the cavity markers, instanced cylinders for the declined dashes and the
 * bonds no cell can close, a triangle mesh for each coordination hull, and one
 * `LineSegments` for the lattice's own wire frame.
 *
 * **A layer is one draw call per style, not one per thing drawn.** A cavity
 * repeated over twenty-seven cells was fifty-four separate meshes under the
 * renderer this replaces, and the lattice's own edges another three hundred.
 * Here every marker of one colour and strength is one instanced mesh and the
 * whole wire frame is one line set, however far the structure is repeated.
 */

/** One group of shapes, and the way to take it back off the scene. */
export interface ShapeLayer {
  readonly root: Object3D;
  /** Every material in the layer, so a scene-wide uniform reaches all of them. */
  readonly materials: readonly ShaderMaterial[];
  /**
   * Scale the whole layer's opacity, for a layer that is arriving.
   *
   * Each material keeps the strength it was built at, so this is a factor and
   * not a value: a marker at half opacity arriving is at a quarter half way
   * through, and lands at the half it was asked for rather than at one.
   */
  fade(factor: number): void;
  /** Hand every material in the layer one scene-wide uniform. */
  uniform(name: string, value: unknown): void;
  /**
   * Draw every shape in the layer wider than it was built, in angstroms.
   *
   * A factor the way `fade` is a factor, and additive for the same reason: a
   * solid marker's rim is its fill drawn a fixed amount wider, and a cavity
   * that grew across a step has to take its rim with it rather than have the
   * two meet. Zero is the layer as it was built.
   */
  swell(angstroms: number): void;
  /**
   * Force the layer into the blended pass, for a step where atoms fade.
   *
   * A stick between two cells is drawn opaque at full strength, and an alpha
   * between 0 and 1 in the opaque pass is simply ignored — so a cross-boundary
   * bond to an arriving atom would appear outright while the atom itself was
   * still fading in. It is switched back off the moment the step lands.
   */
  blended(on: boolean): void;
  /** Put the layer's translucent two-sided meshes back to front for `camera`, before a draw (`gl/back-to-front.ts`). */
  order?(camera: Camera): void;
  dispose(): void;
}

/**
 * Where each translucent layer sits in the draw order.
 *
 * The solids are at zero and their contour at one (see `gl/scene.ts`). The
 * coordination hulls and the lattice's own wire frame come next, and every
 * marker after all of them. The badges are last of all.
 *
 * **A marker never precedes the hulls or the frame, whatever style it is drawn
 * in.** A marker's depth mask paints nothing and writes depth, so everything
 * translucent drawn after it fails the depth test and is not drawn at all.
 * Under the solid style that mask used to go in first, which deleted the two
 * layers a cavity is read against: the coordination polyhedra, whose walls are
 * the walls of the very void the marker measures, and the cell edges, so the
 * lattice box was cut wherever a marker crossed it. Drawn here, the only thing
 * a mask can delete is another marker -- a void at the back does not show
 * through a void at the front -- and the structure behind both of them stands.
 */
const OTHER_LAYERS = 5;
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

function packed(color: string): number {
  const rgb = channels(color);
  if (!rgb) return 0x909090;
  return (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
}

function triple(color: string): [number, number, number] {
  const rgb = channels(color) ?? [144, 144, 144];
  return [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255];
}

function layerOf(
  root: Object3D,
  materials: ShaderMaterial[],
  meshes: Object3D[],
  /** Anything the layer owns beyond its meshes and materials. */
  also?: () => void,
): ShapeLayer {
  const resting = materials.map((material) => material.uniforms.groupOpacity?.value ?? 1);
  const grown = materials.map((material) => (material.uniforms.grow?.value as number) ?? 0);
  const opaque = materials.map((material) => !material.transparent);
  return {
    root,
    materials,
    fade(factor: number): void {
      materials.forEach((material, at) => {
        if (material.uniforms.groupOpacity) {
          material.uniforms.groupOpacity.value = (resting[at] as number) * factor;
        }
      });
    },
    uniform(name: string, value: unknown): void {
      for (const material of materials) {
        const slot = material.uniforms[name];
        if (slot) slot.value = value;
      }
    },
    swell(angstroms: number): void {
      materials.forEach((material, at) => {
        if (material.uniforms.grow) material.uniforms.grow.value = grown[at] + angstroms;
      });
    },
    blended(on: boolean): void {
      materials.forEach((material, at) => {
        if (opaque[at]) material.transparent = on;
      });
    },
    dispose(): void {
      for (const mesh of meshes) {
        const geometry = (mesh as Mesh).geometry;
        geometry?.dispose();
      }
      for (const material of materials) material.dispose();
      also?.();
      root.clear();
    },
  };
}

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
 * of touching cavities can be counted.
 *
 * Under either reading the marker takes part in the depth *test*, so opaque
 * atoms in front of it hide it. A void behind a wall is behind the wall.
 *
 * **The rim is the back faces of a wider sphere, unlit.** Its normals point
 * away from the camera and so away from the light, which under the lighting
 * band would render it almost black whatever colour it carries; a floor of 1 is
 * how a thing is drawn flat. It needs the fill in front of it to be writing
 * depth to be culled into a ring, which is why `markerShells` refuses to emit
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
      // cavity is shaded differently from the copy beside it, the circle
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

/** One cavity's shells in a `MarkerBatch`, moved, widened and faded without a draw of its own. */
export interface MarkerHandle extends ShapeLayer {
  /** The factor it was last faded by. */
  readonly strength: number;
}

interface Held {
  handle: MarkerHandle;
  /** The site its rows are placed from, where the batch's rows name sites: a followed cavity's lineage. */
  site: number;
  shells: readonly Shell[];
  blend: boolean;
  grow: number;
  strength: number;
  /** Where its rows were last written from, so an unmoved cavity is not written again. */
  written: [number, number, number, number, number];
}

interface Style {
  mesh: Mesh;
  material: ShaderMaterial;
  rows: { held: Held; shell: Shell }[];
}

/**
 * Every cavity's markers, drawn as one mesh per style however many cavities
 * there are.
 *
 * A cavity was a layer of its own, three draws and a material or three for
 * every one: 512 cavities of a supercell were 3,450 draw calls a frame. Here a
 * cavity is a
 * handle onto its rows. Moving its `root`, swelling it or fading it rewrites
 * those rows in the row texture on the next `flush`; adding or discarding one
 * rebuilds the meshes, which is once per search answer rather than per frame.
 * A handle's rows are written where the cavity stands, `root.position` added:
 * the handle is never itself in the scene.
 *
 * A fade is the rows' own alpha rather than the material's strength, so every
 * cavity of one style shares a material; at rest the two are the same picture.
 */
export class MarkerBatch implements ShapeLayer {
  readonly root = new Object3D();
  /** The badges naming the cavities, batched the same way. */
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

  /** A cavity's shells, drawn from the next flush on; `site` is where they are placed from when the rows name sites. */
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
      let touched = false;
      style.rows.forEach(({ held, shell }, at) => {
        if (!moved.has(held)) return;
        const { x, y, z } = held.handle.root.position;
        const base = at * ATOM_TEXELS * 4;
        texels[base + 1] = shell.center[0] + x;
        texels[base + 2] = shell.center[1] + y;
        texels[base + 3] = shell.center[2] + z;
        texels[base + 4] = shell.radius + held.grow;
        texels[base + 8] = held.strength * this.dimmed;
        touched = true;
      });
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
    const grouped = new Map<string, Style["rows"]>();
    for (const held of this.held) {
      this.wrote(held);
      for (const shell of held.shells) {
        // Blending is the reading where overlaps compound, so the mask -- which
        // is what stops them -- is simply not drawn.
        if (held.blend && shell.mask) continue;
        const key = styleKey(shell, held.blend);
        const rows = grouped.get(key) ?? [];
        rows.push({ held, shell });
        grouped.set(key, rows);
      }
    }
    for (const rows of grouped.values()) {
      const { shell } = rows[0];
      const material = markerMaterial(shell, this.shared);
      for (const [name, value] of this.given) if (material.uniforms[name]) material.uniforms[name].value = value;
      if (this.blend && !material.transparent) material.transparent = true;
      const mesh = atomMesh(
        rows.map(({ held, shell: row }) => {
          const { x, y, z } = held.handle.root.position;
          return {
            site: held.site,
            offset: [row.center[0] + x, row.center[1] + y, row.center[2] + z] as const,
            radius: row.radius + held.grow,
            color: packed(row.color),
            alpha: held.strength * this.dimmed,
          };
        }),
        material,
      );
      // Where in the translucent pass the marker sits. The three keep their
      // order among themselves -- the border, then the mask, then the fill --
      // and all three stand after the structure, which is what keeps a mask
      // off it.
      mesh.renderOrder = shell.mask ? MARKER_MASK : shell.rim ? MARKER_LINE : BLENDED_FILL;
      mesh.userData.owners = rows.map(({ held }) => held.handle);
      mesh.userData.marker = true;
      this.root.add(mesh);
      this.styles.push({ mesh, material, rows });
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

/**
 * The coordination polyhedra, one mesh per colour and strength, and the cavity regions a viewer's `stage` draws:
 * those stand in this layer, so the haze and every scene-wide uniform reach them, and outlive it.
 */
export function hullLayer(
  hulls: readonly HullMesh[],
  shared: Partial<SceneUniforms>,
  stage: RegionStage | null = null,
): ShapeLayer {
  const root = new Object3D();
  const materials: ShaderMaterial[] = [];
  const meshes: Object3D[] = [];
  const sorted: ((camera: Camera) => void)[] = [];
  for (const hull of hulls) {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(hull.positions, 3));
    geometry.setAttribute("normal", new BufferAttribute(hull.normals, 3));
    if (hull.follow) {
      geometry.setAttribute("faceSites", new BufferAttribute(hull.follow.sites, 3));
      hull.follow.offsets.forEach((offsets, at) =>
        geometry.setAttribute(`offset${"ABC"[at]}`, new BufferAttribute(offsets, 3)));
      geometry.setAttribute("corner", new BufferAttribute(hull.follow.corner, 1));
    }
    const colored = Boolean(hull.colors) && !hull.follow;
    if (colored) geometry.setAttribute("color", new BufferAttribute(hull.colors as Float32Array, 3));
    const material = surfaceMaterial(
      { ...shared, tint: triple(hull.color), tinted: colored ? 0 : 1, groupOpacity: hull.opacity },
      { transparent: hull.opacity < 1, depthWrite: hull.opacity >= 1 },
      Boolean(hull.follow),
      { sides: hull.sides, colored },
    );
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = OTHER_LAYERS;
    if (hull.cells) mesh.userData.cellRanges = hull.cells;
    root.add(mesh);
    materials.push(material);
    meshes.push(mesh);
    if (hull.sides === "both" && hull.opacity < 1 && !hull.follow) sorted.push(backToFront(mesh));
  }
  const layer = { ...layerOf(root, materials, meshes), order: (camera: Camera) => { for (const sort of sorted) sort(camera); } };
  if (!stage) return layer;
  const regions = new Object3D();
  root.add(regions);
  const attach = () => {
    for (const mesh of stage.meshes()) if (mesh.parent !== regions) regions.add(mesh);
  };
  attach();
  stage.onChange(attach);
  return {
    ...layer,
    get materials() {
      return [...materials, ...stage.materials()];
    },
    uniform(name: string, value: unknown): void {
      layer.uniform(name, value);
      for (const material of stage.materials()) {
        const slot = material.uniforms[name];
        if (slot) slot.value = value;
      }
    },
    dispose(): void {
      stage.offChange(attach);
      root.remove(regions);
      layer.dispose();
    },
  };
}

/**
 * The scene's frame: the lattice's own edges, and the sticks between cells.
 *
 * The sticks carry site indices rather than world points, so the bonds no cell
 * can close and the dashes of a declined contact both follow the atoms while a
 * trajectory plays. Under the renderer this replaces they were world
 * coordinates baked once from the reference frame and left behind by every
 * frame after it.
 */
export function frameLayer(
  edges: readonly EdgeSegment[],
  sticks: readonly FrameStick[],
  shared: Partial<SceneUniforms>,
  cellColor: string = CELL_EDGE_COLOR,
  cellWidth = 0,
): ShapeLayer {
  const root = new Object3D();
  const materials: ShaderMaterial[] = [];
  const meshes: Object3D[] = [];

  // Cells fade to one of two strengths, so the several hundred edges of a
  // repeated lattice come to two line sets at most.
  const byOpacity = new Map<number, EdgeSegment[]>();
  for (const edge of edges) {
    const group = byOpacity.get(edge.opacity) ?? [];
    group.push(edge);
    byOpacity.set(edge.opacity, group);
  }
  for (const [opacity, group] of byOpacity) {
    const bars = cellWidth > 0;
    const corners = bars ? edgeBars(group, cellWidth / 2) : new Float32Array(group.length * 6);
    if (!bars) {
      group.forEach((edge, at) => {
        corners.set(edge.start as unknown as number[], at * 6);
        corners.set(edge.end as unknown as number[], at * 6 + 3);
      });
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(corners, 3));
    const material = lineMaterial(
      { ...shared, tint: triple(cellColor), groupOpacity: opacity },
      // A faded wire frame that primed the depth buffer would delete the
      // translucent things behind it: the hull inside a cell, and every marker
      // an edge crosses.
      { transparent: opacity < 1, depthWrite: opacity >= 1 },
    );
    // A bar is triangles and a hairline is line primitives; the shader is the
    // same either way, because an unlit tint needs nothing from a normal.
    const lines = bars ? new Mesh(geometry, material) : new LineSegments(geometry, material);
    lines.frustumCulled = false;
    lines.renderOrder = OTHER_LAYERS;
    root.add(lines);
    materials.push(material);
    meshes.push(lines);
  }

  const byStyle = new Map<number, FrameStick[]>();
  for (const stick of sticks) {
    const group = byStyle.get(stick.opacity) ?? [];
    group.push(stick);
    byStyle.set(stick.opacity, group);
  }
  for (const [opacity, group] of byStyle) {
    const material = cylinderMaterial(
      { ...shared, groupOpacity: opacity },
      // At full strength a stick between cells is opaque and must write depth
      // like any other solid; only the faded copies give it up. See the note on
      // `DrawPolicy`.
      { transparent: opacity < 1, depthWrite: opacity >= 1 },
    );
    const rows: BondRow[] = group.map((stick) => ({
      start: stick.start,
      end: stick.end,
      offset: stick.offset as unknown as readonly [number, number, number],
      endOffset: stick.endOffset as unknown as readonly [number, number, number],
      radius: stick.radius,
      startColor: packed(stick.color),
      endColor: packed(stick.color),
      alpha: 1,
      guideSite: stick.guideSite,
      guideOffset: stick.guideOffset,
      lateral: stick.lateral,
      from: stick.from,
      to: stick.to,
    }));
    const mesh = bondMesh(rows, material);
    mesh.renderOrder = OTHER_LAYERS;
    root.add(mesh);
    materials.push(material);
    meshes.push(mesh);
  }

  return layerOf(root, materials, meshes);
}

/** Now, or nothing at all where there is no clock to ask. */
function now(): number {
  return typeof performance === "undefined" ? 0 : performance.now();
}

/** An empty layer, for a toggle that is off. */
export function emptyLayer(): ShapeLayer {
  return layerOf(new Object3D(), [], []);
}



/** Everything drawn for one cavity, and what it was drawn from. */
export interface DrawnCavity {
  key: string;
  /**
   * When this marker was first drawn, so it can arrive rather than appear.
   *
   * A cavity search takes about half a second, and a person normally asks for
   * one long after the frames are on screen — so markers are a layer that
   * appears, and a layer that appears should arrive.
   */
  bornAt: number;
  layer: MarkerHandle;
  labels: LabelLayer;
}

/** The drawn cavities, keyed by label, so one of them can be redrawn alone. */
export type CavityMap = Map<string, DrawnCavity>;

/**
 * When each cavity of the scene on screen first appeared, by label.
 *
 * Held apart from the meshes because it outlives them: the map above is emptied
 * whenever the cells are rebuilt, and a birthday is about the cavity rather than
 * about the meshes standing for it.
 */
export type Birthdays = Map<string, number>;

/**
 * Bring the drawn cavity markers up to date, redrawing only what changed.
 *
 * The map handed in is the one the last call returned; the map handed back
 * replaces it. A cavity whose key still matches keeps the meshes it already
 * has — no geometry is rebuilt for it and its badge is not rasterised again,
 * which is what makes dragging a colour or an opacity slider cost one cavity
 * rather than every cavity in the scene on every pointer event.
 */
export function syncMarkers(
  root: Object3D,
  batch: MarkerBatch,
  document: SceneDocument,
  settings: Settings,
  overrides: Record<string, CavityOverride>,
  cells: Cell[],
  previous: CavityMap,
  shared: Partial<SceneUniforms>,
  births: Birthdays,
  duration = arrivalDuration(settings),
): { drawn: CavityMap; tags: Tag[] } {
  const next: CavityMap = new Map();
  const tags: Tag[] = [];
  const cellsKey = cells.map((cell) => cellKey(cell.index)).join(";");
  const blend = markersBlend(settings);

  // `admitted` rather than every cavity the document holds: the floor and the
  // count are one filter, and the panel states its result as "2 of 3" beside a
  // control that says it draws the k largest. A cavity the count drops is not
  // visited, so the sweep below discards the meshes it was standing as.
  for (const cavity of settings.showCavities ? admitted(document.cavities, settings) : []) {
    const identity = cavity.label || `#${cavity.index}`;
    const key = cavityKey(cavity, document, settings, overrides[cavity.label], blend, cellsKey);
    const standing = previous.get(identity);
    if (standing && standing.key === key) {
      next.set(identity, standing);
      tags.push(...standing.labels.tags);
      continue;
    }
    if (standing) discard(root, standing);

    const drawn = buildMarker(root, batch, cavity, document, settings, overrides[cavity.label], cells, shared, {
      key,
      blend,
      // A cavity arrives once. Every setting that changes how a marker is drawn
      // rebuilds it, and a rebuild that took a fresh birthday made the whole
      // lattice fade up again on every press of a toggle -- which reads as the
      // picture being reloaded rather than restyled. A cavity this map has
      // never held is the one that arrives: the first draw, and a search that
      // finds one where there was none.
      //
      // `births` is that same rule surviving a rebuild the map itself does not:
      // the cells the markers stand in are rebuilt from under them for a sphere
      // scale or a lattice repeat, and every mesh goes with them. The birthdays
      // stay, so the arrival is not played a second time. Only a new scene
      // clears them, because a new scene's cavities are new cavities.
      bornAt: standing?.bornAt ?? births.get(identity) ?? now(),
      duration,
    });
    births.set(identity, drawn.bornAt);
    next.set(identity, drawn);
    tags.push(...drawn.labels.tags);
  }

  for (const [identity, standing] of previous) {
    if (next.has(identity)) continue;
    discard(root, standing);
  }
  return { drawn: next, tags };
}

/**
 * One cavity's markers and badge, built and added under `root`.
 *
 * Where the cavity stands and how large it is are built in; a caller that
 * moves or resizes it afterwards does so through the layer's root and swell,
 * which is what lets a followed cavity travel a whole sequence on one build.
 */
export function buildMarker(
  root: Object3D,
  batch: MarkerBatch,
  cavity: CavityDocument,
  document: SceneDocument,
  settings: Settings,
  override: CavityOverride | undefined,
  cells: Cell[],
  shared: Partial<SceneUniforms>,
  { key, blend, bornAt, duration, site, badgeSite }: { key: string; blend: boolean; bornAt: number; duration: number; site?: number; badgeSite?: number },
): DrawnCavity {
  const markers = markersFor(cavity, document, settings, override, cells);
  const layer = batch.add(markerShells(markers, settings), blend, shared, site);
  const labels = batch.badges.layer(badgeSite ?? site);
  const drawn: DrawnCavity = { key, bornAt, layer, labels };
  const arrival = () => markerArrival(drawn.bornAt, performance.now(), duration);
  for (const marker of markers) addTag(labels, marker, settings, arrival);
  root.add(labels.root);
  return drawn;
}

/** The badge naming one marker, if this copy of it is one that carries a name. */
function addTag(
  labels: LabelLayer,
  marker: Marker,
  settings: Settings,
  arrival: (now: number) => number,
): void {
  const { cavity, center, color } = marker;
  if (!settings.labelCavities || !marker.labelled || !cavity.label) return;
  const standOff = Math.max(cavity.radius * 1.05, cavity.radius + 0.15);
  const inFront = settings.labelsInFront;
  labels.add(
    {
      text: cavity.tag || cavity.label,
      color,
      // The badge stands at its own strength rather than the marker's, so it
      // names a cavity whose fill has faded to almost nothing.
      opacity: Math.min(1, Math.max(0, settings.cavityLabelOpacity)),
      inFront,
    },
    cavityLabelAnchor(cavity).map((value, axis) => value - cavity.cartesian[axis] + center[axis]) as Vec3,
    // A badge held in front of everything is already where it belongs and
    // stands off its marker by nothing; one sitting in the scene is pushed out
    // to the surface the camera can see, and the depth cue moves it there.
    inFront ? 0 : standOff,
    arrival,
    marker.area,
  );
}

export function discard(root: Object3D, drawn: DrawnCavity): void {
  root.remove(drawn.labels.root);
  drawn.layer.dispose();
  drawn.labels.dispose();
}

/** Discard every drawn marker, for a rebuild that can keep none of them. */
export function clearMarkers(root: Object3D, drawn: CavityMap): CavityMap {
  for (const standing of drawn.values()) discard(root, standing);
  return new Map();
}
