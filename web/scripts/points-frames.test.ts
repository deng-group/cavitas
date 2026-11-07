/**
 * A played run's frames on the card for the points path (`points/frames.ts`): the four frames a picture weighs are
 * held in a ring of four, each sent once while it stays, a frame never written over while the picture reads it, and
 * the weights are the curve's or the tween's, as `gl/imposters.ts` SAMPLE weighs them.
 */
import { DataTexture, ShaderMaterial, Vector4 } from "three";
import { describe, expect, it } from "vitest";
// The WebGPU constants Node lacks, as a browser defines them.
Object.assign(globalThis, { GPUBufferUsage: { STORAGE: 0x80, COPY_DST: 0x8, COPY_SRC: 0x4, UNIFORM: 0x40, INDIRECT: 0x100, MAP_READ: 0x1 } });
const { frameRing, weightsOf } = await import("../src/viewer/points/frames");
import { shared } from "../src/viewer/gl/imposters";

/** A device that records each write: which buffer, at which byte, how many bytes. */
function recording() {
  const writes: { at: number; bytes: number }[] = [];
  const device = {
    createBuffer: ({ size }: { size: number }) => ({ size, destroy: () => undefined }),
    queue: { writeBuffer: (_buffer: unknown, at: number, _data: unknown, _offset: number, bytes: number) => writes.push({ at, bytes }) },
  } as unknown as GPUDevice;
  return { device, writes };
}

const SITES = 8;
/** A position texture holding packed frame `n`: three integers a site and two tiles. */
function frame(n: number): DataTexture {
  const texture = new DataTexture(new Float32Array(4), 1, 1);
  texture.userData.packed = { key: {}, texels: new Uint16Array(3 * SITES).fill(n), tiles: new Float32Array(16).fill(n), layout: null, half: 0 };
  texture.userData.written = n + 1;
  return texture;
}
function material(textures: (DataTexture | null)[], weights: number[] | null, phase = 0): ShaderMaterial {
  const made = new ShaderMaterial({ uniforms: shared({ useSites: 0 }) });
  ["positionsBefore", "positionsFrom", "positionsTo", "positionsAfter"].forEach((name, k) => (made.uniforms[name].value = textures[k]));
  made.uniforms.phase.value = phase;
  if (weights) {
    made.uniforms.curved.value = 1;
    made.uniforms.weights.value = new Vector4(...weights);
  }
  return made;
}

describe("a played run's frames on the card", () => {
  it("are weighed as the curve or the tween weighs them", () => {
    expect(weightsOf(material([null, null, null, null], [-0.1, 0.6, 0.6, -0.1]))).toEqual([-0.1, 0.6, 0.6, -0.1]);
    expect(weightsOf(material([null, null, null, null], null, 0.25))).toEqual([0, 0.75, 0.25, 0]);
  });

  it("draw a still scene, or a run before a frame is bound, from the card's own positions", () => {
    const { device, writes } = recording();
    const ring = frameRing(device);
    const unbound = new DataTexture(new Float32Array(4), 1, 1);
    expect(ring.weigh(material([null, unbound, null, null], null)).moving).toBe(false);
    expect(writes).toEqual([]);
  });

  it("send each frame once, keep the ones a picture reads, and write a new one only where none is read", () => {
    const { device, writes } = recording();
    const ring = frameRing(device);
    const frames = Array.from({ length: 8 }, (_, n) => frame(n));
    const curve = [-0.1, 0.6, 0.6, -0.1];
    const first = ring.weigh(material(frames.slice(0, 4), curve));
    expect(first.moving).toBe(true);
    expect(ring.sent).toBe(4);
    expect(new Set(first.frameAt).size).toBe(4);
    // The next gap: three frames shared, one new, into the ring place the frame no longer read held.
    const next = ring.weigh(material(frames.slice(1, 5), curve));
    expect(ring.sent).toBe(5);
    expect(next.frameAt.slice(0, 3)).toEqual(first.frameAt.slice(1, 4));
    expect(next.frameAt[3]).toBe(first.frameAt[0]);
    // A still frame: the same frame weighed again sends nothing.
    ring.weigh(material([null, frames[2], null, null], null));
    expect(ring.sent).toBe(5);
    // Each send is the frame's integers, then its tiles, each where its ring place says.
    expect(writes.length).toBe(10);
    expect(writes[0].bytes).toBe(3 * SITES * 2);
    expect(writes[1].bytes).toBe(16 * 4);
    expect(writes[1].at - writes[0].at).toBe(4 * (first.tilesAt[0] - first.frameAt[0]));
  });

  it("say so where a frame the picture reads is not packed, and draw none of them", () => {
    const { device } = recording();
    const ring = frameRing(device);
    const floats = new DataTexture(new Float32Array(4 * SITES), SITES, 1);
    floats.userData.written = 3;
    const weighed = ring.weigh(material([null, frame(1), floats, null], null, 0.5));
    expect(weighed.moving).toBe(false);
    expect(weighed.waiting).toBe("the positionsTo frame is not packed");
  });
});
