import { BufferGeometry, DoubleSide, GLSL3, Mesh, ShaderMaterial, type DataTexture } from "three";
import { ATOM_TEXELS, CORNERS, ROW_WIDTH, followViewport } from "./instances";
import { FOG, LIGHT_CHUNK, SAMPLE, VEIL, rowsOf, shared } from "./imposters";
import type { SceneUniforms } from "./imposters";
import { FREE_ARROW_TEXELS, VECTOR_TEXELS } from "../vectors";

/**
 * A vector at an atom, as an arrow: a quad over the whole arrow, turned to face the camera, ray-cast to a cylinder for the shaft and a cone for the head (Quilez, "Intersectors": capped cylinder and capped cone, https://iquilezles.org/articles/intersectors/). One quad an arrow and nothing per arrow on the card but the atom's own row, so a million arrows cost a million quads.
 *
 * The arrow leaves its atom's surface along the vector; the vector texture holds it already in ångström (viewer/vectors.ts). An arrow shorter than half a pixel, or at an atom the frame does not hold, collapses to nothing.
 */
export const ARROW_GEOMETRY = /* glsl */ `
// Quilez's capped cylinder from pa to pb of radius ra: the ray's distance and the normal, or -1.
vec4 cylinderHit(vec3 ro, vec3 rd, vec3 pa, vec3 pb, float ra) {
  vec3 ba = pb - pa; vec3 oc = ro - pa;
  float baba = dot(ba, ba); float bard = dot(ba, rd); float baoc = dot(ba, oc);
  float k2 = baba - bard * bard;
  float k1 = baba * dot(oc, rd) - baoc * bard;
  float k0 = baba * dot(oc, oc) - baoc * baoc - ra * ra * baba;
  float h = k1 * k1 - k2 * k0;
  if (h < 0.0) return vec4(-1.0);
  h = sqrt(h);
  float t = (-k1 - h) / k2;
  float y = baoc + t * bard;
  if (y > 0.0 && y < baba) return vec4(t, (oc + t * rd - ba * y / baba) / ra);
  if (abs(bard) < 1e-12) return vec4(-1.0);
  t = ((y < 0.0 ? 0.0 : baba) - baoc) / bard;
  if (abs(k1 + k2 * t) < h) return vec4(t, ba * sign(y) / sqrt(baba));
  return vec4(-1.0);
}
// Quilez's capped cone from pa (radius ra) to pb (radius rb).
vec4 coneHit(vec3 ro, vec3 rd, vec3 pa, vec3 pb, float ra, float rb) {
  vec3 ba = pb - pa; vec3 oa = ro - pa; vec3 ob = ro - pb;
  float m0 = dot(ba, ba); float m1 = dot(oa, ba); float m2 = dot(rd, ba); float m3 = dot(rd, oa);
  float m5 = dot(oa, oa); float m9 = dot(ob, ba);
  if (m1 < 0.0) {
    vec3 q = oa * m2 - rd * m1;
    if (dot(q, q) < ra * ra * m2 * m2) return vec4(-m1 / m2, -ba * inversesqrt(m0));
  } else if (m9 > 0.0) {
    float t = -m9 / m2; vec3 q = ob + rd * t;
    if (dot(q, q) < rb * rb) return vec4(t, ba * inversesqrt(m0));
  }
  float rr = ra - rb; float hy = m0 + rr * rr;
  float k2 = m0 * m0 - m2 * m2 * hy;
  float k1 = m0 * m0 * m3 - m1 * m2 * hy + m0 * ra * (rr * m2);
  float k0 = m0 * m0 * m5 - m1 * m1 * hy + m0 * ra * (rr * m1 * 2.0 - m0 * ra);
  float h = k1 * k1 - k2 * k0;
  if (h < 0.0) return vec4(-1.0);
  float t = (-k1 - sqrt(h)) / k2;
  float y = m1 + t * m2;
  if (y < 0.0 || y > m0) return vec4(-1.0);
  return vec4(t, normalize(m0 * (m0 * (oa + t * rd) + rr * ba * ra) - ba * hy * y));
}
`;

/** The head's radius in shaft radii. */
export const HEAD_WIDTH = 2.4;

/** `free`: the arrows stand at points of their own, read from their own rows (`freeArrowTexture`), not at the atoms. */
export function arrowMaterial(values: Partial<SceneUniforms>, vectors: DataTexture, free = false): ShaderMaterial {
  const material = new ShaderMaterial({
    glslVersion: GLSL3,
    side: DoubleSide,
    transparent: false,
    depthWrite: true,
    depthTest: true,
    uniforms: { ...shared(values), vectorRows: { value: vectors } },
    vertexShader: /* glsl */ `
      ${SAMPLE}
      ${rowsOf(CORNERS)}
      uniform highp sampler2D vectorRows;
      uniform vec2 pixel;
      out vec3 vBase;
      out vec3 vNeck;
      out vec3 vTip;
      out float vRadius;
      out vec3 vColor;
      out vec3 vPlane;
      vec4 vectorTexel(int site, int texel) {
        int at = site * ${VECTOR_TEXELS} + texel;
        return texelFetch(vectorRows, ivec2(at % ${ROW_WIDTH}, at / ${ROW_WIDTH}), 0);
      }
      void main() {
        int slot = rowSlot();
        vec3 baseWorld; vec3 tipWorld; vec4 shaft; vec4 tone; bool present;
        if (${free}) {
          // An arrow at a point of its own: where it stands, its vector and head, its colour, all in its row.
          vec4 placed = rowTexel(slot, 0, ${FREE_ARROW_TEXELS});
          vec4 vector = rowTexel(slot, 1, ${FREE_ARROW_TEXELS});
          shaft = vec4(vector.xyz, placed.w);
          tone = vec4(rowTexel(slot, 2, ${FREE_ARROW_TEXELS}).rgb, vector.w);
          baseWorld = placed.xyz;
          tipWorld = placed.xyz + vector.xyz;
          present = true;
        } else {
          vec4 placed = rowTexel(slot, 0, ${ATOM_TEXELS});
          vec4 looks = rowTexel(slot, 1, ${ATOM_TEXELS});
          int siteIndex = int(placed.x + 0.5);
          vec4 site = siteAt(placed.x);
          shaft = vectorTexel(siteIndex, 0);
          tone = vectorTexel(siteIndex, 1);
          vec3 centre = site.xyz + placed.yzw;
          float length3 = length(shaft.xyz);
          vec3 along = length3 > 0.0 ? shaft.xyz / length3 : vec3(0.0, 0.0, 1.0);
          baseWorld = centre + along * looks.x * 0.9;
          tipWorld = baseWorld + shaft.xyz;
          present = presenceOf(site) > 0.0;
        }
        vec3 base = (modelViewMatrix * vec4(baseWorld, 1.0)).xyz;
        vec3 tip = (modelViewMatrix * vec4(tipWorld, 1.0)).xyz;
        float radius = shaft.w;
        float headRadius = radius * ${HEAD_WIDTH.toFixed(2)};
        vec3 axis = tip - base;
        float span = length(axis);
        bool orthographic = projectionMatrix[3][3] > 0.5;
        vec3 mid = 0.5 * (base + tip);
        float onePixel = max(pixel.x / projectionMatrix[0][0], pixel.y / projectionMatrix[1][1]) * (orthographic ? 1.0 : max(-mid.z, 0.0));
        bool shown = present && span > 0.5 * onePixel;
        vBase = base;
        vTip = tip;
        vNeck = tip - axis * min(tone.w, 1.0);
        vRadius = shown ? radius : 0.0;
        vColor = tone.rgb;
        // The quad lies across the view at the arrow's middle: its length along the arrow's picture, its width the head's, both grown by how much nearer than the middle the arrow's near end stands.
        vec3 toEye = orthographic ? vec3(0.0, 0.0, 1.0) : normalize(-mid);
        vec3 flat3 = axis - toEye * dot(axis, toEye);
        vec3 lengthwise = dot(flat3, flat3) > 1e-12 ? normalize(flat3) : normalize(cross(toEye, abs(toEye.x) < 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0)));
        vec3 crosswise = cross(toEye, lengthwise);
        float nearest = orthographic ? 1.0 : length(mid) / max(length(mid) - 0.5 * span - headRadius, 1e-3);
        float grow = min(nearest, 8.0) * 1.05;
        vec2 corner = quadCorner();
        vec3 view = mid + lengthwise * corner.y * 2.0 * (0.5 * length(flat3) + headRadius) * grow + crosswise * corner.x * 2.0 * headRadius * grow;
        if (!shown) view = mid;
        vPlane = view;
        gl_Position = projectionMatrix * vec4(view, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${FOG}
      ${VEIL}
      ${LIGHT_CHUNK}
      ${ARROW_GEOMETRY}
      uniform mat4 projectionMatrix;
      in vec3 vBase;
      in vec3 vNeck;
      in vec3 vTip;
      in float vRadius;
      in vec3 vColor;
      in vec3 vPlane;
      out vec4 fragment;
      void main() {
        if (vRadius <= 0.0) discard;
        vec3 origin = isOrthographic ? vec3(vPlane.xy, 0.0) : vec3(0.0);
        vec3 ray = isOrthographic ? vec3(0.0, 0.0, -1.0) : normalize(vPlane);
        vec4 shaft = cylinderHit(origin, ray, vBase, vNeck, vRadius);
        vec4 head = coneHit(origin, ray, vNeck, vTip, vRadius * ${HEAD_WIDTH.toFixed(2)}, 0.0);
        vec4 hit = shaft;
        if (head.x > 0.0 && (hit.x < 0.0 || head.x < hit.x)) hit = head;
        if (hit.x < 0.0) discard;
        vec3 point = origin + ray * hit.x;
        vec3 normal = normalize(hit.yzw);
        if (dot(normal, ray) > 0.0) normal = -normal;
        vec4 clip = projectionMatrix * vec4(point, 1.0);
        gl_FragDepth = clip.z / clip.w * 0.5 + 0.5;
        fragment = vec4(fogged(pigment(vColor) * lambert(normal), -point.z), groupOpacity);
      }
    `,
  });
  material.userData.imposter = "arrow";
  material.userData.freeArrows = free;
  if (free) material.uniforms.instanceRows.value = vectors;
  return material;
}

/** Arrows at points of their own, `count` of them, drawn from the rows `arrowMaterial(..., true)` was given. */
export function freeArrowMesh(count: number, material: ShaderMaterial): Mesh {
  const geometry = new BufferGeometry();
  geometry.setDrawRange(0, count * CORNERS);
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  followViewport(mesh, material);
  return mesh;
}

/** Arrows at every atom one atom mesh draws: the same geometry and the same rows, so the arrows cost no buffer of their own. */
export function arrowMesh(atoms: Mesh, material: ShaderMaterial): Mesh {
  // The atoms' own rows, and the same uniforms for the subset WebGL's detail plan lists a frame, so an arrow is drawn wherever its atom is.
  const own = (atoms.material as ShaderMaterial).uniforms;
  material.uniforms.instanceRows = own.instanceRows;
  material.uniforms.rowList = own.rowList;
  material.uniforms.listed = own.listed;
  const mesh = new Mesh(atoms.geometry, material);
  // Told the device pixel of whatever it is drawn into, as an atom mesh is, for the half-pixel test.
  followViewport(mesh, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = atoms.renderOrder;
  mesh.userData.arrowsOf = atoms;
  return mesh;
}
