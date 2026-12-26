import { once } from "../../lib/once";
import type { Packed } from "../gl/packed-textures";
import { checksDecode, largestError, recordDecoded } from "../../lib/probe";
import { decodeFloats } from "../gl/packed-positions";

/**
 * A packed frame (`gl/packed-positions.ts`) decoded on the card into the storage buffer that mirrors its position
 * texture, four floats a site, as WebGL's decoder (`gl/slice-upload.ts`) decodes it into the texture: the page sends
 * eight bytes a site, and every shader reads the floats as ever. Returns the bytes sent.
 */
export type Unpacker = (packed: Packed, into: GPUBuffer, texels: number, floats: Float32Array) => number;

const SHADER = /* wgsl */ `
@group(0) @binding(0) var<storage, read> packed: array<u32>;
@group(0) @binding(1) var<storage, read> tileOf: array<i32>;
@group(0) @binding(2) var<storage, read> tiles: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> positions: array<vec4f>;
@group(0) @binding(4) var<storage, read> groupSites: array<i32>;

fn value(at: u32) -> f32 {
  return f32((packed[at >> 1u] >> ((at & 1u) * 16u)) & 0xffffu);
}

// One invocation a place in the groups' order: the site there, from its three integers. Rows of 65,535 workgroups, a
// dimension's most: one row held 4.19 M places, and past it the dispatch was refused and nothing decoded.
@compute @workgroup_size(64)
fn unpack(@builtin(global_invocation_id) id: vec3u) {
  let at = id.y * 65535u * 64u + id.x;
  if (at >= arrayLength(&groupSites)) { return; }
  let site = u32(groupSites[at]);
  let q = vec3f(value(at * 3u), value(at * 3u + 1u), value(at * 3u + 2u));
  let tile = u32(tileOf[site]) * 2u;
  positions[site] = vec4f(tiles[tile].xyz + q * (tiles[tile + 1u].xyz / 65535.0), 1.0);
}`;

/** A packed frame's texels and tiles on the card, written there for one frame at a time. */
export interface PackedScratch { texels: GPUBuffer; tiles: GPUBuffer }

/**
 * The decode pass and what it reads, shared by every upload of one device (`unpackerFor`, `gpu/stage-upload.ts`).
 * Usage: `decoder.scratchOf(map, packed)` for buffers to write a frame into, then `decoder.decode(packed, held, into)`.
 */
export interface Decoder {
  /** The scratch `map` keeps for `packed.key`, made or grown to hold its frame; scratch of disposed keys given back first. */
  scratchOf(map: Map<Packed["key"], PackedScratch>, packed: Packed): PackedScratch;
  /** Decode the frame written into `held` into `into`, four floats a site, in a submission of its own. */
  decode(packed: Packed, held: PackedScratch, into: GPUBuffer): void;
}

const sized = (bytes: number) => Math.max(16, Math.ceil(bytes / 4) * 4);

/** The decoder of `device`: one pipeline, and each run's per-site integers as storage buffers made once. */
export function decoderFor(device: GPUDevice): Decoder {
  const U = GPUBufferUsage;
  const made = once(() => device.createComputePipeline({ layout: "auto", compute: { module: device.createShaderModule({ code: SHADER }), entryPoint: "unpack" } }) as GPUComputePipeline);
  const tileBuffers = new WeakMap<Int32Array, GPUBuffer>();
  const siteBuffer = (values: Int32Array) => {
    let buffer = tileBuffers.get(values);
    if (!buffer) {
      buffer = device.createBuffer({ size: sized(values.byteLength), usage: U.STORAGE | U.COPY_DST });
      device.queue.writeBuffer(buffer, 0, values as Int32Array<ArrayBuffer>);
      tileBuffers.set(values, buffer);
    }
    return buffer;
  };
  return {
    scratchOf(map, packed) {
      for (const [key, held] of map) {
        if (!key.disposed) continue;
        held.texels.destroy();
        held.tiles.destroy();
        map.delete(key);
      }
      let held = map.get(packed.key);
      if (!held || held.texels.size < sized(packed.texels.byteLength) || held.tiles.size < sized(packed.tiles.byteLength)) {
        held?.texels.destroy();
        held?.tiles.destroy();
        held = {
          texels: device.createBuffer({ size: sized(packed.texels.byteLength), usage: U.STORAGE | U.COPY_DST }),
          tiles: device.createBuffer({ size: sized(packed.tiles.byteLength), usage: U.STORAGE | U.COPY_DST }),
        };
        map.set(packed.key, held);
      }
      return held;
    },
    decode(packed, held, into) {
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass(), pipeline = made();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [held.texels, siteBuffer(packed.layout.tileOf), held.tiles, into, siteBuffer(packed.layout.groupSites)]
          .map((buffer, binding) => ({ binding, resource: { buffer } })),
      }));
      const groups = Math.ceil(packed.layout.groupSites.length / 64);
      pass.dispatchWorkgroups(Math.min(groups, 65535), Math.ceil(groups / 65535));
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
  };
}

/** The unpacker of `device`, decoding through `decoder`: each frame's texels and tiles written whole, then decoded. */
export function unpackerFor(device: GPUDevice, decoder: Decoder = decoderFor(device)): Unpacker {
  const U = GPUBufferUsage;
  /** Per staging (`Packed.key`): its packed texels and its tiles, written again for each frame. */
  const scratch = new Map<Packed["key"], PackedScratch>();
  return (packed, into, texels, floats) => {
    const held = decoder.scratchOf(scratch, packed);
    device.queue.writeBuffer(held.texels, 0, packed.texels as Uint16Array<ArrayBuffer>);
    device.queue.writeBuffer(held.tiles, 0, packed.tiles as Float32Array<ArrayBuffer>);
    decoder.decode(packed, held, into);
    if (checksDecode) {
      // A texture holding no floats on the page (`gl/positions.ts` `shaped`) is checked against floats made here.
      if (floats.length < texels * 4) floats = new Float32Array(texels * 4);
      const back = device.createBuffer({ size: into.size, usage: U.MAP_READ | U.COPY_DST });
      const copy = device.createCommandEncoder();
      copy.copyBufferToBuffer(into, 0, back, 0, into.size);
      device.queue.submit([copy.finish()]);
      decodeFloats(floats, packed, packed.layout);
      const expected = floats.slice();
      void back.mapAsync(GPUMapMode.READ).then(() => {
        recordDecoded(largestError(new Float32Array(back.getMappedRange()), expected, packed.layout.tileOf.length), packed.half);
        back.destroy();
      });
    }
    return packed.texels.byteLength + packed.tiles.byteLength;
  };
}
