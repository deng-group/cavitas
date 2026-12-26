import { channels, contrastRatio } from "../lib/color";

/**
 * Named continuous colour maps for scalar values.
 *
 * Seventeen evenly spaced stops of matplotlib's own tables, so a marker here and
 * a figure drawn from the same values in matplotlib agree colour for colour.
 * Viridis is perceptually uniform and reads in the same order for every kind of
 * colour vision; turbo spends more distinct hues on the same range, which is
 * what separates two radii a few tenths of an ångström apart. Plasma is as
 * uniform as viridis but stays saturated from deep blue through magenta to
 * orange, so a translucent fill over white keeps its hue instead of washing to
 * grey-green, and its two ends are clearly different colours.
 */
export const SIZE_SCALES = {
  viridis: [
    "#440154", "#48186a", "#472d7b", "#424086", "#3b528b", "#33638d", "#2c728e", "#26828e",
    "#21918c", "#1fa088", "#28ae80", "#3fbc73", "#5ec962", "#84d44b", "#addc30", "#d8e219",
    "#fde725",
  ],
  plasma: [
    "#0d0887", "#310597", "#4c02a1", "#6600a7", "#7e03a8", "#9511a1", "#aa2395", "#bc3587",
    "#cc4778", "#da5a6a", "#e66c5c", "#f0804e", "#f89540", "#fdac33", "#fdc527", "#f8df25",
    "#f0f921",
  ],
  turbo: [
    "#30123b", "#4040a2", "#466be3", "#4294ff", "#28bceb", "#18ddc2", "#32f298", "#6dfe62",
    "#a4fc3c", "#cdec34", "#eecf3a", "#fdac34", "#fb7e21", "#eb500e", "#d02f05", "#a91601",
    "#7a0403",
  ],
} as const;

export type SizeScale = keyof typeof SIZE_SCALES;
/** A named map, or colours evenly spaced from one end to the other. */
export type ColorScale = SizeScale | readonly string[];

/** The smallest and largest values a scale spans. */
export type SizeRange = readonly [number, number];

/** The part of a scale in use, as fractions of it from its first end to its last. */
export type ColorWindow = readonly [number, number];

/** WCAG 2.1's floor for the contrast of a graphic against what surrounds it (1.4.11). */
const GRAPHIC_CONTRAST = 3;

/** The most of a scale either end gives up, so at least half of it is always drawn. */
const MOST_TRIMMED = 0.25;

/**
 * The part of a scale that stands out from the background, as the viewer opens it.
 *
 * Each end is trimmed inward until its colour clears 3:1 against the
 * background, and by no more than a quarter of the scale: viridis loses its
 * pale yellow over white and its near-black purple over a dark scene, and
 * turbo loses its dark ends over a dark scene. Only the ends can be trimmed,
 * so turbo's light middle stays on a white scene; it is the one place where
 * the gradient reads better than the rainbow.
 */
export function legibleWindow(scale: SizeScale, background: string): ColorWindow {
  if (!channels(background)) return [0, 1];
  const stands = (fraction: number) => contrastRatio(scaleColor(scale, fraction), background) >= GRAPHIC_CONTRAST;
  let from = 0;
  while (from < MOST_TRIMMED && !stands(from)) from = Math.round(100 * from + 1) / 100;
  let to = 1;
  while (to > 1 - MOST_TRIMMED && !stands(to)) to = Math.round(100 * to - 1) / 100;
  return [from, to];
}

/** The colour `fraction` of the way along a scale, clamped to its ends. */
export function scaleColor(scale: ColorScale, fraction: number): string {
  const stops = typeof scale === "string" ? SIZE_SCALES[scale] : scale;
  const along = Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0)) * (stops.length - 1);
  const below = Math.min(stops.length - 2, Math.floor(along));
  const [low, high] = [channels(stops[below])!, channels(stops[below + 1])!];
  const mix = along - below;
  return (
    "#" +
    low.map((level, index) => Math.round(level + mix * (high[index] - level)).toString(16).padStart(2, "0")).join("")
  );
}

/** The part of a scale in `window` as a CSS gradient running left to right, for a colour bar. */
export function scaleGradient(scale: SizeScale, [from, to]: ColorWindow): string {
  const samples = Array.from({ length: 17 }, (_, index) => index / 16);
  return `linear-gradient(to right, ${samples.map((at) => `${scaleColor(scale, from + at * (to - from))} ${100 * at}%`).join(", ")})`;
}

export const SPACINGS: Record<
  "linear" | "log" | "rank",
  (range: SizeRange, values: readonly number[], normalize?: (value: number) => number, logFloor?: number) => (value: number) => number
> = {
  linear: ([low, high]) => (value) => (high > low ? clamp((value - low) / (high - low)) : 0.5),
  log: ([low, high], _values, _normalize, floor = Number.MIN_VALUE) => {
    const [from, to] = [Math.log(Math.max(low, floor)), Math.log(Math.max(high, floor))];
    return (value) => (to > from ? clamp((Math.log(Math.max(value, floor)) - from) / (to - from)) : 0.5);
  },
  rank: ([low, high], values, normalize = value => value) => {
    const knots = [...new Set([low, high, ...values.filter((value) => value >= low && value <= high)].map(normalize))].sort((a, b) => a - b);
    return (value) => {
      if (knots.length < 2) return 0.5;
      const at = normalize(value);
      if (at <= knots[0]) return 0;
      if (at >= knots[knots.length - 1]) return 1;
      let below = 0;
      while (knots[below + 1] < at) below += 1;
      return (below + (at - knots[below]) / (knots[below + 1] - knots[below])) / (knots.length - 1);
    };
  },
};

const clamp = (fraction: number) => Math.min(1, Math.max(0, fraction));
