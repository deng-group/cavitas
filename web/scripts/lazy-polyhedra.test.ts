/**
 * Polyhedra a scene was opened without are fetched the first time they are shown, and only then
 * (`src/state/lazy-polyhedra.ts`, `spec/desktop/launch.md`).
 */
import { describe, expect, it, vi } from "vitest";
import type { Resource, Source } from "../src/core/source-types";
import { resourcePath } from "../src/library/source";
import { watchLazyPolyhedra } from "../src/state/lazy-polyhedra";
import { createRuntime, disposeRuntime } from "../src/state/runtime";
import { useScene } from "../src/state/store";
import type { SceneDocument } from "../src/types";

const scene = {
  version: 10, title: "lazy",
  lattice: { matrix: [[10, 0, 0], [0, 10, 0], [0, 0, 10]], inverse: [[0.1, 0, 0], [0, 0.1, 0], [0, 0, 0.1]], lengths: [10, 10, 10], angles: [90, 90, 90], volume: 1000 },
  sites: [{ symbol: "Al", cartesian: [5, 5, 5], fractional: [0.5, 0.5, 0.5] }],
  guestIndices: [], bonds: [], crossBonds: [], copies: [], cavities: [], guests: [], repeat: {}, style: {},
  polyhedra: [], polyhedraBuilt: false,
} as unknown as SceneDocument;
/** One solid as the packed block carries it, every column inline (no pages): a tetrahedron on site 0. */
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const planes = (values: ArrayLike<number>, Type: Float32ArrayConstructor | Uint32ArrayConstructor) => {
  const raw = new Uint8Array(new Type(Array.from(values)).buffer);
  const width = Type.BYTES_PER_ELEMENT, count = raw.length / width;
  return b64(Uint8Array.from({ length: raw.length }, (_, k) => raw[(k % count) * width + Math.floor(k / count)]));
};
const block = {
  columns: 1, count: 1, symbols: ["Al"], rules: ["contacts"],
  site: { dtype: "u32", shape: [1], planes: true, chunks: [planes([0], Uint32Array)] },
  symbolOf: { dtype: "u8", shape: [1], chunks: [b64(new Uint8Array([0]))] },
  ruleOf: { dtype: "u8", shape: [1], chunks: [b64(new Uint8Array([0]))] },
  vertexStart: { dtype: "u32", shape: [2], planes: true, chunks: [planes([0, 4], Uint32Array)] },
  vertices: { dtype: "f32", shape: [4, 3], planes: true, chunks: [planes([1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 1], Float32Array)] },
  faceStart: { dtype: "u32", shape: [2], planes: true, chunks: [planes([0, 4], Uint32Array)] },
  faces: { dtype: "u8", shape: [4, 3], chunks: [b64(new Uint8Array([0, 1, 2, 0, 1, 3, 0, 2, 3, 1, 2, 3]))] },
};
let reply: unknown = { polyhedra: block };

function fixture() {
  const asked: Resource[] = [];
  const source: Source = {
    read: vi.fn(async (key: Resource) => { asked.push(key); return new TextEncoder().encode(JSON.stringify(reply)).buffer; }),
    info: () => ({ randomAccess: true, latency: "disk" }),
  };
  const runtime = createRuntime({ __CAVITAS_SCENE__: scene, __CAVITAS_SOURCE__: source });
  return { runtime, asked, stop: watchLazyPolyhedra(runtime) };
}

describe("polyhedra built when shown", () => {
  it("names the session's polyhedra resource", () => {
    expect(resourcePath({ kind: "polyhedra", id: "" })).toBe("polyhedra.json");
  });

  it("asks for nothing while they are hidden, and installs them when they are shown", async () => {
    const { runtime, asked, stop } = fixture();
    try {
      expect(asked).toEqual([]);
      useScene.of(runtime).getState().patch({ showPolyhedra: true });
      await vi.waitFor(() => expect((useScene.of(runtime).getState().document.polyhedra as { count?: number })?.count).toBe(1));
      expect(asked).toEqual([{ kind: "polyhedra", id: "" }]);
      expect(useScene.of(runtime).getState().document.polyhedraBuilt).toBeUndefined();
      useScene.of(runtime).getState().patch({ showPolyhedra: false });
      useScene.of(runtime).getState().patch({ showPolyhedra: true });
      expect(asked).toHaveLength(1);
    } finally { stop(); disposeRuntime(runtime); }
  });

  it("refuses a block naming a site the scene lacks, and keeps the scene", async () => {
    const errors: unknown[] = [];
    reply = { polyhedra: { ...block, site: { dtype: "u32", shape: [1], planes: true, chunks: [planes([5], Uint32Array)] } } };
    const source: Source = { read: async () => new TextEncoder().encode(JSON.stringify(reply)).buffer, info: () => ({ randomAccess: true, latency: "disk" }) };
    const runtime = createRuntime({ __CAVITAS_SCENE__: scene, __CAVITAS_SOURCE__: source, __CAVITAS_ERROR__: (e: unknown) => errors.push(e) });
    const stop = watchLazyPolyhedra(runtime);
    try {
      useScene.of(runtime).getState().patch({ showPolyhedra: true });
      await vi.waitFor(() => expect(errors).toHaveLength(1));
      expect(String(errors[0])).toMatch(/polyhedra of .* did not load from polyhedra\.json \(a packed polyhedron is centred on a site/);
      expect(useScene.of(runtime).getState().document.polyhedraBuilt).toBe(false);
    } finally { stop(); disposeRuntime(runtime); reply = { polyhedra: block }; }
  });

  it("drops a reply for a document since replaced", async () => {
    const { runtime, stop } = fixture();
    try {
      useScene.of(runtime).getState().patch({ showPolyhedra: true });
      const replaced = { ...useScene.of(runtime).getState().document, title: "another" };
      useScene.of(runtime).setState({ document: replaced });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(useScene.of(runtime).getState().document.title).toBe("another");
    } finally { stop(); disposeRuntime(runtime); }
  });
});
