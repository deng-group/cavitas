/** `gl/ribbon.ts` in WGSL: a stretch's strip placed on the card from the points about it, and its cuts closed. */
import { PIECE_TEXELS, RIBBON } from "../../engine/layers/rows";
import { FACES, SIDES, STEPS } from "../ribbon-strip";

export const RIBBON_SHADER = /* wgsl */ `
struct PieceOut {
  @builtin(position) clip: vec4f,
  @location(0) view: vec3f,
  @location(1) centre: vec3f,
  @location(2) wide: vec3f,
  @location(3) thin: vec3f,
  @location(4) along: vec3f,
  @location(5) section: vec2f,
  @location(6) half: vec2f,
  @location(7) slope: vec2f,
  @location(8) share: f32,
  @location(9) @interpolate(flat) square: f32,
  @location(10) @interpolate(flat) face: f32,
  @location(11) @interpolate(flat) values: vec2f,
};
fn beside(start: vec3f, end: vec3f, guide: vec3f) -> vec3f {
  let line = normalize(end - start);
  var off = guide - start;
  off -= line * dot(off, line);
  if (dot(off, off) < 1e-6) { off = cross(line, select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(line.x) < 0.7)); }
  return normalize(off);
}
fn leaving(way: vec3f, chord: vec3f) -> vec3f {
  let span = length(chord);
  return way * 2.0 * span / max(1.0 + dot(way, chord) / span, 1.0);
}
@vertex fn pieceVertex(@builtin(vertex_index) corner: u32, @builtin(instance_index) instance: u32) -> PieceOut {
  let count = u32(piece.rowCount);
  let row = instance % count;
  let side = corner % ${SIDES}u;
  let face = select((corner - ${FACES}u) / ${SIDES}u + 1u, 0u, corner < ${FACES}u);
  let s = select(f32(face) - 1.0, f32(corner / ${SIDES}u) / ${STEPS}.0, face == 0u);
  let t = 1.0 - s;
  var out: PieceOut;
  out.clip = vec4f(2.0, 2.0, 2.0, 1.0);
  let sizes = lookOf(row, 2u);
  let look = lookOf(row, 3u);
  let flags = u32(look.w + 0.5);
  if ((flags & ${RIBBON.after}u) == 0u) { return out; }
  let before = (flags & ${RIBBON.before}u) != 0u;
  let beyond = (flags & ${RIBBON.beyond}u) != 0u;
  let square = (flags & ${RIBBON.square}u) != 0u;
  if ((face == 1u && (flags & ${RIBBON.start}u) == 0u) || (face == 2u && (flags & ${RIBBON.end}u) == 0u)) { return out; }
  out.square = select(0.0, 1.0, square);
  out.face = select(select(1.0, -1.0, face == 1u), 0.0, face == 0u);

  let b = endOf(row, 0u); let c = endOf(row + 1u, 0u);
  if (min(b.w, c.w) <= 0.0) { return out; }
  var a = 2.0 * b.xyz - c.xyz; var d = 2.0 * c.xyz - b.xyz;
  if (before) { a = endOf(row - 1u, 0u).xyz; }
  if (beyond) { d = endOf(row + 2u, 0u).xyz; }
  let start = mix(b.xyz, (a + 2.0 * b.xyz + c.xyz) * 0.25, look.z);
  let end = mix(c.xyz, (b.xyz + 2.0 * c.xyz + d) * 0.25, lookOf(row + 1u, 3u).z);
  let chord = end - start;
  if (dot(chord, chord) < 1e-8) { return out; }
  out.values = vec2f(sizes.z, lookOf(row + 1u, 2u).z);

  let own = beside(b.xyz, c.xyz, endOf(row, 1u).xyz);
  var earlier = own; var later = own;
  if (before) { earlier = beside(a, b.xyz, endOf(row - 1u, 1u).xyz); }
  if (beyond) { later = beside(c.xyz, d, endOf(row + 1u, 1u).xyz); }
  if (dot(earlier, own) < 0.0) { earlier = -earlier; }
  if (dot(later, own) < 0.0) { later = -later; }

  var departs = normalize(c.xyz - a + 1e-6 * chord);
  var arrives = normalize(d - b.xyz + 1e-6 * chord);
  let line = normalize(chord);
  if (!before && beyond) { departs = 2.0 * line * dot(line, arrives) - arrives; }
  if (before && !beyond) { arrives = 2.0 * line * dot(line, departs) - departs; }
  let leave_ = leaving(departs, chord);
  let arrive = leaving(arrives, chord);
  let centre = start * (t * t * (1.0 + 2.0 * s)) + leave_ * (s * t * t) + end * (s * s * (3.0 - 2.0 * s)) - arrive * (s * s * t);
  let rate = 6.0 * s * t * chord + leave_ * (t * (1.0 - 3.0 * s)) + arrive * (s * (3.0 * s - 2.0));
  let speed = max(length(rate), 1e-6);
  let along = rate / speed;
  var wide = earlier * (0.5 * t * t) + own * (0.5 + s * t) + later * (0.5 * s * s);
  wide = normalize(wide - along * dot(wide, along));
  let thin = cross(along, wide);

  let share = select(s * s * (3.0 - 2.0 * s), s, square);
  let pace = select(6.0 * s * t, 1.0, square);
  let first = 0.5 * piece.head * vec2f(sizes.x, look.x);
  let last = 0.5 * piece.head * vec2f(sizes.y, look.y);
  out.half = mix(first, last, share);
  out.slope = (last - first) * pace / speed;
  let angle = f32(side) * ${(2 * Math.PI / SIDES).toPrecision(9)};
  out.section = vec2f(cos(angle), sin(angle));
  if (square) { out.section /= max(abs(out.section.x), abs(out.section.y)); }
  let place = centre + wide * (out.section.x * out.half.x) + thin * (out.section.y * out.half.y);
  let image = imageOf(instance / count, b.xyz, c.xyz, max(max(first.x, last.x), max(first.y, last.y)));
  if (image.w < 0.5) { return out; }
  out.centre = (group.modelView * vec4f(centre + image.xyz + piece.travel, 1.0)).xyz;
  out.view = (group.modelView * vec4f(place + image.xyz + piece.travel, 1.0)).xyz;
  out.wide = turnedOf(wide);
  out.thin = turnedOf(thin);
  out.along = turnedOf(along);
  out.share = s;
  out.clip = clipped(out.view);
  return out;
}
fn pieceLit(in: PieceOut) -> Lit {
  sight = select(vec3f(0.0, 0.0, -1.0), normalize(in.view), isPerspective());
  sightFrom = in.view;
  if (!cut()) { discard; }
  let square = in.square > 0.5;
  let round = normalize(in.section);
  var section = normalize(round / in.half);
  if (square) { section = select(vec2f(0.0, sign(in.section.y)), vec2f(sign(in.section.x), 0.0), abs(in.section.x) > abs(in.section.y)); }
  var normal = normalize(in.along) * in.face;
  if (in.face == 0.0) { normal = normalize(section.x * in.wide + section.y * in.thin - in.along * dot(section * select(round, section, square), in.slope)); }
  var met = in.view;
  var opened = false;
  if (enter > -1e29 && enter < 0.0 && dot(normal, sight) > 0.0) {
    let within = in.view + sight * enter - in.centre;
    let at = vec2f(dot(within, in.wide), dot(within, in.thin)) / in.half;
    opened = select(length(at), max(abs(at.x), abs(at.y)), square) <= 1.0 && abs(dot(within, in.along)) < 4.0;
    if (opened) { met += sight * enter; normal = face; }
  }
  if (!opened && (enter > 0.0 || leave < 0.0)) { discard; }
  let value = select(mix(in.values.x, in.values.y, in.share), select(in.values.y, in.values.x, in.share < 0.5), piece.painted > 1.5);
  return Lit(vec4f(fogged(paintOf(value) * lambert(normal), -met.z), group.opacity), depthOf(met) - piece.layerBias);
}
`;
export const RIBBON_ROW_NUMBER = `u32(rows[row * ${PIECE_TEXELS}u + 2u].w + 0.5) + u32(s + 0.5)`;
