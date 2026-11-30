import { htmlBoot } from "./html-boot";
/**
 * The bounds a fetched run's stream (`stream.ts`) keeps to: what its pieces and frames may cost the tab, how far ahead
 * it asks, and how many requests it has in flight. One responsibility: the numbers, read once at boot where a test may
 * set them.
 */

/** What frames may cost the tab whatever the playhead needs: pieces, previews and composed frames together. */
export const HOLD_FLOOR = 256 * 1024 * 1024;
/**
 * What a device of `deviceMemory` GB (as the browser rounds it) lets frames cost the tab however large the run and
 * however fast it plays: a sixteenth of it, between `HOLD_FLOOR` and 1 GiB; 1 GiB on every device before 2026-11-29
 * (`spec/rendering/md60.md`). M2's whole loop is counted at about 730 MB (530 MB held), so a 16 GB machine holds it whole
 * and replays it from memory, and an 8 GB one (512 MiB) replays it from the frame store. A fixed 256 MB held M2's close
 * view still for most presents while the store was read again, so the cap scales with the machine instead.
 */
export function holdCeiling(deviceMemory = 8): number {
  return Math.min(1024 * 1024 * 1024, Math.max(HOLD_FLOOR, (deviceMemory * 1024 * 1024 * 1024) / 16));
}
/** What they may cost however large the run and however fast it plays, on this device. */
export const HOLD_CEILING = holdCeiling(typeof navigator === "undefined" ? undefined : (navigator as { deviceMemory?: number }).deviceMemory);
/** Seconds of playback asked for ahead of the playhead, at the rate it moves. */
export const AHEAD_SECONDS = 1;
/**
 * Requests asked of the browser at once. It sends six to one host at a time and queues the rest, so the link
 * stays busy while the page's thread is drawing rather than waiting for it to ask for the next piece: at a
 * million sites a frame is 270 requests.
 */
export const IN_FLIGHT = 64;
/** Frames composed ahead of the last one a picture reads, in the direction of play. */
export const COMPOSED_AHEAD = 3;
/** A move of more frames than this between two bound frames is a seek, not a pace. */
export const PACED_STEP = 8;
/** What a test may set the bound to (`window.__CAVITAS_STREAM_BUDGET__`, bytes), to fill it at a size SwiftShader draws fast. */
export const BUDGET_SET = htmlBoot<number>("__CAVITAS_STREAM_BUDGET__");
/** Where a test may say where frames are composed (`window.__CAVITAS_COMPOSER__`): "worker" or "page", whatever the run's size. */
export const COMPOSER_SET = htmlBoot<"worker" | "page">("__CAVITAS_COMPOSER__");
