/** Retained triangle drawing on both backends; no active layer means no draw hook.
 * Public semantics: spec/engine/layers.md; placement uses engine Anchor resolution.
 */
import { BufferAttribute, BufferGeometry, Mesh, Object3D, type ShaderMaterial, type Vector3 } from "three";
import { surfaceMaterial, type SceneUniforms } from "../../viewer/gl/imposters";
import { periodicGeometry, type LayerCrop } from "./periodic-geometry";
import type { Mat3, Vec3 } from "../../types";
import type { AnchorFrame } from "../marker-types";
import type { LayerSet } from "./set";
import { primitiveTriangles } from "./geometry";
import { sampleLayer, type SampledPrimitive } from "./sample";

interface Retained { mesh: Mesh<BufferGeometry, ShaderMaterial>; capacity: number }
export interface LayerDrawContext extends AnchorFrame, LayerCrop { time: number; damping: number; copies: Vec3[]; shared: Partial<SceneUniforms>; color: string }
export class LayerRenderer {
  readonly root = new Object3D();
  readonly positions = new Map<string, Record<string, Vec3[]>>();
  readonly labels: { sample: SampledPrimitive; layer: string }[] = [];
  readonly fields: { sample: SampledPrimitive; layer: string }[] = [];
  pending = false;
  private retained = new Map<string, Retained>();
  constructor(private layers: LayerSet) {}
  draw(context: LayerDrawContext): void {
    const used = new Set<string>(); this.labels.length = this.fields.length = 0; this.positions.clear(); this.pending = false;
    for (const [id, layer] of this.layers.entries) {
      const samples = sampleLayer(layer, context.time, context, context.damping);
      if (!samples) { this.pending = true; continue; }
      for (const [part, sample] of samples.entries()) {
        const p = sample.primitive, key = `${id}:${p.id}:${part}`;
        this.positions.set(key, sample.points);
        if (p.primitive === "labels") { this.labels.push({ sample, layer: id }); continue; }
        if (p.primitive === "field-surface") { this.fields.push({ sample, layer: id }); continue; }
        const data = primitiveTriangles(sample, context.matrix as Mat3);
        const pieces = periodicGeometry(data, layer.description.periodicity, context.matrix, context.copies, context);
        for (const [copy, moved] of pieces.entries()) {
          const own = `${key}:${copy}`; used.add(own);
          let held = this.retained.get(own);
          if (!held || held.capacity < moved.positions.length || !!held.mesh.geometry.getAttribute("color") !== !!moved.colors) {
            if (held) { this.root.remove(held.mesh); held.mesh.geometry.dispose(); held.mesh.material.dispose(); }
            const capacity = Math.max(9, moved.positions.length), geometry = new BufferGeometry();
            geometry.setAttribute("position", new BufferAttribute(new Float32Array(capacity), 3));
            geometry.setAttribute("normal", new BufferAttribute(new Float32Array(capacity), 3));
            if (moved.colors) geometry.setAttribute("color", new BufferAttribute(new Float32Array(capacity), 3));
            const material = surfaceMaterial(context.shared, { transparent: true, depthWrite: false }, false, { sides: "both", colored: !!moved.colors });
            const mesh = new Mesh(geometry, material); mesh.frustumCulled = false; mesh.renderOrder = 5;
            held = { mesh, capacity }; this.retained.set(own, held); this.root.add(mesh);
          }
          const { mesh } = held;
          const positions = mesh.geometry.getAttribute("position") as BufferAttribute, normals = mesh.geometry.getAttribute("normal") as BufferAttribute;
          positions.array.set(moved.positions); normals.array.set(moved.normals); positions.needsUpdate = normals.needsUpdate = true;
          mesh.geometry.setDrawRange(0, moved.positions.length / 3); mesh.geometry.boundingSphere = null;
          let color = p.style?.color ?? context.color;
          if (moved.colors) { const colors = mesh.geometry.getAttribute("color") as BufferAttribute; colors.array.set(moved.colors); colors.needsUpdate = true; color = "#ffffff"; }
          (mesh.material.uniforms.tint.value as Vector3).fromArray([1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16) / 255));
          mesh.material.uniforms.groupOpacity.value = (p.style?.opacity ?? 1) * sample.opacity;
          for (const [name, value] of Object.entries(context.shared)) if (mesh.material.uniforms[name]) mesh.material.uniforms[name].value = value;
        }
      }
    }
    for (const [key, held] of this.retained) if (!used.has(key)) {
      this.root.remove(held.mesh); held.mesh.geometry.dispose(); held.mesh.material.dispose(); this.retained.delete(key);
    }
  }
  dispose(): void { for (const h of this.retained.values()) { h.mesh.geometry.dispose(); h.mesh.material.dispose(); } this.retained.clear(); this.root.clear(); }
}
