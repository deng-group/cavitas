/**
 * The rows of a large repeat's copies that stand near the cell under study, drawn alone while the far cells' volume
 * stands in for the rest (`spec/rendering/full-view.md`, "Far cells as one volume").
 *
 * A moving frame drawn smaller leaves a far copy's bonds and markers out and its atoms under 1.5 drawn pixels of
 * radius (`farCopy`), and the far volume gives their colour back. Drawn whole, every far row still runs the vertex
 * stage to be left there. Where every far atom is under that size, the rows whose cell lies within `NEAR_REACH` cells
 * of the home cell are drawn alone: listed once on the card (a row's cell does not move with the camera; the rows
 * leave the page once uploaded), with the draw's arguments and the rows' largest radius. `farCopy` still decides each
 * listed row, so the picture is the one the whole draw makes.
 */
import type { Matrix4 } from "three";
import { ATOM_TEXELS, BOND_TEXELS } from "../gl/instances";

/** How many cells from home a listed row's cell may stand: one past the near 3 x 3 x 3, for rows placed by an image. */
export const NEAR_REACH = 2;
/** A far atom is left by `farCopy` under this many drawn pixels of radius. */
const SMALL_PIXELS = 1.5;

const SHADER = /* wgsl */ `
struct Near { inverse: mat3x3f, count: u32, bond: u32, copies: u32, reach: f32 };
@group(0) @binding(0) var<storage, read> rows: array<vec4f>;
@group(0) @binding(1) var<uniform> near: Near;
@group(0) @binding(2) var<storage, read_write> list: array<u32>;
// The draw's arguments (vertices, instances, first vertex, first instance), then the largest radius's bits.
@group(0) @binding(3) var<storage, read_write> args: array<atomic<u32>, 5>;
fn atomTexel(row: u32, t: u32) -> vec4f {
  let copies = near.copies;
  if (copies == 0u) { return rows[row * ${ATOM_TEXELS}u + t]; }
  let texel = rows[copies + (row / copies) * ${ATOM_TEXELS}u + t];
  if (t != 0u) { return texel; }
  return vec4f(texel.x, texel.yzw + rows[row % copies].xyz);
}
@compute @workgroup_size(256) fn main(@builtin(global_invocation_id) id: vec3u) {
  let row = id.x + id.y * 65535u * 256u;
  if (row >= near.count) { return; }
  var offset: vec3f;
  var radius: f32;
  if (near.bond == 1u) { offset = rows[row * ${BOND_TEXELS}u + 1u].xyz; radius = rows[row * ${BOND_TEXELS}u].z; }
  else { offset = atomTexel(row, 0u).yzw; radius = atomTexel(row, 1u).x; }
  atomicMax(&args[4], bitcast<u32>(max(radius, 0.0)));
  if (any(abs(round(near.inverse * offset)) > vec3f(near.reach))) { return; }
  list[atomicAdd(&args[1], 1u)] = row;
}
`;

export interface NearList {
  list: GPUBuffer;
  args: GPUBuffer;
  /** The rows' largest radius once read back; null until then, when the item is drawn whole. */
  widest: number | null;
}

type Rows = readonly (readonly number[])[];

/**
 * Whether an atom of radius `widest` anywhere in the block of cells [low, high) (fractional, rows `lattice`) is drawn
 * under `SMALL_PIXELS` of radius: judged at the block's point nearest the eye, in drawn pixels.
 */
export function farAtomsSmall(widest: number, low: readonly number[], high: readonly number[], lattice: Rows, modelView: Matrix4,
  projection: Matrix4, height: number): boolean {
  const eye = modelView.clone().invert().elements.slice(12, 15);
  const lowest = [Infinity, Infinity, Infinity], highest = [-Infinity, -Infinity, -Infinity];
  for (let corner = 0; corner < 8; corner += 1) {
    const f = [0, 1, 2].map((axis) => ((corner >> axis) & 1 ? high[axis] : low[axis]));
    for (let axis = 0; axis < 3; axis += 1) {
      const value = f[0] * lattice[0][axis] + f[1] * lattice[1][axis] + f[2] * lattice[2][axis];
      lowest[axis] = Math.min(lowest[axis], value);
      highest[axis] = Math.max(highest[axis], value);
    }
  }
  const away = Math.hypot(...[0, 1, 2].map((axis) => Math.max(lowest[axis] - eye[axis], 0, eye[axis] - highest[axis])));
  const P = projection.elements;
  const perspective = P[15] < 0.5;
  if (perspective && away <= widest) return false;
  return widest * P[5] * height / 2 / (perspective ? away : 1) < SMALL_PIXELS;
}

/** The inverse of the matrix whose rows are the lattice vectors, as the columns of a WGSL mat3x3f (three vec4s). */
export function inverseColumns(m: Rows): Float32Array {
  const [a, b, c] = m;
  const det = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  const cross = (u: readonly number[], v: readonly number[]) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  // A point's fractional coordinates are (b x c, c x a, a x b) . p / det; column j holds those rows' j-th entries.
  const inverseRows = [cross(b, c), cross(c, a), cross(a, b)];
  const out = new Float32Array(12);
  for (let column = 0; column < 3; column += 1) out.set([inverseRows[0][column] / det, inverseRows[1][column] / det, inverseRows[2][column] / det], 4 * column);
  return out;
}

/** Each copies item's near rows on the card, listed once a row buffer. */
export class NearLists {
  private readonly made = new WeakMap<GPUBuffer, NearList>();
  private pipeline: GPUComputePipeline | null = null;

  constructor(private readonly device: GPUDevice) {}

  /** The list for `rows` (`count` rows; `copies` as `Group.copies`), dispatched into `encoder` the first time it is asked. */
  of(rows: GPUBuffer, count: number, bond: boolean, copies: number, lattice: Rows, encoder: GPUCommandEncoder): NearList {
    const known = this.made.get(rows);
    if (known) return known;
    const d = this.device;
    this.pipeline ??= d.createComputePipeline({ label: "near rows", layout: "auto",
      compute: { module: d.createShaderModule({ label: "near rows", code: SHADER }), entryPoint: "main" } });
    const list = d.createBuffer({ label: "near rows", size: Math.max(16, count * 4), usage: GPUBufferUsage.STORAGE });
    const args = d.createBuffer({ label: "near rows args", size: 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
    d.queue.writeBuffer(args, 0, new Uint32Array([4, 0, 0, 0, 0, 0, 0, 0]));
    const params = d.createBuffer({ label: "near rows params", size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const data = new ArrayBuffer(64);
    new Float32Array(data, 0, 12).set(inverseColumns(lattice));
    new Uint32Array(data, 48, 3).set([count, bond ? 1 : 0, copies]);
    new Float32Array(data, 60, 1)[0] = NEAR_REACH;
    d.queue.writeBuffer(params, 0, data);
    const pass = encoder.beginComputePass({ label: "near rows" });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, d.createBindGroup({ layout: this.pipeline.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: rows } }, { binding: 1, resource: { buffer: params } },
      { binding: 2, resource: { buffer: list } }, { binding: 3, resource: { buffer: args } },
    ] }));
    const groups = Math.ceil(count / 256);
    pass.dispatchWorkgroups(Math.min(groups, 65535), Math.ceil(groups / 65535));
    pass.end();
    const made: NearList = { list, args, widest: null };
    const readBack = d.createBuffer({ label: "near rows widest", size: 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    encoder.copyBufferToBuffer(args, 16, readBack, 0, 4);
    // Mapped once the frame that lists the rows is submitted and done; until then the item is drawn whole.
    setTimeout(() => {
      void d.queue.onSubmittedWorkDone().then(() => readBack.mapAsync(GPUMapMode.READ)).then(() => {
        made.widest = new Float32Array(readBack.getMappedRange())[0];
        readBack.unmap();
        readBack.destroy();
      }).catch(() => readBack.destroy());
    }, 0);
    this.made.set(rows, made);
    return made;
  }
}
