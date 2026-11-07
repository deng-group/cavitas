import type { RenderStyle } from "../types";
import { LIGHTING_FLOOR } from "./gl/imposters";

/**
 * How hard the light falls across an atom.
 *
 * One directional light and no ambient term reduces every surface to
 * `colour * max(dot(normal, light), 0)`, so a sphere runs from its own full
 * colour at the lit pole to pure black across the terminator, and the far half
 * of it is black on any background. One atom drawn that way reads as a ball.
 * Nine hundred of them, each with its own hard-edged crescent of black, read as
 * a field of high-frequency contrast the eye cannot rest anywhere on — which is
 * the visual stress this setting exists to take out.
 *
 * The lighting is rewritten rather than the light moved, because moving the
 * light only moves the crescent. See `design-rendering.md` for what each of the
 * three settings is for, and why the softest of them is still not flat.
 *
 * **This used to be a shader rewrite and is now a number.** Under the renderer
 * this replaces the lighting lived inside a library, spelled identically in
 * five of its shaders, and the only way to reach it was to wrap the renderer's
 * `buildProgram` on its prototype and substitute the expression on its way to
 * the compiler — then walk the whole scene marking every material as needing to
 * be built again. The imposters compute their own lighting from a floor
 * uniform, so a change of style is one write per material and nothing is
 * recompiled at all.
 *
 * What the floor means is unchanged, and is the half-Lambert wrap it always
 * was: the light is spread over the whole sphere rather than clipped away at
 * the terminator, and the floor decides the darkest an atom may go — a stated
 * fraction of its own colour rather than black. `shaded` keeps a floor of zero,
 * which is the raw Lambert term, so a figure made before this setting existed
 * still reproduces the formula it was drawn with.
 */
/**
 * The light's direction in camera space from `light = [right, up]` degrees:
 * x to the right, y up, z towards the eye. `[24, 30]` is the headlight the
 * shaders were written against, `[0.35, 0.5, 0.79]`.
 */
export function lightDirectionFor([right, up]: readonly [number, number]): [number, number, number] {
  const across = (right * Math.PI) / 180;
  const rise = (up * Math.PI) / 180;
  return [Math.cos(rise) * Math.sin(across), Math.sin(rise), Math.cos(rise) * Math.cos(across)];
}

export function lightFloorFor(style: RenderStyle): number {
  return LIGHTING_FLOOR[style] ?? 0;
}
