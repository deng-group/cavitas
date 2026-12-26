/** Fixed sparse periodic copies, selected from the entire sequence envelope. */
import type { Cell, CellIndex, SceneDocument, Settings, SitePoints, Vec3 } from "../types";
import { cellOffset } from "../lib/math";
import type { DrawnGroup, Entry } from "./drawn";
import { bondKey, drawableBond, partBonds } from "./bond-rule";
import { cellOrigin, fractionalOf, guestMolecules, homesAt, image, runHomes, siteHomes } from "./origin";
import { keptEntries, planeOf } from "./cut-plane";
import { sitesOf, forEachSite } from "../document/sites";
import { bondsOf } from "../document/bonds";
import { envelopeOf } from "../document/context";
import { timeOpening } from "../lib/open-timing";
import { compactEntries } from "./compact-entries";
import { appendBond, compactSticks, settleSticks } from "./compact-sticks";
import { FADE_MOST_ATOMS } from "./fade";
import { holdGroupOwners } from "./group-owner";

/**
 * Every scene is drawn through the lattice box, the stored cell included: a
 * single structure is given a context of one frame, so it is placed by the same
 * rule as a sequence.
 */
export function contextualDocument(document: SceneDocument): SceneDocument {
  if (document.periodicContext) return document;
  const inverse = document.lattice.inverse;
  const units = document.guests.map(g => g.sites);
  let tracks: number[] | undefined;
  // Worked out when read, which only a padded box does: a still structure is
  // not given a point per site to be placed by.
  let boxes: { low: Vec3[]; high: Vec3[] } | null = null;
  const fractionalBoxes = () => {
    if (boxes) return boxes;
    const sites = sitesOf(document);
    const fractional = Array.from({ length: sites.length }, (_, site) => fractionalOf(inverse, sites.cartesian(site)));
    // A still structure's box is each atom's own point; only a guest's is the
    // box of the whole guest, so only its atoms get arrays of their own.
    const low = fractional.slice(), high = fractional.slice();
    for (const unit of units) {
      const least = [0, 1, 2].map(axis => Math.min(...unit.map(i => fractional[i][axis]))) as Vec3;
      const most = [0, 1, 2].map(axis => Math.max(...unit.map(i => fractional[i][axis]))) as Vec3;
      for (const site of unit) {
        low[site] = least;
        high[site] = most;
      }
    }
    return (boxes = { low, high });
  };
  return { ...document, periodicContext: { id: "single", index: 0,
    get tracks() { return tracks ??= Array.from({ length: sitesOf(document).length }, (_, i) => i); },
    get low() { return sitesOf(document).cartesians(); },
    get high() { return sitesOf(document).cartesians(); },
    get fractionalLow() { return fractionalBoxes().low; },
    get fractionalHigh() { return fractionalBoxes().high; },
    units, required: [] } };
}

/** What the box draws, less what the cut plane hides: by `cutAt`, the frame on screen, when the document is another frame. */
export function contextEntries(document: SceneDocument, settings: Settings, cells: Cell[], frames?: Iterable<readonly Vec3[]>, cutAt?: SitePoints, compact = false): Entry[] {
  const context = document.periodicContext;
  if (!context) return [];
  const entries = boxEntries(document, settings, cells, frames, compact);
  // A single structure's atoms are already in site order, cell by cell.
  const listed = context.id === "single" ? entries : ordered(entries, envelopeOf(context).track);
  const plane = planeOf(document.lattice, settings, cells);
  return plane ? keptEntries(plane, listed, cutAt ?? sitesOf(document).points()) : listed;
}

/**
 * What the box draws: every atom once, in its image in the box (`siteHomes`),
 * none added and none hidden. Periodic context then adds, and only adds:
 *
 * - for a sequence, every image any frame's crop shows, drawn from the first
 *   frame to the last, so the atoms in view do not change as it plays (from the
 *   box each atom travels in, when the frames are not all at hand);
 * - with "manual", every image within `boundaryPadding` angstroms of the box;
 * - with `completeBondsAcrossFaces`, one layer of the atoms the crop cuts off:
 *   each bond leaving a drawn atom gets its far atom, and no further;
 * - the rest of every guest molecule an added atom belongs to, in its image, so
 *   no guest is drawn in part.
 */
function boxEntries(document: SceneDocument, settings: Settings, cells: Cell[], frames?: Iterable<readonly Vec3[]>, compact = false): Entry[] {
  const context = document.periodicContext!;
  const entries: Entry[] = [];
  const placed = placements(sitesOf(document).length, (place) => entries[place].image!);
  // A frame of a run whose cell changes keeps the run's images with periodic context on (`runHomes`); off, every atom
  // is drawn once, in its image at this frame.
  const homes = timeOpening(document, "homes", () =>
    (settings.showPeriodicContext ? runHomes(document, settings, compact) : null) ?? siteHomes(document, settings, compact));
  // Every atom in one image shares that image's offset, as every atom of a
  // repeated cell shares the cell's.
  const offsets = new Map<CellIndex, Vec3>();
  const offsetOf = (at: CellIndex) => {
    let known = offsets.get(at);
    if (!known) offsets.set(at, known = cellOffset(document.lattice.matrix, at as unknown as Vec3));
    return known;
  };
  const add = (site: number, at: readonly number[], cell?: Cell) => {
    if (placed.find(site, at) < 0) seat(site, image(at[0], at[1], at[2]), cell);
  };
  const seat = (site: number, shared: CellIndex, cell?: Cell) => {
    const offset = offsetOf(shared);
    entries.push(!cell ? { site, offset, image: shared, completion: true }
      : cell.central ? { site, offset, image: shared, central: true } : { site, offset, image: shared });
    placed.add(site);
  };
  const shifted = (from: readonly number[], step: readonly number[]) =>
    image(from[0] + step[0], from[1] + step[1], from[2] + step[2]);
  // Drawn by `travelling.ts`, where each frame has them.
  const travels = settings.showPeriodicContext && context.travels ? new Set(context.travels.flat()) : null;
  for (const cell of cells) {
    const images = new Map<CellIndex, CellIndex>();
    forEachSite(document, (site) => {
      if (travels?.has(site)) return;
      const home = homes[site];
      let at = images.get(home);
      if (!at) images.set(home, at = shifted(cell.index, home));
      // One image a site and cell, so none is there already.
      seat(site, at, cell);
    });
  }
  if (!settings.showPeriodicContext) return entries;
  // A single frame's periodic context is its padding copies alone (`contextShown`), there being no run to cover; the far
  // atom of each bond the box cuts (`completeBondsAcrossFaces`, a switch of its own, as VESTA draws it) and the rest of
  // a cut guest are added either way, so nothing is drawn broken at a face.
  // A guest left out of the layer gets nothing added: no padding copies and no
  // completion atoms. Its own crop is drawn either way.
  const excluded = settings.showGuestPeriodicContext ? new Set<number>() : new Set(document.guestIndices);
  // Every image a frame's crop shows is one of the atoms on display, drawn as
  // the box's own at every frame: which of them is inside the box changes as
  // the run plays, and none of them is faded for it.
  if (frames) {
    for (const coordinates of frames) {
      const placed = homesAt(document, settings, coordinates);
      // A site still in its first image is there already, in every cell.
      const elsewhere = homes.map((home, site) => (placed[site] === home ? -1 : site)).filter((site) => site >= 0);
      for (const cell of cells) for (const site of elsewhere) add(site, shifted(cell.index, placed[site]), cell);
    }
  }
  // A run whose frames are not all at hand -- one document per member, or a
  // sequence too long to read whole -- is laid out from the box each atom
  // travels in over the run: every image of it that box reaches into the
  // lattice box, the same at every frame.
  const padding = settings.periodicContext === "manual" ? settings.boundaryPadding : 0;
  if (padding > 0 || (!frames && context.id !== "single")) {
    const { lower, upper } = drawnBlock(cells, settings);
    const inverse = document.lattice.inverse;
    const reach = [0, 1, 2].map(axis => padding * Math.hypot(inverse[0][axis], inverse[1][axis], inverse[2][axis]));
    const envelope = envelopeOf(context);
    const origin = cellOrigin(settings);
    forEachSite(document, (site) => {
      if (excluded.has(site) || travels?.has(site)) return;
      const low = envelope.fractionalLow(site), high = envelope.fractionalHigh(site);
      // A trajectory envelope strictly inside its primary window cannot expose another image. Those primary
      // copies were seeded above, for every drawn cell. Faces, padding and tolerance-shifted atoms still use
      // the complete image enumeration below, including its original epsilon and insertion order.
      if (compact && padding === 0 && low.every((value, axis) => value + homes[site][axis] > origin[axis] + 1e-7 &&
        high[axis] + homes[site][axis] < origin[axis] + 1 - 1e-7)) return;
      const a = lower.map((v, i) => Math.ceil(v - reach[i] - high[i] - 1e-7));
      const b = upper.map((v, i) => Math.floor(v + reach[i] - low[i] + 1e-7));
      for (let x = a[0]; x <= b[0]; x++)
        for (let y = a[1]; y <= b[1]; y++)
          for (let z = a[2]; z <= b[2]; z++) add(site, image(x, y, z));
    });
  }
  if (settings.completeBondsAcrossFaces) {
    const drawable = drawableBond(document);
    // With only primary copies, a bond joining their home images cannot add a completion atom.
    // Extra envelope or padding copies need the full adjacency, since they may expose another image.
    const edges = edgesOf(document, compact && entries.length === cells.length * homes.length ? homes : undefined);
    const bonds = bondsOf(document);
    const far = [0, 0, 0];
    for (const entry of entries.slice()) {
      for (let at = edges.starts[entry.site]; at < edges.starts[entry.site + 1]; at += 1) {
        const signed = edges.ends[at];
        const bond = signed < 0 ? ~signed : signed;
        const site = signed < 0 ? bonds.start(bond) : bonds.end(bond);
        const hop = bonds.image(bond), sign = signed < 0 ? -1 : 1;
        far[0] = entry.image![0] + sign * hop[0];
        far[1] = entry.image![1] + sign * hop[1];
        far[2] = entry.image![2] + sign * hop[2];
        if (placed.find(site, far) >= 0 || excluded.has(site) || travels?.has(site) ||
          !drawable(bonds.start(bond), bonds.end(bond), hop)) continue;
        add(site, far);
      }
    }
  }
  wholeGuestCopies(document, homes, entries, add);
  return entries;
}

/**
 * Drawn atoms found by site and image: `add` numbers each from 0, `imageOf` says where each stands, and `find` gives the
 * latest number added for a site at an image. Each site has as many buckets as it has atoms on average, side by side, and
 * a bucket is a list through typed arrays: a bond's far atom is looked up beside its near one, and nothing is held a place.
 */
function placements(sites: number, imageOf: (place: number) => readonly number[]) {
  let perSite = 1;
  let latest = new Int32Array(sites).fill(-1);
  let earlier = new Int32Array(Math.max(1024, sites));
  // The site and the image's three indices, four to a place.
  let keys = new Int32Array(4 * earlier.length);
  let count = 0;
  const bucket = (site: number, x: number, y: number, z: number) => site * perSite + ((x + 31 * y + 961 * z) & (perSite - 1));
  const link = (place: number) => {
    const at = bucket(keys[4 * place], keys[4 * place + 1], keys[4 * place + 2], keys[4 * place + 3]);
    earlier[place] = latest[at];
    latest[at] = place;
  };
  const wider = (values: Int32Array) => { const more = new Int32Array(2 * values.length); more.set(values); return more; };
  return {
    add(site: number): void {
      const place = count++;
      if (place === earlier.length) { earlier = wider(earlier); keys = wider(keys); }
      const at = imageOf(place);
      keys[4 * place] = site; keys[4 * place + 1] = at[0]; keys[4 * place + 2] = at[1]; keys[4 * place + 3] = at[2];
      if (count <= sites * perSite) return link(place);
      perSite *= 2;
      latest = new Int32Array(sites * perSite).fill(-1);
      for (let known = 0; known < count; known += 1) link(known);
    },
    /** The number `add` gave this site at this image, or -1. */
    find(site: number, at: readonly number[]): number {
      const x = at[0], y = at[1], z = at[2];
      for (let place = latest[bucket(site, x, y, z)]; place >= 0; place = earlier[place]) {
        if (keys[4 * place + 1] === x && keys[4 * place + 2] === y && keys[4 * place + 3] === z) return place;
      }
      return -1;
    },
  };
}

/** Each guest atom's image brings the rest of its molecule, standing as it stands in the box. */
function wholeGuestCopies(document: SceneDocument, homes: CellIndex[], entries: Entry[],
  add: (site: number, at: readonly number[]) => void) {
  const molecules = guestMolecules(document).filter((molecule) => molecule.length > 1);
  if (!molecules.length) return;
  const moleculeOf = new Map<number, number[]>();
  for (const molecule of molecules) {
    const sites = molecule.map((member) => member.site);
    for (const site of sites) moleculeOf.set(site, sites);
  }
  for (const entry of entries.slice()) {
    const sites = moleculeOf.get(entry.site);
    if (!sites) continue;
    const from = homes[entry.site];
    for (const site of sites) add(site, [0, 1, 2].map((axis) => entry.image![axis] + homes[site][axis] - from[axis]));
  }
}

/** Each site's bonds from its own start, in `bondsOf` order: site `s` holds `bonds[starts[s]]` to `bonds[starts[s + 1] - 1]`. */
function outgoingBonds(document: SceneDocument): { starts: Int32Array; bonds: Int32Array } {
  const all = bondsOf(document);
  const starts = new Int32Array(sitesOf(document).length + 1);
  for (let bond = 0; bond < all.length; bond += 1) starts[all.start(bond) + 1] += 1;
  for (let site = 1; site < starts.length; site += 1) starts[site] += starts[site - 1];
  const fill = starts.slice(0, -1);
  const bonds = new Int32Array(all.length);
  for (let bond = 0; bond < all.length; bond += 1) bonds[fill[all.start(bond)]++] = bond;
  return { starts, bonds };
}

/**
 * Each site's bonds from either end, in `bondsOf` order: a bond as its number
 * from its start and as `~number` from its end, a cross bond's image turned for
 * the far end. Site `s` holds `ends[starts[s]]` to `ends[starts[s + 1] - 1]`,
 * rather than an object a bond end.
 */
interface Edges { starts: Int32Array; ends: Int32Array }
const edgesByBonds = new WeakMap<object, Edges>();

function edgesOf(document: SceneDocument, homes?: CellIndex[]): Edges {
  const known = edgesByBonds.get(document.crossBonds);
  if (known && !homes) return known;
  const bonds = bondsOf(document);
  const crosses = (bond: number) => {
    if (!homes) return true;
    const from = homes[bonds.start(bond)], to = homes[bonds.end(bond)], hop = bonds.image(bond);
    return to[0] !== from[0] + hop[0] || to[1] !== from[1] + hop[1] || to[2] !== from[2] + hop[2];
  };
  const starts = new Int32Array(sitesOf(document).length + 1);
  for (let bond = 0; bond < bonds.length; bond += 1) {
    if (!crosses(bond)) continue;
    starts[bonds.start(bond) + 1] += 1;
    starts[bonds.end(bond) + 1] += 1;
  }
  for (let site = 1; site < starts.length; site += 1) starts[site] += starts[site - 1];
  const fill = starts.slice(0, -1);
  const ends = new Int32Array(starts[starts.length - 1]);
  for (let bond = 0; bond < bonds.length; bond += 1) {
    if (!crosses(bond)) continue;
    ends[fill[bonds.start(bond)]++] = bond;
    ends[fill[bonds.end(bond)]++] = ~bond;
  }
  const edges = { starts, ends };
  if (!homes) edgesByBonds.set(document.crossBonds, edges);
  return edges;
}

/** One site's bonds from its own end: the far site, the hop to it, and the bond's number in `bondsOf`. */
function edgesAt(document: SceneDocument, edges: Edges, site: number): { site: number; image: CellIndex; bond: number }[] {
  const bonds = bondsOf(document);
  const found = [];
  for (let at = edges.starts[site]; at < edges.starts[site + 1]; at += 1) {
    const signed = edges.ends[at];
    const bond = signed < 0 ? ~signed : signed;
    const image = bonds.image(bond);
    found.push(signed < 0
      ? { site: bonds.start(bond), image: image.map((value) => -value) as unknown as CellIndex, bond }
      : { site: bonds.end(bond), image, bond });
  }
  return found;
}


function ordered(entries: Entry[], track: (site: number) => number): Entry[] {
  return entries.sort((a, b) =>
    track(a.site) - track(b.site) ||
    a.image![0] - b.image![0] || a.image![1] - b.image![1] || a.image![2] - b.image![2]);
}

/** The fractional box the drawn cells fill, from the window's corner. */
export function drawnBlock(cells: Cell[], settings: Settings): { lower: number[]; upper: number[] } {
  const origin = cellOrigin(settings);
  return {
    lower: [0, 1, 2].map(axis => Math.min(...cells.map(c => c.index[axis])) + origin[axis]),
    upper: [0, 1, 2].map(axis => Math.max(...cells.map(c => c.index[axis])) + 1 + origin[axis]),
  };
}

export function contextGroups(document: SceneDocument, settings: Settings, cells: Cell[], frames?: Iterable<readonly Vec3[]>, cutAt?: SitePoints, compact = false): DrawnGroup[] {
  const entries = timeOpening(document, "entries", () => contextEntries(document, settings, cells, frames, cutAt, compact));
  return timeOpening(document, "group_bonds", () => groupedEntries(document, entries, compact, compact));
}

/** Atoms in their draw groups, with every bond drawn between two of them. */
export function groupedEntries(document: SceneDocument, entries: readonly Entry[], compact = false, unique = false): DrawnGroup[] {
  const guest = new Set(document.guestIndices);
  const bonds = bondsOf(document);
  const partNames = (document.parts ?? []).map(p => p.name);
  const partOf = new Int32Array(sitesOf(document).length).fill(-1);
  (document.parts ?? []).forEach((p, index) => { for (const site of p.sites) partOf[site] = index; });
  // One group per kind, guestness and part, found by a number rather than by
  // building its name for each of a million atoms.
  const byCode = new Map<number, DrawnGroup>();
  const order: DrawnGroup[] = [];
  const owners = new WeakMap<Entry, DrawnGroup>();
  // Where each atom landed, by its place in `entries`: its group's place in
  // `order` and its index in that group.
  const placed = placements(sitesOf(document).length, (place) => entries[place].image!);
  const groupAt = new Int32Array(entries.length);
  const indexAt = new Int32Array(entries.length);
  const { untraced } = soleCopies(document, entries);
  entries.forEach((entry, index) => {
    const central = Boolean(entry.central);
    const context = Boolean(entry.completion);
    const isGuest = guest.has(entry.site), partIndex = partOf[entry.site];
    const bare = untraced.has(index);
    const code = (((context ? 2 : central ? 1 : 0) * 2 + (isGuest ? 1 : 0)) * (partNames.length + 1) + partIndex + 1) * 2 + (bare ? 1 : 0);
    let group = byCode.get(code);
    if (!group) {
      const part = partIndex >= 0 ? partNames[partIndex] : undefined;
      const name = `${context ? "context" : central ? "central" : "image"} ${isGuest ? "guest" : "framework"}${part ? ` ${part}` : ""}${bare ? " untraced" : ""}`;
      group = { key: name, central, context, guest: isGuest, part, entries: [], sticks: compact ? compactSticks(bonds) : [], ...(bare ? { untraced: true } : {}) };
      byCode.set(code, group);
      order.push(group);
    }
    placed.add(entry.site);
    groupAt[index] = order.indexOf(group);
    indexAt[index] = group.entries.length;
    group.entries.push(entry);
  });
  // A bond between two drawn atoms is drawn whether or not atoms are added to
  // complete others: adding atoms and drawing the bonds already there are two
  // decisions, and only the first is `completeBondsAcrossFaces`.
  const named = partBonds(document);
  const outgoing = outgoingBonds(document);
  const far: number[] = [0, 0, 0];
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    // contextEntries is unique by site and image. Preserve the general caller's last-duplicate rule otherwise.
    const a = unique ? index : placed.find(entry.site, entry.image!), from = order[groupAt[a]];
    for (let out = outgoing.starts[entry.site]; out < outgoing.starts[entry.site + 1]; out += 1) {
      const bond = outgoing.bonds[out];
      const image = bonds.image(bond);
      far[0] = entry.image![0] + image[0];
      far[1] = entry.image![1] + image[1];
      far[2] = entry.image![2] + image[2];
      const b = placed.find(bonds.end(bond), far);
      if (b < 0) continue;
      // Every perceived bond is drawn, as `stickOf` in `drawn.ts` says: a part is
      // appearance, so a bond from a part to the rest is drawn by the rest.
      const isNamed = named.size > 0 && named.has(bondKey(bonds.start(bond), bonds.end(bond), image));
      const to = order[groupAt[b]];
      if (from.guest !== to.guest && !isNamed) continue;
      const flipped = !isNamed && from.part && !to.part;
      const owner = flipped ? b : a, other = flipped ? a : b;
      const endEntry = from !== to ? entries[other] : undefined;
      if (endEntry) owners.set(endEntry, order[groupAt[other]]);
      appendBond(order[groupAt[owner]].sticks, indexAt[owner], indexAt[other], bonds, bond, endEntry);
    }
  }
  holdGroupOwners(order, owners);
  if (compact) for (const group of order) {
    settleSticks(group.sticks);
    // A scene whose atoms may fade is told apart by its atoms' own records (`fade.ts`), and one that small holds few.
    if (entries.length > FADE_MOST_ATOMS) group.entries = compactEntries(group.entries);
  }
  return order;
}

/**
 * Which drawn atoms of a part whose edge asks for one copy (`edge.copies ===
 * "one"`) the edge leaves out, by place in `entries`, and the molecules no
 * whole copy of which is drawn.
 *
 * A molecule is a set of the part's sites joined by the scene's bonds. A drawn
 * copy of it is a set of drawn atoms of the part joined by those bonds at their
 * images; it is whole when it holds every site of the molecule once. Of the
 * whole copies, the one with the most atoms of the central window wins, then
 * the most not added only to finish a bond, then the first drawn. Every other
 * drawn atom of that molecule is filled as the part and not outlined. A
 * molecule with no whole copy drawn -- a formate cut by a face with periodic
 * context off -- keeps the edge on every piece and is listed in `fragments`.
 */
export function soleCopies(document: SceneDocument, entries: readonly Entry[]): { untraced: Set<number>; fragments: { part: string; sites: number[] }[] } {
  const untraced = new Set<number>();
  const fragments: { part: string; sites: number[] }[] = [];
  const sole = (document.parts ?? []).filter((part) => part.edge?.copies === "one");
  if (!sole.length) return { untraced, fragments };
  const partOf = new Map<number, number>();
  sole.forEach((part, index) => part.sites.forEach((site) => partOf.set(site, index)));
  const edges = edgesOf(document);

  const molecule = new Map<number, number>([...partOf.keys()].map((site) => [site, site]));
  const rootOf = (site: number): number => {
    let root = site;
    while (molecule.get(root) !== root) root = molecule.get(root)!;
    molecule.set(site, root);
    return root;
  };
  for (const site of partOf.keys()) {
    for (const edge of edgesAt(document, edges, site)) {
      if (partOf.get(edge.site) === partOf.get(site)) molecule.set(rootOf(edge.site), rootOf(site));
    }
  }
  const moleculeSize = new Map<number, number>();
  for (const site of partOf.keys()) moleculeSize.set(rootOf(site), (moleculeSize.get(rootOf(site)) ?? 0) + 1);

  // The part's drawn atoms, by place in `entries`, in the order `placed` numbers them.
  const parted: number[] = [];
  const placed = placements(sitesOf(document).length, (place) => entries[parted[place]].image!);
  entries.forEach((entry, index) => {
    if (!partOf.has(entry.site)) return;
    parted.push(index);
    placed.add(entry.site);
  });
  const copy = new Map<number, number>(parted.map((index) => [index, index]));
  const copyOf = (index: number): number => {
    let root = index;
    while (copy.get(root) !== root) root = copy.get(root)!;
    copy.set(index, root);
    return root;
  };
  const far = [0, 0, 0];
  for (const index of parted) {
    const entry = entries[index];
    for (const edge of edgesAt(document, edges, entry.site)) {
      if (partOf.get(edge.site) !== partOf.get(entry.site)) continue;
      far[0] = entry.image![0] + edge.image[0];
      far[1] = entry.image![1] + edge.image[1];
      far[2] = entry.image![2] + edge.image[2];
      const other = placed.find(edge.site, far);
      if (other >= 0) copy.set(copyOf(parted[other]), copyOf(index));
    }
  }

  const copies = new Map<number, number[]>();
  for (const index of parted) {
    const root = copyOf(index);
    const members = copies.get(root);
    if (members) members.push(index);
    else copies.set(root, [index]);
  }
  const best = new Map<number, { members: number[]; score: [number, number] }>();
  const seen = new Set<number>();
  for (const members of copies.values()) {
    const whole = rootOf(entries[members[0]].site);
    seen.add(whole);
    const sites = new Set(members.map((index) => entries[index].site));
    if (members.length !== moleculeSize.get(whole) || sites.size !== members.length) continue;
    const score: [number, number] = [
      members.filter((index) => entries[index].central).length,
      members.filter((index) => !entries[index].completion).length,
    ];
    const held = best.get(whole);
    if (!held || score[0] > held.score[0] || (score[0] === held.score[0] && score[1] > held.score[1])) best.set(whole, { members, score });
  }
  for (const members of copies.values()) {
    const whole = rootOf(entries[members[0]].site);
    if (best.has(whole) && best.get(whole)!.members !== members) members.forEach((index) => untraced.add(index));
  }
  for (const whole of seen) {
    if (best.has(whole)) continue;
    const sites = [...partOf.keys()].filter((site) => rootOf(site) === whole).sort((a, b) => a - b);
    fragments.push({ part: sole[partOf.get(whole)!].name, sites });
  }
  return { untraced, fragments };
}
