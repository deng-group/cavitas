import { SettingHeader } from "../settings/SettingHeader";
import { Note, SliderRow, Toggle } from "../../ui/controls";
import { Fold } from "../../ui/Fold";
import { useRuntime } from "../../state/runtime";
import { hasPlayback } from "../../state/playback";
import type { useStructureState } from "./StructureState";

/**
 * The Motion fold, last in Structure and shown only while a series of frames is drawn (a trajectory or an animation;
 * user, 2026-11-07: "move the option to the end and only visible when plotting a series of frames"): a run whose cell
 * changes drawn in its cell fitted by a damped spline, each atom at its own place in the cell (`lib/cell-damping.ts`).
 */
export function MotionSettings({ context }: { context: ReturnType<typeof useStructureState> }) {
  const runtime = useRuntime();
  const { settings, patch, document } = context;
  const cellChanges = document.selectionRun !== undefined;
  if (!hasPlayback(runtime) && !cellChanges) return null;
  return (
    <Fold
      id="structure.motion"
      inactive={!settings.smoothMotion}
      title="Motion"
      value={settings.smoothMotion ? `${settings.smoothMotionDamping} frames` : "off"}
      control={
        <SettingHeader settingKey="smoothMotion"><Toggle
          checked={settings.smoothMotion}
          onChange={(smoothMotion) => patch({ smoothMotion })}
          ariaLabel="Smooth the trajectory's motion"
        /></SettingHeader>
      }
    >
      <SliderRow settingKey="smoothMotionDamping"
        value={settings.smoothMotionDamping}
        onChange={(value) => patch({ smoothMotionDamping: Math.max(10, Math.min(200, 10 * Math.round(value / 10))) })}
        min={10}
        max={200}
        step={10}
      />
      <Note>
        The cell is fitted over the run by a damped spline, so a change faster than this many frames is smoothed out
        and a slower one is kept. Each atom stays at its own place in the cell. The file and its exports are not changed.
        {cellChanges ? "" : " This run's cell does not change, so nothing is moved."}
      </Note>
    </Fold>
  );
}
