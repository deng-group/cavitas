import type { Pose, SceneDocument, Vec3 } from "../types";
import { apply, rotationFromAngles, toFractional } from "./math";
import { posedAgainst } from "./guests";
import { sitesOf } from "../document/sites";

/**
 * How close a pose comes to a collision, found here rather than in Python.
 *
 * The margin of guest atom `a` against framework atom `b` at separation `d` is
 *
 *     m = min over a,b of  d - 2^(-1/6) (rho_a + rho_b)
 *
 * with `rho` a van der Waals radius. The factor converts a Lennard-Jones
 * minimum into the corresponding collision diameter, which is what makes a
 * negative margin mean "an atom pair sits in the repulsive part of its own pair
 * potential" rather than "closer than an arbitrary constant". It arrives in the
 * scene document alongside the radii, so the browser and
 * `cavitas.guest.pose_search.pose_contacts` cannot come to different answers.
 *
 * The structure is a uniform grid, not a tree. The query is fixed-radius over a
 * point set built once that never moves, which is the cell list from molecular
 * dynamics: set the cell to the query radius and a query is a scan of the
 * twenty-seven cells around it. A tree's advantages — unbounded radius,
 * arbitrary neighbour counts, insertion and removal — are every one of them
 * irrelevant here.
 *
 * Two details the answer depends on. The framework is replicated over the first
 * shell of lattice images, because a guest in a cavity on a cell face makes its
 * tightest contact across that face; and it is replicated from the *fractional*
 * coordinates rather than the cartesian ones the scene draws, which have been
 * shifted to keep molecules whole and would replicate about the wrong origin.
 */
export interface Contact {
  margin: number;
  distance: number;
  guest: string;
  framework: string;
}

/** How wide one cell is, and so how far one shell of them reaches, in angstroms. */
const CELL_SIZE = 6;

/** The lattice images a contact can come from: the cell itself and its neighbours. */
const SHELL = [-1, 0, 1];

interface Points {
  coordinates: Float64Array;
  radii: Float64Array;
  symbols: string[];
}

interface CellGrid extends Points {
  origin: Vec3;
  counts: [number, number, number];
  starts: Int32Array;
  order: Int32Array;
  maxRadius: number;
}

/**
 * The framework as a grid, built once per arrangement and kept.
 *
 * A still scene has one arrangement, so one grid is the whole story. A sequence
 * has one per frame and its framework moves in most of them — a band relaxed
 * image by image moves every atom, which the scene document says outright in
 * `frames.movingFramework` — so the walls a guest is measured against are the
 * walls of the frame on screen. Only the last one asked for is kept: scrubbing
 * visits frames one at a time and a cache of all of them would hold a replicated
 * copy of the framework per frame for a number nobody is reading any more.
 */
const indices = new WeakMap<SceneDocument, { key: number; grid: CellGrid | null }>();

/** The arrangement a scene carrying frames is being measured in. */
export interface Arrangement {
  /** Which frame it is, which is all the grid has to be told apart by. */
  index: number;
  /** Where every site of that frame sits, guests included. */
  held: Vec3[];
}

/** What the document alone describes, and the key it is cached under. */
const DOCUMENT = -1;

export function contactIndex(document: SceneDocument, frame?: Arrangement): CellGrid | null {
  const key = frame ? frame.index : DOCUMENT;
  const kept = indices.get(document);
  if (kept && kept.key === key) return kept.grid;
  const grid = buildIndex(document, frame?.held);
  indices.set(document, { key, grid });
  return grid;
}

function buildIndex(document: SceneDocument, held?: Vec3[]): CellGrid | null {
  if (!document.contacts) return null;
  const radii = document.contacts.radii;
  const guestSites = new Set(document.guests.flatMap((guest) => guest.sites));
  const sites = sitesOf(document);
  const kept = Array.from({ length: sites.length }, (_, index) => ({ symbol: sites.symbol(index), index }))
    .filter(({ symbol, index }) => !guestSites.has(index) && radii[symbol] !== undefined);
  if (!kept.length) return null;
  // Replicated from fractional coordinates wrapped back into the cell, whether
  // they came from the document or from a frame. A frame's cartesians are
  // unwrapped -- a molecule that crosses a face is stored whole on the far side
  // of it -- and an atom carried a whole lattice vector out of the cell would
  // otherwise bring its shell of images with it and leave the opposite side of
  // the guest with no wall at all.
  const base = kept.map(({ index }) =>
    held
      ? fromFractional(document, wrapped(toFractional(document.lattice.inverse, held[index])))
      : fromFractional(document, sites.fractional(index)),
  );
  return grid(replicate(document, base, kept.map(({ symbol }) => symbol), radii));
}

function wrapped(fractional: Vec3): Vec3 {
  return fractional.map((value) => value - Math.floor(value)) as Vec3;
}

/** A fractional coordinate as cartesian, without wrapping it into the cell. */
function fromFractional(document: SceneDocument, fractional: Vec3): Vec3 {
  const matrix = document.lattice.matrix;
  return [0, 1, 2].map(
    (axis) =>
      fractional[0] * matrix[0][axis] + fractional[1] * matrix[1][axis] + fractional[2] * matrix[2][axis],
  ) as Vec3;
}

/** One point per atom per lattice image in the first shell. */
function replicate(
  document: SceneDocument,
  base: Vec3[],
  symbols: string[],
  radii: Record<string, number>,
): Points {
  const offsets: Vec3[] = [];
  for (const a of SHELL)
    for (const b of SHELL)
      for (const c of SHELL) offsets.push(fromFractional(document, [a, b, c]));
  const total = base.length * offsets.length;
  const coordinates = new Float64Array(total * 3);
  const values = new Float64Array(total);
  const names: string[] = new Array(total);
  let cursor = 0;
  for (const offset of offsets) {
    for (let point = 0; point < base.length; point += 1) {
      coordinates[cursor * 3] = base[point][0] + offset[0];
      coordinates[cursor * 3 + 1] = base[point][1] + offset[1];
      coordinates[cursor * 3 + 2] = base[point][2] + offset[2];
      values[cursor] = radii[symbols[point]];
      names[cursor] = symbols[point];
      cursor += 1;
    }
  }
  return { coordinates, radii: values, symbols: names };
}

/** Bucket every point by the cell it falls in, in one pass and one typed array. */
function grid(points: Points): CellGrid {
  const count = points.radii.length;
  const low: Vec3 = [Infinity, Infinity, Infinity];
  const high: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let point = 0; point < count; point += 1) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = points.coordinates[point * 3 + axis];
      if (value < low[axis]) low[axis] = value;
      if (value > high[axis]) high[axis] = value;
    }
  }
  const counts = [0, 1, 2].map((axis) => Math.max(1, Math.floor((high[axis] - low[axis]) / CELL_SIZE) + 1)) as [
    number,
    number,
    number,
  ];
  const cells = counts[0] * counts[1] * counts[2];
  const starts = new Int32Array(cells + 1);
  const owner = new Int32Array(count);
  for (let point = 0; point < count; point += 1) {
    owner[point] = cellOf(points.coordinates, point, low, counts);
    starts[owner[point] + 1] += 1;
  }
  for (let cell = 0; cell < cells; cell += 1) starts[cell + 1] += starts[cell];
  const cursor = starts.slice(0, cells);
  const order = new Int32Array(count);
  for (let point = 0; point < count; point += 1) {
    order[cursor[owner[point]]] = point;
    cursor[owner[point]] += 1;
  }
  let maxRadius = 0;
  for (let point = 0; point < count; point += 1) maxRadius = Math.max(maxRadius, points.radii[point]);
  return { ...points, origin: low, counts, starts, order, maxRadius };
}

function cellOf(coordinates: Float64Array, point: number, low: Vec3, counts: [number, number, number]): number {
  const a = clampCell(Math.floor((coordinates[point * 3] - low[0]) / CELL_SIZE), counts[0]);
  const b = clampCell(Math.floor((coordinates[point * 3 + 1] - low[1]) / CELL_SIZE), counts[1]);
  const c = clampCell(Math.floor((coordinates[point * 3 + 2] - low[2]) / CELL_SIZE), counts[2]);
  return (a * counts[1] + b) * counts[2] + c;
}

function clampCell(value: number, count: number): number {
  return value < 0 ? 0 : value >= count ? count - 1 : value;
}

/**
 * Where one guest's atoms sit at a pose.
 *
 * Without `held` the body is the one the document reports and the pose is read
 * against it, which is a still scene. With one -- the coordinates the frame on
 * screen holds -- the body is read out of that frame instead, which is what
 * makes the fields mean the same thing on every image of a band. See
 * `lib/guests.ts`.
 */
export function guestPositions(
  document: SceneDocument,
  label: string,
  pose: Pose,
  held?: Vec3[],
): Vec3[] | null {
  const guest = document.guests.find((entry) => entry.label === label);
  if (!guest) return null;
  if (held) return posedAgainst(guest, pose, guest.sites.map((site) => held[site]));
  const rotation = rotationFromAngles(pose.angles);
  const center = guest.center.map((value, axis) => value + pose.shift[axis]) as Vec3;
  return guest.bodyOffsets.map((offset) => {
    const turned = apply(rotation, offset);
    return center.map((value, axis) => value + turned[axis]) as Vec3;
  });
}

/**
 * The tightest contact one guest makes at a pose, or null if it cannot be found.
 *
 * Every other guest counts as an obstacle, at wherever the panel currently has
 * it, which is what the sequential filling in `insert_guest` also does: a guest
 * avoids its neighbours as well as the walls.
 */
export function poseContact(
  document: SceneDocument,
  label: string,
  pose: Pose,
  poses: Record<string, Pose>,
  frame?: Arrangement,
): Contact | null {
  const index = contactIndex(document, frame);
  const guest = document.guests.find((entry) => entry.label === label);
  const positions = guestPositions(document, label, pose, frame?.held);
  if (!index || !guest || !positions || !document.contacts) return null;
  const scale = document.contacts.scale;
  const radii = document.contacts.radii;
  const others = otherGuests(document, label, poses, frame);
  let best: Contact = { margin: Infinity, distance: Infinity, guest: "", framework: "" };
  positions.forEach((position, atom) => {
    const symbol = sitesOf(document).symbol(guest.sites[atom]);
    const radius = radii[symbol];
    if (radius === undefined) return;
    const found = nearest(index, position, radius, scale, others);
    if (found && found.margin < best.margin) best = { ...found, guest: symbol };
  });
  return Number.isFinite(best.margin) ? best : null;
}

/** Every other guest's atoms, replicated, as a small list scanned directly. */
function otherGuests(
  document: SceneDocument,
  label: string,
  poses: Record<string, Pose>,
  frame?: Arrangement,
): Points | null {
  const radii = document.contacts?.radii ?? {};
  const base: Vec3[] = [];
  const symbols: string[] = [];
  for (const guest of document.guests) {
    if (guest.label === label) continue;
    const resting: Pose = frame
      ? { angles: [0, 0, 0], shift: [0, 0, 0] }
      : { angles: guest.angles, shift: guest.shift };
    const pose = poses[guest.label] ?? resting;
    const placed = guestPositions(document, guest.label, pose, frame?.held);
    if (!placed) continue;
    placed.forEach((position, atom) => {
      const symbol = sitesOf(document).symbol(guest.sites[atom]);
      if (radii[symbol] === undefined) return;
      base.push(position);
      symbols.push(symbol);
    });
  }
  return base.length ? replicate(document, base, symbols, radii) : null;
}

/**
 * The tightest contact of one atom, by growing shells of cells until it is safe.
 *
 * After every cell within `shell` steps has been scanned, any point still
 * unseen is further than `shell * CELL_SIZE` away, so its margin is at least
 * that minus the largest radius pair. Once the best margin found is under that
 * bound, nothing unscanned can beat it and the answer is exact.
 */
function nearest(
  index: CellGrid,
  position: Vec3,
  radius: number,
  scale: number,
  others: Points | null,
): Contact | null {
  let best: Contact = { margin: Infinity, distance: Infinity, guest: "", framework: "" };
  if (others) best = better(best, scanAll(others, position, radius, scale));
  const home = [0, 1, 2].map((axis) =>
    clampCell(Math.floor((position[axis] - index.origin[axis]) / CELL_SIZE), index.counts[axis]),
  );
  const reach = Math.max(...index.counts);
  for (let shell = 0; shell <= reach; shell += 1) {
    best = better(best, scanShell(index, home, shell, position, radius, scale));
    if (best.margin <= shell * CELL_SIZE - scale * (radius + index.maxRadius)) break;
  }
  return Number.isFinite(best.margin) ? best : null;
}

function better(current: Contact, candidate: Contact | null): Contact {
  return candidate && candidate.margin < current.margin ? candidate : current;
}

/** Every cell whose index differs from `home` by at most `shell` on every axis. */
function scanShell(
  index: CellGrid,
  home: number[],
  shell: number,
  position: Vec3,
  radius: number,
  scale: number,
): Contact | null {
  let best: Contact | null = null;
  for (let a = home[0] - shell; a <= home[0] + shell; a += 1) {
    if (a < 0 || a >= index.counts[0]) continue;
    for (let b = home[1] - shell; b <= home[1] + shell; b += 1) {
      if (b < 0 || b >= index.counts[1]) continue;
      for (let c = home[2] - shell; c <= home[2] + shell; c += 1) {
        if (c < 0 || c >= index.counts[2]) continue;
        // Only the newly reached ring: the inner cells were scanned last round.
        const inner =
          Math.abs(a - home[0]) < shell && Math.abs(b - home[1]) < shell && Math.abs(c - home[2]) < shell;
        if (inner) continue;
        const cell = (a * index.counts[1] + b) * index.counts[2] + c;
        for (let slot = index.starts[cell]; slot < index.starts[cell + 1]; slot += 1) {
          const found = measure(index, index.order[slot], position, radius, scale);
          if (!best || found.margin < best.margin) best = found;
        }
      }
    }
  }
  return best;
}

function scanAll(points: Points, position: Vec3, radius: number, scale: number): Contact | null {
  let best: Contact | null = null;
  for (let point = 0; point < points.radii.length; point += 1) {
    const found = measure(points, point, position, radius, scale);
    if (!best || found.margin < best.margin) best = found;
  }
  return best;
}

function measure(points: Points, point: number, position: Vec3, radius: number, scale: number): Contact {
  const dx = points.coordinates[point * 3] - position[0];
  const dy = points.coordinates[point * 3 + 1] - position[1];
  const dz = points.coordinates[point * 3 + 2] - position[2];
  const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
  return {
    margin: distance - scale * (radius + points.radii[point]),
    distance,
    guest: "",
    framework: points.symbols[point],
  };
}
