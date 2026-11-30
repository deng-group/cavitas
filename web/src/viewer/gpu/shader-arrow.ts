import { HEAD_WIDTH } from "../gl/arrows";
import { FREE_ARROW_TEXELS, VECTOR_TEXELS } from "../vectors";
import { BASE, positionsAt } from "./shader-common";
import { LIGHTING } from "./shader-draw";

/**
 * An arrow at an atom: `gl/arrows.ts`'s `arrowMaterial`, one quad over the whole arrow ray-cast to a capped cylinder and a capped cone (Quilez's intersectors). It reads the atom's own row and its site's vector (viewer/vectors.ts), so a million arrows add one vector a site and nothing a row.
 */
export const ARROW = BASE + positionsAt(3) + LIGHTING + /* wgsl */ `
@group(0) @binding(7) var<storage, read> vectors: array<vec4f>;
const ARROW_QUAD = array<vec2f, 4>(vec2f(-0.5, -0.5), vec2f(0.5, -0.5), vec2f(-0.5, 0.5), vec2f(0.5, 0.5));
struct ArrowOut {
  @builtin(position) clip: vec4f,
  @location(0) base: vec3f,
  @location(1) neck: vec3f,
  @location(2) tip: vec3f,
  @location(3) radius: f32,
  @location(4) color: vec3f,
  @location(5) plane: vec3f,
};
// The quad over one arrow from baseWorld to tipWorld: across the view at its middle, grown by how much nearer than the middle its near end stands.
fn arrowOut(vertex: u32, baseWorld: vec3f, tipWorld: vec3f, radius: f32, head: f32, color: vec3f, present: bool) -> ArrowOut {
  let base = (group.modelView * vec4f(baseWorld, 1.0)).xyz;
  let tip = (group.modelView * vec4f(tipWorld, 1.0)).xyz;
  let headRadius = radius * ${HEAD_WIDTH.toFixed(2)};
  let axis = tip - base;
  let span = length(axis);
  let flat = frame.projection[3][3] > 0.5;
  let mid = 0.5 * (base + tip);
  let shown = present && span > 0.5 * pixelAt(mid.z);
  var out: ArrowOut;
  out.base = base; out.tip = tip; out.neck = tip - axis * min(head, 1.0);
  out.radius = select(0.0, radius, shown);
  out.color = color;
  let toEye = select(normalize(-mid), vec3f(0.0, 0.0, 1.0), flat);
  let flat3 = axis - toEye * dot(axis, toEye);
  let other = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(toEye.x) < 0.9);
  let lengthwise = select(normalize(cross(toEye, other)), normalize(flat3), dot(flat3, flat3) > 1e-12);
  let crosswise = cross(toEye, lengthwise);
  let nearest = select(length(mid) / max(length(mid) - 0.5 * span - headRadius, 1e-3), 1.0, flat);
  let grow = min(nearest, 8.0) * 1.05;
  let corner = ARROW_QUAD[vertex];
  var view = mid + lengthwise * corner.y * 2.0 * (0.5 * length(flat3) + headRadius) * grow + crosswise * corner.x * 2.0 * headRadius * grow;
  if (!shown) { view = mid; }
  out.plane = view;
  let clip = frame.projection * vec4f(view, 1.0);
  out.clip = onTile(vec4f(clip.xy, (clip.z + clip.w) * 0.5, clip.w));
  return out;
}
// An arrow at an atom: from the atom's surface along its site's vector.
@vertex fn arrowVertex(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> ArrowOut {
  let placed = atomTexel(instance, 0u); let looks = atomTexel(instance, 1u);
  let siteIndex = u32(placed.x + 0.5);
  let site = siteAt(placed.x);
  let shaft = vectors[siteIndex * ${VECTOR_TEXELS}u];
  let tone = vectors[siteIndex * ${VECTOR_TEXELS}u + 1u];
  let centre = site.xyz + placed.yzw;
  let span3 = length(shaft.xyz);
  let along = select(vec3f(0.0, 0.0, 1.0), shaft.xyz / span3, span3 > 0.0);
  let base = centre + along * looks.x * 0.9;
  return arrowOut(vertex, base, base + shaft.xyz, shaft.w, tone.w, tone.rgb, presenceOf(site) > 0.0 && !farCopy(centre));
}
// An arrow at a point of its own: where it stands, its vector and head, its colour, all in its row.
@vertex fn freeArrowVertex(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> ArrowOut {
  let slot = instance * ${FREE_ARROW_TEXELS}u;
  let placed = rows[slot]; let vector = rows[slot + 1u]; let tone = rows[slot + 2u];
  return arrowOut(vertex, placed.xyz, placed.xyz + vector.xyz, placed.w, vector.w, tone.rgb, true);
}
fn cylinderHit(ro: vec3f, rd: vec3f, pa: vec3f, pb: vec3f, ra: f32) -> vec4f {
  let ba = pb - pa; let oc = ro - pa;
  let baba = dot(ba, ba); let bard = dot(ba, rd); let baoc = dot(ba, oc);
  let k2 = baba - bard * bard;
  let k1 = baba * dot(oc, rd) - baoc * bard;
  let k0 = baba * dot(oc, oc) - baoc * baoc - ra * ra * baba;
  var h = k1 * k1 - k2 * k0;
  if (h < 0.0) { return vec4f(-1.0); }
  h = sqrt(h);
  var t = (-k1 - h) / k2;
  let y = baoc + t * bard;
  if (y > 0.0 && y < baba) { return vec4f(t, (oc + t * rd - ba * y / baba) / ra); }
  if (abs(bard) < 1e-12) { return vec4f(-1.0); }
  t = (select(baba, 0.0, y < 0.0) - baoc) / bard;
  if (abs(k1 + k2 * t) < h) { return vec4f(t, ba * sign(y) / sqrt(baba)); }
  return vec4f(-1.0);
}
fn coneHit(ro: vec3f, rd: vec3f, pa: vec3f, pb: vec3f, ra: f32, rb: f32) -> vec4f {
  let ba = pb - pa; let oa = ro - pa; let ob = ro - pb;
  let m0 = dot(ba, ba); let m1 = dot(oa, ba); let m2 = dot(rd, ba); let m3 = dot(rd, oa);
  let m5 = dot(oa, oa); let m9 = dot(ob, ba);
  if (m1 < 0.0) {
    let q = oa * m2 - rd * m1;
    if (dot(q, q) < ra * ra * m2 * m2) { return vec4f(-m1 / m2, -ba * inverseSqrt(m0)); }
  } else if (m9 > 0.0) {
    let t = -m9 / m2; let q = ob + rd * t;
    if (dot(q, q) < rb * rb) { return vec4f(t, ba * inverseSqrt(m0)); }
  }
  let rr = ra - rb; let hy = m0 + rr * rr;
  let k2 = m0 * m0 - m2 * m2 * hy;
  let k1 = m0 * m0 * m3 - m1 * m2 * hy + m0 * ra * (rr * m2);
  let k0 = m0 * m0 * m5 - m1 * m1 * hy + m0 * ra * (rr * m1 * 2.0 - m0 * ra);
  let h = k1 * k1 - k2 * k0;
  if (h < 0.0) { return vec4f(-1.0); }
  let t = (-k1 - sqrt(h)) / k2;
  let y = m1 + t * m2;
  if (y < 0.0 || y > m0) { return vec4f(-1.0); }
  return vec4f(t, normalize(m0 * (m0 * (oa + t * rd) + rr * ba * ra) - ba * hy * y));
}
struct ArrowLit { @location(0) color: vec4f, @builtin(frag_depth) depth: f32 };
@fragment fn arrowFragment(in: ArrowOut) -> ArrowLit {
  if (in.radius <= 0.0) { discard; }
  let flat = frame.projection[3][3] > 0.5;
  let origin = select(vec3f(0.0), vec3f(in.plane.xy, 0.0), flat);
  let ray = select(normalize(in.plane), vec3f(0.0, 0.0, -1.0), flat);
  var hit = cylinderHit(origin, ray, in.base, in.neck, in.radius);
  let head = coneHit(origin, ray, in.neck, in.tip, in.radius * ${HEAD_WIDTH.toFixed(2)}, 0.0);
  if (head.x > 0.0 && (hit.x < 0.0 || head.x < hit.x)) { hit = head; }
  if (hit.x < 0.0) { discard; }
  let point = origin + ray * hit.x;
  var normal = normalize(hit.yzw);
  if (dot(normal, ray) > 0.0) { normal = -normal; }
  return ArrowLit(vec4f(fogged(pigment(in.color) * lambert(normal), -point.z), group.opacity), depthOf(point));
}
`;
