

import { useScene } from "../state/store";

import { clamp } from "../lib/math";

import { type PickedAtom } from "../state/picked";

import { type BoxDrag } from "./controls";

import { frameCoordinates, sceneFrames, usePlayback } from "../state/playback";

import { onlyRuntime, type Runtime } from "../state/runtime";

import { drawStyleFor } from "../lib/draw-style";

import { draggedOffset, settleBox, slideBox } from "./box-slide";

import { blockEdges, edgeAt, edgeCursor, edgeDrag, type BlockEdge, type EdgeDrag } from "./edge-repeat";

import type { Viewer } from "./gl/viewer";

import { type DrawnScene } from "./gl/scene";

import { atomRadius, groupOpacity } from "./drawn";

import type { CellIndex, SceneDocument, Settings, SitePoints, Vec3 } from "../types";
import { sitesAt, sitesOf } from "../document/sites";

/**
 * The scene on screen, and the one place the renderer is spoken to.
 *
 * Everything in `viewer/gl/` is reached from here and from nowhere else: the
 * viewer is created once, the draw groups and the layers standing among them
 * are rebuilt when what they are drawn from changes, and one animation frame
 * carries every change that arrived in it. What is *drawn* is decided by
 * `viewer/drawn.ts` and `viewer/shapes.ts`, neither of which knows a renderer
 * exists.
 *
 * **One draw per animation frame, however many things asked for one.** A single
 * change to the settings can reach the atoms, the frame and the markers at
 * once, and a display shows one frame at a time. The old distinction between
 * re-meshing and merely drawing is gone with the renderer that had it: nothing
 * here rebuilds geometry to draw a frame, so there is one kind of request.
 */

import { FOG_MAX, FOG_STEP } from "../settings/constants";

export { FOG_MAX, FOG_STEP };
/** Alt and the wheel: a signed number of steps towards or away from a foggier scene. */
export function stepFog(steps: number, runtime: Runtime = onlyRuntime()): void {
  const level = clamp(useScene.of(runtime).getState().settings.fog + steps * FOG_STEP, 0, FOG_MAX);
  useScene.of(runtime).getState().patch({ fog: level });
}
/** One frame at sixty a second, below which a slide has nothing left to draw. */
export const FRAME_MS = 16;
export { MEASURED_BY_BRICKS } from "./gl/detail-box-range";
/**
 * A ref whose value may be handed over as a way to work it out, worked out
 * the first time somebody reads it and never if nobody does.
 */
/**
 * While the Lattice box page is open, the drag that moves the box: the world
 * displacement since the drag began becomes a fractional one added to the offset
 * it began at, each axis wrapped into −½..½ (Shift snaps to 0.01), handed to
 * `slideBox` at most once an animation frame.
 */
export function boxMover(runtime: Runtime): BoxDrag | null {
  const state = useScene.of(runtime).getState();
  if (!state.boxPage) return null;
  const start = state.boxDraft ?? state.settings.window.offset;
  const inverse = state.document.lattice.inverse;
  let frame = 0;
  let next: Vec3 = start;
  return {
    move(world, snap) {
      next = draggedOffset(start, inverse, world, snap);
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        slideBox(runtime, next, true);
      });
    },
    end() {
      window.cancelAnimationFrame(frame);
      frame = 0;
      slideBox(runtime, next, true);
      settleBox(runtime);
    },
  };
}
/**
 * The outer edge of the drawn cells under the pointer, while edges may be dragged to repeat the cell: the setting
 * is on, the edges are drawn, and neither the Lattice box nor the Cut plane page has the drag.
 */
export function edgeUnder(runtime: Runtime, viewer: Viewer, clientX: number, clientY: number, reach: number): BlockEdge | null {
  const { settings, document, boxPage, cutPage } = useScene.of(runtime).getState();
  if (!settings.dragCellEdges || !settings.showUnitCell || boxPage || cutPage || !document.lattice?.matrix) return null;
  const box = viewer.getCanvas().getBoundingClientRect();
  return edgeAt(blockEdges(document.lattice, settings), (point) => viewer.project(point), { x: clientX - box.left, y: clientY - box.top }, reach);
}

/** The arrow an outer cell edge under the pointer shows, pointing out of the block, or null off every edge. */
export function edgeHoverCursor(runtime: Runtime, viewer: Viewer, clientX: number, clientY: number, reach: number): string | null {
  const edge = edgeUnder(runtime, viewer, clientX, clientY, reach);
  if (!edge) return null;
  return edgeCursor(edge, useScene.of(runtime).getState().document.lattice, (point) => viewer.project(point));
}

/** The drag of the outer cell edge under the pointer, which repeats the cell along the face it is pulled out of. */
export function edgeGrip(runtime: Runtime, viewer: Viewer, clientX: number, clientY: number, reach: number): EdgeDrag | null {
  const edge = edgeUnder(runtime, viewer, clientX, clientY, reach);
  if (!edge) return null;
  const { settings, document, setRepeat } = useScene.of(runtime).getState();
  return edgeDrag(edge, document.lattice, settings.repeat, (point) => viewer.project(point), (axis, value, shift) => setRepeat(axis, value, shift));
}

/** The lattice box's colour while the Lattice box page is open. */
export const BOX_EDIT_COLOR = "#2f80ed";
/** How solid the cut plane's sheet is on its page: enough to see where it lies, not enough to hide what is behind it. */
export const CUT_SHEET_OPACITY = 0.16;
/**
 * Let go of a replaced layer once the one replacing it has been drawn.
 *
 * A material's shader program is released with the last material using it, so
 * a layer disposed before its replacement first draws takes the programs with
 * it and the replacement compiles them all again: that was most of what a box
 * move cost. Kept two animation frames, the old
 * layer hands its programs on.
 */
export function retire(layer: { dispose(): void } | null): void {
  if (!layer) return;
  requestAnimationFrame(() => requestAnimationFrame(() => layer.dispose()));
}
export const placedAt = new WeakMap<SceneDocument, { frame: number; document: SceneDocument }>();
/** Whether a moved box crops a sequence frame by frame: periodic context off. With it on, the whole run is laid out once (`sequenceFrames`); a chain is never cropped (`siteHomes`). */
export function cropsEachFrame(settings: Settings, runtime: Runtime): boolean {
  const frames = sceneFrames(runtime);
  return !settings.showPeriodicContext && !useScene.of(runtime).getState().document.residues && Boolean(frames && frames.count > 1);
}
/**
 * The document a moved box places its atoms by: with periodic context off, a
 * sequence's frame on screen, so the box holds the atoms inside it at that frame
 * and nothing else. The stored cell, a scene of one frame, and a run laid out
 * whole by periodic context place by the document itself.
 */
export function placedDocument(document: SceneDocument, settings: Settings, runtime: Runtime): SceneDocument {
  if (!cropsEachFrame(settings, runtime)) return document;
  const frame = usePlayback.of(runtime).getState().index;
  const known = placedAt.get(document);
  if (known?.frame === frame) return known.document;
  const coordinates = frameCoordinates(frame, undefined, runtime);
  const placed = { ...document, sites: sitesAt(document, coordinates) };
  placedAt.set(document, { frame, document: placed });
  return placed;
}
/**
 * How many coordinates periodic context reads to lay a run out whole. Past it
 * the run is drawn from its reference crop alone: every frame of the scale
 * target held at once would be terabytes. Laying out a long run in chunks off
 * the main thread is the standing work this marks.
 */
export const LAYOUT_BUDGET = 20_000_000;
/**
 * Every frame's coordinates, for periodic context to lay a moved box's run out
 * once: each frame cropped, and every image any frame shows drawn throughout.
 * One frame is read at a time, into the same points, and none is kept. A
 * fetched run has none here: it is laid out from the box its kernel says each
 * atom travels in.
 */
export function sequenceFrames(settings: Settings, runtime: Runtime): Iterable<readonly Vec3[]> | undefined {
  const frames = sceneFrames(runtime);
  if (!settings.showPeriodicContext || !frames || frames.stream || frames.count < 2 || frames.count * frames.sites > LAYOUT_BUDGET) return undefined;
  return {
    *[Symbol.iterator]() {
      let points: Vec3[] | undefined;
      for (let index = 0; index < frames.count; index += 1) yield (points = frameCoordinates(index, points, runtime));
    },
  };
}
export function deferred<T>(initial: T): { current: T; defer(work: () => T): void } {
  let value = initial;
  let pending: (() => T) | null = null;
  return {
    get current() {
      if (pending) {
        const work = pending;
        pending = null;
        value = work();
      }
      return value;
    },
    set current(next: T) {
      value = next;
      pending = null;
    },
    defer(work) {
      pending = work;
    },
  };
}
/**
 * Every atom the scene draws, as a click is tested against it: where it is,
 * how large, and which site and copy it is. An atom drawn invisible, or one
 * this frame does not hold, has radius 0 and is never picked.
 */
export function drawnAtoms(
  scene: DrawnScene,
  positions: SitePoints,
  settings: Settings,
  document: SceneDocument,
  present: Uint8Array | null,
): { points: Vec3[]; radii: number[]; atoms: PickedAtom[] } {
  const points: Vec3[] = [];
  const radii: number[] = [];
  const atoms: PickedAtom[] = [];
  const { inverse } = document.lattice;
  for (const group of scene.groups) {
    const shown = groupOpacity(settings, document, group) > 0;
    const style = drawStyleFor(settings, document, group);
    const symbols = sitesOf(document);
    for (const entry of group.entries) {
      const at = positions.at(entry.site);
      if (!at) continue;
      const { offset } = entry;
      points.push([at[0] + offset[0], at[1] + offset[1], at[2] + offset[2]]);
      radii.push(
        shown && (!present || present[entry.site])
          ? atomRadius(symbols.symbol(entry.site), style.radii, style.scale, style.stick)
          : 0,
      );
      // The copy's cell, read off its offset: every copy is drawn a whole
      // number of lattice vectors from its site.
      const image = [0, 1, 2].map((column) =>
        Math.round(offset[0] * inverse[0][column] + offset[1] * inverse[1][column] + offset[2] * inverse[2][column]) || 0,
      ) as CellIndex;
      atoms.push({ site: entry.site, image, offset: [offset[0], offset[1], offset[2]] });
    }
  }
  return { points, radii, atoms };
}
/** A background colour as the three floats the fog uniform wants. */
export function channelsOf(color: string): [number, number, number] {
  const value = color.replace("#", "");
  const full = value.length === 3 ? value.split("").map((c) => c + c).join("") : value;
  const packed = Number.parseInt(full, 16);
  if (!Number.isFinite(packed)) return [1, 1, 1];
  return [((packed >> 16) & 255) / 255, ((packed >> 8) & 255) / 255, (packed & 255) / 255];
}
/** Points as the flat triples a texture upload wants. */
export function flatten(points: SitePoints): Float32Array {
  const flat = new Float32Array(points.length * 3);
  for (let site = 0; site < points.length; site += 1) {
    const point = points.at(site);
    if (point) flat.set(point, site * 3);
  }
  return flat;
}
/** Points as a list, which a step between two members is worked out on. */
export function listOf(points: SitePoints): readonly Vec3[] {
  return Array.isArray(points) ? points : Array.from({ length: points.length }, (_, site) => points.at(site)!);
}
/** Whether two sets of points stand in the same places, site for site, to 1e-8 Å. */
export function samePoints(settled: SitePoints, positions: SitePoints): boolean {
  if (settled.length !== positions.length) return false;
  for (let site = 0; site < settled.length; site += 1) {
    const was = settled.at(site);
    const now = positions.at(site)!;
    if (was && !was.every((value, axis) => Math.abs(value - now[axis]) < 1e-8)) return false;
  }
  return true;
}
/** Part way from one set of positions to another, written into a scratch list. */
export function blendPoints(
  from: readonly Vec3[],
  to: readonly Vec3[],
  phase: number,
  into?: Vec3[],
): Vec3[] {
  const out = into ?? new Array<Vec3>(from.length);
  for (let site = 0; site < from.length; site += 1) {
    out[site] = [
      from[site][0] + (to[site][0] - from[site][0]) * phase,
      from[site][1] + (to[site][1] - from[site][1]) * phase,
      from[site][2] + (to[site][2] - from[site][2]) * phase,
    ];
  }
  return out;
}