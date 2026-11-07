import { RotateCcw } from "lucide-react";
import { useCamera } from "../state/camera";
import { useViewerHandle } from "../viewer/handle";
import { cameraIsMoved } from "../viewer/frame";
import { NumberField } from "../ui/NumberField";
import { AxisTriplet } from "../ui/AxisTriplet";
import { FIELDS, FieldGroup, TRACKS } from "../ui/FieldGroup";
import { CopyButton } from "../ui/CopyButton";
import { cameraSnippet } from "../lib/snippet";
import { Button, Note, Slider } from "../ui/controls";
import type { Vec3 } from "../types";

/** How near a quarter turn about y counts as near enough to warn about. */
const FLAT = 0.5;

/** How far the offset tracks reach either side of the opening framing, in angstroms. */
const PAN_REACH = 20;

/** The zoom the track covers, as a power of ten: a tenth of the scene to ten times in. */
const ZOOM_DECADES = 1;

/**
 * The camera as numbers, written the way a guest pose is written.
 *
 * A figure is found by dragging and kept by typing, and until now only half of
 * that was possible: the mouse could reach any view and nothing could say which
 * view it had reached. These are the same fields the pose editor uses, pointed
 * at the camera instead of at a molecule, plus the one number a camera has that
 * a rigid body does not.
 *
 * All three are measured from the framing the scene opened at, so zero is
 * square on and centred and one is the whole structure in view. That is what
 * makes a value worth writing into a script: `camera_zoom=2` means the same
 * thing for a single cell and for a block of twenty-seven.
 *
 * Zoom's track is logarithmic because zoom is: half as close and twice as close
 * are the same size of step, and a linear track would spend nine tenths of its
 * length on the far side of 1 and leave nothing to pull back with. The field
 * above it is the one that reaches past the decade either way.
 *
 * All three quantities are written in the one shape — a name and its unit over
 * boxes in three columns, each with its track beneath it — so the block reads as
 * three readings of one camera rather than two triplets and a setting.
 *
 * The fields follow the mouse as well as driving it. Dragging the scene writes
 * back here on the frame it is drawn in, so what is on screen and what is in
 * the boxes are never two different views.
 *
 * The one place the numbers stop being a faithful readout is a quarter turn
 * about y, where the x and z rotations turn about the same axis and only their
 * difference survives. The view is still exactly what the fields describe and
 * the angles are simply an equivalent triple, which the panel says at the
 * moment that becomes true and at no other.
 */
export function CameraFields() {
  const frame = useCamera((state) => state.frame);
  const ready = useCamera((state) => state.ready);
  const handle = useViewerHandle();

  if (!ready || !handle) return null;

  const update = (key: "angles" | "offset", axis: number, value: number) => {
    const next = [...frame[key]] as Vec3;
    next[axis] = value;
    handle.setCamera({ [key]: next });
  };

  return (
    <div className="grid gap-4 pt-1 pb-2" data-python="camera">
      <AxisTriplet
        legend="Angle"
        unit="°"
        name="Camera"
        values={frame.angles}
        onChange={(axis, value) => update("angles", axis, value)}
        step={1}
        decimals={2}
        range={180}
      />
      <AxisTriplet
        legend="Offset"
        unit="Å"
        name="Camera"
        values={frame.offset}
        onChange={(axis, value) => update("offset", axis, value)}
        step={0.1}
        decimals={3}
        range={PAN_REACH}
      />
      {/* Zoom in the same shape as the two triplets above it, and in their first
          column: it is one more number the camera is set by, and a row that put
          its name on the left and its track on the right would read as a setting
          of the panel rather than a third quantity of the same camera. */}
      <FieldGroup legend="Zoom" unit="×" hint="1 is the whole scene in view; 2 is twice as close">
        <div className={FIELDS}>
          <NumberField
            value={frame.zoom}
            onChange={(zoom) => handle.setCamera({ zoom })}
            min={0.01}
            max={1000}
            decimals={3}
            ariaLabel="Camera zoom"
            className="text-center"
          />
        </div>
        <div className={TRACKS}>
          <Slider
            value={Math.log10(Math.max(1e-6, frame.zoom))}
            onChange={(value) => handle.setCamera({ zoom: 10 ** value })}
            min={-ZOOM_DECADES}
            max={ZOOM_DECADES}
            step={0.01}
            ariaLabel="Camera zoom, as a slider"
            className="w-full"
          />
        </div>
      </FieldGroup>
      {/* The two things to do with a framing once it is found: put it back, or
          take it with you. The copy is a glyph rather than a second pill —
          it belongs to the numbers above it, not beside the command. */}
      <div className="mt-0.5 flex items-center gap-1">
        <Button
          variant="outline"
          onClick={() => handle.resetCamera()}
          disabled={!cameraIsMoved(frame)}
          className="flex-1"
        >
          <RotateCcw size={12} strokeWidth={2} aria-hidden />
          Reset camera
        </Button>
        <CopyButton
          text={() => cameraSnippet(handle.camera())}
          title="Copy these three camera keywords, ready to paste into a cavitas.View call"
          done="Camera copied as Python"
        />
      </div>
      {/* Said only where it is true. A standing note about a decomposition that
          holds everywhere but one angle is noise at every other angle. */}
      {Math.abs(Math.abs(frame.angles[1]) - 90) < FLAT && (
        <Note>At a quarter turn about y, x folds into z: this is the same view, not the same angles.</Note>
      )}
    </div>
  );
}
