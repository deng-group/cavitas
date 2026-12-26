import { DoubleSide, FrontSide, GLSL3, ShaderMaterial, Vector2, Vector3, Vector4, type ShaderMaterialParameters, type Texture } from "three";
import { ATOM_TEXELS, BOND_TEXELS, CORNERS, ROW_WIDTH } from "./instances";
import { stickQuad } from "./stick-quad";
import { SPHERE_QUAD } from "./sphere-quad";
import { ATOM_LOOK } from "../atom-values-shader";

/**
 * Spheres and sticks drawn as rays rather than as triangles.
 *
 * **A tessellated sphere is the wrong primitive here and the reason is not
 * speed.** Two spheres that overlap have to intersect in a circle, and a stick
 * entering a sphere has to disappear at the sphere's true surface — with
 * triangles both become faceted, and at the atom sizes this viewer draws the
 * facets are visible. An imposter draws one quad per atom and solves the
 * ray-sphere intersection per fragment, so the silhouette is exact at every
 * zoom and the intersections are exact because they happen in the depth buffer
 * at the real surface. It is also, incidentally, four vertices an atom instead
 * of several hundred.
 *
 * **The whole thing rests on `gl_FragDepth`,** which is core in GLSL ES 3.00
 * and is why these materials are `GLSL3`. Without it every imposter would be
 * flat at its quad's depth, and a sphere would sort as a card facing the
 * camera — the version of this that ships is the version where a fragment
 * writes the depth of the point on the sphere it actually hit.
 *
 * Nothing is an attribute. Each row carries the *index* of its site and reads
 * its own centre out of the position texture — see `gl/positions.ts` for why,
 * and for how that makes a tween a single uniform — and the rows themselves
 * are a texture too, read by `gl_VertexID`; see `gl/instances.ts` for why a
 * browser with no GPU needs that.
 *
 * **Two shaders draw the whole scene, and that is deliberate.** A mark
 * marker, its rim, a cell edge's corner, a declined dash, a cross-boundary
 * bond and the outline pass are all one of these two materials under different
 * uniforms — because every one of them is a sphere or a cylinder, and giving
 * each its own program would be six more things to keep in step with the fog
 * curve and the lighting band. What varies between them is named below:
 *
 * - `useSites` off means the instance carries its own world centre in
 *   `cellOffset` rather than a site index to look up. That is what a mark
 *   marker is: a position the trajectory does not move.
 * - `backFace` takes the far root of the ray instead of the near one, which is
 *   the back-face-only rim a marker's border is drawn as.
 * - `grow` widens the solid in world units without touching its instance data,
 *   which is the outline pass.
 * - `tinted`/`tint` replaces every instance's own colour with one, for an
 *   outline or a silhouette that must not be lit or coloured per atom.
 *
 * The lighting is one directional light and no ambient, remapped per band, as
 * `design-rendering.md` sets out: `shaded` is `max(dot, 0)` and is the raw
 * lambert term, `soft` lifts the floor to 0.40 and `matte` to 0.72. The bands
 * are a remap of one quantity rather than three lighting rigs, which is what
 * lets a figure be relit without moving anything. A floor of exactly 1 is how
 * a thing is drawn unlit — a marker's rim, the outline — so that is one path
 * and not a second shader.
 */

export { LIGHTING_FLOOR } from "../../settings/constants";

/** The floor at which the light stops falling at all. See `flattenShading`'s note. */
export const UNLIT = 1;

/**
 * What a blurred marker is: a Gaussian, and the width of it.
 *
 * A marker has no edge. Its opacity is `exp(-r^2 / 2 sigma^2)` in the distance
 * from the centre of the disc, as a fraction of the radius -- the profile a
 * Gaussian blur leaves, densest where the void is deepest and gone by the
 * silhouette. Nothing in it is a wall, which is the whole argument: a hard rim
 * is what makes a lattice of markers read as a heap of bubbles, and where two
 * of these cross, two faint tails add to something still faint.
 *
 * `sigma` is in radii: at 0.55 the marker is still a fifth of its own strength
 * at the silhouette, so the colour reaches well past the middle and stops
 * without ever arriving anywhere. `gain` scales the peak and is 1, which means
 * the slider is the density in the middle and nothing has to be read off a
 * curve to know what the number does.
 *
 * `ring` and `ringSigma` are the border: a hairline at the silhouette, drawn in
 * the marker's own colour, so a marker that fades out still says exactly where
 * it ends. It is a band of the same Gaussian rather than a hard stroke because
 * a hard stroke is a jagged circle at this size, and it sits inside the
 * marker's own radius so a border never makes a mark look bigger than it
 * measured. What a marker hides behind it is a shell of its own in
 * `viewer/shapes.ts`, because that is a decision about which spheres exist
 * rather than about how one is shaded.
 */
export const BLUR = { sigma: 0.55, gain: 1, ring: 0.985, ringSigma: 0.012, noise: 0.05 };

/**
 * How a marker's disc is painted, which is the whole of the style setting.
 *
 * `legacy` is the flat wash a solid marker and its wider-sphere rim are drawn
 * with, and is what an atom and every other solid in the scene uses. `gauss`
 * fades from the middle of the disc to nothing. `line` is the hairline at the
 * silhouette. `acrylic` is a flat wash with a fine grain in it, the way Fluent
 * dusts its translucent surfaces so that a large area of one colour does not
 * read as a hole cut in the page. Nothing else exists: a marker is a
 * wash, a fade, a grain, or the line around one.
 */
export const PROFILE = { legacy: 0, gauss: 1, line: 2, acrylic: 3 };

/**
 * Reading one site's position, blended between the two frames bound.
 *
 * `texelFetch` rather than `texture()`: the lookup is by exact integer index
 * and any filtering at all would mix one atom's coordinates with its
 * neighbour's, which is a moving average of unrelated atoms.
 *
 * The fourth channel is the site's **presence**: 1 where the frame holds the
 * atom and 0 where it does not. A loading series grows a guest at a time, and
 * this is what finally lets one arrive rather than appear — the channel is
 * blended with the position, so an atom coming into a step ramps from nothing
 * to itself over the step's own duration. Under the renderer this replaces,
 * hiding an absent atom meant restyling it to nothing, which cost a re-mesh
 * and could not be done by halves at all.
 */
export const SAMPLE = /* glsl */ `
uniform sampler2D positionsBefore;
uniform sampler2D positionsFrom;
uniform sampler2D positionsTo;
uniform sampler2D positionsAfter;
uniform float phase;
uniform float curved;
uniform vec4 weights;
uniform vec2 positionsShape;
uniform float useSites;

vec4 siteSample(float index) {
  int at = int(index + 0.5);
  int width = int(positionsShape.x);
  ivec2 texel = ivec2(at % width, at / width);
  // At rest the tween's phase is zero and the mix is exactly its first frame,
  // so the second texture is not read.
  if (curved < 0.5) return phase == 0.0 ? texelFetch(positionsFrom, texel, 0)
    : mix(texelFetch(positionsFrom, texel, 0), texelFetch(positionsTo, texel, 0), phase);
  // A played sequence: each of the four textures weighted, whichever frame it
  // holds (viewer/playback.ts), as viewer/glide.ts weighs a curve's frames on
  // the CPU. A texture weighted nothing is not read, so a tween reads two.
  vec4 sum = vec4(0.0);
  if (weights.x != 0.0) sum += weights.x * texelFetch(positionsBefore, texel, 0);
  if (weights.y != 0.0) sum += weights.y * texelFetch(positionsFrom, texel, 0);
  if (weights.z != 0.0) sum += weights.z * texelFetch(positionsTo, texel, 0);
  if (weights.w != 0.0) sum += weights.w * texelFetch(positionsAfter, texel, 0);
  return sum;
}

/**
 * A site's sample, read once for both its centre and its presence: nothing
 * moved and wholly present for anything that names no site.
 */
vec4 siteAt(float index) {
  return useSites > 0.5 ? siteSample(index) : vec4(0.0, 0.0, 0.0, 1.0);
}

/** A site's world centre, or the instance's own when it names no site. */
vec3 siteCentre(float index, vec3 own) {
  return siteAt(index).xyz + own;
}

/** How much of a site is here, from its sample. */
float presenceOf(vec4 site) {
  return clamp(site.w, 0.0, 1.0);
}
`;

/**
 * Reading this vertex's row, and which corner of its primitive the vertex is.
 *
 * No index, so the row is `gl_VertexID / corners` and the corner
 * `gl_VertexID % corners`. An atom is six, in the order the instanced quad's
 * index once listed them: the same two triangles, so the same fragments. A
 * stick is three, one triangle over its quad (`gl/stick-quad.ts`).
 */
export const rowsOf = (corners: number): string => /* glsl */ `
uniform highp sampler2D instanceRows;
uniform highp sampler2D rowList;
uniform float listed;

const vec2 QUAD[6] = vec2[6](
  vec2(-0.5, -0.5), vec2(0.5, -0.5), vec2(0.5, 0.5),
  vec2(0.5, 0.5), vec2(-0.5, 0.5), vec2(-0.5, -0.5)
);

/**
 * Which row the drawn-th primitive is: itself, or, when the detail plan has
 * chosen a subset of the rows for this frame, the entry it wrote in the list.
 */
int listedRow(int drawn) {
  if (listed < 0.5) return drawn;
  int texel = drawn / 4;
  return int(texelFetch(rowList, ivec2(texel % ${ROW_WIDTH}, texel / ${ROW_WIDTH}), 0)[drawn % 4] + 0.5);
}

int rowSlot() { return listedRow(gl_VertexID / ${corners}); }
vec2 quadCorner() { return QUAD[gl_VertexID % ${corners}]; }

vec4 rowTexel(int slot, int texel, int stride) {
  int at = slot * stride + texel;
  return texelFetch(instanceRows, ivec2(at % ${ROW_WIDTH}, at / ${ROW_WIDTH}), 0);
}
`;

/**
 * The fog, and the one place its curve is written.
 *
 * `1 - exp(-t^2)` over the structure's own thickness, never reaching zero, so
 * the far side of a deep cell is dimmed rather than deleted. `fogNear` is the
 * frontmost atom centre and `fogFar` the backmost, and `fogLevel` is how far
 * `t` has run by the time it reaches the back — so the haze at the back is
 * `1 - exp(-level^2)` whatever the scene's size or zoom. See `viewer/fog.ts`,
 * which solves the band this reads and is the only other place the curve
 * appears.
 */
export const FOG = /* glsl */ `
uniform vec3 fogColor;
uniform float fogLevel;
uniform float fogNear;
uniform float fogFar;

vec3 fogged(vec3 color, float viewDepth) {
  if (fogLevel <= 0.0) return color;
  float span = max(fogFar - fogNear, 1e-6);
  float t = clamp((viewDepth - fogNear) / span, 0.0, 1.0) * fogLevel;
  return mix(color, fogColor, 1.0 - exp(-t * t));
}
`;

/**
 * How far an atom or bond fading in or out is taken towards the background,
 * over the depth fog: the row's own share (an atom around a moving box, by how
 * far out it stands) and the group's (a timed fade), as one veil. The colour is
 * the fog's, which is the background the scene has now (`viewer/fade.ts`).
 */
export const VEIL = /* glsl */ `
uniform float groupVeil;

vec3 veiled(vec3 color, float rowVeil) {
  return mix(color, fogColor, 1.0 - (1.0 - rowVeil) * (1.0 - groupVeil));
}
`;

export const LIGHT_CHUNK = /* glsl */ `
#define BLUR_SIGMA ${BLUR.sigma.toFixed(3)}
#define BLUR_GAIN ${BLUR.gain.toFixed(3)}
#define BLUR_RING ${BLUR.ring.toFixed(4)}
#define BLUR_RING_SIGMA ${BLUR.ringSigma.toFixed(4)}
#define BLUR_NOISE ${BLUR.noise.toFixed(3)}
uniform vec3 lightDirection;
uniform float lightFloor;
uniform float groupOpacity;
uniform float tinted;
uniform vec3 tint;

float lambert(vec3 normal) {
  float raw = max(dot(normal, lightDirection), 0.0);
  return lightFloor + raw * (1.0 - lightFloor);
}

vec3 pigment(vec3 own) {
  return mix(own, tint, tinted);
}

uniform float profile;

/**
 * The share of its own opacity a shell paints at this fragment.
 *
 * 1 everywhere for anything not blurred, so an atom is untouched by this
 * and the reproduction path stays exactly the light band it was. A sphere's
 * surface normal gives the radius for free: a fragment whose normal faces the
 * camera is at the centre of the disc, and one whose normal is square to the
 * ray is at its silhouette.
 */
float shellAlpha(vec3 normal, vec3 ray) {
  if (profile < 0.5 || profile > 2.5) return 1.0;
  float facing = abs(dot(normal, ray));
  float radius2 = 1.0 - facing * facing;
  if (profile > 1.5 && profile < 2.5) {
    // The border: a hairline at the silhouette, of the same Gaussian shape so
    // that it is a line rather than a staircase.
    float off = sqrt(radius2) - BLUR_RING;
    return exp(-off * off / (2.0 * BLUR_RING_SIGMA * BLUR_RING_SIGMA));
  }
  return min(
    BLUR_GAIN * exp(-radius2 / (2.0 * BLUR_SIGMA * BLUR_SIGMA)),
    1.0 / max(groupOpacity, 1e-3)
  );
}

/**
 * The grain an acrylic surface carries, and nothing else does.
 *
 * A hash of the pixel rather than a texture, so it costs no upload and no
 * sampler, and it is in the colour rather than in the opacity: a large flat
 * translucent area is what looks synthetic, and a fifth of a per cent of
 * luminance noise is what Fluent puts on one to stop it.
 */
vec3 grain(vec3 color) {
  if (abs(profile - 3.0) > 0.5) return color;
  float speck = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.545);
  return clamp(color + (speck - 0.5) * BLUR_NOISE, 0.0, 1.0);
}
`;

/**
 * How one draw group takes part in the depth buffer, which is not a detail.
 *
 * **An opaque atom must be opaque.** A stick always runs into the middle of the
 * two atoms it joins, so the half of it inside a sphere is hidden only because
 * the sphere wrote the depth of its own surface first and the stick's fragments
 * then failed the test. Draw the same atoms with `transparent: true` and they
 * move to the blended pass, sorted per object rather than per fragment, and the
 * stick inside the ball starts showing through it. So `transparent` is false
 * unless something in the scene is actually translucent, and that is a per-group
 * decision rather than a property of the material.
 *
 * **A marker is the opposite case and needs the opposite rule.** Markers
 * are deliberately overlapping shells at a stated opacity, and two voids that
 * overlap have to compound rather than one deleting the other -- which means
 * `depthWrite` off, so no marker ever primes the depth buffer against its
 * neighbour. The panel's own blend toggle decides whether a marker hides the
 * structure behind it; nothing else may.
 */
export interface DrawPolicy {
  /** Whether this group is blended. False is the default and the common case. */
  transparent: boolean;
  /** Whether it primes the depth buffer for everything drawn after it. */
  depthWrite: boolean;
  /** Whether it is hidden by what is already in the depth buffer. */
  depthTest: boolean;
}

/** Uniforms every imposter shares, so one write reaches the whole scene. */
export interface SceneUniforms {
  positionsBefore: Texture | null;
  positionsFrom: Texture | null;
  positionsTo: Texture | null;
  positionsAfter: Texture | null;
  phase: number;
  positionsShape: readonly [number, number];
  /** 1 when instances name sites, 0 when they carry their own world centres. */
  useSites: number;
  lightDirection: readonly [number, number, number];
  lightFloor: number;
  fogColor: readonly [number, number, number];
  fogLevel: number;
  fogNear: number;
  fogFar: number;
  groupOpacity: number;
  /** How much wider than its own radius the solid is drawn, in angstroms. */
  grow: number;
  /** 1 to take the far surface of the ray rather than the near one. */
  backFace: number;
  /** Which `PROFILE` this group's disc is painted with. */
  profile: number;
  /** 1 to draw every instance in `tint` rather than in its own colour. */
  tinted: number;
  tint: readonly [number, number, number];
  /** 1 to leave out of a stick's quad what is buried in its opaque end atoms (`gl/stick-quad.ts`). */
  trim: number;
  /** The group's bond radius in angstroms, which `hideStickBelow` is measured against. */
  stickRadius: number;
  /** A bond whose radius is under this many device pixels is not drawn; 0 draws every one (`gl/primitives.ts`). */
  hideStickBelow: number;
  /** An atom whose radius is under this many device pixels is not drawn; 0 draws every one. */
  hideAtomBelow: number;
}

export function shared(values: Partial<SceneUniforms>) {
  return {
    instanceRows: { value: null },
    rowList: { value: null },
    listed: { value: 0 },
    pixel: { value: new Vector2(2, 2) },
    origin: { value: new Vector2(0, 0) },
    trim: { value: values.trim ?? 0 },
    stickRadius: { value: values.stickRadius ?? 0 },
    hideStickBelow: { value: values.hideStickBelow ?? 0 },
    hideAtomBelow: { value: values.hideAtomBelow ?? 0 },
    positionsBefore: { value: values.positionsBefore ?? null },
    positionsFrom: { value: values.positionsFrom ?? null },
    positionsTo: { value: values.positionsTo ?? null },
    positionsAfter: { value: values.positionsAfter ?? null },
    phase: { value: values.phase ?? 0 },
    curved: { value: 0 },
    weights: { value: new Vector4(0, 1, 0, 0) },
    positionsShape: { value: new Vector2(...(values.positionsShape ?? [1, 1])) },
    useSites: { value: values.useSites ?? 1 },
    lightDirection: { value: new Vector3(...(values.lightDirection ?? [0.35, 0.5, 0.79])) },
    lightFloor: { value: values.lightFloor ?? 0 },
    fogColor: { value: new Vector3(...(values.fogColor ?? [1, 1, 1])) },
    fogLevel: { value: values.fogLevel ?? 0 },
    fogNear: { value: values.fogNear ?? 0 },
    fogFar: { value: values.fogFar ?? 1 },
    groupOpacity: { value: values.groupOpacity ?? 1 },
    groupVeil: { value: 0 },
    grow: { value: values.grow ?? 0 },
    backFace: { value: values.backFace ?? 0 },
    profile: { value: values.profile ?? 0 },
    tinted: { value: values.tinted ?? 0 },
    tint: { value: new Vector3(...(values.tint ?? [0, 0, 0])) },
  };
}

/**
 * Hand a band of haze to a set of materials, in one call.
 *
 * Every material in this file reads the same four fog uniforms, so the cue does
 * not have to know which of them it is talking to — a marker layer, a wire
 * frame and the atoms themselves all take the band the same way.
 */
export function applyFog(
  materials: readonly ShaderMaterial[],
  band: { near: number; far: number; level: number } | null,
  color: readonly [number, number, number],
): void {
  for (const material of materials) {
    const slot = material.uniforms.fogColor;
    if (!slot) continue;
    (slot.value as Vector3).set(color[0], color[1], color[2]);
    material.uniforms.fogLevel.value = band ? band.level : 0;
    material.uniforms.fogNear.value = band ? band.near : 0;
    material.uniforms.fogFar.value = band ? band.far : 1;
  }
}

function policyOf(policy: Partial<DrawPolicy>) {
  return {
    // Opaque by default, so a stick inside an atom is hidden by the atom rather
    // than blended over it. See `DrawPolicy`.
    transparent: policy.transparent ?? false,
    depthWrite: policy.depthWrite ?? true,
    depthTest: policy.depthTest ?? true,
  };
}

/** A material tagged with what it draws, so the WebGPU backend can draw its meshes too (`viewer/gpu/backend.ts`). */
function imposter(kind: "sphere" | "cylinder" | "surface" | "line", parameters: ShaderMaterialParameters): ShaderMaterial {
  const material = new ShaderMaterial(parameters);
  material.userData.imposter = kind;
  return material;
}

/**
 * One atom: a quad turned to face the camera, ray-cast to a sphere.
 *
 * The quad is grown by `d / sqrt(d^2 - r^2)` rather than by the radius alone,
 * which is the exact half-angle a sphere subtends at view distance `d`. A quad
 * sized at the radius is right only at infinity, and an atom near the camera
 * would have its silhouette clipped square — visible exactly when somebody has
 * zoomed in to look at one atom, which is when it matters most. Where that is
 * still short, the quad takes the silhouette's exact bound (`gl/sphere-quad.ts`).
 */
export function sphereMaterial(
  values: Partial<SceneUniforms> = {},
  policy: Partial<DrawPolicy> = {},
  points = false,
  mixed = false,
): ShaderMaterial {
  return imposter("sphere", {
    glslVersion: GLSL3,
    ...policyOf(policy),
    side: DoubleSide,
    uniforms: { ...shared(values), siteRadius: { value: 0 }, easedPresence: { value: 0 }, ...(mixed ? { sectorRows: { value: null } } : {}) },
    vertexShader: /* glsl */ `
      ${SAMPLE}
      ${rowsOf(points ? 1 : CORNERS)}
      ${SPHERE_QUAD}
      ${ATOM_LOOK}

      uniform float grow;
      // A followed mark's marker: its site is a pair of texels, the centre
      // and presence, then the radius, so its row's own radius is what the
      // shell stands out past the mark by (gl/marker-layer.ts). It arrives
      // and leaves on the eased curve a step's marks take (MarkBand.place).
      uniform float siteRadius;
      uniform float easedPresence;
      uniform float hideAtomBelow;
      uniform vec2 pixel;
      uniform vec2 origin;
      out float vHalf;
      out vec2 vWindow;

      out vec3 vColor;
      out float vRadius;
      out vec3 vCentre;
      out vec3 vPlane;
      out float vAlpha;
      out float vVeil;
      ${mixed ? "out float vSectorStart; out float vSectorCount; out vec2 vSectorCentre;" : ""}

      void main() {
        int slot = rowSlot();
        vec4 placed = rowTexel(slot, 0, ${ATOM_TEXELS});
        vec4 looks = rowTexel(slot, 1, ${ATOM_TEXELS});
        vec4 shade = rowTexel(slot, 2, ${ATOM_TEXELS});
        float siteIndex = placed.x;
        vec3 cellOffset = placed.yzw;
        float radius = looks.x;
        vec3 atomColor = looks.yzw;
        float alpha = shade.x;
        vVeil = shade.y;
        ${mixed ? "vSectorStart = shade.z; vSectorCount = shade.w;" : ""}
        #ifdef ATOM_VALUES
        AtomLook look = lookOf(siteIndex);
        radius *= look.size;
        atomColor = mix(atomColor, look.color, look.colored);
        alpha = radius > 0.0 ? shownAlpha(alpha * look.alpha, look.owned) : 0.0;
        ${mixed ? "if (look.recolored) vSectorCount = 0.0;" : ""}
        #endif
        vec2 corner = quadCorner();

        vec4 site = siteAt(siteIndex);
        vec3 centre = site.xyz + cellOffset;
        float present = presenceOf(site);
        if (easedPresence > 0.5) present = present * present * (3.0 - 2.0 * present);
        if (siteRadius > 0.5) radius = max(0.0, radius + siteSample(siteIndex + 1.0).x);
        vec4 view = modelViewMatrix * vec4(centre, 1.0);
        vCentre = view.xyz;
        ${mixed ? `
        vec4 centreClip = projectionMatrix * view;
        vSectorCentre = (centreClip.xy / centreClip.w + 1.0) / pixel + origin;
        ` : ""}
        // An atom under hideAtomBelow device pixels of radius is not drawn, nor
        // its outline nor its mark (gl/primitives.ts).
        float onePixel = max(pixel.x / projectionMatrix[0][0], pixel.y / projectionMatrix[1][1])
          * (projectionMatrix[3][3] > 0.5 ? 1.0 : max(-view.z, 0.0));
        bool tooSmall = radius < hideAtomBelow * onePixel;
        // An atom the frame does not hold, or one with no opacity (a layer's
        // visibility channel), collapses to nothing, so the quad covers no
        // fragments at all and leaves no depth to hide what stands inside it.
        float drawn = present > 0.0 && alpha > 0.0 && !tooSmall ? radius + grow : 0.0;
        vRadius = drawn;
        vColor = atomColor;
        vAlpha = alpha * present;

        float awayBy = length(view.xyz);
        // The silhouette of a sphere is wider than the sphere. Guarded because
        // a camera inside an atom has no half-angle at all.
        float spread = awayBy > drawn ? awayBy / sqrt(awayBy * awayBy - drawn * drawn) : 2.0;
        // And off the middle of the canvas it leans out and stretches; awayBy over
        // -view.z is 1/cos of that angle. Orthographic has neither.
        bool orthographic = projectionMatrix[3][3] > 0.5;
        float axial = orthographic ? 1.0 : awayBy / max(-view.z, 1e-4);
        vHalf = drawn * min(spread * axial * axial, 8.0);
        // As a point: the same square, its side in device pixels (see gl/primitives.ts).
        gl_PointSize = 2.0 * vHalf * projectionMatrix[1][1] / pixel.y;
        float exact = orthographic ? 0.0 : silhouetteHalf(view.xyz, drawn);
        if (!${points}) view.xy += corner * drawn * max(min(spread * axial * axial, 8.0), exact) * 2.0;
        vPlane = view.xyz;
        gl_Position = projectionMatrix * view;
        vWindow = (gl_Position.xy / gl_Position.w + 1.0) / pixel + origin;
      }
    `,
    fragmentShader: /* glsl */ `
      ${FOG}
      ${VEIL}
      ${LIGHT_CHUNK}

      uniform mat4 projectionMatrix;
      uniform float backFace;

      in vec3 vColor;
      in float vVeil;
      in float vRadius;
      in vec3 vCentre;
      in vec3 vPlane;
      in float vAlpha;
      in float vHalf;
      in vec2 vWindow;
      uniform vec2 pixel;
      ${mixed ? `
      uniform highp sampler2D sectorRows;
      in float vSectorStart;
      in float vSectorCount;
      in vec2 vSectorCentre;
      vec3 sectorColor() {
        if (vSectorCount < 0.5) return vColor;
        float angle = atan(gl_FragCoord.y - vSectorCentre.y, gl_FragCoord.x - vSectorCentre.x);
        float share = fract(angle / 6.28318530718 + 1.0);
        int start = int(vSectorStart + 0.5);
        int count = int(vSectorCount + 0.5);
        for (int part = 0; part < count; part++) {
          int at = start + part;
          vec4 sector = texelFetch(sectorRows, ivec2(at % ${ROW_WIDTH}, at / ${ROW_WIDTH}), 0);
          if (share < sector.x || part == count - 1) return sector.yzw;
        }
        return vColor;
      }
      ` : ""}

      out vec4 fragment;

      void main() {
        if (vRadius <= 0.0) discard;
        // A point is drawn only orthographic, where the ray starts on the plane of
        // the square. From the pixel's centre, as the quad's interpolation is:
        // gl_PointCoord is taken elsewhere in a pixel the square's edge cuts.
        vec2 plane = ${points}
          ? vCentre.xy + (gl_FragCoord.xy - vWindow) * pixel / vec2(projectionMatrix[0][0], projectionMatrix[1][1])
          : vPlane.xy;
        vec3 origin = isOrthographic ? vec3(plane, 0.0) : vec3(0.0);
        vec3 ray = isOrthographic ? vec3(0.0, 0.0, -1.0) : normalize(vPlane);

        vec3 offset = origin - vCentre;
        float along = dot(offset, ray);
        // Solved at the point on the ray nearest the centre, not from the camera's plane or the camera hundreds of
        // ångströms away, where f32 cancellation lit pixels past a small atom. Orthographic, that point's distance from
        // the centre is the pixel's distance in the view plane.
        vec3 aside = offset - ray * along;
        float root = vRadius * vRadius - dot(aside, aside);
        // Everything off the sphere is quad that was never part of the atom.
        if (root < 0.0) discard;

        // The far root is the inside of the far wall, which is what a rim is:
        // a larger sphere showing only where the fill in front is not.
        float reach = sqrt(root);
        float hitAt = backFace > 0.5 ? -along + reach : -along - reach;
        vec3 hit = origin + ray * hitAt;
        vec3 normal = (hit - vCentre) / vRadius;
        if (backFace > 0.5) normal = -normal;

        vec4 clip = projectionMatrix * vec4(hit, 1.0);
        gl_FragDepth = clip.z / clip.w * 0.5 + 0.5;

        vec3 lit = grain(pigment(${mixed ? "sectorColor()" : "vColor"}) * lambert(normal));
        fragment = vec4(veiled(fogged(lit, -hit.z), vVeil), vAlpha * groupOpacity * shellAlpha(normal, ray));
      }
    `,
  });
}

/**
 * One bond: a quad over the stick, ray-cast to a cylinder.
 *
 * No caps. A stick always ends inside the two atoms it joins, which are drawn
 * as spheres over the top of it, so a cap is geometry nobody can see — and an
 * uncapped cylinder is two fewer branches in the hottest shader in the scene.
 *
 * The colour changes at the midpoint rather than blending across, because a
 * stick says which two elements it joins and a gradient would say that the bond
 * is some mixture of them.
 *
 * **A dash is a cylinder that stops short of both ends.** `startFraction` and
 * `endFraction` cut the instance out of the span between its two sites rather
 * than out of a pair of world points, which is what lets the dashes of a
 * declined contact follow the atoms they are measuring while a trajectory
 * plays. A whole stick is 0 to 1 and pays nothing for the generality.
 */
export function cylinderMaterial(
  values: Partial<SceneUniforms> = {},
  policy: Partial<DrawPolicy> = {},
  corners = CORNERS,
): ShaderMaterial {
  return imposter("cylinder", {
    glslVersion: GLSL3,
    ...policyOf(policy),
    side: DoubleSide,
    uniforms: shared(values),
    vertexShader: /* glsl */ `
      ${SAMPLE}
      ${rowsOf(corners)}
      ${ATOM_LOOK}

      uniform float grow;
      uniform float stickRadius;
      uniform float hideStickBelow;
      ${stickQuad(corners)}

      out vec3 vStart;
      out vec3 vEnd;
      out float vRadius;
      out vec3 vStartColor;
      out vec3 vEndColor;
      out vec3 vPlane;
      out float vAlpha;
      out vec3 vStartAtom;
      out vec3 vEndAtom;
      out vec2 vCovers;
      out float vVeil;

      void main() {
        int slot = rowSlot();
        vec4 joins = rowTexel(slot, 0, ${BOND_TEXELS});
        vec4 near = rowTexel(slot, 1, ${BOND_TEXELS});
        vec4 far = rowTexel(slot, 2, ${BOND_TEXELS});
        vec4 nearLook = rowTexel(slot, 3, ${BOND_TEXELS});
        vec4 farLook = rowTexel(slot, 4, ${BOND_TEXELS});
        vec4 guide = rowTexel(slot, 5, ${BOND_TEXELS});
        vec4 covers = rowTexel(slot, 6, ${BOND_TEXELS});
        float startIndex = joins.x;
        float endIndex = joins.y;
        float radius = joins.z;
        float alpha = joins.w;
        vec3 cellOffset = near.xyz;
        float lateralOffset = near.w;
        vec3 endOffset = far.xyz;
        float guideIndex = far.w;
        vec3 startColor = nearLook.xyz;
        float startFraction = nearLook.w;
        vec3 endColor = farLook.xyz;
        float endFraction = farLook.w;
        vec3 guideCellOffset = guide.xyz;
        #ifdef ATOM_VALUES
        AtomLook startLook = lookOf(startIndex);
        AtomLook endLook = lookOf(endIndex);
        startColor = mix(startColor, startLook.color, startLook.colored);
        endColor = mix(endColor, endLook.color, endLook.colored);
        alpha = shownAlpha(alpha * min(startLook.alpha, endLook.alpha), startLook.owned || endLook.owned);
        covers.xy *= vec2(startLook.size, endLook.size);
        #endif
        int corner = gl_VertexID % ${corners};

        vec4 first = siteAt(startIndex);
        vec4 second = siteAt(endIndex);
        vec3 whole = first.xyz + cellOffset;
        vec3 wholeEnd = second.xyz + endOffset;
        vStartAtom = (modelViewMatrix * vec4(whole, 1.0)).xyz;
        vEndAtom = (modelViewMatrix * vec4(wholeEnd, 1.0)).xyz;
        vCovers = covers.xy;
        vVeil = covers.z;
        float present = min(presenceOf(first), presenceOf(second));
        vec3 worldAxis = wholeEnd - whole;
        bool lanes = abs(lateralOffset) > 0.0 && length(worldAxis) > 1e-6;
        bool guided = false;
        if (lanes && guideIndex >= 0.0) {
          vec3 toward = siteCentre(guideIndex, guideCellOffset) - whole;
          vec3 normal = cross(worldAxis, toward);
          vec3 side = cross(worldAxis, normal);
          // The test is the angle off the axis, not the raw cross product: a
          // guide 0.1 degrees off it -- the H of an acetylene -- passes a length
          // test and defines a plane made of rounding error.
          float off = length(toward) > 1e-6
            ? length(cross(normalize(worldAxis), normalize(toward)))
            : 0.0;
          if (off > 0.1 && length(side) > 1e-6) {
            side = normalize(side) * lateralOffset;
            whole += side;
            wholeEnd += side;
            guided = true;
          }
        }
        float drawn = present > 0.0 && alpha > 0.0 ? radius + grow : 0.0;
        vec2 shown = shownOf(vec2(startFraction, endFraction), covers.xy, whole, wholeEnd, abs(lateralOffset), drawn);
        vec4 viewFirst = modelViewMatrix * vec4(mix(whole, wholeEnd, startFraction), 1.0);
        vec4 viewSecond = modelViewMatrix * vec4(mix(whole, wholeEnd, endFraction), 1.0);
        vec4 shownFirst = modelViewMatrix * vec4(mix(whole, wholeEnd, shown.x), 1.0);
        vec4 shownSecond = modelViewMatrix * vec4(mix(whole, wholeEnd, shown.y), 1.0);
        // No third atom fixes the plane, so the camera does: the lanes of a
        // linear or terminal bond are spread across the screen rather than into
        // it, where a double bond would read as one thin stick.
        if (lanes && !guided) {
          vec3 viewAxis = viewSecond.xyz - viewFirst.xyz;
          vec3 side = cross(viewAxis, vec3(0.0, 0.0, 1.0));
          if (length(side) > 1e-6) {
            side = normalize(side) * lateralOffset;
            viewFirst.xyz += side;
            viewSecond.xyz += side;
            shownFirst.xyz += side;
            shownSecond.xyz += side;
          }
        }
        vStart = viewFirst.xyz;
        vEnd = viewSecond.xyz;
        vRadius = drawn;
        vStartColor = startColor;
        vEndColor = endColor;
        vAlpha = alpha * present;

        // The fragment casts the ray a box gave: only vPlane's direction counts
        // under perspective, only its xy parallel. See gl/stick-quad.ts.
        bool perspective = projectionMatrix[3][3] < 0.5;
        mat4 P = projectionMatrix;
        // A bond under hideStickBelow device pixels of radius, at its nearer
        // end, is not drawn: no quad, so neither its outline nor its mark.
        float onePixel = max(pixel.x / P[0][0], pixel.y / P[1][1]) * (perspective ? max(min(-vStart.z, -vEnd.z), 0.0) : 1.0);
        bool tooThin = stickRadius < hideStickBelow * onePixel;
        vec2 ndc;
        // A stick reaching the camera has no quad that contains it on the
        // screen; it is given the whole screen, and the ray decides. One
        // buried end to end has no quad at all.
        if (tooThin) ndc = vec2(2.0);
        else if (perspective && min(-vStart.z, -vEnd.z) < 3.0 * drawn) ndc = screenCorner(corner);
        else if (shown.x >= shown.y) ndc = vec2(2.0);
        else ndc = stickCorner(corner, shownFirst.xyz, shownSecond.xyz, drawn);
        vPlane = perspective
          ? vec3((ndc.x + P[2][0]) / P[0][0], (ndc.y + P[2][1]) / P[1][1], -1.0)
          : vec3((ndc.x - P[3][0]) / P[0][0], (ndc.y - P[3][1]) / P[1][1], 0.0);
        gl_Position = vec4(ndc, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${FOG}
      ${VEIL}
      ${LIGHT_CHUNK}

      uniform mat4 projectionMatrix;
      uniform float backFace;

      in float vVeil;
      in vec3 vStart;
      in vec3 vEnd;
      in float vRadius;
      in vec3 vStartColor;
      in vec3 vEndColor;
      in vec3 vPlane;
      in float vAlpha;
      in vec3 vStartAtom;
      in vec3 vEndAtom;
      in vec2 vCovers;

      out vec4 fragment;

      void main() {
        if (vRadius <= 0.0) discard;
        vec3 ray = isOrthographic ? vec3(0.0, 0.0, -1.0) : normalize(vPlane);
        // The ray starts beside the stick's middle rather than at the camera:
        // solved from a hundred and more angstroms away, the quadratic below
        // lost enough in single precision to light pixels past a nearly end-on
        // stick's edge. The same ray, so the same hit.
        vec3 camera = isOrthographic ? vec3(vPlane.xy, 0.0) : vec3(0.0);
        vec3 origin = camera + ray * dot((vStart + vEnd) * 0.5 - camera, ray);

        vec3 axis = vEnd - vStart;
        float span = max(length(axis), 1e-6);
        vec3 along = axis / span;

        vec3 offset = origin - vStart;
        vec3 rayFlat = ray - along * dot(ray, along);
        vec3 offsetFlat = offset - along * dot(offset, along);

        float a = dot(rayFlat, rayFlat);
        float b = 2.0 * dot(rayFlat, offsetFlat);
        float c = dot(offsetFlat, offsetFlat) - vRadius * vRadius;
        float root = b * b - 4.0 * a * c;
        if (root < 0.0 || a < 1e-12) discard;

        float reach = sqrt(root);
        float hitAt = (backFace > 0.5 ? -b + reach : -b - reach) / (2.0 * a);
        vec3 hit = origin + ray * hitAt;
        float down = dot(hit - vStart, along);
        // Past either end is box, not stick. The spheres cover the ends.
        if (down < 0.0 || down > span) discard;
        // Inside either atom is the atom's: a translucent atom shows no stick
        // through it, as an opaque one hides it.
        if (backFace < 0.5 && (distance(hit, vStartAtom) < vCovers.x || distance(hit, vEndAtom) < vCovers.y)) discard;

        vec3 normal = normalize(hit - (vStart + along * down));
        if (backFace > 0.5) normal = -normal;

        vec4 clip = projectionMatrix * vec4(hit, 1.0);
        // The quad is not clipped by the near and far planes the way a box
        // was, so the hit is.
        float depth = clip.z / clip.w;
        if (abs(depth) > 1.0) discard;
        gl_FragDepth = depth * 0.5 + 0.5;

        vec3 own = down < span * 0.5 ? vStartColor : vEndColor;
        vec3 lit = pigment(own) * lambert(normal);
        fragment = vec4(veiled(fogged(lit, -hit.z), vVeil), vAlpha * groupOpacity);
      }
    `,
  });
}

/**
 * A triangle mesh in one flat colour, lit and fogged like everything else.
 *
 * The coordination polyhedra are the only thing in the scene that is neither a
 * sphere nor a cylinder, and they are handed over as triangles with a normal
 * per corner rather than solved per fragment — a hull is a hull, and its
 * facets are what it is drawn to show. What it shares with the imposters is
 * the lighting band and the fog curve, so a relit figure relights its
 * polyhedra too and a hazed one hazes them.
 *
 * Front faces only, by default. A closed convex solid shows exactly one front
 * face per pixel, so a translucent hull lays its colour down once rather than
 * twice; the far side coming through would read as a second, darker polyhedron
 * inside the first.
 *
 * A mesh placed by hand is a sheet, not a solid (an isosurface folds over
 * itself and stops at its edges), so it asks for `sides: "both"`: every face
 * is drawn, and the one seen from behind is lit by its normal turned back
 * towards the eye. Its triangles may carry a colour each corner (`color`),
 * blended across the face in place of the one tint.
 */
export function surfaceMaterial(
  values: Partial<SceneUniforms> = {},
  policy: Partial<DrawPolicy> = {},
  /**
   * Whether each triangle names the sites its corners stand on (`faceSites`,
   * `offsetA..C`, `corner`), so a polyhedron follows the frame being played
   * rather than standing where its atoms were in the reference frame.
   */
  follow = false,
  look: { sides?: "both"; colored?: boolean } = {},
): ShaderMaterial {
  const colored = Boolean(look.colored) && !follow;
  return imposter("surface", {
    glslVersion: GLSL3,
    ...policyOf(policy),
    side: look.sides === "both" ? DoubleSide : FrontSide,
    uniforms: shared(values),
    vertexShader: follow
      ? /* glsl */ `
      ${SAMPLE}

      in vec3 faceSites;
      in vec3 offsetA;
      in vec3 offsetB;
      in vec3 offsetC;
      in float corner;

      out vec3 vNormal;
      out float vDepth;

      void main() {
        vec3 a = siteCentre(faceSites.x, offsetA);
        vec3 b = siteCentre(faceSites.y, offsetB);
        vec3 c = siteCentre(faceSites.z, offsetC);
        vec3 here = corner < 0.5 ? a : corner < 1.5 ? b : c;
        vec3 facing = cross(b - a, c - a);
        vec4 view = modelViewMatrix * vec4(useSites > 0.5 ? here : position, 1.0);
        vNormal = normalize(normalMatrix * (useSites > 0.5 && dot(facing, facing) > 0.0 ? facing : normal));
        vDepth = -view.z;
        gl_Position = projectionMatrix * view;
      }
    `
      : /* glsl */ `
      ${colored ? "in vec3 color;\n      out vec3 vColor;" : ""}
      out vec3 vNormal;
      out float vDepth;

      void main() {
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        // The normals are already in the scene's own frame and the subject is
        // only ever translated and rotated, so the normal matrix is a rotation
        // and normalising after it is enough.
        vNormal = normalize(normalMatrix * normal);
        vDepth = -view.z;
        ${colored ? "vColor = color;" : ""}
        gl_Position = projectionMatrix * view;
      }
    `,
    fragmentShader: /* glsl */ `
      ${FOG}
      ${LIGHT_CHUNK}

      ${colored ? "in vec3 vColor;" : ""}
      in vec3 vNormal;
      in float vDepth;

      out vec4 fragment;

      void main() {
        // A front face only, unless both sides are drawn; a back face is lit from the side the eye sees.
        vec3 facing = gl_FrontFacing ? normalize(vNormal) : -normalize(vNormal);
        vec3 lit = pigment(${colored ? "vColor" : "tint"}) * lambert(facing);
        fragment = vec4(fogged(lit, vDepth), groupOpacity);
      }
    `,
  });
}

/**
 * Straight lines in one colour, for the lattice's own wire frame.
 *
 * A cell edge is a wire and not a rod: it says where the boundary is and must
 * not read as a bond. WebGL draws every line one pixel wide whatever width is
 * asked for — which is what the renderer this replaces effectively did too —
 * so a constant screen weight is the honest thing to build on rather than
 * something to work around.
 *
 * It is drawn unlit by construction: a line has no surface to catch light on.
 * The fog still reaches it, so the edges of a far cell recede with the atoms
 * standing in them.
 */
export function lineMaterial(
  values: Partial<SceneUniforms> = {},
  policy: Partial<DrawPolicy> = {},
): ShaderMaterial {
  return imposter("line", {
    glslVersion: GLSL3,
    ...policyOf(policy),
    uniforms: shared(values),
    vertexShader: /* glsl */ `
      out float vDepth;

      void main() {
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        vDepth = -view.z;
        gl_Position = projectionMatrix * view;
      }
    `,
    fragmentShader: /* glsl */ `
      ${FOG}

      uniform vec3 tint;
      uniform float groupOpacity;

      in float vDepth;

      out vec4 fragment;

      void main() {
        fragment = vec4(fogged(tint, vDepth), groupOpacity);
      }
    `,
  });
}
