/** Build and read the geometry shared by drawing and culling. */
import { ATOM_TEXELS, BOND_TEXELS } from "../gl/instances";
import { BASE, BLOCK, positionsAt } from "./shader-common";
const SITES = BASE + positionsAt(3) + /* wgsl */ `
fn viewOf(p: vec3f) -> vec4f { return group.modelView * vec4f(p, 1.0); }

// The size rule and grow are the reader's, as the size rule depends on the zoom.
fn atomShapeOf(row: u32) -> vec4f {
  let slot = row * ${ATOM_TEXELS}u;
  let placed = rows[slot];
  var radius = rows[slot + 1u].x;
  let site = siteAt(placed.x);
  if (group.siteRadius > 0.5) { radius = max(0.0, radius + siteSample(placed.x + 1.0).x); }
  // An atom with no opacity (a layer's visibility channel) is absent, as in gl/imposters.ts: it hides nothing behind it.
  return vec4f(site.xyz + placed.yzw, select(ABSENT, radius, shownPresenceOf(site) > 0.0 && rows[slot + 2u].x > 0.0));
}

fn buriedIn(atom: f32, aside: f32, r: f32) -> f32 { return sqrt(max(atom * atom - (aside + r) * (aside + r), 0.0)); }
fn shownOf(fractions: vec2f, covers: vec2f, whole: vec3f, wholeEnd: vec3f, aside: f32, r: f32) -> vec2f {
  let span = length(wholeEnd - whole);
  if (group.trim < 0.5 || span < 1e-6) { return fractions; }
  let buried = vec2f(buriedIn(covers.x, aside, r), buriedIn(covers.y, aside, r));
  return vec2f(max(fractions.x, buried.x / span), min(fractions.y, 1.0 - buried.y / span));
}
fn stickShapeOf(row: u32) -> array<vec4f, 4> {
  let slot = row * ${BOND_TEXELS}u;
  let joins = rows[slot]; let near = rows[slot + 1u]; let far = rows[slot + 2u];
  let nearLook = rows[slot + 3u]; let farLook = rows[slot + 4u]; let guide = rows[slot + 5u]; let covers = rows[slot + 6u];
  let lateral = near.w;
  let first = siteAt(joins.x); let second = siteAt(joins.y);
  let whole = first.xyz + near.xyz;
  let wholeEnd = second.xyz + far.xyz;
  let present = min(presenceOf(first), presenceOf(second));
  let worldAxis = wholeEnd - whole;
  let lanes = abs(lateral) > 0.0 && length(worldAxis) > 1e-6;
  var shift = vec3f(0.0);
  if (lanes && far.w >= 0.0) {
    let toward = siteAt(far.w).xyz + guide.xyz - whole;
    let normal = cross(worldAxis, toward);
    let side = cross(worldAxis, normal);
    let off = select(0.0, length(cross(normalize(worldAxis), normalize(toward))), length(toward) > 1e-6);
    if (off > 0.1 && length(side) > 1e-6) { shift = normalize(side) * lateral; }
  }
  let radius = select(0.0, joins.z + group.grow, present > 0.0 && joins.w > 0.0);
  let shown = shownOf(vec2f(nearLook.w, farLook.w), covers.xy, whole + shift, wholeEnd + shift, abs(lateral), radius);
  return array<vec4f, 4>(vec4f(whole + shift, radius), vec4f(wholeEnd + shift, present), vec4f(nearLook.w, farLook.w, shown),
    vec4f(shift, select(0.0, lateral, lanes)));
}
`;

/** Each row's shape, once a frame, for the draws and the culling test to read (`ATOM_SHAPE`, `STICK_SHAPE`). */
export const SHAPE = SITES + /* wgsl */ `
struct Rows { kind: u32, count: u32 };
@group(0) @binding(7) var<storage, read_write> shapes: array<vec4f>;
@group(0) @binding(8) var<uniform> batch: Rows;
// Each block of rows' box in the mesh's own space, lowest corner then highest: every row's reach inside it.
@group(0) @binding(9) var<storage, read_write> bounds: array<vec4f>;
var<workgroup> lowest: array<vec3f, ${BLOCK}>;
var<workgroup> highest: array<vec3f, ${BLOCK}>;
@compute @workgroup_size(${BLOCK}) fn shape(@builtin(local_invocation_index) lane: u32,
    @builtin(workgroup_id) at: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let block = at.x + at.y * groups.x;
  let row = block * ${BLOCK}u + lane;
  var low = vec3f(3.0e38);
  var high = vec3f(-3.0e38);
  if (row < batch.count) {
    if (batch.kind == 0u) {
      let atom = atomShapeOf(row);
      shapes[row * ATOM_SHAPE] = atom;
      low = atom.xyz - drawnRadius(atom.w);
      high = atom.xyz + drawnRadius(atom.w);
    } else {
      let stick = stickShapeOf(row);
      for (var at = 0u; at < STICK_SHAPE; at += 1u) { shapes[row * STICK_SHAPE + at] = stick[at]; }
      // Its ends, its radius, and the widest a lane the camera turns can stand off them.
      let reach = stick[0].w + abs(stick[3].w);
      low = min(stick[0].xyz, stick[1].xyz) - reach;
      high = max(stick[0].xyz, stick[1].xyz) + reach;
    }
  }
  lowest[lane] = low;
  highest[lane] = high;
  workgroupBarrier();
  for (var step = ${BLOCK / 2}u; step > 0u; step >>= 1u) {
    if (lane < step) {
      lowest[lane] = min(lowest[lane], lowest[lane + step]);
      highest[lane] = max(highest[lane], highest[lane + step]);
    }
    workgroupBarrier();
  }
  if (lane == 0u && block * ${BLOCK}u < batch.count) {
    bounds[block * 2u] = vec4f(lowest[0], 0.0);
    bounds[block * 2u + 1u] = vec4f(highest[0], 0.0);
  }
}
`;

/**
 * A cavity's badge: `gl/labels.ts`'s `badgeMaterial`, a quad of its own size in pixels, stood off its marker towards
 * the eye, textured from the badge atlas; one held in front writes a depth nearer than anything in the scene.
 */
export const BADGE = SITES + /* wgsl */ `
@group(0) @binding(7) var atlas: texture_2d<f32>;
@group(0) @binding(8) var atlasSampler: sampler;
const BADGE_TEXELS = 3u;
const QUAD = array<vec2f, 4>(vec2f(-0.5, -0.5), vec2f(0.5, -0.5), vec2f(-0.5, 0.5), vec2f(0.5, 0.5));
struct BadgeOut {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
  @location(1) rect: vec4f,
  @location(2) alpha: f32,
  @location(3) depth: f32,
  @location(4) own: f32,
};
@vertex fn badgeVertex(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> BadgeOut {
  let placed = rows[instance * BADGE_TEXELS]; let sized = rows[instance * BADGE_TEXELS + 1u]; let far = rows[instance * BADGE_TEXELS + 2u];
  let corner = QUAD[vertex];
  let site = siteAt(placed.x);
  var centre = site.xyz + placed.yzw;
  let present = shownPresenceOf(site);
  let away = group.eye - centre;
  centre += away * (far.z * 1.04 / max(length(away), 1e-4));
  let view = viewOf(centre);
  var clip = frame.projection * view;
  clip = vec4f(clip.xy + corner * sized.xy * 2.0 / group.screen * clip.w, (clip.z + clip.w) * 0.5, clip.w);
  var haze = 1.0;
  if (group.fogLevel > 0.0) {
    let t = clamp((-view.z - group.fogNear) / max(group.fogFar - group.fogNear, 1e-6), 0.0, 1.0) * group.fogLevel;
    haze = exp(-t * t);
  }
  var out: BadgeOut;
  out.clip = onTile(clip);
  out.rect = vec4f(sized.zw, far.xy);
  out.uv = mix(sized.zw, far.xy, corner + 0.5);
  out.alpha = far.w * present * haze;
  out.depth = clamp((-view.z - 1.0) / 799.0, 0.0, 1.0);
  out.own = depthOf(view.xyz);
  return out;
}
// three's linearToOutputTexel for an sRGB output.
fn encoded(linear: vec3f) -> vec3f {
  return select(pow(linear, vec3f(0.41666)) * 1.055 - vec3f(0.055), linear * 12.92, linear <= vec3f(0.0031308));
}
struct Inked { @location(0) color: vec4f, @builtin(frag_depth) depth: f32 };
@fragment fn badgeFragment(in: BadgeOut) -> Inked {
  let uv = clamp(in.uv, in.rect.xy + 0.5 * group.texel, in.rect.zw - 0.5 * group.texel);
  var color = textureSampleLevel(atlas, atlasSampler, uv, 0.0);
  color.a *= in.alpha;
  if (color.a < group.alphaTest || color.a <= 0.0) { discard; }
  return Inked(vec4f(encoded(color.rgb), color.a), select(in.own, 1e-4 * in.depth, group.inFront > 0.5));
}
`;

/** Floats a vertex takes in a surface's or a line set's packed attributes, by `Group.packing`. */
export const VERTEX_FLOATS = [3, 6, 19, 9] as const;

/**
 * A coordination hull's triangles (`surfaceMaterial`) or the cell's wire frame (`lineMaterial`): attributes packed
 * per vertex (`VERTEX_FLOATS`: a line's position; a surface's position and normal; a hull that follows the played
 * frame adds its triangle's three sites, their offsets, and which corner the vertex is; a mesh with a colour a vertex
 * adds that colour). A surface drawn on both sides is lit, where its back is seen, by its normal turned to the eye. Depth is written as the
 * imposters write it, so every surface in a WebGPU frame is ordered on one scale.
 */
export const SURFACE = SITES + /* wgsl */ `
@group(0) @binding(7) var<storage, read> vertices: array<f32>;
struct SurfaceOut {
  @builtin(position) clip: vec4f,
  @location(0) normal: vec3f,
  @location(1) viewZ: f32,
  @location(2) color: vec3f,
};
fn triple(at: u32) -> vec3f { return vec3f(vertices[at], vertices[at + 1u], vertices[at + 2u]); }
@vertex fn surfaceVertex(@builtin(vertex_index) index: u32) -> SurfaceOut {
  let stride = select(select(select(3u, 6u, group.packing == 1u), 19u, group.packing == 2u), 9u, group.packing == 3u);
  let base = index * stride;
  var position = triple(base);
  var normal = select(vec3f(0.0, 0.0, 1.0), triple(base + 3u), group.packing >= 1u);
  if (group.packing == 2u && group.useSites > 0.5) {
    let sites = triple(base + 6u);
    let a = siteAt(sites.x).xyz + triple(base + 9u);
    let b = siteAt(sites.y).xyz + triple(base + 12u);
    let c = siteAt(sites.z).xyz + triple(base + 15u);
    let corner = vertices[base + 18u];
    position = select(select(c, b, corner < 1.5), a, corner < 0.5);
    let facing = cross(b - a, c - a);
    if (dot(facing, facing) > 0.0) { normal = facing; }
  }
  let view = viewOf(position);
  let clip = frame.projection * view;
  var out: SurfaceOut;
  out.clip = onTile(vec4f(clip.xy, (clip.z + clip.w) * 0.5, clip.w));
  out.normal = normalize((group.modelView * vec4f(normal, 0.0)).xyz);
  out.viewZ = view.z;
  out.color = select(group.tint, triple(base + 6u), group.packing == 3u);
  return out;
}
struct Painted { @location(0) color: vec4f, @builtin(frag_depth) depth: f32 };
fn hazed(color: vec3f, viewDepth: f32) -> vec3f {
  if (group.fogLevel <= 0.0) { return color; }
  let span = max(group.fogFar - group.fogNear, 1e-6);
  let t = clamp((viewDepth - group.fogNear) / span, 0.0, 1.0) * group.fogLevel;
  return mix(color, group.fogColor, 1.0 - exp(-t * t));
}
@fragment fn surfaceFragment(in: SurfaceOut, @builtin(front_facing) front: bool) -> Painted {
  let raw = max(dot(select(-1.0, 1.0, front) * normalize(in.normal), group.lightDirection), 0.0);
  let lit = mix(in.color, group.tint, group.tinted) * (group.lightFloor + raw * (1.0 - group.lightFloor));
  return Painted(vec4f(hazed(lit, -in.viewZ), group.opacity), depthOf(vec3f(0.0, 0.0, in.viewZ)));
}
@fragment fn lineFragment(in: SurfaceOut) -> Painted {
  return Painted(vec4f(hazed(group.tint, -in.viewZ), group.opacity), depthOf(vec3f(0.0, 0.0, in.viewZ)));
}
`;

/** The shapes, read back as the draws and the culling test want them. */
export const STORED = BASE + /* wgsl */ `
@group(0) @binding(3) var<storage, read> shapes: array<vec4f>;
fn viewed(p: vec3f) -> vec3f { return (group.modelView * vec4f(p, 1.0)).xyz; }
// An atom under the size rule at this zoom is drawn with radius 0, which is not drawn.
fn atomWhole(row: u32) -> AtomShape {
  let stored = shapes[row * ATOM_SHAPE];
  let centre = viewed(stored.xyz);
  let small = stored.w < group.hideBelow * pixelAt(centre.z);
  return AtomShape(centre, select(0.0, drawnRadius(stored.w), !small));
}
// An atom the splat pass draws (gpu/splat.ts) has no quad.
fn splats(shape: AtomShape) -> bool {
  return group.splatBelow > 0.0 && shape.radius > 0.0 && shape.radius <= group.splatBelow * pixelAt(shape.centre.z);
}
fn atomShape(row: u32) -> AtomShape {
  let whole = atomWhole(row);
  return AtomShape(whole.centre, select(whole.radius, 0.0, splats(whole)));
}
// The view-space point at the centre of a fragment's pixel, whatever point in the pixel the rasterizer reports: every
// row is shaded once there and written to the samples it covers, the rule culling relies on.
// The direction, from the camera, of the ray through the centre of a fragment's pixel under perspective.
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
// A lane no third atom fixes is turned by the camera: spread across the screen, so a double bond reads as two.
fn stickShape(row: u32) -> StickShape {
  let a = shapes[row * STICK_SHAPE]; let b = shapes[row * STICK_SHAPE + 1u];
  let at = shapes[row * STICK_SHAPE + 2u]; let lane = shapes[row * STICK_SHAPE + 3u];
  var start = viewed(a.xyz); var end = viewed(b.xyz);
  var shown = at.zw;
  // Under perspective an atom reaching the camera's plane has no quad that bounds it, so nothing is trimmed into it.
  if (isPerspective()) {
    let covers = rows[row * ${BOND_TEXELS}u + 6u];
    if (-start.z <= BOUNDED * covers.x) { shown.x = at.x; }
    if (-end.z <= BOUNDED * covers.y) { shown.y = at.y; }
  }
  var out: StickShape;
  let guided = any(lane.xyz != vec3f(0.0));
  if (guided) {
    let shift = (group.modelView * vec4f(lane.xyz, 0.0)).xyz;
    out.startAtom = start - shift;
    out.endAtom = end - shift;
  } else {
    out.startAtom = start;
    out.endAtom = end;
    if (lane.w != 0.0) {
      let side = cross(mix(start, end, at.y) - mix(start, end, at.x), vec3f(0.0, 0.0, 1.0));
      if (length(side) > 1e-6) {
        let shift = normalize(side) * lane.w;
        start += shift;
        end += shift;
      }
    }
  }
  out.start = mix(start, end, at.x);
  out.end = mix(start, end, at.y);
  out.shownStart = mix(start, end, shown.x);
  out.shownEnd = mix(start, end, shown.y);
  out.radius = a.w;
  out.present = b.w;
  // Judged at its nearer end, as cylinderMaterial does.
  out.drawn = !(group.stickRadius < group.hideBelow * pixelAt(max(out.start.z, out.end.z))) && shown.x < shown.y;
  return out;
}
`;

