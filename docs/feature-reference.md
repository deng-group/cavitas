# Feature reference

<!-- Written by web/scripts/feature-reference.mjs from the types themselves; change those, then run: pnpm reference -->

Every type a feature meets, as the code declares it. [Build a feature](build-a-feature.md) says how to use them.
The package `cavitas` exports `Feature` and the types it names, for an editor that checks them. This is `engineApi` 0.2.0.

## The feature and its `api`

```ts
/** A piece of science with its layers, settings and page. */
interface Feature {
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

interface Run {
  /** The same for the same run, however often it is opened. */
  readonly id: string;
  /** How many frames there are; a structure on its own is one. */
  readonly frames: number;
  /** Whether more than the molecules move from frame to frame; true of frames that each have a cell or atoms of their own. */
  readonly moving: boolean;
  /** Every site's element, in the file's order. */
  readonly symbols: readonly string[];
  /** The chains and residues the file names, with what each site is called in its own; null where it is neither a protein nor a nucleic acid. */
  readonly residues: Residues | null;
  /**
   * One frame's positions, `x y z` in Å for every site, the caller's own; a site the frame does not hold is NaN.
   * An atom is drawn there, or a whole number of cells away where the box shows another copy of it: `images` says which.
   * In a run of one cell an atom that crosses a face goes on, a step a frame from where it stood in frame 0, whatever cell the file writes it into, until a frame moves one more than 1.5 Å and starts anew from the file. Frames with a cell or atoms of their own are as the file has them.
   */
  positions(frame: number, signal?: AbortSignal): Promise<Float32Array>;
  /** One frame's cell. */
  cell(frame: number, signal?: AbortSignal): Promise<Cell>;
  /**
   * Which copy of each site stands in the lattice box on a frame, or of those asked for: three whole numbers of cells a site, from where
   * `positions(frame)` has it. That copy is always drawn. An atom that crosses a face has another from the next frame on; a
   * molecule in a framework has one for all its atoms.
   */
  images(frame: number, sites?: ArrayLike<number>, signal?: AbortSignal): Promise<Int32Array>;
  /** The bonds the viewer draws, beside each site, with the lengths they have in one frame. A run in one cell keeps the bonds of its first frame. */
  bonds(frame: number, signal?: AbortSignal): Promise<Bonds>;
  /** Every site at most `distance` Å from each site, or from each of `sites`, in one frame, copies in other cells included. Looked for beside the page, which goes on drawing. */
  neighbours(frame: number, distance: number, options?: { sites?: ArrayLike<number>; signal?: AbortSignal }): Promise<Neighbours>;
  /** One value a frame (`energy`, `fmax`, `frms`, `pressure`; `stress` has six), or null when the run carries none of that name. */
  property(name: "stress", signal?: AbortSignal): Promise<(number[] | null)[] | null>;
  property(name: string, signal?: AbortSignal): Promise<(number | null)[] | null>;
  /** The run as it stands now, for commands to be asked about later; with `asRead`, each frame in the cell its file gives it. */
  hold(options?: { asRead?: boolean }): Promise<HeldRun>;
}

/** What `activate` receives. Everything registered through it goes when the feature goes. */
interface FeatureApi {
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

/**
 * The residues of a protein or a nucleic acid, a row each, and what each site is called in its own. Chains, numbers and
 * names are the author's. An index column names a place in the list beside it.
 */
interface Residues {
  readonly count: number;
  readonly chains: readonly string[];
  readonly chainOf: ArrayLike<number>;
  readonly names: readonly string[];
  readonly nameOf: ArrayLike<number>;
  readonly number: ArrayLike<number>;
  /** The insertion code of the residues that have one. */
  readonly insertions: ReadonlyMap<number, string>;
  /** 1 for a residue of `HETATM` rows. */
  readonly hetero: ArrayLike<number>;
  readonly atoms: readonly string[];
  /** Each site's name in its residue, and its residue. */
  readonly atomOf: ArrayLike<number>;
  readonly residueOf: ArrayLike<number>;
  /** The alternate location of the sites that have one. */
  readonly alternates: ReadonlyMap<number, string>;
  /** Each site's B factor in Å², or null where the file gives none. */
  readonly b: ArrayLike<number> | null;
  /** The first and last residue of every helix and strand the file records. */
  readonly helices: readonly (readonly [number, number])[];
  readonly strands: readonly (readonly [number, number])[];
}

/** The cell's three vectors a, b and c as rows, in Å. */
type Cell = [[number, number, number], [number, number, number], [number, number, number]];

/** The bonds of each atom, as `Neighbours` lists them. */
interface Bonds extends Neighbours {
  /** 1, 2 or 3; 4 for one of an aromatic ring. */
  orders: Uint8Array;
}

/** Atoms beside each atom: those of atom `s` are the entries from `starts[s]` up to `starts[s + 1]`. */
interface Neighbours {
  starts: Uint32Array;
  /** The atom each entry names. */
  sites: Uint32Array;
  /** Three whole numbers an entry: the copy of that atom, in cells from the copy of `s` it stands beside. */
  images: Int32Array;
  /** How far apart they are, in Å. */
  distances: Float32Array;
}

/** A feature's own layers, under the names it gives them. */
interface FeatureLayers extends Omit<Layers, "update"> {
  /** Replace the members of a layer that are named, each whole; `null` takes an optional one away. */
  update(id: string, patch: Partial<LayerPatch>): Promise<void>;
  /** Draw a layer worked out from the scene and the settings, of marks and regions or of `shapes`: `describe` is asked again whenever either changes, and nothing of it is saved. Answers a way to have it asked again when something else it reads has changed. */
  follow(id: string, describe: Describe): () => void;
}

/** One setting, as a small JSON Schema: a type, a default and a label. */
type Property =
  | (Declared<number> & { type: "number" | "integer"; minimum?: number; maximum?: number; step?: number })
  | (Declared<boolean> & {
      type: "boolean";
      /** Offers the setting as a way of drawing the atoms, by a word beside Covalent, Whole, Ball and Stick, with a line that says what it draws. While it is on, the feature's other settings stand under the choices; choosing another way turns it off. */
      drawing?: { title: string; note: string };
    })
  | (Declared<string> & { type: "string"; enum?: readonly string[]; /** The words the choices are shown as, in the order of `enum`. */ labels?: readonly string[]; format?: "color" });

type FeatureSettings<P extends Record<string, Property> = Record<string, Property>> = {
  readonly [K in keyof P]: SettingReference<P[K]["type"] extends "boolean" ? boolean : P[K]["type"] extends "string" ? string : number>;
};

type FeatureEvent = keyof EventValues;

/** What each event carries. */
interface EventValues {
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

interface ComputeOptions {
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
interface ComputeResult {
  values: Record<string, unknown>;
  arrays: Record<string, ComputeArray>;
  /** Layer descriptions, ready for `layers.set`. */
  layers: Record<string, LayerDescription>;
}

interface Layers {
  /** Draw a layer under a name, in place of the one that has it. Resolves once it is drawn; rejects, naming the field, where the description is wrong. */
  set(id: string, description: LayerDescription): Promise<void>;
  update(id: string, patch: LayerPatch): Promise<void>;
  /** Take a layer away; nothing happens where there is none. */
  remove(id: string): Promise<void>;
}

interface Declared<T> {
  /** Where the setting starts. */
  default: T;
  /** The words its row shows. */
  label: string;
  /** A sentence under the row. */
  help?: string;
}

/** A setting named where a layer takes a number, a colour or on/off; `value` reads and writes what the setting stands at. */
interface SettingReference<T = unknown> {
  readonly setting: string;
  value: T;
}

type Hit =
  /** The copy of the site that was hit: its position in the frame and `image` cells more is where it is drawn, `radius` Å large. `values` is what the layers give the atom where the playhead is, in full. */
  | { kind: "atom"; site: number; image: [number, number, number]; point: [number, number, number]; radius: number; values?: SiteValue[] }
  /** `shape` is the id of the shape in its layer, which one that `api.shapes` made has from its kind: `tube`, `spheres`, ... A level surface is one piece, number 0; an atom or a piece seen through one is hit before it. */
  | { kind: "piece"; layer: string; shape: string; number: number; point: [number, number, number] };

/** One picked atom. */
interface PickedAtom {
  site: number;
  /** Which drawn copy: the cell it is in, in whole lattice vectors. */
  image: CellIndex;
  /** Where that copy is drawn from the site's own position, in Å. */
  offset: Vec3;
}

/** A typed array and its shape, in C order. */
interface ComputeArray {
  data: Float32Array | Float64Array | Int32Array | Uint32Array;
  shape: readonly number[];
}

/** What a layer gives one atom: the full number, whatever its colour or size was rounded to on the card. */
interface SiteValue { layer: string; target: AtomChannel["target"]; value: number; label?: string; unit?: string }

type CellIndex = [number, number, number];

type Vec3 = [number, number, number];
```

## `api.shapes`

Each answers one layer description, to give to `api.layers.set`. What stands after `=` is what an option is when it is left out. Python has the same makers in `cavitas.shapes`, with names in its own style (`atom_colors`, `head_length`).

```ts
/** A path through `points`, `radius` Å thick. */
function tube(points: Places, { radius = 0.1, frames, before, after, paths, ...options }: TubeOptions = {}): LayerDescription;

/** A flat band along `points`; the wide side of the stretch after each point lies towards its guide. */
function ribbon(points: Places, guides: Places, { width = 2, thickness = 0.4, square, smooth, paths, ...options }: RibbonOptions = {}): LayerDescription;

/** A sphere a place, of one `radius` in Å or one each. */
function spheres(centers: Places, { radius = 0.3, ...options }: ShapeOptions & { radius?: Setting<number> | Values } = {}): LayerDescription;

/** Straight lines, `width` Å across. `segments` holds pairs of point numbers; left out, every two points are a line. */
function lines(points: Places, { width = 0.05, segments, ...options }: ShapeOptions & { width?: Setting<number>; segments?: Numeric } = {}): LayerDescription;

/** An arrow from each start to its end; lengths and radii in Å. */
function arrows(starts: Places, ends: Places, { radius = 0.08, headLength = 0.4, headRadius = 0.2, ...options }: ShapeOptions & { radius?: Setting<number>; headLength?: Setting<number>; headRadius?: Setting<number> } = {}): LayerDescription;

/** Triangles: three numbers of `vertices` each. */
function mesh(vertices: Places, triangles: Numeric, options: ShapeOptions = {}): LayerDescription;

/**
 * Words on the picture, one of `texts` a place, `size` CSS pixels high. With `leader`, a text that would lie on another goes out on a line.
 * A text at an atom follows it. Both `places` and `texts` may be functions of the frame, for words or places that change as the run plays.
 */
function labels(places: Places, texts: Texts, { size = 12, leader = false, halo, haloWidth, ...options }: ShapeOptions & { size?: Setting<number>; leader?: Setting<boolean>; halo?: Setting<string> | null; haloWidth?: Setting<number> } = {}): LayerDescription;

/** Colour atoms by a value each, in file order, or only the atoms of `sites`. */
function atomColors(values: Values, { sites, visible, ...options }: ShapeOptions & { sites?: Values } = {}): LayerDescription;

/** The surface where a grid over the cell crosses `level`. Sample `i` of `n` along an axis stands `(i + 0.5) / n` of the way; `values` runs along c fastest, then b, then a. */
function field(values: Values, { shape, level, ...options }: ShapeOptions & { shape: readonly [number, number, number]; level: Setting<number> }): LayerDescription;
```

```ts
/** Where shapes stand: triples of numbers, anchors, or sites. A site stands in the copy its image names; with none, in the one that is in the lattice box on each frame, and points joined into one line, path or mesh go with the first of them. */
type Places = Values | readonly (readonly number[])[] | readonly Anchor[] | { sites: Values; images?: Values };

interface TubeOptions extends ShapeOptions {
  radius?: Setting<number>;
  /** The frame of each point; with `before` or `after`, only the stretch that many frames either side of the playhead shows. */
  frames?: Numeric;
  before?: Setting<number> | null;
  after?: Setting<number> | null;
  /** The first point of each path, where `points` holds several. */
  paths?: Numeric;
}

interface RibbonOptions extends ShapeOptions {
  /** One length, or two a point: what the stretch after it begins and ends with. */
  width?: Setting<number> | Values;
  thickness?: Setting<number> | Values;
  /** 1 for a stretch with flat faces and square edges. */
  square?: Values;
  /** How far, from 0 to 1, each point is drawn towards the middle of itself and its neighbours. */
  smooth?: Values;
  paths?: Numeric;
}

/** What every shape takes. */
interface ShapeOptions {
  /** What triples are measured in: Å (`cartesian`, the default) or the cell's own coordinates. */
  space?: "cartesian" | "fractional";
  /** `unwrapped` (the default) draws the shape as given in every displayed cell, `cell` wraps it into them, `none` draws it once. */
  periodicity?: "unwrapped" | "cell" | "none";
  /** `#rrggbb`. */
  color?: Setting<string>;
  /** 0 to 1. */
  opacity?: Setting<number>;
  visible?: Setting<boolean>;
  /** A number a piece, or a point of a tube, a line or a mesh, drawn through `map` and `range`, or `palette`. */
  values?: Values;
  map?: ColorScale;
  /** The values at the two ends of the map; the least and the largest of them when left out. */
  range?: readonly [Setting<number>, Setting<number>];
  scale?: "linear" | "log";
  /** Categories in place of a map: every value there is, its colour and its name in the legend. */
  palette?: readonly { value: number; color: string; label: string }[];
  /** The values' name in the legend, and their unit. */
  label?: string;
  unit?: string;
}

/** A value, or a declared setting standing for it. */
type Setting<T> = T | { setting: string };

/** Numbers, or every frame's: a function that gives one frame's, or an array whose first axis is the frames. */
type Values = Numeric | { frames: Typed } | FrameFunction;

type Numeric = readonly number[] | Typed;

type Texts = readonly string[] | ((frame: number) => readonly string[] | Promise<readonly string[]>);

/** Where a mark stands: at a site, in the copy `image` cells away, or, where that is left out, in the one that stands in the lattice box on each frame. */
type Anchor = { site: number; image?: Vec3 } | { fractional: Vec3 } | { cartesian: Vec3 };

/** A named map, or colours evenly spaced from one end to the other. */
type ColorScale = SizeScale | readonly string[];

type Typed = Float32Array | Float64Array | Int8Array | Uint8Array | Uint8ClampedArray | Int16Array | Uint16Array | Int32Array | Uint32Array;

/** One frame's values, for an array whose first axis is the run's frames. */
type FrameFunction = (frame: number) => ArrayLike<number> | Promise<ArrayLike<number>>;

type SizeScale = "viridis" | "plasma" | "turbo";
```

## For larger features

The scene, layers worked out from it, marks and regions, and pages made of the panel's own controls.

```ts
interface SceneAccess {
  get(): SceneState;
  /** Change the state, as a hand on the panel does. */
  update(change: (state: SceneState) => Partial<Pick<SceneState, "document" | "base" | "settings" | "cavityOverrides" | "poses" | "framePoses" | "focus">>): void;
  /** Hear every change; the feature stops hearing them when it goes. */
  subscribe(listener: (now: SceneState, before: SceneState) => void): void;
  /** The whole frame on screen. */
  frame(): number;
  /** Which structure of a set is on screen, where each is a scene of its own; null for a structure or a run. */
  member(): number | null;
  /** Put a scene worked out from the one on screen in its place, and in every window linked to this one. False when the viewer has since moved to another structure of the set, which keeps it. */
  show(document: SceneDocument, member?: number | null): boolean;
  /** Hand a scene to the linked windows alone. */
  share(document: SceneDocument): void;
  /** Dress every frame of a run whose cell changes as it arrives; the answer dresses the ones in hand again. */
  dress(dress: Dress): (damping?: number) => void;
}

/** The panel's controls as components, the React they are made with, and the scene as their pages read it. */
interface Ui extends Readonly<Controls> {
  /** The viewer's own React: use it in place of one of yours, because hooks work with one React only. */
  readonly React: any;
  createPortal(children: any, container: Element | DocumentFragment, key?: string | null): any;
  /** One value of the scene's state; the component is drawn again when it changes. */
  useScene<T>(read: (state: SceneState) => T): T;
  /** A store of the feature's own, read by a component. */
  useStore<S, T>(store: { getState(): S; getInitialState(): S; subscribe(listener: (state: S, before: S) => void): () => void }, read: (state: S) => T): T;
  foldIsOpen(folds: Record<string, boolean>, id: string): boolean;
}

/** The panel's controls. Every one that is pressed or moved takes `ariaLabel`, what it is called where it is not seen. */
interface Controls {
  /** A group of rows with room around it. */
  Section: Component<{ children: Children }>;
  /** A quiet sentence under a control. */
  Note: Component<{ children: Children }>;
  /** A name at the left and a control at the right; `info` stands behind an info mark, `hint` under the row. `quiet` is for a row that belongs to the one above. */
  Row: Component<{ label?: string; hint?: string; info?: Children; tone?: "plain" | "quiet"; children: Children }>;
  /** A row with a slider and its number; `steps` lists the values it may take, in place of `step`. */
  SliderRow: Component<{ label: string; value: number; onChange(value: number): void; min?: number; max?: number; step?: number; steps?: readonly number[]; decimals?: number; unit?: string; hint?: string; info?: Children; tone?: "plain" | "quiet" }>;
  /** A part of the page that opens and shuts. `id` is remembered, so begin it with your feature's id. `control` and `value` stand at its right; `inactive` dims it, or says why nothing in it applies. */
  Fold: Component<{ id: string; title?: Children; summary?: Children; value?: Children; control?: Children; info?: Children; flush?: boolean; inactive?: boolean | string; children: Children }>;
  /** A row that opens a page of its own; `label` says what a press does. */
  PageRow: Component<{ summary: Children; label: string; onOpen(): void; aside?: Children; nested?: boolean }>;
  /** Words that go to a fold of one of the viewer's own pages. */
  SectionLink: Component<{ tab: "structure" | "selection" | "summary" | "properties" | "scene" | "export"; fold: string; children: Children }>;
  Button: Component<{ children: Children; onClick?(): void; variant?: "solid" | "outline" | "quiet"; type?: "button" | "submit"; disabled?: boolean; className?: string }>;
  /** A button of one icon, `size` px wide; `title` is what it is called, shown beside it where `tooltip` names a side. */
  IconButton: Component<{ children: Children; title: string; onClick?(): void; active?: boolean; disabled?: boolean; size?: number; tooltip?: "left" | "right" | "bottom"; className?: string }>;
  /** An info mark whose text shows when it is pressed or pointed at; `of` names what it explains. */
  InfoButton: Component<{ text: Children; of: string }>;
  /** On or off. */
  Toggle: Component<{ checked: boolean; onChange(value: boolean): void; ariaLabel: string; disabled?: boolean }>;
  /** A box to tick, with a word beside it. */
  Check: Component<{ checked: boolean; onChange(value: boolean): void; label: string; ariaLabel: string; disabled?: boolean }>;
  Slider: Component<{ value: number; onChange(value: number): void; min?: number; max?: number; step?: number; ariaLabel: string; className?: string }>;
  /** One of a few choices; `wide` fills the row. */
  Segmented: Component<{ value: string; options: { value: string; label: Children; title?: string }[]; onChange(value: any): void; ariaLabel: string; wide?: boolean }>;
  NumberField: Component<{ value: number; onChange(value: number): void; min?: number; max?: number; decimals?: number; prefix?: string; suffix?: string; label?: string; ariaLabel?: string; className?: string }>;
  TextField: Component<{ value: string; onChange(value: string): void; ariaLabel: string; placeholder?: string; className?: string }>;
  /** A square of the colour that opens a picker; colours are `#rrggbb`. */
  ColorField: Component<{ value: string; onChange(value: string): void; ariaLabel: string; swatch?: string }>;
  /** A colour and an opacity side by side; `drawn` is the colour on screen where that is another. */
  Appearance: Component<{ name: string; color: string; opacity: number; onColor(value: string): void; onOpacity(value: number): void; drawn?: string }>;
  /** A name on a colour, as a mark's badge shows it. */
  Tag: Component<{ label: string; color: string; hidden?: boolean; ariaLabel?: string }>;
  /** A small word in a pill. */
  Badge: Component<{ tone: "solid" | "outline"; children: Children }>;
  /** The changed mark and the reset of one of the viewer's own settings, around what heads it. */
  SettingHeader: Component<{ settingKey: keyof Settings; also?: (keyof Settings)[]; children: Children }>;
  /** The six numbers and the handles that turn and move one molecule, by its name. */
  MoleculePose: Component<{ label: string }>;
}

/** A page a feature draws itself with `api.ui`, in place of the rows the viewer lays out. */
interface FeaturePage {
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

/** Asked again whenever the scene or a setting changes; what it does not change it answers with the same object. */
type Describe = (scene: SceneInputs) => SceneLayer | null;

/** The run as it stood at one moment: what the page had done to its coordinates, for commands that all ask about that picture of it. */
interface HeldRun {
  snapshot: number;
  changes: RunChanges;
  asRead: boolean;
}

/** What a feature answers an agent. A refusal is `{error, fix}`: what was missing, and the command that supplies it. */
interface AgentAnswers {
  /** Joined to `view.state`, each under its name. */
  state?: Record<string, () => unknown>;
  /** Called as `view.<name>`. */
  methods?: Record<string, (parameters: Record<string, unknown>) => Record<string, unknown> | Promise<Record<string, unknown>>>;
}

/** Something a feature is busy with, as the badge lists it. */
interface Work {
  said: string;
  progress?: { done: number; total: number };
}

/** What a feature sees of a viewer's state: the names a saved scene and the settings have. */
interface SceneState {
  /** The scene as it is drawn. */
  document: SceneDocument;
  /** The scene as it arrived, before its cavities were grouped at another tolerance. */
  base: SceneDocument;
  settings: Settings;
  patch(values: Partial<Settings>): void;
  /** What was set by hand on one cavity, by its name. */
  cavityOverrides: Record<string, MarkOverride>;
  /** Where each molecule was turned and moved to, by the name it is filed under, and on which frames of a run. */
  poses: Record<string, Pose>;
  framePoses: FramePoses;
  /** Which of the scene's groupings its cavities are named by. */
  rung: number;
  setRung(place: number): void;
  /** The thing whose own page the panel shows, or null. */
  focus: string | null;
  openItem(name: string): void;
  closeItem(): void;
  /** Which folds of the panel a hand has opened or shut. */
  folds: Record<string, boolean>;
  openFold(id: string): void;
}

/** Turns one frame of a run whose cell changes into the scene to show; `run` names the run, `damping` how far Motion damping reaches. */
type Dress = (frame: SceneDocument, index: number, run: string, damping?: number) => SceneDocument;

/** A component of the viewer's React (`api.ui.React`). */
type Component<P = any> = (props: P) => any;

/** What stands inside: text, elements made with `ui.React.createElement`, or a list of them. */
type Children = any;

/** What a layer is worked out from: the scene, the viewer's settings, and what was set by hand on named things. */
interface SceneInputs {
  document: SceneDocument;
  settings: Settings;
  overrides: Record<string, MarkOverride>;
}

interface SceneLayer {
  /** What it draws of the shapes any layer may hold, as `api.shapes` makes them; the same description until something of it changes. */
  shapes?: LayerDescription | null;
  marks?: Marks<any> | null;
  regions?: Regions | null;
  /** An answer is on its way: what the layer last held stays until it comes. */
  waiting?: boolean;
  /** It comes and goes with the pointer, as a name beside it does, and has no row on the feature's page. */
  passing?: boolean;
  /** The kinds of legend entry it draws. */
  legend?: Record<string, (entry: any, pen: Pen) => LegendDrawing>;
}

interface RunChanges {
  /** How many frames a changing cell is smoothed over; 1 is the cell as read. */
  cellDamping: number;
  /** The molecules turned by hand, frame by frame: their sites, and `x y z` in Å for each. */
  moved: { frame: number; sites: number[]; positions: number[] }[];
}

/** What was set by hand on one named thing of the scene, in place of the shared settings. */
interface MarkOverride {
  color?: string;
  opacity?: number;
  hidden?: boolean;
}

/** A guest pose as the panel currently has it, in degrees and angstroms. */
interface Pose {
  angles: Vec3;
  shift: Vec3;
}

/**
 * A sequence's poses, by frame index and then by guest label, holding only the
 * guests a hand has moved on that frame. Each is read against its own frame.
 */
type FramePoses = Record<string, Record<string, Pose>>;

interface Marks<M extends Mark = Mark> {
  /** What one of them is called where a report names it: "cavity". */
  kind: string;
  /** Off, nothing is drawn and what is drawn leaves at once, but the marks are still held. */
  visible: boolean;
  still: readonly M[];
  series: MarkSeries<M> | null;
  /** For frames nobody searched: the frame whose marks stand for one, which the framework then carries. Null when every frame has its own. */
  standsFor: ((frame: number) => number) | null;
  look: MarkLook;
  /** Which of one frame's marks are drawn. */
  shown(marks: readonly M[]): readonly M[];
  paint(mark: M): MarkPaint;
  /** Words printed on the marks, by their names (`ids`). */
  text?: readonly ElementTextSpec[];
  /** What stands for the marks in cells too far away to draw them one by one. */
  far?: readonly { center: Vec3; radius: number; images: readonly CellIndex[]; color: string; opacity: number }[];
}

interface Regions {
  /** One frame's regions for the whole run, or every frame's; null where a frame has none. */
  frames: (FrameRegions | null)[];
  standsFor: ((frame: number) => number) | null;
  opacity: number;
  copies: { cells: boolean; opacity: number | null };
  outline: { edges: boolean; creases: boolean; width: number; color: string | null; opacity: number } | null;
  /** The regions turned inside out: the cell filled with this colour wherever no drawn region is. */
  inverse?: { color: string };
}

/** What a block is drawn with: the picture's ink, ground and face, and how runs measure in that face. */
interface Pen {
  ink: string;
  ground: string;
  face: string;
  measure(runs: readonly LabelRun[], size: number): { width: number; above: number; below: number };
  /** Ink `runs` from `left` along `baseline`, both in picture pixels, at `size` picture pixels. */
  write(painter: CanvasRenderingContext2D, runs: readonly LabelRun[], at: { left: number; baseline: number; size: number; color: string }): void;
}

/** One entry of the scene's key, drawn by the layer that knows what its colours mean. */
interface LegendDrawing {
  block: Block | null;
  omitted: { kind: string; reason: string }[];
}

/** One sphere of space. Whatever else a feature puts on it is handed back to `shown` and `paint`. */
interface Mark {
  /** What text, a label's target and a step between frames know it by. */
  name: string;
  center: Vec3;
  radius: number;
  /** The lattice shifts at which it also reaches into the cell. */
  images: readonly CellIndex[];
  /** Where its badge stands, when not at its centre. */
  badgeAt?: Vec3;
  /** The marks of a neighbouring frame of the same run it continues. */
  source?: readonly string[];
  /** Badges in place of the one at its centre, each with the ground it names. */
  pieces?: readonly { at: Vec3; area?: { radius: number; points: Vec3[] } }[];
}

/** The marks of every frame of a run. */
interface MarkSeries<M extends Mark = Mark> {
  /** The same object for as long as the run was searched once: a new one is a new answer, and arrives as one. */
  of: object;
  count: number;
  frame(index: number): readonly M[];
  /** Which mark of frame `first` is which of the next, by name; null on the side it is missing from. */
  links(first: number, before: readonly M[], after: readonly M[]): readonly (readonly [string | null, string | null])[];
}

/** How a layer's marks are drawn, all of them alike. */
interface MarkLook {
  fill: "blur" | "acrylic" | "solid";
  /** Whether a mark in front hides the one behind it. */
  hides: boolean;
  /** Whether overlapping marks add up. */
  blend: boolean;
  border: { width: number; opacity: number } | null;
  /** The copies across the cell's faces and in the other cells; null keeps the mark's own strength, faded with the cell. */
  copies: { faces: boolean; cells: boolean; opacity: number | null; borderWidth: number | null; borderOpacity: number | null };
  badges: { opacity: number; inFront: boolean; cells: boolean } | null;
}

interface MarkPaint {
  color: string;
  opacity: number;
  hidden?: boolean;
  /** The badge's words; no badge when left out. */
  badge?: string;
}

/** One `element text` entry as Python resolved it: an element's label and what is printed on it, pairwise. */
interface ElementTextSpec {
  ids: string[];
  texts: string[];
  runs: LabelRun[][];
  /** Type size in CSS pixels, or null to fit the markers. */
  size: number | null;
  /** CSS colour of the ink, or null for near-black. */
  color: string | null;
  /** Whether the copies drawn across faces and in the surrounding cells carry it too. */
  periodic: boolean;
  /** Whether a text whose centre a nearer element's text holds is moved out on a leader rather than left out. */
  leader: boolean;
  /** The border's colour: absent for white, null for none. */
  halo?: string | null;
  /** How far the border reaches beyond the glyphs, CSS pixels; absent or null for 0.16 em. */
  haloWidth?: number | null;
}

/** One frame's regions: the grid, and for each region number (from 1) its colour, or null for one not drawn. */
interface FrameRegions {
  grid: RegionGridDocument;
  colors: (string | null)[];
  opacities?: number[];
  /** What each region is, so one on a single frame of a step fades. */
  labels?: (string | null)[];
}

/** A run of label text in one style, as Python read it from the label's `$...$`. */
interface LabelRun {
  text: string;
  italic: boolean;
  bold: boolean;
  /** Type size against the label's size: 1, 0.7 for a script, 0.49 for a script's script. */
  scale: number;
  /** Height of its baseline above the label's, in units of the label's size. */
  rise: number;
  /** Which line of the text it stands on, 0 first; absent on the first line. A `\n` in the text starts the next. */
  line?: number;
}

/** A measured piece, ready to be stood with its top-left corner somewhere and drawn. */
interface Block {
  width: number;
  height: number;
  draw(painter: CanvasRenderingContext2D, left: number, top: number, pixels: number): void;
  /** Where it and everything in it stand when its corner is at (`left`, `top`), in CSS pixels. */
  placed(left: number, top: number): Placed[];
}

/** Region numbers on a grid over the cell, row-major in `grid` (0 is no region, `r` is the r-th region). */
type RegionGridDocument = VolumeBlock & { grid: [number, number, number] };

/** What a piece of a legend reports of itself once placed, in CSS pixels of the legend picture. */
interface Placed {
  kind: string;
  left: number;
  top: number;
  width: number;
  height: number;
  [detail: string]: unknown;
}

interface Block {
  dtype: "u8" | "u16" | "u32" | "i32" | "f32" | "f64";
  shape: number[];
  chunks?: string[];
  /** Each chunk holds its values' first bytes, then their second bytes, and so on (`cavitas/studio/document_codec.py`). */
  planes?: boolean;
  /** A block sent beside the page, as binary pages: its number among the scene's (`document/pieces.ts`). */
  piece?: number;
  /** The values of a block the page fetched, already decoded (`document/pieces.ts`); a float block may be widened. */
  values?: Column;
}

type Column = Uint8Array | Uint16Array | Uint32Array | Int32Array | Float32Array | Float64Array;
```

## A layer's description

What the makers answer, and what may be written by hand for what they do not cover: a `box`, an `ellipsoid`, atoms' size, opacity and visibility, several shapes in one layer, and `charts`. `Setting`, `Anchor` and `Values` are above; `Numbers` is `Values`, or `{ resource: string }` in a saved layer. A field no type has is refused by its name.

```ts
interface LayerDescription {
  engineApi: "0.2.0";
  periodicity: "cell" | "unwrapped" | "none";
  time: Time;
  window?: Window;
  visible?: Setting<boolean>;
  resources?: Record<string, Resource>;
  charts?: Chart[];
  settings?: { namespace: string; schema: Record<string, unknown>; values: Record<string, unknown> };
}

/** What `update` takes: any members of a description, each put in place of the one there is; null takes an optional one away. */
interface LayerPatch {
  engineApi: "0.2.0";
  periodicity?: "cell" | "unwrapped" | "none";
  time?: Time;
  window?: Window | null;
  visible?: Setting<boolean> | null;
  resources?: Record<string, Resource> | null;
  charts?: Chart[] | null;
  settings?: { namespace: string; schema: Record<string, unknown>; values: Record<string, unknown> } | null;
}

/** Bulk positions are packed triples; an inline list may mix the three anchor kinds. */
type Anchors =
  | Anchor[]
  | { space: "fractional" | "cartesian"; values: Numbers }
  | { space: "site"; sites: Numbers; images?: Numbers };

type Paint =
  | { values: Numbers; mapping: Mapping; legend?: Legend }
  | { values: Numbers; palette: Palette; legend?: Legend };

interface Style {
  color?: Setting<string>;
  opacity?: Setting<number>;
}

interface Legend {
  label: string;
  unit?: string;
}

/** Categories: each value it lists, the colour drawn for it, and its name in the legend. */
type Palette = { value: number; color: string; label: string }[];

interface Mapping {
  map: "viridis" | "plasma" | "turbo" | string[];
  range: [Setting<number>, Setting<number>];
  scale: "linear" | "log";
  window?: [number, number];
}

/** Raw C-order little-endian arrays. No machine paths or implicit network reads. */
type Resource =
  | { dtype: "float32" | "float64" | "int32" | "uint32"; shape: number[]; sha256: string; encoding: "base64"; data: string }
  | { dtype: "float32" | "float64" | "int32" | "uint32"; shape: number[]; sha256?: string; encoding: "source"; key: string };

type Primitive =
  | { id: string; style?: Style; primitive: "spheres"; centers: Anchors; radii: Setting<number> | Numbers; paint?: Paint }
  | { id: string; style?: Style; primitive: "tube"; points: Anchors; radius: Setting<number>; paths?: Numbers; sampleFrames?: Numbers; paint?: Paint }
  | { id: string; style?: Style; primitive: "ribbon"; points: Anchors; guides: Anchors; paths?: Numbers; widths: Setting<number> | Numbers; thicknesses: Setting<number> | Numbers; square?: Numbers; smooth?: Numbers; paint?: Paint }
  | { id: string; style?: Style; primitive: "lines"; points: Anchors; segments: Numbers; width: Setting<number>; paint?: Paint }
  | { id: string; style?: Style; primitive: "arrows"; starts: Anchors; ends: Anchors; radius: Setting<number>; headLength: Setting<number>; headRadius: Setting<number>; paint?: Paint }
  | { id: string; style?: Style; primitive: "labels"; entries: LabelEntry[] | { frames: LabelEntry[][] | { resource: string } }; size: Setting<number>; leader: Setting<boolean>; halo?: Setting<string> | null; haloWidth?: Setting<number> }
  | { id: string; style?: Style; primitive: "mesh"; vertices: Anchors; triangles: Numbers; paint?: Paint }
  | { id: string; style?: Style; primitive: "box"; corner: Anchor; edges: [[number, number, number], [number, number, number], [number, number, number]]; space: "fractional" | "cartesian" }
  | { id: string; style?: Style; primitive: "ellipsoid"; center: Anchor; axes: [[number, number, number], [number, number, number], [number, number, number]]; radii: [number, number, number] }
  | { id: string; style?: Style; primitive: "field-surface"; field: Field };

type AtomChannel =
  | { values: Numbers; sites?: Numbers; legend?: Legend; target: "color"; mapping?: Mapping; palette?: Palette }
  | { values: Numbers; sites?: Numbers; legend?: Legend; target: "size"; range: [Setting<number>, Setting<number>]; output: [Setting<number>, Setting<number>] }
  | { values: Numbers; sites?: Numbers; legend?: Legend; target: "opacity"; range: [Setting<number>, Setting<number>]; output: [Setting<number>, Setting<number>] }
  | { values: Numbers; sites?: Numbers; legend?: Legend; target: "visibility"; threshold: Setting<number> };

/**
 * A plot on the page of the feature that draws the layer: one line through `points`, or several in `lines`, each with a name and at the same `x`. `x` rises from point to point, and `y: null` leaves a gap.
 * Point `i` belongs to frame `i`, or to `frames[i]`: a mark follows the playhead along the first line, and a click goes to the frame. With `frames: null` the points belong to no frame, and there may be any number.
 * With `bars`, each of `points` is a bar from zero, centred on its `x` and as wide as the way to the next: a histogram, which belongs to no frame.
 */
interface Chart {
  id: string;
  label: string;
  xLabel: string;
  yLabel: string;
  unit?: string;
  points?: { x: number; y: number | null }[];
  lines?: { label: string; color?: string; points: { x: number; y: number | null }[] }[];
  bars?: boolean;
  frames?: Numbers | null;
}

interface Frame {
  primitives: Primitive[];
  atomChannels?: AtomChannel[];
}

/** One text and where it stands: at a place, or at a point of another shape of the layer. */
interface LabelEntry {
  at: Anchor | { element: string; point: number };
  text: string;
}

type Time =
  | { mode: "static"; data: Frame }
  | { mode: "perFrame"; frames?: (Frame | null)[]; data?: Frame }
  | { mode: "series"; frames: ({ primitives: (Primitive & { parents: string[] })[]; atomChannels?: AtomChannel[] } | null)[] };

type Window =
  | { mode: "absolute"; start: Setting<number>; end: Setting<number> }
  | { mode: "playhead"; before: Setting<number> | null; after: Setting<number> | null };

type Field =
  | { shape: [number, number, number]; values: Numbers; level: Setting<number>; kind: "scalar" }
  | { shape: [number, number, number]; values: Numbers; level: Setting<number>; kind: "labelled"; labels: Numbers; strengths?: Numbers; palette: { label: number; color: string; opacity: number }[] };
```
