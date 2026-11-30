/**
 * The coverage pass in WebGPU (`gl/coverage.ts`, `spec/rendering/full-view.md`): the colour of the atoms the size rule
 * leaves undrawn. Each such atom is one point of one device pixel at its centre, at an opacity of its projected area as a
 * share of that pixel, lit by the Lambert sphere's phase law, fogged and veiled as its own fragments would be, its depth
 * the near surface of its sphere on the ray through its centre, written so a point drawn later and farther behind it
 * tints nothing there. The points are the coverage mesh's own list of the atom rows, largest radius first, and a frame
 * draws the tail of it that `showCoverage` leaves in the mesh's draw range, starting at the range's first vertex.
 * The size test is the atoms' own (`hideBelow` in pixels of the density drawn), so a row is drawn by exactly one of the
 * two.
 */
import { coverageListOf } from "../gl/instances";
import type { DataTexture } from "three";
import { BASE, positionsAt } from "./shader-common";
import { LIGHTING } from "./shader-draw";

export const COVERAGE = BASE + positionsAt(4) + LIGHTING + /* wgsl */ `
@group(0) @binding(3) var<storage, read> coverList: array<u32>;
struct CoverOut {
  @builtin(position) clip: vec4f,
  @location(0) color: vec3f,
  @location(1) alpha: f32,
  @location(2) depth: f32,
  @location(3) veil: f32,
};
const PI = 3.14159265359;
@vertex fn coverVertex(@builtin(vertex_index) vertex: u32) -> CoverOut {
  let row = coverList[vertex];
  let placed = atomTexel(row, 0u); let looks = atomTexel(row, 1u); let shade = atomTexel(row, 2u);
  let site = siteAt(placed.x);
  let present = presenceOf(site);
  let radius = looks.x;
  let view = (group.modelView * vec4f(site.xyz + placed.yzw, 1.0)).xyz;
  let orthographic = !isPerspective();
  var out: CoverOut;
  out.clip = vec4f(2.0, 2.0, 2.0, 1.0);
  let drawnAsAtom = !(radius < group.hideBelow * pixelAt(view.z));
  if (present <= 0.0 || drawnAsAtom || (!orthographic && view.z >= 0.0)) { return out; }
  let toward = select(normalize(-view), vec3f(0.0, 0.0, 1.0), orthographic);
  let strength = length(group.lightDirection);
  let facing = clamp(dot(group.lightDirection, toward) / max(strength, 1e-6), -1.0, 1.0);
  let phase = acos(facing);
  let lit = strength * (2.0 / 3.0) * (sin(phase) + (PI - phase) * facing) / PI;
  out.color = looks.yzw * (group.lightFloor + lit * (1.0 - group.lightFloor));
  let across = radius / pixelAt(view.z);
  out.alpha = PI * across * across * shade.x * present * group.opacity;
  out.veil = shade.y;
  let front = view + toward * radius;
  out.depth = -front.z;
  let clip = frame.projection * vec4f(front, 1.0);
  out.clip = onTile(vec4f(clip.xy, depthOf(front) * clip.w, clip.w));
  return out;
}
@fragment fn coverFragment(in: CoverOut) -> @location(0) vec4f {
  return vec4f(veiled(fogged(in.color, in.depth), in.veil), in.alpha);
}
`;

const lists = new WeakMap<Float32Array, GPUBuffer>();
/** Lists renumbered to a row store's order, by that order's inverse (`gpu/row-store.ts`). */
const renumbered = new WeakMap<Uint32Array, WeakMap<Float32Array, GPUBuffer>>();

/**
 * The coverage mesh's list of rows on the card, as u32 indices, made once a list; with `inverse` (each original row's
 * place in the row store's order) each index renumbered to it, the list's own order kept.
 */
export function coverListBuffer(device: GPUDevice, rows: DataTexture, inverse: Uint32Array | null = null): GPUBuffer | null {
  const list = coverageListOf(rows);
  if (!list) return null;
  const cache = inverse ? (renumbered.get(inverse) ?? renumbered.set(inverse, new WeakMap()).get(inverse)!) : lists;
  let buffer = cache.get(list);
  if (!buffer) {
    const indices = new Uint32Array(Math.max(4, list.length));
    for (let at = 0; at < list.length; at += 1) indices[at] = inverse ? inverse[Math.round(list[at])] : Math.round(list[at]);
    buffer = device.createBuffer({ label: "coverage list", size: indices.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buffer, 0, indices);
    cache.set(list, buffer);
  }
  return buffer;
}
