/** Which copy of each atom stands in the lattice box on a frame, for shapes that follow atoms and for `run.images`. The rule is `imagesInBox` (`origin.ts`). */
import type { SitePoints } from "../document/structure-types";
import { sceneFrames } from "../state/playback";
import { pointsFor } from "../state/pose-records";
import { paneSlot, type Runtime } from "../state/runtime";
import { useScene } from "../state/store";
import { imagesInBox } from "./origin";

type Home = (site: number) => readonly number[];
const none: readonly number[] = [0, 0, 0];

/** The places of a scene as one column of their own. */
export function columnOf(points: SitePoints): Float32Array {
  if (points.column) return Float32Array.from(points.column);
  const column = new Float32Array(points.length * 3);
  for (let site = 0; site < points.length; site += 1) column.set(points.at(site)!, site * 3);
  return column;
}

/**
 * The copies on the frame the playhead is on or has left, one function for as long as they may be the same. Between two
 * frames both ends of what follows an atom stand in the copy of the first, or it would slide across the cell.
 */
export const homesOf = paneSlot((runtime: Runtime) => {
  let held: { of: readonly unknown[]; home: Home } | null = null;
  return (time: number): Home => {
    const { document, settings, poses, framePoses } = useScene.of(runtime).getState();
    const frames = sceneFrames(runtime), run = frames && frames.count > 1 ? frames : null;
    const frame = run ? Math.max(0, Math.min(run.count - 1, Math.floor(time))) : 0;
    const of = [frame, document.sites, document.lattice, document.periodicContext, run?.stream?.version(frame), poses, framePoses, settings];
    if (held && held.of.every((part, at) => part === of[at])) return held.home;
    let images: ReturnType<typeof imagesInBox> | null = null;
    // Worked out when the first shape that follows an atom asks: a scene with none places nothing.
    const home: Home = (site) => (images ??= imagesInBox(document, settings, run ? run.frame(frame) : columnOf(pointsFor(document, poses))))[site] ?? none;
    held = { of, home };
    return home;
  };
});
