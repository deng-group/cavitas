/**
 * The points path's shaders drawing a layer's values (`spec/engine/layers.md`, "Values on atoms"). `SLOT_LOOKS` lays each atom's look (`gpu/atom-looks-wgsl.ts`) at the slots that draw it; `valuedPoints` makes a pass read a slot's own radius, colour and opacity where it read its element's.
 *
 * A pixel's word names an element and has no room for an atom, so the splat runs twice: the first settles each word as ever, and the second writes, beside a word it finds its own, which slot laid it. The resolve reads the colour of that slot.
 */
import { LOOKS_GROUP } from "../gpu/atom-looks-wgsl";
import { PLANE_WIDTH } from "../atom-values";

export const SLOT_LOOKS = /* wgsl */ `
struct Source { sites: u32, points: u32 };
@group(0) @binding(0) var siteLooks: texture_2d<u32>;
@group(0) @binding(1) var<storage, read> slotOf: array<u32>;
// The site of each atom that completes a bond, after the sites themselves.
@group(0) @binding(2) var<storage, read> extraSites: array<u32>;
@group(0) @binding(3) var<uniform> source: Source;
@group(0) @binding(4) var slotLooks: texture_storage_2d<rgba32uint, write>;
fn texelOf(at: u32) -> vec2u { return vec2u(at % ${PLANE_WIDTH}u, at / ${PLANE_WIDTH}u); }
@compute @workgroup_size(${LOOKS_GROUP}, ${LOOKS_GROUP}) fn lay(@builtin(global_invocation_id) id: vec3u) {
  let point = id.x + id.y * ${PLANE_WIDTH}u;
  if (id.x >= ${PLANE_WIDTH}u || point >= source.points) { return; }
  var site = point;
  if (point >= source.sites) { site = extraSites[point - source.sites]; }
  textureStore(slotLooks, texelOf(slotOf[point]), textureLoad(siteLooks, texelOf(site), 0));
}
`;

const SLOT_LOOK = /* wgsl */ `
@group(1) @binding(0) var slotLooks: texture_2d<u32>;
struct SlotLook { color: vec4f, size: f32, alpha: f32 };
// A slot's look; an atom of no size has no opacity either.
fn lookAt(slot: u32) -> SlotLook {
  let look = textureLoad(slotLooks, vec2u(slot % ${PLANE_WIDTH}u, slot / ${PLANE_WIDTH}u), 0);
  return SlotLook(unpack4x8unorm(look.x), bitcast<f32>(look.y), bitcast<f32>(look.z));
}
fn stickAlpha(slots: vec2u) -> f32 { return min(lookAt(slots.x).alpha, lookAt(slots.y).alpha); }
`;
const SLOT_DRAWN = /* wgsl */ `
override SEE_THROUGH: bool = false;
// Each point's slot, so what is blended over one another is drawn in the order of the sites whatever the slots.
@group(1) @binding(1) var<storage, read> slotOfPoint: array<u32>;
fn slotRadius(slot: u32) -> f32 { return radiusOf(elementOf(slot)) * lookAt(slot).size; }
fn slotColour(slot: u32, own: vec3f) -> vec3f { let look = lookAt(slot); return mix(own, look.color.rgb, look.color.a); }
fn letsThrough(alpha: f32) -> bool { return alpha > 0.0 && alpha < 1.0; }
`;

type Change = readonly [from: string, to: string];

function changed(code: string, changes: readonly Change[], added = ""): string {
  let made = code;
  for (const [from, to] of changes) {
    if (!made.includes(from)) throw new Error(`cavitas: a points shader has no "${from}"`);
    made = made.replaceAll(from, to);
  }
  return made + SLOT_LOOK + added;
}

/** \`classify\`, \`args\` and \`splat\` (\`wgsl-frame.ts\`): solid atoms alone are laid as points and listed as quads. */
export const valuedPasses = (code: string): string => changed(code, [
  ["fn storeWord(at: u32, word: u32) {", `// The second splat: whose each settled word is, beside the words of the whole tile.
override CLAIMING: bool = false;
var<private> claimant: u32;
fn storeWord(at: u32, word: u32) {
  if (CLAIMING) {
    if (atomicLoad(&pixels[at]) == word) { atomicMax(&pixels[2u * u32(frame.extent.x) * u32(frame.extent.y) + at], claimant + 1u); }
    return;
  }`],
  ["  let e = elementOf(slot);\n  let r = radiusOf(e);\n", "  let e = elementOf(slot);\n  let look = lookAt(slot);\n  let r = radiusOf(e) * look.size;\n  if (look.alpha <= 0.0 || r <= 0.0) { return; }\n  claimant = slot;\n"],
  ["3.14159265 * px * px * group.opacity", "3.14159265 * px * px * group.opacity * look.alpha"],
  ["  if (QUADS_ONLY || (!SPLATS_ONLY && px > points.pointPx)) {\n", "  if (look.alpha < 1.0) { return; }\n  if (QUADS_ONLY || (!SPLATS_ONLY && px > points.pointPx)) {\n    if (CLAIMING) { return; }\n"],
]);

/** The resolve, the quads and the coverage (`wgsl-frame.ts` `FRAME_DRAWS`), and with `SEE_THROUGH` the atoms light passes through. */
export const valuedDraws = (code: string): string => changed(code, [
  ["pigment(colourOf(elementOfWord(word)))", "pigment(slotColour(ownerOf(in.clip, 0u), colourOf(elementOfWord(word))))"],
  ["let lit = colourOf(elementOfWord(word)) *", "let lit = slotColour(ownerOf(in.clip, 1u), colourOf(elementOfWord(word))) *"],
  ["  let listed = lists[points.quadBase + instance];\n", "  var listed = 0u;\n  if (SEE_THROUGH) { listed = slotOfPoint[instance]; } else { listed = lists[points.quadBase + instance]; }\n"],
  ["  let e = elementOf(slot);\n  let r = radiusOf(e);\n  let centre = (group.modelView * vec4f(placeOf(slot), 1.0)).xyz;\n",
    "  let e = slot;\n  let r = slotRadius(slot);\n  let centre = (group.modelView * vec4f(placeOf(slot), 1.0)).xyz;\n  if (SEE_THROUGH && !shownThrough(slot, r, centre)) { return AtomOut(vec4f(0.0, 0.0, 0.0, 1.0), vec3f(0.0), 0u); }\n"],
  ["let r = radiusOf(in.element);", "let r = slotRadius(in.element);"],
  ["pigment(colourOf(in.element))", "pigment(slotColour(in.element, colourOf(elementOf(in.element))))"],
  ["fogged(lit, -hit.z), 0.0), group.opacity)", "fogged(lit, -hit.z), 0.0), group.opacity * lookAt(in.element).alpha)"],
], SLOT_DRAWN + /* wgsl */ `
// Which slot laid a pixel's word: its point's (0) or its coverage's (1).
fn ownerOf(clip: vec4f, which: u32) -> u32 { return pixels[2u * (u32(frame.extent.x) * u32(frame.extent.y) + localWord(clip)) + which] - 1u; }
fn shownThrough(slot: u32, r: f32, centre: vec3f) -> bool {
  return letsThrough(lookAt(slot).alpha) && r > 0.0 && !isCut(placeOf(slot)) && r >= points.hideAtom * pixelAt(centre.z) && (!isPerspective() || -centre.z - r >= 0.0);
}
`);

/** The atoms that hide what stands behind them (`wgsl-occlude.ts` `OCCLUDE`), at the radii they are drawn. */
export const valuedOcclude = (code: string): string => changed(code, [["let r = radiusOf(elementOf(slot));", "let r = radiusOf(elementOf(slot)) * lookAt(slot).size;"]]);

/** The sticks listed (`wgsl-sticks.ts` `STICK_LIST`): one with a hidden or a see-through end is not among the solid ones. */
export const valuedStickList = (code: string): string => changed(code, [
  ["  let a = placeOf(slots.x); let b = placeOf(slots.y);\n", "  if (stickAlpha(slots) < 1.0) { return; }\n  let a = placeOf(slots.x); let b = placeOf(slots.y);\n"],
]);

/** The sticks drawn (`wgsl-sticks.ts` `STICK_DRAW`), and with `SEE_THROUGH` those light passes through. */
export const valuedStickDraw = (code: string): string => changed(code, [
  ["  let pair = pairs[sticks[instance]];\n", "  var at = instance;\n  if (!SEE_THROUGH) { at = sticks[instance]; }\n  let pair = pairs[at];\n"],
  ["  @location(5) @interpolate(flat) nearest: f32,\n", "  @location(5) @interpolate(flat) nearest: f32,\n  @location(6) alpha: f32,\n"],
  ["  out.startColor = select(colourOf(ea), STRETCHED_COLOUR, stretched);\n  out.endColor = select(colourOf(eb), STRETCHED_COLOUR, stretched);\n  out.covers = vec2f(radiusOf(ea), radiusOf(eb));\n",
    `  out.startColor = slotColour(slots.x, select(colourOf(ea), STRETCHED_COLOUR, stretched));
  out.endColor = slotColour(slots.y, select(colourOf(eb), STRETCHED_COLOUR, stretched));
  out.covers = vec2f(slotRadius(slots.x), slotRadius(slots.y));
  out.alpha = stickAlpha(slots);
  if (SEE_THROUGH && (!letsThrough(out.alpha) || isCut(placeOf(slots.x)) || isCut(placeOf(slots.y)) || points.stickRadius < points.hideStick * pixelAt(max(out.start.z, out.end.z)))) {
    out.clip = vec4f(0.0, 0.0, 0.0, 1.0);
    return out;
  }
`],
  ["fogged(lit, -hit.z), 0.0), group.opacity)", "fogged(lit, -hit.z), 0.0), group.opacity * in.alpha)"],
], SLOT_DRAWN);
