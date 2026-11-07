import type { Cell, SceneDocument, Settings } from "../../types";
import type { DrawnGroup } from "../drawn";
import type { PackedGroup } from "../packed-groups";
import { unpackGroups } from "../packed-groups";
import type { PreparedGeometry } from "./prepared-geometry";
import type { PreparedRows } from "./prepared-rows";

export interface PreparedScene {
  fit?: { all: import("./viewer-fit").FitSummary | null; central: import("./viewer-fit").FitSummary | null };
  settings: string;
  groups: PackedGroup[];
  cells: Cell[];
  rows: { atoms: PreparedRows; sticks: PreparedRows; sealed?: PreparedRows; mixed: boolean }[];
  geometry: PreparedGeometry;
}
const prepared = new WeakMap<SceneDocument, { data: PreparedScene; groups: DrawnGroup[] }>();
export function adoptPreparedScene(document: SceneDocument, data: PreparedScene): void {
  prepared.set(document, { data, groups: unpackGroups(data.groups) });
}
export function preparedScene(document: SceneDocument, settings: Settings) {
  const known = prepared.get(document);
  return known?.data.settings === JSON.stringify(settings) ? known : undefined;
}
