import type { Mat3, Vec3 } from "../types";
import { shortest } from "./periodic";

export interface PositionedItem { id: string; position: Vec3 }
export interface CorrespondingItem extends PositionedItem { parents: readonly string[] }
/** Edges address the supplied ids, before new identities are assigned. */
export type MatchingRule = (before: readonly PositionedItem[], after: readonly PositionedItem[]) => readonly (readonly [string, string])[];
export interface CorrespondenceOptions {
  /** Physical distance in Å; proximity is a display rule, not scientific identity. */
  distanceLimit: number;
  cell?: { matrix: Mat3; inverse: Mat3 };
  rule?: MatchingRule;
  /** Keep the run's allocated identities when matching batches. */
  usedIds?: ReadonlySet<string>;
}

/** Match only on arrival of frame data. Explicit feature edges replace the proximity rule completely. */
export function correspondence<T extends PositionedItem>(before: readonly CorrespondingItem[], after: readonly T[],
  options: CorrespondenceOptions): (T & CorrespondingItem)[] {
  if (!Number.isFinite(options.distanceLimit) || options.distanceLimit < 0) {
    throw new Error("correspondence.distanceLimit must be finite and nonnegative; supply a distance in Å");
  }
  const previous = unique(before), next = unique(after);
  const edges = options.rule ? options.rule(before, after) : nearest(before, after, options);
  const parents = new Map<string, Set<string>>(), children = new Map<string, Set<string>>();
  for (const [parent, child] of edges) {
    if (!previous.has(parent) || !next.has(child)) throw new Error("correspondence.rule references an item outside its adjacent frames");
    if (!parents.has(child)) parents.set(child, new Set());
    if (!children.has(parent)) children.set(parent, new Set());
    parents.get(child)!.add(parent); children.get(parent)!.add(child);
  }
  const used = new Set([...options.usedIds ?? [], ...previous.keys()]);
  // Candidate names are reserved too, so an allocated suffix never steals another item's name.
  const reserved = new Set([...used, ...next.keys()]);
  const fresh = (name: string): string => {
    if (!used.has(name)) { used.add(name); return name; }
    let number = 1;
    while (reserved.has(`${name}:${number}`)) number++;
    const id = `${name}:${number}`;
    reserved.add(id); used.add(id); return id;
  };
  return after.map(item => {
    const own = [...parents.get(item.id) ?? []].sort();
    const continuation = own.length === 1 && children.get(own[0])!.size === 1;
    return { ...item, id: continuation ? own[0] : fresh(item.id), parents: own };
  });
}

function unique<T extends PositionedItem>(items: readonly T[]): Map<string, T> {
  const result = new Map<string, T>();
  for (const item of items) {
    if (!item.id || result.has(item.id)) throw new Error("correspondence.id must be nonempty and unique within a frame");
    if (item.position.length !== 3 || item.position.some(value => !Number.isFinite(value))) {
      throw new Error("correspondence.position must have three finite Cartesian coordinates");
    }
    result.set(item.id, item);
  }
  return result;
}

/** Union of each side's nearest admissible edge. Ties use ids, independent of array order. */
function nearest(before: readonly PositionedItem[], after: readonly PositionedItem[], options: CorrespondenceOptions): [string, string][] {
  const edges = new Map<string, [string, string]>();
  const distance = (a: PositionedItem, b: PositionedItem) => {
    const delta = options.cell ? shortest(options.cell.matrix, options.cell.inverse, a.position, b.position)
      : b.position.map((value, axis) => value - a.position[axis]);
    return Math.hypot(...delta);
  };
  const offer = (own: readonly PositionedItem[], other: readonly PositionedItem[], reverse: boolean) => {
    for (const item of own) {
      const found = other.map(candidate => ({ candidate, distance: distance(item, candidate) }))
        .filter(pair => pair.distance <= options.distanceLimit)
        .sort((a, b) => a.distance - b.distance || (a.candidate.id < b.candidate.id ? -1 : a.candidate.id > b.candidate.id ? 1 : 0))[0];
      if (!found) continue;
      const pair: [string, string] = reverse ? [found.candidate.id, item.id] : [item.id, found.candidate.id];
      edges.set(JSON.stringify(pair), pair);
    }
  };
  offer(before, after, false); offer(after, before, true);
  return [...edges.values()].sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0);
}
