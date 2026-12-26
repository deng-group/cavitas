/** Colour arithmetic shared with `cavitas.studio.labels` and `cavitas.studio.legend`. */

const LIGHT_INK = "#ffffff";
const DARK_INK = "#20242a";
const CHROME_LIGHT = "#f5f5f7";
const CHROME_DARK = "#101012";

type Levels = [number, number, number];

export interface AdaptiveChrome {
  appearance: "light" | "dark";
  surface: string;
  variables: Record<`--${string}`, string>;
}

export function channels(color: string): Levels | null {
  let value = color.replace("#", "");
  if (value.length === 3) value = [...value].map((digit) => digit + digit).join("");
  if (value.length !== 6 || !/^[0-9a-f]{6}$/i.test(value)) return null;
  return [0, 2, 4].map((start) => parseInt(value.slice(start, start + 2), 16)) as [
    number,
    number,
    number,
  ];
}

function hex(levels: readonly number[]): string {
  return (
    "#" +
    levels
      .map((level) => Math.min(255, Math.max(0, Math.round(level))).toString(16).padStart(2, "0"))
      .join("")
  );
}

/**
 * The grey a colour weighs the same as, by the luminance the eye reads.
 *
 * These are the sRGB coefficients, the same ones `relativeLuminance` below is
 * built from, used here on the encoded channels rather than the linear ones.
 * That is the cheaper and the more useful of the two for this: it is the
 * standard desaturation, and it keeps the ordering of the palette — a colour
 * that looked lighter than another still does once the chroma is off it.
 */
function greyOf(levels: readonly number[]): number {
  return 0.2126 * levels[0] + 0.7152 * levels[1] + 0.0722 * levels[2];
}

/**
 * A colour drawn back towards its own grey, keeping `strength` of its chroma.
 *
 * The Jmol palette is published at full saturation — oxygen is `#FF0D0D`, the
 * most red a screen can make — because it was drawn to name elements, not to be
 * looked at for an hour. A wall of fully saturated colour is tiring however
 * gently it is lit, and no change to the lighting can help: lighting scales a
 * colour and saturation is what the colour *is*.
 *
 * At 1 nothing is touched and the palette is exactly as published, which is why
 * that is the default. Below it the hues stay where they are and only their
 * chroma comes off, so oxygen is still the red one and carbon still the grey
 * one — the palette keeps meaning what it means, and stops shouting it.
 */
export function muted(color: string, strength: number): string {
  if (strength >= 1) return color;
  const levels = channels(color);
  if (!levels) return color;
  const grey = greyOf(levels);
  return hex(levels.map((level) => grey + strength * (level - grey)));
}

/**
 * A marker colour taken up to a light, vivid version of itself.
 *
 * The cavity palette is fitted dark, because it was drawn to be read at a
 * quarter of its strength over white. A solid marker paints over the structure
 * instead, and a dark colour there is a hole in the picture: it hides what it
 * was drawn to point at. This keeps the hue exactly and moves lightness and
 * chroma up to a floor, so a cavity is still the colour it is in the list and
 * the legend, and reads as a wash of light rather than as a lid.
 */
export function vivid(color: string, lightness = 0.72, chroma = 0.6): string {
  const levels = channels(color);
  if (!levels) return color;
  const [red, green, blue] = levels.map((level) => level / 255);
  const top = Math.max(red, green, blue);
  const bottom = Math.min(red, green, blue);
  const light = (top + bottom) / 2;
  const span = top - bottom;
  const saturation = span === 0 ? 0 : span / (1 - Math.abs(2 * light - 1));
  const hue =
    span === 0
      ? 0
      : top === red
        ? ((green - blue) / span + (green < blue ? 6 : 0)) / 6
        : top === green
          ? ((blue - red) / span + 2) / 6
          : ((red - green) / span + 4) / 6;
  return hslHex(hue, Math.max(saturation, chroma), Math.max(light, lightness));
}

function hslHex(hue: number, saturation: number, light: number): string {
  const chroma = (1 - Math.abs(2 * light - 1)) * saturation;
  const shifted = (offset: number): number => {
    const at = (hue * 6 + offset) % 6;
    return light - chroma / 2 + chroma * Math.max(0, Math.min(1, Math.min(at, 4 - at), 1));
  };
  return hex([shifted(2), shifted(0), shifted(4)].map((level) => level * 255));
}

/** The colour a marker of `color` at `opacity` actually shows over `background`. */
export function markerTint(color: string, opacity: number, background: string): string {
  const foreground = channels(color);
  const backdrop = channels(background);
  if (!foreground || !backdrop) return color;
  return hex(foreground.map((level, axis) => opacity * level + (1 - opacity) * backdrop[axis]));
}

function relativeLuminance(levels: Levels): number {
  const linear = levels.map((level) => {
    const channel = level / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrast(first: Levels, second: Levels): number {
  const [darker, lighter] = [relativeLuminance(first), relativeLuminance(second)].sort(
    (left, right) => left - right,
  );
  return (lighter + 0.05) / (darker + 0.05);
}

/** WCAG contrast between two hexadecimal colours. Invalid input has no contrast. */
export function contrastRatio(first: string, second: string): number {
  const left = channels(first);
  const right = channels(second);
  return left && right ? contrast(left, right) : 1;
}

function between(from: readonly number[], to: readonly number[], amount: number): Levels {
  return from.map((level, axis) => level + amount * (to[axis] - level)) as Levels;
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const at = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return at * at * (3 - 2 * at);
}

function composite(foreground: Levels, alpha: number, background: Levels): Levels {
  return foreground.map(
    (level, axis) => alpha * level + (1 - alpha) * background[axis],
  ) as Levels;
}

function cssRgb(levels: Levels, alpha: number): string {
  const [red, green, blue] = levels.map((level) => Math.round(level));
  return `rgb(${red} ${green} ${blue} / ${Number(alpha.toFixed(3))})`;
}

/** The least emphatic step toward `ink` that still reaches `target` contrast. */
function contrasted(surface: Levels, ink: Levels, target: number): string {
  let low = 0;
  let high = 1;
  for (let pass = 0; pass < 16; pass += 1) {
    const amount = (low + high) / 2;
    if (contrast(surface, between(surface, ink, amount)) >= target) high = amount;
    else low = amount;
  }
  return hex(between(surface, ink, high));
}

/**
 * The chrome palette implied by a canvas colour.
 *
 * The material itself moves continuously from pale glass to charcoal glass.
 * Its hue stays neutral: colour reaches the pane through backdrop blur, so a
 * red atom remains chemistry rather than turning the controls red as well.
 * Foreground polarity is deliberately discrete. Passing text through grey on
 * its way from black to white would create a band in which neither reads.
 */
export function adaptiveChrome(background: string): AdaptiveChrome {
  const backdrop = channels(background) ?? channels("#ffffff")!;
  const perceptualLight = Math.sqrt(relativeLuminance(backdrop));
  const darkness = 1 - smoothstep(0.25, 0.8, perceptualLight);

  const glassTint = between([255, 255, 255], [32, 32, 34], darkness);
  const panelTint = between([255, 255, 255], [18, 18, 20], darkness);
  const glassAlpha = 0.74 + darkness * (0.62 - 0.74);
  const panelAlpha = 0.62 + darkness * (0.64 - 0.62);
  const surfaceLevels = composite(panelTint, panelAlpha, backdrop);
  const light = channels(CHROME_LIGHT)!;
  const dark = channels(CHROME_DARK)!;
  const appearance =
    contrast(surfaceLevels, light) >= contrast(surfaceLevels, dark) ? "dark" : "light";
  const inkLevels = appearance === "dark" ? light : dark;
  const ink = hex(inkLevels);
  const surface = hex(surfaceLevels);
  const raised = hex(
    between(surfaceLevels, channels("#ffffff")!, appearance === "dark" ? 0.12 : 0.72),
  );
  const ash = hex(between(surfaceLevels, inkLevels, appearance === "dark" ? 0.12 : 0.06));
  const sunken = hex(between(surfaceLevels, inkLevels, appearance === "dark" ? 0.07 : 0.06));
  const dangerBase = channels("#d94941")!;
  // Keep the verdict red while moving only its lightness far enough to read.
  let dangerLevels = dangerBase;
  if (contrast(surfaceLevels, dangerLevels) < 4.6) {
    let low = 0;
    let high = 1;
    for (let pass = 0; pass < 16; pass += 1) {
      const amount = (low + high) / 2;
      const candidate = between(dangerBase, inkLevels, amount);
      if (contrast(surfaceLevels, candidate) >= 4.6) high = amount;
      else low = amount;
    }
    dangerLevels = between(dangerBase, inkLevels, high);
  }

  const inkAlpha = (alpha: number) => cssRgb(inkLevels, alpha);
  return {
    appearance,
    surface,
    variables: {
      "--color-surface": surface,
      "--color-raised": raised,
      "--color-ash": ash,
      "--color-sunken": sunken,
      "--color-whisper": inkAlpha(appearance === "dark" ? 0.08 : 0.04),
      "--color-line": inkAlpha(appearance === "dark" ? 0.16 : 0.12),
      "--color-line-soft": inkAlpha(appearance === "dark" ? 0.1 : 0.07),
      "--color-line-strong": inkAlpha(appearance === "dark" ? 0.3 : 0.24),
      "--color-ink": ink,
      "--color-ink-muted": contrasted(surfaceLevels, inkLevels, 5.6),
      "--color-ink-faint": contrasted(surfaceLevels, inkLevels, 4.6),
      "--color-ink-strong": ink,
      "--color-ink-strong-hover": appearance === "dark" ? "#ffffff" : "#282828",
      "--color-focus": ink,
      "--color-icon": appearance === "dark" ? ink : "#1d1d1f",
      "--color-danger": hex(dangerLevels),
      "--glass-fill": cssRgb(glassTint, glassAlpha),
      "--glass-edge": inkAlpha(appearance === "dark" ? 0.2 : 0.09),
      "--glass-lift":
        appearance === "dark"
          ? "rgb(0 0 0 / 0.18) 0 4px 8px 0, rgb(0 0 0 / 0.28) 0 18px 52px -12px"
          : "rgb(0 0 0 / 0.02) 0 4px 6px 0, rgb(0 0 0 / 0.05) 0 0 2px 0, rgb(0 0 0 / 0.06) 0 16px 48px -12px",
      "--panel-fill": cssRgb(panelTint, panelAlpha),
      "--control-shadow":
        appearance === "dark" ? "rgb(0 0 0 / 0.34) 0 1px 2px" : "rgb(0 0 0 / 0.14) 0 1px 2px",
    },
  };
}

/**
 * How far a contour is carried from the background towards its readable ink.
 *
 * Not all the way, and that is the point. A contour's job is to say where one
 * sphere ends and the next begins, which needs it to differ from the background
 * and does not need it to be the furthest thing from it. Taken to the end it is
 * pure black on a white page and pure white on a dark one, and the second of
 * those is the failure the outline is drawn carefully to avoid: a light contour
 * flanking an edge is the strongest case of simultaneous contrast there is, and
 * a lattice has hundreds of edges to fire it on at once. Just over half way is
 * enough to read as a line and short enough not to glare.
 */
const CONTOUR_SHADE = 0.55;

/**
 * The colour a contour drawn over `background` should be.
 *
 * It follows the background rather than being fixed, because a fixed dark
 * contour is invisible on a dark scene — the setting would silently do nothing
 * — and a fixed light one is invisible on the default white page. Which
 * direction to go is `readableInk`'s question, already answered; this only
 * decides how far.
 */
export function contourColor(background: string): string {
  const backdrop = channels(background);
  const ink = channels(readableInk(background));
  if (!backdrop || !ink) return DARK_INK;
  return hex(backdrop.map((level, axis) => level + CONTOUR_SHADE * (ink[axis] - level)));
}

/** Whichever of white or near-black reads better on `color`. */
export function readableInk(color: string): string {
  const levels = channels(color);
  if (!levels) return LIGHT_INK;
  const light = channels(LIGHT_INK)!;
  const dark = channels(DARK_INK)!;
  return contrast(levels, light) >= contrast(levels, dark) ? LIGHT_INK : DARK_INK;
}

/** `color` carried `amount` of the way towards `toward`. */
export function mix(color: string, toward: string, amount: number): string {
  const from = channels(color);
  const to = channels(toward);
  if (!from || !to) return color;
  return hex(from.map((level, axis) => level + amount * (to[axis] - level)));
}

/** What a tag that is not being drawn is filled with, dark enough to carry white. */
export const TAG_ABSENT = "#767676";

const soft = (property: string, share: number, into: string) => `color-mix(in srgb, var(${property}) ${share}%, ${into})`;

/**
 * The chrome's variables as they are written on a viewer: each token a host may set through one of its five properties
 * (`--cavitas-ink`, `--cavitas-panel`, `--cavitas-line`, `--cavitas-font`, `--cavitas-radius`) reads that property
 * first and falls back to the value worked out from the background. A token softer than its property is mixed from it
 * in a variable of its own, which holds nothing while the property is unset, so the fallback stands there too.
 */
export function hostedChrome({ variables, appearance }: AdaptiveChrome): Record<string, string> {
  const derived: Record<string, string> = variables;
  const written: Record<string, string> = { ...variables };
  const over = (token: string, property: string, share?: number, into = "transparent") => {
    let source = property;
    if (share !== undefined) {
      source = token.replace(/^--(color-)?/, "--host-");
      written[source] = soft(property, share, into);
    }
    written[token] = `var(${source}, ${derived[token]})`;
  };
  for (const token of ["--color-ink", "--color-ink-strong", "--color-ink-strong-hover", "--color-focus"]) over(token, "--cavitas-ink");
  over("--color-ink-muted", "--cavitas-ink", 78);
  over("--color-ink-faint", "--cavitas-ink", 68);
  for (const token of ["--color-surface", "--panel-fill", "--glass-fill"]) over(token, "--cavitas-panel");
  over("--color-raised", "--cavitas-panel", appearance === "dark" ? 88 : 28, "#ffffff");
  over("--color-ash", "--cavitas-panel", appearance === "dark" ? 88 : 94, "var(--color-ink)");
  over("--color-sunken", "--cavitas-panel", appearance === "dark" ? 93 : 94, "var(--color-ink)");
  over("--color-line", "--cavitas-line");
  over("--color-line-soft", "--cavitas-line", 60);
  for (const token of ["--color-line-strong", "--glass-edge"]) over(token, "--cavitas-line");
  for (const [size, px] of Object.entries({ xl: 24, lg: 12, md: 8, sm: 6, xs: 4 })) written[`--radius-${size}`] = `calc(var(--cavitas-radius, 24px) * ${px / 24})`;
  return written;
}

/**
 * The colour a mark or a region is drawn in: a colour given or picked by hand goes through the scene's one Colour control,
 * as the atoms' do, or a greyed scene would keep its marks in full colour.
 */
export const drawnColor = (color: string, { saturation }: { saturation: number }): string => muted(color, saturation);
