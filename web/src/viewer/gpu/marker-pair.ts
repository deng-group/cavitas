/**
 * A repeated cavity marker's hairline border and its fill drawn as one quad (`spec/rendering/webgpu.md`, "Marker
 * pairs"). A large repeat draws its markers' borders as one mesh and their fills as another, each a quad a marker at
 * the marker's centre plane; the border is a line at the silhouette, so most of its quad shades nothing. Here a pair of
 * those meshes, whose rows place the same markers in the same order, is drawn once at the fill's place in the order:
 * each fragment lights both shells and lays the fill over the border in one blend, the same over-composite the two
 * draws made one after the other. Only where markers overlap does the order of their layers change.
 */
import { LessEqualDepth } from "three";
import type { Item } from "./drawer-context";
import { FRAME_GROUP, VIEW } from "./shader-common";
import { ATOM_TEXELS } from "../gl/instances";
import { BLUR, PROFILE } from "../gl/imposters";

/** Markers the pairing starts from: the meshes a large repeat draws flat (`FLAT_MARKERS` in `gpu/scene-items.ts`). */
const valueOf = (item: Item, name: string): number => (item.material.uniforms[name]?.value as number | undefined) ?? 0;

const pairable = (item: Item): boolean => {
  const m = item.material;
  return item.kind === "atoms" && Boolean(item.flat) && m.transparent && !m.depthWrite && m.colorWrite && m.depthTest &&
    m.depthFunc === LessEqualDepth && !m.stencilWrite && !m.uniforms.sectorRows && !m.uniforms.partsDepth &&
    valueOf(item, "backFace") < 0.5;
};

const aligned = new WeakMap<object, WeakMap<object, string>>();

/** Whether two meshes' rows place the same markers in the same order: every row's site and offset alike. */
function samePlaces(a: Item, b: Item): boolean {
  const first = a.rows as Item["rows"] & object, second = b.rows as Item["rows"] & object;
  const stamp = `${first.version} ${second.version} ${a.count}`;
  let known = aligned.get(first);
  if (!known) aligned.set(first, (known = new WeakMap()));
  const was = known.get(second);
  if (was !== undefined) return was === `${stamp} yes`;
  const left = (first.image as { data: Float32Array }).data, right = (second.image as { data: Float32Array }).data;
  let same = left.length >= a.count * ATOM_TEXELS * 4 && right.length >= b.count * ATOM_TEXELS * 4;
  for (let row = 0; same && row < a.count; row += 1) {
    const at = row * ATOM_TEXELS * 4;
    same = left[at] === right[at] && left[at + 1] === right[at + 1] && left[at + 2] === right[at + 2] && left[at + 3] === right[at + 3];
  }
  known.set(second, `${stamp} ${same ? "yes" : "no"}`);
  return same;
}

/**
 * In the translucent draw order `order` (indices into `items`), each fill that takes a border with it, keyed by the
 * fill's index, and the borders so taken: a line-profile border before a fill of another profile, both pairable, as
 * many rows, the same places, reading the same position frames.
 */
export function markerPairs(items: readonly Item[], order: readonly number[], samePositions: (a: Item, b: Item) => boolean):
    { pairs: Map<number, number>; taken: Set<number> } {
  const pairs = new Map<number, number>(), taken = new Set<number>();
  order.forEach((border, at) => {
    const line = items[border];
    if (!pairable(line) || valueOf(line, "profile") !== PROFILE.line) return;
    for (const fill of order.slice(at + 1)) {
      const other = items[fill];
      if (pairs.has(fill) || !pairable(other) || valueOf(other, "profile") === PROFILE.line || other.count !== line.count) continue;
      if (!samePositions(line, other) || !samePlaces(line, other)) continue;
      pairs.set(fill, border);
      taken.add(border);
      return;
    }
  });
  return { pairs, taken };
}

/**
 * The pair's shader: `group` and its rows and shapes are the border's, `partner` and its the fill's. `listed`: the
 * rows drawn may be a list (`gpu/near-rows.ts`), where the border's group says so; one more storage buffer a vertex.
 */
export const markerPair = (listed: boolean): string => FRAME_GROUP + /* wgsl */ `
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<uniform> group: Group;
@group(0) @binding(2) var<storage, read> rows: array<vec4f>;
@group(0) @binding(3) var<storage, read> shapes: array<vec4f>;
@group(0) @binding(4) var<uniform> partner: Group;
@group(0) @binding(5) var<storage, read> partnerRows: array<vec4f>;
@group(0) @binding(6) var<storage, read> partnerShapes: array<vec4f>;
@group(0) @binding(7) var<storage, read> positionsBefore: array<vec4f>;
@group(0) @binding(8) var<storage, read> positionsFrom: array<vec4f>;
@group(0) @binding(9) var<storage, read> positionsTo: array<vec4f>;
@group(0) @binding(10) var<storage, read> positionsAfter: array<vec4f>;
${listed ? "@group(0) @binding(11) var<storage, read> pairList: array<u32>;" : ""}
fn pairRow(instance: u32) -> u32 { ${listed ? "return select(instance, pairList[instance], group.listed == 1u);" : "return instance;"} }
` + VIEW + /* wgsl */ `
// gpu/shader-common.ts positionsAt's site presence, as one group weighs the frames: 1 for rows that name no site.
fn presenceBy(g: Group, index: f32) -> f32 {
  if (g.useSites < 0.5) { return 1.0; }
  let at = u32(index + 0.5);
  var site: vec4f;
  if (g.curved < 0.5) {
    site = positionsFrom[at];
    if (g.phase != 0.0) { site = mix(positionsFrom[at], positionsTo[at], g.phase); }
  } else {
    site = vec4f(0.0);
    if (g.weights.x != 0.0) { site += g.weights.x * positionsBefore[at]; }
    if (g.weights.y != 0.0) { site += g.weights.y * positionsFrom[at]; }
    if (g.weights.z != 0.0) { site += g.weights.z * positionsTo[at]; }
    if (g.weights.w != 0.0) { site += g.weights.w * positionsAfter[at]; }
  }
  let present = clamp(site.w, 0.0, 1.0);
  if (g.easedPresence > 0.5) { return present * present * (3.0 - 2.0 * present); }
  return present;
}
const QUAD = array<vec2f, 4>(vec2f(-0.5, -0.5), vec2f(0.5, -0.5), vec2f(-0.5, 0.5), vec2f(0.5, 0.5));
struct Shell { centre: vec3f, radius: f32 };
// A row's texel past its offset, where its group's rows may be kept compact (gpu/copy-rows.ts): its site, look and shade.
fn lineTexel(row: u32, t: u32) -> vec4f {
  return select(rows[row * ${ATOM_TEXELS}u + t], rows[group.copies + (row / max(group.copies, 1u)) * ${ATOM_TEXELS}u + t], group.copies > 0u);
}
fn fillTexel(row: u32, t: u32) -> vec4f {
  return select(partnerRows[row * ${ATOM_TEXELS}u + t], partnerRows[partner.copies + (row / max(partner.copies, 1u)) * ${ATOM_TEXELS}u + t], partner.copies > 0u);
}
// gpu/shader-shapes.ts atomWhole for a group's stored shape: in view space, radius 0 under the size rule or absent.
fn shellOf(g: Group, stored: vec4f) -> Shell {
  let centre = (g.modelView * vec4f(stored.xyz, 1.0)).xyz;
  let grown = select(0.0, stored.w + g.grow, stored.w >= 0.0);
  return Shell(centre, select(0.0, grown, !(stored.w < g.hideBelow * pixelAt(centre.z))));
}
struct PairOut {
  @builtin(position) clip: vec4f,
  @location(0) lineCentre: vec3f,
  @location(1) fillCentre: vec3f,
  @location(2) lineColor: vec3f,
  @location(3) fillColor: vec3f,
  // Radius, alpha and veil: the border's, then the fill's.
  @location(4) line: vec3f,
  @location(5) fill: vec3f,
};
@vertex fn pairVertex(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> PairOut {
  let row = pairRow(instance);
  let line = shellOf(group, shapes[row]);
  let fill = shellOf(partner, partnerShapes[row]);
  let lineHalf = line.radius * sphereHalf(line.centre, line.radius);
  let fillHalf = fill.radius * sphereHalf(fill.centre, fill.radius);
  let centre = select(fill.centre, line.centre, lineHalf > fillHalf);
  let view = vec4f(centre.xy + QUAD[vertex] * max(lineHalf, fillHalf) * 2.0, centre.z, 1.0);
  let clip = frame.projection * view;
  var out: PairOut;
  out.clip = onTile(vec4f(clip.xy, (clip.z + clip.w) * 0.5, clip.w));
  out.lineCentre = line.centre;
  out.fillCentre = fill.centre;
  out.lineColor = lineTexel(row, 1u).yzw;
  out.fillColor = fillTexel(row, 1u).yzw;
  // A far copy's marker is not drawn while a moving frame is drawn smaller (gpu/shader-common.ts farCopy).
  let shown = select(1.0, 0.0, farCopy(shapes[row].xyz));
  out.line = vec3f(line.radius, shown * lineTexel(row, 2u).x * presenceBy(group, lineTexel(row, 0u).x), lineTexel(row, 2u).y);
  out.fill = vec3f(fill.radius, shown * fillTexel(row, 2u).x * presenceBy(partner, fillTexel(row, 0u).x), fillTexel(row, 2u).y);
  if (shown == 0.0) { out.clip = vec4f(2.0, 2.0, 2.0, 1.0); }
  return out;
}
fn rayOf(position: vec4f) -> vec3f {
  let P = frame.projection;
  let pixel = pictureOf(position);
  let ndc = vec2f(pixel.x / frame.size.x * 2.0 - 1.0, 1.0 - pixel.y / frame.size.y * 2.0);
  return normalize(vec3f((ndc.x + P[2][0]) / P[0][0], (ndc.y + P[2][1]) / P[1][1], -1.0));
}
fn centreOf(position: vec4f) -> vec2f {
  let P = frame.projection;
  let pixel = pictureOf(position);
  let ndc = vec2f(pixel.x / frame.size.x * 2.0 - 1.0, 1.0 - pixel.y / frame.size.y * 2.0);
  return vec2f((ndc.x - P[3][0]) / P[0][0], (ndc.y - P[3][1]) / P[1][1]);
}
// gpu/shader-draw.ts atomLit for one shell lit by its own group, as colour and alpha; alpha 0 off its disc.
fn shellLit(g: Group, clip: vec4f, centre: vec3f, color: vec3f, shape: vec3f) -> vec4f {
  let radius = shape.x;
  if (radius <= 0.0 || shape.y <= 0.0) { return vec4f(0.0); }
  let ray = select(vec3f(0.0, 0.0, -1.0), rayOf(clip), isPerspective());
  let beside = select(vec3f(centreOf(clip), centre.z), ray * dot(centre, ray), isPerspective());
  let aside = beside - centre;
  let root = radius * radius - dot(aside, aside);
  if (root < 0.0) { return vec4f(0.0); }
  let hit = beside - ray * sqrt(root);
  let normal = (hit - centre) / radius;
  let raw = max(dot(normal, g.lightDirection), 0.0);
  var lit = mix(color, g.tint, g.tinted) * (g.lightFloor + raw * (1.0 - g.lightFloor));
  if (abs(g.profile - 3.0) <= 0.5) {
    let fragCoord = vec2f(clip.x + frame.origin.x, frame.size.y - clip.y - frame.origin.y);
    let speck = fract(sin(dot(fragCoord, vec2f(12.9898, 78.233))) * 43758.545);
    lit = clamp(lit + (speck - 0.5) * ${BLUR.noise.toFixed(3)}, vec3f(0.0), vec3f(1.0));
  }
  if (g.fogLevel > 0.0) {
    let t = clamp((-hit.z - g.fogNear) / max(g.fogFar - g.fogNear, 1e-6), 0.0, 1.0) * g.fogLevel;
    lit = mix(lit, g.fogColor, 1.0 - exp(-t * t));
  }
  lit = mix(lit, g.fogColor, 1.0 - (1.0 - shape.z) * (1.0 - g.veil));
  var share = 1.0;
  if (g.profile >= 0.5 && g.profile <= 2.5) {
    let facing = abs(dot(normal, ray));
    let radius2 = 1.0 - facing * facing;
    if (g.profile > 1.5) {
      let off = sqrt(radius2) - ${BLUR.ring.toFixed(4)};
      share = exp(-off * off / (2.0 * ${BLUR.ringSigma.toFixed(4)} * ${BLUR.ringSigma.toFixed(4)}));
    } else {
      share = min(${BLUR.gain.toFixed(3)} * exp(-radius2 / (2.0 * ${BLUR.sigma.toFixed(3)} * ${BLUR.sigma.toFixed(3)})), 1.0 / max(g.opacity, 1e-3));
    }
  }
  return vec4f(lit, shape.y * g.opacity * share);
}
// The fill laid over the border in one blend: (src-alpha, one-minus-src-alpha) of this colour and alpha leaves what
// the border's draw and then the fill's left.
@fragment fn pairFragment(in: PairOut) -> @location(0) vec4f {
  let line = shellLit(group, in.clip, in.lineCentre, in.lineColor, in.line);
  let fill = shellLit(partner, in.clip, in.fillCentre, in.fillColor, in.fill);
  let alpha = 1.0 - (1.0 - fill.a) * (1.0 - line.a);
  if (alpha <= 0.0) { discard; }
  return vec4f((fill.rgb * fill.a + line.rgb * line.a * (1.0 - fill.a)) / alpha, alpha);
}
`;
