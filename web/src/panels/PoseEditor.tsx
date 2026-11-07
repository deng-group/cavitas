import { useRuntime } from "../state/runtime";
import { useMemo } from "react";
import { RotateCcw } from "lucide-react";
import { useScene } from "../state/store";
import { openingPose, poseIsEdited } from "../state/pose-records";
import { frameArrival, usePlayback } from "../state/playback";
import { guestIsPresent } from "../state/frame-poses";
import { centerOfMass } from "../lib/guests";
import { poseContact } from "../lib/contacts";
import { poseSnippet } from "../lib/snippet";
import { AxisTriplet } from "../ui/AxisTriplet";
import { CopyButton } from "../ui/CopyButton";
import { Button, Note } from "../ui/controls";
import { GuestGizmo } from "./GuestGizmo";
import { GuestHome, PoseScope } from "./PoseScope";
import type { Vec3 } from "../types";

/** How far past the wall the offset track reaches, in angstroms. */
const THROUGH_THE_WALL = 2;
/** The track's reach when there is no wall to measure against. */
const OPEN_REACH = 5;

/**
 * The rotation and offset of one guest: six numbers, their tracks, and a gizmo.
 *
 * Both triplets take exactly the values an insertion result reports, so a pose
 * found by a search can be typed straight back in, and a pose found here can be
 * pinned in a script with the button below them. The angles are extrinsic
 * x-y-z, applied about the guest's own centre of mass, and the offset is from
 * the cavity centre in angstroms. A guest the structure already held reads the
 * same way from a different zero: its own stored pose is what the fields open
 * at and what Reset returns it to.
 *
 * A sequence has one zero per frame. Its guest is somewhere else in every image
 * — in a migration band it leaves the cavity it started in altogether — so the
 * frame on screen is what the six numbers are read against, they open at
 * nothing on each of them, and they move that frame alone. Nothing is written
 * to the files the frames were read from.
 *
 * The offset's track reaches through the nearest wall rather than to the edge
 * of the cavity: from the guest where this frame has it, as far as its tightest
 * contact, the length of the molecule, and two angstroms beyond. A pose that
 * crashes into the framework is one somebody preparing a strained starting
 * geometry may well want, and the track should not be what stops them. It is
 * measured on the frame on screen, because the cavity the guest was named for
 * may have closed or split by then.
 */
export function PoseEditor({ label }: { label: string }) {
  const runtime = useRuntime();
  const document = useScene((state) => state.document);
  const pose = useScene((state) => state.poses[label]);
  const setPose = useScene((state) => state.setPose);
  const resetPose = useScene((state) => state.resetPose);
  const poses = useScene((state) => state.poses);
  const index = usePlayback((state) => state.index);
  const guest = document.guests.find((entry) => entry.label === label);

  const reach = useMemo(() => {
    if (!guest) return OPEN_REACH;
    const frame = document.frames ? { index, held: frameArrival(index, undefined, runtime) } : undefined;
    const resting = openingPose(document, guest);
    const contact = poseContact(document, label, resting, {}, frame);
    if (!contact) return OPEN_REACH;
    const held = frame ? guest.sites.map((site) => frame.held[site]) : null;
    const center = held ? centerOfMass(guest, held) : null;
    const offsets = held && center
      ? held.map((point) => point.map((value, axis) => value - center[axis]))
      : guest.bodyOffsets;
    const extent = Math.max(...offsets.map((offset) => Math.hypot(...offset)));
    return Math.ceil((contact.distance + extent + THROUGH_THE_WALL) * 10) / 10;
  }, [document, guest, index, label]);

  if (!pose || !guest) return null;
  const present = !document.frames || guestIsPresent(guest.sites, index, runtime);

  const edited = poseIsEdited(document, poses, label);
  const resident = guest.source === "structure";
  const update = (key: "angles" | "shift", axis: number, value: number) => {
    const next = [...pose[key]] as Vec3;
    next[axis] = value;
    setPose(label, { [key]: next });
  };

  const sequence = () => {
    if (!document.frames) return undefined;
    const held = frameArrival(index, undefined, runtime);
    return {
      index,
      caption: document.frames.labels?.[index],
      center: centerOfMass(guest, guest.sites.map((site) => held[site])),
    };
  };

  return (
    <div className="grid gap-3">
      {!present && <Note>This guest is not in this frame.</Note>}
      <GuestHome label={label} />
      <GuestGizmo label={label} disabled={!present} />
      <div className="grid gap-2">
        <AxisTriplet
          legend="Angle"
          unit="°"
          name={label}
          values={pose.angles}
          onChange={(axis, value) => update("angles", axis, value)}
          step={1}
          decimals={2}
          range={180}
          disabled={!present}
        />
        <AxisTriplet
          legend="Offset"
          unit="Å"
          name={label}
          hint="The track reaches through the nearest wall, so a crash can be set on purpose"
          values={pose.shift}
          onChange={(axis, value) => update("shift", axis, value)}
          step={0.01}
          decimals={3}
          range={reach}
          disabled={!present}
        />
      </div>
      {/* The camera's own pair of actions, in the camera's own shape: put it
          back, or take it away as Python. */}
      <div className="mt-0.5 flex items-center gap-1">
        <Button
          onClick={() => resetPose(label)}
          disabled={!edited}
          title={`Put only ${label}'s guest back where this frame has it; every other guest and frame is left as it is`}
          className="flex-1"
        >
          <RotateCcw size={12} strokeWidth={2} aria-hidden />
          Reset this guest
        </Button>
        <CopyButton
          text={() => poseSnippet(document, label, pose, sequence())}
          title={
            resident
              ? "Copy the adjust_guest call that pins this pose"
              : "Copy the insert_guest call that pins this pose"
          }
          done="Pose copied as Python"
        />
      </div>
      <PoseScope label={label} />
    </div>
  );
}
