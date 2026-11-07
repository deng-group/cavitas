import { expect, it } from "vitest";
import { validateDocument, validateResourceBytes } from "../src/core/validation";
import { validateManifest } from "../src/core/manifest";
import { mount } from "../src/library/mount";
import type { SceneDocument } from "../src/types";

it("names unsupported scene versions and the remedy", () => {
  for (const version of [0, 11, "next", undefined])
    expect(() => validateDocument({ version })).toThrow(new RegExp(`${String(version)}.*supported versions.*Upgrade cavitas`));
});
it("names unknown manifest formats and the remedy", () => {
  expect(() => validateManifest({ format: "cavitas-static/99" })).toThrow(/cavitas-static\/99.*expected cavitas-static\/1.*export it again/);
});
it("names a zero-sized host before loading a renderer", () => {
  expect(() => mount({ clientWidth: 0, clientHeight: 300 } as HTMLElement, {} as SceneDocument)).toThrow(/0 × 300.*explicit nonzero width and height/);
});
it("names the resource and wrong byte count with a remedy", () => {
  expect(() => validateResourceBytes("scene/0/1", new ArrayBuffer(3), 12)).toThrow(/scene\/0\/1.*3 bytes, expected 12.*Source matching.*export it again/);
});

it("refuses a real Source's short scene page with expected size and remedy", async () => {
  const { loadDocumentPieces } = await import("../src/core/pieces");
  const scene = { pieces: { token: "test", rows: 1, pages: 1, bytes: 12, urls: [] }, sites: { cartesian: { piece: 0, dtype: "f32", shape: [1,3] } } };
  const source = { info: () => ({ latency: "memory" as const, randomAccess: true }), read: async () => new ArrayBuffer(4) };
  await expect(loadDocumentPieces(scene, source)).rejects.toThrow(/Source scene\/0.*4 bytes, expected 12.*export it again/);
});
it("names the wrong stream magic before any binary reader runs", async () => {
  const { validateStreamResource } = await import("../src/core/validation");
  expect(() => validateStreamResource("frame/3/0", new TextEncoder().encode("wrong bytes").buffer)).toThrow(/frame\/3\/0.*11 bytes.*wron.*CVC4.*Source matching/);
});
