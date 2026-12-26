import type { DrawerContext, Item } from "./drawer-context";

/**
 * What a view at rest gives back (`spec/rendering/contexts.md`). Its picture is the canvas's by then, and what the frame was
 * drawn with is as large as the canvas many times over: four samples of colour and depth (where the card does not
 * keep them in its tiles), the regions' and the outline's layers, the size bin's owners, the canvas's own spare
 * textures. Each is made again by the next frame that draws with it, as it is at the first.
 */

/** Milliseconds after the last frame at which a view counts as at rest: longer than the pauses within a motion. */
const REST_MS = 3000;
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
  const stop = (): void => {
    clearTimeout(timer);
    timer = undefined;
  };
  const redrawn = (items: readonly Item[]): boolean => (cost() ?? Infinity) < REDRAWN_UNDER_MS &&
    !items.some((item) => BUILT_UP.has(item.kind) || Boolean(item.points)) && ctx.mirrorsReady(items);
  const rest = (): void => {
    timer = undefined;
    const left = drawnAt + REST_MS - performance.now();
    if (left > 0) {
      timer = setTimeout(rest, Math.ceil(left));
      return;
    }
    if (ctx.error || !ctx.last) return;
    if (redrawn(ctx.last.items)) ctx.trimCanvas(ctx.redraw);
    ctx.dropTargets();
    ctx.restStage();
    ctx.regions.rest();
    ctx.effects.rest();
    ctx.engineSplatter?.rest();
    // Chromium frees what was destroyed at the device's next submission, which a view at rest never makes.
    ctx.device.queue.submit([]);
    stop();
  };
  return {
    drawn() {
      drawnAt = performance.now();
      timer ??= setTimeout(rest, REST_MS);
    },
    stop,
  };
}
