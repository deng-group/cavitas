import { useScene } from "../state/store";
import { editedFrames, relatedFrames } from "../state/frame-poses";
import { eventOnFrame, homeOnFrame, pendingTrack } from "../state/cavity-track";
import { sceneFrames, usePlayback } from "../state/playback";
import { useRuntime } from "../state/runtime";
import { Button, Row } from "../ui/controls";

/** The followed cavity that holds the guest on the frame on screen, once cavities are followed. */
export function GuestHome({ label }: { label: string }) {
  const document = useScene((state) => state.document);
  const index = usePlayback((state) => state.index);
  if (!document.frames?.cavityTrack || pendingTrack(document)) return null;
  const home = homeOnFrame(document, label, index);
  const arrived = home ? eventOnFrame(document, home, index) : null;
  return (
    <Row label="In" hint="The followed cavity that holds the guest's centre of mass on this frame">
      <span data-guest-home={home ?? ""} className="font-mono text-[11px] tabular-nums text-ink">
        {home ?? "between cavities"}
      </span>
      {arrived && <span className="text-[11px] text-ink-muted">{arrived}</span>}
    </Row>
  );
}

/**
 * Which frames a pose is being set on, and the one way to widen that.
 *
 * In a sequence the fields pose the frame on screen and no other. The frames of
 * a list need not be one motion, and along one band the framework can close or
 * split the cavity the guest was named for, so a pose that is right on one
 * image can put the molecule inside a wall on the next. Copying it further is
 * therefore a press of its own, and each press names in its tooltip how many
 * frames it will change. What the frames are is asked of `relatedFrames`: the
 * frames the guest stays in one followed cavity, the run no cut interrupts, or
 * every frame.
 */
export function PoseScope({ label }: { label: string }) {
  const runtime = useRuntime();
  const document = useScene((state) => state.document);
  const framePoses = useScene((state) => state.framePoses);
  const pose = useScene((state) => state.poses[label]);
  const copyPose = useScene((state) => state.copyPose);
  const resetEverywhere = useScene((state) => state.resetPoseEverywhere);
  const index = usePlayback((state) => state.index);
  const frames = sceneFrames(runtime);
  if (!frames || frames.count < 2 || !pose) return null;

  const edited = editedFrames(framePoses, label);
  const home = homeOnFrame(document, label, index);
  const sameHome = relatedFrames("home", index, label, runtime);
  const piece = relatedFrames("piece", index, undefined, runtime);
  const every = relatedFrames("every", index, undefined, runtime);
  const moved = Boolean(framePoses[index]?.[label]);
  const cut = piece.length < every.length;

  return (
    <Row
      label="Other frames"
      hint="The fields move the guest in the frame on screen only. Copy the pose to reach other frames; each is read against that frame's own guest."
    >
      <div data-edited-frames={edited.length} className="flex flex-wrap justify-end gap-0.5">
        {home && sameHome.length > 1 && sameHome.length < every.length && (
          <Button
            disabled={!moved}
            onClick={() => copyPose(label, pose, sameHome)}
            title={`Copy this pose to the ${sameHome.length} frames around this one in which the guest is still in ${home}`}
          >
            In {home}
          </Button>
        )}
        {cut && (
          <Button
            disabled={!moved}
            onClick={() => copyPose(label, pose, piece)}
            title={`Copy this pose to the ${piece.length} frames joined to this one without a cut`}
          >
            Joined
          </Button>
        )}
        <Button
          disabled={!moved}
          onClick={() => copyPose(label, pose, every)}
          title={`Copy this pose to all ${every.length} frames, each read against its own guest`}
        >
          Copy to all
        </Button>
        <Button
          disabled={!edited.length}
          onClick={() => resetEverywhere(label)}
          title="Put this guest back where every frame had it"
        >
          Reset all
        </Button>
      </div>
    </Row>
  );
}
