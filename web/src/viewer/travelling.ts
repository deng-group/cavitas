/**
 * The drawn copies of the bodies that travel a cell or more in a fetched run (`spec/rendering/lattice-window.md`, "Bodies
 * that travel"): each on its own path, and beside it in every drawn cell its images reach into between the two frames on
 * screen. Images are whole cells from the path, so within a gap a copy slides along the run's own curve; which there are
 * changes only at a frame.
 */
import type { CellIndex, SceneDocument, Settings, Vec3 } from "../types";
import { drawnCells } from "../lib/cells";
import { cellOffset } from "../lib/math";
import { drawStyleFor } from "../lib/draw-style";
import { bondsOf } from "../document/bonds";
import { sitesOf } from "../document/sites";
import { bondKey, partBonds } from "./bond-rule";
import { keptEntries, planeOf } from "./cut-plane";
import { atomRadius, partOf, type DrawnGroup, type Entry } from "./drawn";
import { image, siteHomes } from "./origin";
import { drawnBlock } from "./periodic-context";
import type { Positions } from "./gl/positions";

/** How far past its box over a gap a body's curve may swing, Å. */
const SWING = 0.1;

/** Where a body is in a frame: writes its cartesian box, low corner then high, over `box`, widening what is there. */
export type BoxAt = (body: readonly number[], box: Float64Array) => void;

export interface Travels {
  readonly groups: readonly DrawnGroup[];
  has(site: number): boolean;
  /** The group an atom one of their sticks ends in is drawn by, as far as its style goes. */
  groupOf(entry: Entry): DrawnGroup | undefined;
  /** The copies for what `at` says of the frames on screen, and those of `picked`, wherever they go; atoms cut at `cutAt`. True where the groups changed. */
  settle(at: BoxAt, picked?: readonly Copy[], cutAt?: (site: number) => Vec3): boolean;
}

const widen = (box: Float64Array, axis: number, low: number, high: number): void => {
  box[axis] = Math.min(box[axis], low);
  box[axis + 3] = Math.max(box[axis + 3], high);
};

/** Boxes read off the atoms' own places. */
export const boxOfSites = (at: (site: number) => Vec3): BoxAt => (body, box) => {
  for (const site of body) at(site).forEach((value, axis) => widen(box, axis, value, value));
};

/** Boxes read off the frames `positions` holds, which of its textures holds which told by `bound`: a fetched frame comes with its tiles' boxes, and a body is a tile (`cavitas/studio/streams.py`). */
export function framedBoxes(positions: Positions, tileOf?: Int32Array) {
  const held = [-1, -1, -1, -1];
  return {
    bound(slot: number, frame: number): void { held[slot] = frame; },
    boxAt: (from: number, to: number): BoxAt => ([site], box) => {
      for (const frame of from === to ? [from] : [from, to]) {
        const tiles = positions.boxes[held.indexOf(frame)], tile = 6 * tileOf![site];
        if (tiles) for (let axis = 0; axis < 3; axis += 1) widen(box, axis, tiles[tile + axis], tiles[tile + axis + 3]);
      }
    },
  };
}

interface Copy { site: number; image: readonly number[] }
interface Tie { start: number; end: number; hop: CellIndex; strain: number; order: number }

/** The copies of `document`'s travelling bodies, one of each to start with; null where nothing travels or periodic context is off. */
export function travelsOf(document: SceneDocument, settings: Settings): Travels | null {
  const bodies = document.periodicContext?.travels;
  if (!bodies?.length || !settings.showPeriodicContext) return null;
  const { matrix, inverse } = document.lattice;
  const cells = drawnCells(document.lattice, settings.repeat, settings.periodicOpacity);
  const { lower, upper } = drawnBlock(cells, settings);
  const first = [0, 1, 2].map((axis) => Math.min(...cells.map((cell) => cell.index[axis])));
  const last = [0, 1, 2].map((axis) => Math.max(...cells.map((cell) => cell.index[axis])));
  const plane = planeOf(document.lattice, settings, cells);
  const homes = siteHomes(document, settings);
  const padding = settings.periodicContext === "manual" ? settings.boundaryPadding : 0;
  const travelling = new Set(bodies.flat());
  const guests = new Set(document.guestIndices), parts = partOf(document), named = partBonds(document), sites = sitesOf(document);
  /** How far from its atoms' places each body still shows: its largest atom's radius as it is drawn. */
  const reaches = bodies.map((body) => padding + SWING + Math.max(...body.map((site) => {
    const { radii, scale, stick } = drawStyleFor(settings, document, { guest: guests.has(site), part: parts.get(site) });
    return atomRadius(sites.symbol(site), radii, scale, stick);
  })));

  /** The bonds with an end that travels, each held by one such site: its start where that travels. */
  const ties = new Map<number, Tie[]>();
  const bonds = bondsOf(document);
  for (let bond = 0; bond < bonds.length; bond += 1) {
    const start = bonds.start(bond), end = bonds.end(bond);
    if (!travelling.has(start) && !travelling.has(end)) continue;
    const hop = bonds.image(bond);
    if (guests.has(start) !== guests.has(end) && !named.has(bondKey(start, end, hop))) continue;
    const site = travelling.has(start) ? start : end, held = ties.get(site);
    const tie = { start, end, hop, strain: bonds.strain(bond), order: bonds.order(bond) };
    if (held) held.push(tie);
    else ties.set(site, [tie]);
  }

  const groups = new Map<string, DrawnGroup>();
  const groupFor = (site: number, central: boolean, travels: boolean): DrawnGroup => {
    const guest = guests.has(site), part = parts.get(site);
    const key = `${central ? "central" : "image"} ${guest ? "guest" : "framework"}${part ? ` ${part}` : ""} ${travels ? "travelling" : "standing"}`;
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { key, central, context: false, guest, part, entries: [], sticks: [], travels }));
    return group;
  };
  for (const site of travelling) for (const central of cells.length > 1 ? [true, false] : [true]) groupFor(site, central, true);
  const own = [...groups.values()];
  let drawnBy = new Map<Entry, DrawnGroup>();

  const offsets = new Map<CellIndex, Vec3>();
  const entryAt = (site: number, at: CellIndex, central: boolean): Entry => {
    let offset = offsets.get(at);
    if (!offset) offsets.set(at, (offset = cellOffset(matrix, at as unknown as Vec3)));
    return { site, offset, image: at, ...(central ? { central: true } : {}) };
  };
  const keyOf = (site: number, at: readonly number[]) => `${site} ${at[0]} ${at[1]} ${at[2]}`;

  /** Write the groups anew: each body's atoms at each of `copies`, and the sticks between what is drawn. */
  const write = (copies: Iterable<{ body: readonly number[]; at: CellIndex; central: boolean }>, cutAt?: (site: number) => Vec3): void => {
    for (const group of own) group.entries.length = group.sticks.length = 0;
    drawnBy = new Map();
    const placed = new Map<string, { entry: Entry; group: DrawnGroup; index: number }>();
    for (const { body, at, central } of copies) for (const site of body) {
      const entry = entryAt(site, at, central);
      if (plane && cutAt && !keptEntries(plane, [{ ...entry, site: 0 }], [cutAt(site)]).length) continue;
      const group = groupFor(site, central, true);
      placed.set(keyOf(site, at), { entry, group, index: group.entries.length });
      group.entries.push(entry);
    }
    /** An atom that does not travel, where the cells have it. */
    const standing = (site: number, at: readonly number[]) => {
      const cell = [0, 1, 2].map((axis) => at[axis] - homes[site][axis]);
      if (travelling.has(site) || cell.some((step, axis) => step < first[axis] || step > last[axis])) return undefined;
      const entry = entryAt(site, image(at[0], at[1], at[2]), cell.every((step) => step === 0));
      return { entry, group: groupFor(site, Boolean(entry.central), false), index: -1 };
    };
    for (const { entry, group, index } of [...placed.values()]) for (const { start, end, hop, strain, order } of ties.get(entry.site) ?? []) {
      const from = entry.site === start, sign = from ? 1 : -1, other = from ? end : start;
      const at = [0, 1, 2].map((axis) => entry.image![axis] + sign * hop[axis]);
      const far = placed.get(keyOf(other, at)) ?? standing(other, at);
      if (!far) continue;
      if (far.group === group) group.sticks.push({ first: index, second: far.index, strain, order });
      else {
        drawnBy.set(far.entry, far.group);
        group.sticks.push({ first: index, second: -1, strain, order, endEntry: far.entry });
      }
    }
  };
  const once = function* () {
    for (const body of bodies) for (const central of cells.length > 1 ? [true, false] : [true]) yield { body, at: central ? image(0, 0, 0) : image(1, 0, 0), central };
  };
  write(once());

  // Per body: the first and last image on each axis, and the cell its middle is in, which says whose strength a copy has.
  const ranges = new Int32Array(9 * bodies.length).fill(0x7fffffff);
  const box = new Float64Array(6);
  let cutFrom: unknown, held = "";
  return {
    groups: own,
    has: (site) => travelling.has(site),
    groupOf: (entry) => drawnBy.get(entry),
    settle(at, picked = [], cutAt) {
      const followed = picked.filter(({ site }) => travelling.has(site)), said = followed.map(({ site, image: [x, y, z] }) => keyOf(site, [x, y, z])).join();
      let changed = (plane !== null && cutAt !== cutFrom) || said !== held;
      cutFrom = cutAt;
      held = said;
      bodies.forEach((body, number) => {
        box.fill(Infinity, 0, 3).fill(-Infinity, 3, 6);
        at(body, box);
        if (!(box[0] <= box[3])) return;
        for (let axis = 0; axis < 3; axis += 1) {
          let middle = 0, half = 0;
          for (let row = 0; row < 3; row += 1) {
            middle += 0.5 * (box[row] + box[row + 3]) * inverse[row][axis];
            half += (0.5 * (box[row + 3] - box[row])) * Math.abs(inverse[row][axis]);
          }
          half += reaches[number] * Math.hypot(inverse[0][axis], inverse[1][axis], inverse[2][axis]);
          const spans = [Math.ceil(lower[axis] - middle - half), Math.floor(upper[axis] - middle + half),
            first[axis] === last[axis] ? 0 : Math.floor(middle - lower[axis]) + first[axis]];
          spans.forEach((value, part) => {
            const slot = 9 * number + 3 * part + axis;
            if (ranges[slot] !== value) { ranges[slot] = value; changed = true; }
          });
        }
      });
      if (!changed) return false;
      write(copiesNow(followed), cutAt);
      return true;
    },
  };

  function* copiesNow(picked: readonly Copy[]) {
    for (const [number, body] of bodies!.entries()) {
      const range = ranges.subarray(9 * number, 9 * number + 9), home = homes[body[0]];
      const inRange = (at: readonly number[]) => at.every((step, axis) => step >= range[axis] && step <= range[3 + axis]);
      const onPath = (at: readonly number[]) => at.every((step, axis) => step - home[axis] >= first[axis] && step - home[axis] <= last[axis]);
      for (let x = range[0]; x <= range[3]; x += 1) for (let y = range[1]; y <= range[4]; y += 1) for (let z = range[2]; z <= range[5]; z += 1) {
        // The drawn cell the copy's middle is in, or the nearest: a copy across the outer face has the strength of the cell it leaves.
        const central = [x, y, z].every((step, axis) => Math.min(last[axis], Math.max(first[axis], step + range[6 + axis])) === 0 || first[axis] === last[axis]);
        yield { body, at: image(x, y, z), central };
      }
      for (const { index, central } of cells) {
        const at = image(home[0] + index[0], home[1] + index[1], home[2] + index[2]);
        if (!inRange(at)) yield { body, at, central };
      }
      const further = new Set(picked.filter(({ site, image: at }) => body.includes(site) && !inRange(at) && !onPath(at)).map(({ image: at }) => image(at[0], at[1], at[2])));
      for (const at of further) yield { body, at, central: cells.length === 1 };
    }
  }
}
