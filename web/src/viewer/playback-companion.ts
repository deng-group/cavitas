import type { Vec3 } from "../types";
import type { Positions } from "./gl/positions";
import { framePresenceOf, type Frames } from "../state/playback";
import type { PlaybackScene } from "./playback";

/**
 * What else is drawn on the frames from position textures of its own, bound
 * to the same frames as the atoms' so the same four weights draw it: the
 * followed cavities (`CavityBand.timeline`). `positions` holds `frames`, one
 * texel a site; the pane and a split's page each write their own this way.
 */
export function companionOf(positions: Positions, frames: Frames): Required<Pick<PlaybackScene, "bound" | "solved">> {
  const presence = (frame: number): Uint8Array | null => framePresenceOf(frames, frame);
  let blend: Float32Array | undefined;
  return {
    bound(slot, frame) {
      positions.put(slot, frames.frame(frame), 0, presence(frame));
    },
    solved(slot, chosen, weights) {
      // Presence blends too, so a cavity arriving across a solved step still
      // fades in: written by hand rather than through `solve`, which takes it
      // whole or not at all.
      const sites = frames.sites;
      blend ??= new Float32Array(sites * 4);
      blend.fill(0);
      chosen.forEach((frame, at) => {
        const weight = weights[at];
        if (!weight) return;
        const coordinates = frames.frame(frame);
        const present = presence(frame);
        for (let site = 0; site < sites; site += 1) {
          blend![site * 4] += weight * coordinates[site * 3];
          blend![site * 4 + 1] += weight * coordinates[site * 3 + 1];
          blend![site * 4 + 2] += weight * coordinates[site * 3 + 2];
          blend![site * 4 + 3] += weight * (present ? present[site] : 1);
        }
      });
      const data = positions.writable(slot);
      data.set(blend.subarray(0, data.length));
      positions.textures[slot].needsUpdate = true;
    },
  };
}

/** A list of points as the flat triples a texture upload wants. */
export function flattenInto(points: readonly Vec3[], flat: Float32Array): Float32Array {
  points.forEach((point, at) => flat.set(point, at * 3));
  return flat;
}

/**
 * Where the atoms actually are part way through a step, for the fog and the pick.
 *
 * The card does this arithmetic itself and never hands it back, so the two
 * things that read world positions on the CPU — the depth cue's own band, and
 * what a click is tested against — would otherwise be a whole step behind
 * during a morph. It is one lerp per site, which is nothing beside the draw.
 */
export function blendInto(
  sequence: Frames,
  from: number,
  to: number,
  phase: number,
  into?: Vec3[],
): Vec3[] {
  const out = into ?? new Array<Vec3>(sequence.sites);
  const first = sequence.frame(from);
  // A streamed frame is borrowed until the next read: retain its values in the caller's own vectors.
  for (let site = 0; site < sequence.sites; site += 1) {
    const at = site * 3;
    const point = out[site] ?? (out[site] = [0, 0, 0]);
    point[0] = first[at]; point[1] = first[at + 1]; point[2] = first[at + 2];
  }
  const second = sequence.frame(to);
  for (let site = 0; site < sequence.sites; site += 1) {
    const at = site * 3;
    const point = out[site];
    point[0] += (second[at] - point[0]) * phase;
    point[1] += (second[at + 1] - point[1]) * phase;
    point[2] += (second[at + 2] - point[2]) * phase;
  }
  return out;
}
