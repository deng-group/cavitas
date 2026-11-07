import type { FramePoses, GuestDocument, Pose, SceneDocument, SitePoints, Vec3 } from "../types";
import { apply, rotationFromAngles } from "../lib/math";
import { sitesOf } from "../document/sites";

/**
 * What a guest's pose is, as records: where the fields open, what a frame keeps.
 *
 * Pure functions over the scene and the records, kept apart from the store so
 * that the store is only the state and its actions, and so that
 * `state/frame-poses.ts`, which the store must not import, can read them too.
 */

/**
 * The pose a guest's fields open at, and the one Reset returns them to.
 *
 * A still scene opens at the pose its document reports: the one a search found,
 * or, for a guest the file already held, the orientation it arrived in and the
 * offset of its centre from the cavity's.
 *
 * A sequence opens at nothing. Its guest is in a different place in every frame
 * — in the band this was written for it leaves its cavity altogether — so a
 * single stored offset would be the truth about one image and a wrong number
 * over the rest of the scrub, and the offset track, which reaches as far as the
 * cavity's own radius, would be pointing off its end. The frame on screen is
 * the zero instead, and the fields say how far the molecule has been turned and
 * moved from where that image has it. See `lib/guests.ts`.
 */
export function openingPose(scene: SceneDocument, guest: GuestDocument): Pose {
  if (scene.frames) return { angles: [0, 0, 0], shift: [0, 0, 0] };
  return { angles: guest.angles, shift: guest.shift };
}

export function initialPoses(scene: SceneDocument): Record<string, Pose> {
  return Object.fromEntries(
    scene.guests.map((guest) => [guest.label, openingPose(scene, guest)]),
  );
}

/** Whether a pose asks for anything: a moved field, against a sequence's zero. */
function moves(pose: Pose): boolean {
  return [0, 1, 2].some((axis) => pose.angles[axis] !== 0 || pose.shift[axis] !== 0);
}

/**
 * The sequence's records with one guest's pose set on some frames.
 *
 * A pose that moves nothing is removed rather than stored, and a frame left
 * with no guests is removed with it, so "edited" always means "moved".
 */
export function withPose(
  framePoses: FramePoses,
  label: string,
  pose: Pose | null,
  frames: readonly number[],
): FramePoses {
  const next: FramePoses = { ...framePoses };
  for (const frame of frames) {
    const { [label]: _dropped, ...others } = next[frame] ?? {};
    const held = pose && moves(pose) ? { ...others, [label]: pose } : others;
    if (Object.keys(held).length) next[frame] = held;
    else delete next[frame];
  }
  return next;
}

/** Every guest's pose on one frame of a sequence: its own, or that frame's zero. */
export function posesAt(scene: SceneDocument, framePoses: FramePoses, frame: number): Record<string, Pose> {
  const own = framePoses[frame] ?? {};
  return Object.fromEntries(
    scene.guests.map((guest) => [guest.label, own[guest.label] ?? openingPose(scene, guest)]),
  );
}

/**
 * A sequence's remembered poses, checked against this scene.
 *
 * A record written before poses were kept per frame holds one pose per guest
 * that moved it in every frame, and it is read back as exactly that.
 */
export function restoredFramePoses(
  scene: SceneDocument,
  remembered: FramePoses | undefined,
  flat: Record<string, Pose> | undefined,
): FramePoses {
  const count = scene.frames?.count ?? 0;
  if (!count) return {};
  const labels = new Set(scene.guests.map((guest) => guest.label));
  let framePoses: FramePoses = {};
  if (remembered) {
    for (const [frame, poses] of Object.entries(remembered)) {
      const index = Number(frame);
      if (!Number.isInteger(index) || index < 0 || index >= count) continue;
      for (const [label, pose] of Object.entries(poses)) {
        if (labels.has(label)) framePoses = withPose(framePoses, label, pose, [index]);
      }
    }
    return framePoses;
  }
  const every = Array.from({ length: count }, (_, index) => index);
  for (const [label, pose] of Object.entries(flat ?? {})) {
    if (labels.has(label)) framePoses = withPose(framePoses, label, pose, every);
  }
  return framePoses;
}

/**
 * Where every atom currently sits, with each edited guest moved as one body.
 *
 * A pose is a rotation about the guest's own centre followed by a shift of that
 * centre, so the offsets recorded at insertion time are rotated and re-anchored
 * rather than accumulated: typing an angle twice gives the same answer as
 * typing it once, and returning a field to its original value returns the
 * guest exactly to where the search left it.
 */
export function positionsFor(scene: SceneDocument, poses: Record<string, Pose>): Vec3[] {
  // The document's own points, shared, or a table's made here: a posed guest's
  // sites get new points below, and nothing writes into a point it was handed.
  const sites = sitesOf(scene);
  const positions = Array.from({ length: sites.length }, (_, site) => sites.cartesian(site));
  for (const guest of scene.guests) {
    const pose = poses[guest.label];
    if (!pose) continue;
    const rotation = rotationFromAngles(pose.angles);
    const center = guest.center.map((value, axis) => value + pose.shift[axis]) as Vec3;
    guest.sites.forEach((site, index) => {
      const offset = apply(rotation, guest.bodyOffsets[index]);
      positions[site] = center.map((value, axis) => value + offset[axis]) as Vec3;
    });
  }
  return positions;
}

/** Where every atom currently sits, as `positionsFor` puts it, with no point made per site while no guest is posed. */
export function pointsFor(scene: SceneDocument, poses: Record<string, Pose>): SitePoints {
  return scene.guests.some((guest) => poses[guest.label]) ? positionsFor(scene, poses) : sitesOf(scene).points();
}

/** Where one atom sits, as `positionsFor` would put it, without placing every other. */
export function positionOf(scene: SceneDocument, poses: Record<string, Pose>, site: number): Vec3 {
  for (const guest of scene.guests) {
    const pose = poses[guest.label];
    const index = pose ? guest.sites.indexOf(site) : -1;
    if (!pose || index < 0) continue;
    const offset = apply(rotationFromAngles(pose.angles), guest.bodyOffsets[index]);
    return guest.center.map((value, axis) => value + pose.shift[axis] + offset[axis]) as Vec3;
  }
  return [...sitesOf(scene).cartesian(site)] as Vec3;
}

/** Whether a guest has been moved away from the pose its search reported. */
export function poseIsEdited(scene: SceneDocument, poses: Record<string, Pose>, label: string): boolean {
  const guest = scene.guests.find((entry) => entry.label === label);
  const pose = poses[label];
  if (!guest || !pose) return false;
  const opening = openingPose(scene, guest);
  return [0, 1, 2].some(
    (axis) =>
      Math.abs(pose.angles[axis] - opening.angles[axis]) > 1e-9 ||
      Math.abs(pose.shift[axis] - opening.shift[axis]) > 1e-9,
  );
}
