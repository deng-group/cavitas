import { LessEqualDepth, Matrix4, NormalBlending, Vector3, type BufferGeometry, type Camera, type DataTexture, type InstancedBufferGeometry, type Mesh, type Object3D, type ShaderMaterial } from "three";
import type { Item } from "./drawer-context";
import { htmlBoot } from "../../state/html-boot";
import { coverageListOf } from "../gl/instances";
import { PARTS_DEPTH_LAYER } from "../gl/parts-depth";
import { PIECE_CORNERS } from "../gl/pieces";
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
    if (object.userData.farCells) {
      items.push({ kind: "far-volume", material: material as ShaderMaterial, rows: null, geometry: null, topology: null, count: 0, culled: false,
        partsWriter: false, mesh: object as Mesh, modelView: new Matrix4(), farCells: object.userData.farCells });
      return;
    }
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
    if (!Array.isArray(material) && material.userData.imposter === "piece") {
      const geometry = (object as Mesh).geometry as BufferGeometry & Partial<InstancedBufferGeometry>;
      items.push({ kind: "pieces", material, rows: null, geometry: null, topology: null, count: geometry.instanceCount ?? geometry.drawRange.count / PIECE_CORNERS(material.userData.piece),
        culled: false, partsWriter: false, mesh: object as Mesh, modelView: new Matrix4() });
      return;
    }
    const kind = Array.isArray(material) ? undefined
      : (material.userData.imposter as "sphere" | "cylinder" | "badge" | "arrow" | "surface" | "line" | "coverage" | "points" | undefined);
    if (kind === "points") {
      const shown = object.userData.points as PointsShown;
      items.push({ kind: "points", material: material as ShaderMaterial, rows: null, geometry: null, topology: null, count: shown.source.points,
        culled: false, partsWriter: false, points: shown, mesh: object as Mesh, modelView: new Matrix4() });
      return;
    }
    if (kind === "coverage") {
      // gpu/coverage.ts: the points of the atoms under the size rule, the tail of the mesh's list this frame draws.
      const covering = material as ShaderMaterial;
      const coverRows = covering.uniforms.instanceRows?.value as DataTexture | null;
      if (covering.uniforms.sectorRows || !coverRows || !coverageListOf(coverRows)) {
        refusals.add("the coverage pass of mixed sites, or of rows with no list (gl/coverage.ts)");
        return;
      }
      const range = ((object as Mesh).geometry as BufferGeometry).drawRange;
      items.push({ kind: "coverage", material: covering, rows: coverRows, geometry: null, topology: null, count: range.count, firstVertex: range.start,
        culled: false, partsWriter: false, mesh: object as Mesh, modelView: new Matrix4() });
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
    const culled = !partsWriter && Boolean(batch) && opaque && !batch?.stacked;
    items.push({
      kind: ({ sphere: "atoms", cylinder: "bonds", badge: "badges", arrow: "arrows", surface: "surfaces", line: "lines" } as const)[kind as "sphere"],
      material,
      rows: shaped ? null : (material.uniforms.instanceRows.value as DataTexture),
      geometry: shaped ? geometry : null,
      topology: shaped ? ((object as { isLineSegments?: boolean }).isLineSegments ? "line-list" : "triangle-list") : null,
      count: shaped ? vertices : Math.floor(geometry.drawRange.count / ((mesh.userData.corners as number | undefined) ?? 6)),
      // A stacked part is drawn whole in its layer's order: its paint order is stated, not decided by depth.
      culled,
      computedShapes: !STORED_SHAPES && (kind === "sphere" || kind === "cylinder") && !mesh.userData.marker && !partsWriter && !culled,
      copies: Boolean(mesh.userData.copies),
      cellRanges: mesh.userData.cellRanges,
      marker: Boolean(mesh.userData.marker),
      // Hulls and the cell's wire frame are left out per fragment where they stand in a far copy.
      farLod: ((kind === "cylinder" || kind === "sphere" || kind === "arrow") && Boolean(mesh.userData.copies)) || kind === "surface" || kind === "line" || (kind === "sphere" && Boolean(mesh.userData.marker) &&
        Math.floor(geometry.drawRange.count / ((mesh.userData.corners as number | undefined) ?? 6)) >= FLAT_MARKERS),
      // A translucent group of periodic copies, drawn as one layer: its nearest surface at its opacity.
      layered: ONE_LAYER && !partsWriter && Boolean(batch) && !batch?.stacked && (kind === "sphere" || kind === "cylinder") && Boolean(mesh.userData.copies) &&
        !mesh.userData.marker && material.transparent && material.depthWrite && material.depthTest && material.colorWrite &&
        material.depthFunc === LessEqualDepth && !material.stencilWrite && (material.uniforms.groupOpacity?.value ?? 1) < 1 &&
        (material.uniforms.backFace?.value ?? 0) < 0.5 && (material.uniforms.profile?.value ?? 0) === 0,
      // Only where the spheres are many (a large repeat). A marker's see-through shell: a guest inside a marker in front of its centre plane goes
      // untinted at the flat depth, which a single cell's guests would show. An atom's contour (the far wall of its widened sphere): its ring
      // stands next to the silhouette, where the far wall meets the centre plane, and everywhere over the atom's own disc it is hidden.
      flat: kind === "sphere" && Math.floor(geometry.drawRange.count / ((mesh.userData.corners as number | undefined) ?? 6)) >= FLAT_MARKERS
        && (mesh.userData.marker
          ? material.transparent || !material.colorWrite || (material.uniforms.backFace?.value ?? 0) > 0.5
          : (material.uniforms.backFace?.value ?? 0) > 0.5 && material.depthTest),
      partsWriter,
      mesh,
      modelView: new Matrix4(),
    });
  });
  return refusals.size ? [...refusals].join("; ") : items;
}

/**
 * `window.__CAVITAS_ONE_LAYER__ = true`, read once at boot, draws a translucent group of periodic copies as one layer
 * (`spec/rendering/webgpu.md`, "One-layer copies"); off by default.
 */
const ONE_LAYER = htmlBoot("__CAVITAS_ONE_LAYER__") === true;

/** `window.__CAVITAS_STORED_SHAPES__ = true`, read once at boot, stores every group's shapes (`Item.computedShapes` off): for checks. */
const STORED_SHAPES = htmlBoot("__CAVITAS_STORED_SHAPES__") === true;

/** Markers in one mesh from which their see-through shells stand at their centre planes. */
const FLAT_MARKERS = 4096;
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

/** Whether `object` is `root` or lies under it. */
export const isWithin = (object: Object3D, root: Object3D): boolean => {
  for (let up: Object3D | null = object; up; up = up.parent) if (up === root) return true;
  return false;
};

/** Whether `root` holds a points scene (`viewer/points/scene.ts`). */
export const holdsPoints = (root: Object3D): boolean => {
  let found = false;
  root.traverseVisible((object) => (found ||= Boolean(object.userData.points)));
  return found;
};
