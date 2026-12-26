import type { Matrix3, Vector3, Vector4 } from "three";
import { BAKE, BAKED_STEEPEST } from "./shader-bake";
import type { SurfaceEngine } from "./surface-engine";

/** A level of a field on the card, as `residentPyramid` hands it out: the same object while it is the same samples. */
export interface BakeLevel { readonly view: GPUTextureView; readonly size: readonly [number, number, number] }
/** What a picture draws, before it is one field. */
export interface BakeSource {
  /** One field; a run's step of four frames in one texture's channels; or two fields mixed. */
  readonly kind: "one" | "step" | "mixed";
  readonly first: BakeLevel;
  readonly second: BakeLevel;
  readonly weights: Vector4;
  readonly mixing: number;
  /** Where the moving framework carries the walls: the moves, their version, and what one count of them stands for (zero, none). */
  readonly warp: GPUTextureView;
  readonly warpVersion: number;
  readonly moveScale: Vector3;
  readonly toFrac: Matrix3;
  readonly channels: boolean;
}
/** The one field a picture marches, with its cubes and its walls. */
export interface Baked { readonly field: GPUTextureView; readonly cubes: GPUTextureView; readonly walls: GPUTextureView; readonly size: readonly [number, number, number]; readonly steepest: number }

/** The most the outer two of a step's four frames weigh against the curve through them (Catmull-Rom, `glide.ts`): 2/27. */
const OVERSHOOT = 2 / 27;
const KINDS = { one: 0, step: 1, mixed: 2 } as const;
const UNIFORM_BYTES = 112;
type Pass = "classify" | "sweepX" | "sweepY" | "sweepZ" | "reachOut" | "blend" | "cubes" | "walls";

interface Held {
  size: readonly [number, number, number];
  field: GPUTexture | null;
  cubes: GPUTexture;
  walls: GPUTexture;
  reach: GPUBuffer;
  uniform: GPUBuffer;
  views: { field: GPUTextureView | null; cubes: GPUTextureView; walls: GPUTextureView };
  /** What the clear blocks and the field were last made from. */
  reached: readonly unknown[];
  made: readonly unknown[];
  margin: number;
  keys: Record<Pass, object>;
}

/**
 * Whatever a picture draws made into one field, on the card (`spec/rendering/mark-march.md`, "One field to march"): a still frame, a frame of a run, a step between two on the curve through four, two fields mixed, and walls the moving framework carries.
 *
 * A march is quick through a field whose cubes and walls are worked out ahead (`shader-cubes.ts`), and working them out on the page takes longer than a played frame lasts. Here they are made again in the same frame the field changes, and only then: a turning camera makes nothing. How far each cube is from the walls is found once a step, for wherever they may stand during it; the field itself, its cubes and its walls once a picture.
 */
export class RegionBake {
  private readonly held = new Map<object, Held>();
  private readonly pending = new Map<object, BakeSource>();
  private readonly layouts: Record<"classify" | "sweep" | "reachOut" | "blend" | "cubes" | "walls", GPUBindGroupLayout>;
  private pipelines: Record<Pass, GPUComputePipeline> | null = null;
  /** The sweeps' distances, shared by every field: they are read only while its clear blocks are made. */
  private scratch: [GPUBuffer, GPUBuffer] | null = null;
  /** Whether the last picture's field was made anew. */
  ran = false;

  constructor(private readonly device: GPUDevice, private readonly engine: SurfaceEngine) {
    const uniform = { binding: 0, visibility: 4, buffer: { type: "uniform" as const } };
    const sampled = (binding: number) => ({ binding, visibility: 4, texture: { viewDimension: "3d" as const } });
    const buffer = (binding: number, type: GPUBufferBindingType) => ({ binding, visibility: 4, buffer: { type } });
    const stored = (binding: number, format: GPUTextureFormat) => ({ binding, visibility: 4, storageTexture: { access: "write-only" as const, format, viewDimension: "3d" as const } });
    const linear = { binding: 4, visibility: 4, sampler: {} };
    const layout = (label: string, entries: GPUBindGroupLayoutEntry[]) => device.createBindGroupLayout({ label: "surface bake " + label, entries: [uniform, ...entries] });
    this.layouts = {
      classify: layout("classify", [sampled(1), sampled(2), linear, buffer(6, "storage")]),
      sweep: layout("sweep", [buffer(5, "read-only-storage"), buffer(6, "storage")]),
      reachOut: layout("reach", [buffer(5, "read-only-storage"), buffer(7, "storage")]),
      blend: layout("blend", [sampled(1), sampled(2), sampled(3), linear, stored(8, "rgba8unorm")]),
      cubes: layout("cubes", [buffer(7, "storage"), sampled(9), stored(10, "rg32uint")]),
      walls: layout("walls", [linear, buffer(7, "storage"), sampled(9), stored(11, "rgba8snorm")]),
    };
  }

  /** The one field `key`'s picture marches, made by the time `encode`'s passes have run. */
  of(key: object, source: BakeSource): Baked {
    const size = source.first.size;
    let held = this.held.get(key);
    if (held && held.size.some((n, axis) => n !== size[axis])) { this.drop(held); held = undefined; }
    if (!held) this.held.set(key, held = this.made(size));
    this.pending.set(key, source);
    const own = !this.asIs(source);
    if (own && !held.field) {
      held.field = this.texture("surface baked field", size, "rgba8unorm");
      held.views.field = held.field.createView();
    }
    return { field: own ? held.views.field! : source.first.view, cubes: held.views.cubes, walls: held.views.walls, size, steepest: BAKED_STEEPEST };
  }

  /** Whether a source is a field already: one frame's, standing where it was searched. */
  private asIs({ kind, moveScale }: BakeSource): boolean { return kind === "one" && moveScale.x + moveScale.y + moveScale.z <= 0; }

  /** Make what changed since the last picture, and let go of the fields no picture asked for. */
  encode(encoder: GPUCommandEncoder, stamps?: GPUComputePassTimestampWrites): void {
    for (const [key, held] of this.held) if (!this.pending.has(key)) { this.drop(held); this.held.delete(key); }
    let pass: GPUComputePassEncoder | null = null;
    for (const [key, source] of this.pending) {
      const held = this.held.get(key)!;
      const { x, y, z } = source.moveScale;
      const farthest = Math.ceil(Math.max(127 * x * held.size[2], 127 * y * held.size[1], 127 * z * held.size[0]));
      // Walls that move a little more or less from one picture to the next keep the blocks they have.
      if (farthest > held.margin || farthest < held.margin - 2) held.margin = farthest && farthest + 1;
      const reached = [source.kind, source.first.view, source.kind === "mixed" ? source.second.view : null, held.margin];
      const made = [...reached, source.kind === "step" ? source.weights.toArray().join() : source.mixing, x + y + z > 0 ? source.warpVersion : -1, source.toFrac.elements.join(), source.channels];
      const anew = !same(reached, held.reached);
      if (!anew && same(made, held.made)) continue;
      held.reached = reached;
      held.made = made;
      this.write(held, source);
      pass ??= encoder.beginComputePass({ label: "surface bake", timestampWrites: stamps });
      this.run(pass, held, source, anew);
    }
    pass?.end();
    this.ran = pass !== null;
    this.pending.clear();
  }

  private run(pass: GPUComputePassEncoder, held: Held, source: BakeSource, anew: boolean): void {
    const { classify, sweep, reachOut, blend, cubes, walls } = this.layouts;
    const [one, other] = this.scratchFor(held.size[0] * held.size[1] * held.size[2]);
    const groups = held.size.map((n) => Math.ceil(n / 4)) as [number, number, number];
    const dispatch = (name: Pass, layout: GPUBindGroupLayout, entries: GPUBindGroupEntry[]) => {
      pass.setPipeline(this.pipelineFor(name));
      pass.setBindGroup(0, this.engine.bind(held.keys[name], layout, [{ binding: 0, resource: { buffer: held.uniform } }, ...entries]));
      pass.dispatchWorkgroups(...groups);
    };
    const sources = [{ binding: 1, resource: source.first.view }, { binding: 2, resource: source.second.view }];
    const linear = { binding: 4, resource: this.engine.sampler };
    const buffer = (binding: number, from: GPUBuffer) => ({ binding, resource: { buffer: from } });
    if (anew) {
      dispatch("classify", classify, [...sources, linear, buffer(6, one)]);
      dispatch("sweepX", sweep, [buffer(5, one), buffer(6, other)]);
      dispatch("sweepY", sweep, [buffer(5, other), buffer(6, one)]);
      dispatch("sweepZ", sweep, [buffer(5, one), buffer(6, other)]);
      dispatch("reachOut", reachOut, [buffer(5, other), buffer(7, held.reach)]);
    }
    const asIs = this.asIs(source);
    if (!asIs) dispatch("blend", blend, [...sources, { binding: 3, resource: source.warp }, linear, { binding: 8, resource: held.views.field! }]);
    const field = { binding: 9, resource: asIs ? source.first.view : held.views.field! };
    dispatch("cubes", cubes, [buffer(7, held.reach), field, { binding: 10, resource: held.views.cubes }]);
    dispatch("walls", walls, [linear, buffer(7, held.reach), field, { binding: 11, resource: held.views.walls }]);
  }

  private write(held: Held, source: BakeSource): void {
    const bytes = new ArrayBuffer(UNIFORM_BYTES);
    const whole = new Int32Array(bytes), values = new Float32Array(bytes);
    whole.set([...held.size, held.margin], 0);
    values.set(source.weights.toArray(), 4);
    values.set([source.moveScale.x, source.moveScale.y, source.moveScale.z, OVERSHOOT], 8);
    const m = source.toFrac.elements;
    for (let column = 0; column < 3; column += 1) values.set([m[3 * column], m[3 * column + 1], m[3 * column + 2]], 12 + 4 * column);
    whole[24] = KINDS[source.kind];
    values[25] = source.mixing;
    whole[26] = +source.channels;
    this.device.queue.writeBuffer(held.uniform, 0, bytes);
  }

  private pipelineFor(name: Pass): GPUComputePipeline {
    if (!this.pipelines) {
      const module = this.device.createShaderModule({ label: "surface bake", code: BAKE });
      const pipeline = (entryPoint: keyof RegionBake["layouts"], constants?: Record<string, number>) => this.device.createComputePipeline({ label: "surface bake " + entryPoint,
        layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.layouts[entryPoint]] }), compute: { module, entryPoint, constants } });
      this.pipelines = { classify: pipeline("classify"), sweepX: pipeline("sweep", { AXIS: 0 }), sweepY: pipeline("sweep", { AXIS: 1 }), sweepZ: pipeline("sweep", { AXIS: 2 }),
        reachOut: pipeline("reachOut"), blend: pipeline("blend"), cubes: pipeline("cubes"), walls: pipeline("walls") };
    }
    return this.pipelines[name];
  }

  private texture(label: string, size: readonly [number, number, number], format: GPUTextureFormat): GPUTexture {
    return this.device.createTexture({ label, size, dimension: "3d", format, usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
  }

  private made(size: readonly [number, number, number]): Held {
    const cubes = this.texture("surface cubes", size, "rg32uint"), walls = this.texture("surface walls", size, "rgba8snorm");
    const keys = {} as Record<Pass, object>;
    for (const name of ["classify", "sweepX", "sweepY", "sweepZ", "reachOut", "blend", "cubes", "walls"] as const) keys[name] = {};
    return { size, field: null, cubes, walls, views: { field: null, cubes: cubes.createView(), walls: walls.createView() },
      reach: this.device.createBuffer({ label: "surface bake reach", size: 8 * size[0] * size[1] * size[2], usage: GPUBufferUsage.STORAGE }),
      uniform: this.device.createBuffer({ label: "surface bake uniforms", size: UNIFORM_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
      reached: [], made: [], margin: 0, keys };
  }

  private scratchFor(cubes: number): [GPUBuffer, GPUBuffer] {
    if (!this.scratch || this.scratch[0].size < 4 * cubes) {
      this.scratch?.forEach((one) => one.destroy());
      const make = () => this.device.createBuffer({ label: "surface bake distances", size: 4 * cubes, usage: GPUBufferUsage.STORAGE });
      this.scratch = [make(), make()];
    }
    return this.scratch;
  }

  private drop(held: Held): void {
    for (const one of [held.field, held.cubes, held.walls, held.reach, held.uniform]) one?.destroy();
  }

  /** What the card holds for them. */
  bytes(): number {
    let sum = this.scratch ? this.scratch[0].size + this.scratch[1].size : 0;
    for (const { size, field } of this.held.values()) sum += (field ? 24 : 20) * size[0] * size[1] * size[2] + UNIFORM_BYTES;
    return sum;
  }

  dispose(): void {
    for (const held of this.held.values()) this.drop(held);
    this.held.clear();
    this.pending.clear();
    this.scratch?.forEach((one) => one.destroy());
    this.scratch = null;
  }
}

function same(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((value, at) => value === b[at]);
}
