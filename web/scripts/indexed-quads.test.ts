import { describe, expect, it } from "vitest";
import type { WebGLRenderer } from "three";
import { sphereMaterial } from "../src/viewer/gl/imposters";
import { atomMesh, CORNERS } from "../src/viewer/gl/instances";
import type { AtomRow } from "../src/viewer/rows";

/**
 * On a GPU an atom's quad shares its corners through an index (`gl/instances.ts`, `shareCorners`), and on
 * SwiftShader it keeps the plain draw (`spec/rendering/frame-cost.md`). The picture checks cannot tell the two
 * apart, since the triangles are the same, so the choice is asked of the mesh itself.
 */
const atoms: AtomRow[] = Array.from({ length: 5 }, (_, site) => ({ site, offset: [0, 0, 0] as const, radius: 0.5, color: 0x808080, alpha: 1 }));

/** A renderer as far as `onBeforeRender` reads one: its context names the card, and its viewport is a size. */
function rendererOn(card: string): WebGLRenderer {
  const gl = { getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 1 }), getParameter: () => card, RENDERER: 2 };
  return { getContext: () => gl, getCurrentViewport: (into: { set(...v: number[]): unknown }) => into.set(0, 0, 100, 100) } as unknown as WebGLRenderer;
}

function drawnOn(card: string) {
  const mesh = atomMesh(atoms, sphereMaterial());
  mesh.onBeforeRender(rendererOn(card), null as never, null as never, mesh.geometry, mesh.material as never, null as never);
  return mesh.geometry;
}

describe("an atom's quad on a GPU", () => {
  it("is drawn through an index naming four corners in the plain draw's order", () => {
    const geometry = drawnOn("ANGLE (Apple, ANGLE Metal Renderer: Apple M1)");
    expect(geometry.index).not.toBeNull();
    expect(Array.from(geometry.index!.array.slice(0, 2 * CORNERS))).toEqual([0, 1, 2, 2, 4, 0, 6, 7, 8, 8, 10, 6]);
    expect(geometry.index!.count).toBeGreaterThanOrEqual(atoms.length * CORNERS);
  });

  it("keeps the plain draw on SwiftShader", () => {
    expect(drawnOn("ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))").index).toBeNull();
  });

  it("lets go of the shared index before three disposes the geometry", () => {
    const geometry = drawnOn("Apple M1");
    geometry.dispose();
    expect(geometry.index).toBeNull();
  });
});
