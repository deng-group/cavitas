import type { SurfaceMet } from "./field-hit";
import type { ShownText } from "./live-text";
import { onlyRuntime, paneSlot, useRuntime, type Runtime } from "../state/runtime";
import { useEffect, useState } from "react";
import type { CellIndex, MarkFields, Vec3 } from "../types";
import type { Rect } from "./axes-layout";
import type { GroupLooks } from "./gl/scene";
import type { Viewer } from "./gl/viewer";
import type { CameraPreset } from "./camera";
import type { CameraFrame, CameraHome } from "./frame";
import type { ScreenshotOptions } from "./screenshot";
import type { MarkPlan } from "./mark-scene";
import type { Placed } from "./legend/blocks";
import type { Fitted, Omitted } from "./legend/legend";
import type { TargetItem } from "./covering";
import type { CoveringOptions } from "./covering-live";

/**
 * The viewport's imperative surface, for the panels around it.
 *
 * A screenshot and a camera preset act on the live canvas, which React state
 * cannot describe: what is captured is the framing the mouse left behind, not a
 * scene rebuilt from the settings. Those actions are exposed as calls rather
 * than modelled as state, and the handle is how a panel reaches them.
 */
export interface ViewerHandle {
  viewer: Viewer;
  host: HTMLElement;
  /** The atom of a points scene under a point of the canvas, in CSS pixels from its top left; null over none, and for any other scene. */
  pointsAtom(x: number, y: number): { site: number; image: CellIndex; centre: Vec3; radius: number } | null;
  /** The nearest level surface of a layer along a line of sight, and how far along it is met; null where none is. */
  surfaceAt(from: Vec3, ray: readonly number[]): SurfaceMet | null;
  /** Whether the scene draws each atom once, on its own path, with no copies in the cells around: as points. */
  drawnOnce(): boolean;
  /** How large an atom of this site is drawn, in Å. */
  radiusOf(site: number): number;
  screenshot(options: ScreenshotOptions): Promise<string>;
  preset(preset: CameraPreset): void;
  /** Frame the scene again; `keepCamera` then puts back the turn, pan and zoom it had. */
  fit(centralOnly: boolean, keepCamera?: boolean): void;
  /** The centroid of the atoms currently drawn at alpha 1. */
  rotationCenter(): Vec3 | null;
  /**
   * Every atom the scene is currently drawing, in world coordinates.
   *
   * What a click is tested against and what the depth cue measures the
   * structure's own thickness from, exposed because a driver measuring the
   * scene from outside has no other way to ask where an atom is: the positions
   * live in a texture on the card and the instances carry indices into it.
   */
  drawnPoints(): readonly Vec3[];
  /**
   * How far each mark of the scene layers stands from its own place.
   *
   * Zero for every marker except during a step between two members, where a
   * matched one slides in from the place the member before put it. Exposed
   * for the same reason `drawnPoints` is: the offset lives on a scene graph
   * node and there is nothing on the page to read it off.
   */
  drawnShifts(): Record<string, Vec3>;
  /** How many atoms are fading in and out after the last rebuild (`viewer/fade.ts`). */
  fading(): { arriving: number; leaving: number; around: number; aroundAtoms: number; aroundInFront: number; looks: ({ kind: string } & GroupLooks)[] };
  /**
   * Move the camera to the angles, offset and zoom given, keeping the rest.
   *
   * The scene panel edits one field at a time, so a partial frame is the normal
   * case: typing an angle must not silently restate the zoom that was read out
   * of the viewer a frame ago and rounded on the way.
   */
  setCamera(values: Partial<CameraFrame>): void;
  /** Whether the viewport has established the framing those values use. */
  cameraReady(): boolean;
  /** Put the camera back where the scene opened: square on, centred, fitted. */
  resetCamera(): void;
  /** The camera as it stands, unrounded, for a script that has to reproduce it. Reported on the frame after a move. */
  camera(): CameraFrame;
  /**
   * The framing every camera number is measured from, as it stands now: never a frame behind the view, as `camera()`
   * can be. Null before the scene is framed.
   */
  home(): CameraHome | null;
  /** The motion arrows and labels a picture of the frame on screen would ink, and the ones it leaves out. */
  marks(): MarkPlan;
  /** The arrows and labels the last saved picture inked, in that picture's CSS pixels, or null before one. */
  paintedMarks(): MarkPlan | null;
  /** The key `legend=` asks for as a picture would draw it now, or as the last saved picture drew it; null when there is none. */
  legend(which: "live" | "painted"): LegendReport | null;
  /** Molecules of a part outlined once (`edge_copies="one"`) of which no whole copy is drawn, so every piece keeps the edge. */
  outlineFragments(): { part: string; sites: number[] }[];
  /** The lattice box as the camera stands, in CSS pixels of the canvas: its projected corners' bounds. */
  cellBox(): Rect;
  /**
   * Lay these over the document's own arrows, legends and text for every picture from now on. A picture reads
   * them only when it inks its marks, so nothing is drawn or rebuilt: a script sizes its marks from `cellBox` and
   * hands them to the page it measured, rather than opening a second page to draw them.
   */
  setMarks(marks: MarkFields): void;
  /** The text of every labelled object the live canvas shows now, centred on its anchor (`live-text.ts`). */
  shownText(): ShownText[];
  /** What stands in front of `target` on the canvas now, as `spec/figure/covering.md` reports it; refused by a thrown error. */
  covering(target: TargetItem | TargetItem[], options?: CoveringOptions): Record<string, unknown>;
}

/** A key as drawn: its size and every piece's place in CSS pixels of the key, and what it left out with why. */
export interface LegendReport {
  width: number;
  height: number;
  entries: Placed[];
  omitted: Omitted[];
  /** Under `layout: "auto"`: the box, the size chosen, whether it fits, and the layout that won. */
  fit?: Fitted;
}

const handles = paneSlot(() => ({
  current: null as ViewerHandle | null,
  listeners: new Set<(handle: ViewerHandle | null) => void>(),
  viewListeners: new Set<(view: number[]) => void>(),
}));

/** The current imperative viewer, for non-React bridges such as a linked window. */
export function currentViewerHandle(runtime: Runtime = onlyRuntime()): ViewerHandle | null {
  return handles(runtime).current;
}

/** Watch the imperative viewer without subscribing a React component. */
export function subscribeViewerHandle(
  listener: (handle: ViewerHandle | null) => void,
  runtime: Runtime = onlyRuntime(),
): () => void {
  const slot = handles(runtime);
  slot.listeners.add(listener);
  listener(slot.current);
  return () => slot.listeners.delete(listener);
}

export function setViewerHandle(handle: ViewerHandle | null, runtime: Runtime = onlyRuntime()): void {
  const slot = handles(runtime);
  slot.current = handle;
  for (const listener of slot.listeners) listener(handle);
}

export function useViewerHandle(): ViewerHandle | null {
  const runtime = useRuntime();
  const [handle, setHandle] = useState(() => handles(runtime).current);
  useEffect(() => {
    return subscribeViewerHandle(setHandle, runtime);
  }, [runtime]);
  return handle;
}

/**
 * Hear every change of view, as the view quaternion the viewer reports.
 *
 * The viewer has one callback slot, and two gizmos chaining onto it lost each
 * other's callback whenever the one that chained first unmounted first. The
 * viewport owns the slot and hands every change to whoever is listening here.
 */
export function subscribeView(listener: (view: number[]) => void, runtime: Runtime = onlyRuntime()): () => void {
  const { viewListeners } = handles(runtime);
  viewListeners.add(listener);
  return () => viewListeners.delete(listener);
}

export function announceView(view: number[], runtime: Runtime = onlyRuntime()): void {
  for (const listener of handles(runtime).viewListeners) listener(view);
}

