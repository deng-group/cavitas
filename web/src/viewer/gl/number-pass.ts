/**
 * What is drawn in one pixel, answered by drawing it again with numbers in place of colours, into a target of one pixel:
 * the way deck.gl finds what was clicked (https://github.com/visgl/deck.gl/blob/master/docs/developer-guide/custom-layers/picking.md).
 * Every mesh keeps its own shaders, so cuts, windows, playback and depth decide as they do in the picture.
 *
 * Atoms and layers' pieces have numbers. Sticks and solid surfaces are drawn with none, so what they hide is not found.
 */
import { Color, DoubleSide, GLSL3, Matrix3, Matrix4, Mesh, NearestFilter, NoBlending, RGBAIntegerFormat, ShaderMaterial, UnsignedIntType, Vector3,
  WebGLRenderTarget, type Camera, type Object3D, type WebGLRenderer } from "three";
import type { Mat3, Vec3 } from "../../types";
import { ATOM_TEXELS } from "./instances";

/** A lattice shift packed ten bits an axis, `IMAGE_MIDDLE` standing for none. */
export const IMAGE_MIDDLE = 512;
export const unpackedImage = (packed: number): Vec3 => [0, 10, 20].map((shift) => ((packed >> shift) & 1023) - IMAGE_MIDDLE || 0) as Vec3;

/** The mesh a pixel shows, its number (a site, or a piece's own), the packed lattice shift of an atom's copy, and the point of it there. */
export interface Numbered { mesh: Object3D; number: number; image: number; point: Vec3 }
/** What a mesh is in the number pass, or null where it is left out: see-through things that are neither an atom nor a piece hide nothing. */
export type NumberKind = "atom" | "piece" | "cover";
export function numberKind(mesh: Object3D): NumberKind | null {
  const material = (mesh as Mesh).material as ShaderMaterial | undefined;
  if (Array.isArray(material) || !material?.visible) return null;
  // The scene's own atoms and sticks, and the pass over the same rows for what a layer's values let light through (`viewer/layer-atoms.ts`): never an outline or a marker.
  const { imposter, seeThrough } = material.userData as { imposter?: string; seeThrough?: boolean }, group = mesh.userData.batch ?? mesh.userData.batchOfTwin;
  if (imposter === "piece") return material.colorWrite ? "piece" : null;
  if (seeThrough) return imposter === "sphere" ? "atom" : null;
  if (imposter === "sphere" && group) return "atom";
  return imposter === "cylinder" && group || imposter === "surface" && !material.transparent && material.colorWrite ? "cover" : null;
}

const MAIN = /void main\(\) \{/;
const once = (source: string, found: RegExp, put: string): string => {
  if (!found.test(source)) throw new Error(`number pass: a shader has no ${found}`);
  return source.replace(found, () => put);
};
const NUMBERS: Record<NumberKind, (material: ShaderMaterial) => string> = {
  atom: () => /* glsl */ `
    vec4 row = rowTexel(rowSlot(), 0, ${ATOM_TEXELS});
    ivec3 image = clamp(ivec3(round(numberInverse * row.yzw)) + ${IMAGE_MIDDLE}, 0, 1023);
    vNumber = uvec2(uint(row.x + 0.5), uint(image.x | image.y << 10 | image.z << 20));`,
  piece: (material) => {
    const { piece } = material.userData, triangle = piece === "triangle";
    // A ribbon's number is that of the nearer of a stretch's two points.
    if (piece === "ribbon") return "vNumber = uvec2(uint(texelOf(instanceRows, gl_InstanceID % int(rowCount), 2).w + vShare + 0.5), 0u);";
    return `vNumber = uvec2(uint(texelOf(instanceRows, (gl_VertexID / ${triangle ? 3 : 6}) % int(rowCount), ${triangle ? 3 : 2}).w + 0.5), 0u);`;
  },
  cover: () => "vNumber = uvec2(0u);",
};
/** `material`'s own shaders, writing which mesh, its number, its shift and its depth in place of a colour. */
function numbered(material: ShaderMaterial, kind: NumberKind): ShaderMaterial {
  const vertex = once(material.vertexShader, MAIN, "void shown() {"), fragment = once(once(material.fragmentShader, MAIN, "void shown() {"), /out vec4 fragment;/, "vec4 fragment;");
  return new ShaderMaterial({
    glslVersion: GLSL3, side: material.side ?? DoubleSide, blending: NoBlending, defines: { ...material.defines },
    vertexShader: `uniform mat3 numberInverse;\nflat out uvec2 vNumber;\n${vertex}\nvoid main() {\n  shown();\n  ${NUMBERS[kind](material)}\n}`,
    fragmentShader: `uniform float numberOwner;\nflat in uvec2 vNumber;\nlayout(location = 0) out highp uvec4 numbers;\n${fragment}
void main() {
  shown();
  if (fragment.a <= 0.0) discard;
  numbers = uvec4(uint(numberOwner + 0.5), vNumber, floatBitsToUint(${/gl_FragDepth/.test(fragment) ? "gl_FragDepth" : "gl_FragCoord.z"}));
}`,
  });
}
/** Each material's numbered one, by the values its shaders were compiled to read. */
const materials = new WeakMap<ShaderMaterial, { own: ShaderMaterial; reads: string }>();
/** Each renderer's own pixel: one shared by all would keep every renderer that had drawn into it, and the closed viewer behind it, for as long as the page is open. */
const targets = new WeakMap<WebGLRenderer, WebGLRenderTarget>();

/** What gives the point of the subject a pixel shows at a view depth: its line of sight as it is now, though the camera moves on. */
export function pointSeen(camera: Camera, subject: Object3D, across: number, up: number): (z: number) => Vec3 {
  const { elements: p } = camera.projectionMatrix, perspective = p[15] < 0.5, back = new Matrix4().copy(subject.matrixWorld).invert().multiply(camera.matrixWorld);
  const at = (z: number) => (perspective ? new Vector3(-z * (across + p[8]) / p[0], -z * (up + p[9]) / p[5], z) : new Vector3((across - p[12]) / p[0], (up - p[13]) / p[5], z)).applyMatrix4(back);
  const near = at(-1), step = at(-2).sub(near);
  return (z) => near.clone().addScaledVector(step, -1 - z).toArray() as Vec3;
}
/** The view depth of a depth WebGPU wrote: `depthOf` in `gpu/shader-common.ts` undone, its walls rounded as the shader rounds them. */
export function viewDepthOf(camera: Camera, depth: number): number {
  const p = Float32Array.from(camera.projectionMatrix.elements);
  if (p[15] > 0.5) return (2 * depth - 1 - p[14]) / p[10];
  const near = p[14] / Math.fround(p[10] - 1), far = p[14] / Math.fround(p[10] + 1);
  return -(near + depth * (far - near));
}

/** What `scene` shows at pixel `x`, `y` of a picture `width` by `height`, counted from its top left; null over nothing numbered. */
export async function numberInPixel(renderer: WebGLRenderer, scene: Object3D, subject: Object3D, camera: Camera, { width, height }: { width: number; height: number },
  x: number, y: number, inverse: Mat3): Promise<Numbered | null> {
  const shown: Mesh[] = [], owners: Mesh[] = [], put: (() => void)[] = [], toImage = new Matrix3().set(...inverse.flat() as Parameters<Matrix3["set"]>).transpose();
  scene.traverseVisible((object) => { if ((object as Mesh).isMesh || (object as unknown as { isPoints?: boolean }).isPoints || (object as unknown as { isLine?: boolean }).isLine) shown.push(object as Mesh); });
  for (const mesh of shown) {
    const material = mesh.material as ShaderMaterial, kind = mesh.layers.test(camera.layers) ? numberKind(mesh) : null;
    if (!kind) { mesh.visible = false; put.push(() => { mesh.visible = true; }); continue; }
    const reads = JSON.stringify(material.defines ?? {});
    let held = materials.get(material);
    if (held?.reads !== reads) {
      held?.own.dispose();
      const own = numbered(material, kind);
      material.addEventListener("dispose", () => own.dispose());
      materials.set(material, held = { own, reads });
    }
    const { own } = held!;
    if (kind !== "cover") owners.push(mesh);
    Object.assign(own.uniforms, material.uniforms, { numberOwner: { value: kind === "cover" ? 0 : owners.length }, numberInverse: { value: toImage } });
    mesh.material = own; put.push(() => { mesh.material = material; });
  }
  let target = targets.get(renderer);
  if (!target) targets.set(renderer, target = new WebGLRenderTarget(1, 1, { format: RGBAIntegerFormat, type: UnsignedIntType, internalFormat: "RGBA32UI", minFilter: NearestFilter, magFilter: NearestFilter, generateMipmaps: false }));
  target.viewport.set(-x, y + 1 - height, width, height);
  target.scissor.set(0, 0, 1, 1); target.scissorTest = true;
  const before = renderer.getRenderTarget(), clears = renderer.autoClear, ground = renderer.getClearColor(new Color()), alpha = renderer.getClearAlpha();
  const words = new Uint32Array(4);
  let read: Promise<unknown>;
  try {
    renderer.setRenderTarget(target);
    renderer.autoClear = false; renderer.setClearColor(0, 0); renderer.clear(true, true, true);
    renderer.render(scene, camera);
    read = renderer.readRenderTargetPixelsAsync(target, 0, 0, 1, 1, words);
  } finally {
    for (const back of put) back();
    renderer.autoClear = clears; renderer.setClearColor(ground, alpha); renderer.setRenderTarget(before);
  }
  // The camera may move while the card answers: the point is worked out from where it stood.
  const seen = pointSeen(camera, subject, 2 * (x + 0.5) / width - 1, 1 - 2 * (y + 0.5) / height);
  const { elements: p } = camera.projectionMatrix.clone();
  await read;
  const mesh = owners[words[0] - 1];
  if (!mesh) return null;
  const depth = 2 * new Float32Array(words.buffer, 12, 1)[0] - 1, z = p[15] < 0.5 ? -p[14] / (p[10] + depth) : (depth - p[14]) / p[10];
  return { mesh, number: words[1], image: words[2], point: seen(z) };
}
