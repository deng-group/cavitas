/**
 * What a feature may import from cavitas, built in or written outside: the names here, which an outside one gets from
 * `cavitas` (`src/index.ts` exports them all), and the panel's controls, which `api.ui` holds (`ui.ts`).
 * `scripts/engine-boundary.mjs` holds the built-in ones to it.
 */
export * as colormaps from "../engine/colormaps";
export { colorBar as legend, swatches as categoryLegend, tickTexts } from "../engine/legend";
export { plain, superscript, titled } from "../viewer/legend/blocks";
export { smoother } from "../engine/smoother";
export { smoothMarkerSeries } from "../engine/marker-smoothing";
export { drawnColor } from "../lib/color";
export { motionDamping } from "../lib/cell-damping";
export type { ColorBarEntry, LegendTick } from "../engine/legend";
export type { Block, Pen } from "../viewer/legend/blocks";
export type { ElementTextSpec } from "../engine/labels";
export type { LabelRun } from "../viewer/labels";
export type { SceneDocument, Settings } from "../library/types";
export type { LayerDescription } from "../engine/layers/schema";
export type * from "./types";
