import { onlyRuntime, type Runtime } from "../state/runtime";
import type { Cell, CavityOverride, Pose, SceneDocument, Settings, Vec3 } from "../types";
import { drawnCells } from "./cells";
import { drawnMarks } from "../viewer/marks";
import { sceneLayersFor } from "../state/scene-layers";
import { elementHex } from "./colors";
import { muted } from "./color";
import { sizesFor } from "./sizes";
import { contextPrimitives, type DisplayPrimitive } from "./context-export";
import { positionsFor } from "../state/pose-records";
import { frameCoordinates, usePlayback } from "../state/playback";
import { sitesOf } from "../document/sites";

/**
 * What the panel tells Python it drew, when Python is the one saving.
 *
 * A model is meant to be the picture. Which cells are up and how faded each is,
 * where every cavity marker was put, the palette the elements were drawn in and
 * the sizes the sliders were left at are all decided here, in the renderer, so
 * they travel with the request rather than being guessed at the far end. See
 * `lib/pythonExport.ts` for the channels this goes down, and
 * `cavitas/studio/panel_export.py` for what is made of it.
 */

/**
 * Bumped when a field's *meaning* changes; Python refuses a version it predates.
 *
 * Adding a field is not a bump. An older page simply omits it and the reader's
 * own default stands in, which describes the drawing that page actually made;
 * refusing it instead would take a working save away to avoid a setting nobody
 * had moved. It is a bump when a field that was already travelling starts
 * meaning something else, because then the reader's default is a lie.
 *
 * `cavitas/studio/panel_export.py` is held to this number by a test, after a
 * release in which the two disagreed and every save from the panel was refused.
 */
export const PANEL_EXPORT_VERSION = 4;

/**
 * What Python is being asked to write.
 *
 * A model and a structure are built at that end from what the panel says it
 * drew. A file is already built at this end — a capture, a CIF — and only needs
 * somewhere on that machine to land, which is the same somewhere the other two
 * are offered.
 */
export type ExportKind = "model" | "structure" | "file";

export interface DrawingRequest {
  primitives?: DisplayPrimitive[];
  cells: { index: [number, number, number]; offset: Vec3; alpha: number; guestAlpha: number }[];
  markers: { label: string; color: string; center: Vec3; alpha: number; radius: number }[];
  showUnitCell: boolean;
  completeBondsAcrossFaces: boolean;
  colors: Record<string, string>;
  /** Which table sized the spheres, which the exporter has to size them from too. */
  atomRadii: string;
  guestAtomRadii: string;
  atomScale: number;
  guestAtomScale: number;
  stickRadius: number;
  guestStickRadius: number;
}

export interface ExportRequest {
  version: number;
  id: string;
  kind: ExportKind;
  format: string;
  name: string;
  poses: Record<string, Pose>;
  /** Which frame the poses were read against, in a scene carrying a sequence. */
  frame: number;
  scene?: DrawingRequest;
  /** Where on that machine to write it, as the panel's save dialog left it. */
  directory?: string;
  /** The bytes themselves, base64, for a file this page already built. */
  data?: string;
}

export interface PanelDrawing {
  document: SceneDocument;
  settings: Settings;
  overrides: Record<string, CavityOverride>;
  poses: Record<string, Pose>;
  fileName: string;
}

/**
 * The colour every element in the scene is currently drawn in.
 *
 * The table is cavitas's own and the same one Python writes a model from, so
 * this is no longer a reading taken off a renderer that may or may not have
 * loaded — it is the palette itself, with the page's own filter applied. See
 * `lib/colors.ts`.
 */
function palette(document: SceneDocument, saturation: number): Record<string, string> {
  const colors: Record<string, string> = {};
  for (const symbol of sitesOf(document).symbols()) {
    if (!colors[symbol]) colors[symbol] = muted(elementHex(symbol), saturation);
  }
  return colors;
}

/** How solid the guests standing in one cell are drawn, wherever that cell is. */
function guestAlpha(settings: Settings, cell: Cell): number {
  return settings.guestOpacity * (cell.central ? 1 : settings.periodicGuestOpacity);
}

/** Everything the scene draws, as numbers an exporter elsewhere can act on. */
export function drawingRequest({ document, settings, overrides, poses }: PanelDrawing, runtime: Runtime = onlyRuntime()): DrawingRequest {
  const cells = drawnCells(document.lattice, settings.repeat, settings.periodicOpacity);
  const layers = sceneLayersFor(runtime).of({ document, settings, overrides }).map(({ layer }) => layer);
  const marks = drawnMarks(layers, { document, settings, cells });
  const framework = sizesFor(settings, false);
  const guest = sizesFor(settings, true);
  const styledParts = document.parts?.some((part) => part.style && Object.keys(part.style).length);
  return {
    ...(document.periodicContext || settings.periodicContext === "manual" || styledParts ? { primitives: contextPrimitives(document, settings,
      document.frames ? frameCoordinates(usePlayback.of(runtime).getState().index, undefined, runtime) : positionsFor(document, poses), marks) } : {}),
    cells: cells.map((cell) => ({
      index: cell.index,
      offset: cell.offset,
      alpha: cell.opacity,
      guestAlpha: guestAlpha(settings, cell),
    })),
    markers: marks.map((marker) => ({
      label: marker.label,
      color: marker.color,
      center: marker.center,
      alpha: marker.opacity,
      radius: marker.radius,
    })),
    showUnitCell: settings.showUnitCell,
    completeBondsAcrossFaces: settings.completeBondsAcrossFaces,
    colors: palette(document, settings.saturation),
    // Resolved here rather than at the far end: whether a half of the scene is
    // drawn at sizes of its own is a state of the panel, and a model built from
    // six numbers has to be built from the six the picture actually used.
    atomRadii: framework.radii,
    guestAtomRadii: guest.radii,
    atomScale: framework.scale,
    guestAtomScale: guest.scale,
    stickRadius: framework.stick,
    guestStickRadius: guest.stick,
  };
}

/** One request to write one file, identified so its answer can be recognised. */
export function exportRequest(kind: ExportKind, format: string, panel: PanelDrawing, runtime: Runtime = onlyRuntime()): ExportRequest {
  return {
    version: PANEL_EXPORT_VERSION,
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    kind,
    format,
    name: panel.fileName,
    poses: panel.poses,
    frame: usePlayback.of(runtime).getState().index,
    // Only a model is drawn from the picture; a structure carries its poses and
    // a file carries itself.
    scene: kind === "model" ? drawingRequest(panel, runtime) : undefined,
  };
}
