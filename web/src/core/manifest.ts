export const STORE_FORMAT = "cavitas-static/1";
export interface ResourceDigest { bytes: number; sha256: string }
export interface Manifest {
  format: typeof STORE_FORMAT;
  cavitasVersion: string;
  playerSha256: string;
  kind: "scene" | "split" | "streamed-run" | "controls";
  frameCount: number;
  totalBytes: number;
  resources: Record<string, ResourceDigest>;
}
export function validateManifest(value: unknown): asserts value is Manifest {
  const format = (value as Partial<Manifest> | null)?.format;
  if (format !== STORE_FORMAT)
    throw new Error(`cavitas: unsupported export format ${String(format)}; expected ${STORE_FORMAT}. Upgrade cavitas or export it again with this version.`);
  const manifest = value as Manifest;
  if (!manifest.resources || typeof manifest.resources !== "object")
    throw new Error("cavitas: manifest resources are missing; export the scene again to rebuild manifest.json.");
  if (typeof manifest.cavitasVersion !== "string" || !/^[0-9a-f]{64}$/.test(manifest.playerSha256) ||
      !["scene", "split", "streamed-run", "controls"].includes(manifest.kind) ||
      !Number.isSafeInteger(manifest.frameCount) || manifest.frameCount < 1 ||
      !Number.isSafeInteger(manifest.totalBytes) || manifest.totalBytes < 0)
    throw new Error(`cavitas: invalid manifest metadata ${JSON.stringify({ kind: manifest.kind, frameCount: manifest.frameCount, totalBytes: manifest.totalBytes, playerSha256: manifest.playerSha256 })}; export the scene again to rebuild manifest.json.`);
  for (const [path, resource] of Object.entries(manifest.resources)) {
    if (path.startsWith("/") || path.split("/").includes("..") || !Number.isSafeInteger(resource.bytes) || resource.bytes < 0 || !/^[0-9a-f]{64}$/.test(resource.sha256))
      throw new Error(`cavitas: invalid manifest resource ${path} (${JSON.stringify(resource)}); export the scene again to rebuild its size and SHA-256.`);
  }
}
