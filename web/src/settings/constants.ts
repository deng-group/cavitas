/** Default cell-edge ink: the `cellColor` setting's default, shared with the renderer without importing zod. */
export const CELL_EDGE_COLOR = "#555b66";

/**
 * The band names the panel offers, and the floor each one lifts shading to.
 *
 * The terminator is the tiring part of a wall of spheres: it is a dark band on every one of hundreds of identical shapes, and it says nothing the silhouette has not already said. `soft` is the default, so it carries the least shade that still rounds a sphere. Read by the imposters and by the small embed (`web/src/embed`).
 */
export const LIGHTING_FLOOR: Record<string, number> = {
  shaded: 0,
  soft: 0.685,
  matte: 0.85,
};

/** The `light` setting's default, degrees right of and above the camera: the headlight the shaders were written against. */
export const DEFAULT_LIGHT: readonly [number, number] = [24, 30];

/** One wheel step of depth fog, and the most haze the wheel or the slider will ask for. See `viewer/fog.ts`. */
export const FOG_STEP = 0.1;
export const FOG_MAX = 10;

/** The playback rates worth a press, in frames a second: a reaction path is read at about one frame a second and a trajectory at three. */
export const RATE_PRESETS = [0.5, 1, 1.5, 3];
