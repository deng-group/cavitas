import { useRef, type PointerEvent } from "react";
import { clamp } from "../lib/math";
import { useDrawer } from "../state/drawer";
import { useRuntime, viewHeight } from "../state/runtime";
import { DRAWER_SHUT, drawerHeight, drawerMost } from "../viewer/cover-rule";

const KEY_STEP = 32;

/**
 * The top edge of the panel or the list where it is a drawer, dragged up and down to set its height; let go near the viewer's foot, it shuts.
 *
 * The height is written to the drawer's store on every move, which sets the one custom property the stylesheet reads (`viewer/cover.ts`) and carries the picture along above it (`viewer/panel-aside.ts`), so no component is drawn again while it is dragged.
 */
export function DrawerGrip({ label, onShut }: { label: string; onShut(): void }) {
  const runtime = useRuntime();
  const on = useDrawer((state) => state.on);
  const share = useDrawer((state) => state.share);
  const start = useRef<{ y: number; height: number } | null>(null);
  if (!on) return null;

  const drawer = useDrawer.of(runtime).getState();
  const heightUnder = (event: PointerEvent, from: { y: number; height: number }) =>
    clamp(from.height + from.y - event.clientY, 0, drawerMost(viewHeight(runtime)));

  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label={label}
      aria-valuenow={Math.round(share * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
      tabIndex={0}
      className="drawer-grip"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        start.current = { y: event.clientY, height: drawerHeight(viewHeight(runtime), share) };
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
      }}
      onPointerMove={(event) => {
        if (start.current) drawer.hold(heightUnder(event, start.current));
      }}
      onPointerUp={(event) => {
        const from = start.current;
        start.current = null;
        if (!from || event.clientY === from.y) {
          drawer.rest();
          return;
        }
        const height = heightUnder(event, from);
        if (height < DRAWER_SHUT) {
          drawer.rest();
          onShut();
        } else drawer.rest(height / viewHeight(runtime));
      }}
      onPointerCancel={() => {
        start.current = null;
        drawer.rest();
      }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        event.preventDefault();
        event.stopPropagation();
        const viewer = viewHeight(runtime);
        const next = drawerHeight(viewer, share) + (event.key === "ArrowUp" ? KEY_STEP : -KEY_STEP);
        drawer.rest(drawerHeight(viewer, next / viewer) / viewer);
      }}
    />
  );
}
