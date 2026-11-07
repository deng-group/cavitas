import { ArrowLeft, RotateCcw } from "lucide-react";
import { useScene } from "../state/store";
import { cellOrigin } from "../viewer/origin";
import { settleBox, slideBox } from "../viewer/box-slide";
import { useRuntime } from "../state/runtime";
import { Button, IconButton, Note, SliderRow } from "../ui/controls";
import type { Vec3 } from "../types";

const AXES = ["a", "b", "c"] as const;

/** The Lattice box page's header: the way back to the Structure tab, and its name. */
export function BoxPageHeading() {
  const runtime = useRuntime();
  const leaveBox = useScene((state) => state.leaveBox);
  const leave = () => {
    settleBox(runtime);
    leaveBox();
  };
  return (
    <>
      <IconButton title="Back to structure (Esc)" onClick={leave} size={36}>
        <ArrowLeft size={16} strokeWidth={1.75} />
      </IconButton>
      <h2 className="min-w-0 flex-1 text-[13px] font-medium text-ink">Lattice box</h2>
    </>
  );
}

/**
 * The lattice box as a window over the endless crystal, slid by hand.
 *
 * The anchor (Python's `window={"origo": ...}`) fixes where the box starts; the
 * three sliders move it from there by a fraction of a cell along a, b and c, and
 * while this page is open a left drag in the viewer moves it in the plane of the
 * screen. An atom is drawn when its own position is inside the box, as
 * `ase.build.cut` keeps it, so atoms enter and leave one at a time and nothing
 * is drawn outside the box.
 */
export function BoxPage() {
  const runtime = useRuntime();
  const committed = useScene((state) => state.settings.window);
  const draft = useScene((state) => state.boxDraft);
  const anchor = useScene((state) => state.document.windowAnchor);
  const patch = useScene((state) => state.patch);
  const window = draft ? { ...committed, offset: draft } : committed;
  const setOffset = (axis: number, value: number) =>
    slideBox(runtime, window.offset.map((old, index) => (index === axis ? value : old)) as Vec3);
  const corner = cellOrigin({ window });
  return (
    <div className="flex flex-col gap-1 pt-1">
      <Note>
        <span className="block">
          {anchor?.sites?.length
            ? `Anchored on ${anchor.sites.length === 1 ? "atom" : "atoms"} ${anchor.sites.join(", ")}`
            : "Anchored on a point"}
          {" at "}
          <span className="font-mono tabular-nums">({window.origin.map((value) => value.toFixed(3)).join(", ")})</span>
        </span>
        <span className="block">
          Box from{" "}
          <span className="font-mono tabular-nums">({corner.map((value) => value.toFixed(3)).join(", ")})</span>
        </span>
      </Note>
      {AXES.map((label, axis) => (
        <SliderRow settingKey="window"
          key={label}
          label={label}
          hint={`Slide the box along ${label}, as a fraction of a cell`}
          value={window.offset[axis]}
          onChange={(value) => setOffset(axis, value)}
          min={-1}
          max={1}
          step={0.001}
          decimals={3}
        />
      ))}
      <SliderRow settingKey="window"
        label="Tolerance"
        hint="How far past a face an atom may stand to be drawn with the atoms it is bonded to"
        unit="Å"
        value={window.tolerance}
        onChange={(tolerance) => {
          settleBox(runtime);
          patch({ window: { ...useScene.of(runtime).getState().settings.window, tolerance } });
        }}
        min={0}
        max={3}
        step={0.05}
        decimals={2}
      />
      <div className="flex justify-end pt-1">
        <Button
          variant="outline"
          onClick={() => {
            settleBox(runtime);
            useScene.of(runtime).getState().moveBox({ ...committed, offset: [0, 0, 0] });
          }}
        >
          <RotateCcw size={12} strokeWidth={2} aria-hidden />
          Reset
        </Button>
      </div>
      <Note>
        Drag in the viewer to move the box in the plane of the screen; Shift snaps to 0.01. A right drag still pans
        and the wheel still zooms. Every atom is drawn once: one within the tolerance of a face may stand just past the
        opposite face, with the atoms it is bonded to.
      </Note>
    </div>
  );
}
