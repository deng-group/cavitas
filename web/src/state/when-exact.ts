import type { StoreApi } from "zustand";
/** How long a picture of a fetched frame waits for the rest of it before it is refused. */
const EXACT_WAIT_MS = 120_000;

/**
 * Resolves once the picture drawn is exact rather than a fetched frame's
 * preview; refuses after `waitMs`, naming the frame and why, so a still is
 * never the preview passed off as the frame.
 */
export function whenExact(
  store: StoreApi<{ preview: boolean; index: number }>,
  waitMs = EXACT_WAIT_MS,
): Promise<void> {
  if (!store.getState().preview) return Promise.resolve();
  return new Promise((done, refuse) => {
    const timer = setTimeout(() => {
      stop();
      refuse(new Error(
        `Frame ${store.getState().index} is still a preview after ${waitMs / 1000} s: `
        + "not all of its pieces have arrived from the kernel, so no picture was taken",
      ));
    }, waitMs);
    const stop = store.subscribe(({ preview }) => {
      if (preview) return;
      clearTimeout(timer);
      stop();
      done();
    });
  });
}
