/** What the page did to the coordinates a host holds: a host that writes a run for a feature's Python puts them on top. */
import { cellDamping } from "../lib/cell-damping";
import { poseIsEdited } from "../state/pose-records";
import type { Runtime } from "../state/runtime";
import { useScene } from "../state/store";
import { runOf } from "./run";

export interface RunChanges {
  /** How many frames a changing cell is smoothed over; 1 is the cell as read. */
  cellDamping: number;
  /** The molecules turned by hand, frame by frame: their sites, and `x y z` in Å for each. */
  moved: { frame: number; sites: number[]; positions: number[] }[];
}

/** The changes to frames `first` to `last`, both included. */
export async function changesOf(runtime: Runtime, first: number, last: number, signal?: AbortSignal): Promise<RunChanges> {
  const { document, poses, framePoses, settings } = useScene.of(runtime).getState();
  const run = runOf(runtime);
  const turned = document.frames
    ? Object.entries(framePoses).map(([frame, held]) => ({ frame: Number(frame), labels: Object.keys(held) }))
    : [{ frame: document.selectionIndex ?? 0, labels: Object.keys(poses).filter((label) => poseIsEdited(document, poses, label)) }];
  const moved: RunChanges["moved"] = [];
  for (const { frame, labels } of turned) {
    const sites = document.guests.filter(({ label }) => labels.includes(label)).flatMap((guest) => guest.sites);
    if (frame < first || frame > last || !sites.length) continue;
    const drawn = await run.positions(frame, signal);
    moved.push({ frame, sites, positions: sites.flatMap((site) => [...drawn.subarray(site * 3, site * 3 + 3)]) });
  }
  return { cellDamping: cellDamping(settings), moved };
}
