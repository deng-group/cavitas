import { bootValue, onlyRuntime, viewWidth, type Runtime } from "./runtime";
import type { SceneDocument, Settings } from "../types";
import { mergedWidgets } from "../settings/widget-sets";
import { SettingsSchema } from "../settings/schema";
import type { Remembered } from "./memory";
import { isSequence } from "../document/context";
import { inPane, livePanes, paneFrames, panesPage, type PanesPage } from "../shell/protocol";

/**
 * What a scene opens on when nobody has said otherwise.
 *
 * Parsed out of the schema rather than written beside it. The values and the
 * arguments for them are in `schema.ts`; this is the one call that turns them
 * into an object, and it cannot disagree with the schema because it is the
 * schema.
 */
export const DEFAULT_SETTINGS: Settings = SettingsSchema.parse({});

const EMPTY_DOCUMENT: SceneDocument = {
  version: 1,
  title: "",
  lattice: {
    matrix: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    inverse: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    lengths: [1, 1, 1],
    angles: [90, 90, 90],
    volume: 1,
  },
  sites: [],
  guestIndices: [],
  crossBonds: [],
  copies: [],
  cavities: [],
  guests: [],
  repeat: DEFAULT_SETTINGS.repeat,
  style: {},
};

/** Read the document the Python side wrote onto the page, or an empty scene. */
export function readDocument(runtime: Runtime = onlyRuntime()): SceneDocument {
  const split = panesPage(runtime);
  if (split) return sharedPlayhead(split);
  return bootValue<SceneDocument>(runtime, "__CAVITAS_SCENE__") ?? EMPTY_DOCUMENT;
}

/**
 * A split page's own scene: no atoms, and the frames every pane is stepped on.
 *
 * The list, the rail and the transport are built on a scene's frames, so the
 * shell hands them a scene of its playhead and nothing else: as long as the
 * pane reaching furthest along it, and captioned by the pane whose frames are
 * the playhead's own — placed frame for frame, and the most of them. They then
 * run unchanged, and what they move is the index the shell sends to each pane.
 */
export function sharedPlayhead(split: PanesPage, panes: readonly number[] = livePanes(split)): SceneDocument {
  // A Workspace with no tab open, or none on screen, has a rail of one frame and nothing on it.
  if (panes.length === 0) return EMPTY_DOCUMENT;
  const entries = panes.map((index) => split.panes[index]);
  const runs = entries.map(paneFrames);
  const count = Math.max(...runs.map((run) => run.span));
  const own = runs.filter((_, index) => !entries[index].at);
  const reference = (own.length ? own : runs).reduce((best, run) => (run.count > best.count ? run : best));
  const timing = entries.find((pane) => pane.scene.frames)?.scene.frames;
  return {
    ...EMPTY_DOCUMENT,
    frames: {
      count,
      sites: 0,
      positions: "",
      labels: reference.labels,
      formulas: reference.formulas,
      fps: timing?.fps ?? 1,
      autoplay: timing?.autoplay ?? false,
      mode: timing?.mode,
      movingFramework: false,
      steps: reference.count === count ? reference.steps : [],
    },
  };
}

/** The clear border a surface stands in, in pixels. The stylesheet's `--panel-inset`. */
const SURFACE_INSET = 12;

/** The width the room rule counts a surface at: the frame strip's, which the settings panel was until it widened to 400. */
export const SURFACE_WIDTH = 328;

/**
 * Whether this window has room for its surfaces *and* the scene they are about.
 *
 * The surfaces float over a full-bleed canvas and take opposite edges, so each
 * one costs a pane and the inset it stands in, and what is left over is the
 * only part of the picture anybody can see. On a narrow window two of them
 * leave nothing at all and one of them leaves a sliver — and a viewer that
 * opens showing its controls and not what they are for has put its chrome in
 * front of the one thing it was asked to draw.
 *
 * The share the scene is given is a whole pane, so the picture is never the
 * narrowest thing on the screen. That is a window of about 680px for a single
 * structure and about 1020px for a set, which has a list as well as a panel;
 * below it they start closed and the scene has the window, and either is one
 * press away — `p` for the panel, `l` for the list.
 *
 * This decides how a page *opens* and nothing else. A state somebody chose, a
 * scene that remembers one, and a caller who named one in Python all outrank
 * it, and none of them is revisited when the window is resized: a surface
 * somebody opened stays open at any width.
 */
export function roomForSurfaces(count: number, runtime: Runtime = onlyRuntime()): boolean {
  if (typeof window === "undefined") return true;
  return roomForSurfacesIn(viewWidth(runtime), count);
}

/** Whether `width` pixels hold `count` surfaces and a scene as wide as one of them. */
export function roomForSurfacesIn(width: number, count: number): boolean {
  return width >= (count + 1) * (SURFACE_WIDTH + SURFACE_INSET);
}

/**
 * How many surfaces this page has to find room for.
 *
 * The panel always, and the list when the page carries a set — read off the
 * same global `state/selection.ts` reads it off, and under the same rule that
 * one member is not a set, rather than imported from there: the list is built
 * out of these settings, so asking it would be a circle.
 */
function surfacesOnThisPage(runtime: Runtime): number {
  if (typeof window === "undefined") return 1;
  const set = bootValue<{ items?: unknown[] }>(runtime, "__CAVITAS_SELECTION__");
  return Array.isArray(set?.items) && set.items.length > 1 ? 2 : 1;
}

/**
 * The departure a call implies by naming one half's own sizes and not the switch.
 *
 * Returns the switch turned on, or nothing at all. Nothing is the important
 * half: a caller who named the switch -- either way -- has said what they want,
 * and a caller who named no size at all is not asking for a departure.
 */
function departs(
  style: Partial<Settings>,
  flag: "frameworkStyleOverride" | "guestStyleOverride",
  ...sizes: (keyof Settings)[]
): Partial<Settings> {
  if (style[flag] !== undefined) return {};
  return sizes.some((key) => style[key] !== undefined) ? { [flag]: true } : {};
}

/**
 * The valid settings this cell's Python call named.
 *
 * Separate from the resolution below because two places need the same answer to
 * "did the caller say?": resolving the panel as a scene opens, and deciding
 * whether a setting arriving from another viewer may land on it. A call that
 * sized the atoms named the radius table too, whether or not it spelled it, so
 * asking `document.style` directly would let a sibling's table overwrite a
 * figure whose sizes were chosen against the other one.
 */
export function namedInPython(document: SceneDocument): Partial<Settings> {
  // The parsed value, not the one Python wrote: a field's own defaults fill what an older or shorter spelling leaves
  // out (`window` without `guests` crashed the effects badge).
  const explicit = Object.fromEntries(
    Object.entries(document.style).flatMap(([key, value]) => {
      const parsed = SettingsSchema.shape[key as keyof Settings]?.safeParse(value);
      return parsed?.success ? [[key, parsed.data]] : [];
    }),
  ) as Partial<Settings>;
  return {
    ...explicit,
    // A nonzero border opacity implies the rim unless the caller named a mode.
    ...(explicit.cavityBorderMode === undefined &&
    ((explicit.cavityBorderOpacity ?? 0) > 0 || (explicit.periodicCavityBorderOpacity ?? 0) > 0)
      ? { cavityBorderMode: "rim" }
      : {}),
    ...(explicit.atomRadii === undefined && explicit.atomScale !== undefined
      ? { atomRadii: "vdw" as const }
      : {}),
    ...(explicit.guestAtomRadii === undefined && explicit.guestAtomScale !== undefined
      ? { guestAtomRadii: "vdw" as const }
      : {}),
    ...departs(explicit, "guestStyleOverride", "guestAtomRadii", "guestAtomScale", "guestStickRadius"),
    ...departs(
      explicit,
      "frameworkStyleOverride",
      "frameworkAtomRadii",
      "frameworkAtomScale",
      "frameworkStickRadius",
    ),
  };
}

/**
 * Resolve the panel from three layers, nearest wins.
 *
 * Defaults, then how this person has the viewer set up, then the settings the
 * caller named in Python. That last layer being on top is the whole rule:
 * `document.style` holds only the settings actually passed to `cavitas.View`, so a
 * figure written as `cavity_opacity=0.25` is that opacity on every run, on
 * every machine, however the slider was left the last time. It is the only
 * layer that is version-controlled and diffable, and a viewer that let an old
 * drag quietly outrank it would make a notebook cell stop describing its own
 * picture.
 *
 * A viewer opens unlinked. Linking (`syncSettings` is `all`) is the state of
 * the viewers open when a hand made it; one opened later takes it only when a
 * hand links again or moves a setting while linked (`linkedAt` in
 * `state/memory.ts`).
 *
 * Only periodic context, its coverage and its padding have a scene-local settings record.
 * They describe the coverage of this frame list, never a device-wide style.
 * Explicit Python values still win. Other per-scene state (poses, cavities
 * and camera) is restored by the store.
 */
export function resolveSettings(document: SceneDocument, remembered: Remembered, runtime: Runtime = onlyRuntime()): Settings {
  const explicit = namedInPython(document);
  const canRemember = explicit.rememberSettings !== false;
  // A viewer opens unlinked: a link is the state of the viewers open when it was made, not a switch the device keeps
  // (user, 2026-10-29), so neither a remembered "all" nor the set it forced reaches a viewer as it opens.
  const kept = canRemember ? remembered.shared.settings : {};
  const shared = kept.syncSettings === "all" ? { ...kept, syncSettings: "style" as const } : kept;
  return {
    ...DEFAULT_SETTINGS,
    ...shared,
    ...(canRemember ? remembered.snapshot?.periodic : {}),
    ...explicit,
    // Periodic context belongs to the structure, never the device: a run opens with it on unless this run was left
    // with it off or the call names it (user, 2026-11-06: "on md perodic context is default on"); a single frame's is
    // drawn only with "manual" coverage (`contextShown`), so it opens off whatever this holds.
    showPeriodicContext:
      explicit.showPeriodicContext ??
      (canRemember ? remembered.snapshot?.periodic?.showPeriodicContext : undefined) ??
      DEFAULT_SETTINGS.showPeriodicContext,
    // A single frame's periodic context leaves its guests out unless the call names them (user, 2026-12-07: "periodic
    // context for single structures with guests left out").
    showGuestPeriodicContext:
      explicit.showGuestPeriodicContext ??
      (isSequence(document) ? (shared.showGuestPeriodicContext ?? DEFAULT_SETTINGS.showGuestPeriodicContext) : false),
    // On a narrow window the surfaces are the whole window, so opening with
    // them up shows the controls and none of what they are for. The scene comes
    // first there and each surface is one press away. A caller or a remembered
    // scene that chose a state explicitly still gets it. A pane of a split
    // opens with its panel closed, whatever a lone viewer last left: the page
    // opens on its scenes side by side.
    panelOpen:
      explicit.panelOpen ??
      (inPane(runtime)
        ? false
        : (shared.panelOpen ?? (DEFAULT_SETTINGS.panelOpen && roomForSurfaces(surfacesOnThisPage(runtime), runtime)))),
    // The repeat is not a style keyword, so it comes off the document rather
    // than out of `style`. It comes from nowhere else: how many cells are drawn
    // is a property of this cell's picture, so there is no device-wide repeat
    // to fall back to and a drag here reaches no other viewer. See the scopes
    // in `schema.ts`.
    repeat: document.repeat ?? DEFAULT_SETTINGS.repeat,
    // Python names only the parts of the axis display it changes
    // (`axes="top-right"`), and the rest are the defaults, not whatever this
    // device last had: the call is what reproduces the figure.
    // The widget sets are a library this device keeps: the sets a call names join it, and the one it names is in use.
    widgets: mergedWidgets(canRemember ? shared.widgets : undefined, explicit.widgets) ?? DEFAULT_SETTINGS.widgets,
    axes: (explicit.axes ? { ...DEFAULT_SETTINGS.axes, ...explicit.axes } : (canRemember ? withShareOfView(shared.axes) : undefined) ?? DEFAULT_SETTINGS.axes),
    // The opt-out is policy rather than a display preference. A document that
    // disables persistence or a user who disabled the saved profile always wins.
    rememberSettings: canRemember && remembered.enabled,
  };
}

/**
 * A remembered axis display that holds the old default size, 112 px, was never chosen: it is what every device
 * saved before the size became a share of the view, so it is read as today's default size.
 */
function withShareOfView(axes: Settings["axes"] | undefined): Settings["axes"] | undefined {
  if (!axes || axes.unit !== "px" || axes.size !== 112) return axes;
  return { ...axes, unit: DEFAULT_SETTINGS.axes.unit, size: DEFAULT_SETTINGS.axes.size };
}
