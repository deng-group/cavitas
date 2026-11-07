import type { CavityDocument, SceneDocument, Settings } from "../types";
import { legibleWindow, scaleColor, type ColorWindow, type SizeRange, type SizeScale } from "../lib/size-color";

/**
 * What colour a cavity is painted, under whichever scheme the panel chose.
 *
 * Every reader of a cavity's colour — the markers, their badges, the tags in
 * the list — asks here with the scene it is drawing, so a scheme is written
 * once and reaches all of them. A new way to colour cavities is one entry in
 * `SCHEMES` and one option in the panel; no caller changes.
 */
export interface Paint {
  colorOf(cavity: CavityDocument): string;
  /** The continuous scale a scheme reads, for the legend; `null` for a palette of categories. */
  scale: PaintScale | null;
  /** Everything the colours depend on, so a change to any of it redraws the markers. */
  key: string;
}

export interface PaintScale {
  scale: SizeScale;
  range: SizeRange;
  /** The part of the scale the range is drawn in. */
  window: ColorWindow;
  /** Whether that part is the one chosen for the background rather than one set by hand. */
  automatic: boolean;
  unit: string;
  /** Whether the ends are shared with the other scenes shown with this one. */
  linked: boolean;
  valueOf(cavity: CavityDocument): number;
  /** Where a value stands along the scale, from 0 at its first end to 1 at its last. */
  position(value: number): number;
}

type Scheme = (document: SceneDocument, settings: Settings) => Paint;

const SCHEMES: Record<Settings["cavityColorBy"], Scheme> = {
  group: () => ({ colorOf: (cavity) => cavity.color, scale: null, key: "group" }),
  size: (document, settings) => {
    const range = sizeRange(document, settings);
    const scale = settings.cavityColorScale;
    const spacing = settings.cavitySizeSpacing;
    const position = SPACINGS[spacing](range, radiiOf(document));
    const window = settings.cavityColorRange ?? legibleWindow(scale, settings.background);
    const [from, to] = window;
    return {
      colorOf: (cavity) => scaleColor(scale, from + position(cavity.radius) * (to - from)),
      scale: {
        scale,
        range,
        window,
        automatic: settings.cavityColorRange === null,
        unit: "Å",
        linked: Boolean(document.shownWith?.cavityRadii),
        valueOf: (cavity) => cavity.radius,
        position,
      },
      key: JSON.stringify(["size", scale, spacing, range, window]),
    };
  },
};

const painted = new WeakMap<SceneDocument, { settings: Settings; paint: Paint }>();

/** The scene's paint under these settings, worked out once for as long as neither changes. */
export function cavityPaint(document: SceneDocument, settings: Settings): Paint {
  const held = painted.get(document);
  if (held?.settings === settings) return held.paint;
  const paint = SCHEMES[settings.cavityColorBy](document, settings);
  painted.set(document, { settings, paint });
  return paint;
}

/**
 * How values are spaced along a scale between its ends.
 *
 * `linear` is proportional to the value. `log` gives each ratio the same
 * length, which spreads the small values and gathers the large ones. `rank`
 * gives every distinct value the same step whatever the gap to the next one,
 * so two cavities a few hundredths of an ångström apart are as far apart in
 * colour as any neighbours; a value between two ranks stands proportionally
 * between them.
 */
const SPACINGS: Record<
  Settings["cavitySizeSpacing"],
  (range: SizeRange, values: readonly number[]) => (value: number) => number
> = {
  linear: ([low, high]) => (value) => (high > low ? clamp((value - low) / (high - low)) : 0.5),
  log: ([low, high]) => {
    const [from, to] = [Math.log(Math.max(low, LOG_FLOOR)), Math.log(Math.max(high, LOG_FLOOR))];
    return (value) => (to > from ? clamp((Math.log(Math.max(value, LOG_FLOOR)) - from) / (to - from)) : 0.5);
  },
  rank: ([low, high], values) => {
    const knots = distinct([low, high, ...values.filter((value) => value >= low && value <= high)]);
    return (value) => {
      if (knots.length < 2) return 0.5;
      const at = shown(value);
      if (at <= knots[0]) return 0;
      if (at >= knots[knots.length - 1]) return 1;
      let below = 0;
      while (knots[below + 1] < at) below += 1;
      return (below + (at - knots[below]) / (knots[below + 1] - knots[below])) / (knots.length - 1);
    };
  },
};

/** The smallest radius a log scale reads, so an end pinned at zero stays finite. */
const LOG_FLOOR = 0.01;

/** Radii that read the same in the panel, which shows two decimals, are one rank. */
const shown = (radius: number) => Number(radius.toFixed(2));

const distinct = (values: readonly number[]) => [...new Set(values.map(shown))].sort((a, b) => a - b);

const clamp = (fraction: number) => Math.min(1, Math.max(0, fraction));

const radiiHeld = new WeakMap<SceneDocument, number[]>();

/**
 * Every free radius the scale is read against, in order: the scene's cavities
 * on every frame, and every framework shown with it when Python says there
 * are others.
 *
 * Every cavity counts, the ones the probe holds back included, so moving the
 * probe filters markers without recolouring the rest; and every frame of a
 * followed sequence counts, so a radius is one colour on all of them.
 */
function radiiOf(document: SceneDocument): number[] {
  let radii = radiiHeld.get(document);
  if (!radii) {
    radii = distinct([
      ...(document.shownWith?.cavityRadii ?? []),
      ...document.cavities.map((cavity) => cavity.radius),
      ...(document.frames?.cavityTrack?.frames.flat().map((cavity) => cavity.radius) ?? []),
    ]);
    radiiHeld.set(document, radii);
  }
  return radii;
}

/** The free radii at the scale's two ends: the panel's pinned pair, or the smallest and largest held. */
export function sizeRange(document: SceneDocument, settings: Settings): SizeRange {
  const radii = radiiOf(document);
  return settings.cavitySizeRange ?? (radii.length ? [radii[0], radii[radii.length - 1]] : [0, 0]);
}
