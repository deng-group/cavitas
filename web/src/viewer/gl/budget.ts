/**
 * How many quads a frame may cost, learned from the frames the page reaches.
 *
 * **The frame rate is held and the detail gives way.** A machine is not asked
 * what it can do; the gap between one drawn frame and the next says it. A gap
 * over `SLOW` means the last frames cost more than the display allows, and the
 * budget falls to the share of what they spent that would have fitted; a gap
 * at the display's rate while the budget was nearly all spent means there is
 * room, and after `STREAK` of them in a row it grows by `GROWTH`. On a GPU it
 * climbs until the whole scene fits and stays there, which is the picture
 * drawn at rest.
 *
 * The gap is the page's and not this pane's: every pane of a split page shares
 * one display and one rasteriser, so each learns from the same frames and they
 * give way together. Only frames drawn one after another say anything, so a
 * draw after a pause teaches nothing.
 *
 * **A slow frame takes quads away only where quads can have made it slow.**
 * The budget's `floor` is what one display frame holds at the machine's price
 * per quad (`quadPrice`): about seventeen thousand on SwiftShader, most of a
 * million on a GPU. A scene under it is always drawn whole, hand or no hand,
 * because its quads alone fit in a frame: when such a frame is late the cost is
 * fill, and trimming atoms buys nothing.
 *
 * And a single late frame is a hiccup, not a measurement: the budget falls
 * only on the second slow gap in a row.
 *
 * `FLOOR` is the least the floor ever is: a scene of fewer quads than that is
 * never drawn at less than full detail, whatever the machine.
 */

/** The display's frame, in milliseconds. */
const FRAME = 1000 / 60;
/** A gap longer than this is a frame the display had to wait for. */
const SLOW = 22;
/** A gap shorter than this is a frame with room left in it. */
const QUICK = 18;
/** Two draws further apart than this are not one motion. */
const APART = 100;
const GROWTH = 1.08;
/**
 * Quick frames in a row before the budget grows. A rasteriser that queues its
 * work shows a frame's cost a frame or two late, so growing on every quick
 * frame overshoots and has to fall back: the budget would saw about its limit
 * and every fifth frame would be late.
 */
const STREAK = 4;
export const FLOOR = 4_000;
const START = 20_000;
const CEILING = 50_000_000;
/** What a quad costs, in milliseconds, on SwiftShader and on a GPU. */
export const SOFTWARE_QUAD = 1e-3;
export const HARDWARE_QUAD = 2e-5;
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/i;

/** What one quad costs this context, in milliseconds, by what draws it. */
export function quadPrice(gl: WebGLRenderingContext | WebGL2RenderingContext): number {
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? "");
  return SOFTWARE.test(name) ? SOFTWARE_QUAD : HARDWARE_QUAD;
}

/** The same by a WebGPU adapter's name, for a viewer that holds no WebGL context to ask. */
export const adapterPrice = (info: Partial<GPUAdapterInfo> | undefined): number =>
  info?.isFallbackAdapter || SOFTWARE.test([info?.vendor, info?.architecture, info?.device, info?.description].join(" ")) ? SOFTWARE_QUAD : HARDWARE_QUAD;

export interface Budget {
  /** Quads the next frame may spend. */
  readonly quads: number;
  /** Quads a frame always may: a scene under this is drawn whole. */
  readonly floor: number;
  /** A frame was drawn at `at` (ms) that cost `cost` quads, of `whole` for the full scene. */
  drew(at: number, cost: number, whole: number): void;
}

/** `price` is what one quad costs, in milliseconds; see `quadPrice`. */
export function budgetFor(price: number): Budget {
  const floor = Math.max(FLOOR, Math.floor(FRAME / price));
  let quads = START;
  let last = -Infinity;
  let quick = 0;
  let slow = 0;
  return {
    get quads() {
      return quads;
    },
    floor,
    drew(at, cost, whole) {
      const gap = at - last;
      last = at;
      if (gap > APART || gap <= 0) return;
      if (gap > SLOW) {
        quick = 0;
        slow += 1;
        if (slow < 2) return;
        const spent = Math.min(quads, Math.max(cost, FLOOR));
        quads = Math.max(FLOOR, spent * Math.min(0.9, Math.max(0.5, FRAME / gap)));
        return;
      }
      slow = 0;
      if (gap < QUICK && cost >= quads * 0.8 && whole > quads) {
        quick += 1;
        if (quick >= STREAK) {
          quick = 0;
          quads = Math.min(CEILING, quads * GROWTH);
        }
      } else {
        quick = 0;
      }
    },
  };
}
