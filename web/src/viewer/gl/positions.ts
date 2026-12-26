import { htmlBoot } from "../../state/html-boot";
import { type DataTexture, type Material, type Object3D, type Texture } from "three";
import { changed, columnOf, floatsOf, floatViews, frameOf, markColumn, markPacked, pendingSite, type Packed, type Packing } from "./packed-textures";
import type { Floats } from "../../types";
import { texture, grow, write, shapeOf, type Presence } from "./position-texture";
export { shapeOf } from "./position-texture";
export type { Presence } from "./position-texture";
import { PACKED_VALUES, type FrameData } from "./packed-positions";

export { exactUnder, type Packed, type Packing } from "./packed-textures";
export type { FrameData } from "./packed-positions";

/**
 * Where every atom is, on the card, as a texture the shaders read themselves.
 *
 * **This is the decision the whole renderer is shaped around.** The obvious
 * layout gives each drawn instance its own `center` attribute, and then a frame
 * costs one attribute write per *instance* — which is per atom per cell, plus
 * two per bond. Putting the positions in a texture and giving each instance a
 * site *index* instead costs one write per **site**, whatever the repeat and
 * however many bonds there are: `sites x 4 x 4` bytes, once, per frame. At ten
 * thousand atoms that is 160 kB against about 290 kB of bond endpoints alone,
 * and it does not grow when the lattice is repeated three by three by three.
 *
 * Two consequences follow, and the second is the one that matters.
 *
 * **A stick needs no endpoints of its own.** It carries the two site indices it
 * joins and samples both, so bond geometry is written once for the sequence and
 * never again — the topology is fixed, which the package already guarantees.
 *
 * **A tween costs nothing.** Two textures are bound at once and the shader does
 * `mix(a, b, phase)` with `phase` a uniform, so an in-between is one uniform
 * write and a draw. There is no CPU blend, no gathered array, no cache of
 * vertex buffers to warm and no second drawing tier — the property that a blend
 * of two frames is the blend of their positions stops being something the
 * renderer has to be inspected to confirm, and becomes the only thing it can do.
 *
 * **A curve costs nothing either.** A sequence played on its curve
 * (`viewer/glide.ts`) binds the frames either side of the gap as well, and the
 * shader weighs the four; the display moves between two data frames for four
 * uniforms, and each frame is uploaded once, when the playhead first needs it.
 *
 * **Which texture a frame is in is not its part in the curve.** A played
 * sequence puts each frame it needs in whichever of the four textures already
 * holds it, and writes only a frame none holds, into one it no longer needs
 * (`playbackFor` in `viewer/playback.ts`); the shader is told each texture's
 * weight. Moving on one data frame is then one upload: the three frames the
 * next gap shares with the last stay where they are. With the textures bound
 * to fixed parts, every one of the four was written again at every data
 * frame, 64 MB at a million sites where 16 would do.
 * Solving the curve on the CPU instead cost a pass over every site and an
 * upload of all of them on every display frame, which at a million sites is
 * most of the frame and a gigabyte a second.
 *
 * The exception is a step with a rigid unit turning in it, where the in-between
 * is a rotation and not a blend at all. That writes solved positions into the
 * leaving texture and draws it with `phase` at zero — still one upload, still
 * no re-mesh. See `viewer/rigid.ts`.
 *
 * **Why RGBA and not RGB.** Three floats per texel is the honest shape and
 * `RGB32F` is a valid sampled format in WebGL2, but three.js removed
 * `RGBFormat` in r137 and the remaining route is three separate red-channel
 * texels per site. That trades a third of the bytes for three texture fetches
 * per vertex, which is the wrong side of the trade at these sizes: 160 kB a
 * frame at ten thousand atoms is 4.8 MB/s at thirty frames a second, and
 * nothing in this design is short of bandwidth.
 *
 * **The fourth channel turned out to have a job.** It carries each site's
 * *presence* — 1 where the frame holds the atom, 0 where it does not — so a
 * loading series that grows a guest at a time can ramp that guest in over the
 * step rather than having it appear. Under the renderer this replaces, an
 * absent atom was restyled to nothing, which cost a re-mesh, could not be done
 * by halves, and is the whole reason arrivals landed rather than faded.
 *
 * **Only `from` is full size from the start on the float path.** A scene at rest reads nothing
 * else, so `before`, `to` and `after` are one texel until a frame is first
 * written into them: at a million sites that is 54 MB the page and the card
 * never hold for a structure that does not move. Packed points frames reserve
 * no full float mirror until a CPU reader explicitly requests one.
 *
 * **A large fetched frame reaches the card a slice a present.** One upload of a
 * million sites is 17.7 MB, more than Chrome's transfer buffer holds, and the
 * page waits on the GPU process while it drains (`frame-composer.md`). So the
 * frame the next gap needs is made a fifth texture's buffer (`stage`), which no
 * shader reads, sent in equal slices over the presents left before the step
 * that needs it (`trickle`), and at the step that texture takes a slot's place
 * (`swapIn`): every material reading the slot is pointed at it (`onSwap`), and
 * the page uploads nothing.
 */

/**
 * The most one present sends of a staged frame, in bytes. A slice is the frame's remaining rows over the presents
 * left before it is needed; this caps it where the presents are too few, and the clock holds the pose until the
 * rest has gone. 9 MiB lets a 1.1 M-site frame of 17.7 MB land in the two presents a gap has at sixty presents a
 * second and thirty frames (`spec/rendering/frame-composer.md`). A page may set `window.__CAVITAS_UPLOAD_SLICE__` (bytes),
 * read once, to measure another.
 */
export const SLICE_BYTES: number = (() => {
  const asked = htmlBoot("__CAVITAS_UPLOAD_SLICE__");
  return typeof asked === "number" && asked > 0 ? asked : 9 * 2 ** 20;
})();

/**
 * Send rows `first` to `first + count` of `texture`'s buffer to the card, as they stand, without the rest: false
 * where nothing was sent (no WebGL context, or another backend draws), and the texture is then uploaded whole if
 * WebGL ever draws it.
 */
export type RowSender = (texture: DataTexture, first: number, count: number) => boolean;



export interface Positions {
  /** The texture a shader samples for the frame it is leaving. */
  readonly from: Texture;
  /** The texture it samples for the frame it is landing on. */
  readonly to: Texture;
  /** The frame before `from` and the frame after `to`, which only a curve reads. */
  readonly before: Texture;
  readonly after: Texture;
  /** `(width, height)`, which a shader needs to turn an index into a texel. */
  readonly shape: readonly [number, number];
  /** How many sites the textures hold. */
  readonly sites: number;
  /**
   * How many times each texture has been written, in the order before, from,
   * to, after, so a reader of the coordinates on the CPU — the brick bounds in
   * `gl/detail.ts` — knows when what it measured has gone stale without being
   * told.
   */
  readonly written: readonly [number, number, number, number];
  /** Coordinates, four floats a site; each index decodes only its own packed frame when read. */
  readonly data: readonly [Float32Array, Float32Array, Float32Array, Float32Array];
  /**
   * Each texture's brick boxes, `tiles × 6`, where its writer knew them — a
   * fetched frame does (`FrameStream.boxes`) — and null where the bricks have
   * to be measured from `data`.
   */
  readonly boxes: readonly (Float32Array | null)[];
  /** The staged frame's brick boxes, where known: a slot's `boxes` after its swap, readable ahead (`boxAhead`). */
  readonly stagedBoxes?: Float32Array | null;
  /**
   * How the four are being combined for the frame about to be drawn: the
   * weights of before, from, to and after. A tween is `(0, 1 - t, t, 0)` and a
   * curve its four Catmull-Rom weights; whoever sets the shader's uniforms says
   * the same thing here, so a reader on the CPU can place a site without a
   * copy of the whole pose.
   */
  readonly weights: Float64Array;
  /** The four textures, before, from, to and after, as `put` and `weights` number them; a swap changes them. */
  readonly textures: readonly [Texture, Texture, Texture, Texture];
  /** Texture `slot`'s four floats a site, made full size if it was not yet, to be written by hand. */
  writable(slot: number): Float32Array;
  /** Write one frame's coordinates into texture `slot` (0 to 3). */
  put(slot: number, coordinates: ArrayLike<number>, offset?: number, present?: Presence, boxes?: Float32Array): void;
  /**
   * Make `data` (four floats a texel, every site present) texture `slot`'s own buffer, as it is: a fetched frame
   * composed off the page's thread is uploaded from the buffer it was composed into. Returns the buffer the texture
   * let go, if it was full size, for the composer to have again.
   */
  adopt(slot: number, data: FrameData, boxes?: Float32Array): FrameData | null;
  /**
   * Make `data` (as `adopt` takes it) the fifth texture's buffer, which no shader reads, to be sent a slice at a time
   * (`trickle`) and swapped into a slot (`swapIn`). Returns the buffer it let go, if any, for the composer to have again.
   */
  stage(data: FrameData, boxes?: Float32Array): FrameData | null;
  /**
   * Send the next slice of the staged frame to the card: its remaining rows over `presents` less one, the presents left
   * before it is needed counting this one (the step's own left free), never more than `SLICE_BYTES`. True once all of it is there.
   */
  trickle(presents?: number): boolean;
  /**
   * The staged frame, all of it sent, takes texture `slot`'s place: every material reading the slot is pointed at it
   * (`onSwap`), and the slot's texture becomes the one staged into next. Returns the buffer let go, as `adopt` does.
   */
  swapIn(slot: number): FrameData | null;
  /** What texture `slot` holds as a frame: its packed frame's buffer, else its floats. */
  frameOf(slot: number): FrameData;
  /** Hear each swap: `from` is the texture leaving its slot, `to` the one taking it. Returns the way to stop. */
  onSwap(listener: (from: Texture, to: Texture) => void): () => void;
  /** Record each texture's weight in the picture about to be drawn. */
  weigh(weights: ArrayLike<number>): void;
  /** Write one frame's coordinates into the `from` texture. */
  hold(coordinates: ArrayLike<number>, offset?: number, present?: Presence, boxes?: Float32Array): void;
  /** Write one frame's coordinates into the `to` texture. */
  reach(coordinates: ArrayLike<number>, offset?: number, present?: Presence, boxes?: Float32Array): void;
  /** Write the frames either side of a curve's gap. */
  flank(slot: "before" | "after", coordinates: ArrayLike<number>, offset?: number, present?: Presence, boxes?: Float32Array): void;
  /** Write a solved pose into the texture sampled when `phase` is zero. */
  solve(coordinates: ArrayLike<number>, present?: Presence, boxes?: Float32Array): void;
  /** Take `column`, three floats a site that nobody writes again, as the `from` texture's frame, read where it is (`markColumn`). */
  stand(column: Floats, boxes?: Float32Array): void;
  /** The column texture `slot` stands from, or null where it has floats or a packed frame of its own. */
  columnOf(slot: number): Floats | null;
  /** Record the tween's phase: `from` and `to` mixed, nothing else. */
  mixAt(phase: number): void;
  /** Record a curve's four weights. */
  curveAt(weights: ArrayLike<number>): void;
  /** Where one site stands under the weights recorded, into `out`. */
  siteAt(site: number, out: Float64Array): Float64Array;
  dispose(): void;
}

/** Point every material under `root` that reads `from` at `to` instead: what a swap (`Positions.onSwap`) asks of a scene. */
export function rebindUnder(root: Object3D, from: Texture, to: Texture): void {
  root.traverse((object) => {
    for (const material of [(object as { material?: Material | Material[] }).material ?? []].flat()) {
      const uniforms = (material as { uniforms?: Record<string, { value: unknown }> }).uniforms;
      for (const name in uniforms) if (uniforms[name].value === from) uniforms[name].value = to;
    }
  });
}


/**
 * The position textures for one sequence, or for a scene that never moves; `send` is how a staged frame reaches the
 * card, and `packing`, for a run composed off the page's thread, lets a staged frame go packed.
 */
export function positionsFor(sites: number, send?: RowSender, packing?: Packing,
  initial?: { data: Float32Array; boxes?: Float32Array } | { column: Floats }): Positions {
  const positions = positionsOver([texture(1), texture(initial || packing?.keepPacked ? 1 : sites), texture(1), texture(1)], sites, send, packing);
  if (initial && "column" in initial) positions.stand(initial.column);
  else if (initial) positions.adopt(1, initial.data, initial.boxes);
  return positions;
}

/**
 * Positions written into four textures made elsewhere, before, from, to and
 * after: a split's page writes its copy of a notebook pane's textures this
 * way, the pane having made them.
 */
/** Floats of the array a texture has while its frame is held some other way (packed, or a scene's own column). */
const EMPTY = 4;

/** The last stage token given (`Positions.stage`): each staged frame's own, read by WebGPU's staged upload. */
let stageSerial = 0;

export function positionsOver(
  made: readonly [DataTexture, DataTexture, DataTexture, DataTexture],
  sites: number,
  send?: RowSender,
  packing?: Packing,
): Positions {
  const slots: DataTexture[] = [...made];
  const dataViews = floatViews(slots);
  let staging = texture(1);
  /** Rows of the staged frame on the card, and whether every slice reached WebGL's copy. */
  let sent = 0;
  let onCard = true;
  let stagedBoxes: Float32Array | null = null;
  const listeners = new Set<(from: Texture, to: Texture) => void>();
  const [width, rows] = shapeOf(sites);
  /** Rows a present may send: of floats, or of a packed frame's eight bytes a texel. */
  const rowsOf = (bytes: number) => Math.max(1, Math.floor(SLICE_BYTES / (width * bytes)));
  let sliceRows = rowsOf(16);
  const key: Packed["key"] = {};
  const scratch = new Float64Array(3);
  const written: [number, number, number, number] = [0, 0, 0, 0];
  const weights = new Float64Array([0, 1, 0, 0]);
  const boxes: (Float32Array | null)[] = [null, null, null, null];
  /** Whether a texture was last written with a presence mask, so its fourth floats are not all one. */
  const present = [false, false, false, false];
  /** A texture's knowledge of a packed frame forgotten: it holds its floats as written. */
  const unpacked = (texture: DataTexture) => markPacked(texture, null, 0, undefined, key);
  const put = (slot: number, coordinates: ArrayLike<number>, offset: number, mask: Presence, known?: Float32Array): void => {
    unpacked(slots[slot]);
    write(slots[slot], sites, coordinates, offset, mask);
    changed(slots[slot]);
    present[slot] = Boolean(mask);
    boxes[slot] = known ?? null;
    written[slot] += 1;
  };
  /** Make `data` `texture`'s buffer; the buffer it let go, if it was full size. */
  const own = (texture: DataTexture, data: Float32Array): Float32Array | null => {
    const before = texture.image.data as Float32Array;
    const full = texture.image.width === width && texture.image.height === rows;
    if (full) texture.image.data = data;
    else {
      texture.image = { data, width, height: rows };
      texture.dispose();
    }
    changed(texture);
    return full && before.length > EMPTY ? before : null;
  };
  /**
   * `texture` at the frame's full size, holding a packed frame: no float mirror is made for it here. Its floats are
   * written only where the page or WebGL wants them (`floatsOf`, which makes the array then), and an array already
   * made is kept, so a texture that once wanted floats does not make them again at each frame. Before 2026-11-29 every
   * packed frame's texture reserved one: 17 MB a texture at M2, five of them, read by nothing while WebGPU draws.
   */
  const shaped = (texture: DataTexture): void => {
    if (texture.image.width === width && texture.image.height === rows) return;
    texture.image = { data: new Float32Array(4), width, height: rows };
    texture.dispose();
  };
  /**
   * Make `data` `texture`'s frame. A packed frame keeps no float mirror unless one was made (`shaped`); packed
   * points shrink any they had. Returns what it let go, a packed frame's buffer before its floats.
   */
  const take = (texture: DataTexture, data: FrameData): FrameData | null => {
    const packedBefore = frameOf(texture);
    if (data instanceof ArrayBuffer) {
      if (packing?.keepPacked) {
        // Points read packing directly; dimensions remain full without a reserved float mirror.
        if (texture.image.width !== width || texture.image.height !== rows || !texture.image.data || texture.image.data.length > 4) {
          texture.image = { data: new Float32Array(4), width, height: rows };
          texture.dispose();
        }
      } else shaped(texture);
      markPacked(texture, data, width * rows, packing, key);
      changed(texture);
      return packedBefore;
    }
    const floatsBefore = own(texture, data);
    unpacked(texture);
    return packedBefore ?? floatsBefore;
  };
  const adopt = (slot: number, data: FrameData, known?: Float32Array): FrameData | null => {
    const letGo = take(slots[slot], data);
    // A packed frame is uploaded whole: its floats are written first if WebGL draws it (`floatsBeforeUpload`).
    if (data instanceof ArrayBuffer) slots[slot].userData.whole = true;
    slots[slot].needsUpdate = true;
    present[slot] = false;
    boxes[slot] = known ?? null;
    written[slot] += 1;
    return letGo;
  };
  return {
    get before() {
      return slots[0];
    },
    get from() {
      return slots[1];
    },
    get to() {
      return slots[2];
    },
    get after() {
      return slots[3];
    },
    get textures() {
      return slots as unknown as Positions["textures"];
    },
    get stagedBoxes() {
      return stagedBoxes;
    },
    adopt,
    stage(data, known) {
      const letGo = take(staging, data);
      // What a staged upload sent under this token stands for this frame alone; any other write drops it (`markPacked`).
      staging.userData.stagedAs = ++stageSerial;
      sliceRows = rowsOf(staging.userData.packed ? PACKED_VALUES * 2 : 16);
      sent = 0;
      onCard = true;
      stagedBoxes = known ?? null;
      return letGo;
    },
    trickle(presents = 1) {
      if (sent >= rows) return true;
      // Over the presents left but the step's own, so the frame is whole a present before its swap and that present
      // carries neither its last slice nor what is made from it ahead (`gpu/cull-blocks.ts` `boxAhead`).
      const count = Math.min(sliceRows, Math.ceil((rows - sent) / Math.max(1, Math.floor(presents) - 1)));
      // Nothing sent (no context of its own, or WebGPU draws): it is uploaded whole when it is drawn, as `adopt`'s is.
      if (!send?.(staging, sent, count)) {
        onCard = false;
        sent = rows;
      } else sent += count;
      return sent >= rows;
    },
    swapIn(slot) {
      if (sent < rows) throw new Error("cavitas: a staged frame swapped in before all of it was sent");
      const leaving = slots[slot];
      slots[slot] = staging;
      staging = leaving;
      // What reached the card only in part is uploaded whole if WebGL draws it; WebGPU mirrors it either way. A
      // packed frame decoded on the card is within half a step of its floats, until an export asks for them.
      const packed = slots[slot].userData.packed as Packed | undefined;
      if (!onCard) {
        slots[slot].needsUpdate = true;
        if (packed) slots[slot].userData.whole = true;
      }
      if (packed) slots[slot].userData.approximate = packed.half;
      // A packed frame's buffer goes back to the composer, the texture keeping its floats for the next one staged.
      const packedLetGo = frameOf(leaving);
      unpacked(leaving);
      if (packing?.keepPacked && (leaving.image.data as Float32Array).length > 4) {
        leaving.image.data = new Float32Array(4);
        leaving.dispose();
      }
      changed(slots[slot]);
      present[slot] = false;
      boxes[slot] = stagedBoxes;
      written[slot] += 1;
      sent = 0;
      for (const listener of listeners) listener(leaving, slots[slot]);
      // Packed buffers return to the composer; the float path keeps its reserved upload storage.
      if (packedLetGo || packing) return packedLetGo;
      // The buffer the leaving texture held goes back to the composer: whatever is staged next replaces it.
      const letGo = leaving.image.width === width && leaving.image.height === rows ? (leaving.image.data as Float32Array) : null;
      if (letGo?.length) leaving.image.data = new Float32Array(0);
      return letGo && letGo.length > EMPTY ? letGo : null;
    },
    frameOf(slot) {
      if (columnOf(slots[slot])) floatsOf(slots[slot]);
      return frameOf(slots[slot]) ?? (slots[slot].image.data as Float32Array);
    },
    onSwap(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    // Each index decodes only that slot, and follows texture swaps without retaining replaced arrays.
    data: dataViews as Positions["data"],
    writable: (slot) => {
      if (columnOf(slots[slot])) floatsOf(slots[slot]);
      unpacked(slots[slot]);
      present[slot] = true;
      return grow(slots[slot], sites);
    },
    put: (slot, coordinates, offset = 0, present, known) => put(slot, coordinates, offset, present, known),
    weigh(next) {
      for (let at = 0; at < 4; at += 1) weights[at] = next[at];
    },
    shape: [width, rows] as const,
    sites,
    written,
    boxes,
    weights,
    hold: (coordinates, offset = 0, present, known) => put(1, coordinates, offset, present, known),
    reach: (coordinates, offset = 0, present, known) => put(2, coordinates, offset, present, known),
    flank: (slot, coordinates, offset = 0, present, known) => put(slot === "before" ? 0 : 3, coordinates, offset, present, known),
    solve(coordinates, present, boxes) {
      // Solved poses are always presented with `phase = 0`, so the shader only
      // reads `from`. Writing `to` as well doubled both the CPU packing pass and
      // the GPU upload for every curved or rigid animation frame, even though
      // none of those bytes could affect a pixel.
      put(1, coordinates, 0, present, boxes);
    },
    stand(column, known) {
      const standing = slots[1];
      unpacked(standing);
      if (standing.image.width !== width || standing.image.height !== rows) standing.dispose();
      standing.image = { data: new Float32Array(EMPTY), width, height: rows };
      markColumn(standing, column);
      standing.needsUpdate = true;
      changed(standing);
      present[1] = false;
      boxes[1] = known ?? null;
      written[1] += 1;
    },
    columnOf: (slot) => columnOf(slots[slot]),
    mixAt(phase) {
      weights[0] = 0;
      weights[1] = 1 - phase;
      weights[2] = phase;
      weights[3] = 0;
    },
    curveAt(next) {
      for (let at = 0; at < 4; at += 1) weights[at] = next[at];
    },
    siteAt(site, out) {
      out[0] = out[1] = out[2] = 0;
      for (let slot = 0; slot < 4; slot += 1) {
        const weight = weights[slot];
        if (weight === 0) continue;
        const packed = pendingSite(slots[slot], site, scratch);
        if (packed) {
          out[0] += weight * packed[0];
          out[1] += weight * packed[1];
          out[2] += weight * packed[2];
          continue;
        }
        const values = slots[slot].image.data as Float32Array;
        out[0] += weight * values[site * 4];
        out[1] += weight * values[site * 4 + 1];
        out[2] += weight * values[site * 4 + 2];
      }
      return out;
    },
    dispose() {
      for (const slot of new Set([...slots, staging])) {
        slot.dispose();
        slot.image.data = new Float32Array(0);
        slot.userData = {};
      }
      boxes.fill(null); stagedBoxes = null;
      listeners.clear();
      key.disposed = true;
    },
  };
}
