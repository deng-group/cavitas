/** Whether the layers have frame `frame`, and with `ahead` those read after it: a playing run waits for them as it does for its atoms (`playback-buffer.ts`), so both are of one frame. */
import { paneSlot } from "./runtime";

export const layerWait = paneSlot(() => ({ has: (_frame: number, _ahead: boolean): boolean => true }));

/** What a held playhead waits for: its atoms' frames, or a layer's alone. */
export type Waiting = "frames" | "layers" | null;

/** Whether a playhead at `index` heading to `next` waits for a layer: for either frame, or, already `held`, for those read ahead. */
export function layersWait({ has }: ReturnType<typeof layerWait>, index: number, next: number | null, held: boolean): boolean {
  return !has(index, held) || (next !== null && !has(next, false));
}
