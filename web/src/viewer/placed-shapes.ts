import { motionDamping } from "../lib/cell-damping";
import { cellOrigin } from "./origin";
import type { SceneDocument } from "../types";
import type { CavityDocument, CavityOverride, Cell, Settings } from "../types";
import { planeOf } from "./cut-plane";
import { muted } from "../lib/color";
import { cavitiesOnFrame, cavityTrack, searchedFrame } from "../state/cavity-track";
import { cavityPaint } from "./cavity-paint";
import { blockFloats } from "../document/codec";
import type { RegionVolume } from "./gl/region-layer";
import type { HullMesh } from "./shape-hulls";
import type { Ball } from "./arrows";
import type { LabelSpec } from "./labels";

/**
 * Shapes placed by hand (`cavitas/studio/shapes.py`): lit triangles drawn with the coordination polyhedra, once each,
 * where Python put them, and each one's text set beside it as a `text=` label is set beside its atoms.
 */

/** Every shape's triangles, as the polyhedra layer draws a hull. */
export function shapeMeshes(document: SceneDocument): HullMesh[] {
  return (document.shapes ?? []).map((shape) => ({
    color: shape.color,
    opacity: shape.opacity,
    positions: Float32Array.from(blockFloats(shape.positions)),
    normals: Float32Array.from(blockFloats(shape.normals)),
    ...(shape.sides === "both" ? { sides: "both" as const } : {}),
    ...(shape.colors ? { colors: Float32Array.from(blockFloats(shape.colors)) } : {}),
  }));
}

/**
 * In region mode, every cavity's region (`gl/region-layer.ts`): a followed sequence's regions frame by frame, each
 * region in the colour its cavity has on that frame, or else the regions of the frame the scene opened on.
 *
 * In channel mode the same regions turned inside out: the cell is filled with one solid wherever no drawn region is,
 * so each cavity is the empty channel it cuts through it, the solid in `channelWallColor`.
 */
export function regionVolume(document: SceneDocument, settings: Settings, drawn: readonly Cell[] = [],
                             overrides: Record<string, CavityOverride> = {}): RegionVolume | null {
  if (!settings.showCavities || settings.cavityMode === "spheres") return null;
  const cut = planeOf(document.lattice, settings, drawn);
  const opacity = Math.max(settings.cavityOpacity, 0.05);
  const inverse = settings.cavityMode === "channels"
    ? { color: muted(settings.channelWallColor, settings.saturation), opacity } : undefined;
  // A region is its lead cavity's colour under the scheme the panel chose (`cavityPaint`), as its badge is: by size,
  // the free radius read off the scale. A cavity hidden or recoloured on the Cavities tab is hidden or recoloured in
  // its region too, and drawn at its own opacity there. Every cell but the stored one is faded, as a sphere's copies
  // are. The channels have no list to hide one from, so every one is cut: a cavity hidden before the switch is not filled.
  const scheme = cavityPaint(document, settings);
  const paint = (label: string | null | undefined, lead: CavityDocument | undefined, color: string | null | undefined) => {
    if (inverse) return { tone: "#ffffff", opacity };
    const own = label ? overrides[label] : undefined;
    const drawn = own?.color ?? (lead ? scheme.colorOf(lead) : color);
    const tone = own?.hidden || !drawn ? null : muted(drawn, settings.saturation);
    return { tone, opacity: own?.opacity ?? opacity };
  };
  const copy = settings.periodicCavityOpacity ?? opacity * settings.periodicOpacity;
  const cells = (drawn.length ? drawn : [{ offset: [0, 0, 0], central: true }])
    .filter((cell) => cell.central || settings.showPeriodicCavities)
    .map((cell) => ({ offset: [...cell.offset], opacity: cell.central ? 1 : copy / opacity }));
  // The regions and the channels are outlined on the screen as a drawing outlines a 3-D shape, by their own settings,
  // not the spheres' rim (`spec/rendering/cavities.md`).
  const outline = settings.regionOutline === "none" ? null : {
    edges: settings.regionOutline === "edges",
    creases: settings.regionCrease,
    width: Math.min(8, Math.max(0.5, settings.regionOutlineWidth)),
    color: settings.regionOutlineColor === null ? null : muted(settings.regionOutlineColor, settings.saturation),
    opacity: Math.min(1, Math.max(0, settings.regionOutlineOpacity)),
  };
  const perFrame = cavityTrack(document)?.regions;
  if (perFrame) {
    return {
      matrix: document.lattice.matrix, origin:cellOrigin(settings), cut,
      cells,
      outline,
      inverse,
      frames: Array.from({ length: document.frames?.count ?? perFrame.length }, (_, frame) => {
        const regions = perFrame[searchedFrame(document, frame)];
        if (!regions) return null;
        const onFrame = new Map(cavitiesOnFrame(document, frame, motionDamping(settings)).map((cavity) => [cavity.label, cavity]));
        const painted = regions.labels.map((label) => {
          const lead = label ? onFrame.get(label) : undefined;
          return paint(label, lead, lead?.color);
        });
        return { grid: regions.grid, labels: regions.labels, colors: painted.map((one) => one.tone), opacities: painted.map((one) => one.opacity) };
      }),
    };
  }
  const own = document.cavityRegions;
  if (!own?.grid) return null;
  const leads = new Map(document.cavities.map((cavity) => [cavity.label, cavity]));
  const painted = own.regions.map((region) => paint(region.label, leads.get(region.label), region.color));
  return { matrix: document.lattice.matrix, origin:cellOrigin(settings), cells, outline, inverse, cut,
    frames: [{ grid: own.grid, colors: painted.map((one) => one.tone), opacities: painted.map((one) => one.opacity) }] };
}

/**
 * The labels of the shapes that carry text, each naming its shape by its place in `document.shapes`. A shape whose
 * `leader` is false has its text centred on it (a line's on its middle): `at` [0, 0], with no search.
 */
export function shapeLabels(document: SceneDocument): LabelSpec[] {
  return (document.shapes ?? []).flatMap((shape, at) => shape.text === undefined ? [] : [{
    text: shape.text,
    sites: [],
    runs: shape.runs ?? [],
    color: shape.textColor ?? null,
    size: shape.textSize ?? 12,
    margin: shape.textMargin ?? 4,
    leader: shape.leader ?? true,
    at: shape.leader === false ? [0, 0] as [number, number] : null,
    shape: at,
    ...(shape.textHalo !== undefined ? { halo: shape.textHalo } : {}),
    ...(shape.textHaloWidth ? { haloWidth: shape.textHaloWidth } : {}),
  }]);
}

/** Each shape as the ball a label keeps clear of, in camera space, or null where it stands behind the camera. */
export function shapeBalls(document: SceneDocument, inCamera: (point: [number, number, number]) => [number, number, number],
  behind: (point: [number, number, number]) => boolean): (Ball | null)[] {
  return (document.shapes ?? []).map((shape) => {
    const at = inCamera(shape.center);
    return behind(at) ? null : { site: -1, at, radius: shape.radius, faint: false };
  });
}
