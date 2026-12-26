import type { DrawerContext, Item } from "./drawer-context";

/**
 * What a view at rest gives back (`spec/rendering/contexts.md`). Its picture is the canvas's by then, and what the frame was
 * drawn with is as large as the canvas many times over: four samples of colour and depth (where the card does not
 * keep them in its tiles), the regions' and the outline's layers, the size bin's owners, the canvas's own spare
 * textures. A large scene's positions go too where they are read from the scene's own column. Each is made again by the next frame that draws with it, as it is at the first.
 */

/** Milliseconds after the last frame at which a view counts as at rest: longer than the pauses within a motion. */
const REST_MS = 3000;
/**
 * Milliseconds after the last frame at which the canvas gives its spare textures back, for which the picture is drawn once
 * more. A card's driver keeps what a frame took for about a second after it and takes it again for the next, so the
 * frame is drawn while it is still held: drawn at `REST_MS`, a million atoms took 200 MB again for a second (Apple M1, 2026-12-27).
 */
const TRIM_MS = 400;
/** What a frame may cost the card, in ms, to be drawn once more for the canvas's spare textures. */
const REDRAWN_UNDER_MS = 50;
/** Kinds whose resting frame is built up over many, or drawn from what an earlier one left: never drawn again for memory's sake. */
const BUILT_UP: ReadonlySet<Item["kind"]> = new Set(["density", "far-volume", "points"]);

export interface Resting {
  /** A frame was drawn now. */
  drawn(): void;
  stop(): void;
}

/** The rest of the drawer `ctx`, whose last frame cost the card `cost()` ms. */
export function restingFor(ctx: DrawerContext, cost: () => number | null): Resting {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let drawnAt = 0;
  /** Whether the canvas was trimmed since the last frame, and whether the frame being drawn is the trimming's own. */
  let trimmed = false, trimming = false;
  /** What a view at rest submits: these few bytes cleared. */
  let work: GPUBuffer | undefined;
  const stop = (): void => {
    clearTimeout(timer);
    timer = undefined;
  };
  const redrawn = (items: readonly Item[]): boolean => (cost() ?? Infinity) < REDRAWN_UNDER_MS &&
    !items.some((item) => BUILT_UP.has(item.kind) || Boolean(item.points)) && ctx.mirrorsReady(items);
  const trim = (): void => {
    trimmed = true;
    if (!redrawn(ctx.last!.items)) return;
    trimming = true;
    try { ctx.trimCanvas(ctx.redraw); } finally { trimming = false; }
  };
  const rest = (): void => {
    timer = undefined;
    if (ctx.error || !ctx.last) return;
    const waited = performance.now() - drawnAt;
    if (!trimmed && waited >= TRIM_MS) trim();
    if (waited < REST_MS) {
      timer = setTimeout(rest, Math.ceil((trimmed ? REST_MS : TRIM_MS) - waited));
      return;
    }
    ctx.dropTargets();
    ctx.restStage();
    ctx.regions.rest();
    ctx.effects.rest();
    ctx.engineSplatter?.rest();
    ctx.restPositions();
    // Chromium frees what was destroyed at the device's next submission, which a view at rest never makes. It has to hold
    // some work: after an empty one a million atoms' positions stayed in most runs (Chrome 159, 2026-12-27).
    const encoder = ctx.device.createCommandEncoder();
    encoder.clearBuffer(work ??= ctx.blank(16, ctx.U.COPY_DST));
    ctx.device.queue.submit([encoder.finish()]);
  };
  return {
    drawn() {
      if (trimming) return;
      drawnAt = performance.now();
      trimmed = false;
      timer ??= setTimeout(rest, TRIM_MS);
    },
    stop,
  };
}
