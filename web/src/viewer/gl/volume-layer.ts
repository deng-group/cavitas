import {
  BufferAttribute,
  BufferGeometry,
  Color,
  CustomBlending,
  DoubleSide,
  GLSL3,
  HalfFloatType,
  Matrix3,
  Mesh,
  NearestFilter,
  NormalBlending,
  Object3D,
  OneFactor,
  Points,
  ShaderMaterial,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type Camera,
  type Material,
  type Scene,
  type WebGLRenderer,
} from "three";
import { depthWindow } from "./edge-depth";
import { channels } from "../../lib/color";
import type { ShapeLayer } from "./shapes";
import type { Plane } from "../cut-plane";
import type { Cell, LatticeDocument, VolumeDocument } from "../../types";
import { cloudSteps, outlineArrays, surfaceArrays, windowShifts, windowSpan, type VolumeMode } from "../volume";

/**
 * The density layer (`spec/rendering/volume-transparency.md`): dots or nested surfaces blended order-independently
 * (weighted blended OIT, McGuire and Bavoil 2013) against the opaque structure, and contour lines as opaque bars
 * along each level's outline from the camera.
 *
 * **Geometry goes to the card once a record.** The record's dots, triangles and bars stand in the fundamental cell.
 * Each drawn cell draws them at the lattice shifts the window needs (`windowShifts`), and every fragment outside the
 * window or past the cut plane is dropped on the card, so a slid box or a turned plane is a change of uniforms.
 *
 * **One hook, every caller.** As `gl/parts-depth.ts`: the composite is a full-screen triangle at the end of the
 * transparent list, and its `onBeforeRender` draws the opaque scene's depth into the layer's own target, colour
 * locked off, then the layer's primitives (on `VOLUME_LAYER`, which the scene's camera never sees) into two
 * accumulation attachments. A lone canvas, a pane of a shared canvas, a tiled still and every played frame all
 * draw the density with it.
 */

/** The layer the dots and triangles live on; the scene's own camera never sees it. */
export const VOLUME_LAYER = 2;
/** A contour bar's width, Å. */
export const CONTOUR_WIDTH = 0.08;
/** The highest alpha a fragment accumulates, so `-log(1 - α)` stays finite. */
const MOST_ALPHA = 0.995;
/**
 * The look (`spec/rendering/volume-surfaces.md`): one hue, its lightness the level. The outermost level is the hue
 * mixed `PALEST` of the way to white and drawn at `OUTER_ALPHA` of the opacity; the innermost is the hue itself at the
 * full opacity. A sheet seen edge-on gains alpha up to `RIM` times, as glass does, so a shell reads as a shell.
 * Light from the viewer's upper left: half Lambert, half flat, and a small white highlight.
 */
const PALEST = 0.4;
const OUTER_ALPHA = 0.7;
const RIM = 1.6;
const LIGHT = "normalize(vec3(-0.45, 0.55, 0.70))";
/**
 * A dot's alpha as a share of the layer's opacity. A cloud is tens of thousands of dots that overlap on screen, so each
 * is faint and only where many stand together does the colour build up: at 0.35 a dot is 0.12, and the core
 * saturates where about twenty dots meet on a pixel.
 */
const DOT_ALPHA = 0.35;

/** How the last volume layer blended: `"weighted"` or why it fell back to mesh order, for a check to read. */
export let volumeBlend = "none";

/** Where the record's copies stand: the lattice, the window's fractional origin, the drawn cells and the cut. */
export interface VolumePlace {
  record: VolumeDocument;
  lattice: LatticeDocument;
  origin: readonly number[];
  cells: readonly Cell[];
  plane: Plane | null;
}

const LEVEL_COLOUR = /* glsl */ `
  vec3 levelColour(vec3 tint, float level) { return mix(vec3(1.0), tint, ${(1 - PALEST).toFixed(3)} + ${PALEST.toFixed(3)} * level); }
`;

const ACCUMULATE = /* glsl */ `
  layout(location = 0) out vec4 accum;
  layout(location = 1) out vec4 reveal;
  uniform float oit;
  void deposit(vec3 color, float alpha, float depth) {
    alpha = min(alpha, ${MOST_ALPHA});
    if (oit < 0.5) { accum = vec4(color, alpha); reveal = vec4(0.0); return; }
    float weight = clamp(alpha * 0.03 / (1e-5 + pow(depth / 200.0, 4.0)), 1e-2, 3e3);
    accum = vec4(color * alpha * weight, alpha * weight);
    reveal = vec4(-log(1.0 - alpha), 0.0, 0.0, 0.0);
  }
`;

/** The window and the cut, on the card: `clipped(world)` is true for a fragment the picture leaves out. */
const CLIP = /* glsl */ `
  uniform mat3 inverse;
  uniform vec3 cellOffset;
  uniform vec3 origin;
  uniform float cut;
  uniform vec3 planePoint;
  uniform vec3 planeNormal;
  bool clipped(vec3 world) {
    vec3 f = inverse * (world - cellOffset) - origin;
    if (any(lessThan(f, vec3(-1e-6))) || any(greaterThanEqual(f, vec3(1.0 - 1e-6)))) return true;
    return cut > 0.5 && dot(world - planePoint, planeNormal) > 1e-9;
  }
`;

const columns = (m: number[][]): Matrix3 => new Matrix3().set(m[0][0], m[1][0], m[2][0], m[0][1], m[1][1], m[2][1], m[0][2], m[1][2], m[2][2]);

function placeUniforms(place: VolumePlace): Record<string, { value: unknown }> {
  return {
    inverse: { value: columns(place.lattice.inverse) },
    cellOffset: { value: new Vector3() },
    origin: { value: new Vector3(...place.origin) },
    shift: { value: new Vector3() },
    strength: { value: 1 },
    cut: { value: place.plane ? 1 : 0 },
    planePoint: { value: new Vector3(...(place.plane?.point ?? [0, 0, 0])) },
    planeNormal: { value: new Vector3(...(place.plane?.normal ?? [0, 0, 1])) },
  };
}

function accumulating(material: ShaderMaterial): ShaderMaterial {
  material.transparent = true;
  material.depthWrite = false;
  material.depthTest = true;
  material.blending = CustomBlending;
  material.blendSrc = OneFactor;
  material.blendDst = OneFactor;
  material.blendSrcAlpha = OneFactor;
  material.blendDstAlpha = OneFactor;
  return material;
}

/** `geometry` drawn once a drawn cell and window shift, each a clone of `base` placed there. */
function copies(place: VolumePlace, geometry: BufferGeometry, base: ShaderMaterial, make: (geometry: BufferGeometry, material: ShaderMaterial) => Mesh): Mesh[] {
  const m = place.lattice.matrix;
  const cartesian = (f: number[]) => [0, 1, 2].map((axis) => f[0] * m[0][axis] + f[1] * m[1][axis] + f[2] * m[2][axis]);
  const shifts = windowShifts(place.origin).map(cartesian);
  return place.cells.filter((cell) => cell.opacity > 0).flatMap((cell) => shifts.map((shift) => {
    const material = base.clone();
    material.uniforms.cellOffset.value = new Vector3(...cell.offset);
    material.uniforms.shift.value = new Vector3(...shift).add(new Vector3(...cell.offset));
    material.uniforms.strength.value = cell.opacity;
    const mesh = make(geometry, material);
    mesh.frustumCulled = false;
    return mesh;
  }));
}

/** Geometry built once a record and kept with it: re-placing the layer uploads nothing. */
const built = new WeakMap<VolumeDocument, Map<string, BufferGeometry>>();
function geometryOf(record: VolumeDocument, key: string, build: () => BufferGeometry): BufferGeometry {
  let kept = built.get(record);
  if (!kept) built.set(record, (kept = new Map()));
  let geometry = kept.get(key);
  if (!geometry) kept.set(key, (geometry = build()));
  return geometry;
}

/** The cloud: screen-sized points from one buffer of sixteen-bit fractional coordinates, 6 bytes a dot. */
function cloudPoints(place: VolumePlace, color: Color, opacity: number, dotPixels: number): Mesh[] {
  const geometry = geometryOf(place.record, "cloud", () => {
    const made = new BufferGeometry();
    made.setAttribute("position", new BufferAttribute(cloudSteps(place.record), 3, true));
    return made;
  });
  const base = accumulating(new ShaderMaterial({
    glslVersion: GLSL3,
    uniforms: { tint: { value: color }, opacity: { value: opacity }, oit: { value: 1 }, lattice: { value: columns(place.lattice.matrix) },
      pointSize: { value: dotPixels }, ...placeUniforms(place) },
    vertexShader: /* glsl */ `
      uniform mat3 lattice;
      uniform vec3 origin;
      uniform vec3 cellOffset;
      uniform float pointSize;
      out vec3 world;
      out float vDepth;
      void main() {
        world = lattice * (fract(position - origin) + origin) + cellOffset;
        vec4 view = modelViewMatrix * vec4(world, 1.0);
        vDepth = -view.z;
        gl_PointSize = pointSize;
        gl_Position = projectionMatrix * view;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 tint;
      uniform float opacity;
      uniform float strength;
      in vec3 world;
      in float vDepth;
      ${CLIP}
      ${ACCUMULATE}
      void main() {
        vec2 corner = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(corner, corner);
        if (r2 > 1.0 || (cut > 0.5 && dot(world - planePoint, planeNormal) > 1e-9)) discard;
        deposit(tint, opacity * ${DOT_ALPHA.toFixed(3)} * strength * (1.0 - smoothstep(0.5, 1.0, r2)), vDepth);
      }
    `,
  }));
  return place.cells.filter((cell) => cell.opacity > 0).map((cell) => {
    const material = base.clone();
    material.uniforms.cellOffset.value = new Vector3(...cell.offset);
    material.uniforms.strength.value = cell.opacity;
    const points = new Points(geometry, material) as unknown as Mesh;
    points.frustumCulled = false;
    points.onBeforeRender = (renderer) => {
      material.uniforms.pointSize.value = dotPixels * renderer.getPixelRatio();
    };
    return points;
  });
}

const SHIFTED_VERTEX = /* glsl */ `
  uniform vec3 shift;
  out vec3 world;
  out float vDepth;
`;

function surfaceMeshes(place: VolumePlace, color: Color, opacity: number): Mesh[] {
  const geometry = geometryOf(place.record, "surface", () => {
    const { positions, normals, levels } = surfaceArrays(place.record);
    const made = new BufferGeometry();
    made.setAttribute("position", new BufferAttribute(positions, 3));
    made.setAttribute("normal", new BufferAttribute(normals, 3));
    made.setAttribute("level", new BufferAttribute(levels, 1));
    return made;
  });
  if (!geometry.getAttribute("position").count) return [];
  const base = accumulating(new ShaderMaterial({
    glslVersion: GLSL3,
    side: DoubleSide,
    uniforms: { tint: { value: color }, opacity: { value: opacity }, oit: { value: 1 }, ...placeUniforms(place) },
    vertexShader: /* glsl */ `
      in float level;
      ${SHIFTED_VERTEX}
      out vec3 vNormal;
      out float vLevel;
      void main() {
        world = position + shift;
        vec4 view = modelViewMatrix * vec4(world, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vLevel = level;
        vDepth = -view.z;
        gl_Position = projectionMatrix * view;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 tint;
      uniform float opacity;
      uniform float strength;
      in vec3 world;
      in float vDepth;
      in vec3 vNormal;
      in float vLevel;
      ${CLIP}
      ${LEVEL_COLOUR}
      ${ACCUMULATE}
      void main() {
        if (clipped(world)) discard;
        vec3 n = normalize(vNormal);
        if (n.z < 0.0) n = -n;
        vec3 light = ${LIGHT};
        float lambert = max(dot(n, light), 0.0);
        float highlight = pow(max(dot(n, normalize(light + vec3(0.0, 0.0, 1.0))), 0.0), 48.0);
        vec3 colour = levelColour(tint, vLevel) * (0.5 + 0.5 * lambert) + vec3(0.35 * highlight);
        float edge = 1.0 - n.z;
        float alpha = opacity * mix(${OUTER_ALPHA.toFixed(3)}, 1.0, vLevel) * (1.0 + ${(RIM - 1).toFixed(3)} * edge * edge);
        deposit(min(colour, vec3(1.0)), alpha * strength, vDepth);
      }
    `,
  }));
  return copies(place, geometry, base, (shared, material) => new Mesh(shared, material));
}

/**
 * Contour lines: each level's outline as the camera sees it, so they turn with the view. Every shared edge of a level's
 * surface is a quad uploaded once; the vertex shader keeps it, as a bar `CONTOUR_WIDTH` wide facing the camera, only
 * where one of its two triangles faces the camera and the other faces away, and folds it to nothing elsewhere.
 */
function contourMeshes(place: VolumePlace, color: Color): Mesh[] {
  const geometry = geometryOf(place.record, "contours", () => {
    const { ends, others, sides, normalsA, normalsB, levels } = outlineArrays(place.record, place.lattice.inverse);
    const made = new BufferGeometry();
    made.setAttribute("position", new BufferAttribute(ends, 3));
    made.setAttribute("other", new BufferAttribute(others, 3));
    made.setAttribute("side", new BufferAttribute(sides, 1));
    made.setAttribute("normalA", new BufferAttribute(normalsA, 3));
    made.setAttribute("normalB", new BufferAttribute(normalsB, 3));
    made.setAttribute("level", new BufferAttribute(levels, 1));
    return made;
  });
  if (!geometry.getAttribute("position").count) return [];
  const base = new ShaderMaterial({
    glslVersion: GLSL3,
    side: DoubleSide,
    uniforms: { tint: { value: color }, ...placeUniforms(place) },
    vertexShader: /* glsl */ `
      in vec3 other;
      in float side;
      in vec3 normalA;
      in vec3 normalB;
      in float level;
      ${SHIFTED_VERTEX}
      out float vLevel;
      void main() {
        world = position + shift;
        vLevel = level;
        vec4 view = modelViewMatrix * vec4(world, 1.0);
        vec3 toCamera = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(-view.xyz);
        float facingA = dot(normalMatrix * normalA, toCamera);
        float facingB = dot(normalMatrix * normalB, toCamera);
        if (facingA * facingB > 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        vec3 along = (modelViewMatrix * vec4(other + shift, 1.0)).xyz - view.xyz;
        vec3 across = normalize(cross(along, toCamera));
        view.xyz += across * side * ${(CONTOUR_WIDTH / 2).toFixed(3)};
        vDepth = -view.z;
        gl_Position = projectionMatrix * view;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 tint;
      uniform float strength;
      in vec3 world;
      in float vDepth;
      in float vLevel;
      ${CLIP}
      ${LEVEL_COLOUR}
      out vec4 fragment;
      void main() {
        if (clipped(world)) discard;
        fragment = vec4(levelColour(tint, vLevel), strength);
      }
    `,
  });
  return copies(place, geometry, base, (shared, material) => {
    material.transparent = material.uniforms.strength.value < 1;
    material.depthWrite = !material.transparent;
    return new Mesh(shared, material);
  });
}

const writesOpaqueDepth = (material: Material): boolean =>
  material.visible && !material.transparent && material.colorWrite && material.depthWrite && material.depthTest;

/** The full-screen composite and the passes it runs before itself. */
function compositeMesh(primitives: Mesh[], corners: readonly Vector3[]): { mesh: Mesh; dispose(): void } {
  const targets = new Map<string, WebGLRenderTarget>();
  const viewport = new Vector4();
  const window = { value: new Vector4(0, 0, 1, 1) };
  const accum = { value: null as unknown };
  const reveal = { value: null as unknown };
  const geometry = new BufferGeometry();
  const quad = new BufferAttribute(new Float32Array(18), 3);
  geometry.setAttribute("position", quad);
  const corner = new Vector3();
  const material = new ShaderMaterial({
    glslVersion: GLSL3,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: NormalBlending,
    uniforms: { accum, reveal, window },
    vertexShader: /* glsl */ `void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform highp sampler2D accum;
      uniform highp sampler2D reveal;
      uniform vec4 window;
      out vec4 fragment;
      void main() {
        ivec2 texel = clamp(ivec2(gl_FragCoord.xy - window.xy), ivec2(0), ivec2(window.zw) - 1);
        vec4 sum = texelFetch(accum, texel, 0);
        float coverage = 1.0 - exp(-texelFetch(reveal, texel, 0).r);
        if (coverage <= 0.0) discard;
        fragment = vec4(sum.rgb / max(sum.a, 1e-5), coverage);
      }
    `,
  });
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1e9;
  let usable: boolean | null = null;

  const fallBack = (why: string) => {
    volumeBlend = why;
    material.visible = false;
    for (const primitive of primitives) {
      const own = primitive.material as ShaderMaterial;
      own.uniforms.oit.value = 0;
      own.blending = NormalBlending;
      primitive.layers.set(0);
    }
  };

  const targetFor = (width: number, height: number): WebGLRenderTarget => {
    const key = `${width}x${height}`;
    let target = targets.get(key);
    if (!target) {
      for (const old of targets.values()) old.dispose();
      targets.clear();
      target = new WebGLRenderTarget(width, height, { count: 2, type: HalfFloatType, depthBuffer: true, stencilBuffer: false,
        minFilter: NearestFilter, magFilter: NearestFilter });
      targets.set(key, target);
    }
    return target;
  };

  /**
   * The layer's box on screen, as normalised device coordinates `[left, bottom, right, top]`: the passes and the
   * composite touch those pixels alone, which is most of what a density that fills part of the picture saves. The
   * whole screen where a corner stands behind the camera.
   */
  const screenSpan = (camera: Camera): [number, number, number, number] => {
    let [left, bottom, right, top] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const at of corners) {
      corner.copy(at).applyMatrix4(mesh.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
      if (corner.z >= 0) return [-1, -1, 1, 1];
      corner.applyMatrix4(camera.projectionMatrix);
      left = Math.min(left, corner.x);
      right = Math.max(right, corner.x);
      bottom = Math.min(bottom, corner.y);
      top = Math.max(top, corner.y);
    }
    return [Math.max(-1, left), Math.max(-1, bottom), Math.min(1, right), Math.min(1, top)];
  };

  mesh.onBeforeRender = (renderer: WebGLRenderer, scene: Scene, camera: Camera) => {
    if (usable === null) {
      usable = Boolean(renderer.capabilities.isWebGL2 && renderer.extensions.has("EXT_color_buffer_float"));
      if (!usable) {
        fallBack("mesh order: no float colour targets (EXT_color_buffer_float)");
        return;
      }
      volumeBlend = "weighted";
    }
    if (!usable) return;
    const previous = renderer.getRenderTarget();
    const drawn = previous
      ? renderer.getCurrentViewport(viewport)
      : renderer.getViewport(viewport).multiplyScalar(renderer.getPixelRatio()).floor();
    const [x, y, width, height] = depthWindow(drawn);
    const target = targetFor(width, height);
    const [left, bottom, right, top] = screenSpan(camera);
    const across = (ndc: number, size: number) => Math.min(size, Math.max(0, Math.round(((ndc + 1) / 2) * size)));
    const x0 = Math.max(0, across(left, width) - 2);
    const y0 = Math.max(0, across(bottom, height) - 2);
    const x1 = Math.min(width, across(right, width) + 2);
    const y1 = Math.min(height, across(top, height) + 2);
    if (x1 <= x0 || y1 <= y0) {
      quad.array.fill(0);
      quad.needsUpdate = true;
      return;
    }
    target.scissor.set(x0, y0, x1 - x0, y1 - y0);
    target.scissorTest = true;
    const [l, b, r, t] = [(2 * x0) / width - 1, (2 * y0) / height - 1, (2 * x1) / width - 1, (2 * y1) / height - 1];
    quad.array.set([l, b, 0, r, b, 0, r, t, 0, l, b, 0, r, t, 0, l, t, 0]);
    quad.needsUpdate = true;
    window.value.set(x, y, width, height);
    accum.value = target.textures[0];
    reveal.value = target.textures[1];

    const hidden: Object3D[] = [];
    scene.traverseVisible((object) => {
      const own = (object as Mesh).material as Material | Material[] | undefined;
      if (!own || object === mesh) return;
      if (Array.isArray(own) ? !own.every(writesOpaqueDepth) : !writesOpaqueDepth(own)) hidden.push(object);
    });
    const clears = renderer.autoClear;
    const seen = camera.layers.mask;
    const clearColor = renderer.getClearColor(new Color());
    const clearAlpha = renderer.getClearAlpha();
    const colour = renderer.state.buffers.color;
    for (const object of hidden) object.visible = false;
    mesh.visible = false;
    try {
      renderer.setRenderTarget(target);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, false);
      renderer.autoClear = false;
      colour.setMask(false);
      colour.setLocked(true);
      renderer.render(scene, camera);
      colour.setLocked(false);
      colour.setMask(true);
      for (const object of hidden) object.visible = true;
      camera.layers.set(VOLUME_LAYER);
      renderer.render(scene, camera);
    } finally {
      colour.setLocked(false);
      for (const object of hidden) object.visible = true;
      mesh.visible = true;
      camera.layers.mask = seen;
      renderer.autoClear = clears;
      renderer.setClearColor(clearColor, clearAlpha);
      renderer.setRenderTarget(previous);
    }
  };

  return {
    mesh,
    dispose() {
      for (const target of targets.values()) target.dispose();
      targets.clear();
      geometry.dispose();
      material.dispose();
    },
  };
}

/** The fractional span of what `mode` draws in the fundamental cell, kept with the record. */
const spans = new WeakMap<VolumeDocument, Map<VolumeMode, [number[], number[]]>>();
function spanOf(place: VolumePlace, mode: VolumeMode): [number[], number[]] {
  let kept = spans.get(place.record);
  if (!kept) spans.set(place.record, (kept = new Map()));
  let span = kept.get(mode);
  if (span) return span;
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  const inverse = place.lattice.inverse;
  if (mode === "cloud") {
    const steps = cloudSteps(place.record);
    for (let at = 0; at < steps.length; at += 1) {
      const value = steps[at] / 65535;
      low[at % 3] = Math.min(low[at % 3], value);
      high[at % 3] = Math.max(high[at % 3], value);
    }
  } else {
    const { positions } = surfaceArrays(place.record);
    for (let at = 0; at < positions.length; at += 3) {
      for (let axis = 0; axis < 3; axis += 1) {
        const value = positions[at] * inverse[0][axis] + positions[at + 1] * inverse[1][axis] + positions[at + 2] * inverse[2][axis];
        low[axis] = Math.min(low[axis], value);
        high[axis] = Math.max(high[axis], value);
      }
    }
  }
  kept.set(mode, (span = [low, high]));
  return span;
}

/** The eight corners of the drawn span in every drawn cell, in the layer's own coordinates. */
function spanCorners(place: VolumePlace, mode: VolumeMode): Vector3[] {
  const [low, high] = spanOf(place, mode);
  const [from, to] = windowSpan(low, high, place.origin);
  const m = place.lattice.matrix;
  const corners: Vector3[] = [];
  for (const cell of place.cells) {
    if (cell.opacity <= 0) continue;
    for (let bits = 0; bits < 8; bits += 1) {
      const f = [0, 1, 2].map((axis) => ((bits >> axis) & 1 ? to[axis] : from[axis]));
      corners.push(new Vector3(...[0, 1, 2].map((axis) => f[0] * m[0][axis] + f[1] * m[1][axis] + f[2] * m[2][axis] + cell.offset[axis])));
    }
  }
  return corners;
}

/** The density as it is drawn in `mode`: dots or surfaces through the weighted pass, contours as opaque bars. */
export function volumeLayer(place: VolumePlace, mode: VolumeMode, style: { color: string; opacity: number; dot: number }): ShapeLayer {
  const root = new Object3D();
  const rgb = channels(style.color) ?? [194, 37, 92];
  const color = new Color(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
  const materials: ShaderMaterial[] = [];
  const disposers: (() => void)[] = [];
  const blended = mode === "cloud" ? cloudPoints(place, color, style.opacity, style.dot)
    : mode === "surface" ? surfaceMeshes(place, color, style.opacity) : [];
  for (const primitive of blended) {
    primitive.layers.set(VOLUME_LAYER);
    root.add(primitive);
  }
  if (blended.length) {
    const composite = compositeMesh(blended, spanCorners(place, mode));
    root.add(composite.mesh);
    disposers.push(composite.dispose);
  }
  const lines = mode === "contours" ? contourMeshes(place, color) : [];
  for (const line of lines) root.add(line);
  for (const drawn of [...blended, ...lines]) disposers.push(() => (drawn.material as ShaderMaterial).dispose());
  return {
    root,
    materials,
    fade() {},
    uniform() {},
    swell() {},
    blended() {},
    dispose() {
      for (const dispose of disposers) dispose();
    },
  };
}
