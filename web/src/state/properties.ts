import type { PropertiesDocument, SceneDocument } from "../types";

/**
 * A scene's per-frame properties as the plot and the table read them.
 *
 * The frames stand at `xs` along the plot, their index unless the scene said
 * otherwise -- a band's reaction coordinate, strictly increasing -- and the
 * playhead's fractional frame is carried onto that axis linearly between two
 * frames, so a marker riding the playhead moves along x the way the picture
 * moves between the two structures.
 */
export type SeriesKey = "energy" | "fmax" | "frms" | "pressure";

export interface Quantity {
  /** The symbol, then its subscript: F with max, σ with xx. */
  symbol: string;
  sub?: string;
  unit: string;
}

export const SERIES: readonly { key: SeriesKey; label: string; quantity: Quantity }[] = [
  { key: "energy", label: "Energy", quantity: { symbol: "E", unit: "eV" } },
  { key: "fmax", label: "Fmax", quantity: { symbol: "F", sub: "max", unit: "eV/Å" } },
  { key: "frms", label: "Frms", quantity: { symbol: "F", sub: "rms", unit: "eV/Å" } },
  { key: "pressure", label: "Pressure", quantity: { symbol: "p", unit: "GPa" } },
];

const VOIGT = ["xx", "yy", "zz", "yz", "xz", "xy"] as const;

export interface Properties {
  count: number;
  sites: number;
  xs: number[];
  /** Explicit run-frame positions for a generic layer series. */
  frames?: number[];
  /** Whether the scene placed its frames on an axis of its own. */
  placed: boolean;
  xLabel: string | null;
  slopes: (number | null)[] | null;
  series: PropertiesDocument["series"];
}

export function readProperties(document: SceneDocument): Properties | null {
  const block = document.properties;
  if (!block || !(block.count >= 1)) return null;
  const placed = Array.isArray(block.x) && block.x.length === block.count;
  return {
    count: block.count,
    sites: block.sites,
    xs: placed ? block.x! : Array.from({ length: block.count }, (_, frame) => frame),
    placed,
    xLabel: block.xLabel ?? null,
    slopes: block.slopes && block.slopes.length === block.count ? block.slopes : null,
    series: block.series ?? {},
  };
}

/** The series this scene has a value for, in the order the plot offers them. */
export function seriesAvailable(properties: Properties): SeriesKey[] {
  return SERIES.filter(({ key }) => properties.series[key]?.some((value) => value !== null)).map(({ key }) => key);
}

/** Where fractional frame `frame` stands on the plot's axis. */
export function frameToX(properties: Properties, frame: number): number {
  if (properties.frames) return interpolate(properties.frames, properties.xs, frame);
  const { xs } = properties;
  const last = xs.length - 1;
  const at = Math.max(0, Math.min(last, frame));
  const from = Math.min(last, Math.floor(at));
  const to = Math.min(last, from + 1);
  return xs[from] + (xs[to] - xs[from]) * (at - from);
}

/** The fractional frame standing at `x` on the plot's axis; the inverse of `frameToX`. */
export function xToFrame(properties: Properties, x: number): number {
  if (properties.frames) return interpolate(properties.xs, properties.frames, x);
  const { xs } = properties;
  const last = xs.length - 1;
  if (last < 1 || x <= xs[0]) return 0;
  if (x >= xs[last]) return last;
  let low = 0;
  let high = last;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (xs[middle] <= x) low = middle;
    else high = middle;
  }
  return low + (x - xs[low]) / (xs[high] - xs[low]);
}

function interpolate(xs: number[], ys: number[], x: number): number {
  if (!xs.length) return 0;
  if (x <= xs[0]) return ys[0];
  const last = xs.length - 1;
  if (x >= xs[last]) return ys[last];
  let low = 0, high = last;
  while (high - low > 1) { const mid = (low + high) >> 1; if (xs[mid] <= x) low = mid; else high = mid; }
  return ys[low] + (ys[high] - ys[low]) * (x - xs[low]) / (xs[high] - xs[low]);
}

/** The values the plot draws for `key`, energy measured from the first frame that has one when `relative`. */
export function plotted(properties: Properties, key: SeriesKey, relative: boolean): (number | null)[] {
  const values = properties.series[key] ?? [];
  if (key !== "energy" || !relative) return values;
  const first = values.find((value) => value !== null);
  return first === undefined || first === null ? values : values.map((value) => (value === null ? null : value - first));
}

export interface ValueRow {
  key: string;
  label: string;
  quantity: Quantity;
  value: number;
  digits: number;
}

/** One frame's values as the table lists them, only those it has. */
export function valuesAt(properties: Properties, frame: number): ValueRow[] {
  const { series } = properties;
  const rows: ValueRow[] = [];
  const add = (key: string, label: string, quantity: Quantity, value: number | null | undefined, digits: number) => {
    if (value !== null && value !== undefined && Number.isFinite(value)) rows.push({ key, label, quantity, value, digits });
  };
  const energy = series.energy?.[frame];
  add("energy", "Energy", { symbol: "E", unit: "eV" }, energy, 4);
  if (energy !== null && energy !== undefined && properties.sites > 0) {
    add("energyPerAtom", "Energy per atom", { symbol: "E", sub: "atom", unit: "eV" }, energy / properties.sites, 4);
  }
  add("fmax", "Largest force", { symbol: "F", sub: "max", unit: "eV/Å" }, series.fmax?.[frame], 3);
  add("frms", "RMS force", { symbol: "F", sub: "rms", unit: "eV/Å" }, series.frms?.[frame], 3);
  add("pressure", "Pressure", { symbol: "p", unit: "GPa" }, series.pressure?.[frame], 3);
  const stress = series.stress?.[frame];
  if (stress) {
    VOIGT.forEach((component, index) => add(`stress.${component}`, `Stress ${component}`, { symbol: "σ", sub: component, unit: "GPa" }, stress[index], 3));
  }
  return rows;
}
