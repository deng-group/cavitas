/**
 * A played run's frames on the card for the points path (`spec/rendering/webgpu.md`, "The points path", played runs).
 *
 * The run plays as any streamed run does (`viewer/playback.ts`, `frame-composer.md`): the composer packs each frame in
 * a worker at eight bytes a site (`gl/packed-positions.ts`), the clock and its deadlines decide which four frames the
 * picture weighs and how (a tween's two, a curve's four with their Catmull-Rom weights), and the scene's material
 * holds those frames' position textures and weights as every material does. This keeps those frames on the card as
 * they were packed, in a ring of four, each frame sent once when a picture first reads it; the points' shaders decode
 * a point from the frames by their weights (`placeOf` in `points/wgsl.ts`). Nothing here holds a frame's floats: the
 * card has at most four packed frames, `4 × (6 B a site + 32 B a tile)`, about 245 MB at 10.1 M sites.
 */
import type { ShaderMaterial, Texture } from "three";
import type { Packed } from "../gl/packed-textures";

const SLOTS = ["positionsBefore", "positionsFrom", "positionsTo", "positionsAfter"] as const;
/** Words a frame's integers and its tiles each start on: 256 bytes, a binding offset's alignment. */
const ALIGN = 64;
const aligned = (words: number): number => Math.ceil(words / ALIGN) * ALIGN;

/** What a frame's `Points` uniforms say of a played run. */
export interface Weighed {
  /** Whether any frame is read; false draws the points where the card's own positions are (a still, or frames not here). */
  readonly moving: boolean;
  readonly weights: readonly [number, number, number, number];
  /** Where each frame's integers and tiles start in the ring, in u32 words. */
  readonly frameAt: readonly [number, number, number, number];
  readonly tilesAt: readonly [number, number, number, number];
  /** Why the frames read are not drawn, where they are not: a frame not packed. */
  readonly waiting: string | null;
}

export interface FrameRing {
  /** The frames `material` reads, put in the ring where they are not, and how the picture weighs them. */
  weigh(material: ShaderMaterial): Weighed;
  /** The ring, or a small empty buffer before any frame is sent. */
  readonly buffer: GPUBuffer;
  /** Bytes the ring holds; frames sent since the ring was made. */
  readonly bytes: number;
  readonly sent: number;
  destroy(): void;
}

/** The weights of the four position textures as `gl/imposters.ts` SAMPLE weighs them. */
export function weightsOf(material: ShaderMaterial): [number, number, number, number] {
  const u = material.uniforms;
  if ((u.curved?.value as number | undefined ?? 0) > 0.5) {
    const w = u.weights.value as { x: number; y: number; z: number; w: number };
    return [w.x, w.y, w.z, w.w];
  }
  const phase = (u.phase?.value as number | undefined) ?? 0;
  return [0, 1 - phase, phase, 0];
}

/** A texture's contents as they stand: a swap or a slice moves `userData.written` without its version. */
const contentOf = (texture: Texture): string => `${texture.uuid}:${texture.version}:${(texture.userData.written as number | undefined) ?? 0}`;

export function frameRing(device: GPUDevice): FrameRing {
  const U = GPUBufferUsage;
  const empty = device.createBuffer({ size: 16, usage: U.STORAGE });
  let ring: GPUBuffer | null = null;
  let slotWords = 0;
  let integerWords = 0;
  const held: (string | null)[] = [null, null, null, null];
  let sent = 0;
  const still: Weighed = { moving: false, weights: [0, 1, 0, 0], frameAt: [0, 0, 0, 0], tilesAt: [0, 0, 0, 0], waiting: null };
  return {
    get buffer() {
      return ring ?? empty;
    },
    get bytes() {
      return ring?.size ?? 0;
    },
    get sent() {
      return sent;
    },
    weigh(material) {
      const weights = weightsOf(material);
      const read = SLOTS.map((name, k) => (weights[k] !== 0 ? (material.uniforms[name]?.value as Texture | null) : null));
      if (read.every((texture) => !texture?.userData.packed)) {
        // A still scene, or a run before its first frame is bound: the card's own positions.
        if (read.every((texture) => !texture || !(texture.userData.written as number | undefined))) return still;
      }
      const packed = read.map((texture) => (texture ? (texture.userData.packed as Packed | undefined) : undefined));
      const missing = read.findIndex((texture, k) => texture && !packed[k]);
      if (missing >= 0) return { ...still, waiting: `the ${SLOTS[missing]} frame is not packed` };
      const first = packed.find(Boolean)!;
      const needWords = aligned(first.texels.byteLength / 4) + aligned(first.tiles.length);
      if (!ring || slotWords < needWords) {
        ring?.destroy();
        slotWords = needWords;
        integerWords = aligned(first.texels.byteLength / 4);
        ring = device.createBuffer({ size: 4 * slotWords * 4, usage: U.STORAGE | U.COPY_DST });
        held.fill(null);
      }
      const contents = read.map((texture) => (texture ? contentOf(texture) : null));
      const frameAt: [number, number, number, number] = [0, 0, 0, 0];
      const tilesAt: [number, number, number, number] = [0, 0, 0, 0];
      const placed = new Set<number>();
      // The frames already in the ring first, so a new one never takes the place of one this picture reads.
      const where = contents.map((content) => (content === null ? -1 : held.indexOf(content)));
      where.forEach((at) => at >= 0 && placed.add(at));
      for (let k = 0; k < 4; k += 1) {
        const content = contents[k];
        if (content === null) continue;
        let at = where[k];
        if (at < 0) {
          at = [0, 1, 2, 3].find((free) => !placed.has(free))!;
          const frame = packed[k]!;
          device.queue.writeBuffer(ring, at * slotWords * 4, frame.texels.buffer as ArrayBuffer, frame.texels.byteOffset, frame.texels.byteLength);
          device.queue.writeBuffer(ring, (at * slotWords + integerWords) * 4, frame.tiles.buffer as ArrayBuffer, frame.tiles.byteOffset,
            frame.tiles.byteLength);
          held[at] = content;
          sent += 1;
        }
        placed.add(at);
        // An export draws these packed frames: their floats are never written on the page (`exactUnder`).
        read[k]!.userData.keepPacked = true;
        frameAt[k] = at * slotWords;
        tilesAt[k] = at * slotWords + integerWords;
      }
      return { moving: true, weights, frameAt, tilesAt, waiting: null };
    },
    destroy() {
      ring?.destroy();
      empty.destroy();
    },
  };
}
