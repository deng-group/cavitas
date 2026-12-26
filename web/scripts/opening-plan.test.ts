import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SettingsSchema } from "../src/settings/schema";
import type { SceneDocument } from "../src/types";
import { buildScene, prepareScene } from "../src/viewer/gl/scene";
import { unpackGroups } from "../src/viewer/packed-groups";
import { positionsFor } from "../src/viewer/gl/positions";
import { sitesOf } from "../src/document/sites";
const fixture = JSON.parse(readFileSync(new URL("./cut.fixture.json", import.meta.url), "utf8")).document as SceneDocument;
const settings = SettingsSchema.parse({ repeat: { a: { count: 2, mode: "positive" }, b: {}, c: {} } });
describe.each(["triclinic", "disordered"])("yielded opening plan: %s", kind => {
  const document = structuredClone(fixture);
  if (kind === "disordered" && Array.isArray(document.sites)) {
    document.sites.forEach((site, at) => {
      site.cartesian = site.cartesian.map((v, axis) => v + Math.sin(at * 3.1 + axis) * .09) as [number, number, number];
    });
  }
  it("the yielded first plan has the synchronous plan's exact row lists", async () => {
    const make = () => {
      const positions = positionsFor(sitesOf(document).length);
      positions.put(1, sitesOf(document).coordinates());
      return { positions, scene: buildScene(document, settings, positions) };
    };
    const a = make(), b = make();
    const { PerspectiveCamera } = await import("three");
    const camera = new PerspectiveCamera(35, 1.5, .1, 1000);
    camera.position.set(15, 10, 70); camera.lookAt(10, 10, 10); camera.updateMatrixWorld();
    const view = { camera, height: 600, budget: 1, floor: 1, price: .001 };
    a.scene.detail.plan(view);
    await b.scene.detail.prepare(view, new AbortController().signal);
    for (let at = 0; at < a.scene.batches.length; at++) {
      const x = a.scene.batches[at], y = b.scene.batches[at];
      expect((y.mesh as any).geometry.drawRange).toEqual((x.mesh as any).geometry.drawRange);
      expect(y.material.uniforms.listed.value).toBe(x.material.uniforms.listed.value);
      expect(y.material.uniforms.rowList.value?.image.data).toEqual(x.material.uniforms.rowList.value?.image.data);
    }
    a.scene.dispose(); b.scene.dispose(); a.positions.dispose(); b.positions.dispose();
  });
  it("reuses worker bounds for the same reference without reading every texel again", () => {
    const coordinates = sitesOf(document).coordinates();
    const original = positionsFor(sitesOf(document).length);
    original.solve(coordinates);
    const source = buildScene(document, settings, original);
    const data = prepareScene(source);
    for (const { sticks } of data.rows) expect(Boolean(sticks.texels)).toBe(true);
    const positions = positionsFor(sitesOf(document).length, undefined, undefined,
      { data: data.geometry.referencePositions!, boxes: data.geometry.referenceBounds });
    expect(positions.data[1]).toBe(data.geometry.referencePositions);
    const scene = buildScene(document, settings, positions, {}, undefined, undefined, undefined,
      { data, groups: unpackGroups(data.groups) });
    Object.defineProperty(positions, "data", { get() { throw new Error("unexpected reference remeasurement"); } });
    for (const direction of [[1, 0, 0], [.3, -.7, .1], [0, 0, -1]]) {
      expect(scene.detail.depthRange(...direction as [number, number, number])).toEqual(source.detail.depthRange(...direction as [number, number, number]));
    }
    scene.dispose(); source.dispose(); positions.dispose(); original.dispose();
  });
});

it("draws no group at no opacity, and draws it again above it", () => {
  const positions = positionsFor(sitesOf(fixture).length);
  positions.put(1, sitesOf(fixture).coordinates());
  const scene = buildScene(fixture, settings, positions);
  const each = (work: (key: string) => void) => { for (const { key } of scene.groups) work(key); };
  scene.outline(true, "#000000", 0.05);
  const drawn = () => scene.batches.map(({ material }) => material.visible);
  const whole = drawn();
  expect(whole).toContain(true);
  each((key) => scene.opacity(key, 0));
  expect(drawn()).not.toContain(true);
  each((key) => { scene.shown(key, false); scene.opacity(key, 0.4); });
  expect(drawn()).not.toContain(true);
  each((key) => scene.shown(key, true));
  expect(drawn()).toEqual(whole);
  scene.dispose(); positions.dispose();
});
