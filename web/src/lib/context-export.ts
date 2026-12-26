/** Export periodic instances from the same rows the renderer consumes. */
import type { SceneDocument, Settings, Vec3 } from "../types";
import { drawnGroups, groupOpacity } from "../viewer/drawn";
import { atomRows, bondRows, positionedBondRow, type BondRow } from "../viewer/rows";
import { frameRows } from "../viewer/shapes";
import { boxOfSites, travelsOf } from "../viewer/travelling";
import type { DrawnMark } from "../viewer/marks";

export interface DisplayPrimitive {
  start: Vec3;
  end?: Vec3;
  radius: number;
  color: number;
  alpha: number;
}

export function contextPrimitives(document: SceneDocument, settings: Settings, positions: Vec3[],
  marks: readonly DrawnMark[]): DisplayPrimitive[] {
  const { groups, cells } = drawnGroups(document, settings), travels = travelsOf(document, settings);
  travels?.settle(boxOfSites((site) => positions[site]), [], (site) => positions[site]);
  const out: DisplayPrimitive[] = [];
  const point = (site: number, offset: readonly number[]): Vec3 =>
    positions[site].map((v, axis) => v + offset[axis]) as Vec3;
  for (const group of [...groups, ...(travels?.groups ?? [])]) {
    const alpha = groupOpacity(settings, document, group);
    atomRows(group, document, settings).forEach((atom) => {
      if (alpha > 0) out.push({ start: point(atom.site, atom.offset), radius: atom.radius, color: atom.color, alpha });
    });
    bondRows(group, document, settings, false, travels?.groupOf).forEach((bond) => {
      const { start, end } = positionedBondRow(bond, positions);
      const middle = start.map((v, axis) => (v + end[axis]) / 2) as Vec3;
      if (alpha > 0) out.push(
        { start, end: middle, radius: bond.radius, color: bond.startColor, alpha },
        { start: middle, end, radius: bond.radius, color: bond.endColor, alpha });
    });
  }
  for (const marker of marks) {
    out.push({ start: marker.center, radius: marker.radius,
      color: Number.parseInt(marker.color.replace("#", ""), 16), alpha: marker.opacity });
  }
  const frame = frameRows(document, settings, cells, positions);
  for (const edge of frame.edges) out.push({ start: edge.start, end: edge.end,
    radius: 0.015, color: 0x8f8f8f, alpha: edge.opacity });
  for (const stick of frame.sticks) {
    const row: BondRow = {
      start: stick.start, end: stick.end, offset: stick.offset, endOffset: stick.endOffset,
      radius: stick.radius, startColor: 0, endColor: 0, alpha: 1,
      guideSite: stick.guideSite, guideOffset: stick.guideOffset, lateral: stick.lateral,
      from: stick.from, to: stick.to,
    };
    const placed = positionedBondRow(row, positions);
    out.push({ start: placed.start,
      end: placed.end, radius: stick.radius,
      color: Number.parseInt(stick.color.replace("#", ""), 16), alpha: stick.opacity });
  }
  return out;
}
