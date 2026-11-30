import { BufferGeometry, Mesh, type ShaderMaterial } from "three";
import { sitesOf } from "../document/sites";
import type { AtomRow, BondRow, Rows } from "./rows";
import type { Cell, SceneDocument, Settings } from "../types";
import { bakeMedium, FAR_MEDIUM_VOXELS, type FarBall, type FarFace, type FarStick, type FarWalls } from "./far-cells";
import { hullMeshes } from "./shape-hulls";
import { elementHex } from "../lib/colors";
import { muted } from "../lib/color";
import { drawnLabels } from "./gl/region-fields";
import { regionVolume } from "./placed-shapes";
import { cavityPaint } from "./cavity-paint";
import { blockFloats } from "../document/codec";

/** What `gpu/far-volume.ts` marches: the baked cell, and the fractional block the drawn cells fill. */
export interface FarCells {
  data: Float32Array;
  voxels: number;
  low: [number, number, number];
  high: [number, number, number];
  /** The most voxels a ray walks before it gives up. */
  steps: number;
  /** Whether the overlay half holds anything (the density's surfaces). */
  overlay: boolean;
}

/** A repeat no larger than this, in cells along each axis, has no far copies (beyond the cell's neighbours). */
const NEAR_SPAN = 3;
const MOST_STEPS = 2048;

/**
 * The holder of the far cells' volume: a mesh that draws nothing, carrying the bake and the far copies' own material
 * (its opacity, fog and veil, as the copies are drawn with them). Null where the repeat has no far copies.
 */
export function farCellsMesh(document: SceneDocument, settings: Settings, cells: readonly Cell[], home: Rows<AtomRow>,
  sticks: Rows<BondRow>, copies: ShaderMaterial): Mesh | null {
  const drawn = cells.filter((cell) => cell.opacity > 0);
  const low: [number, number, number] = [Infinity, Infinity, Infinity], high: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const cell of drawn) for (let axis = 0; axis < 3; axis += 1) {
    low[axis] = Math.min(low[axis], cell.index[axis]);
    high[axis] = Math.max(high[axis], cell.index[axis] + 1);
  }
  if (!drawn.length || [0, 1, 2].every((axis) => high[axis] - low[axis] <= NEAR_SPAN)) return null;
  const coordinates = sitesOf(document).coordinates();
  const place = (site: number, offset: readonly number[]): [number, number, number] =>
    [coordinates[3 * site] + offset[0], coordinates[3 * site + 1] + offset[1], coordinates[3 * site + 2] + offset[2]];
  const atoms: FarBall[] = [];
  const radiusOf = new Map<number, number>();
  home.forEach((row) => {
    atoms.push({ centre: place(row.site, row.offset), radius: row.radius, color: row.color, alpha: row.alpha });
    if (!radiusOf.has(row.site)) radiusOf.set(row.site, row.radius);
  });
  const shown: FarStick[] = [];
  sticks.forEach((row) => {
    const start = place(row.start, row.offset), end = place(row.end, row.endOffset);
    const length = Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]);
    const from = (radiusOf.get(row.start) ?? 0) / length, to = 1 - (radiusOf.get(row.end) ?? 0) / length;
    if (!(to > from)) return;
    const at = (t: number): [number, number, number] => [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t, start[2] + (end[2] - start[2]) * t];
    shown.push({ start: at(from), end: at(to), radius: row.radius, startColor: row.startColor, endColor: row.endColor, alpha: row.alpha });
  });
  const geometry = new BufferGeometry();
  geometry.setDrawRange(0, 0);
  const mesh = new Mesh(geometry, copies);
  mesh.frustumCulled = false;
  mesh.userData.farAtoms = atoms;
  mesh.userData.farSticks = shown;
  mesh.userData.farBlock = { low, high };
  // What places the home cell for the far test (`frame.farInverse`), whichever of the copies are drawn this frame.
  mesh.userData.lattice = document.lattice.matrix;
  bakeFarCells(mesh, document, settings);
  return mesh;
}

/**
 * The far cells baked again over the atoms and sticks the holder keeps, with the cavities as the settings now draw
 * them: markers in the spheres display, the regions' walls or the channels' in the others, each at the opacity its far
 * copies are drawn at, and the coordination polyhedra at theirs. The cavity layer calls it whenever it is drawn again,
 * which the atoms' scene is not.
 */
export function bakeFarCells(mesh: Mesh, document: SceneDocument, settings: Settings): void {
  const atoms = mesh.userData.farAtoms as FarBall[] | undefined;
  const sticks = mesh.userData.farSticks as FarStick[] | undefined;
  const block = mesh.userData.farBlock as { low: [number, number, number]; high: [number, number, number] } | undefined;
  if (!atoms || !sticks || !block) return;
  const fill = Math.max(settings.cavityOpacity, 0.05);
  const copyShare = (settings.periodicCavityOpacity ?? fill * settings.periodicOpacity) / fill;
  const hex = (color: string) => parseInt(color.slice(1), 16);
  const balls = [...atoms];
  if (settings.showCavities && settings.showPeriodicCavities && settings.cavityMode === "spheres") {
    const paint = cavityPaint(document, settings);
    // Each cell draws a cavity's images on its faces too, so a cavity on a face or a corner is drawn by every cell it touches.
    const rows = document.lattice.matrix;
    for (const cavity of document.cavities) {
      const ball = { radius: cavity.radius, color: hex(paint.colorOf(cavity)), alpha: fill * copyShare, shell: true };
      balls.push({ ...ball, centre: cavity.cartesian });
      for (const image of settings.showBoundaryCavityImages ? cavity.boundaryImages ?? [] : []) {
        const shift = [0, 1, 2].map((axis) => image[0] * rows[0][axis] + image[1] * rows[1][axis] + image[2] * rows[2][axis]);
        balls.push({ ...ball, centre: [cavity.cartesian[0] + shift[0], cavity.cartesian[1] + shift[1], cavity.cartesian[2] + shift[2]] });
      }
    }
  }
  let walls: FarWalls | null = null;
  const volume = settings.showPeriodicCavities ? regionVolume(document, settings) : null;
  const frame = volume?.frames[0];
  if (volume && frame) {
    const { labels, shape } = drawnLabels(frame.grid);
    const inverse = volume.inverse;
    walls = { labels, shape, lighterBack: !inverse, paint: (label) => {
      if (inverse) return label === 0 ? { color: hex(inverse.color), alpha: inverse.opacity * copyShare } : null;
      const tone = label > 0 ? frame.colors[label - 1] : null;
      return tone ? { color: hex(tone), alpha: (frame.opacities?.[label - 1] ?? fill) * copyShare } : null;
    } };
  }
  const faces: FarFace[] = [];
  const home: Cell = { index: [0, 0, 0], offset: [0, 0, 0], opacity: settings.periodicOpacity, central: false };
  for (const hull of hullMeshes(document, settings, [home], (symbol) => muted(elementHex(symbol), settings.saturation))) {
    const color = hex(hull.color), p = hull.positions;
    for (let at = 0; at + 9 <= p.length; at += 9) {
      const u = [p[at + 3] - p[at], p[at + 4] - p[at + 1], p[at + 5] - p[at + 2]];
      const v = [p[at + 6] - p[at], p[at + 7] - p[at + 1], p[at + 8] - p[at + 2]];
      const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
      faces.push({ centre: [(p[at] + p[at + 3] + p[at + 6]) / 3, (p[at + 1] + p[at + 4] + p[at + 7]) / 3, (p[at + 2] + p[at + 5] + p[at + 8]) / 3], area, color, alpha: hull.opacity });
    }
  }
  // The density's surfaces, at the copies' strength, as the density layer draws a copy cell (`viewport-volume.ts`).
  const density = document.volume;
  let overlay = false;
  if (density?.surfaces && settings.showVolume && settings.volumeMode === "surface") {
    const color = hex(settings.volumeColor), alpha = settings.volumeOpacity * settings.periodicOpacity;
    for (const surface of density.surfaces) {
      const p = blockFloats(surface.positions);
      for (let at = 0; at + 9 <= p.length; at += 9) {
        const u = [p[at + 3] - p[at], p[at + 4] - p[at + 1], p[at + 5] - p[at + 2]];
        const v = [p[at + 6] - p[at], p[at + 7] - p[at + 1], p[at + 8] - p[at + 2]];
        const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
        faces.push({ centre: [(p[at] + p[at + 3] + p[at + 6]) / 3, (p[at + 1] + p[at + 4] + p[at + 7]) / 3, (p[at + 2] + p[at + 5] + p[at + 8]) / 3],
          area, color, alpha, overlay: true });
        overlay = true;
      }
    }
  }
  const farCells: FarCells = { data: bakeMedium(document.lattice.matrix, balls, sticks, walls, faces), voxels: FAR_MEDIUM_VOXELS, ...block,
    steps: MOST_STEPS, overlay };
  mesh.userData.farCells = farCells;
}
