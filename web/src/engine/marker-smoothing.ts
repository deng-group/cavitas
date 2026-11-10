import type { Vec3 } from "../types";
export const LABEL_PENALTY_FACTOR = 40;
export interface SmoothedMarkerStand { shift: Vec3; labelShift: Vec3; radius: number }
export interface FractionalMarker { id: string; fractional: Vec3; radius: number }
/** Fit each uninterrupted id once, in continuous fractional coordinates. No fitting during presentation. */
export function smoothMarkerSeries(frames: readonly (readonly FractionalMarker[] | null | undefined)[],
  fit: (values: ArrayLike<number>, penaltyFactor?: number) => Float64Array): Map<string, SmoothedMarkerStand>[] {
  const stands = frames.map(() => new Map<string, SmoothedMarkerStand>());
  const runs = new Map<string, { frames: number[]; at: Vec3[]; radii: number[] }[]>();
  frames.forEach((items, frame) => {
    for (const item of items ?? []) {
      const own = runs.get(item.id) ?? [];
      runs.set(item.id, own);
      const run = own[own.length - 1];
      if (run && run.frames[run.frames.length - 1] === frame - 1) {
        const last = run.at[run.at.length - 1];
        run.frames.push(frame);
        run.at.push(item.fractional.map((value, axis) => value - Math.round(value - last[axis])) as Vec3);
        run.radii.push(item.radius);
      } else {
        own.push({ frames: [frame], at: [[...item.fractional] as Vec3], radii: [item.radius] });
      }
    }
  });
  for (const [label, own] of runs) {
    for (const run of own) {
      const axes = [0, 1, 2].map((axis) => fit(run.at.map((point) => point[axis])));
      const labels = [0, 1, 2].map((axis) => fit(run.at.map((point) => point[axis]), LABEL_PENALTY_FACTOR));
      const radii = fit(run.radii);
      run.frames.forEach((frame, at) => {
        // Only the fit's own correction: the whole cells the unwrap added stay out, so the sphere keeps its image. A
        // correction within rounding is none, so a path the fit keeps (a steady drift) is drawn exactly as searched.
        const shift = [0, 1, 2].map((axis) => axes[axis][at] - run.at[at][axis]) as Vec3;
        const radius = Math.max(0, radii[at]);
        const raw = run.radii[at];
        stands[frame].set(label, {
          shift: shift.map((value) => (Math.abs(value) < 1e-9 ? 0 : value)) as Vec3,
          labelShift: [0, 1, 2].map((axis) => labels[axis][at] - run.at[at][axis]) as Vec3,
          radius: Math.abs(radius - raw) < 1e-9 ? raw : radius,
        });
      });
    }
  }
  return stands;
}
