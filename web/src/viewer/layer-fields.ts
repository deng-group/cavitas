/** Public field-surface adapter. Drawing marches grids; it never extracts triangles. */
import { BufferAttribute, BufferGeometry, CustomBlending, Data3DTexture, DataTexture, FloatType, GLSL3,
  Matrix3, Matrix4, Mesh, NearestFilter, Object3D, OneFactor, RedFormat, RGBAFormat, RGIntegerFormat,
  ShaderMaterial, UnsignedIntType, Vector3, type Camera, type WebGLRenderer } from "three";
import { densityAdapter, layerFieldRecords, type DensityDrawing } from "./gl/density-adapter";
import { compositeMesh } from "./gl/volume-composite";
import { VOLUME_LAYER } from "./gl/volume-layer";
import { ROW_WIDTH } from "./gl/instances";
import type { LatticeDocument, Cell, VolumeDocument } from "../types";
import type { Plane } from "./cut-plane";
import type { SurfaceField } from "./gpu/surface-engine";
import { LAYER_FIELD_FRAGMENT, LAYER_FIELD_VERTEX } from "./layer-field-shader";

interface Prepared { record: VolumeDocument; scalar: Data3DTexture; labels: Data3DTexture; palette: DataTexture; sources: SurfaceField[]; bytes: number }
/** What the frames a surface was drawn from may hold, in bytes. */
const KEPT_BYTES = 256 * 2 ** 20;
const letGo = (p: Prepared): void => { p.scalar.dispose(); p.labels.dispose(); p.palette.dispose(); };
const common = { extrema: "none", version: 0 } as const;
function prepare(field: any, matrix: number[][]): Prepared {
  const shape = field.shape as [number, number, number], size: [number, number, number] = [shape[2], shape[1], shape[0]];
  const values = Float32Array.from(field.values);
  if (values.some(v => !Number.isFinite(v))) throw Error("layers.field.values: expected samples representable as float32");
  const palette = field.palette ?? [], width = Math.min(ROW_WIDTH, palette.length + 1), height = Math.ceil((palette.length + 1) / width);
  const colors = new Float32Array(width * height * 4), indices = new Map<number, number>();
  palette.forEach((entry: any, at: number) => {
    indices.set(entry.label, at + 1);
    colors.set([...[1, 3, 5].map(i => parseInt(entry.color.slice(i, i + 2), 16) / 255), entry.opacity], (at + 1) * 4);
  });
  const packed = new Uint32Array(values.length * 2), bits = new Uint32Array(1), number = new Float32Array(bits.buffer);
  for (let i = 0; i < values.length; i++) { packed[i * 2] = indices.get(field.labels?.[i]) ?? 0; number[0] = field.strengths?.[i] ?? 1; packed[i * 2 + 1] = bits[0]; }
  const scalar = new Data3DTexture(values, ...size); scalar.format = RedFormat; scalar.type = FloatType;
  const labels = new Data3DTexture(packed, ...size); labels.format = RGIntegerFormat; labels.type = UnsignedIntType;
  const color = new DataTexture(colors, width, height, RGBAFormat, FloatType);
  for (const texture of [scalar, labels, color]) { texture.minFilter = texture.magFilter = NearestFilter; texture.generateMipmaps = false; texture.needsUpdate = true; }
  const empty = { dtype: "f32" as const, shape: [0, 3], values: new Float32Array(0) };
  const record: VolumeDocument = { version: 1, cell: matrix, dot: 1,
    cloud: { points: { dtype: "u16", shape: [0, 3], values: new Uint16Array(0) }, count: 0, source: "engine field", of: null },
    field: { dtype: "f32", shape, values }, grid: shape, origin: shape.map(n => .5 / n),
    surfaces: [{ fraction: 1, value: 0, enclosed: 0, positions: empty, normals: empty }] };
  layerFieldRecords.add(record);
  return { record, scalar, labels, palette: color, bytes: values.byteLength + packed.byteLength + colors.byteLength, sources: [
    { ...common, key: values, data: values, size, volume: true, format: "r32float", name: "layer scalar samples" },
    { ...common, key: packed, data: packed, size, volume: true, format: "rg32uint", name: "layer categorical votes" },
    { ...common, key: colors, data: colors, size: [width, height, 1], volume: false, format: "rgba32float", name: "layer field palette" },
  ] };
}
export class LayerField {
  readonly root = new Object3D();
  private prepared = new Map<object, Prepared>();
  private passes: { mesh: Mesh; dispose(): void }[] = [];
  private detachGpu: (() => void) | undefined;
  private key = "";
  private drawing?: DensityDrawing;
  private readonly corners: Vector3[] = [];
  private readonly geometry = new BufferGeometry();
  constructor() { this.geometry.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)); }
  update(field: any, secondary: any | undefined, across: number, lattice: LatticeDocument, cells: Cell[], origin: number[], plane: Plane | null, color: string, opacity: number, level: number): void {
    const held = (f: any) => { const p = this.prepared.get(f) ?? prepare(f, lattice.matrix); this.prepared.delete(f); this.prepared.set(f, p); return p; };
    const a = held(field), b = held(secondary ?? field), surface = Math.fround(level);
    this.makeRoom();
    a.record.surfaces![0].value = surface;
    const layout = JSON.stringify([lattice.matrix, cells, origin, plane]);
    if (layout !== this.key || !this.drawing) {
      // A run whose cell changes keeps its programs and targets: only another number of cells makes them anew.
      this.detachGpu?.(); this.detachGpu = undefined; this.key = layout;
      if (this.passes.length !== cells.length + 1) this.clearPasses();
      this.corners.length = 0;
      for (const cell of cells) for (let i = 0; i < 8; i++) {
        const f = origin.map((v, j) => v + Number(Boolean(i & (1 << j))));
        this.corners.push(new Vector3(...[0, 1, 2].map(j => cell.offset[j] + f.reduce((v, x, k) => v + x * lattice.matrix[k][j], 0)) as [number, number, number]));
      }
      if (!this.passes.length) this.makePasses(cells.length);
      cells.forEach((cell, at) => {
        const u = (this.passes[at].mesh.material as ShaderMaterial).uniforms;
        u.toFractional.value.set(...lattice.inverse.flat() as [number,number,number,number,number,number,number,number,number]).transpose();
        u.low.value = origin; u.high.value = origin.map(v => v + 1); u.offset.value = cell.offset;
        u.cutOn.value = plane ? 1 : 0; u.cutPlane.value = plane ? [...plane.normal, plane.normal.reduce((v, n, i) => v + n * plane.point[i], 0)] : [0, 0, 0, 0];
      });
      this.drawing = { place: { record: a.record, lattice, cells, origin, plane }, mode: "surface", style: { color, opacity, dot: 1 } };
      this.detachGpu = densityAdapter(this.root, this.drawing);
    }
    for (const pass of this.passes) {
      const u = (pass.mesh.material as ShaderMaterial).uniforms; if (!u.fieldA) continue;
      u.fieldA.value = a.scalar; u.fieldB.value = b.scalar; u.labelsA.value = a.labels; u.labelsB.value = b.labels;
      u.paletteA.value = a.palette; u.paletteB.value = b.palette; u.across.value = across;
      u.shape.value = field.shape; u.level.value = surface;
      u.tint.value = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255);
      u.opacity.value = opacity * (cells[this.passes.indexOf(pass)]?.opacity ?? 1);
    }
    this.drawing!.place.record = a.record; this.drawing!.style = { color, opacity, dot: 1 };
    this.drawing!.generic = { labels: a.sources[1], palette: a.sources[2], secondary: b.sources[0], labelsTo: b.sources[1], paletteTo: b.sources[2], mix: across, level: surface };
  }
  /** A march a displayed cell, and what lays them over the scene. */
  private makePasses(cells: number): void {
    const texture = () => ({ value: null }), matrix = () => ({ value: new Matrix4() });
    for (let cell = 0; cell < cells; cell++) {
      const material = new ShaderMaterial({ glslVersion: GLSL3, vertexShader: LAYER_FIELD_VERTEX, fragmentShader: LAYER_FIELD_FRAGMENT,
        transparent: true, depthWrite: false, depthTest: false, blending: CustomBlending,
        blendSrc: OneFactor, blendDst: OneFactor, blendSrcAlpha: OneFactor, blendDstAlpha: OneFactor,
        uniforms: { fieldA: texture(), fieldB: texture(), labelsA: texture(), labelsB: texture(), paletteA: texture(), paletteB: texture(),
          inverseProjection: matrix(), inverseView: matrix(), toView: matrix(), normalToView: { value: new Matrix3() }, toFractional: { value: new Matrix3() },
          shape: { value: null }, low: { value: null }, high: { value: null }, offset: { value: null }, level: { value: 0 }, across: { value: 0 },
          tint: { value: null }, opacity: { value: 1 }, oit: { value: 1 }, cutOn: { value: 0 }, cutPlane: { value: null }, opaqueDepth: texture(), hasOpaqueDepth: { value: 0 } } });
      material.userData.layerField = true;
      const mesh = new Mesh(this.geometry, material); mesh.frustumCulled = false; mesh.layers.set(VOLUME_LAYER);
      mesh.onBeforeRender = (_renderer: WebGLRenderer, _scene, camera: Camera) => {
        // Worked out here: three makes the mesh's own `modelViewMatrix` after this hook, so that one is the last draw's.
        const { inverseProjection, inverseView, toView, normalToView, toFractional } = material.uniforms;
        inverseProjection.value.copy(camera.projectionMatrixInverse);
        toView.value.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
        inverseView.value.copy(toView.value).invert();
        normalToView.value.getNormalMatrix(toView.value).multiply(toFractional.value.clone().transpose());
      };
      this.root.add(mesh); this.passes.push({ mesh, dispose: () => material.dispose() });
    }
    const composite = compositeMesh(this.passes.map(p => p.mesh), this.corners); this.root.add(composite.mesh); this.passes.push(composite);
  }
  /** Let go of the frames drawn longest ago, past `KEPT_BYTES`: they are made again if the playhead comes back. */
  private makeRoom(): void {
    let bytes = 0;
    for (const p of this.prepared.values()) bytes += p.bytes;
    for (const [field, p] of this.prepared) {
      if (bytes <= KEPT_BYTES || this.prepared.size <= 2) return;
      bytes -= p.bytes; this.prepared.delete(field); letGo(p);
    }
  }
  private clearPasses(): void { this.detachGpu?.(); this.detachGpu = undefined; for (const p of this.passes) p.dispose(); this.passes.length = 0; this.root.clear(); }
  dispose(): void { this.clearPasses(); this.geometry.dispose(); for (const p of this.prepared.values()) letGo(p); this.prepared.clear(); }
}
