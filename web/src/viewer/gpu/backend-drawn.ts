/**
 * What the WebGPU backend drew last, for checks (`lib/automation.ts`): the record `gpu/backend.ts` writes each frame,
 * a frame's GPU time, the last frame read back, the bytes held and a lost device.
 */
import type { Drawer, Timing } from "./drawer";

/** What drew the last frame, for a check to read. */
export interface Drawn {
  /** "none" where nothing was drawn: WebGPU was not ready, and no WebGL context is opened to stand in for it. */
  backend: "webgl" | "webgpu" | "none";
  /** Why WebGPU did not, when it did not. */
  reason: string;
  batches: number;
  /** A points scene drawn from its columns (`viewer/points/`). */
  points?: boolean;
  /** Its columns not on the card yet: the frame drew none of its atoms. */
  pointsPending?: boolean;
  /** When its atoms were last drawn after their columns reached a card, in the page's milliseconds (`performance.now`). */
  pointsAt?: number | null;
  /** How many times a lost or failed device was asked for again for it. */
  restarts?: number;
  /** When this frame was drawn, in the page's milliseconds. */
  drawnAt?: number;
  /** A played points scene: whether the frame was drawn from the run's frames, why not, and frames sent to the card. */
  played?: { moving: boolean; waiting: string | null; sent: number } | null;
}

/**
 * What the backend last drew and with which drawer, the timing a check waits on, and how many frames were profiled;
 * written by `gpu/backend.ts` each frame.
 */
export const record: {
  drawn: Drawn;
  drawer: Drawer | null;
  timing: ((timing: Timing | null) => void) | null;
  profiledFrames: number;
} = { drawn: { backend: "webgl", reason: "not asked", batches: 0 }, drawer: null, timing: null, profiledFrames: 0 };
export const drawnBy = (): Drawn => record.drawn;
/** The GPU time of the WebGPU frame `work` draws, in all and per pass, or null where it draws none with WebGPU. */
export const timeWebGpu = (work: () => void): Promise<Timing | null> =>
  new Promise((resolve) => {
    record.timing = resolve;
    work();
    if (record.timing === resolve) {
      record.timing = null;
      resolve(null);
    }
  });
/** The last WebGPU frame drawn again and read back, culled unless `whole`, for a check; null where WebGPU has drawn nothing. */
export const captureWebGpu = (whole = false) => record.drawer?.capture(whole) ?? Promise.resolve(null);
/** The bytes the WebGPU drawer holds on the card, by what they hold; null where WebGPU has drawn nothing. */
export const webGpuBytes = (): Record<string, number> | null => record.drawer?.held() ?? null;
/** The card WebGPU draws on, by its adapter's words; empty where WebGPU has drawn nothing. */
export const webGpuCard = (): string => {
  const { vendor, architecture, device, description } = record.drawer?.card ?? {};
  return [vendor, architecture, device, description].filter(Boolean).join(" ");
};
/** The last drawer's device destroyed, as a lost one is: for a check of what follows. */
export const loseWebGpu = (): void => record.drawer?.lose();
