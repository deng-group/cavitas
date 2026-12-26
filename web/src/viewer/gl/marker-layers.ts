/** Every scene layer's marks in one viewer, a `MarkerLayer` each, handed the frames, the camera and the fades together. */
import { Object3D, type Camera } from "three";
import type { DrawnLayer } from "../../state/scene-layers";
import type { Vec3 } from "../../types";
import type { MarkerRide } from "../../engine/marker-follower";
import { MarkerLayer, type MarkerGround, type MarkerUpdate } from "./marker-layer";
import type { SceneUniforms } from "./imposters";

export class MarkerLayers {
  private readonly held = new Map<string, MarkerLayer>();
  private strength = 1;
  constructor(readonly root: Object3D) {}

  get all(): MarkerLayer[] { return [...this.held.values()]; }
  get layers() { return this.all.flatMap((layer) => layer.layers); }
  get tags() { return this.all.flatMap((layer) => layer.tags); }

  /** Bring every layer up to what it now holds; one that holds no marks any more is taken away. */
  update(layers: readonly DrawnLayer[], ground: MarkerGround, shared: Partial<SceneUniforms>, options: Omit<MarkerUpdate, "waiting" | "ride">, rideOf: (standsFor: (frame: number) => number) => MarkerRide | null): void {
    const wanted = new Set<string>();
    for (const { id, layer: { marks, waiting = false } } of layers) {
      if (!marks) continue;
      wanted.add(id);
      let standing = this.held.get(id);
      if (!standing) {
        this.held.set(id, (standing = new MarkerLayer(this.root)));
        standing.dim(this.strength);
      }
      standing.update(marks, ground, shared, { ...options, waiting, ride: marks.standsFor && rideOf(marks.standsFor) });
    }
    for (const [id, layer] of this.held) if (!wanted.has(id)) {
      layer.dispose();
      this.held.delete(id);
    }
  }

  shifts(frames?: ReadonlyMap<number, number>): Record<string, Vec3> { return Object.assign({}, ...this.all.map((layer) => layer.shifts(frames))); }
  layout(camera: Camera, height: number): void { for (const layer of this.held.values()) layer.layout(camera, height); }
  tick(now: number): boolean {
    let more = false;
    for (const layer of this.held.values()) more = layer.tick(now) || more;
    return more;
  }
  place(from: number, to: number, phase: number): boolean {
    let changed = false;
    for (const layer of this.held.values()) changed = layer.place(from, to, phase) || changed;
    return changed;
  }
  bound(slot: 0 | 1 | 2 | 3, frame: number): void { for (const layer of this.held.values()) layer.bound(slot, frame); }
  solved(slot: number, frames: readonly number[], weights: ArrayLike<number>): void { for (const layer of this.held.values()) layer.solved(slot, frames, weights); }
  /** The layers whose marks were put on the card or taken off it since this was last asked: they hold none of the frames the atoms have bound. */
  takeCompanionChanges(): MarkerLayer[] { return this.all.filter((layer) => layer.takeCompanionChange()); }
  dim(value: number): void {
    this.strength = value;
    for (const layer of this.held.values()) layer.dim(value);
  }

  dispose(): void {
    for (const layer of this.held.values()) layer.dispose();
    this.held.clear();
  }
}
