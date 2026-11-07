import type { CavityOverride, FramePoses, Pose, Vec3 } from "../types";
import { plainObject } from "../settings/remember";
import type { CameraFrame } from "../viewer/frame";
export { plainObject, sanitizedForced, sanitizedSettings } from "../settings/remember";

/**
 * What a remembered record is allowed to put back into the running scene,
 * beside the settings (whose rules are the settings component's:
 * `settings/remember.ts`, re-exported here).
 *
 * Everything here answers one question: is this value the kind of thing the
 * field it is going into holds? Unknown and invalid values are dropped field by
 * field, while valid values are taken exactly as they stand.
 */

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Three finite numbers, which is what every angle, offset and shift is. */
function triplet(value: unknown): Vec3 | null {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(isNumber)) return null;
  return [value[0], value[1], value[2]] as Vec3;
}

/** Guest poses by label, keeping only those written as two finite triplets. */
export function sanitizedPoses(value: unknown): Record<string, Pose> {
  const poses: Record<string, Pose> = {};
  for (const [label, entry] of Object.entries(plainObject(value))) {
    const pose = plainObject(entry);
    const angles = triplet(pose.angles);
    const shift = triplet(pose.shift);
    if (angles && shift) poses[label] = { angles, shift };
  }
  return poses;
}

/** A sequence's poses by frame index, keeping only whole numbered frames. */
export function sanitizedFramePoses(value: unknown): FramePoses | undefined {
  if (!value || typeof value !== "object") return undefined;
  const framePoses: FramePoses = {};
  for (const [frame, entry] of Object.entries(plainObject(value))) {
    if (!/^\d+$/.test(frame)) continue;
    const poses = sanitizedPoses(entry);
    if (Object.keys(poses).length) framePoses[frame] = poses;
  }
  return framePoses;
}

/**
 * Per-cavity departures by label, field by field.
 *
 * An override is three optional fields, so it is rebuilt rather than checked:
 * a record carrying a rotted colour beside a good `hidden` keeps the `hidden`.
 * One that ends up empty is dropped, because an empty override is what the
 * panel counts as "no longer changed".
 */
export function sanitizedOverrides(value: unknown): Record<string, CavityOverride> {
  const overrides: Record<string, CavityOverride> = {};
  for (const [label, entry] of Object.entries(plainObject(value))) {
    const source = plainObject(entry);
    const override: CavityOverride = {};
    if (typeof source.color === "string") override.color = source.color;
    if (isNumber(source.opacity)) override.opacity = source.opacity;
    if (typeof source.hidden === "boolean") override.hidden = source.hidden;
    if (Object.keys(override).length) overrides[label] = override;
  }
  return overrides;
}

/** Which named groups were left open, as booleans by group id. */
export function sanitizedFolds(value: unknown): Record<string, boolean> {
  const folds: Record<string, boolean> = {};
  for (const [id, open] of Object.entries(plainObject(value))) {
    if (typeof open === "boolean") folds[id] = open;
  }
  return folds;
}

/** The camera as the six numbers and one multiplier the scene panel shows. */
export function sanitizedCamera(value: unknown): CameraFrame | undefined {
  const source = plainObject(value);
  const angles = triplet(source.angles);
  const offset = triplet(source.offset);
  if (!angles || !offset || !isNumber(source.zoom) || source.zoom <= 0) return undefined;
  return { angles, offset, zoom: source.zoom };
}

/** A stored string, or nothing — used for the tab and for the names. */
export function sanitizedText(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}
