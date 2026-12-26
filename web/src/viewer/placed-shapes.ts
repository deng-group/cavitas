import type { SceneDocument } from "../types";
import { blockFloats } from "../document/codec";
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
