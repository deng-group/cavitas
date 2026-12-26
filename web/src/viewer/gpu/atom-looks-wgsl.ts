/**
 * What a layer's values do to the atoms, on a WebGPU device (`spec/engine/layers.md`, "Values on atoms"). `ATOM_LOOKS` works it out once for every atom, by the arithmetic `viewer/atom-values-shader.ts` gives WebGL, into a texture of four words an atom; `valued` makes any shader that reads atom and bond rows read them through it, so every pass sees the same colour, radius and opacity.
 */
import { AFTER, BEFORE, NO_VALUE, STRIP } from "../../engine/layers/atom-paint";
import { PLANE_WIDTH } from "../atom-values";

/** Lanes a side of the looks' workgroup. */
export const LOOKS_GROUP = 16;
/** `Group.flags` bits: the pass that blends what light passes through, and a group that is see-through itself. */
export const SEE_THROUGH_PASS_FLAG = 64, SEE_THROUGH_GROUP_FLAG = 128;

export const ATOM_LOOKS = /* wgsl */ `
struct Shown { count: u32, sites: u32, phase: f32 };
struct Entry { head: vec4f, how: vec4f, shown: vec4f };
@group(0) @binding(0) var codes: texture_2d_array<u32>;
@group(0) @binding(1) var<storage, read> entries: array<Entry>;
@group(0) @binding(2) var strips: texture_2d<f32>;
@group(0) @binding(3) var<uniform> values: Shown;
@group(0) @binding(4) var looks: texture_storage_2d<rgba32uint, write>;
fn stripAt(at: i32, strip: i32) -> vec3f { return textureLoad(strips, vec2i(at, strip), 0).rgb; }
fn valueShown(entry: i32, place: f32) -> vec3f {
  let one = entries[entry];
  if (one.head.y > 2.5) { return vec3f(select(0.0, 1.0, place >= 0.0)); }
  var along = clamp(place, 0.0, 1.0);
  if (one.head.y > 0.5) { return vec3f(one.shown.x + along * one.shown.y); }
  along = (one.shown.y + along * one.shown.z) * ${STRIP - 1}.0;
  let strip = i32(one.shown.x + 0.5);
  if (one.how.w > 0.5) { return stripAt(i32(along + 0.5), strip); }
  let low = min(i32(along), ${STRIP - 2});
  return mix(stripAt(low, strip), stripAt(low + 1, strip), along - f32(low));
}
fn valueBetween(a: f32, b: f32, logarithm: f32) -> f32 {
  let apart = b - a;
  let phase = values.phase;
  if (logarithm == 0.0) { return a + phase * apart; }
  if (apart > 0.0) { return b + log(phase + (1.0 - phase) * exp(-logarithm * apart)) / logarithm; }
  return a + log(1.0 - phase + phase * exp(logarithm * apart)) / logarithm;
}
fn valueEffect(before: i32, a: f32, after: i32, b: f32) -> vec4f {
  let phase = values.phase;
  if (before < 0 && after < 0) { return vec4f(1.0, 1.0, 1.0, 0.0); }
  if (after < 0) { return vec4f(valueShown(before, a), 1.0 - phase); }
  if (before < 0) { return vec4f(valueShown(after, b), phase); }
  if (before == after) { return vec4f(valueShown(before, a), 1.0); }
  if (entries[before].head.w == entries[after].head.w) { return vec4f(valueShown(before, valueBetween(a, b, entries[before].how.z)), 1.0); }
  return vec4f(mix(valueShown(before, a), valueShown(after, b), phase), 1.0);
}
@compute @workgroup_size(${LOOKS_GROUP}, ${LOOKS_GROUP}) fn look(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= ${PLANE_WIDTH}u || id.x + id.y * ${PLANE_WIDTH}u >= values.sites) { return; }
  var before = array<i32, 4>(-1, -1, -1, -1);
  var after = array<i32, 4>(-1, -1, -1, -1);
  var a: array<f32, 4>;
  var b: array<f32, 4>;
  var owned = 0u;
  for (var entry = 0; entry < i32(values.count); entry += 1) {
    let one = entries[entry];
    let code = textureLoad(codes, vec2i(id.xy), i32(one.head.x + 0.5), 0).r;
    if (code == ${NO_VALUE}u) { continue; }
    owned = 1u;
    let place = one.how.x + one.how.y * f32(code);
    let aim = i32(one.head.y + 0.5);
    let side = u32(one.head.z + 0.5);
    if ((side & ${BEFORE}u) != 0u) { before[aim] = entry; a[aim] = place; }
    if ((side & ${AFTER}u) != 0u) { after[aim] = entry; b[aim] = place; }
  }
  let color = valueEffect(before[0], a[0], after[0], b[0]);
  if (before[0] >= 0 || after[0] >= 0) { owned |= 2u; }
  var effect: array<f32, 4>;
  for (var aim = 1; aim < 4; aim += 1) {
    let one = valueEffect(before[aim], a[aim], after[aim], b[aim]);
    effect[aim] = 1.0 + one.w * (one.x - 1.0);
  }
  textureStore(looks, vec2i(id.xy), vec4u(pack4x8unorm(color), bitcast<u32>(effect[1]), bitcast<u32>(effect[2] * effect[3]), owned));
}
`;

/** The rows' readers over an atom's look; `parted` leaves out of each pass the rows the other one draws. */
const readers = (parted: boolean): string => /* wgsl */ `
@group(1) @binding(0) var atomLooks: texture_2d<u32>;
// The most a radius is multiplied by.
@group(1) @binding(1) var<uniform> widened: vec4f;
struct SiteLook { color: vec4f, size: f32, alpha: f32, owned: bool, recolored: bool };
fn lookOf(index: f32) -> SiteLook {
  let site = u32(index + 0.5);
  let look = textureLoad(atomLooks, vec2u(site % ${PLANE_WIDTH}u, site / ${PLANE_WIDTH}u), 0);
  return SiteLook(unpack4x8unorm(look.x), bitcast<f32>(look.y), bitcast<f32>(look.z), (look.w & 1u) != 0u, (look.w & 2u) != 0u);
}
fn shownAlpha(alpha: f32, owned: bool) -> f32 {
  ${parted ? `let seeThrough = owned && (alpha < 1.0 || (group.flags & ${SEE_THROUGH_GROUP_FLAG}u) != 0u);
  return select(0.0, alpha, seeThrough == ((group.flags & ${SEE_THROUGH_PASS_FLAG}u) != 0u));` : "return alpha;"}
}
fn atomTexel(row: u32, t: u32) -> vec4f {
  let own = ownAtomTexel(row, t);
  if (t == 0u) { return own; }
  let look = lookOf(ownAtomTexel(row, 0u).x);
  if (t == 1u) { return vec4f(own.x * look.size, mix(own.yzw, look.color.rgb, look.color.a)); }
  return vec4f(select(0.0, shownAlpha(own.x * look.alpha, look.owned), look.size > 0.0), own.yz, select(own.w, 0.0, look.recolored));
}
fn bondTexel(row: u32, t: u32) -> vec4f {
  let own = ownBondTexel(row, t);
  if (t == 1u || t == 2u || t == 5u) { return own; }
  let joins = ownBondTexel(row, 0u);
  let start = lookOf(joins.x);
  let end = lookOf(joins.y);
  switch (t) {
    case 0u: { return vec4f(own.xyz, shownAlpha(own.w * min(start.alpha, end.alpha), start.owned || end.owned)); }
    case 3u: { return vec4f(mix(own.xyz, start.color.rgb, start.color.a), own.w); }
    case 4u: { return vec4f(mix(own.xyz, end.color.rgb, end.color.a), own.w); }
    default: { return vec4f(own.xy * vec2f(start.size, end.size), own.zw); }
  }
}
`;

const RENAMED: readonly [string, string][] = [["fn atomTexel(", "fn ownAtomTexel("], ["fn bondTexel(", "fn ownBondTexel("],
  ["fn engineReach() -> vec2f { return rows[1].xy; }", "fn engineReach() -> vec2f { return rows[1].xy * vec2f(widened.x, 1.0); }"]];

/** `code`, which reads rows by `atomTexel` and `bondTexel` (`gpu/shader-common.ts` `BASE`), reading them as a layer's values draw them. */
export function valued(code: string, parted = true): string {
  let made = code;
  for (const [own, renamed] of RENAMED) {
    if (!made.includes(own)) throw new Error(`cavitas: a shader of atoms with values has no "${own}"`);
    made = made.replace(own, renamed);
  }
  return made + readers(parted);
}
