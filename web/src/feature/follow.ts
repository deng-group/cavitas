/** The shapes of a layer worked out from the scene (`FeatureLayers.follow`), held among the viewer's layers for as long as its answers name them, and never saved. */
import type { LayerDescription } from "../engine/layers/schema";
import { layersFor } from "../state/layers";
import type { Runtime } from "../state/runtime";
import { sceneLayersFor, useSceneLayerRevision } from "../state/scene-layers";
import { useScene } from "../state/store";

/** Keep layer `id` at what its answers draw, `dressed` as the feature's; returns the way to stop. A change that comes while one is being drawn waits for it with those after it, so a slider is never behind by more than one. */
export function followShapes(runtime: Runtime, id: string, dressed: (shapes: LayerDescription) => LayerDescription, failed: (error: unknown) => void): () => void {
  const layers = layersFor(runtime);
  let held: LayerDescription | null = null, working = false, stopped = false, asked = false;
  const answer = (): LayerDescription | null => sceneLayersFor(runtime).now().find((each) => each.id === id)?.layer.shapes ?? null;
  const follow = async (): Promise<void> => {
    if (working) return;
    working = true;
    for (let next = answer(); !stopped && next !== held; next = answer()) {
      held = next;
      await (next ? layers.set(id, dressed(next), { saved: false }) : layers.remove(id)).catch((error) => { if (!stopped) failed(error); });
    }
    working = false;
  };
  const changed = (): void => {
    if (asked) return;
    asked = true;
    queueMicrotask(() => { asked = false; if (!stopped) void follow(); });
  };
  const stops = [useSceneLayerRevision.of(runtime).subscribe(changed), useScene.of(runtime).subscribe(changed)];
  void follow();
  return () => { stopped = true; for (const stop of stops) stop(); };
}
