/** The public types of a feature and of what `activate(api)` receives (`spec/engine/extensions.md`). */
import type { Layers } from "../engine/layers/set";
import type { LayerDescription, LayerPatch } from "../engine/layers/schema";
import type { Hit } from "../viewer/hit";
import type { PickedAtom } from "../state/picked";
import type { Describe, Mark, MarkLook, MarkPaint, MarkSeries, Marks, FrameRegions, Regions, SceneInputs, SceneLayer } from "../engine/scene-layers";
import type { RunChanges } from "./changes";
import type { Neighbours } from "../lib/neighbours";
import type { Bonds } from "./bonds";
import type { HeldRun, Run } from "./run";
import type { Dress, SceneAccess, SceneState } from "./scene";
import type { AgentAnswers, Work } from "./surfaces";
import type { Component, Controls } from "./ui-props";
import type { Residues } from "../document/residues";

export type { Component, Controls };

export type { Bonds, Hit, HeldRun, Neighbours, Residues, Run, RunChanges, SceneAccess, SceneState, Dress, AgentAnswers, Work };
export type { Describe, Mark, MarkLook, MarkPaint, MarkSeries, Marks, FrameRegions, Regions, SceneInputs, SceneLayer };

/** The makers of layer descriptions: `tube`, `ribbon`, `spheres`, `lines`, `arrows`, `mesh`, `labels`, `atomColors` and `field`. */
export type Shapes = typeof import("../engine/layers/shapes");

interface Declared<T> {
  /** Where the setting starts. */
  default: T;
  /** The words its row shows. */
  label: string;
  /** A sentence under the row. */
  help?: string;
}

/** One setting, as a small JSON Schema: a type, a default and a label. */
export type Property =
  | (Declared<number> & { type: "number" | "integer"; minimum?: number; maximum?: number; step?: number })
  | (Declared<boolean> & {
      type: "boolean";
      /** Offers the setting as a way of drawing the atoms, by a word beside Covalent, Whole, Ball and Stick, with a line that says what it draws. While it is on, the feature's other settings stand under the choices; choosing another way turns it off. */
      drawing?: { title: string; note: string };
    })
  | (Declared<string> & { type: "string"; enum?: readonly string[]; /** The words the choices are shown as, in the order of `enum`. */ labels?: readonly string[]; format?: "color" });

/** A setting named where a layer takes a number, a colour or on/off; `value` reads and writes what the setting stands at. */
export interface SettingReference<T = unknown> {
  readonly setting: string;
  value: T;
}

export type FeatureSettings<P extends Record<string, Property> = Record<string, Property>> = {
  readonly [K in keyof P]: SettingReference<P[K]["type"] extends "boolean" ? boolean : P[K]["type"] extends "string" ? string : number>;
};

/** What each event carries. */
export interface EventValues {
  /** What is drawn under the pointer, or null over nothing; whatever page the panel shows. */
  click: Hit | null;
  hover: Hit | null;
  /** The atoms picked on the Selection page, in the order they were picked. */
  selection: readonly PickedAtom[];
  /** The whole frame on screen, counted from zero. */
  frame: number;
  /** Where the playhead stands, which may be between two frames. */
  time: number;
  /** One of the feature's own settings, by the name it declared, and what it stands at now. */
  setting: { name: string; value: unknown };
  /** The run's coordinates changed (a molecule turned by hand, another cell smoothing): a new number, and what was read before is out of date. */
  run: number;
}
export type FeatureEvent = keyof EventValues;

/** A typed array and its shape, in C order. */
export interface ComputeArray {
  data: Float32Array | Float64Array | Int32Array | Uint32Array;
  shape: readonly number[];
}

export interface ComputeOptions {
  /** The first and last frame the command reads, both included; the whole run when left out. */
  first?: number;
  last?: number;
  /** Told how far the command says it is. */
  progress?(done: number, total: number): void;
  /** Aborted, it cancels the command. */
  signal?: AbortSignal;
  /** The run as it stood when it was held (`run.hold`), so several commands answer about one picture of it; what changes on screen since ends none of them. */
  held?: HeldRun;
}

/** What the command returned, by the names it gave. */
export interface ComputeResult {
  values: Record<string, unknown>;
  arrays: Record<string, ComputeArray>;
  /** Layer descriptions, ready for `layers.set`. */
  layers: Record<string, LayerDescription>;
}

/** One command a feature asks its host to run. */
export interface ComputeRequest {
  /** The id of the feature that asks. */
  feature: string;
  command: string;
  parameters: object;
  first: number;
  last: number;
  /** The run on screen, read as it is drawn: hand-turned molecules and a smoothed cell included. */
  run: Run;
  /** What the page did to those frames, for a host that holds the run's file and writes the coordinates itself. */
  changes(): Promise<RunChanges>;
  /** Changes whenever the run's coordinates do. */
  snapshot: number;
  /** The run was held: the work goes on whatever happens on screen, and a later request about the run on screen does not take its place. */
  held: boolean;
  /** Each frame in the cell its file gives it, whatever Motion damping draws. */
  asRead: boolean;
  progress(done: number, total: number): void;
  /** Aborted when the caller cancels, the run's coordinates change, or the feature is removed. */
  signal: AbortSignal;
}

/** How a host answers `api.compute`. */
export type ComputeHost = (request: ComputeRequest) => Promise<Partial<ComputeResult>>;

/** A feature's own layers, under the names it gives them. */
export interface FeatureLayers extends Omit<Layers, "update"> {
  /** Replace the members of a layer that are named, each whole; `null` takes an optional one away. */
  update(id: string, patch: Partial<LayerPatch>): Promise<void>;
  /** Draw a layer worked out from the scene and the settings, of marks and regions or of `shapes`: `describe` is asked again whenever either changes, and nothing of it is saved. Answers a way to have it asked again when something else it reads has changed. */
  follow(id: string, describe: Describe): () => void;
}

/** The panel's controls as components, the React they are made with, and the scene as their pages read it. */
export interface Ui extends Readonly<Controls> {
  /** The viewer's own React: use it in place of one of yours, because hooks work with one React only. */
  readonly React: any;
  createPortal(children: any, container: Element | DocumentFragment, key?: string | null): any;
  /** One value of the scene's state; the component is drawn again when it changes. */
  useScene<T>(read: (state: SceneState) => T): T;
  /** A store of the feature's own, read by a component. */
  useStore<S, T>(store: { getState(): S; getInitialState(): S; subscribe(listener: (state: S, before: S) => void): () => void }, read: (state: S) => T): T;
  foldIsOpen(folds: Record<string, boolean>, id: string): boolean;
}

/** A page a feature draws itself with `api.ui`, in place of the rows the viewer lays out. */
export interface FeaturePage {
  Page: Component;
  /** A page of its own for one named thing of the feature's, which `scene.get().openItem(name)` opens. */
  item?: {
    holds(name: string, scene: SceneState): boolean;
    /** The way back and the name, at the head of the page. */
    Heading: Component<{ name: string }>;
    /** Buttons beside the panel's own. */
    Actions?: Component<{ name: string }>;
    Page: Component<{ name: string }>;
  };
  /** Parts of its own on the viewer's Structure page: a section, and a row among the opacities of the neighbouring cells. */
  parts?: { structure?: Component; neighbours?: Component };
}

/** What `activate` receives. Everything registered through it goes when the feature goes. */
export interface FeatureApi {
  /** Makes layer descriptions, one from each call. */
  readonly shapes: Shapes;
  /** What the feature draws. */
  readonly layers: FeatureLayers;
  /** The structure or the run on screen. */
  readonly run: Run;
  /**
   * Declare settings: each is a row on the feature's page. Answers a reference to each, to give to a shape or to read and write as `.value`.
   * Declared again, a setting takes the new range and keeps its value where that still fits.
   */
  settings<const P extends Record<string, Property>>(properties: P): FeatureSettings<P>;
  /** Draw the feature's own part of its page: a function is called once, the first time the page opens, with an empty element. Components made with `ui` are the whole page. */
  panel(page: ((element: HTMLElement) => void) | FeaturePage): void;
  /** The scene, the settings and what was set by hand. */
  readonly scene: SceneAccess;
  /** The panel's controls as React components, with the React they are made with. */
  readonly ui: Ui;
  /** Show something the feature is busy with on the loading badge, and null once it is done. */
  working(name: string, work: Work | null): void;
  /** Say one line over the picture, `failed` as a failure; null takes the feature's own away. */
  notice(message: string | null, options?: { failed?: boolean }): void;
  /** Answer an agent: what joins `view.state`, and methods called as `view.<name>`. */
  agent(answers: AgentAnswers): void;
  /** A button on the feature's page. It rests while what it runs has not finished. The same title again replaces it. */
  command(title: string, run: () => void | Promise<void>): void;
  /** Hear an event, whatever page the panel shows. */
  on<E extends FeatureEvent>(event: E, handler: (value: EventValues[E]) => void): void;
  /** Run a command of the feature's Python. Rejects with its error, or, once it is cancelled or the run has changed, with an `AbortError`. */
  compute(command: string, parameters: object, options?: ComputeOptions): Promise<ComputeResult>;
  /** Who would answer `compute`: a host that reads the run's file itself, the Python session the page came from, or nobody. */
  canCompute(): "host" | "session" | null;
}

/** A piece of science with its layers, settings and page. */
export interface Feature {
  /** A reversed domain name, such as `org.example.diffusion-paths`. */
  id: string;
  name: string;
  /** The versions of this interface it runs on, as a semver range: `>=0.2 <0.3`. */
  engineApi: string;
  /** The outline of its icon: the `d` of one path on a 24 × 24 grid. */
  icon?: string;
  /** Whether it has anything to do with the structure on screen; left out, it always does. While it answers false the viewer shows nothing of it, and it starts anew with every structure it fits. */
  fits?(run: Run): boolean;
  activate(api: FeatureApi): void | Promise<void>;
}

/** The features of one viewer. */
export interface Features {
  /** Resolves once `activate` has finished; rejects, naming the feature, when it is refused or throws. */
  add(feature: Feature): Promise<void>;
  /** Take a feature away with everything it registered. */
  remove(id: string): Promise<void>;
}
