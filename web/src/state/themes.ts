import type { Settings } from "../types";
import { CELL_EDGE_COLOR } from "../viewer/shapes";

/**
 * The themes: each a set of colours applied once, not a setting that stays.
 *
 * A theme written down would contradict any colour changed after it, so
 * choosing one writes its colours into the settings and is then forgotten;
 * the panel's buttons and Python's `theme=` both do exactly that. Fog, the
 * outline ink and the panel's own chrome already follow the background.
 */
export interface Theme {
  background: string;
  imageTransparent: boolean;
  cellColor: string;
  guestEdgeColor: string;
}

export const THEMES = {
  light: {
    background: "#ffffff",
    imageTransparent: true,
    cellColor: CELL_EDGE_COLOR,
    guestEdgeColor: "#ffffff",
  },
  dark: {
    background: "#181818",
    imageTransparent: false,
    cellColor: "#c9cdd4",
    guestEdgeColor: "#181818",
  },
  print: {
    background: "#ffffff",
    imageTransparent: true,
    cellColor: "#000000",
    guestEdgeColor: "#ffffff",
  },
} satisfies Record<string, Theme>;

export type ThemeName = keyof typeof THEMES;

/** The settings a theme writes. */
export function themed(name: ThemeName): Partial<Settings> {
  return { ...THEMES[name] };
}

/** The same table in Python's spelling, for `theme=`. */
export function pythonThemes(): Record<string, Record<string, unknown>> {
  return Object.fromEntries(
    Object.entries(THEMES).map(([name, theme]) => [
      name,
      {
        background_color: theme.background,
        image_transparent: theme.imageTransparent,
        cell_color: theme.cellColor,
        guest_edge_color: theme.guestEdgeColor,
      },
    ]),
  );
}
