import { NumberField } from "./NumberField";
import { FIELDS, FieldGroup, TRACKS } from "./FieldGroup";
import { Slider } from "./controls";
import type { Vec3 } from "../types";

const AXES = ["x", "y", "z"] as const;

/**
 * Three numbers about three axes, typed or dragged, in the one shape.
 *
 * A quantity the viewer lets you set with a gesture it also lets you type, in
 * the same units and under the same names Python uses — a figure is found by
 * dragging and kept by typing, and a control that only answers the mouse can be
 * photographed but not reproduced. Both halves are here rather than in two
 * places: the field says the value and the track under it finds one.
 *
 * The track is a hairline directly beneath the field it belongs to, in the same
 * column, so nothing has to say which is which. Angles wrap, so their track runs
 * the full turn and the field is left unbounded — typing 200 is a legitimate way
 * to say -160, and clamping it would be the control arguing with the number.
 *
 * The prefix is a mono letter inside the box rather than a caption above it:
 * three fields in a row have to say which axis each one is, and the letter says
 * it where the number is read.
 */
export function AxisTriplet({
  legend,
  unit,
  values,
  onChange,
  step,
  decimals,
  range,
  name,
  hint,
  disabled = false,
  axes = AXES,
}: {
  legend: string;
  unit: string;
  values: Vec3;
  onChange(axis: number, value: number): void;
  step: number;
  decimals: number;
  /** How far the tracks reach either side of zero. Omit for fields alone. */
  range?: number;
  /** What each control is called, read out as "<name> angle x". */
  name: string;
  hint?: string;
  disabled?: boolean;
  /** The letter inside each field: x, y, z unless the three are something else, as h, k, l. */
  axes?: readonly [string, string, string];
}) {
  return (
    <FieldGroup legend={legend} unit={unit} hint={hint}>
      <fieldset disabled={disabled} className="min-w-0 border-0 p-0 disabled:opacity-40">
        <div className={FIELDS}>
          {axes.map((axis, index) => (
            <NumberField
              key={axis}
              value={values[index]}
              onChange={(value) => onChange(index, value)}
              decimals={decimals}
              prefix={axis}
              ariaLabel={`${name} ${legend.toLowerCase()} ${axis}`}
              className="text-center"
            />
          ))}
        </div>
        {range !== undefined && (
          <div className={TRACKS}>
            {axes.map((axis, index) => (
              <Slider
                key={axis}
                value={Math.max(-range, Math.min(range, values[index]))}
                onChange={(value) => onChange(index, value)}
                min={-range}
                max={range}
                step={step}
                ariaLabel={`${name} ${legend.toLowerCase()} ${axis}, as a slider`}
                className="w-full"
              />
            ))}
          </div>
        )}
      </fieldset>
    </FieldGroup>
  );
}
