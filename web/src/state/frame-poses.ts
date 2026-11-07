import type { FramePoses, Pose, SceneDocument } from "../types";
import { useScene } from "./store";
import { posesAt } from "./pose-records";
import { cavityTrack, pendingTrack } from "./cavity-track";
import { framePresence, poseFrames, sceneFrames, usePlayback } from "./playback";
import { onlyRuntime, type Runtime } from "./runtime";

/**
 * A sequence's poses, one record per frame, and the poses on screen kept in step.
 *
 * The panel, the clearance, the export and the link all read `poses`, which is
 * one record: the pose of each guest on the frame being looked at. In a
 * sequence that record is a reading of `framePoses` at the playhead, and this
 * is the one place the two are kept in agreement. A field typed into `poses`
 * is filed under the frame on screen; a playhead that lands on another frame
 * brings that frame's own record back into `poses`. Nothing else writes either
 * direction, so no caller has to know a sequence is there.
 *
 * Which frames a pose may be copied to is asked of `relatedFrames`, which is
 * the seam a tracked cavity will answer through when there is one.
 */

/** The groups of frames a pose can be copied across, in the order they widen. */
export type FrameReach = "home" | "piece" | "every";

function same(first: Record<string, Pose>, second: Record<string, Pose>): boolean {
  return JSON.stringify(first) === JSON.stringify(second);
}

/** The guests on screen that a hand has moved, as the record a frame keeps. */
function movedOnly(scene: SceneDocument, poses: Record<string, Pose>): Record<string, Pose> {
  const zero = posesAt(scene, {}, 0);
  return Object.fromEntries(
    Object.entries(poses).filter(([label, pose]) => zero[label] && !same({ pose }, { pose: zero[label] })),
  );
}

function filed(framePoses: FramePoses, frame: number, poses: Record<string, Pose>): FramePoses {
  const next = { ...framePoses };
  if (Object.keys(poses).length) next[frame] = poses;
  else delete next[frame];
  return next;
}

/**
 * Keep `poses` and `framePoses` in step, and the frames' coordinates with them.
 *
 * Started once, after `watchScene`, so a swapped scene has dropped its old
 * frames before its guests are written into the new ones.
 */
export function watchFramePoses(runtime: Runtime = onlyRuntime()): () => void {
  let heldPoses = useScene.of(runtime).getState().poses;
  let heldFrames = useScene.of(runtime).getState().framePoses;
  let heldDocument = useScene.of(runtime).getState().document;
  let heldIndex = usePlayback.of(runtime).getState().index;

  const show = (index: number) => {
    const state = useScene.of(runtime).getState();
    if (!state.document.frames) return;
    const poses = posesAt(state.document, state.framePoses, index);
    heldPoses = same(poses, state.poses) ? state.poses : poses;
    if (heldPoses !== state.poses) useScene.of(runtime).setState({ poses: heldPoses });
  };

  poseFrames(heldDocument, heldFrames, runtime);
  show(heldIndex);

  const fromScene = useScene.of(runtime).subscribe((state) => {
    if (state.document !== heldDocument) {
      heldDocument = state.document;
      heldFrames = state.framePoses;
      poseFrames(state.document, state.framePoses, runtime);
      show(usePlayback.of(runtime).getState().index);
      return;
    }
    if (state.document.frames && state.poses !== heldPoses) {
      heldPoses = state.poses;
      const index = usePlayback.of(runtime).getState().index;
      const moved = movedOnly(state.document, state.poses);
      if (!same(moved, state.framePoses[index] ?? {})) {
        useScene.of(runtime).setState({ framePoses: filed(state.framePoses, index, moved) });
        return;
      }
    }
    if (state.framePoses !== heldFrames) {
      heldFrames = state.framePoses;
      poseFrames(state.document, state.framePoses, runtime);
      show(usePlayback.of(runtime).getState().index);
    }
  });

  const fromPlayhead = usePlayback.of(runtime).subscribe((state) => {
    if (state.index === heldIndex) return;
    heldIndex = state.index;
    show(state.index);
  });

  return () => {
    fromScene();
    fromPlayhead();
  };
}

/**
 * The frames a pose on `frame` can be copied to.
 *
 * `home` is the run of frames around it in which the guest sits in the same
 * followed cavity, which exists once the cavities have been followed through
 * the frames (see `state/cavity-track.ts`): a pose set against one void means
 * the same thing wherever the guest is still in that void, and nothing where
 * it has left it. `piece` is the run of frames the sequence says are one
 * motion: every step between them found a correspondence, so no cut lies
 * between this frame and those. `every` is the whole list, chosen out loud.
 */
export function relatedFrames(reach: FrameReach, frame: number, label?: string, runtime: Runtime = onlyRuntime()): number[] {
  const frames = sceneFrames(runtime);
  if (!frames) return [];
  const all = Array.from({ length: frames.count }, (_, index) => index);
  if (reach === "every") return all;
  if (reach === "home") {
    const document = useScene.of(runtime).getState().document;
    const homes = label && !pendingTrack(document) ? cavityTrack(document)?.homes[label] : undefined;
    const here = homes?.[frame];
    if (!homes || !here) return [];
    let first = frame;
    while (first > 0 && homes[first - 1] === here) first -= 1;
    let last = frame;
    while (last < frames.count - 1 && homes[last + 1] === here) last += 1;
    return all.slice(first, last + 1);
  }
  const cut = (gap: number) => frames?.steps[gap]?.rung === "none";
  let first = frame;
  while (first > 0 && !cut(first - 1)) first -= 1;
  let last = frame;
  while (last < frames.count - 1 && !cut(last)) last += 1;
  return all.slice(first, last + 1);
}

/** Which frames hold a moved pose for this guest, in order. */
export function editedFrames(framePoses: FramePoses, label: string): number[] {
  return Object.entries(framePoses)
    .filter(([, poses]) => poses[label])
    .map(([frame]) => Number(frame))
    .sort((first, second) => first - second);
}

/** Whether a guest's atoms are all in one frame, which a loading series need not give. */
export function guestIsPresent(sites: readonly number[], frame: number, runtime: Runtime = onlyRuntime()): boolean {
  const presence = framePresence(frame, runtime);
  return !presence || sites.every((site) => presence[site]);
}
