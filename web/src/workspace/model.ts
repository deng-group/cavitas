/**
 * The Workspace's model: the window's tabs, as a browser's split view holds them (`spec/desktop/workspace.md`).
 *
 * The strip holds entries. An entry is a lone tab, or a split: two tabs or more laid out as a tree of rows and
 * columns, which the strip draws as one tab. One entry shows at a time, filling the window. Dragging a tab against
 * an edge of the scene showing puts that tab alone into the split beside it; dragging it back to the strip makes it
 * a lone tab again, and the other tabs never move.
 *
 * Each tab stands in a group of its own, a leaf of its entry's tree, so the split page's shell draws an entry as it
 * draws a split page. The tree is the shell's own `LayoutNode` (`shell/layout.ts`), whose leaves here name groups by
 * number (group `g3` is leaf `{pane: 3}`), so normal form, shares and `MIN_SHARE` are the split page's.
 *
 * Pure: every edit returns a new model and touches no store, so it is tested without a browser. A tab is named by
 * its pane id.
 */
import { isPane, normalize, panesIn, type LayoutNode } from "../shell/layout";

export interface GroupRecord {
  id: string;
  /** The group's tab; a group holds one. */
  tabs: string[];
  /** The tab showing; null only while a group is being emptied. */
  active: string | null;
}

/** One tab of the strip: a lone tab (a tree of one leaf) or a split. */
export interface EntryRecord {
  id: string;
  /** Its groups' tree. */
  layout: LayoutNode;
}

export interface Model {
  groups: GroupRecord[];
  /** The strip's entries, in order. */
  entries: EntryRecord[];
  /** The entry filling the window; null with nothing open. */
  showing: string | null;
  /** The group, in the entry showing, that keys and the playhead act on. */
  focused: string | null;
  /** The group drawn over the whole window, the others of its split kept behind it. */
  maximized: string | null;
  /** The next group's and entry's number. */
  next: number;
}

/** Which edge of a group a new group is put against. */
export type Side = "left" | "right" | "up" | "down";

export const EMPTY: Model = { groups: [], entries: [], showing: null, focused: null, maximized: null, next: 1 };

export const groupId = (number: number): string => `g${number}`;
export const groupNumber = (id: string): number => Number(id.slice(1));
const entryId = (number: number): string => `s${number}`;

/** The group holding tab `pane`, or undefined. */
export function groupOf(model: Model, pane: string): GroupRecord | undefined {
  return model.groups.find((group) => group.tabs.includes(pane));
}

/** The entry holding group `group`, or undefined. */
export function entryOf(model: Model, group: string): EntryRecord | undefined {
  const number = groupNumber(group);
  return model.entries.find((entry) => panesIn(entry.layout).includes(number));
}

/** The entry showing. */
export function showingEntry(model: Model): EntryRecord | undefined {
  return model.entries.find((entry) => entry.id === model.showing);
}

/** The tree of the entry showing; null with nothing open. */
export function layoutOf(model: Model): LayoutNode | null {
  return showingEntry(model)?.layout ?? null;
}

/** An entry's groups in the order its tree reads them: left to right, top to bottom. */
export function entryGroups(model: Model, entry: EntryRecord | undefined): GroupRecord[] {
  if (!entry) return [];
  return panesIn(entry.layout).map((number) => model.groups.find((group) => group.id === groupId(number))!).filter(Boolean);
}

/** The groups of the entry showing, in the order its tree reads them. */
export function orderedGroups(model: Model): GroupRecord[] {
  return entryGroups(model, showingEntry(model));
}

/** Every group, in strip order. */
export function stripGroups(model: Model): GroupRecord[] {
  return model.entries.flatMap((entry) => entryGroups(model, entry));
}

/** Every open tab, in strip order. */
export function allTabs(model: Model): string[] {
  return stripGroups(model).flatMap((group) => group.tabs);
}

/** The tab showing in the focused group. */
export function focusedTab(model: Model): string | null {
  return model.groups.find((group) => group.id === model.focused)?.active ?? null;
}

/**
 * The tree with leaf `leaf` put against `side` of leaf `target`. A split already running that way takes it as a
 * sibling, and every group of that split then takes an equal share (user, 2026-11-09: "it should auto equal width in
 * split"); otherwise the target becomes a split of two halves.
 */
export function insertBeside(root: LayoutNode, target: number, leaf: number, side: Side): LayoutNode {
  const direction = side === "left" || side === "right" ? "row" : "column";
  const before = side === "left" || side === "up";
  const walk = (node: LayoutNode): LayoutNode => {
    if (isPane(node)) {
      if (node.pane !== target) return node;
      return { split: direction, sizes: [0.5, 0.5], children: before ? [{ pane: leaf }, node] : [node, { pane: leaf }] };
    }
    const at = node.children.findIndex((child) => isPane(child) && child.pane === target);
    if (at >= 0 && node.split === direction) {
      const children = node.children.slice();
      children.splice(before ? at : at + 1, 0, { pane: leaf });
      return { split: node.split, sizes: evenShares(children.length), children };
    }
    return { ...node, children: node.children.map(walk) };
  };
  return normalize(walk(root));
}

/** `count` equal shares of a split. */
function evenShares(count: number): number[] {
  return Array.from({ length: count }, () => 1 / count);
}

/** The tree without leaf `leaf`: the groups left in the split it stood in share that split equally. */
function withoutLeaf(root: LayoutNode, leaf: number): LayoutNode | null {
  const walk = (node: LayoutNode): LayoutNode | null => {
    if (isPane(node)) return node.pane === leaf ? null : node;
    if (node.children.some((child) => isPane(child) && child.pane === leaf)) {
      const children = node.children.filter((child) => !(isPane(child) && child.pane === leaf));
      return children.length ? { split: node.split, sizes: evenShares(children.length), children } : null;
    }
    return { ...node, children: node.children.map((child) => walk(child) ?? child) };
  };
  const kept = walk(root);
  return kept ? normalize(kept) : null;
}

function withEntry(model: Model, id: string, edit: (entry: EntryRecord) => EntryRecord): Model {
  return { ...model, entries: model.entries.map((entry) => (entry.id === id ? edit(entry) : entry)) };
}

/**
 * Where a tab goes: beside a group of the entry showing (`side`), into the strip at entry position `index`, or into
 * the strip just after `group`'s entry. With none of them, just after the entry showing.
 */
export interface Place {
  group?: string;
  side?: Side;
  index?: number;
}

/**
 * Open tab `pane`. With `place.side`, into the split of `place.group` (the focused group if none), against that side
 * of it; otherwise as a lone tab of the strip, at `place.index`, or just after `place.group`'s entry, or just after
 * the entry showing. The tab shows, and its group takes the focus.
 */
export function addTab(model: Model, pane: string, place: Place = {}): Model {
  const id = groupId(model.next);
  const groups = [...model.groups, { id, tabs: [pane], active: pane }];
  const target = model.groups.find((group) => group.id === (place.group ?? model.focused));
  const beside = place.side && target ? entryOf(model, target.id) : undefined;
  if (beside && target && place.side) {
    return {
      ...withEntry({ ...model, groups }, beside.id, (entry) => ({
        ...entry, layout: insertBeside(entry.layout, groupNumber(target.id), model.next, place.side!),
      })),
      showing: beside.id,
      focused: id,
      maximized: null,
      next: model.next + 1,
    };
  }
  const after = target ? entryOf(model, target.id) : showingEntry(model);
  const at = place.index ?? (after ? model.entries.indexOf(after) + 1 : model.entries.length);
  const entries = model.entries.slice();
  const entry = { id: entryId(model.next), layout: { pane: model.next } };
  entries.splice(Math.max(0, Math.min(entries.length, at)), 0, entry);
  return { ...model, groups, entries, showing: entry.id, focused: id, maximized: null, next: model.next + 1 };
}

/**
 * Close tab `pane`, and its group with it. A split hands the group's share to its neighbours and keeps showing; a
 * lone tab's entry goes, and the entry to its right shows, or else the one to its left.
 */
export function removeTab(model: Model, pane: string): Model {
  const group = groupOf(model, pane);
  if (!group) return model;
  const entry = entryOf(model, group.id);
  const groups = model.groups.filter((other) => other.id !== group.id);
  const maximized = model.maximized === group.id ? null : model.maximized;
  if (!entry) return { ...model, groups, maximized };
  const layout = withoutLeaf(entry.layout, groupNumber(group.id));
  if (layout) {
    const kept = withEntry({ ...model, groups, maximized }, entry.id, (record) => ({ ...record, layout }));
    const focused = model.focused === group.id && model.showing === entry.id
      ? groupId(panesIn(layout)[0])
      : model.focused;
    return { ...kept, focused };
  }
  const at = model.entries.indexOf(entry);
  const entries = model.entries.filter((record) => record.id !== entry.id);
  if (model.showing !== entry.id) return { ...model, groups, entries, maximized };
  const next = entries[Math.min(at, entries.length - 1)];
  const left: Model = { ...model, groups, entries, maximized, showing: next?.id ?? null };
  return { ...left, focused: next ? (orderedGroups(left)[0]?.id ?? null) : null };
}

/**
 * Move tab `pane` to `place`. Beside a group (`side`), it leaves wherever it stood and joins that group's split; to
 * a strip position (`index`) or just after a group's entry, it stands as a lone tab there. A lone tab dragged against
 * itself changes nothing.
 */
export function moveTab(model: Model, pane: string, place: Place): Model {
  const from = groupOf(model, pane);
  if (!from) return model;
  const own = entryOf(model, from.id);
  if (!own) return model;
  const alone = panesIn(own.layout).length === 1;
  if (place.side) {
    const to = place.group ?? model.focused ?? from.id;
    if (to === from.id) return model;
    const without = removeTab(model, pane);
    if (!without.groups.some((group) => group.id === to)) return model;
    const target = entryOf(without, to)!;
    return addTab({ ...without, showing: target.id, focused: to }, pane, { group: to, side: place.side });
  }
  if (alone) {
    // A lone tab moves along the strip; an index counted in the strip as it stood, the entry itself included.
    const before = model.entries.indexOf(own);
    const after = place.group ? entryOf(model, place.group) : undefined;
    const wanted = place.index ?? (after ? model.entries.indexOf(after) + 1 : before);
    const index = wanted > before ? wanted - 1 : wanted;
    const entries = model.entries.filter((entry) => entry !== own);
    entries.splice(Math.max(0, Math.min(entries.length, index)), 0, own);
    return focusTab({ ...model, entries }, pane);
  }
  // Out of its split, as a lone tab: at the position asked, or just after the split it left.
  const at = place.index ?? model.entries.indexOf(own) + 1;
  const without = removeTab(model, pane);
  const shifted = without.entries.length < model.entries.length && at > model.entries.indexOf(own) ? at - 1 : at;
  const back = addTab(without, pane, { index: shifted });
  return back;
}

/**
 * Move entry `entry` along the strip to `index`, counted in the strip as it stood, the entry itself included: a split
 * taken hold of as one tab moves whole, its tabs and tree as they were.
 */
export function moveEntry(model: Model, entry: string, index: number): Model {
  const own = model.entries.find((record) => record.id === entry);
  if (!own) return model;
  const before = model.entries.indexOf(own);
  const at = index > before ? index - 1 : index;
  const entries = model.entries.filter((record) => record !== own);
  entries.splice(Math.max(0, Math.min(entries.length, at)), 0, own);
  return { ...model, entries };
}

/**
 * Break the split holding tab `pane` into lone tabs, standing where the split stood in its own order; the tab that
 * had the focus in it shows.
 */
export function breakSplit(model: Model, pane: string): Model {
  const group = groupOf(model, pane);
  const own = group ? entryOf(model, group.id) : undefined;
  if (!group || !own) return model;
  const groups = entryGroups(model, own);
  if (groups.length < 2) return model;
  const lone = groups.map((record) => ({ id: entryId(groupNumber(record.id)), layout: { pane: groupNumber(record.id) } as LayoutNode }));
  const at = model.entries.indexOf(own);
  const entries = [...model.entries.slice(0, at), ...lone, ...model.entries.slice(at + 1)];
  const keep = model.showing === own.id && model.focused && groups.some((record) => record.id === model.focused) ? model.focused : group.id;
  const shown = lone.find((entry) => entry.id === entryId(groupNumber(keep)))!;
  return { ...model, entries, showing: model.showing === own.id ? shown.id : model.showing, focused: model.showing === own.id ? keep : model.focused, maximized: model.showing === own.id ? null : model.maximized };
}

/** Show tab `pane`: its entry fills the window, and its group takes the focus. */
export function focusTab(model: Model, pane: string): Model {
  const group = groupOf(model, pane);
  const entry = group ? entryOf(model, group.id) : undefined;
  if (!group || !entry) return model;
  return {
    ...model,
    groups: model.groups.map((record) => (record.id === group.id ? { ...record, active: pane } : record)),
    showing: entry.id,
    focused: group.id,
    maximized: model.showing === entry.id ? model.maximized : null,
  };
}

/** Step the tab focused along the strip by `delta`, round its ends. */
export function stepTab(model: Model, delta: number): Model {
  const tabs = allTabs(model);
  const now = focusedTab(model);
  if (tabs.length < 2 || !now) return model;
  const at = tabs.indexOf(now);
  return focusTab(model, tabs[(((at + delta) % tabs.length) + tabs.length) % tabs.length]);
}

/** Show the strip's tab at `position` (from 1), the ninth being its last. */
export function selectTab(model: Model, position: number): Model {
  const tabs = allTabs(model);
  if (tabs.length === 0) return model;
  const pane = position >= 9 ? tabs[tabs.length - 1] : tabs[position - 1];
  return pane ? focusTab(model, pane) : model;
}

/** Fill the window with group `group` of the split showing, or give its layout back with null. */
export function maximize(model: Model, group: string | null): Model {
  return { ...model, maximized: group && orderedGroups(model).some((record) => record.id === group) ? group : null };
}

/** Put a hand-dragged tree back on the entry showing. */
export function setLayout(model: Model, layout: LayoutNode): Model {
  return model.showing ? withEntry(model, model.showing, (entry) => ({ ...entry, layout })) : model;
}

/** The group tree as the public state names it: `{group: "g1"}` leaves, rows and columns with their shares. */
export function publicLayout(node: LayoutNode | null): unknown {
  if (!node) return null;
  if (isPane(node)) return { group: groupId(node.pane) };
  return { split: node.split, sizes: node.sizes.slice(), children: node.children.map(publicLayout) };
}
