/** Where a scene layer's marks are drawn, and as what: every copy, and the spheres each copy is painted as (`engine/scene-layers.ts`). */
import { markerCopies, type MarkerCopy } from "../engine/marker-copies";
import type { Mark, MarkLook, MarkPaint, Marks, SceneLayer } from "../engine/scene-layers";
import type { Cell, SceneDocument, Settings, Vec3 } from "../types";
import { drawnColor, vivid } from "../lib/color";
import { add } from "../lib/math";
import { PROFILE } from "./gl/imposters";
import { isRecentred, recentredMarker } from "./origin";

/** One copy of a mark and where it stands: one sphere, one rim, one badge. */
export interface DrawnCopy extends MarkerCopy { mark: Mark }

/** The scene the copies are drawn in. */
export interface MarkGround { document: Pick<SceneDocument, "lattice">; settings: Settings; cells: readonly Cell[] }

/**
 * The copies of one mark, in the order they are drawn.
 *
 * A copy across a cell face is the same mark spilling over the face it sits on, so it keeps the mark's own strength. A
 * copy in a neighbouring cell is context, and fades with the cell it stands in unless the look pins it.
 */
export function copiesOf(mark: Mark, paint: MarkPaint, look: MarkLook, { document, settings, cells }: MarkGround): DrawnCopy[] {
  if (paint.hidden) return [];
  const color = drawnColor(paint.color, settings);
  const border = look.border ?? { width: 0, opacity: 0 };
  if (mark.pieces?.length) {
    return mark.pieces.map(({ at, area }) => ({ mark, center: [...at] as Vec3, opacity: 0, color, labelled: true, borderOpacity: 0, borderWidth: border.width, area }));
  }
  let base = mark.center, images = mark.images;
  if (isRecentred(settings)) {
    const moved = recentredMarker(base, mark.radius, document as SceneDocument, settings);
    base = add(base, moved.shift);
    images = moved.boundaryImages;
  }
  const { copies } = look;
  return markerCopies(base, images, document.lattice.matrix, cells as Cell[], color, {
    boundary: copies.faces, periodic: copies.cells, labelPeriodic: look.badges?.cells ?? false,
    opacity: paint.opacity, borderOpacity: border.opacity, borderWidth: border.width,
    imageOpacity: copies.opacity, imageBorderOpacity: copies.borderOpacity, imageBorderWidth: copies.borderWidth,
    contextOpacity: settings.periodicOpacity,
  }).map((copy) => ({ ...copy, mark }));
}

/**
 * One sphere a copy is drawn as: the fill, or the rim standing past it.
 *
 * Both are spheres at the same centre and that is the whole of the border treatment — no second geometry, no outline
 * pass. The rim is wider and drawn from its back faces only, so wherever the fill in front of it reaches, the fill's
 * nearer surface wins the depth test and the rim is culled; what survives is the ring standing past the fill's silhouette.
 */
export interface Shell {
  center: Vec3;
  radius: number;
  color: string;
  opacity: number;
  /** A rim is the far surface of a wider sphere, and is drawn unlit. */
  rim: boolean;
  /** Which `PROFILE` the disc is painted with: a flat wash, a Gaussian, a hairline, or a flat wash with grain in it. */
  profile: number;
  /** A mask paints nothing and writes depth over the mark, which is what a mark in front does to one behind it. */
  mask: boolean;
}

/** The disc each fill is painted with. */
export const FILL_PROFILE: Record<MarkLook["fill"], number> = {
  blur: PROFILE.gauss,
  acrylic: PROFILE.acrylic,
  solid: PROFILE.legacy,
};

/**
 * The spheres the copies are drawn as, in the order they are drawn.
 *
 * Where a mark hides the one behind it, a mask of its whole radius does it and never the fill: a fill that wrote its own
 * depth painted twice where two copies overlap and once outside that, and the circle where two equal spheres meet projects
 * as a straight line across the picture. A fill at no opacity is geometry nobody can see and is not drawn. The border is a
 * hairline at the mark's own silhouette, in its own colour.
 */
export function shellsOf(copies: readonly DrawnCopy[], look: MarkLook): Shell[] {
  const shells: Shell[] = [];
  for (const { mark: { radius }, center, color, opacity, borderOpacity } of copies) {
    if (radius <= 0) continue;
    if (look.hides) shells.push({ center, radius, color, opacity: 0, rim: false, profile: PROFILE.legacy, mask: true });
    if (opacity > 0) {
      // Solid paints over the structure rather than through it, and the palette is fitted for a quarter-strength wash:
      // at full coverage that same colour is a lid on the picture, so it is taken up to a light vivid version of itself.
      shells.push({ center, radius, color: look.fill === "solid" ? vivid(color) : color, opacity, rim: false, profile: FILL_PROFILE[look.fill], mask: false });
    }
    if (look.border && borderOpacity > 0) {
      shells.push({ center, radius, color, opacity: Math.min(1, Math.max(0, borderOpacity)), rim: true, profile: PROFILE.line, mask: false });
    }
  }
  return shells;
}

/**
 * Everything one mark is drawn from but its place and size, as one comparable string: a mark whose string stands keeps its
 * meshes and its badge, so a change to one costs one.
 */
export function markKey(mark: Mark, paint: MarkPaint, look: MarkLook, settings: Settings, cellsKey: string): string {
  return JSON.stringify([mark.name, mark.pieces ? 1 : 0, paint, look, settings.saturation, settings.periodicOpacity, cellsKey]);
}

/** The marks drawn on one frame, and with no frame the ones that stand for the whole run. */
export function marksOn(marks: Marks, frame?: number): readonly Mark[] {
  return marks.shown(frame !== undefined && marks.series ? marks.series.frame(frame) : marks.still);
}

/** One drawn mark, as something other than the renderer can be told about it. */
export interface DrawnMark {
  kind: string;
  label: string;
  color: string;
  center: Vec3;
  opacity: number;
  radius: number;
}

/** Every mark the scene draws, wherever it draws it: what an exporter elsewhere has to agree with. */
export function drawnMarks(layers: readonly SceneLayer[], ground: MarkGround): DrawnMark[] {
  const drawn: DrawnMark[] = [];
  for (const { marks } of layers) {
    if (!marks) continue;
    for (const mark of marksOn(marks)) {
      if (mark.radius <= 0) continue;
      for (const { color, center, opacity } of copiesOf(mark, marks.paint(mark), marks.look, ground)) {
        drawn.push({ kind: marks.kind, label: mark.name, color, center, opacity, radius: mark.radius });
      }
    }
  }
  return drawn;
}

/** One copy of a mark for text to stand on: in the scene's own frame, at its badge's place. */
export interface MarkSpot { label: string; center: Vec3; radius: number; own: boolean }

/** Every copy drawn on frame `index`, each moved by as far as the marker layer has it stand from its place (`MarkerLayers.shifts`). */
export function markSpots(layers: readonly SceneLayer[], ground: MarkGround, index: number, shifts: Record<string, Vec3>): MarkSpot[] {
  return layers.flatMap(({ marks }) => marks ? marksOn(marks, index).flatMap((mark) => {
    const shift = shifts[mark.name] ?? [0, 0, 0], anchor = mark.badgeAt ?? mark.center;
    return copiesOf(mark, marks.paint(mark), marks.look, ground).map((copy, order) => ({
      label: mark.name,
      center: copy.center.map((value, axis) => value + shift[axis] + anchor[axis] - mark.center[axis]) as Vec3,
      radius: mark.radius,
      own: order === 0,
    }));
  }) : []);
}

