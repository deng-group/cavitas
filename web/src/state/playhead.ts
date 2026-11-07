import { onlyRuntime, paneSlot, type Runtime } from "./runtime";

/**
 * Where the playhead is between two frames, written straight to the rail.
 *
 * The frame index is a store value and the rail re-renders when it changes. The
 * *position between* two frames changes sixty times a second, and a store that
 * published it would re-render on every animation frame to move one dot four
 * pixels. So it is one custom property on one element, set by the same clock
 * callback that drives the tween, and read by two CSS rules.
 */
const heads = paneSlot(() => ({
  rail: null as HTMLElement | null,
  dragged: false,
  listeners: new Set<PlayheadListener>(),
}));

export function holdRail(element: HTMLElement | null, runtime: Runtime = onlyRuntime()): void {
  const head = heads(runtime);
  head.rail = element;
  if (!element) head.dragged = false;
}

/** Mark the live position as owned by a pointer rather than the clock. */
export function dragRail(active: boolean, runtime: Runtime = onlyRuntime()): void {
  heads(runtime).dragged = active;
}

/** Whether settling the clock now would overwrite a pointer's position. */
export function railIsDragged(runtime: Runtime = onlyRuntime()): boolean {
  return heads(runtime).dragged;
}

/** The playhead as a fraction of the whole track, 0 at the first frame. */
export function travel(fraction: number, runtime: Runtime = onlyRuntime()): void {
  heads(runtime).rail?.style.setProperty("--playhead", String(Math.max(0, Math.min(1, fraction))));
}

/** The rail's settling transition off while a hand or the clock writes its head. */
export function liveRail(on: boolean, runtime: Runtime = onlyRuntime()): void {
  heads(runtime).rail?.setAttribute("data-live", String(on));
}

/**
 * Where the picture stands, in frames, as it moves between them.
 *
 * The rail is told as a fraction of its track; anything else drawn against
 * the frames -- the properties plot's marker -- is told here, by every writer
 * that moves the picture: the clock, a step's ease, a hand, a pane's motion.
 */
type PlayheadListener = (position: number) => void;

export function onPlayhead(listener: PlayheadListener, runtime: Runtime = onlyRuntime()): () => void {
  const { listeners } = heads(runtime);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function publishPlayhead(position: number, runtime: Runtime = onlyRuntime()): void {
  for (const listener of heads(runtime).listeners) listener(position);
}
