/** What happens in one viewer, told to whoever listens: features (`feature/api.ts`) and a host's `Handle.on`. */
import { frameIndex } from "../state/frame-list";
import { usePicked } from "../state/picked";
import { usePlayback } from "../state/playback";
import { onPlayhead } from "../state/playhead";
import { onDispose, paneSlot, type Runtime } from "../state/runtime";
import { useSelection } from "../state/selection";
import { useScene } from "../state/store";
import { hitAt } from "../viewer/hit";
import { onRunChanged, runSnapshot } from "./run";
import { useContributed } from "./settings";
import type { EventValues, FeatureEvent } from "./types";

type Listener<E extends FeatureEvent> = (value: EventValues[E]) => void;

/** Every event there is. */
export const FEATURE_EVENTS: readonly FeatureEvent[] = ["click", "hover", "selection", "frame", "time", "setting", "run"];

export interface Events {
  on<E extends FeatureEvent>(type: E, listener: Listener<E>): () => void;
  listening(type: FeatureEvent): boolean;
  /** A click at a point of the canvas, in CSS pixels from its top left; told in the order the clicks were made. */
  click(x: number, y: number): void;
  /** Where the pointer rests over the canvas, or null once it has left; asked once at a time, the latest place winning. */
  hover(at: { x: number; y: number } | null): void;
}

/** Times an answer to what is under the pointer took before the next is asked for, so asking holds a slow card a quarter of the time at most. */
const HOVER_PAUSE = 4;

export const eventsOf = paneSlot((runtime: Runtime): Events => {
  const listeners = new Map<FeatureEvent, Set<Listener<never>>>();
  const stops = new Map<FeatureEvent, () => void>();
  const listening = (type: FeatureEvent) => (listeners.get(type)?.size ?? 0) > 0;
  const emit = <E extends FeatureEvent>(type: E, value: EventValues[E]): void => {
    for (const listener of [...(listeners.get(type) ?? [])]) {
      try { (listener as Listener<E>)(value); } catch (error) { console.error(`cavitas: a listener to ${type} failed`, error); }
    }
  };

  /** What each event is heard from, subscribed to only while somebody listens. */
  const sources: Partial<Record<FeatureEvent, () => () => void>> = {
    selection: () => usePicked.of(runtime).subscribe((now, before) => { if (now.atoms !== before.atoms) emit("selection", now.atoms); }),
    frame: () => {
      let shown = frameIndex(runtime);
      const look = () => {
        const frame = frameIndex(runtime);
        if (frame === shown) return;
        shown = frame;
        emit("frame", frame);
      };
      const inside = usePlayback.of(runtime).subscribe(look), across = useSelection.of(runtime).subscribe(look);
      return () => { inside(); across(); };
    },
    time: () => {
      let stood = frameIndex(runtime);
      return onPlayhead((time) => {
        if (time === stood) return;
        stood = time;
        emit("time", time);
      }, runtime);
    },
    run: () => onRunChanged(runtime, () => emit("run", runSnapshot(runtime))),
    setting: () => {
      const own = useScene.of(runtime).subscribe(({ settings }, { settings: before }) => {
        if (settings === before) return;
        for (const [name, value] of Object.entries(settings)) if (value !== before[name as keyof typeof before]) emit("setting", { name, value });
      });
      const contributed = useContributed.of(runtime).subscribe(({ settings }, { settings: before }) => {
        for (const [name, { value }] of settings) if (before.has(name) && before.get(name)!.value !== value) emit("setting", { name, value });
      });
      return () => { own(); contributed(); };
    },
  };

  let clicks: Promise<void> = Promise.resolve();
  let asking = false;
  let pointer: { x: number; y: number } | null = null;
  let over = false;
  const askHover = async (): Promise<void> => {
    if (asking) return;
    asking = true;
    try {
      while (pointer && listening("hover")) {
        const at: { x: number; y: number } = pointer, asked = performance.now();
        const hit = await hitAt(runtime, at.x, at.y);
        if (!pointer) break;
        if (hit || over) emit("hover", hit);
        over = hit !== null;
        const again = asked + HOVER_PAUSE * (performance.now() - asked);
        do await new Promise((drawn) => requestAnimationFrame(drawn)); while (performance.now() < again);
        if (pointer === at) break;
      }
    } catch (error) {
      console.error("cavitas: what lies under the pointer could not be read", error);
    } finally {
      asking = false;
    }
  };

  onDispose(runtime, () => {
    for (const stop of stops.values()) stop();
    stops.clear();
    listeners.clear();
    pointer = null;
  });

  return {
    on(type, listener) {
      let held = listeners.get(type);
      if (!held) listeners.set(type, (held = new Set()));
      const own = ((value: never) => listener(value)) as Listener<never>;
      held.add(own);
      if (held.size === 1 && sources[type]) stops.set(type, sources[type]());
      return () => {
        if (!held.delete(own) || held.size) return;
        stops.get(type)?.();
        stops.delete(type);
      };
    },
    listening,
    click(x, y) {
      const hit = hitAt(runtime, x, y);
      clicks = clicks.then(() => hit).then((found) => emit("click", found), (error) => console.error("cavitas: a click could not be read", error));
    },
    hover(at) {
      pointer = at;
      if (at) void askHover();
      else if (over) {
        over = false;
        emit("hover", null);
      }
    },
  };
});
