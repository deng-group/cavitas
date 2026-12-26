/** Where a run's molecules are on each frame, as the scene's own record of its followed cavities says (`frames.cavityTrack`). */
import type { SceneDocument } from "../types";

const settled = (document: SceneDocument) => {
  const track = document.frames?.cavityTrack as (NonNullable<NonNullable<SceneDocument["frames"]>["cavityTrack"]> & { pending?: boolean }) | undefined;
  // While frames are still being searched the places have no lasting names.
  return track?.pending ? undefined : track;
};

/** The place that holds a molecule on each frame, null where none does; undefined for a run nobody followed. */
export const homesOf = (document: SceneDocument, molecule: string): readonly (string | null)[] | undefined => {
  const track = settled(document);
  return track && (track.homes[molecule] ?? []);
};

/** How a place came to be what it is on this frame, in a few words. */
export function eventOnFrame(document: SceneDocument, place: string, frame: number): string | null {
  const tracked = settled(document)?.frames[frame]?.find(({ label }) => label === place);
  if (!tracked) return null;
  if (tracked.event === "split") return `split from ${tracked.source[0]}`;
  if (tracked.event === "merged") return `merged from ${tracked.source.join(" and ")}`;
  return tracked.event === "born" ? "opened here" : null;
}
