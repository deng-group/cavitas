import { useScene } from "../state/store";
import { AXES_CORNERS } from "../settings/schema";
import type { Settings } from "../types";
import { Row, Segmented, SliderRow, Toggle } from "../ui/controls";
import { Fold } from "../ui/Fold";
import { NumberField } from "../ui/NumberField";

type Axes = Settings["axes"];

const CORNER_MARKS: Record<(typeof AXES_CORNERS)[number], string> = {
  "top-left": "↖",
  "top-right": "↗",
  "bottom-left": "↙",
  "bottom-right": "↘",
};

/**
 * The axis display: what it draws, where it stands and how large.
 *
 * Every control writes one field of the one `axes` setting, which is also what
 * Python's `axes=` sets, so a display arranged here is copied as Python exactly.
 */
export function AxesFold() {
  const axes = useScene((state) => state.settings.axes);
  const patch = useScene((state) => state.patch);
  const set = (change: Partial<Axes>) => patch({ axes: { ...axes, ...change } });
  const custom = typeof axes.labels !== "string";

  return (
    <Fold
      id="scene.axes"
      inactive={!axes.show}
      title="Axes"
      value={axes.show ? (typeof axes.labels === "string" ? axes.labels : "custom") : "off"}
      control={<span data-python="axes-show"><Toggle checked={axes.show} onChange={(show) => set({ show })} ariaLabel="Show the axis display" /></span>}
    >
      <Row settingKey="axes" label="Labels" hint="The lattice vectors a b c, or the cartesian x y z; Python's labels= names any three directions">
        <Segmented<string>
          value={custom ? "custom" : (axes.labels as string)}
          options={[
            { value: "abc", label: "a b c" },
            { value: "xyz", label: "x y z" },
            ...(custom ? [{ value: "custom", label: "Custom" }] : []),
          ]}
          onChange={(labels) => labels !== "custom" && set({ labels: labels as "abc" | "xyz" })}
          ariaLabel="Which directions the axis display draws"
        />
      </Row>
      <Row settingKey="axes" label="Place" hint="In a corner of the picture, beside the lattice box, or on a point of the cell">
        <Segmented<Axes["anchor"]>
          value={axes.anchor}
          options={[
            { value: "picture", label: "Picture" },
            { value: "box", label: "Box" },
            { value: "point", label: "Point" },
          ]}
          onChange={(anchor) => set({ anchor })}
          ariaLabel="What the axis display is placed against"
        />
      </Row>
      {axes.anchor === "point" ? (
        <Row settingKey="axes" label="Point" hint="Fractional coordinates of the cell">
          <div className="flex gap-0.5">
            {[0, 1, 2].map((axis) => (
              <NumberField
                key={axis}
                value={axes.point[axis]}
                onChange={(value) =>
                  set({ point: axes.point.map((old, at) => (at === axis ? value : old)) as Axes["point"] })
                }
                decimals={2}
                ariaLabel={`Fractional coordinate ${"uvw"[axis]}`}
                className="w-12 text-center"
              />
            ))}
          </div>
        </Row>
      ) : (
        <Row settingKey="axes" label="Corner" hint="Which corner of the picture the axes stand in">
          <Segmented<Axes["corner"]>
            value={axes.corner}
            options={AXES_CORNERS.map((corner) => ({ value: corner, label: CORNER_MARKS[corner], title: corner }))}
            onChange={(corner) => set({ corner })}
            ariaLabel="Which corner the axis display stands in"
          />
        </Row>
      )}
      <Row settingKey="axes" label="Size in" hint="A share of the picture's shorter side, pixels, or a share of the lattice box as it stands on screen">
        <Segmented<Axes["unit"]>
          value={axes.unit}
          options={[
            { value: "view", label: "% of view" },
            { value: "px", label: "px" },
            { value: "box", label: "% of box" },
          ]}
          onChange={(unit) => set({ unit, size: unit === "px" ? 112 : unit === "box" ? 0.25 : 0.12 })}
          ariaLabel="What the axis display's size is measured in"
        />
      </Row>
      {axes.unit === "px" ? (
        <SliderRow settingKey="axes" label="Size · px" hint="How large the axes are drawn" value={axes.size} onChange={(size) => set({ size: Math.round(size) })} min={40} max={320} step={1} decimals={0} />
      ) : axes.unit === "view" ? (
        <SliderRow settingKey="axes" label="Size · %" hint="A share of the scene's shorter side, held between 72 and 96 px; a scene under 320 px draws none" value={axes.size * 100} onChange={(size) => set({ size: size / 100 })} min={5} max={40} step={1} decimals={0} />
      ) : (
        <SliderRow settingKey="axes" label="Size · %" hint="How large the axes are drawn, as a share of the lattice box" value={axes.size * 100} onChange={(size) => set({ size: size / 100 })} min={5} max={100} step={1} decimals={0} />
      )}
      {axes.anchor !== "point" && (
        <SliderRow settingKey="axes"
          label="Margin · px"
          hint={axes.anchor === "box" ? "Gap to the lattice box" : "Gap to the picture's edge"}
          value={axes.margin}
          onChange={(margin) => set({ margin: Math.round(margin) })}
          min={0}
          max={120}
          step={1}
          decimals={0}
        />
      )}
    </Fold>
  );
}
