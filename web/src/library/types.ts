import type { Settings } from "../settings/schema";
import type { SceneDocument } from "../types";

export type { Settings, SceneDocument };
export type { Resource, SourceInfo, Source } from "../core/source-types";
import type { Source } from "../core/source-types";
import type { ComputeHost, EventValues, Feature, Features } from "../feature/types";

/** A run whose cell changes: its frames, each a scene of its own; the mounted scene is the first. */
export interface MountedRun {
  frames: number;
  /** Frame `frame`'s scene, drawn in its cell damped over `cellDamping` frames (1 is the frame as read). */
  scene(frame: number, options?: { cellDamping: number }): Promise<SceneDocument>;
}

export interface Options {
  source?: Source;
  theme?: string;
  workerFactory?: () => Worker;
  settings?: Partial<Settings>;
  run?: MountedRun;
  /** The features that run in this viewer (`Handle.features` adds and removes others). */
  features?: readonly Feature[];
  /** The tiles of the panel's home, in order: built-in names, `layers`, and features by id. All of them when left out. */
  tiles?: readonly string[];
  /** Answers the commands features ask to have run beside the page. */
  compute?: ComputeHost;
}

/** What a viewer tells its host. */
export interface HandleEvents extends EventValues {
  ready: undefined;
  error: unknown;
}
/** The camera uses the same angles, offset and zoom as a frame card. */
export interface ViewState {
  layers?: Record<string, import("../engine/layers/schema").LayerDescription>;
  /** Where the settings of features stand, for those not at their default, by namespace and name. */
  featureSettings?: Record<string, Record<string, unknown>>;
  camera: { angles: [number, number, number]; offset: [number, number, number]; zoom: number };
  frame: number;
  settings: Settings;
}
export interface Handle {
  layers: import("../engine/layers/set").Layers;
  features: Features;
  ready: Promise<void>;
  snapshot(): Readonly<ViewState>;
  set(patch: Partial<ViewState>): void;
  seek(frame: number, signal?: AbortSignal): Promise<void>;
  on<E extends keyof HandleEvents>(type: E, fn: (value: HandleEvents[E]) => void): () => void;
  dispose(): void;
  /** The scene's automation handle, the one a live viewer puts on `window.cavitas` (a split's has `panes`); undefined until mounted. */
  automation(): unknown;
}
