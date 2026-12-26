import type { CavityOverride, FramePoses, Pose, Settings } from "../types";
import type { CameraFrame } from "../viewer/frame";
import {
  flushStored,
  readStored,
  whenStoredArrives,
  whenStoredChanges,
  writeQueued,
  writeStored,
} from "./storage";
import { isRemembered, SettingsSchema } from "../settings/schema";
import {
  plainObject,
  sanitizedCamera,
  sanitizedFolds,
  sanitizedForced,
  sanitizedFramePoses,
  sanitizedOverrides,
  sanitizedPoses,
  sanitizedSettings,
  sanitizedText,
} from "./sanitize";

/**
 * What the viewer remembers, in two scopes: the panel, and each structure.
 *
 * shared
 *   How this person has the viewer set up — every setting, which tab is open,
 *   which sections are unfolded. It belongs to the device and not to a file,
 *   and there is exactly one copy of it, so two viewers in one notebook are
 *   the same viewer set up twice rather than two that drift apart. A change to
 *   it reaches every open viewer while it is being made; see `state/storage.ts`
 *   and `whenSharedChanges`.
 *
 * scenes
 *   What was done to one structure, keyed by what makes that structure itself:
 *   which cavities were hidden and in what colour, where the guests were left,
 *   where the camera was, what the scene is called. None of it means anything
 *   anywhere else — a cavity label names a different void in another framework
 *   — which is the whole reason this scope exists. Only a handful are kept,
 *   newest first, because this is a cache of recent work and not an archive.
 *
 * A setting used to be written to *both*, on the argument that there is no
 * honest answer to whether `atomScale` is global or per-scene, and the narrower
 * copy won when a scene was reopened. What that produced is the thing this
 * comment exists to prevent: two cells of one notebook drawing the same
 * framework at different sphere sizes, each faithfully restoring a drag nobody
 * remembered making, with no way to set them both at once. A setting is how a
 * person wants the viewer to draw, so there is one of it.
 *
 * Nothing here decides what wins. That is `resolveSettings`, which layers this
 * under the settings the caller named in Python — the one source that is
 * version-controlled and reproducible, and so the one that outranks memory.
 */

const VERSION = 4;

/**
 * How many structures are remembered at once.
 *
 * The whole record is read, rewritten and — in a notebook — posted to the
 * parent window on every write, so its size is paid on each one. Eight covers
 * the handful of files an afternoon moves between; anything older is work that
 * has been put down.
 */
const SCENES_KEPT = 8;

/** Everything one structure was left in, which is nothing about the panel. */
export interface SceneSnapshot {
  layers?: import("../types").SceneDocument["layers"];
  featureSettings?: import("../types").SceneDocument["featureSettings"];
  periodic?: Partial<Pick<Settings, "showPeriodicContext" | "periodicContext" | "boundaryPadding">>;
  /** When this was last written, which is what decides who is dropped first. */
  at: number;
  overrides?: Record<string, CavityOverride>;
  poses?: Record<string, Pose>;
  /** A sequence's poses, frame by frame. See `framePoses` in `state/store.ts`. */
  framePoses?: FramePoses;
  camera?: CameraFrame;
  title?: string;
  fileName?: string;
}

/** How the panel is set up, wherever it is showing. */
export interface Shared {
  settings: Partial<Settings>;
  /**
   * Where the panel was left, as a plain string; the store says which ones it
   * accepts. Not `tab`, which records before the home screen wrote on every
   * write whether or not anybody chose it: read as a choice, that field opened
   * every panel on Cavities.
   */
  place?: string;
  folds?: Record<string, boolean>;
  /**
   * While `syncSettings` is `all`, the whole set the last hand left, figure
   * keys included, for every viewer to take over what Python named. Gone the
   * moment the mode is left, so nothing of it outlives the choice.
   */
  forced?: Partial<Settings>;
  /**
   * When a hand last linked the viewers or moved a setting while they were linked. A link is the state of the
   * viewers open when it was made (user, 2026-10-29): a viewer takes it only if it was made after the viewer opened.
   */
  linkedAt?: number;
}

interface MemoryRecord extends Shared {
  version: number;
  /**
   * When a hand last changed the shared half. Every viewer writes the whole
   * record, most often for its own scene, so the record's own write time says
   * nothing about whose settings are newest; this does. See `merged`.
   */
  sharedAt?: number;
  /** Whether this device remembers anything at all. The user's own opt-out. */
  enabled: boolean;
  scenes: Record<string, SceneSnapshot>;
}

/** What one scene's opening can be resolved from. */
export interface Remembered {
  enabled: boolean;
  shared: Shared;
  snapshot: SceneSnapshot | null;
}

/** A scene opening on nothing but its defaults and what Python asked for. */
export const NOTHING_REMEMBERED: Remembered = {
  enabled: true,
  shared: { settings: {} },
  snapshot: null,
};

let current: MemoryRecord | null = null;
let written = false;
/** The structures this document shows, whose snapshots it keeps and defends: one a scene. */
const own = new Set<string>();

/** A viewer of this document taking the others' shared half, and what it was last handed. */
export interface SharedListener {
  apply: (shared: Shared) => void;
  delivered: string | null;
}
/** Every viewer in this document: a write here raises no storage event here, so they are told directly. */
const listeners = new Set<SharedListener>();

function deliver(listener: SharedListener): void {
  if (!current?.enabled) return;
  const shared = sharedFrom(current);
  const reading = JSON.stringify(shared);
  if (reading === listener.delivered) return;
  listener.delivered = reading;
  listener.apply(shared);
}

function blank(): MemoryRecord {
  return { version: VERSION, enabled: true, settings: {}, scenes: {} };
}

/**
 * One stored value read as a record, or nothing if it is not one of ours.
 *
 * Version 3 kept the settings twice — a device profile and a copy inside every
 * scene — and is read as the profile alone. Which of eight snapshots would
 * otherwise win is a question with no answer, and the narrower copy winning is
 * the whole reason there is now one.
 */
function recordFrom(value: unknown): MemoryRecord | null {
  const source = plainObject(value);
  if (source.version === 3 && typeof source.enabled === "boolean") {
    return { ...blank(), enabled: source.enabled, settings: plainObject(source.profile) };
  }
  if (source.version !== VERSION || typeof source.enabled !== "boolean") return null;
  const settings = plainObject(source.settings);
  // `syncSettings` was a switch before it was a choice of three.
  if (typeof settings.syncSettings === "boolean") settings.syncSettings = settings.syncSettings ? "style" : "off";
  return {
    version: VERSION,
    enabled: source.enabled,
    settings: settings as Partial<Settings>,
    forced: source.forced === undefined ? undefined : (plainObject(source.forced) as Partial<Settings>),
    linkedAt: typeof source.linkedAt === "number" ? source.linkedAt : 0,
    sharedAt: typeof source.sharedAt === "number" ? source.sharedAt : 0,
    place: typeof source.place === "string" ? source.place : undefined,
    folds: plainObject(source.folds) as Record<string, boolean>,
    scenes: plainObject(source.scenes) as Record<string, SceneSnapshot>,
  };
}

function loaded(): MemoryRecord {
  current ??= recordFrom(readStored()) ?? blank();
  return current;
}

/** One snapshot, with every field that no longer fits its type left out. */
function snapshotFrom(value: unknown): SceneSnapshot | null {
  if (!value || typeof value !== "object") return null;
  const source = plainObject(value);
  const periodic = SettingsSchema.pick({ showPeriodicContext: true, periodicContext: true, boundaryPadding: true }).partial().safeParse(source.periodic);
  return {
    periodic: periodic.success ? periodic.data : undefined,
    at: typeof source.at === "number" ? source.at : 0,
    layers: source.layers && typeof source.layers === "object" ? source.layers as SceneSnapshot["layers"] : undefined,
    featureSettings: source.featureSettings && typeof source.featureSettings === "object" ? source.featureSettings as SceneSnapshot["featureSettings"] : undefined,
    overrides: sanitizedOverrides(source.overrides),
    poses: sanitizedPoses(source.poses),
    framePoses: sanitizedFramePoses(source.framePoses),
    camera: sanitizedCamera(source.camera),
    title: sanitizedText(source.title),
    fileName: sanitizedText(source.fileName),
  };
}

/** The panel's own state, with anything this build cannot read left out. */
function sharedFrom(record: MemoryRecord): Shared {
  return {
    settings: sanitizedSettings(record.settings),
    place: sanitizedText(record.place),
    folds: sanitizedFolds(record.folds),
    forced: record.forced && sanitizedForced(record.forced),
    linkedAt: record.linkedAt ?? 0,
  };
}

/** What is remembered for one structure, discarding anything stale or malformed. */
export function recallFor(key: string): Remembered {
  own.add(key);
  const record = loaded();
  if (!record.enabled) return { enabled: false, shared: { settings: {} }, snapshot: null };
  return { enabled: true, shared: sharedFrom(record), snapshot: snapshotFrom(record.scenes[key]) };
}

/** The newest snapshots, with the scene being written always among them. */
function trimmed(
  scenes: Record<string, SceneSnapshot>,
  keep: Iterable<string>,
): Record<string, SceneSnapshot> {
  const names = Object.keys(scenes);
  if (names.length <= SCENES_KEPT) return scenes;
  const kept = [...new Set(keep)].filter((name) => name in scenes);
  const ranked = names
    .filter((name) => !kept.includes(name))
    .sort((first, second) => (scenes[second]?.at ?? 0) - (scenes[first]?.at ?? 0))
    .slice(0, Math.max(0, SCENES_KEPT - kept.length));
  return Object.fromEntries([...kept, ...ranked].map((name) => [name, scenes[name]]));
}

/**
 * Fold one change into what this structure is remembered as.
 *
 * The patch is merged rather than replacing the snapshot, so the camera and the
 * cavity edits can be reported by whichever store noticed them without either
 * one having to know what the other last said.
 */
export function remember(key: string, patch: Partial<SceneSnapshot>): void {
  const record = loaded();
  if (!record.enabled) return;
  const snapshot = { ...record.scenes[key], ...patch, at: Date.now() };
  current = { ...record, scenes: trimmed({ ...record.scenes, [key]: snapshot }, [key, ...own]) };
  written = true;
  writeStored(current);
}

/**
 * Fold one change into how the panel is set up, everywhere it is showing.
 *
 * `settings` is the narrow part: the ones the person at the panel has actually
 * moved. A value that arrived from Python must never land here — a figure
 * written with `cavity_opacity=0.91` is a statement about that figure, and
 * promoting it would quietly restyle every unrelated scene opened afterwards.
 *
 * The merge is filtered as well as the patch, so a figure key a previous build
 * wrote is dropped the first time anything is written rather than carried for
 * ever. It is already inert — `sanitizedSettings` refuses to read one back —
 * but a record that still holds `repeat.b.count = 9` is a record that would
 * come back to life if the key were ever rescoped, and this is the one place
 * that can erase it.
 */
export function rememberShared(patch: Partial<Shared>, from?: SharedListener): void {
  const record = loaded();
  if (!record.enabled) return;
  const settings = { ...record.settings, ...patch.settings };
  current = {
    ...record,
    ...patch,
    sharedAt: Date.now(),
    ...("forced" in patch ? { linkedAt: Date.now() } : {}),
    settings: Object.fromEntries(
      Object.entries(settings).filter(([key]) => isRemembered(key)),
    ) as Partial<Settings>,
  };
  written = true;
  writeStored(current);
  if (from) from.delivered = JSON.stringify(sharedFrom(current));
  for (const listener of listeners) if (listener !== from) deliver(listener);
}

/** Persist the opt-out, dropping the panel's state and every snapshot with it. */
export function forgetEverything(): void {
  current = { version: VERSION, enabled: false, settings: {}, scenes: {}, sharedAt: Date.now() };
  written = true;
  writeStored(current);
  flushStored();
}

/**
 * Take the record a sandboxed frame had to ask its parent for, once it arrives.
 *
 * It is ignored outright if this page has already written something: the user
 * moved first, and their edit outranks an answer to a question asked before
 * they touched anything.
 */
export function whenMemoryArrives(key: string, apply: (remembered: Remembered) => void): void {
  whenStoredArrives((value) => {
    const record = recordFrom(value);
    if (written || !record) return;
    current = record;
    apply(recallFor(key));
  });
}

/**
 * Take a record another viewer has just written, whenever one is written.
 *
 * Only the shared half is handed on. The scene half is filed under a structure
 * this page is probably not showing, and a camera restored from another
 * window's drag would be a picture nobody moved; it is kept in the record so
 * that this page's own writes do not drop it.
 */
export function whenSharedChanges(apply: (shared: Shared) => void): SharedListener {
  const listener: SharedListener = { apply, delivered: null };
  listeners.add(listener);
  whenStoredChanges((value) => {
    const theirs = recordFrom(value);
    if (!theirs) return;
    const mine = loaded();
    current = merged(mine, theirs);
    // A write still waiting was built on the record before this one, and put
    // away as it stands it would carry that older record over this one. And
    // an arrival older than what this page holds is now what the device holds,
    // so this page puts back the part it has newer — which is also what every
    // other viewer then takes.
    if (writeQueued() || newerHere(mine, theirs)) {
      written = true;
      writeStored(current);
    }
    // Most arrivals are about somebody else's scene, not about the panel: a
    // camera drag two cells up rewrites the record several times a second and
    // says nothing about how anything is drawn. Handing those on would wake
    // every viewer on the page to agree with itself.
    deliver(listener);
  });
  return listener;
}

/**
 * Two records as one: the shared half from whichever a hand changed last, and
 * each structure's snapshot from whichever wrote it last.
 *
 * Arrivals are not ordered, and a whole record written a moment late — a
 * scene snapshot queued before another viewer's slider moved — once carried
 * the settings from before that move to every viewer, and all of them went
 * back. Merged by part, a late record can only add what it has newer.
 */
function merged(mine: MemoryRecord, theirs: MemoryRecord): MemoryRecord {
  const shared = (theirs.sharedAt ?? 0) > (mine.sharedAt ?? 0) ? theirs : mine;
  const scenes = { ...theirs.scenes };
  for (const [key, snapshot] of Object.entries(mine.scenes)) {
    if ((snapshot?.at ?? 0) > (scenes[key]?.at ?? 0)) scenes[key] = snapshot;
  }
  return {
    version: VERSION,
    enabled: shared.enabled,
    settings: shared.settings,
    place: shared.place,
    folds: shared.folds,
    forced: shared.forced,
    linkedAt: shared.linkedAt,
    sharedAt: shared.sharedAt,
    scenes: own.size ? trimmed(scenes, own) : scenes,
  };
}

/** Whether this page holds a newer shared half, or a newer snapshot of its own structure. */
function newerHere(mine: MemoryRecord, theirs: MemoryRecord): boolean {
  if ((mine.sharedAt ?? 0) > (theirs.sharedAt ?? 0)) return true;
  return [...own].some((key) => (mine.scenes[key]?.at ?? 0) > (theirs.scenes[key]?.at ?? 0));
}

/** Commit a queued write before this document is put away. */
export function flushMemory(): void {
  flushStored();
}
