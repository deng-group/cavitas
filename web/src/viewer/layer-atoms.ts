/**
 * A layer's values on the atoms of a scene (`spec/engine/layers.md`, "Values on atoms"): the scene's own atom and bond meshes compiled to read them, and a second pass over the same rows for what light passes through.
 */
import { Object3D, ShaderMaterial, type Mesh } from "three";
import type { LayerSet } from "../engine/layers/set";
import { AtomValues } from "./atom-values";
import { SEE_THROUGH_PASS, SOLID_PASS } from "./atom-values-shader";
import { secondPassOf } from "./gl/instances";
import { widenTwin } from "./gl/primitives";
import type { Batch, DrawnScene } from "./gl/scene";

/** The materials that read an atom's or a bond's row (`gl/imposters.ts`, `gl/coverage.ts`). */
const READERS = ["sphere", "cylinder", "coverage", "points"];

interface SecondPass { batch: Batch; mesh: Mesh; material: ShaderMaterial }

export class LayerAtoms {
  readonly root = new Object3D();
  readonly values = new AtomValues();
  private scene: DrawnScene | null = null;
  private second: SecondPass[] = [];
  /** Whether any atom is drawn as a layer's values say. */
  drawn = false;
  constructor(private layers: LayerSet) {}

  /** The layers changed: every draw reads them anew, so there is nothing to forget. */
  invalidate(): void {}

  draw(scene: DrawnScene | null, time: number): void {
    const drawn = this.values.update(this.layers, time);
    if (scene !== this.scene || drawn !== this.drawn) {
      if (this.scene && this.drawn) this.leave(this.scene);
      if (scene && drawn) this.enter(scene);
      if (!drawn) this.values.clear();
      this.scene = scene;
      this.drawn = drawn;
    }
    if (drawn && scene) this.follow(scene);
  }

  private readersOf(scene: DrawnScene): ShaderMaterial[] {
    return scene.materials.filter((material) => READERS.includes(material.userData.imposter));
  }

  private enter(scene: DrawnScene): void {
    const seeThrough = new Map<ShaderMaterial, { value: number }>();
    for (const material of this.readersOf(scene)) {
      const body = material.userData.body as ShaderMaterial;
      if (!seeThrough.has(body)) seeThrough.set(body, { value: 0 });
      Object.assign(material.uniforms, this.values.uniforms, { seeThroughGroup: seeThrough.get(body) });
      material.userData.atomValues = this.values;
      material.defines = { ATOM_VALUES: SOLID_PASS };
      material.needsUpdate = true;
    }
    for (const batch of scene.batches) {
      const { vertexShader, fragmentShader, glslVersion, side, uniforms, userData } = batch.material;
      const material = new ShaderMaterial({ vertexShader, fragmentShader, glslVersion, side, uniforms, transparent: true, depthWrite: false, defines: { ATOM_VALUES: SEE_THROUGH_PASS } });
      material.userData = { imposter: userData.imposter, body: userData.body, atomValues: this.values, seeThrough: true };
      const mesh = secondPassOf(batch.mesh as Mesh, material);
      Object.assign(mesh.userData, { copies: batch.mesh.userData.copies, lattice: batch.mesh.userData.lattice });
      scene.detail.second(batch.mesh as Mesh, mesh, true);
      this.root.add(mesh);
      this.second.push({ batch, mesh, material });
    }
  }

  private leave(scene: DrawnScene): void {
    for (const { batch, mesh, material } of this.second.splice(0)) {
      scene.detail.second(batch.mesh as Mesh, mesh, false);
      this.root.remove(mesh);
      mesh.geometry.dispose();
      material.dispose();
    }
    for (const material of this.readersOf(scene)) {
      delete material.userData.atomValues;
      material.defines = {};
      material.needsUpdate = true;
    }
    this.reach(scene, null);
  }

  /** What moves without the scene being built again: a group's opacity, whether it is drawn, and how large the atoms can be. */
  private follow(scene: DrawnScene): void {
    const { reach } = this.values;
    for (const { batch, mesh, material } of this.second) {
      const { uniforms, visible, depthTest, stencilWrite, stencilFunc, stencilFuncMask, stencilRef, stencilWriteMask } = batch.material;
      const throughGroup = uniforms.groupOpacity.value < 1;
      uniforms.seeThroughGroup.value = Number(throughGroup);
      mesh.visible = reach.fades || throughGroup;
      if (batch.travels) mesh.geometry.setDrawRange(0, (batch.mesh as Mesh).geometry.drawRange.count);
      Object.assign(material, { visible, depthTest, stencilWrite, stencilFunc, stencilFuncMask, stencilRef, stencilWriteMask });
    }
    this.reach(scene, reach);
  }

  private reach(scene: DrawnScene, reach: AtomValues["reach"] | null): void {
    scene.detail.values(reach);
    scene.root.traverse((object) => {
      if (object.userData.batch?.kind === "atoms") widenTwin(object, reach?.largest ?? 1);
      if (object.userData.coverage) object.userData.coverage.smallest = reach?.smallest ?? 1;
    });
  }

  dispose(): void {
    if (this.scene && this.drawn) this.leave(this.scene);
    this.values.dispose();
  }
}
