/** Presence of an arriving layer element at the shared drawing time. */
export function markerArrival(bornAt: number, now: number, duration: number): number {
  if (duration <= 0 || !bornAt) return 1;
  return Math.max(0, Math.min(1, (now - bornAt) / duration));
}