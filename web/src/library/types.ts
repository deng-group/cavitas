import type { Settings } from "../settings/schema";
import type { SceneDocument } from "../types";

export type { Settings, SceneDocument };
export type { Resource, SourceInfo, Source } from "../core/source-types";
import type { Source } from "../core/source-types";
export interface Options {
  source?: Source;
  theme?: string;
  workerFactory?: () => Worker;
  settings?: Partial<Settings>;
}
/** The camera uses the same angles, offset and zoom as a frame card. */
export interface ViewState {
  layers?: Record<string, import("../engine/layers/schema").LayerDescription>;
  camera: { angles: [number, number, number]; offset: [number, number, number]; zoom: number };
  frame: number;
  settings: Settings;
}
export interface Handle {
  layers: import("../engine/layers/set").Layers;
  ready: Promise<void>;
  snapshot(): Readonly<ViewState>;
  set(patch: Partial<ViewState>): void;
  seek(frame: number, signal?: AbortSignal): Promise<void>;
  on(type: "frame" | "selection" | "ready" | "error", fn: (e: unknown) => void): () => void;
  dispose(): void;
  /** The scene's automation handle, the one a live viewer puts on `window.cavitas` (a split's has `panes`); undefined until mounted. */
  automation(): unknown;
}
