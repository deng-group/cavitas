/**
 * What a page is doing before its scene is drawn (`spec/panel/loading.md`): receiving the scene's columns, then, the
 * first time on a device, measuring it. Read by the loading screen; one page has one.
 */
import { useSyncExternalStore } from "react";

export interface LoadingStage {
  /** What is happening, as a sentence. */
  readonly said: string;
  /** How far along: done of total, in the stage's own unit. */
  readonly done?: number;
  readonly total?: number;
  readonly unit?: "MB" | "step";
  /** What went wrong and what to do, where the stage failed. */
  readonly failed?: string;
  /** Nothing more is coming: no spinner. */
  readonly finished?: boolean;
}

let stage: LoadingStage = { said: "Opening the page" };
const listeners = new Set<() => void>();

export function setLoading(next: LoadingStage): void {
  stage = next;
  for (const listener of listeners) listener();
}

export function useLoading(): LoadingStage {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, () => stage);
}
