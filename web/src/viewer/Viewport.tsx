

import { Axes } from "./Axes";
import { PickMarks } from "./PickMarks";

import { useViewportState } from "./viewport-state";
import type { ViewportContext } from "./viewport-context";
import { cameraLogic } from "./viewport-camera";
import { layersLogic } from "./viewport-layers";
import { motionLogic } from "./viewport-motion";
import { useViewportLifecycle } from "./viewport-lifecycle";
import { useViewportRebuild } from "./viewport-rebuild";
import { useViewportAppearance } from "./viewport-appearance";
import { useViewportClock } from "./viewport-clock";
import { useViewportSurface } from "./viewport-surface";
export { stepFog } from "./viewport-helpers";
export function Viewport() {
  const ctx = useViewportState() as ViewportContext;
  Object.assign(ctx, cameraLogic(ctx));
  Object.assign(ctx, layersLogic(ctx));
  Object.assign(ctx, motionLogic(ctx));
  useViewportLifecycle(ctx);
  useViewportRebuild(ctx);
  useViewportAppearance(ctx);
  useViewportClock(ctx);
  useViewportSurface(ctx);

  return (
    <div className="absolute inset-0 overflow-hidden">
      {/* `touch-none` hands every finger to the gesture layer rather than to the
          browser, which would otherwise scroll and pinch-zoom the page under
          it; `select-none` keeps a drag across the scene from selecting the
          text of the panel behind it. `overscroll-none` covers what neither of
          those does: a trackpad's sideways scroll, which a browser will take
          for a swipe back through history and swallow before the scene sees
          any of it. */}
      <div
        ref={ctx.hostRef}
        tabIndex={0}
        aria-label="3D structure viewer; arrow keys switch frames when available"
        data-drawn={ctx.drawn ? "" : undefined}
        className="viewer-host absolute inset-0 touch-none overscroll-none select-none"
      />
      {ctx.settings.axes.show && <Axes immersive={ctx.immersive} />}
      <PickMarks />
    </div>
  );
}
