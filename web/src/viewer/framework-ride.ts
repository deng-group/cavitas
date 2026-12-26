import { SphereAttachment, Surroundings, WallAttachment } from "../engine/attachment";
import type { MarkerRide } from "../engine/marker-follower";
import { elementRadius } from "../lib/elements";
import type { Frames } from "../state/playback";
import { sitesOf } from "../document/sites";
import type { SceneDocument } from "../types";

/**
 * The marks and regions of one frame carried by the framework to the frames nobody searched (`spec/rendering/cavities.md`).
 *
 * A streamed run, a written page and a run still being searched have none of their own on most frames, and drew one frame's standing still while the atoms moved through them. Here that frame's walls and spheres are attached to its atoms and move as they do. A frame that was searched is drawn from its own search, unmoved.
 */

/** Points between two of the wall lattice, Å, and the most of them: past it the lattice is coarser. */
const WALL_SPACING = 0.5;
const MOST_WALL_POINTS = 65_536;
const FRAMES_KEPT = 6;

export interface FrameworkRide extends MarkerRide {
  /** The wall lattice over the cell: its points stand at (i + 0.5) / n along each axis, the third axis fastest. */
  readonly shape: readonly [number, number, number];
  /** How far each wall point has moved on `frame` from where the search found it, fractional; null where the frame was searched itself. */
  walls(frame: number): Float32Array | null;
  /** `frame`'s coordinates changed: a fetched frame, more of which arrived. */
  forget(frame: number): void;
}

/** What a run's rides share: its framework on the frame searched, and the wall lattice held by it, each made when something is first carried. */
class Binding {
  private surroundings: Surroundings | null = null;
  readonly shape: [number, number, number];
  /** How many times wider than its best the lattice stands in a large cell. */
  private readonly coarseness: number;
  private readonly rests = new Map<number, Float32Array>();
  private wall: WallAttachment | null = null;

  constructor(private readonly document: SceneDocument, readonly frames: Frames, private readonly guests: ReadonlySet<number>, readonly reference: number) {
    const lengths = document.lattice.matrix.map(row => Math.hypot(...row));
    const spacing = Math.max(WALL_SPACING, Math.cbrt((lengths[0] * lengths[1] * lengths[2]) / MOST_WALL_POINTS));
    this.coarseness = spacing / WALL_SPACING;
    this.shape = lengths.map(length => Math.max(2, Math.floor(length / spacing))) as [number, number, number];
  }

  get around(): Surroundings {
    if (this.surroundings) return this.surroundings;
    const { matrix, inverse } = this.document.lattice, atoms = sitesOf(this.document);
    const sites = Int32Array.from({ length: Math.min(this.frames.sites, atoms.length) }, (_, site) => site).filter(site => !this.guests.has(site));
    const radii = Float32Array.from(sites, site => elementRadius(atoms.symbol(site)));
    return (this.surroundings = new Surroundings({ positions: this.rest(this.reference), sites, radii, matrix, inverse }));
  }

  /** A searched frame's coordinates, copied: a fetched frame's are lent until the next is read. */
  rest(frame: number): Float32Array {
    let rest = this.rests.get(frame);
    if (!rest) {
      const { stream } = this.frames;
      rest = stream && !stream.exact(frame) ? Float32Array.from(sitesOf(this.document).coordinates()) : this.frames.frame(frame).slice();
      if (this.rests.size > 1) for (const known of this.rests.keys()) if (known !== this.reference) { this.rests.delete(known); break; }
      this.rests.set(frame, rest);
    }
    return rest;
  }

  walls(): WallAttachment {
    if (this.wall) return this.wall;
    const { matrix } = this.document.lattice;
    const [n0, n1, n2] = this.shape;
    const points = new Float32Array(3 * n0 * n1 * n2);
    let at = 0;
    for (let i = 0; i < n0; i += 1) for (let j = 0; j < n1; j += 1) for (let k = 0; k < n2; k += 1) for (let d = 0; d < 3; d += 1) {
      points[at++] = ((i + 0.5) / n0) * matrix[0][d] + ((j + 0.5) / n1) * matrix[1][d] + ((k + 0.5) / n2) * matrix[2][d];
    }
    return (this.wall = new WallAttachment(points, this.around, this.coarseness));
  }
}

type StandsFor = (frame: number) => number;
interface Known { key: string; binding: Binding | null; rides: WeakMap<StandsFor, FrameworkRide> }
const bindings = new WeakMap<Frames, Known>();

/** What carries a layer's marks or regions through `frames`, each from the frame that stands for it (`standsFor`); null for a framework that stands still. */
export function rideOf(document: SceneDocument, frames: Frames | null, standsFor: StandsFor): FrameworkRide | null {
  if (!frames || frames.count < 2 || !frames.movingFramework) return null;
  const reference = document.frames?.reference ?? 0;
  const key = JSON.stringify([reference, document.lattice.matrix, document.guestIndices]);
  let known = bindings.get(frames);
  if (known?.key !== key) {
    const guests = new Set(document.guestIndices);
    const framework = Math.min(frames.sites, sitesOf(document).length) > guests.size;
    known = { key, binding: framework ? new Binding(document, frames, guests, reference) : null, rides: new WeakMap() };
    bindings.set(frames, known);
  }
  if (!known.binding) return null;
  let ride = known.rides.get(standsFor);
  if (!ride) known.rides.set(standsFor, (ride = made(known.binding, standsFor, document)));
  return ride;
}

function made(binding: Binding, searched: (frame: number) => number, document: SceneDocument): FrameworkRide {
  const { frames } = binding;
  const { inverse } = document.lattice;
  const kept = new Map<number, Float32Array>();
  return {
    count: frames.count,
    shape: binding.shape,
    walls(frame) {
      const from = searched(frame);
      if (from === frame) return null;
      const known = kept.get(frame);
      if (known) {
        kept.delete(frame);
        kept.set(frame, known);
        return known;
      }
      let into: Float32Array | undefined;
      if (kept.size >= FRAMES_KEPT) {
        const oldest = kept.keys().next().value!;
        into = kept.get(oldest);
        kept.delete(oldest);
      }
      const rest = binding.rest(from);
      const moved = binding.walls().moves(rest, frames.frame(frame), into);
      for (let at = 0; at < moved.length; at += 3) {
        const x = moved[at], y = moved[at + 1], z = moved[at + 2];
        for (let axis = 0; axis < 3; axis += 1) moved[at + axis] = x * inverse[0][axis] + y * inverse[1][axis] + z * inverse[2][axis];
      }
      kept.set(frame, moved);
      return moved;
    },
    forget(frame) {
      if (frames.stream) kept.delete(frame);
    },
    carrier() {
      let held: { from: number; spheres: SphereAttachment[] } | null = null;
      const change = new Float64Array(4);
      return (frame, stands, texels) => {
        const from = searched(frame);
        if (from === frame) return stands;
        const rest = binding.rest(from);
        const spheres = stands.length / (3 * texels);
        const base = (sphere: number) => 3 * texels * sphere;
        if (held?.from !== from || held.spheres.length !== spheres) {
          held = { from, spheres: Array.from({ length: spheres }, (_, sphere) =>
            new SphereAttachment([stands[base(sphere)], stands[base(sphere) + 1], stands[base(sphere) + 2]], binding.around, rest)) };
        }
        const now = frames.frame(frame);
        const moved = Float32Array.from(stands);
        held.spheres.forEach((sphere, index) => {
          sphere.change(rest, now, change);
          const at = base(index);
          for (let d = 0; d < 3; d += 1) {
            moved[at + d] += change[d];
            moved[at + 6 + d] += change[d];
          }
          moved[at + 3] = Math.max(0, moved[at + 3] + change[3]);
        });
        return moved;
      };
    },
  };
}
