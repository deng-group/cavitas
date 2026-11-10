import type { Resource, Source, SourceInfo } from "../core/source-types";
const routes = { "scene-page": "scene", chunk: "chunk", frame: "frame", "whole-frame": "whole", layer: "layer" };

/** Auxiliary stream blocks also belong to the chunk resource namespace. */
export function resourcePath(key: Resource): string {
  const id = key.id.replace(/^\/+/, "");
  if (id.split("/").includes("..")) throw new Error("cavitas: resource ids cannot contain ..");
  if (key.kind === "chunk" && /^(shifts|pyramid|gaps|boxes)\//.test(id)) return id;
  if (key.kind === "polyhedra") return "polyhedra.json";
  return `${routes[key.kind]}/${id}`;
}
export function resourceFor(path: string): Resource {
  const slash = path.indexOf("/");
  const route = path.slice(0, slash);
  const kind = ({ scene: "scene-page", chunk: "chunk", frame: "frame", whole: "whole-frame", layer: "layer" } as const)[route as "scene"];
  return kind ? { kind, id: path.slice(slash + 1) } : { kind: "chunk", id: path };
}
export async function responseBytes(response: Response): Promise<ArrayBuffer> {
  if (!response.ok) throw new Error(`cavitas: resource ${response.url} returned HTTP ${response.status}`);
  const bytes = await response.arrayBuffer();
  const head = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b) return bytes;
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}
function httpSource(baseUrl: string, latency: SourceInfo["latency"]): Source {
  const listeners = new Set<(bytes: number) => void>();
  return {
    async read(key, signal) {
      signal.throwIfAborted();
      const bytes = await responseBytes(await fetch(`${baseUrl.replace(/\/$/, "")}/${resourcePath(key)}`, { signal }));
      signal.throwIfAborted();
      for (const fn of listeners) fn(bytes.byteLength);
      return bytes;
    },
    info: () => ({ randomAccess: true, latency }),
    onBytes(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
}
/** baseUrl includes today's stream token, e.g. /stream/<token>. */
export function kernelSource(baseUrl: string): Source { return httpSource(baseUrl, "lan"); }
/** The same resource tree exported beside a static page. Relative URLs stay relative. */
export function staticSource(baseUrl: string): Source { return httpSource(baseUrl, "disk"); }
