import { create } from "zustand";
import { lazyStore } from "../state/lazy-store";
import {
  evenRow,
  fitGrid,
  gridLayout,
  gridOf,
  parseLayout,
  prune,
  resizeSplit,
  type Grid,
  type LayoutNode,
} from "./layout";
import { channelsFrom, panesPage, type CameraChannel, type Distribution, type PaneEntry } from "./protocol";
import { sceneBackground } from "./frames";
import { windowRuntime } from "../state/runtime";

/** The page's own scene: the split's playhead, or a lone viewer's. */


/** What the page knows about one pane, from what the pane has said. */
export interface PaneReading {
  loading?: boolean;
  ready: boolean;
  count: number;
  title: string;
  background: string;
  /** Its panel stands open as its whole free band. */
  sheet: boolean;
  /** How tall its panel stands open as a drawer, 0 when it does not. */
  drawer: number;
  /** A Workspace tab asked for while put away (its handle, an agent), so it is made without being shown. */
  woken?: boolean;
  /** A Workspace tab that has been closed. */
  gone?: boolean;
}

/** What the window's split card needs of a Workspace (`spec/desktop/workspace.md`); none on a `Split` page. */
export interface WorkspaceCard {
  groups: number;
  distribution: Distribution;
  link: { rotation: boolean; pan: boolean; zoom: boolean; playhead: boolean };
  set(patch: { distribution?: Distribution; link?: Partial<WorkspaceCard["link"]> }): void;
}

interface ShellState {
  /** The layout Python wrote, every pane in it. */
  home: LayoutNode;
  /** Which panes are drawn; one put away stays loaded once it has been shown. */
  shown: boolean[];
  /** The grid somebody chose, in Python or in the page's settings; null keeps the home layout. */
  grid: Grid | null;
  /** The shown panes in the grid, or else in the home layout, as the dividers have left it. */
  layout: LayoutNode;
  /** The one pane drawn over the whole page, with the others kept behind it. */
  maximized: number | null;
  /** What the camera link carries between the shown panes; none is no link. */
  channels: CameraChannel[];
  panes: PaneReading[];
  /** A divider is being dragged, so the frames must not take the pointer. */
  busy: boolean;
  /**
   * How many of the page's row's pieces are put away, for want of room over the
   * panes: the frame arrows, then the window's control, then the transport.
   * The list's button and the page's settings always stand.
   */
  folded: number;
  /** Every pane on screen has drawn its opening picture, and the panes have faded in. */
  revealed: boolean;
  /**
   * Python asked every pane for its state, so the panes put away load to
   * answer. Otherwise a pane put away loads only when it is first shown.
   */
  asked: boolean;
  /** The pane a hand was last over, whose own keys are its to take. */
  active: number | null;
  /** The Workspace this shell is the engine of, for the split card; null on a `Split` page. */
  workspace: WorkspaceCard | null;
  /** A Workspace opens a tab: the pane takes the next index and starts put away. */
  addPane(entry: PaneEntry): number;
  /** A Workspace closes a tab: the pane is put away for good, and its index is never used again. */
  closePane(pane: number): void;
  resize(path: number[], index: number, share: number): void;
  maximize(pane: number | null): void;
  read(pane: number, reading: Partial<PaneReading>): void;
  /** Draw a pane or put it away; the last one drawn stays. */
  show(pane: number, shown: boolean): void;
  arrange(grid: Grid): void;
  setChannels(channels: CameraChannel[]): void;
}

/** What is drawn: the shown panes, in the chosen grid fitted to how many they are, or else in the home layout. */
function arranged(home: LayoutNode, shown: readonly boolean[], grid: Grid | null): LayoutNode {
  if (!grid) return prune(home, shown);
  const panes = shown.flatMap((on, pane) => (on ? [pane] : []));
  return gridLayout(panes, fitGrid(grid, panes.length));
}

/** The grid the page is drawn in, for the settings to mark; null when the layout is no grid. */
export function currentGrid(state: Pick<ShellState, "grid" | "shown" | "layout">): Grid | null {
  if (state.grid) return fitGrid(state.grid, state.shown.filter(Boolean).length);
  return gridOf(state.layout);
}

export const useShell = lazyStore(() => {
const page = panesPage(windowRuntime());
const count = page?.panes.length ?? 1;

function homeLayout(): LayoutNode {
  // A Workspace sets its layout as its groups change, and opens with none.
  if (!page || page.workspace) return evenRow(1);
  try {
    return parseLayout(page.layout, count);
  } catch (error) {
    console.error(`cavitas: ${(error as Error).message}; drawing the panes in one row instead`);
    return evenRow(count);
  }
}

function openingShown(): boolean[] {
  const named = Array.isArray(page?.show) ? page.show : null;
  const shown = Array.from({ length: count }, (_, index) => named === null || named.includes(index));
  return shown.some(Boolean) ? shown : shown.map(() => true);
}

function openingGrid(): Grid | null {
  const [rows, columns] = Array.isArray(page?.grid) ? page.grid : [0, 0];
  return Number.isInteger(rows) && Number.isInteger(columns) && rows > 0 && columns > 0 ? { rows, columns } : null;
}

const home = homeLayout();
const shown = openingShown();
const grid = openingGrid();

return create<ShellState>((set) => ({
  home,
  shown,
  grid,
  layout: arranged(home, shown, grid),
  maximized: null,
  channels: channelsFrom(page?.link?.camera),
  panes: (page?.panes ?? []).map((pane, index) => ({
    ready: false,
    count: 1,
    title: pane.title ?? pane.scene.title ?? `Pane ${index + 1}`,
    background: sceneBackground(index) ?? "#ffffff",
    sheet: false,
    drawer: 0,
  })),
  busy: false,
  folded: 0,
  revealed: false,
  asked: false,
  active: null,
  resize: (path, index, share) => set((state) => ({ layout: resizeSplit(state.layout, path, index, share) })),
  maximize: (pane) => set({ maximized: pane }),
  read: (pane, reading) =>
    set((state) => ({
      panes: state.panes.map((current, index) => (index === pane ? { ...current, ...reading } : current)),
    })),
  show: (pane, on) =>
    set((state) => {
      const next = state.shown.map((value, index) => (index === pane ? on : value));
      if (!next.some(Boolean) || next[pane] === state.shown[pane]) return {};
      return {
        shown: next,
        layout: arranged(state.home, next, state.grid),
        maximized: state.maximized !== null && !next[state.maximized] ? null : state.maximized,
      };
    }),
  arrange: (grid) => set((state) => ({ grid, layout: arranged(state.home, state.shown, grid) })),
  setChannels: (channels) => set({ channels }),
  workspace: null,
  addPane: (entry) => {
    const panes = panesPage(windowRuntime())!.panes;
    const index = panes.push(entry) - 1;
    set((state) => ({
      shown: [...state.shown, false],
      panes: [...state.panes, { ready: false, loading: entry.loading, count: 1, title: entry.title ?? entry.scene.title ?? `Pane ${index + 1}`,
        background: sceneBackground(index) ?? "#ffffff", sheet: false, drawer: 0 }],
    }));
    return index;
  },
  closePane: (pane) => {
    const entry = panesPage(windowRuntime())?.panes[pane];
    if (!entry || entry.closed) return;
    entry.closed = true;
    // The pane list keeps stable indices, not the data of every file ever opened.
    entry.scene = {} as PaneEntry["scene"];
    entry.selection = undefined;
    entry.member = undefined;
    set((state) => ({
      shown: state.shown.map((on, index) => (index === pane ? false : on)),
      maximized: state.maximized === pane ? null : state.maximized,
      active: state.active === pane ? null : state.active,
      panes: state.panes.map((reading, index) => (index === pane ? { ...reading, ready: false, gone: true, sheet: false, drawer: 0 } : reading)),
    }));
  },
}));

});
