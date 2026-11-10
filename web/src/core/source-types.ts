export type Resource = { kind: "scene-page" | "chunk" | "frame" | "whole-frame" | "polyhedra" | "layer"; id: string };
export interface SourceInfo {
  randomAccess: boolean;
  latency: "memory" | "disk" | "lan" | "wan";
}
export interface Source {
  read(key: Resource, signal: AbortSignal): Promise<ArrayBuffer>;
  prefetch?(keys: Resource[], priority: number): void;
  info(): SourceInfo;
  onBytes?(fn: (bytes: number) => void): () => void;
}
