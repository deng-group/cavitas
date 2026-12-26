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
import type { DrawerContext } from "./drawer-context";
import { inverseOf } from "./row-store-encode";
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

/** The buffers made, by what they list (`coverageListOf`) and the row store's order they were renumbered to, if any. */
const lists = new WeakMap<object, WeakMap<object, GPUBuffer>>();
const AS_THEY_ARE = {};

/**
 * The coverage mesh's list of rows on the card, as u32 indices, made once a list; with `stored`, the row store's order of
 * the rows (`gpu/row-store.ts`), each index renumbered to its row's place there, the list's own order kept.
 */
export function coverListBuffer({ device, sendWords }: Pick<DrawerContext, "device" | "sendWords">, rows: DataTexture, stored: Uint32Array | null = null): GPUBuffer | null {
  const covering = coverageListOf(rows);
  if (!covering) return null;
  const key = stored ?? AS_THEY_ARE;
  let made = lists.get(covering.order);
  if (!made) lists.set(covering.order, (made = new WeakMap()));
  const held = made.get(key);
  if (held) return held;
  const list = covering.list(), places = stored && inverseOf(stored);
  const indices = new Uint32Array(Math.max(4, list.length));
  for (let at = 0; at < list.length; at += 1) indices[at] = places ? places[list[at]] : list[at];
  const buffer: GPUBuffer = device.createBuffer({ label: "coverage list", size: indices.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  sendWords(buffer, indices, () => true);
  made.set(key, buffer);
  return buffer;
}
