import { decodeDocument, fromBase64 } from "../../web/src/document/codec";
import { fetchDocumentPieces, type ScenePieces } from "../../web/src/core/pieces";
import { responseBytes } from "../../web/src/library/source";
import { sitesOf } from "../../web/src/document/sites";
import { resolveSettings } from "../../web/src/state/defaults";
import { NOTHING_REMEMBERED } from "../../web/src/state/memory";
import { createRuntime } from "../../web/src/state/runtime";
import { positionsFor } from "../../web/src/viewer/gl/positions";
import { buildScene, prepareScene } from "../../web/src/viewer/gl/scene";
import { openingTimes, timeOpening } from "../../web/src/lib/open-timing";
import type { SceneDocument } from "../../web/src/types";
import { initialFit } from "../../web/src/viewer/fit-scene";
import { drawnGroups } from "../../web/src/viewer/drawn";

/** Collect each backing store once; positions and the context can name the same column. */
function transfers(value: unknown, found = new Set<ArrayBuffer>()): Set<ArrayBuffer> {
  if (ArrayBuffer.isView(value)) found.add(value.buffer as ArrayBuffer);
  else if (value && typeof value === "object") for (const child of Object.values(value)) transfers(child, found);
  return found;
}

self.onmessage = async ({ data }: MessageEvent<{ base: string; title: string }>) => {
  try {
    const began = performance.now();
    self.postMessage({ stage: "document" });
    const scene = await (await fetch(`${data.base}/opening.json`)).json() as SceneDocument;
    const ms: Record<string, number> = { document: performance.now() - began };
    if (!scene.title?.trim()) scene.title = data.title;
    if ((scene as unknown as { pieces?: ScenePieces }).pieces) {
      self.postMessage({ stage: "pieces" });
      const start = performance.now();
      await fetchDocumentPieces(scene as unknown as Record<string, unknown> & { pieces: ScenePieces },
        async (path) => responseBytes(await fetch(`${data.base}/${path}`)));
      ms.pieces = performance.now() - start;
    }
    timeOpening(scene, "decode", () => decodeDocument(scene));
    const runtime = createRuntime({ __CAVITAS_LIBRARY__: true, __CAVITAS_PANE__: { index: 0 } });
    const settings = resolveSettings(scene, NOTHING_REMEMBERED, runtime);
    const positions = positionsFor(sitesOf(scene).length);
    positions.put(1, sitesOf(scene).coordinates());
    const stream = scene.frames?.stream;
    let tiles: Int32Array | undefined;
    if (stream) {
      const bytes = fromBase64(stream.tileOf);
      tiles = new Int32Array(bytes.buffer);
    }
    const preparing = performance.now();
    self.postMessage({ stage: "prepare" });
    const drawn = buildScene(scene, settings, positions, {}, tiles, undefined,
      () => drawnGroups(scene, settings, undefined, undefined, true));
    const packing = performance.now();
    const prepared = prepareScene(drawn);
    ms.pack = performance.now() - packing;
    const central = scene.camera?.fit === "central";
    const fit = timeOpening(scene, "initial_fit", () => initialFit(scene, settings, drawn.groups, drawn.cells, central));
    prepared.fit = { all: central ? null : fit, central: central ? fit : null };
    ms.prepare = performance.now() - preparing;
    const result = { scene, prepared, ms, build: openingTimes(scene) };
    Object.assign(ms, Object.fromEntries(Object.entries(result.build).map(([key, value]) => [`worker_${key}`, value])));
    const transfer = [...transfers(result)];
    ms.worker_total = performance.now() - began;
    self.postMessage(result, { transfer });
  } catch (error) {
    self.postMessage({ error: String((error as Error)?.message ?? error) });
  }
};
