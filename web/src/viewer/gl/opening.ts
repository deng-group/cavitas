import { FloatType, RedFormat, RGFormat, RGBAFormat, Scene, type DataTexture, type Object3D, type Camera, type Material, type WebGLRenderer } from "three";
import { yieldPage } from "../../lib/yield-page";
import type { Detail, DetailView } from "./detail";
import { sliceSender } from "./slice-upload";
import { showCoverage, leastPixels } from "./coverage";
import { choose, standInPixels } from "./primitives";
import { floatsOf } from "./packed-textures";

/** The same program compilation used by normal viewers, including panes sharing one context. */
export function compilePrograms(renderer: WebGLRenderer, scene: Scene, camera: Camera): Promise<void> | null {
  if (!renderer.extensions.has("KHR_parallel_shader_compile")) return null;
  // Three's compiler traverses hidden meshes too. Compile exactly the materials this first picture uses,
  // against the real scene's lighting/environment, without moving any object or changing its visibility.
  const visible = new Scene();
  visible.traverse = take => scene.traverseVisible(object => {
    const material = (object as Object3D & { material?: Material | Material[] }).material;
    if (!material) return;
    if (Array.isArray(material)) {
      const shown = material.filter(material => material.visible);
      if (!shown.length) return;
      const copy = object.clone(false) as Object3D & { material: Material[] };
      copy.material = shown;
      take(copy);
    } else if (material.visible) take(object);
  });
  return renderer.compileAsync(visible, camera, scene).then(() => undefined, () => undefined);
}

/**
 * Initial GPU work runs beside the tab model. No draw can see a partly uploaded scene. With no `renderer` (WebGPU draws the
 * viewer) the first frame is planned and nothing is uploaded. `software`: the card is a processor (`gl/budget.ts`).
 */
export async function prepareOpening(renderer: WebGLRenderer | null, scene: Scene, subject: Object3D, details: Iterable<Detail>,
  view: DetailView, software: boolean, signal: AbortSignal): Promise<void> {
  await yieldPage(signal);
  const covered = showCoverage(scene, leastPixels(view.camera, subject, details, view.height));
  const ortho = view.camera.projectionMatrix.elements[15] > .5;
  choose(scene, standInPixels(ortho ? view.camera.projectionMatrix.elements[5] * view.height / 2 : 0, software), covered);
  scene.updateMatrixWorld();
  const planned = performance.now();
  for (const detail of details) await detail.prepare(view, signal);
  performance.measure("cavitas.open.plan", { start: planned, end: performance.now() });
  if (!renderer) return;
  const textures = new Set<DataTexture>();
  scene.traverseVisible((object) => {
    const materials = (object as Object3D & { material?: { visible?: boolean; uniforms?: Record<string, { value: unknown }> } }).material;
    if (materials?.visible === false) return;
    for (const uniform of Object.values(materials?.uniforms ?? {})) {
      const texture = uniform.value as DataTexture | null;
      if (texture?.isDataTexture && texture.type === FloatType &&
        (texture.format === RedFormat || texture.format === RGFormat || texture.format === RGBAFormat) &&
        (texture.image.data as Float32Array)?.length) textures.add(texture);
    }
  });
  const send = sliceSender(() => signal.aborted ? null : renderer, true);
  const uploading = performance.now();
  let waiting = 0, slices = 0;
  for (const texture of textures) {
    const channels = texture.format === RedFormat ? 1 : texture.format === RGFormat ? 2 : 4;
    const rows = Math.max(1, Math.floor(4 * 2 ** 20 / (texture.image.width * channels * 4)));
    // Allocation also calls onUpdate. A coverage texture releases its buffer only after its last slice.
    const updated = texture.onUpdate;
    texture.onUpdate = null;
    try {
      let version: number;
      do {
        floatsOf(texture);
        version = texture.version;
        for (let first = 0; first < texture.image.height; first += rows) {
          const paused = performance.now();
          await yieldPage(signal);
          waiting += performance.now() - paused;
          slices++;
          if (texture.version !== version) break;
          send(texture, first, Math.min(rows, texture.image.height - first));
          // Storage allocation increments the version once; a later write must restart all slices.
          version = texture.version;
        }
      } while (texture.version !== version);
    } finally { texture.onUpdate = updated; }
    updated?.(texture);
  }
  performance.measure("cavitas.open.upload", { start: uploading, end: performance.now(), detail: { waiting, slices } });
}
