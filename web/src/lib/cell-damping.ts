/**
 * Smooth motion: a run whose cell changes is drawn in its cell fitted by a damped smoothing spline, every atom at its
 * own fractional coordinates of its frame (`rust/cavitas-desktop/src/smooth_frames.rs`; `spec/rendering/trajectories.md`,
 * "Smooth motion"). The cell is the reference and nothing about an atom is averaged (user, 2026-11-07: "use the unit
 * cell as reference and normalized atom position based on unit cell, which then we suppress unit cell shake"; "just use
 * spline fit with some dampening to avoid frequent vibration"; "remove ur average molecule posiiton thing").
 */

/** The damping the settings ask of the host, in frames: 1 while smoothing is off, which is the frames as read. */
export function cellDamping(settings: { smoothMotion: boolean; smoothMotionDamping: number }): number {
  return settings.smoothMotion ? Math.max(1, Math.round(settings.smoothMotionDamping)) : 1;
}

/** Damping used by drawing fits; zero disables both fitting and feature preprocessing. */
export function motionDamping(settings: { smoothMotion: boolean; smoothMotionDamping: number }): number {
  return settings.smoothMotion ? Math.max(0, Math.round(settings.smoothMotionDamping)) : 0;
}
