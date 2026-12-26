/**
 * The shared positions stage (`spec/rendering/md60.md`): each site's playback curve blended once a frame into one
 * position buffer that every primitive drawn from site positions reads (atoms, bonds, badges, arrows, hulls, coverage),
 * in place of every row blending its sites from four frames itself. A group that tweens two frames or weighs four on a
 * curve is given the blend at its `positionsFrom` slot and uniforms that say neither (`Group.curved` and `phase` 0),
 * so its shaders read one buffer as they read a still frame. The blend is the arithmetic of `siteSample`
 * (`gpu/shader-common.ts`), so the positions are the ones the rows computed; groups that read the same frames with
 * the same weights share one blend. A still frame needs none. The four-frame curve itself is the Catmull-Rom spline
 * (`viewer/glide.ts` `pathWeights`); blending it once a site a frame is this project's own construction. A curve's
 * weights go negative, so the box of its four frames does not hold the blend: while blending, each site's distance from
 * the tween of the curve's two heaviest frames is measured and its largest kept (`deviationOf`), and the culling
 * blocks are bounded by the tween's box widened by it (`gpu/shader-cull-blocks.ts` `BLOCK_COMBINE`), this project's
 * own construction.
 */
import { once } from "../../lib/once";
import type { Texture } from "three";
import { htmlBoot } from "../../state/html-boot";
import { SLOTS, type Item, type Uniforms } from "./drawer-context";

/**
 * `window.__CAVITAS_POSITIONS_STAGE__ = false`, read once at boot, leaves every group blending its own sites from its
 * frames, as before the stage: the reference its pictures are compared with.
 */
export const POSITIONS_STAGED = htmlBoot("__CAVITAS_POSITIONS_STAGE__") !== false;

/** Sites a workgroup blends. */
const WORKGROUP = 256;
/** Lanes of a curve's workgroup, each blending `WORKGROUP / CURVE_LANES` sites before the lanes' deviations are reduced. */
const CURVE_LANES = 64;
/** Blend buffers kept unused for the next blend of the same size: a played curve gives each frame a new key. */
const SPARE = 1;

const SHADER = /* wgsl */ `
struct Blend { weights: vec4f, phase: f32, curved: f32, count: u32, near: u32, far: u32, share: f32, unused0: u32, unused1: u32 };
@group(0) @binding(0) var<uniform> blend: Blend;
@group(0) @binding(1) var<storage, read> positionsBefore: array<vec4f>;
@group(0) @binding(2) var<storage, read> positionsFrom: array<vec4f>;
@group(0) @binding(3) var<storage, read> positionsTo: array<vec4f>;
@group(0) @binding(4) var<storage, read> positionsAfter: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> blended: array<vec4f>;
// The largest distance on any axis of a blended site from its tween of the near and far frames, as float bits (word 0).
@group(0) @binding(6) var<storage, read_write> deviation: array<atomic<u32>, 4>;
// gpu/shader-common.ts siteSample, term for term, so the blend is the value every row read: a still frame or a tween.
@compute @workgroup_size(${WORKGROUP}) fn blendSites(@builtin(global_invocation_id) id: vec3u) {
  let at = id.x + id.y * 65535u * ${WORKGROUP}u;
  if (at >= blend.count) { return; }
  if (blend.phase == 0.0) { blended[at] = positionsFrom[at]; return; }
  blended[at] = mix(positionsFrom[at], positionsTo[at], blend.phase);
}
// Frame \`slot\`'s place of site \`at\`.
fn slotAt(slot: u32, at: u32) -> vec4f {
  switch (slot) {
    case 0u: { return positionsBefore[at]; }
    case 1u: { return positionsFrom[at]; }
    case 2u: { return positionsTo[at]; }
    default: { return positionsAfter[at]; }
  }
}
var<workgroup> farthestOff: array<f32, ${CURVE_LANES}>;
// A curve's four weights, as siteSample sums them, ${WORKGROUP / CURVE_LANES} sites a lane (${WORKGROUP} a workgroup, as
// blendSites): each site's largest distance on any axis from the tween of the near and far frames at share is reduced
// over the workgroup and kept as the largest (gpu/cull-blocks.ts bounds a block by it).
@compute @workgroup_size(${CURVE_LANES}) fn blendCurve(@builtin(workgroup_id) group: vec3u, @builtin(num_workgroups) groups: vec3u,
    @builtin(local_invocation_index) lane: u32) {
  let first = (group.x + group.y * groups.x) * ${WORKGROUP}u + lane;
  var most = 0.0;
  for (var k = 0u; k < ${WORKGROUP / CURVE_LANES}u; k += 1u) {
    let at = first + k * ${CURVE_LANES}u;
    if (at < blend.count) {
      var sum = vec4f(0.0);
      if (blend.weights.x != 0.0) { sum += blend.weights.x * positionsBefore[at]; }
      if (blend.weights.y != 0.0) { sum += blend.weights.y * positionsFrom[at]; }
      if (blend.weights.z != 0.0) { sum += blend.weights.z * positionsTo[at]; }
      if (blend.weights.w != 0.0) { sum += blend.weights.w * positionsAfter[at]; }
      blended[at] = sum;
      let off = abs(sum.xyz - mix(slotAt(blend.near, at).xyz, slotAt(blend.far, at).xyz, blend.share));
      most = max(most, max(off.x, max(off.y, off.z)));
    }
  }
  farthestOff[lane] = most;
  workgroupBarrier();
  for (var step = ${CURVE_LANES / 2}u; step > 0u; step >>= 1u) {
    if (lane < step) { farthestOff[lane] = max(farthestOff[lane], farthestOff[lane + step]); }
    workgroupBarrier();
  }
  if (lane == 0u) { atomicMax(&deviation[0], bitcast<u32>(farthestOff[0])); }
}
`;

/** What the stage needs of the drawer: the slots an item reads, a texture's mirror, whether it is still being sent, an empty buffer. */
export interface StageInputs {
  device: GPUDevice;
  slotsRead: (item: Item) => boolean[];
  mirror: (texture: Texture | null | undefined) => GPUBuffer;
  sending: (texture: Texture) => boolean;
  noPositions: GPUBuffer;
}

/** One blend: its key, its buffer, its uniforms, the buffers it reads, and whether this frame dispatches it. */
interface Blend {
  key: string; buffer: GPUBuffer; params: GPUBuffer; inputs: GPUBuffer[]; count: number; group: GPUBindGroup | null; stale: boolean;
  /** Whether it weighs four frames on the curve, and the largest distance of a blended site from its tween (`tweenPairOf`). */
  curved: boolean; deviation: GPUBuffer;
}

export interface PositionsStage {
  /** Find the blend each item of the frame reads, made or kept; call once a frame before `blendedOf` and `encode`. */
  prepare(items: readonly Item[]): void;
  /** The blend `item` reads at its `positionsFrom` slot this frame, or null where it reads its frames as they are. */
  blendedOf(item: Item): GPUBuffer | null;
  /**
   * The largest distance on any axis of a site of `item`'s curve from its tween (`tweenPairOf`), as float bits in the
   * first of four words, made with the blend; null where the item's sites are not blended on a curve here.
   */
  deviationOf(item: Item): GPUBuffer | null;
  /** Whether any blend of this frame is to be made again. */
  stale(): boolean;
  /** Make the blends whose inputs changed since they were last made, in `pass`. */
  encodeInto(pass: GPUComputePassEncoder): void;
  /** Bytes of the blends held. */
  held(): number;
  dispose(): void;
}

/** Whether a group's `siteSample` is anything but a plain read of its `positionsFrom` frame: a tween or a curve. */
export function blends(uniforms: Uniforms, read: readonly boolean[]): boolean {
  const curved = (uniforms.curved?.value as number | undefined) ?? 0;
  const phase = (uniforms.phase?.value as number | undefined) ?? 0;
  return read.some(Boolean) && (curved >= 0.5 || phase !== 0);
}

/** A slot texture's identity and contents, as the mirror follows them (`gpu/drawer-resources.ts`). */
const versionOf = (texture: Texture | null | undefined): string =>
  texture ? `${texture.id}:${texture.version}:${(texture.userData.written as number | undefined) ?? 0}` : "-";

/** The key of a group's blend: the frames it reads and the weights it reads them with. */
function keyOf(item: Item, read: readonly boolean[]): string {
  const u = item.material.uniforms as Uniforms;
  const weights = (u.weights?.value as { toArray?: () => number[] } | undefined)?.toArray?.() ?? [];
  return [...SLOTS.map((name, slot) => (read[slot] ? versionOf(u[name]?.value as Texture | null) : "-")), ...weights,
    (u.phase?.value as number | undefined) ?? 0, (u.curved?.value as number | undefined) ?? 0].join(" ");
}

/** The two frames a curve's blend is measured from: the slots of its two largest positive weights, and the far one's share. */
export interface TweenPair { near: number; far: number; share: number }

/**
 * The tween a curve is measured against (`spec/rendering/md60.md`, "block boxes under the playback curve"): the slot
 * of the largest positive weight among the slots read, the next largest positive one (the same slot where there is
 * none), and the far slot's share of the two, rounded to float32 as both shaders read it.
 * @param weights the four slot weights
 * @param read whether each slot is read
 * @returns the pair; share 0 where one slot carries every positive weight
 */
export function tweenPairOf(weights: readonly number[], read: readonly boolean[]): TweenPair {
  let near = -1;
  let far = -1;
  for (let slot = 0; slot < 4; slot += 1) {
    const weight = read[slot] ? weights[slot] ?? 0 : 0;
    if (!(weight > 0)) continue;
    if (near < 0 || weight > weights[near]) { far = near; near = slot; } else if (far < 0 || weight > weights[far]) far = slot;
  }
  if (near < 0) return { near: 1, far: 1, share: 0 };
  if (far < 0) return { near, far: near, share: 0 };
  return { near, far, share: Math.fround(weights[far] / (weights[near] + weights[far])) };
}

/** The blend's uniforms: weights, phase, curved, the sites it blends and the tween its deviation is measured from. */
function paramsOf(item: Item, count: number, read: readonly boolean[]): ArrayBuffer {
  const u = item.material.uniforms as Uniforms;
  const bytes = new ArrayBuffer(48);
  const floats = new Float32Array(bytes);
  const words = new Uint32Array(bytes);
  const weights = (u.weights?.value as { toArray?: () => number[] } | undefined)?.toArray?.() ?? [0, 0, 0, 0];
  floats.set([...weights.slice(0, 4), (u.phase?.value as number | undefined) ?? 0, (u.curved?.value as number | undefined) ?? 0]);
  const pair = tweenPairOf(weights, read);
  words[6] = count;
  words[7] = pair.near;
  words[8] = pair.far;
  floats[9] = pair.share;
  return bytes;
}

/**
 * The shared positions stage over `inputs`' device.
 * Usage, each frame: `stage.prepare(items)`, then `stage.blendedOf(item)` where positions are bound, and
 * `stage.encode(encoder)` before any pass that reads them.
 */
export function positionsStageFor(inputs: StageInputs): PositionsStage {
  const { device } = inputs;
  const module = once(() => device.createShaderModule({ code: SHADER }) as GPUShaderModule);
  const entry = (binding: number, type: GPUBufferBindingType): GPUBindGroupLayoutEntry => ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type } });
  const layout = device.createBindGroupLayout({ entries: [entry(0, "uniform"), ...[1, 2, 3, 4].map((at) => entry(at, "read-only-storage")), entry(5, "storage"), entry(6, "storage")] });
  const pipelineOf = (entryPoint: string) => once(() => device.createComputePipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module: module(), entryPoint } }) as GPUComputePipeline);
  const tween = pipelineOf("blendSites");
  const curve = pipelineOf("blendCurve");
  const live = new Map<string, Blend>();
  const spare: Blend[] = [];
  let ofItem = new Map<Item, Blend>();

  /** A blend no frame reads: kept for the next of its size, or given back. */
  const retire = (blend: Blend) => {
    if (spare.length < SPARE) spare.push(blend);
    else { blend.buffer.destroy(); blend.params.destroy(); blend.deviation.destroy(); }
  };

  /** The blend of `item` under `key`, made from a spare of its size where one is kept; its bind group made with it. */
  const made = (key: string, item: Item, frames: GPUBuffer[], read: readonly boolean[]): Blend => {
    const count = Math.min(...frames.filter((_, slot) => read[slot]).map((buffer) => Math.floor(buffer.size / 16)));
    const reused = spare.findIndex((one) => one.count === count);
    const blend = reused >= 0 ? spare.splice(reused, 1)[0] : {
      key, count, inputs: [], group: null, stale: true, curved: false,
      buffer: device.createBuffer({ size: Math.max(16, count * 16), usage: GPUBufferUsage.STORAGE }),
      params: device.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
      deviation: device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }),
    };
    blend.key = key;
    blend.stale = true;
    blend.curved = ((item.material.uniforms as Uniforms).curved?.value as number | undefined ?? 0) >= 0.5;
    device.queue.writeBuffer(blend.params, 0, paramsOf(item, count, read));
    device.queue.writeBuffer(blend.deviation, 0, new Uint32Array(4));
    if (blend.inputs.length !== frames.length || blend.inputs.some((buffer, at) => buffer !== frames[at])) {
      blend.inputs = frames;
      blend.group = device.createBindGroup({ layout,
        entries: [blend.params, ...frames, blend.buffer, blend.deviation].map((buffer, binding) => ({ binding, resource: { buffer } })) });
    }
    return blend;
  };

  /** The key and the mirrored frames of `item`'s blend this frame. */
  const wantOf = (item: Item, read: readonly boolean[]): { key: string; frames: GPUBuffer[] } => {
    const u = item.material.uniforms as Uniforms;
    const textures = SLOTS.map((name, slot) => (read[slot] ? (u[name]?.value as Texture | null) : null));
    const frames = textures.map((texture) => (texture ? inputs.mirror(texture) : inputs.noPositions));
    // A frame still being sent is blended again next frame: its key does not move when the sending ends.
    const key = keyOf(item, read) + (textures.some((texture) => texture && inputs.sending(texture)) ? ` sending${performance.now()}` : "");
    return { key, frames };
  };

  /** Whether `blend` reads `frames`. */
  const reads = (blend: Blend | undefined, frames: GPUBuffer[]): boolean => Boolean(blend) && blend!.inputs.every((buffer, at) => buffer === frames[at]);

  return {
    prepare(items) {
      const wanted = new Map<Item, { key: string; frames: GPUBuffer[]; read: boolean[] }>();
      for (const item of items) {
        const read = inputs.slotsRead(item);
        if (POSITIONS_STAGED && blends(item.material.uniforms as Uniforms, read)) wanted.set(item, { ...wantOf(item, read), read });
      }
      // Blends no item reads now are given up first, so a played curve's new key takes last frame's buffer.
      const kept = new Set([...wanted.values()].filter((want) => reads(live.get(want.key), want.frames)).map((want) => want.key));
      for (const [key, blend] of live) if (!kept.has(key)) { live.delete(key); retire(blend); }
      ofItem = new Map();
      for (const [item, want] of wanted) {
        let blend = live.get(want.key);
        if (!blend) live.set(want.key, (blend = made(want.key, item, want.frames, want.read)));
        ofItem.set(item, blend);
      }
    },
    blendedOf: (item) => ofItem.get(item)?.buffer ?? null,
    deviationOf: (item) => (ofItem.get(item)?.curved ? ofItem.get(item)!.deviation : null),
    stale: () => [...live.values()].some((blend) => blend.stale),
    encodeInto(pass) {
      for (const blend of live.values()) {
        if (!blend.stale) continue;
        const groups = Math.ceil(Math.max(1, blend.count) / WORKGROUP);
        pass.setPipeline(blend.curved ? curve() : tween());
        pass.setBindGroup(0, blend.group);
        pass.dispatchWorkgroups(Math.min(groups, 65535), Math.ceil(groups / 65535));
        blend.stale = false;
      }
    },
    held: () => [...live.values(), ...spare].reduce((sum, blend) => sum + blend.buffer.size, 0),
    dispose() {
      for (const blend of [...live.values(), ...spare]) { blend.buffer.destroy(); blend.params.destroy(); blend.deviation.destroy(); }
      live.clear();
      spare.length = 0;
      ofItem.clear();
    },
  };
}
