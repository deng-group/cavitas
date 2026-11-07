import { onlyRuntime, type Runtime } from "../state/runtime";
/**
 * A large scene's columns fetched beside the page (`spec/rendering/scene-document.md`).
 *
 * Python leaves every large block of a page it can answer out of the page's
 * text: such a block names its `piece`, and the scene's `pieces` record says
 * where to ask and how many rows a page holds (`cavitas/studio/codec_blocks.py`).
 * Each page is asked for as `scene/<piece>/<page>` under the scene's token, over
 * the widget's comm or the served route as a streamed run's chunks are, and is
 * written straight into the typed array its column is read into: a float column
 * the tables hold as `Float64Array` is widened page by page, so no whole `f32`
 * copy is held beside it. The block then carries its `values`, and
 * `decodeDocument` checks and adopts them as it does decoded chunks.
 */
import { pieceFetcher } from "../state/stream-fetch";
import { fetchDocumentPieces, type ScenePieces } from "../core/pieces";
export type { ScenePieces } from "../core/pieces";
import { pointsFrom } from "../viewer/points/eligible";

/** Whether `document` names pieces to be fetched before it can be read. */
export function hasPieces(document: unknown): document is Record<string, unknown> & { pieces: ScenePieces } {
  return typeof document === "object" && document !== null && typeof (document as { pieces?: { token?: unknown } }).pieces?.token === "string";
}

/** Fetch every page `document` names and leave each block holding its values; rejects, naming the page, if one does not come. */
export async function loadPieces(document: Record<string, unknown> & { pieces: ScenePieces }, runtime: Runtime = onlyRuntime(), signal?: AbortSignal,
  received?: (bytes: number) => void): Promise<void> {
  // A streamed run past the points path's threshold plays through it, which draws its sites once each and reads no
  // periodic context (`points/eligible.ts`, `webgpu.md`): its envelope is not fetched.
  const sites = (document.sites as { count?: number } | undefined)?.count ?? 0;
  if ((document.frames as { stream?: unknown } | undefined)?.stream && sites >= pointsFrom) delete document.periodicContext;
  const { token, urls } = document.pieces;
  await fetchDocumentPieces(document, pieceFetcher({ token, urls }, runtime), signal, received);
}
