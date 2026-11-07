import { useEffect } from "react";

import { whenMarked } from "../lib/timeline";

import type { ViewportContext } from "./viewport-context";

export function useViewportSurface(ctx: ViewportContext) {

  useEffect(() => (ctx.drawn ? undefined : whenMarked("draw", () => ctx.setDrawn(true))), [ctx.drawn]);

  // Keep the drawing buffer matched to the full-bleed host. The panels are
  // overlays and never participate in this size: after the opening fit they
  // may open, close, or resize without moving the structure underneath them.
  useEffect(() => {
    const host = ctx.hostRef.current;
    if (!ctx.ready || !host) return;
    // Resized and drawn in the observer itself, which runs after layout and
    // before paint: the frame that shows the host at its new size shows the
    // scene at it too. Put off to the next frame, the canvas kept its old size
    // for one paint inside a host that had grown, and what was behind it showed.
    const observer = new ResizeObserver(() => {
      ctx.viewerRef.current?.resize();
      ctx.viewerRef.current?.draw();
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, [ctx.ready]);
}
