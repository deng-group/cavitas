import { Matrix4, Vector3, type OrthographicCamera, type PerspectiveCamera } from "three";
import type { SceneDocument, Settings, SitePoints, Vec3 } from "../types";
import type { Frames } from "../state/playback";
import { drawStyleFor } from "../lib/draw-style";
import { readableInk } from "../lib/color";
import { atomRadius, groupOpacity, type DrawnGroup } from "./drawn";
import { planArrows, type ArrowMark, type Ball, type Lens, type Omitted, type Rod } from "./arrows";
import { paintArrows } from "./arrow-paint";
import { legendInk, type LegendInk, type MarkKind } from "./arrow-legend";
import { planLabels, type LabelMark, type LabelSpec, type Unlabelled } from "./labels";
import { linesOf, measureLabel, measureRuns, paintLabels } from "./label-paint";
import { paintAtomText, planAtomText, type AtomTextMark, type Unprinted } from "./atom-text";
import { planCavityText, type CavityTextMark, type UnprintedCavity } from "./cavity-text";
import type { LabelRun } from "./labels";
import type { Viewer } from "./gl/viewer";
import { sitesOf } from "../document/sites";
import { shapeBalls, shapeLabels } from "./placed-shapes";

/**
 * The marks a picture inks over the frame on screen -- motion arrows, text
 * labels, then text printed on atoms and on cavity markers -- planned against
 * the one camera, spheres and sticks they share.
 * Arrows go first, since each belongs to one atom and has five places at most;
 * labels then keep clear of them (`labels.ts`).
 */

/** A group drawn fainter than this is seen through, so it hides no arrow. */
const SEE_THROUGH = 0.6;

export interface MarkScene {
  viewer: Viewer;
  document: SceneDocument;
  settings: Settings;
  groups: readonly DrawnGroup[];
  /** Where each site stands in the frame on screen. */
  positions: SitePoints;
  frames: Frames | null;
  index: number;
  /**
   * The canvas width, in CSS pixels, the plan is measured in: a capture enlarges
   * the canvas before planning, and its marks keep the sizes they have at the
   * page's own width.
   */
  across?: number;
  /** Every cavity marker drawn, in the scene's own frame (`cavitySpots`), for text printed on them. */
  cavities?: readonly { label: string; center: Vec3; radius: number; own: boolean }[];
}

export type MarkPlan = {
  marks: ArrowMark[];
  omitted: Omitted[];
  labels: LabelMark[];
  unlabelled: Unlabelled[];
  atomText: AtomTextMark[];
  unprinted: Unprinted[];
  /** Text printed at the centre of cavity markers. */
  cavityText: CavityTextMark[];
  /** Text moved off a centre a nearer cavity's text holds, placed with the labels, on a leader. */
  cavityLabels: LabelMark[];
  cavitiesUnprinted: UnprintedCavity[];
  /** Where a saved picture stood its legend, in CSS pixels on the uncropped picture. */
  legend?: { left: number; top: number; width: number; height: number; kinds: MarkKind[] };
};

/** The arrows and labels of the frame on screen, seen by the camera as it stands. */
export function markPlan({ viewer, document, settings, groups, positions, frames, index, across, cavities = [] }: MarkScene): MarkPlan {
  const moving = !!frames && frames.count >= 2;
  const given = document.arrows ?? [];
  const specs = moving ? given : given.filter((spec) => spec.direction);
  const untangented: Omitted[] =
    specs.length < given.length ? [{ site: -1, reason: "the scene has no neighbouring frames to take a tangent from; give direction=" }] : [];
  const labelSpecs = [...(document.text ?? []), ...shapeLabels(document)];
  const atomSpecs = document.atomText ?? [];
  const cavitySpecs = document.cavityText ?? [];
  if (!specs.length && !labelSpecs.length && !atomSpecs.length && !cavitySpecs.length) {
    return { ...EMPTY_PLAN, omitted: untangented };
  }
  const { inCamera, behind, lens, toCamera } = sceneLens(viewer, across);

  const before = moving ? frames.frame(Math.max(0, index - 1)) : null;
  const after = moving ? frames.frame(Math.min(frames.count - 1, index + 1)) : null;
  const gap = moving ? Math.min(frames.count - 1, index + 1) - Math.max(0, index - 1) : 1;
  const tangent = (site: number): Vec3 | null => {
    if (!before || !after) return null;
    const at = site * 3;
    const world = new Vector3(after[at] - before[at], after[at + 1] - before[at + 1], after[at + 2] - before[at + 2]).divideScalar(gap);
    const reach = world.length();
    if (!(reach > 0)) return null;
    world.transformDirection(toCamera).multiplyScalar(reach);
    return [world.x, world.y, world.z];
  };
  const direct = (direction: Vec3): Vec3 => {
    const turned = new Vector3(direction[0], direction[1], direction[2]).transformDirection(toCamera);
    return [turned.x, turned.y, turned.z];
  };

  const { balls, rods, home, copies } = drawnBalls({ document, settings, groups, positions, inCamera, behind });
  const shapes = shapeBalls(document, inCamera, behind);
  for (const ball of shapes) if (ball) balls.push(ball);
  const edges = new Map<number, { color: string; through: boolean }>();
  for (const part of document.parts ?? []) {
    if (!part.edge) continue;
    for (const site of part.sites) edges.set(site, { color: part.edge.color, through: part.edge.through !== false });
  }
  const plan = specs.length
    ? planArrows({ specs, tangent, direct, sites: frames?.sites ?? sitesOf(document).length, home, balls, rods, lens, edge: (site) => edges.get(site) ?? null })
    : { marks: [], omitted: [] };
  const face = getComputedStyle(window.document.body).fontFamily || "sans-serif";
  const ruler = window.document.createElement("canvas").getContext("2d")!;
  const onCavities = cavitySpecs.length
    ? planCavityText({
        specs: cavitySpecs,
        spots: cavities.flatMap(({ center, ...spot }) => {
          const at = inCamera(center);
          return behind(at) ? [] : [{ ...spot, at }];
        }),
        lens,
        widthOf: (runs) => textWidth(runs, face, ruler),
        marks: plan.marks,
      })
    : { texts: [], beside: [], omitted: [] };
  const markerOf = new Map(onCavities.beside.map(({ spec, marker }) => [spec, marker]));
  const allLabels = [...labelSpecs, ...markerOf.keys()];
  const labelled = allLabels.length
    ? planLabels({
        specs: allLabels,
        group: (spec) => spec.cavity ? [markerOf.get(spec)!]
          : spec.shape !== undefined ? (shapes[spec.shape] ? [shapes[spec.shape]!] : []) : targetOf(spec, { home, copies, inCamera, behind, cavities }),
        taken: onCavities.texts.map(({ runs, at, size }) => {
          const width = textWidth(runs, face, ruler) * size;
          return { left: at[0] - width / 2, top: at[1] - size / 2, width, height: size };
        }),
        balls,
        rods,
        lens,
        marks: plan.marks,
        measure: (spec) => measureLabel(spec, face, ruler),
      })
    : { labels: [], omitted: [] };
  const printed = atomSpecs.length
    ? planAtomText({
        specs: atomSpecs,
        home,
        lens,
        widthOf: (runs) => textWidth(runs, face, ruler),
        symbols: new Map(
          plan.marks.filter((mark) => mark.kind !== "arrow" && mark.place === "on").flatMap((mark) => mark.sites.map((site) => [site, { at: mark.tail, ring: mark.ring }] as const)),
        ),
      })
    : { texts: [], omitted: [] };
  return {
    marks: plan.marks,
    omitted: [...untangented, ...plan.omitted],
    labels: labelled.labels.filter((label) => !label.spec.cavity),
    unlabelled: labelled.omitted,
    atomText: printed.texts,
    unprinted: printed.omitted,
    cavityText: onCavities.texts,
    cavityLabels: labelled.labels.filter((label) => label.spec.cavity),
    cavitiesUnprinted: onCavities.omitted,
  };
}

/** How the camera as it stands sees the scene: a point of the scene's frame in the camera's, whether it is behind, and the lens onto the canvas. */
export function sceneLens(viewer: Viewer, across?: number): { inCamera(point: Vec3): Vec3; behind(point: Vec3): boolean; lens: Lens; toCamera: Matrix4 } {
  viewer.project([0, 0, 0]);
  const camera = viewer.three as PerspectiveCamera | OrthographicCamera;
  const toCamera = new Matrix4().multiplyMatrices(camera.matrixWorldInverse, viewer.subject.matrixWorld);
  const inCamera = (point: Vec3): Vec3 => {
    const turned = new Vector3(point[0], point[1], point[2]).applyMatrix4(toCamera);
    return [turned.x, turned.y, turned.z];
  };
  const box = viewer.getCanvas().getBoundingClientRect();
  const shrink = across ? across / Math.max(1, box.width) : 1;
  const width = Math.max(1, box.width) * shrink;
  const height = Math.max(1, box.height) * shrink;
  const ortho = viewer.camera.ortho;
  const flatPerPixel = viewer.perPixel() / shrink;
  // A perspective camera draws nothing at or behind its own plane, and its scale there is negative.
  const behind = (point: Vec3): boolean => !ortho && point[2] >= -1e-6;
  const lens = {
    width,
    height,
    screen(point: Vec3): [number, number] {
      const projected = new Vector3(point[0], point[1], point[2]).applyMatrix4(camera.projectionMatrix);
      return [((projected.x + 1) / 2) * width, ((1 - projected.y) / 2) * height];
    },
    perPixel(point: Vec3): number {
      if (ortho) return flatPerPixel;
      return (-point[2] * 2 * Math.tan(((viewer.camera.fov / 2) * Math.PI) / 180)) / height;
    },
  };
  return { inCamera, behind, lens, toCamera };
}

/**
 * Every atom and bond drawn in front of the camera, in the camera's frame; each site's own copy (`home`: the central
 * cell's, or the outlined one when its part is outlined once) and all its copies. With `only`, the atoms of those
 * sites alone, and no bonds.
 */
export function drawnBalls({ document, settings, groups, positions, inCamera, behind, only }: {
  document: SceneDocument;
  settings: Settings;
  groups: readonly DrawnGroup[];
  positions: SitePoints;
  inCamera(point: Vec3): Vec3;
  behind(point: Vec3): boolean;
  only?: ReadonlySet<number>;
}): { balls: Ball[]; rods: Rod[]; home: Map<number, Ball>; copies: Map<number, Ball[]> } {
  const balls: Ball[] = [];
  const rods: Rod[] = [];
  const home = new Map<number, Ball>();
  const copies = new Map<number, Ball[]>();
  // A part outlined once (`edge_copies="one"`) has its marks on the copy it outlines.
  const outlined = new Map<number, Ball>();
  const homeUnoutlined = new Set<number>();
  for (const group of groups) {
    if (group.around) continue;
    // A faint group is still drawn, so its atoms are marked and covered; it only hides nothing.
    const faint = groupOpacity(settings, document, group) < SEE_THROUGH;
    const style = drawStyleFor(settings, document, group);
    const symbols = sitesOf(document);
    const drawnAt = (entry: { site: number; offset: Vec3 }): Vec3 | null => {
      const at = positions.at(entry.site);
      return at ? inCamera([at[0] + entry.offset[0], at[1] + entry.offset[1], at[2] + entry.offset[2]]) : null;
    };
    for (const entry of group.entries) {
      if (only && !only.has(entry.site)) continue;
      const at = drawnAt(entry);
      if (!at || behind(at)) continue;
      const ball = { site: entry.site, at, radius: atomRadius(symbols.symbol(entry.site), style.radii, style.scale, style.stick), faint };
      balls.push(ball);
      const each = copies.get(entry.site);
      if (each) each.push(ball);
      else copies.set(entry.site, [ball]);
      if (!group.context && !entry.completion && !entry.periodic && !home.has(entry.site)) {
        home.set(entry.site, ball);
        if (group.untraced) homeUnoutlined.add(entry.site);
      }
      if (group.part && !group.untraced && !outlined.has(entry.site)) outlined.set(entry.site, ball);
    }
    for (const stick of only ? [] : group.sticks) {
      const start = group.entries[stick.first];
      const end = stick.endEntry ?? group.entries[stick.second];
      const from = start && drawnAt(start);
      const to = end && drawnAt(end);
      if (from && to && !behind(from) && !behind(to)) rods.push({ sites: [start.site, end.site], from, to, radius: style.stick });
    }
  }
  for (const site of homeUnoutlined) {
    const ball = outlined.get(site);
    if (ball) home.set(site, ball);
  }
  return { balls, rods, home, copies };
}

/** A plan with nothing to ink. */
export const EMPTY_PLAN: MarkPlan = { marks: [], omitted: [], labels: [], unlabelled: [], atomText: [], unprinted: [], cavityText: [], cavityLabels: [], cavitiesUnprinted: [] };

/** Width of a text's runs at 1 px type, measured at 100 px where a face's rounding is lost. */
export function textWidth(runs: readonly LabelRun[], face: string, ruler: CanvasRenderingContext2D): number {
  return Math.max(...linesOf(runs).map((line) => measureRuns(line, 100, face, ruler, 600).width / 100));
}

/**
 * The drawn copy of a label's atoms that stands together: the first atom's own
 * copy (the outlined one when its part is outlined once), then for each other
 * atom the drawn copy nearest those already taken. A molecule wrapped across a
 * face is so labelled where it is drawn whole.
 */
export function together(spec: LabelSpec, home: ReadonlyMap<number, Ball>, copies: ReadonlyMap<number, Ball[]>): Ball[] {
  const first = spec.sites.find((site) => home.has(site)) ?? spec.sites.find((site) => copies.has(site));
  if (first === undefined) return [];
  const taken = [home.get(first) ?? copies.get(first)![0]];
  const sum = [...taken[0].at];
  for (const site of new Set(spec.sites)) {
    if (site === first) continue;
    const options = copies.get(site);
    if (!options) continue;
    const centre = sum.map((value) => value / taken.length);
    let pick = options[0];
    let nearest = Infinity;
    for (const ball of options) {
      const apart = Math.hypot(ball.at[0] - centre[0], ball.at[1] - centre[1], ball.at[2] - centre[2]);
      if (apart < nearest) {
        nearest = apart;
        pick = ball;
      }
    }
    taken.push(pick);
    for (let axis = 0; axis < 3; axis += 1) sum[axis] += pick.at[axis];
  }
  return taken;
}

/** Whether a scene's text needs the cavity markers drawn: text on them, or a label naming one. */
export function wantsCavities(document: SceneDocument): boolean {
  return !!(document.cavityText?.length || document.text?.some((spec) => spec.target && "cavity" in spec.target));
}

/**
 * What a label names, drawn in front of the camera, in camera space: its atoms where they stand together, a point of
 * the scene (a ball of no size), or a cavity's own marker (a ball of the marker's radius); empty when it is not drawn.
 */
export function targetOf(spec: LabelSpec, { home, copies, inCamera, behind, cavities }: {
  home: ReadonlyMap<number, Ball>;
  copies: ReadonlyMap<number, Ball[]>;
  inCamera(point: Vec3): Vec3;
  behind(point: Vec3): boolean;
  cavities: readonly { label: string; center: Vec3; radius: number; own: boolean }[];
}): Ball[] {
  const target = spec.target;
  if (!target) return together(spec, home, copies);
  const spot = "point" in target ? { center: target.point, radius: 0 } : cavities.find((one) => one.own && one.label === target.cavity);
  if (!spot) return [];
  const at = inCamera(spot.center);
  return behind(at) ? [] : [{ site: -1, at, radius: spot.radius }];
}

/** The picture's ink for those arrows and labels, or null when there are none. */
export function markInk(plan: MarkPlan, settings: Settings): ((painter: CanvasRenderingContext2D, pixels: number) => void) | null {
  if (!plan.marks.length && !plan.labels.length && !plan.atomText.length && !plan.cavityText.length && !plan.cavityLabels.length) return null;
  const ground = settings.background;
  const ink = readableInk(ground);
  const face = getComputedStyle(window.document.body).fontFamily || "sans-serif";
  const ruler = window.document.createElement("canvas").getContext("2d")!;
  return (painter, pixels) => {
    paintArrows(painter, plan.marks, { pixels, ink, ground });
    paintLabels(painter, [...plan.labels, ...plan.cavityLabels], { pixels, ink, ground, face });
    paintAtomText(painter, [...plan.atomText, ...plan.cavityText], { pixels, face, widthOf: (runs) => textWidth(runs, face, ruler) });
  };
}

/** The legend for those marks, when the scene asks for one and the picture inks any. */
export function arrowLegend(plan: MarkPlan, document: SceneDocument, settings: Settings): LegendInk | null {
  if (!document.arrowLegend) return null;
  const ground = settings.background;
  const face = getComputedStyle(window.document.body).fontFamily || "sans-serif";
  return legendInk(plan.marks, document.arrowLegend, { ink: readableInk(ground), ground, face });
}
