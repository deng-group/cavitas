/**
 * The frame's and every drawn group's uniforms (`Frame` and `Group` in `gpu/shader-common.ts`), staged on the page and
 * written once an encoding. A group the shared positions stage blends for reads the blend as a still frame (`curved`
 * and `phase` 0); an engine group's shapes are computed by its draws (flag 2) from the row store's rows (flag 16).
 */
import { Matrix4 } from "three";
import { htmlBoot } from "../../state/html-boot";
import type { DrawerContext, FrameView, Item, Uniforms } from "./drawer-context";
import { ENGINE_ROWS_FLAG } from "./row-store-wgsl";
import { LISTED_RECORDS_FLAG } from "./listed-shapes-wgsl";
import { SEE_THROUGH_GROUP_FLAG, SEE_THROUGH_PASS_FLAG } from "./atom-looks-wgsl";
import { overhangs } from "./tile-viewport";
import { FRAME_BYTES, GROUP_BYTES, GROUP_SIZE } from "./shaders";

/** `window.__CAVITAS_FAR_POINTS__ = true`, read once at boot, keeps a far copy's atom a moving frame leaves out as one pixel of its colour (Group.flags bit 8). */
const FAR_POINTS = htmlBoot("__CAVITAS_FAR_POINTS__") === true;

/** The words of `Frame`: the camera, the canvas, the tile, the far copies' inverse lattice, the share, the samples a pixel and whether a tile hangs. */
function frameWords(frame: Float32Array, view: FrameView, samples: number, hung: boolean): void {
  frame.fill(0);
  frame.set(view.projection.elements, 0);
  frame.set([2 / view.width, 2 / view.height, view.width, view.height], 16);
  frame.set(view.tile ? [view.tile.left, view.tile.top, view.tile.width, view.tile.height] : [0, 0, view.width, view.height], 20);
  // Frame.farInverse, column by column (the inverse of the matrix whose columns are the lattice vectors), and share.
  const L = view.farLattice;
  if (L) {
    const [a, b, c] = L;
    const det = a[0] * (b[1] * c[2] - b[2] * c[1]) - b[0] * (a[1] * c[2] - a[2] * c[1]) + c[0] * (a[1] * b[2] - a[2] * b[1]);
    if (det !== 0) {
      const cross = (u: readonly number[], v: readonly number[]) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      // Rows of the inverse are (b x c, c x a, a x b) / det; a column j of it holds those rows' j-th entries.
      const rows = [cross(b, c), cross(c, a), cross(a, b)];
      for (let column = 0; column < 3; column += 1) frame.set([rows[0][column] / det, rows[1][column] / det, rows[2][column] / det], 24 + 4 * column);
    }
  }
  frame[36] = view.share ?? 1;
  frame[37] = samples;
  frame[38] = hung ? 1 : 0;
}

export function drawerUniforms(ctx: DrawerContext) {
  /** The frame's and the groups' uniforms staged on the page, made again only when more groups are drawn. */
  const frame = new Float32Array(FRAME_BYTES / 4);
  let groups = new ArrayBuffer(GROUP_BYTES);
  const eye = new Matrix4();

  /** Group `at`'s material words: its matrices, opacity, fog, light, sizes, weights; a blended group's read as a still frame. */
  const materialWords = (item: Item, at: number, view: FrameView): void => {
    const u = item.material.uniforms as Uniforms;
    const { value, vector } = ctx;
    const blended = ctx.positionsStage.blendedOf(item) !== null;
    const floats = new Float32Array(groups, at * GROUP_BYTES, GROUP_SIZE / 4);
    floats.set(item.modelView.elements, 0);
    floats.set([
      value(u, "groupOpacity", 1), value(u, "groupVeil"), value(u, "fogLevel"), value(u, "lightFloor"),
      value(u, "stickRadius"), (item.kind === "atoms" || item.kind === "coverage" ? value(u, "hideAtomBelow") : value(u, "hideStickBelow")) * (view.share ?? 1), 0, value(u, "trim"),
      ...vector(u, "tint", 3), value(u, "tinted"),
      value(u, "profile"), value(u, "backFace"), value(u, "grow"), value(u, "siteRadius"),
      value(u, "easedPresence"), value(u, "useSites", 1), value(u, "fogNear"), value(u, "fogFar", 1),
      ...vector(u, "weights", 4),
      ...vector(u, "lightDirection", 3), blended ? 0 : value(u, "phase"),
      ...vector(u, "fogColor", 3), blended ? 0 : value(u, "curved"),
    ], 16);
    eye.copy(item.modelView).invert();
    floats.set([eye.elements[12], eye.elements[13], eye.elements[14], value(u, "alphaTest"), ...vector(u, "texel", 2), ...vector(u, "screen", 2),
      item.material.userData.inFront ? 1 : 0], 48);
    floats[58] = item.material.uniforms.partsDepth ? 1 : 0;
  };

  /** Group `at`'s words of how it is drawn: packing, listed, splat ids, flags and compact copies. */
  const drawWords = (item: Item, at: number, listed: boolean, splatBase: number | undefined, owner: number | undefined): void => {
    const words = new Uint32Array(groups, at * GROUP_BYTES, GROUP_SIZE / 4);
    // Group.packing, the word after inFront.
    words[57] = item.geometry ? ctx.packingOf(item.geometry, item.kind, ctx.value(item.material.uniforms as Uniforms, "useSites", 1) >= 0.5) : 0;
    words[22] = listed ? 1 : 0;
    // Group.splatBelow, splatBase and splatEnd: the rows' ids in the splat pass run from base + 1 to end.
    new Float32Array(groups, at * GROUP_BYTES, GROUP_SIZE / 4)[59] = splatBase === undefined ? 0 : ctx.splatPixels;
    words.set(splatBase === undefined ? [owner ?? 0, 0] : [splatBase, splatBase + item.count], 60);
    // Group.flags: far copies drawn lighter (1), shapes computed by the draw (2), markers (4), far points (8), the row store's rows (16),
    // listed draws reading their rows' records (32, gpu/listed-shapes.ts), the pass of what a layer's values let light through
    // (64) and a group see-through itself (128, gpu/atom-looks-wgsl.ts).
    words[62] = (item.farLod ? 1 : 0) | (ctx.computes(item) || owner !== undefined ? 2 : 0) | (item.marker ? 4 : 0) |
      (FAR_POINTS && item.kind === "atoms" && item.farLod && !item.marker && ctx.value(item.material.uniforms as Uniforms, "backFace") < 0.5 ? 8 : 0) |
      (ctx.isEngine(item) ? ENGINE_ROWS_FLAG : 0) | (listed && ctx.listedShapes.qualifies(item) ? LISTED_RECORDS_FLAG : 0) |
      (ctx.looks.seeThrough(item) ? SEE_THROUGH_PASS_FLAG : 0) | (ctx.value(item.material.uniforms as Uniforms, "seeThroughGroup") > 0.5 ? SEE_THROUGH_GROUP_FLAG : 0);
    // Group.copies: a repeat's atom rows kept compact, read back by atomTexel.
    words[63] = item.kind === "atoms" || item.kind === "arrows" || item.kind === "coverage" ? ctx.copiesIn(item.rows) : 0;
  };

  /**
   * The frame's camera and canvas, and each item's own uniforms at `GROUP_BYTES` apart, `listed` set for culled and
   * one-layer items and those drawn from their near rows alone. `owners` numbers the items of a number pass
   * (`gpu/number-pass.ts`) in `Group.splatBase`, which computes every shape in the draw.
   */
  const writeUniforms = (items: readonly Item[], view: FrameView, whole: boolean, splatted: ReadonlyMap<Item, number>, nearOnly?: ReadonlyMap<Item, unknown>,
    owners?: ReadonlyMap<Item, number>): void => {
    frameWords(frame, view, ctx.samples, overhangs(ctx, items, view));
    ctx.device.queue.writeBuffer(ctx.frameBuffer, 0, frame);
    const bytes = Math.max(1, items.length) * GROUP_BYTES;
    if (ctx.groupBuffer.size < bytes) {
      ctx.groupBuffer.destroy();
      ctx.groupBuffer = ctx.blank(bytes, ctx.U.UNIFORM | ctx.U.COPY_DST);
    }
    if (groups.byteLength < bytes) groups = new ArrayBuffer(bytes);
    else new Uint8Array(groups).fill(0);
    items.forEach((item, at) => {
      materialWords(item, at, view);
      drawWords(item, at, ((item.culled || item.layered) && !whole) || Boolean(nearOnly?.has(item)) || ctx.looks.orderOf(item) !== null, splatted.get(item), owners?.get(item));
    });
    ctx.device.queue.writeBuffer(ctx.groupBuffer, 0, groups, 0, bytes);
  };

  return { writeUniforms: { enumerable: true, get: () => writeUniforms } };
}
