import type { Cell, SceneDocument, Settings } from "../../types";
import type { DrawnGroup } from "../drawn";
import type { PackedGroup } from "../packed-groups";
import { unpackGroups } from "../packed-groups";
import type { PreparedGeometry } from "./prepared-geometry";
import type { PreparedRows } from "./prepared-rows";

export interface PreparedScene {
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
/** Whether every row is still on the page: once a pane's card holds them the page lets them go (`letGoRows`), and another pane of the document builds its own. */
const rowsKept = ({ rows }: PreparedScene): boolean =>
  rows.every(({ atoms, sticks, sealed }) => [atoms, sticks, sealed].every((one) => !one?.length || one.texels));
/** The scene prepared for `document` off the page, for panes opened with the settings it was prepared for while its rows are here. */
export function preparedScene(document: SceneDocument, settings: Settings) {
  const known = prepared.get(document);
  return known?.data.settings === JSON.stringify(settings) && rowsKept(known.data) ? known : undefined;
}
