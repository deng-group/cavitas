/** A scene layer's regions as the march draws them: placed in the drawn cells, cut, and in the picture's own colours. */
import type { Regions } from "../engine/scene-layers";
import type { Cell, SceneDocument, Settings } from "../types";
import { planeOf } from "./cut-plane";
import type { RegionFrame, RegionVolume } from "./gl/region-types";
import { drawnColor } from "../lib/color";
import { cellOrigin } from "./origin";

/** Every cell but the stored one is faded, as a mark's copies are. */
export function regionVolume(regions: Regions, document: Pick<SceneDocument, "lattice">, settings: Settings, drawn: readonly Cell[] = []): RegionVolume {
  const { opacity, copies, outline, inverse } = regions;
  const copy = copies.opacity ?? opacity * settings.periodicOpacity;
  return {
    matrix: document.lattice.matrix,
    origin: cellOrigin(settings),
    cut: planeOf(document.lattice, settings, drawn),
    cells: (drawn.length ? drawn : [{ offset: [0, 0, 0], central: true }])
      .filter((cell) => cell.central || copies.cells)
      .map((cell) => ({ offset: [...cell.offset], opacity: cell.central ? 1 : copy / opacity })),
    outline: outline && { ...outline, color: outline.color === null ? null : drawnColor(outline.color, settings) },
    inverse: inverse && { color: drawnColor(inverse.color, settings), opacity },
    // Turned inside out, no region is seen: its colour only says it is one.
    frames: inverse ? regions.frames : regions.frames.map((frame): RegionFrame | null => frame && {
      ...frame, colors: frame.colors.map((color) => (color === null ? null : drawnColor(color, settings))) }),
  };
}
