import { ArrowLeft, FlipVertical2, ScanEye, Scissors, X } from "lucide-react";
import { useScene } from "../state/store";
import { useRuntime } from "../state/runtime";
import { AxisTriplet } from "../ui/AxisTriplet";
import { Button, IconButton, Note, SliderRow } from "../ui/controls";
import { currentViewerHandle } from "../viewer/handle";
import { drawnCells } from "../lib/cells";
import { planeOf } from "../viewer/cut-plane";
import { facingCut, flippedCut, setCut, settleCut } from "../viewer/cut-turn";
import type { Vec3 } from "../types";

/** The Cut plane page's header: the way back to the Structure tab, and its name. */
export function CutPageHeading() {
  const runtime = useRuntime();
  const leaveCut = useScene((state) => state.leaveCut);
  const leave = () => {
    settleCut(runtime);
    leaveCut();
  };
  return (
    <>
      <IconButton title="Back to structure (Esc)" onClick={leave} size={36}>
        <ArrowLeft size={16} strokeWidth={1.75} />
      </IconButton>
      <h2 className="min-w-0 flex-1 text-[13px] font-medium text-ink">Cut plane</h2>
    </>
  );
}

/**
 * A plane through the lattice box, past which nothing is drawn
 * (`spec/rendering/cut-plane.md`): the lattice plane (h k l), a distance along
 * its normal from the box centre, and while this page is open a left drag in
 * the viewer turns it.
 */
export function CutPage() {
  const runtime = useRuntime();
  const committed = useScene((state) => state.settings.cut);
  const draft = useScene((state) => state.cutDraft);
  const settings = useScene((state) => state.settings);
  const document = useScene((state) => state.document);
  const patch = useScene((state) => state.patch);
  const cut = draft ?? committed;
  const cells = drawnCells(document.lattice, settings.repeat, settings.periodicOpacity);
  const reach = cut ? planeOf(document.lattice, { cut, window: settings.window }, cells)?.reach ?? 1 : 1;
  const span = Math.max(Math.ceil(reach * 10) / 10, 0.1);
  if (!cut) {
    return (
      <div className="flex flex-col gap-1 pt-1">
        <Note>Off: nothing is cut.</Note>
        <div className="flex justify-end pt-1">
          <Button onClick={() => patch({ cut: { hkl: [0, 0, 1], distance: 0 } })} variant="outline">
            <Scissors size={12} strokeWidth={2} aria-hidden />
            Cut
          </Button>
        </div>
      </div>
    );
  }
  const setIndex = (axis: number, value: number) => {
    const hkl = cut.hkl.map((old, index) => (index === axis ? value : old)) as Vec3;
    if (hkl.some((index) => index !== 0)) setCut(runtime, { ...cut, hkl });
  };
  const view = () => currentViewerHandle(runtime)?.viewer.getView();
  return (
    <div className="flex flex-col gap-1 pt-1">
      <AxisTriplet
        legend="Plane"
        unit=""
        axes={["h", "k", "l"]}
        values={cut.hkl}
        onChange={setIndex}
        step={1}
        decimals={3}
        name="Cut"
        hint="The lattice plane (h k l); the atoms past it on its normal's side are not drawn"
      />
      <SliderRow settingKey="cut"
        label="Distance"
        hint="How far the plane stands from the box centre, along its normal"
        unit="Å"
        value={cut.distance}
        onChange={(distance) => setCut(runtime, { ...cut, distance })}
        min={-span}
        max={span}
        step={0.01}
        decimals={2}
      />
      <div className="flex flex-wrap justify-end gap-1 pt-1">
        <Button onClick={() => setCut(runtime, flippedCut(cut))} variant="outline">
          <FlipVertical2 size={12} strokeWidth={2} aria-hidden />
          Flip
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            const current = view();
            const facing = current && facingCut(runtime, current, cells);
            if (facing) setCut(runtime, facing);
          }}
        >
          <ScanEye size={12} strokeWidth={2} aria-hidden />
          Face the screen
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            useScene.of(runtime).setState({ cutDraft: null });
            patch({ cut: null });
          }}
        >
          <X size={12} strokeWidth={2} aria-hidden />
          Remove
        </Button>
      </div>
      <Note>
        Drag in the viewer to turn the plane; Shift snaps it to the nearest plane with indices up to 3. A right drag
        still pans and the wheel still zooms. An atom past the plane is not drawn, and no bond reaches it.
      </Note>
    </div>
  );
}
