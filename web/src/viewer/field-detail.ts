import type { Camera, Object3D, Mesh, ShaderMaterial } from "three";

export interface FieldDetail {
  kind: string; levels: number[]; shapes: readonly (readonly number[])[]; bytes: number[];
  cpuBytes?: number[]; gpuBytes?: number[];
}
const captures = new WeakMap<object, { count: number; previous: unknown }>();

/** On-demand per-pane diagnostics; scenes without a field do no extra work during a frame. */
export function fieldDetails(root: Object3D): FieldDetail[] {
  const details = new Set<FieldDetail>();
  root.traverseVisible(object => {
    const material = (object as Mesh).material;
    for (const m of Array.isArray(material) ? material : material ? [material] : []) {
      if (!m.visible || "SURFACE_PASS" in ((m as ShaderMaterial).defines ?? {})) continue;
      const detail = m.userData.fieldDetail as FieldDetail | undefined;
      if (detail) details.add(detail);
    }
  });
  return [...details];
}

/** Capture callers mark the pane's camera and field sources; ordinary exact atom draws remain interactive field draws. */
export async function finestFieldPicture<T>(camera: Camera, work: () => Promise<T>, subject?: Object3D): Promise<T> {
  const targets = new Set<Record<string, unknown>>([camera.userData]);
  subject?.traverse(object => {
    const material = (object as Mesh).material;
    for (const m of Array.isArray(material) ? material : material ? [material] : []) {
      if (m.userData.region || m.userData.density) targets.add(m.userData);
    }
  });
  targets.forEach(data => {
    let scope = captures.get(data);
    if (!scope) captures.set(data, scope = { count: 0, previous: data.finestFields });
    scope.count++; data.finestFields = true;
  });
  try { return await work(); }
  finally {
    targets.forEach(data => {
      const scope = captures.get(data)!;
      if (--scope.count === 0) { data.finestFields = scope.previous; captures.delete(data); }
    });
  }
}
