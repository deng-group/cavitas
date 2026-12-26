import { htmlBoot } from "../../state/html-boot";
import { GLSL3, Matrix4, ShaderMaterial, type Camera, type Object3D, type Points } from "three";
import type { AtomRow, Rows } from "../rows";
import { preparationOf } from "./prepared-rows";
import type { Detail } from "./detail";
import { FOG, rowsOf, SAMPLE, shared, VEIL, type SceneUniforms } from "./imposters";
import { ATOM_TEXELS, atomPoints, listOf, ROW_WIDTH } from "./instances";
import { HIDDEN_PIXELS } from "./primitives";
import { MEASURED_BY_BRICKS } from "./detail-box-range";
import { ATOM_LOOK } from "../atom-values-shader";

/**
 * The coverage pass: the colour of the atoms the size rule leaves undrawn (`spec/rendering/full-view.md`).
 *
 * An atom under `HIDDEN_PIXELS` of radius is not drawn as an atom. It is one point of one device pixel at its
 * centre, painted at an opacity of its projected area as a share of that pixel, `π r²` for a radius of `r` device
 * pixels, so it lays down the colour it would have covered and no more. The colour is the atom's lit, fogged and
 * veiled as the atom's own fragments are, its light the mean of the Lambert term over the disc the sphere presents
 * (the Lambert sphere's phase law). Its depth is its sphere's near surface on the ray through its centre. Drawn after
 * every opaque atom and stick, it is hidden by whatever of them stands nearer, and it writes its depth, so a point
 * drawn later and farther behind it in its pixel tints nothing there; points are drawn largest atom first.
 *
 * At the rule the drawn atom covers `π / 4` of a pixel, which is what the point covers just under it: an atom
 * crossing the rule hands its colour over without a jump. The shaders' tests are the same expression with the same
 * uniforms, so a row is drawn by exactly one of the two.
 *
 * Its rows are the atom mesh's own texture, read through a list of its own (`coverageOf`). The detail plan does not
 * choose its rows: it draws every row that can be under the rule, moving or at rest, and is never what buries a brick.
 */

/** Whether the pass draws (`window.__CAVITAS_COVERAGE__ = false`, read once at boot, leaves it out: for a benchmark). */
export const COVERS = htmlBoot("__CAVITAS_COVERAGE__") !== false;

/**
 * The pass's material for one group. It stays blended whatever the group's opacity later asks of its solids
 * (`gl/scene.ts` sets theirs): a point's opacity is its coverage.
 */
export function coverageMaterial(values: Partial<SceneUniforms>, mixed: boolean): ShaderMaterial {
  const material = new ShaderMaterial({
    glslVersion: GLSL3,
    uniforms: { ...shared(values), ...(mixed ? { sectorRows: { value: null } } : {}) },
    vertexShader: /* glsl */ `
      ${SAMPLE}
      ${rowsOf(1)}
      ${ATOM_LOOK}
      #define PI 3.14159265359

      uniform float hideAtomBelow;
      uniform vec2 pixel;
      uniform vec3 lightDirection;
      uniform float lightFloor;
      uniform float groupOpacity;
      ${mixed ? "uniform highp sampler2D sectorRows;" : ""}
      out vec3 vColor;
      out float vAlpha;
      out float vDepth;
      out float vVeil;

      ${mixed ? `
      vec3 sectorMean(vec3 own, float start, float count) {
        if (count < 0.5) return own;
        int parts = int(count + 0.5);
        vec3 sum = vec3(0.0);
        float before = 0.0;
        for (int part = 0; part < parts; part++) {
          int at = int(start + 0.5) + part;
          vec4 sector = texelFetch(sectorRows, ivec2(at % ${ROW_WIDTH}, at / ${ROW_WIDTH}), 0);
          float upTo = part == parts - 1 ? 1.0 : sector.x;
          sum += (upTo - before) * sector.yzw;
          before = upTo;
        }
        return sum;
      }
      ` : ""}

      void main() {
        int slot = rowSlot();
        vec4 placed = rowTexel(slot, 0, ${ATOM_TEXELS});
        vec4 looks = rowTexel(slot, 1, ${ATOM_TEXELS});
        vec4 shade = rowTexel(slot, 2, ${ATOM_TEXELS});
        vec4 site = siteAt(placed.x);
        float present = presenceOf(site);
        float radius = looks.x;
        #ifdef ATOM_VALUES
        AtomLook look = lookOf(placed.x);
        radius *= look.size;
        shade.x *= look.alpha;
        if (look.recolored) shade.w = 0.0;
        looks.yzw = mix(looks.yzw, look.color, look.colored);
        if (shade.x <= 0.0 || radius <= 0.0) present = 0.0;
        #endif
        vec4 view = modelViewMatrix * vec4(site.xyz + placed.yzw, 1.0);
        bool orthographic = projectionMatrix[3][3] > 0.5;
        float onePixel = max(pixel.x / projectionMatrix[0][0], pixel.y / projectionMatrix[1][1])
          * (orthographic ? 1.0 : max(-view.z, 0.0));
        gl_PointSize = 1.0;
        bool drawnAsAtom = !(radius < hideAtomBelow * onePixel);
        if (present <= 0.0 || drawnAsAtom || (!orthographic && view.z >= 0.0)) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        vec3 toward = orthographic ? vec3(0.0, 0.0, 1.0) : normalize(-view.xyz);
        float strength = length(lightDirection);
        float facing = clamp(dot(lightDirection, toward) / max(strength, 1e-6), -1.0, 1.0);
        float phase = acos(facing);
        float lit = strength * (2.0 / 3.0) * (sin(phase) + (PI - phase) * facing) / PI;
        vec3 own = ${mixed ? "sectorMean(looks.yzw, shade.z, shade.w)" : "looks.yzw"};
        vColor = own * (lightFloor + lit * (1.0 - lightFloor));
        float across = radius / onePixel;
        vAlpha = PI * across * across * shade.x * present * groupOpacity;
        vVeil = shade.y;
        vec3 front = view.xyz + toward * radius;
        vDepth = -front.z;
        gl_Position = projectionMatrix * vec4(front, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${FOG}
      ${VEIL}

      in vec3 vColor;
      in float vAlpha;
      in float vDepth;
      in float vVeil;
      out vec4 fragment;

      void main() {
        fragment = vec4(veiled(fogged(vColor, vDepth), vVeil), vAlpha);
      }
    `,
  });
  Object.defineProperty(material, "transparent", { get: () => true, set: () => undefined });
  material.depthWrite = true;
  material.userData.imposter = "coverage";
  return material;
}

/** A coverage mesh's rows by radius: each distinct radius, smallest first, and how many rows are no larger. */
interface ByRadius {
  radii: Float64Array;
  upTo: Uint32Array;
  /** The least a layer's sizes multiply a radius by. */
  smallest?: number;
}

/**
 * The coverage points of one group's atoms, listed largest radius first (in scene order within a radius), so a frame
 * draws only the tail of rows that can be under the size rule: a vertex the shader drops costs SwiftShader about what a
 * drawn point does. Larger first, too, because the largest is the next to be drawn as an atom, which comes before
 * every coverage point: painted after the smaller ones, its point lay over them wherever it stood, and the picture
 * jumped when it crossed the rule. The list goes once to the card and the page lets its copy go.
 */
export function coverageOf(rows: Rows<AtomRow>, material: ShaderMaterial): Points {
  const points = atomPoints(rows, material);
  const prepared = preparationOf(rows);
  const known = prepared.coverage;
  const counts = new Map<number, number>();
  if (!known) rows.forEach((row) => counts.set(row.radius, (counts.get(row.radius) ?? 0) + 1));
  const radii = known?.radii ?? Float64Array.from(counts.keys()).sort();
  const upTo = known?.upTo ?? new Uint32Array(radii.length);
  const next = new Map<number, number>();
  let reached = 0;
  if (!known) radii.forEach((radius, at) => {
    reached += counts.get(radius)!;
    upTo[at] = reached;
    next.set(radius, rows.length - reached);
  });
  const list = listOf(rows.length);
  if (known) list.data.set(known.list);
  else rows.forEach((row, at) => {
    const slot = next.get(row.radius)!;
    list.data[slot] = at;
    next.set(row.radius, slot + 1);
  });
  prepared.coverage = { radii, upTo, list: list.data };
  list.texture.needsUpdate = true;
  list.texture.onUpdate = () => ((list.texture.image as { data: unknown }).data = new Float32Array(0));
  const dispose = () => {
    points.geometry.removeEventListener("dispose", dispose);
    list.texture.dispose();
    list.texture.image.data = new Float32Array(0);
  };
  points.geometry.addEventListener("dispose", dispose);
  material.uniforms.listed.value = 1;
  material.uniforms.rowList.value = list.texture;
  points.userData.coverage = { radii, upTo } satisfies ByRadius;
  return points;
}

/**
 * Draw of each coverage mesh under `root` only the rows that can be under the size rule, for a frame giving the
 * deepest atom `least` device pixels to an angstrom (0 when that is unknown: every row), and leave out a mesh with
 * none. Returns how many draw.
 */
export function showCoverage(root: Object3D, least: number): number {
  // A hundredth past the shaders' own test, so no row they would cover is left out of the range.
  const below = least > 0 ? (HIDDEN_PIXELS * 1.01) / least : Infinity;
  let shown = 0;
  root.traverse((object) => {
    const byRadius = object.userData.coverage as ByRadius | undefined;
    if (!byRadius) return;
    let reach = 0;
    while (reach < byRadius.radii.length && byRadius.radii[reach] * (byRadius.smallest ?? 1) < below) reach += 1;
    const count = reach ? byRadius.upTo[reach - 1] : 0;
    (object as Points).geometry.setDrawRange(byRadius.upTo[byRadius.upTo.length - 1] - count, count);
    object.visible = COVERS && count > 0;
    if (object.visible) shown += 1;
  });
  return shown;
}

const modelView = new Matrix4();

/**
 * The device pixels to an angstrom the deepest atom of `details` is drawn at, `height` device pixels tall: the same
 * for every atom under an orthographic camera, and under perspective at the farthest atom's depth, measured from the
 * bricks (`Detail.depthRange`); 0 where nothing says. A frame on screen (`exact` false) of a scene of more than
 * `MEASURED_BY_BRICKS` atoms reads the brick boxes alone (`Detail.boxRange`), which lie no nearer than the atoms: the
 * answer is then no larger, so the coverage pass's range still holds every row the shaders could cover.
 */
export function leastPixels(camera: Camera, subject: Object3D, details: Iterable<Detail>, height: number, exact = true): number {
  const projection = camera.projectionMatrix.elements;
  if (projection[15] > 0.5) return (projection[5] * height) / 2;
  modelView.multiplyMatrices(camera.matrixWorldInverse, subject.matrixWorld);
  const m = modelView.elements;
  let deepest = 0;
  for (const detail of details) {
    const range = (!exact && detail.atoms > MEASURED_BY_BRICKS ? detail.boxRange : detail.depthRange)(-m[2], -m[6], -m[10]);
    if (!range) continue;
    deepest = Math.max(deepest, range.front - m[14]);
  }
  return deepest > 0 ? (projection[5] * height) / (2 * deepest) : 0;
}
