import {
  BufferAttribute,
  BufferGeometry,
  LineSegments,
  Mesh,
  Object3D,
  type Camera,
  type ShaderMaterial,
} from "three";
import { backToFront } from "./back-to-front";
import { channels } from "../../lib/color";
import {
  cylinderMaterial,
  lineMaterial,
  surfaceMaterial,
  type SceneUniforms,
} from "./imposters";
import { bondMesh, type BondRow } from "./instances";
import { CELL_EDGE_COLOR, edgeBars, type EdgeSegment, type FrameStick, type HullMesh } from "../shapes";
import type { RegionStage } from "./region-layer";

/**
 * The layers that stand among the atoms, drawn on the imposters.
 *
 * `viewer/shapes.ts` decides what these are and this decides how they are put
 * on the card, which is the same split the atoms go through. What is here is
 * the part that would be different under another renderer: instanced spheres
 * for the markers, instanced cylinders for the declined dashes and the
 * bonds no cell can close, a triangle mesh for each coordination hull, and one
 * `LineSegments` for the lattice's own wire frame.
 *
 * **A layer is one draw call per style, not one per thing drawn.** A mark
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
   * solid marker's rim is its fill drawn a fixed amount wider, and a mark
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
 * layers a mark is read against: the coordination polyhedra, whose walls are
 * the walls of the very void the marker measures, and the cell edges, so the
 * lattice box was cut wherever a marker crossed it. Drawn here, the only thing
 * a mask can delete is another marker -- a void at the back does not show
 * through a void at the front -- and the structure behind both of them stands.
 */
const OTHER_LAYERS = 5;

export function packed(color: string): number {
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

/**
 * The coordination polyhedra, one mesh per colour and strength, and the regions a viewer's `stages` draw:
 * those stand in this layer, so the haze and every scene-wide uniform reach them, and outlive it.
 */
export function hullLayer(
  hulls: readonly HullMesh[],
  shared: Partial<SceneUniforms>,
  stages: readonly RegionStage[] = [],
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
  if (!stages.length) return layer;
  const regions = new Object3D();
  root.add(regions);
  const attach = () => {
    for (const stage of stages) for (const mesh of stage.meshes()) if (mesh.parent !== regions) regions.add(mesh);
  };
  attach();
  for (const stage of stages) stage.onChange(attach);
  return {
    ...layer,
    get materials() {
      return [...materials, ...stages.flatMap((stage) => stage.materials())];
    },
    uniform(name: string, value: unknown): void {
      layer.uniform(name, value);
      for (const material of stages.flatMap((stage) => stage.materials())) {
        const slot = material.uniforms[name];
        if (slot) slot.value = value;
      }
    },
    dispose(): void {
      for (const stage of stages) stage.offChange(attach);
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
    // One device pixel, as WebGPU draws it: three widens a line by the canvas's density, which some cards follow.
    if (!bars) lines.onBeforeRender = (renderer) => { material.linewidth = renderer.getRenderTarget() ? 1 : 1 / renderer.getPixelRatio(); };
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

/** An empty layer, for a toggle that is off. */
export function emptyLayer(): ShapeLayer {
  return layerOf(new Object3D(), [], []);
}
