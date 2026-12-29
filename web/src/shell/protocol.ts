import { bootValue, onlyRuntime, windowRuntime, type Runtime } from "../state/runtime";
import type { SceneDocument, SelectionManifest, StepDocument } from "../types";
import type { Motion } from "./clock";
import type { LinkMessage } from "../link/protocol";
import type { Marks } from "../lib/timeline";

/**
 * What a split page and the panes inside it say to each other.
 *
 * A split page is a shell around one frame per pane, and every frame is the
 * whole viewer: the stores it is built on are module singletons read once at
 * load, so one document holds one scene by construction. The shell owns what
 * the panes share — the playhead, the layout, the camera link — and a pane
 * owns everything else, its right panel included.
 */

/** Marks a message as part of this conversation rather than another. */
/** How a hosted member is asked for: its cell damped over this many frames (`lib/cell-damping.ts`; 1 is as read). */
export interface MemberOptions {
  cellDamping: number;
}

export const PANE_ENVELOPE = "cavitas:pane";

export const CAMERA_CHANNELS = ["rotation", "pan", "zoom"] as const;
export type CameraChannel = (typeof CAMERA_CHANNELS)[number];

/** One pane as Python wrote it. */
export interface PaneEntry {
  /** A Workspace tab whose asynchronous opening job has not handed over its scene yet. */
  loading?: boolean;
  scene: SceneDocument;
  selection?: SelectionManifest;
  /** Names the pane itself; a set's members are each titled by their own name. */
  title?: string;
  /** Where on the page's playhead each of this pane's frames stands; frame i at i if absent. */
  at?: number[];
  /**
   * `at` spreads the pane's frames over the whole rail (Normalize), so it never runs out before the rail does
   * and its badge never says "Ended" (`spec/split/playhead.md`).
   */
  spread?: boolean;
  /** A Workspace tab that has been closed: its index stays taken, so no other pane's index moves. */
  closed?: boolean;
  /**
   * Where a member of `selection` that the page was not handed comes from, in place of Python: a Workspace host's
   * run whose cell changes, one scene a frame (`spec/desktop/app.md`, "Changing-cell runs").
   */
  member?: (index: number, options?: MemberOptions) => Promise<SceneDocument>;
}

/** How a series of frames is spread across the panes of one rail (`spec/split/playhead.md`). */
export type Distribution = "leading" | "normalize";

/** The page Python writes: a layout, the panes drawn at first, and one scene per pane. */
export interface PanesPage {
  version: 1;
  layout: unknown;
  /** Rows and columns the shown panes are drawn in, in place of `layout`. */
  grid?: [number, number];
  show?: number[];
  link?: { camera?: string[] };
  /** How the panes `align` does not name are placed on the rail; Leading if absent. */
  distribute?: Distribution;
  /**
   * The app's Workspace (`spec/desktop/workspace.md`): its panes come and go as tabs open and close, so it may
   * hold none, and `layout` is the Workspace's to set.
   */
  workspace?: boolean;
  panes: PaneEntry[];
}

/** Written ahead of the application inside one pane's frame. */
export interface PaneBootstrap {
  index: number;
  at?: number[];
  /** Set in a synchronized window's panes, whose panels follow the same panes of the page they copy. */
  linked?: true;
}

/**
 * Views travel canonical: as they would be if the pane's free band were the
 * whole canvas, so two panes with different amounts of chrome over them still
 * centre the same point in what each has free. See `viewer/frame.ts`.
 */
export type ToShell =
  | { kind: "ready"; count: number; background: string; view: number[] }
  | { kind: "background"; background: string }
  | { kind: "view"; view: number[] }
  | { kind: "key"; key: string }
  | { kind: "maximize" }
  /** What this pane's panel says to the same pane in the page's synchronized window. */
  | { kind: "link"; message: LinkMessage }
  /** This pane's panel stands open as its whole free band, and the page's row over it must give way. */
  | { kind: "sheet"; open: boolean }
  /** This pane's panel stands open as a drawer `height` tall, 0 when it does not; the page's rail ends above it. */
  | { kind: "drawer"; height: number }
  /** When this pane reached each point of its startup; see `lib/timeline.ts`. */
  | { kind: "timeline"; marks: Marks }
  /** This pane has drawn what the page told it before its `settle`; see `settle` in `shell/conversation.ts`. */
  | { kind: "settled" }
  /** A hand on this pane's properties plot, at `at` of the page's frames; the page seeks as its rail does. */
  | { kind: "seek"; at: number; phase: "move" | "release" }
  /** Stand the page's playhead on `at` at once, as a script in a pane asked. */
  | { kind: "step"; at: number }
  | { kind: "play"; playing: boolean };

export type ToPane =
  /** How the page's playhead moves from now; the pane reads it on its own frames until it settles. */
  /** `stamp` numbers the motion, so what the pane draws from an earlier one is known as earlier. */
  | { kind: "motion"; motion: Motion; stamp?: number }
  | { kind: "view"; view: number[]; channels: CameraChannel[] }
  /**
   * How far the page's own chrome reaches into the pane: `edge` across, from
   * its left; `top` down, from its top, where the page's row stands over it;
   * whether that row reaches the pane's own top-right corner; how far up the
   * page's list covers it, as a drawer; and whether it stands on the page's foot.
   */
  | { kind: "inset"; edge: number; rail: number; top: number; reach: number; corner: boolean; foot: number; low: boolean }
  /** What the same pane in the page's synchronized window said. */
  | { kind: "link"; message: LinkMessage }
  /** Whether the page has a synchronized window to say anything to. */
  | { kind: "linked"; on: boolean }
  /** Draw what you have been told, and say so. */
  | { kind: "settle" };

declare global {
  interface Window {
    __CAVITAS_PANES__?: PanesPage;
    __CAVITAS_PANE__?: PaneBootstrap;
  }
}

/** Which pane of a split this scene is, or null for any other. */
export function paneBootstrap(runtime: Runtime = onlyRuntime()): PaneBootstrap | null {
  const value = bootValue<PaneBootstrap>(runtime, "__CAVITAS_PANE__");
  return value && typeof value.index === "number" ? value : null;
}

/** The split this scene is the shell of, or null for any other. */
export function panesPage(runtime: Runtime = onlyRuntime()): PanesPage | null {
  if (paneBootstrap(runtime)) return null;
  const value = bootValue<PanesPage>(runtime, "__CAVITAS_PANES__");
  return value && Array.isArray(value.panes) && (value.panes.length > 0 || value.workspace === true) ? value : null;
}

/** The panes a page still holds, by index: every pane of a split, the open tabs of a Workspace. */
export function livePanes(page: PanesPage): number[] {
  return page.panes.flatMap((pane, index) => (pane.closed ? [] : [index]));
}

/**
 * The page's entry for a pane's scene, which a Workspace rewrites as tabs and the distribution change: read live,
 * not from the pane's bootstrap, which is a copy taken when the scene was made.
 */
function entryOf(runtime: Runtime): PaneEntry | undefined {
  const boot = paneBootstrap(runtime);
  if (!boot) return undefined;
  return bootValue<PanesPage>(windowRuntime(), "__CAVITAS_PANES__")?.panes?.[boot.index];
}

/** Where on the page's playhead each of a pane's frames stands now; undefined for frame i at i. */
export function paneAt(runtime: Runtime = onlyRuntime()): number[] | undefined {
  const entry = entryOf(runtime);
  return entry ? entry.at : paneBootstrap(runtime)?.at;
}

/** Whether a pane's frames are spread over the whole rail, so it never says it has ended. */
export function paneSpread(runtime: Runtime = onlyRuntime()): boolean {
  return entryOf(runtime)?.spread === true;
}

/**
 * Where each pane's frames stand on one rail, for panes of `counts` frames.
 *
 * The rail is as long as the longest pane, or as far as an `aligned` pane reaches. Under Leading a pane that
 * `aligned` does not name has frame `i` at `i` (undefined here); under Normalize a pane of `n` frames on a rail
 * `N` long has frame `k` at `k · (N − 1) / (n − 1)`, so every pane stands at the same fraction of its run, and
 * between two of its frames it glides on the spline fill. A pane as long as the rail is left at `i`; a pane of
 * one frame stands at 0. `aligned` names positions by hand and overrides both for the panes it names.
 */
export function distributedAt(
  counts: readonly number[],
  distribution: Distribution,
  aligned: readonly (readonly number[] | undefined)[] = [],
): { at: (number[] | undefined)[]; spread: boolean[]; length: number } {
  const own = (index: number) => {
    const hand = aligned[index];
    return hand && hand.length === counts[index] ? hand.slice() : undefined;
  };
  const reach = counts.map((count, index) => {
    const hand = own(index);
    return hand ? hand[hand.length - 1] + 1 : Math.max(1, count);
  });
  const length = Math.max(1, ...reach);
  const at: (number[] | undefined)[] = [];
  const spread: boolean[] = [];
  counts.forEach((count, index) => {
    const hand = own(index);
    if (hand || distribution === "leading") {
      at.push(hand);
      spread.push(false);
      return;
    }
    at.push(spreadAt(count, length));
    spread.push(true);
  });
  return { at, spread, length };
}

/**
 * Normalize's places for one pane of `count` frames on a rail `length` long: frame `k` at `k · (length − 1) /
 * (count − 1)`; undefined (frame i at i) for a pane as long as the rail, `[0]` for a pane of one frame.
 */
export function spreadAt(count: number, length: number): number[] | undefined {
  const n = Math.max(1, count);
  if (n === length) return undefined;
  if (n === 1) return [0];
  // Multiplied before dividing, so the last frame lands exactly on the rail's last position.
  return Array.from({ length: n }, (_, k) => (k * (length - 1)) / (n - 1));
}

export function inPane(runtime: Runtime = onlyRuntime()): boolean {
  return paneBootstrap(runtime) !== null;
}

export function isShell(runtime: Runtime = onlyRuntime()): boolean {
  return panesPage(runtime) !== null;
}

/** The camera channels a page asked for, in their fixed order. */
export function channelsFrom(value: unknown): CameraChannel[] {
  if (!Array.isArray(value)) return [...CAMERA_CHANNELS];
  return CAMERA_CHANNELS.filter((channel) => value.includes(channel));
}

/**
 * How many frames a pane's scene holds, what the page calls each one and its
 * formula, and how far along the page's playhead its last frame stands.
 */
export function paneFrames(pane: PaneEntry): {
  count: number;
  span: number;
  labels: string[];
  formulas: string[];
  steps: StepDocument[];
} {
  const block = pane.scene.frames;
  const items = pane.selection?.items;
  const packed = block !== undefined && block.count > 1;
  const count = packed ? block.count : Math.max(1, items?.length ?? 1);
  const labels = items
    ? items.map((item) => item.title || item.name || "")
    : (block?.labels ?? []);
  const formulas = items ? items.map((item) => item.formula ?? "") : [];
  const span = pane.at && pane.at.length === count ? pane.at[count - 1] + 1 : count;
  return { count, span, labels, formulas, steps: packed ? (block.steps ?? []) : [] };
}

/** Where a pane stands at one index of the page's playhead. */
export type Placing =
  | { frame: number; held: boolean }
  | { from: number; to: number; phase: number };

/**
 * A pane's frame for the page's index `k`, given where its frames stand.
 *
 * On one of its own frames it draws that frame; between two it is part of the
 * way from one to the next; past its last it holds the last, and before its
 * first it holds the first.
 */
export function placeOnPlayhead(at: readonly number[] | undefined, count: number, k: number): Placing {
  const stand = at && at.length === count ? (frame: number) => at[frame] : (frame: number) => frame;
  const last = Math.max(0, count - 1);
  if (k <= stand(0)) return { frame: 0, held: false };
  if (k >= stand(last)) return { frame: last, held: k > stand(last) };
  // The last frame standing at or before `k`: by arithmetic where frame i
  // stands at i, by halving where `align` placed them.
  let from = Math.floor(k);
  if (at && at.length === count) {
    let low = 0;
    let high = last;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (stand(middle) <= k) low = middle;
      else high = middle;
    }
    from = low;
  }
  if (stand(from) === k) return { frame: from, held: false };
  return { from, to: from + 1, phase: (k - stand(from)) / (stand(from + 1) - stand(from)) };
}
