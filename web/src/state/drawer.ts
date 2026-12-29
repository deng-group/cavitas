import { createStore } from "zustand/vanilla";
import { DRAWER_SHARE } from "../viewer/cover-rule";
import { paneStore } from "./runtime";

/**
 * The drawer the panel and the list open as in a viewer too narrow for a card beside its scene (`fitOf` in `viewer/cover-rule.ts`). A lone viewer has one, and so has each of a split's panes, for its panel, and the split's page, for its list (`shell/`). A lone viewer's two share one height, since one of them is open at a time.
 */
interface DrawerState {
  /** Whether this viewer's surfaces are a drawer now; `viewer/cover.ts` measures it, `shell/pane.ts` in a pane and `shell/Shell.tsx` for the page's list. */
  on: boolean;
  /** The share of the viewer's height it rests at, so it keeps its place as the viewer is resized. */
  share: number;
  /** Its height in pixels while a hand holds its grip, or null. */
  held: number | null;
  /** How far up a split's pane the page's own list, a drawer of its own, covers it, in pixels. */
  foot: number;
  setOn(on: boolean): void;
  setFoot(foot: number): void;
  hold(height: number): void;
  /** Let go, resting at `share`, or where it stood before it was taken hold of. */
  rest(share?: number): void;
}

export const useDrawer = paneStore(() =>
  createStore<DrawerState>((set) => ({
    on: false,
    share: DRAWER_SHARE,
    held: null,
    foot: 0,
    setOn: (on) => set({ on, held: null }),
    setFoot: (foot) => set({ foot }),
    hold: (held) => set({ held }),
    rest: (share) => set((state) => ({ held: null, share: share ?? state.share })),
  })),
);
