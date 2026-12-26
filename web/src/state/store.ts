import { drawnByFeature } from "../lib/feature-id";
import type { Opening, PanelPlace, SceneState } from "./store-types";
export type { Opening, TabKey, PanelPlace, SceneState } from "./store-types";
import { createStore } from "zustand/vanilla";
import { bootValue, onlyRuntime, paneSlot, paneStore, type Runtime } from "./runtime";
import type { AxisName, CavityOverride, PartStyleDocument, Pose, SceneDocument, Settings, Vec3 } from "../types";
import type { CameraFrame } from "../viewer/frame";
import { namedInPython, readDocument, resolveSettings } from "./defaults";
import { isLive } from "../settings/schema";
import { NOTHING_REMEMBERED, recallFor, type Remembered, type Shared } from "./memory";
import { sceneIdentity } from "./scene-key";
import { documentRung, groupName, regroup, renamed } from "./grouping";
import { initialPoses, openingPose, posesAt, restoredFramePoses, withPose } from "./pose-records";
import { paneOpening, viewerOpening } from "../link/protocol";
import { inPane, paneBootstrap } from "../shell/protocol";
import { openingMember } from "./selection";
import { decodeDocument } from "../document/codec";
import { timeOpening } from "../lib/open-timing";

/**
 * A pane of a split window opens on the same pane's panel in the page it
 * copies, and on nothing this browser stored: the window is served from one
 * address for every notebook, so what that address remembers is whatever a
 * page last left there, and a white notebook opened a dark window.
 */
/** Settings of features that this browser remembers, which nobody asked for by name in this scene. */
export const recalledSettings = new WeakSet<object>();

const openingOf = paneSlot((runtime): Opening => {
  // A run opens on its member, and the view's layers, described across the whole run, come with it.
  const member = openingMember(runtime), scene = readDocument(runtime);
  const wire = !member ? scene : member.layers || !scene.layers ? member : { ...member, layers: scene.layers, layerSource: scene.layerSource };
  const document = timeOpening(wire, "decode", () => decodeDocument(wire));
  const pane = paneBootstrap(runtime);
  const transient = bootValue(runtime, "__CAVITAS_LIBRARY__") || pane?.linked;
  const sceneKey = transient ? "" : timeOpening(document, "identity", () => sceneIdentity(document));
  const remembered = transient ? NOTHING_REMEMBERED : recallFor(sceneKey);
  const layers = Object.entries(remembered.snapshot?.layers ?? {}).filter(([id]) => !drawnByFeature(id));
  if (!document.layers && layers.length) document.layers = structuredClone(Object.fromEntries(layers));
  if (!document.featureSettings && remembered.snapshot?.featureSettings) recalledSettings.add(document.featureSettings = remembered.snapshot.featureSettings);
  const linked = pane ? (pane.linked ? paneOpening(pane.index)?.scene : undefined) : (bootValue(runtime, "__CAVITAS_LIBRARY__") ? undefined : viewerOpening()?.scene);
  return { document, sceneKey, remembered, camera: openingFrame(remembered.snapshot?.camera, runtime), linked };
});

/** What this structure's remembered state is filed under. See `scene-key.ts`. */
export function sceneKeyOf(runtime: Runtime = onlyRuntime()): string {
  return openingOf(runtime).sceneKey;
}

/** Every place the panel can stand: its home screen, a tile on it, or a page under Settings. */
export const PANEL_PLACES: readonly PanelPlace[] = ["home", "cavities", "structure", "selection", "summary", "properties", "scene", "interaction", "export", "cache", "cloud",
  "settings", "preferences", "features", "widgets"];

/**
 * Where the panel opens: the place the scene names (`View(panel_place=...)`), else the one it was last left at, else
 * home. A place the scene names outranks the remembered one as its caption outranks a remembered title: the call is
 * what reproduces the page.
 */
export function openingPlace(scene: Pick<SceneDocument, "panelPlace">, remembered: string | undefined): PanelPlace {
  for (const place of [scene.panelPlace, remembered]) {
    if (PANEL_PLACES.includes(place as PanelPlace)) return place as PanelPlace;
  }
  return "home";
}

/** The name a scene with no caption is saved under. */
const FALLBACK_NAME = "cavitas-structure";

/**
 * The groups that start open, named once so a tab and the store agree.
 *
 * One per section, and it is the one the section is opened for: the repeat on
 * the structure tab, the camera on the scene tab. Everything else is a setting
 * somebody came looking for, and a panel that shows all of them at once is a
 * panel nobody reads.
 */
export const DEFAULT_OPEN = new Set([
  "structure.repeat",
  "scene.camera",
  "interaction.scroll",
  "export.image",
  "summary.composition",
  "summary.cell",
  "summary.energy",
  "summary.stress",
]);

/** What every cavity group's fold is named, so the store and the tab agree. */
const CAVITY_GROUP = "cavities.group.";

/** The fold one symmetry group of cavities keeps its members and settings in. */
export function cavityGroupFold(name: string): string {
  return `${CAVITY_GROUP}${name}`;
}

/**
 * Whether a group opens showing its contents on a scene nobody has touched.
 *
 * A cavity group is the exception to the one-open-section rule: its contents
 * are the list the tab is opened for, so a tab that folded all of them away
 * would open on nothing but a column of headings.
 */
function opensByDefault(id: string): boolean {
  return DEFAULT_OPEN.has(id) || id.startsWith(CAVITY_GROUP);
}

/** Whether a named group is showing its contents. */
export function foldIsOpen(folds: Record<string, boolean>, id: string): boolean {
  return folds[id] ?? opensByDefault(id);
}

/**
 * A hand move of the lattice box on its page turns periodic context off while
 * the page is open, so the count of atoms the box holds is what is on screen:
 * the atoms context adds stand on a moved box's faces and read as the cell's own.
 */
const AXIS_INDEX: Record<AxisName, 0 | 1 | 2> = {
  a: 0,
  b: 1,
  c: 2,
};

function movedBox(state: SceneState, window: Settings["window"]): Partial<SceneState> {
  const moved = [0, 1, 2].some((axis) =>
    window.origin[axis] !== state.settings.window.origin[axis] ||
    window.offset[axis] !== state.settings.window.offset[axis]);
  if (!moved || !state.boxPage || !state.settings.showPeriodicContext) return { settings: { ...state.settings, window } };
  return { settings: { ...state.settings, window, showPeriodicContext: false }, contextOffForBox: true };
}

/** Leave the Lattice box page, turning back on the periodic context a move on it turned off. */
function leftBox(state: SceneState): Partial<SceneState> {
  if (!state.contextOffForBox) return { boxPage: false };
  return { boxPage: false, contextOffForBox: false, settings: { ...state.settings, showPeriodicContext: true } };
}

/** A title reduced to lowercase words joined by single hyphens. */
function slug(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function partStyles(scene: SceneDocument): Record<string, PartStyleDocument> {
  return Object.fromEntries(
    (scene.parts ?? []).filter((part) => part.style).map((part) => [part.name, { ...part.style! }]),
  );
}

/** Replace only the sparse styles, leaving membership, bonds and edges untouched. */
function withPartStyles(
  scene: SceneDocument,
  styles: Record<string, PartStyleDocument>,
): SceneDocument {
  if (!scene.parts) return scene;
  return {
    ...scene,
    parts: scene.parts.map((part) => {
      const style = styles[part.name];
      if (style && Object.keys(style).length) return { ...part, style: { ...style } };
      const { style: _style, ...rest } = part;
      return rest;
    }),
  };
}

function changedPartStyle(
  scene: SceneDocument,
  name: string,
  key: keyof PartStyleDocument,
  value: string | number | undefined,
): SceneDocument {
  const styles = partStyles(scene);
  const style = { ...(styles[name] ?? {}) } as Record<string, string | number | undefined>;
  if (value === undefined) delete style[key];
  else style[key] = value;
  if (Object.keys(style).length) styles[name] = style as PartStyleDocument;
  else delete styles[name];
  return withPartStyles(scene, styles);
}

/**
 * Everything a remembered snapshot puts back, checked against this scene.
 *
 * A snapshot is filed under the structure it was taken from, but the scene it
 * comes back to was built by a fresh Python call and may not carry the same
 * cavities or guests — a different probe finds a different set of voids in the
 * same framework. So every remembered label is looked up before it is used, and
 * one that names nothing in this scene is dropped rather than restored onto
 * whatever happens to sit at that index.
 */
function restored(scene: SceneDocument, remembered: Remembered, runtime: Runtime) {
  const snapshot = remembered.snapshot;
  const shared = remembered.shared;
  const cavityLabels = new Set(scene.cavities.map((cavity) => cavity.label));
  const poses = initialPoses(scene);
  for (const [label, pose] of Object.entries(snapshot?.poses ?? {})) {
    if (label in poses) poses[label] = pose;
  }
  const framePoses = restoredFramePoses(scene, snapshot?.framePoses, snapshot?.poses);
  return {
    settings: resolveSettings(scene, remembered, runtime),
    cavityOverrides: Object.fromEntries(
      Object.entries(snapshot?.overrides ?? {}).filter(([label]) => cavityLabels.has(label)),
    ),
    poses: scene.frames ? posesAt(scene, framePoses, 0) : poses,
    framePoses,
    focus: null,
    boxPage: false,
    boxDraft: null,
    boxMoving: false,
    contextOffForBox: false,
    cutPage: false,
    cutDraft: null,
    widgetEdit: null,
    rebuildMs: 0,
    // Which sections are unfolded and which tab is open are how the panel is
    // set up, not facts about this structure, so they come from the shared
    // record alongside the settings, unless the scene names its own place.
    folds: shared.folds ?? {},
    tab: openingPlace(scene, shared.place),
    // A caption reads as a sentence and a file name should not: the punctuation
    // that separates words in "ALF cavities, CO2 probe" becomes one hyphen
    // rather than surviving into "alf-cavities,-co2-probe". A caption passed in
    // Python names this scene on every run and outranks a remembered one, for
    // the same reason an explicit style does.
    ...(scene.title
      ? { title: scene.title, fileName: slug(scene.title) || FALLBACK_NAME }
      : { title: snapshot?.title ?? "", fileName: snapshot?.fileName || FALLBACK_NAME }),
  };
}

/**
 * The cavity styles and guest poses Python named (`cavity_overrides=`, `poses=`), over whatever was remembered: the call
 * is what reproduces the figure. A family's style reaches each of its cavities, and a cavity's own entry wins.
 */
function withPythonScene<T extends { cavityOverrides: Record<string, CavityOverride>; poses: Record<string, Pose> }>(
  opened: SceneDocument,
  state: T,
): T {
  const style = opened.cavityOverrides ?? {};
  const cavityOverrides = { ...state.cavityOverrides };
  for (const cavity of opened.cavities) {
    const family = style[groupName(cavity.label)];
    const own = style[cavity.label];
    if (family || own) cavityOverrides[cavity.label] = { ...cavityOverrides[cavity.label], ...family, ...own };
  }
  const poses = { ...state.poses };
  for (const [label, pose] of Object.entries(opened.poses ?? {})) {
    if (label in poses) poses[label] = { ...poses[label], ...pose };
  }
  return { ...state, cavityOverrides, poses };
}

/**
 * The camera the scene should open at, when Python did not ask for one.
 *
 * Read once, by the viewport, at the moment the scene is first framed — the
 * same moment `document.camera` is read, and it loses to that. It is a function
 * rather than a value because a sandboxed frame may still be waiting on the
 * window that holds it when this module is evaluated.
 *
 * A linked window contributes the source's turn and keeps its own framing: the
 * link carries no offset or zoom, because both are measured from a `Fit All`
 * this canvas has not performed yet and would not perform the same way. So what
 * is left of it is what this window was last left at, and a window opening for
 * the first time is simply fitted. Partial for that reason; the viewport fills
 * the rest in from `HOME_FRAME`.
 *
 * A pane of a split page opens on nothing remembered: its camera is the
 * page's, handed round by the link, and a turn one pane remembered from
 * another notebook would otherwise race the link for which pane the rest
 * follow.
 */
function openingFrame(camera: CameraFrame | undefined, runtime: Runtime): Partial<CameraFrame> | undefined {
  if (inPane(runtime)) return undefined;
  const linkedOpening = bootValue(runtime, "__CAVITAS_LIBRARY__") ? undefined : viewerOpening();
  if (!linkedOpening) return camera;
  return { ...camera, ...linkedOpening.camera };
}

export function openingCamera(runtime: Runtime = onlyRuntime()): Partial<CameraFrame> | undefined {
  return openingOf(runtime).camera;
}

export const useScene = paneStore((runtime) => {
  const { document, remembered, linked } = openingOf(runtime);
  return createStore<SceneState>((set, get) => ({
  // The page opens on its own search's grouping, which is a grouping like any
  // other: a family is one colour there too, so what the list says and what the
  // scene is painted in agree before anything has been touched.
  document: regroup(document, documentRung(document)).document,
  base: document,
  partDefaults: partStyles(document),
  rung: documentRung(document),
  ...withPythonScene(regroup(document, documentRung(document)).document, restored(document, remembered, runtime)),
  ...linked,

  patch: (values) => set((state) => ({
    settings: { ...state.settings, ...values },
    ...(values.showPeriodicContext === undefined ? {} : { contextOffForBox: false }),
  })),
  moveBox: (window) => set((state) => movedBox(state, window)),
  setPartStyle: (name, key, value) =>
    set((state) => ({
      document: changedPartStyle(state.document, name, key, value),
      base: changedPartStyle(state.base, name, key, value),
    })),
  setCavityOpacity: (opacity) =>
    set((state) => {
      const cavityOverrides: Record<string, CavityOverride> = {};
      for (const [label, override] of Object.entries(state.cavityOverrides)) {
        const { opacity: _opacity, ...rest } = override;
        if (Object.keys(rest).length) cavityOverrides[label] = rest;
      }
      return {
        settings: { ...state.settings, cavityOpacity: opacity },
        cavityOverrides,
      };
    }),
  toggleFold: (id) =>
    set((state) => ({ folds: { ...state.folds, [id]: !foldIsOpen(state.folds, id) } })),
  openFold: (id) => set((state) => ({ folds: { ...state.folds, [id]: true } })),
  setTitle: (title) => set({ title }),
  // Stepping a selection swaps the scene outright: a different structure, its
  // own cavities, its own guests, and no cross-fade — a dissolve between two
  // structures reads as one structure morphing, which is a false claim about
  // chemistry. The display settings are kept, because they are the person's
  // preferences and not a property of the member; everything filed under a
  // label is dropped, because a label means nothing in another structure. Layers are the view's, described across
  // the whole run, so a member that arrives without its own keeps the ones on screen.
  setDocument: (arriving) =>
    set((state) => {
      const decoded = decodeDocument(arriving);
      const { layers = state.document.layers, featureSettings = state.document.featureSettings } = decoded;
      const next = layers === decoded.layers && featureSettings === decoded.featureSettings ? decoded : { ...decoded, ...(layers && { layers }), ...(featureSettings && { featureSettings }) };
      return {
        document: regroup(next, documentRung(next)).document,
        base: next,
        partDefaults: partStyles(next),
        rung: documentRung(next),
        poses: initialPoses(next),
        framePoses: {},
        cavityOverrides: {},
        focus: null,
        title: next.title || state.title,
      };
    }),
  // The cavities are the ones already found; only the partition over them moves,
  // and with it every name. What is filed under a name moves with it rather than
  // being dropped: a colour chosen for a cavity is a choice about that cavity,
  // and it would be a strange tolerance that discarded it.
  setRung: (place) =>
    set((state) => {
      const moved = regroup(state.base, place);
      return {
        rung: place,
        document: moved.document,
        cavityOverrides: renamed(state.cavityOverrides, moved.rename),
        poses: renamed(state.poses, moved.rename),
        framePoses: Object.fromEntries(
          Object.entries(state.framePoses).map(([frame, poses]) => [frame, renamed(poses, moved.rename)]),
        ),
        focus: state.focus === null ? null : (moved.rename.get(state.focus) ?? state.focus),
      };
    }),
  setTab: (tab) => set((state) => ({ ...leftBox(state), tab, focus: null, cutPage: false })),
  setRepeat: (axis, values, shift = 0) =>
    set((state) => {
      const repeat = { ...state.settings.repeat, [axis]: { ...state.settings.repeat[axis], ...values } };
      if (!shift) return { settings: { ...state.settings, repeat } };
      const at = AXIS_INDEX[axis];
      const offset = [...state.settings.window.offset] as Vec3;
      offset[at] += shift;
      return { settings: { ...state.settings, repeat, window: { ...state.settings.window, offset } } };
    }),
  setOverride: (label, values) =>
    set((state) => ({
      cavityOverrides: {
        ...state.cavityOverrides,
        [label]: { ...state.cavityOverrides[label], ...values },
      },
    })),
  clearOverride: (label) =>
    set((state) => {
      const { [label]: _dropped, ...rest } = state.cavityOverrides;
      return { cavityOverrides: rest };
    }),
  setPose: (label, values) =>
    set((state) => ({ poses: { ...state.poses, [label]: { ...state.poses[label], ...values } } })),
  resetPose: (label) =>
    set((state) => {
      const guest = state.document.guests.find((entry) => entry.label === label);
      if (!guest) return {};
      return { poses: { ...state.poses, [label]: openingPose(state.document, guest) } };
    }),
  resetAllPoses: () => set((state) => ({ poses: initialPoses(state.document), framePoses: {} })),
  copyPose: (label, pose, frames) =>
    set((state) => ({ framePoses: withPose(state.framePoses, label, pose, frames) })),
  resetPoseEverywhere: (label) =>
    set((state) => {
      const guest = state.document.guests.find((entry) => entry.label === label);
      if (!guest) return {};
      return {
        poses: { ...state.poses, [label]: openingPose(state.document, guest) },
        framePoses: withPose(state.framePoses, label, null, Object.keys(state.framePoses).map(Number)),
      };
    }),
  openItem: (label) => set((state) => ({ ...leftBox(state), focus: label, cutPage: false })),
  openBox: () => set({ boxPage: true, cutPage: false, focus: null, tab: "structure" }),
  leaveBox: () => set(leftBox),
  editWidgets: (strip) => set((state) => state.widgetEdit ? {} : {
    widgetEdit: { panel: state.settings.panelOpen, strip, widgets: state.settings.widgets },
    settings: { ...state.settings, panelOpen: false },
  }),
  doneWidgets: (keep) => {
    const was = get().widgetEdit;
    if (was) set((state) => ({ widgetEdit: null, settings: { ...state.settings, panelOpen: was.panel, ...(keep ? {} : { widgets: was.widgets }) } }));
    return { strip: was?.strip ?? false };
  },
  openCut: () => set((state) => {
    const left = leftBox(state);
    const settings = left.settings ?? state.settings;
    return {
      ...left, cutPage: true, focus: null, tab: "structure",
      settings: settings.cut ? settings : { ...settings, cut: { hkl: [0, 0, 1], distance: 0 } },
    };
  }),
  leaveCut: () => set({ cutPage: false, cutDraft: null }),
  closeItem: () => set({ focus: null }),
  setFileName: (name) => set({ fileName: name }),
  resetSettings: () =>
    set((state) => ({
      contextOffForBox: false,
      settings: resolveSettings(state.document, NOTHING_REMEMBERED, runtime),
      document: withPartStyles(state.document, state.partDefaults),
      base: withPartStyles(state.base, state.partDefaults),
    })),
  }));
});

/**
 * Take a record that arrived after the store was built, and open on it anyway.
 *
 * A frame that cannot read storage for itself has to ask the window holding it,
 * and the answer comes back a tick or two after this module was evaluated. It
 * is applied wholesale because nothing has been touched by then; the memory
 * refuses to hand over an answer at all once anything has. See `state/memory.ts`.
 */
export function adoptMemory(late: Remembered, runtime: Runtime = onlyRuntime()): void {
  openingOf(runtime).camera = openingFrame(late.snapshot?.camera, runtime);
  const scene = useScene.of(runtime);
  scene.setState(restored(scene.getState().document, late, runtime));
}

/**
 * Take a setting that has just been changed in another viewer.
 *
 * The scene is left exactly as it stands: this is a slider moved in one cell of
 * a notebook reaching the other cells, not a scene being reopened. So the
 * arriving keys are merged onto the settings this panel is holding, one at a
 * time. Resolving instead — rebuilding the whole object from the defaults,
 * which is what this did — is a trap the scopes made live: `resolveSettings`
 * starts at `DEFAULT_SETTINGS` and never reads the running state, so every key
 * the record no longer carries would snap back to its default the next time a
 * sibling touched something unrelated. A repeat dragged to three would go back
 * to one because somebody two cells up moved a slider.
 *
 * Only the live keys land. A figure key is not in the record at all, and an
 * opening key is taken when a viewer opens and never pushed into one already
 * open — `panelWidth` arriving would re-frame the picture under the hand
 * reading it, and re-framing writes the camera, which was one leg of the loop
 * this whole change is about.
 *
 * What the caller named in Python still outranks memory, here as anywhere else:
 * a figure written with `cavity_opacity=0.25` keeps that opacity while the
 * viewer beside it is dragged — unless every setting is being shared, when the
 * whole set the last hand left (`forced`) is taken over Python and figure keys
 * alike, because that is what the person asked for.
 *
 * The settings and nothing else. Which tab is open and which sections are
 * unfolded are remembered in the same record, because a viewer should open
 * where the last one was left — but they are where a person is *looking*, and
 * a panel that jumped to the Scene tab because somebody opened it two cells up
 * is a panel that moves under the hand reading it.
 */
export function adoptShared(shared: Shared, runtime: Runtime = onlyRuntime()): void {
  const state = useScene.of(runtime).getState();
  const explicit = namedInPython(state.document);
  const settings = { ...state.settings };
  let moved = false;
  const arrivals = Object.entries(shared.settings).filter(([key]) => isLive(key) && explicit[key as keyof Settings] === undefined);
  if (shared.settings.syncSettings === "all" && shared.forced) arrivals.push(...Object.entries(shared.forced));
  for (const [key, arriving] of arrivals as [keyof Settings, unknown][]) {
    if (JSON.stringify(settings[key]) === JSON.stringify(arriving)) continue;
    (settings as Record<keyof Settings, unknown>)[key] = arriving;
    moved = true;
  }
  // An arrival that changes nothing produces nothing. Every write anywhere on
  // the page reaches every viewer, and most of them are about a scene rather
  // than a setting -- a camera drag alone is several a second -- so the common
  // arrival names nothing this panel does not already hold. Assigning anyway
  // would still be a new object, and a new object is a panel re-render, a whole
  // panel state serialised for the link, a message into the kernel and a fresh
  // picture captured, in every open viewer, for a value nobody changed.
  if (!moved) return;
  useScene.of(runtime).setState({ settings });
}
