import { BufferAttribute, BufferGeometry, Mesh, ShaderMaterial } from "three";
import type { Object3D } from "three";
import type { VolumePlace } from "./volume-layer";
import type { VolumeMode } from "../volume";
import type { VolumeDocument } from "../../types";
import type { SurfaceField } from "../gpu/surface-engine";

export interface DensityStyle { color: string; opacity: number; dot: number }
export interface LayerFieldDrawing {
  labels: SurfaceField; palette: SurfaceField;
  secondary: SurfaceField; labelsTo: SurfaceField; paletteTo: SurfaceField; mix: number; level: number;
}
export const layerFieldRecords = new WeakSet<VolumeDocument>();
export interface DensityDrawing { place: VolumePlace; mode: VolumeMode; style: DensityStyle; generic?: LayerFieldDrawing }

/** The WebGL primitives remain available; the WebGPU collector substitutes a scalar-field drawing. */
export function densityAdapter(root: Object3D, drawing: DensityDrawing): () => void {
  if (!drawing.place.record.field || drawing.mode === "cloud") return () => {};
  root.traverse(object => {
    const material = (object as Mesh).material as ShaderMaterial | undefined;
    if (material) material.userData.densityFallback = true;
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(9), 3));
  const material = new ShaderMaterial({ transparent: drawing.mode === "surface", depthWrite: false,
    vertexShader: "void main(){gl_Position=vec4(2.0,2.0,2.0,1.0);}", fragmentShader: "void main(){gl_FragColor=vec4(0.0);}" });
  material.userData.density = drawing;
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false; mesh.renderOrder = 1e9;
  root.add(mesh);
  return () => { root.remove(mesh); geometry.dispose(); material.dispose(); };
}
