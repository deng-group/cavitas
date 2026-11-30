/**
 * The engine's rows read back on the card (`gpu/row-store-encode.ts`): an atom's or a bond's texels rebuilt from its
 * compact row and the style and placement tables, bit for bit as `gl/instances.ts` wrote them, so every shader reads
 * `atomTexel` and `bondTexel` as ever. A group whose rows are the store's has `Group.flags` bit 16; any other reads its
 * texels as they are. Reads `rows` and `group`.
 */
import { BOND_TEXELS } from "../gl/instances";
import { ATOM_STYLE_TEXELS, BOND_PLACE_TEXELS, BOND_STYLE_TEXELS } from "./row-store-encode";

/** `Group.flags` bit of a group whose rows are the store's. */
export const ENGINE_ROWS_FLAG = 16;

export const ENGINE_ROWS = /* wgsl */ `
fn engineRows() -> bool { return (group.flags & ${ENGINE_ROWS_FLAG}u) != 0u; }
// The header texel: where the rows, the styles and the placements start, in texels.
fn engineHeader() -> vec4u { return bitcast<vec4u>(rows[0]); }
fn engineAtomTexel(row: u32, t: u32) -> vec4f {
  let head = engineHeader();
  let pair = bitcast<vec4u>(rows[head.x + (row >> 1u)]);
  let own = select(pair.xy, pair.zw, (row & 1u) == 1u);
  if (t == 0u) { return vec4f(bitcast<f32>(own.x), rows[head.z + (own.y >> 16u)].xyz); }
  return rows[head.y + (own.y & 0xffffu) * ${ATOM_STYLE_TEXELS}u + t - 1u];
}
// The texel an engine atom's style starts at (its texel 1; texel 2 follows), and an engine bond's style (its radius,
// alpha, looks and trims): what a listed row's record names in place of its own words (gpu/listed-shapes-wgsl.ts).
fn engineAtomStyle(row: u32) -> u32 {
  let head = engineHeader();
  let pair = bitcast<vec4u>(rows[head.x + (row >> 1u)]);
  let own = select(pair.xy, pair.zw, (row & 1u) == 1u);
  return head.y + (own.y & 0xffffu) * ${ATOM_STYLE_TEXELS}u;
}
fn engineBondStyle(row: u32) -> u32 {
  let head = engineHeader();
  return head.y + bitcast<vec4u>(rows[head.x + row]).z * ${BOND_STYLE_TEXELS}u;
}
// The largest radius and lane offset of any of the group's styles (the second header texel).
fn engineReach() -> vec2f { return rows[1].xy; }
// A bond's texel t: its own sites, its style (radius, alpha, lateral, looks, trims) and its placement (offsets, guide).
fn bondTexel(row: u32, t: u32) -> vec4f {
  if (!engineRows()) { return rows[row * ${BOND_TEXELS}u + t]; }
  let head = engineHeader();
  let own = bitcast<vec4u>(rows[head.x + row]);
  let s = head.y + own.z * ${BOND_STYLE_TEXELS}u;
  let p = head.z + own.w * ${BOND_PLACE_TEXELS}u;
  switch (t) {
    case 0u: { let style = rows[s]; return vec4f(bitcast<f32>(own.x), bitcast<f32>(own.y), style.x, style.y); }
    case 1u: { return vec4f(rows[p].xyz, rows[s].z); }
    case 2u: { return rows[p + 1u]; }
    case 3u: { return rows[s + 1u]; }
    case 4u: { return rows[s + 2u]; }
    case 5u: { return vec4f(rows[p + 2u].xyz, rows[p].w); }
    default: { return vec4f(rows[s + 3u].xyz, rows[s].w); }
  }
}
`;
