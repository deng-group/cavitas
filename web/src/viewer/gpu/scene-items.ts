import { Matrix4, NormalBlending, Vector3, type BufferGeometry, type Camera, type DataTexture, type Mesh, type Object3D, type ShaderMaterial } from "three";
import type { Item } from "./drawer-context";
import { PARTS_DEPTH_LAYER } from "../gl/parts-depth";
import type { Batch } from "../gl/scene";
import type { PointsShown } from "../points/scene";

const isDrawable = (object: Object3D): boolean =>
  (object as Mesh).isMesh === true || (object as { isPoints?: boolean }).isPoints === true ||
  (object as { isLine?: boolean }).isLine === true || (object as { isSprite?: boolean }).isSprite === true;

export interface Found extends Item {
  readonly mesh: Mesh;
  readonly modelView: Matrix4;
}

/** What `three` would draw of `scene`, as items for WebGPU, or every reason WebGPU cannot draw it, joined. */
export function itemsOf(scene: Object3D, camera: Camera): Found[] | string {
  const refusals = new Set<string>();
  const items: Found[] = [];
  scene.traverseVisible((object) => {
    if (!isDrawable(object)) return;
    const material = (object as Mesh).material as ShaderMaterial | ShaderMaterial[] | undefined;
    // An edged part's silhouette for the parts depth: on its own layer, its material hidden from the scene's draw.
    const partsWriter = object.layers.isEnabled(PARTS_DEPTH_LAYER) && !Array.isArray(material) && Boolean(material?.userData.imposter);
    if (!partsWriter && !object.layers.test(camera.layers)) return;
    if (!material || (!partsWriter && (Array.isArray(material) ? material.every((one) => !one.visible) : !material.visible))) return;
    // A pass that writes nothing (the hook the parts depth hangs off) draws nothing.
    if (!Array.isArray(material) && !material.colorWrite && !material.depthWrite && !material.stencilWrite) return;
    if (!Array.isArray(material) && material.userData.densityFallback) return;
    if (!Array.isArray(material) && material.userData.density) {
      items.push({ kind: "density", material, rows: null, geometry: null, topology: null,
        count: 3, culled: false, partsWriter: false, mesh: object as Mesh, modelView: new Matrix4() });
      return;
    }
    if (!Array.isArray(material) && material.userData.regionEdge) {
      items.push({ kind: "region-edge", material, rows: null, geometry: null, topology: null,
        count: 3, culled: false, partsWriter: false, mesh: object as Mesh, modelView: new Matrix4() });
      return;
    }
    if (!Array.isArray(material) && material.userData.region) {
      items.push({ kind: "regions", material, rows: null, geometry: (object as Mesh).geometry,
        topology: "triangle-list", count: 3, culled: false, partsWriter: false,
        mesh: object as Mesh, modelView: new Matrix4() });
      return;
    }
    const kind = Array.isArray(material) ? undefined
      : (material.userData.imposter as "sphere" | "cylinder" | "badge" | "surface" | "line" | "coverage" | "points" | undefined);
    if (kind === "points") {
      const shown = object.userData.points as PointsShown;
      items.push({ kind: "points", material: material as ShaderMaterial, rows: null, geometry: null, topology: null, count: shown.source.points,
        culled: false, partsWriter: false, points: shown, mesh: object as Mesh, modelView: new Matrix4() });
      return;
    }
    if (kind === "coverage") {
      refusals.add("the coverage pass of atoms under the size rule (gl/coverage.ts)");
      return;
    }
    if (!kind || Array.isArray(material)) {
      const shader = ((Array.isArray(material) ? material[0] : material) as ShaderMaterial).vertexShader ?? "";
      refusals.add(`draws a ${object.type} that is not an imposter (${object.name || shader.slice(0, 60).replace(/\s+/g, " ").trim()})`);
      return;
    }
    const batch = (object.userData.batch ?? object.userData.batchOfTwin) as Batch | undefined;
    const before = refusals.size;
    if (kind === "badge" && !(material.uniforms.atlas?.value as { image?: unknown } | null)?.image) refusals.add("badge atlas not drawn yet");
    if (material.transparent && material.blending !== NormalBlending) refusals.add("blending other than normal");
    if (refusals.size !== before) return;
    const mesh = object as Mesh;
    const geometry = mesh.geometry as BufferGeometry;
    const opaque = !material.transparent && material.depthWrite && material.depthTest && material.colorWrite;
    const shaped = kind === "surface" || kind === "line";
    const vertices = Math.min(geometry.drawRange.count, geometry.getAttribute("position")?.count ?? 0);
    items.push({
      kind: ({ sphere: "atoms", cylinder: "bonds", badge: "badges", surface: "surfaces", line: "lines" } as const)[kind as "sphere"],
      material,
      rows: shaped ? null : (material.uniforms.instanceRows.value as DataTexture),
      geometry: shaped ? geometry : null,
      topology: shaped ? ((object as { isLineSegments?: boolean }).isLineSegments ? "line-list" : "triangle-list") : null,
      count: shaped ? vertices : Math.floor(geometry.drawRange.count / ((mesh.userData.corners as number | undefined) ?? 6)),
      // A stacked part is drawn whole in its layer's order: its paint order is stated, not decided by depth.
      culled: !partsWriter && Boolean(batch) && opaque && !batch?.stacked,
      partsWriter,
      mesh,
      modelView: new Matrix4(),
    });
  });
  return refusals.size ? [...refusals].join("; ") : items;
}

const ahead = new Vector3();
const idOf = (material: ShaderMaterial): number => (material as unknown as { id: number }).id;
const projectScreen = new Matrix4();

/** three's order (`WebGLRenderer` `painterSortStable`, `reversePainterSortStable`): opaque, then translucent back to front. */
export function ordered(items: Found[], camera: Camera): Found[] {
  projectScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const keyed = items.map((item) => {
    let groupOrder = 0;
    for (let up = item.mesh.parent; up; up = up.parent) if ((up as { isGroup?: boolean }).isGroup) { groupOrder = up.renderOrder; break; }
    const geometry = item.mesh.geometry as BufferGeometry;
    if (geometry.boundingSphere === null) geometry.computeBoundingSphere();
    ahead.copy(geometry.boundingSphere?.center ?? ahead.set(0, 0, 0)).applyMatrix4(item.mesh.matrixWorld).applyMatrix4(projectScreen);
    return { item, groupOrder, z: ahead.z };
  });
  const opaque = keyed.filter(({ item }) => !item.material.transparent).sort((a, b) =>
    a.groupOrder - b.groupOrder || a.item.mesh.renderOrder - b.item.mesh.renderOrder || idOf(a.item.material) - idOf(b.item.material) ||
    a.z - b.z || a.item.mesh.id - b.item.mesh.id);
  const translucent = keyed.filter(({ item }) => item.material.transparent).sort((a, b) =>
    a.groupOrder - b.groupOrder || a.item.mesh.renderOrder - b.item.mesh.renderOrder || b.z - a.z || a.item.mesh.id - b.item.mesh.id);
  return [...opaque, ...translucent].map(({ item }) => item);
}

