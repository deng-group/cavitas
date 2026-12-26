import { expect, it } from "vitest";
import { Matrix4, OrthographicCamera, PerspectiveCamera, ShaderMaterial, Vector3 } from "three";
import { AO_BLOCK, AO_MAX_PIXELS, effectsBudgetOf, effectsReach, effectsWords, isSceneContour, lensOf, ringReach, screenEffectsOf, DEFAULT_EFFECTS_BUDGET, RING_MAX_PIXELS }
  from "../src/viewer/gpu/screen-effects-view";
import type { Item } from "../src/viewer/gpu/drawer-context";

/** An item of `kind` whose material carries the fog, the tint, the grow and `userData`. */
function itemOf(kind: Item["kind"], userData: Record<string, unknown> = {}, transparent = false): Item {
  const material = new ShaderMaterial({ uniforms: { fogNear: { value: 2 }, fogFar: { value: 40 }, fogLevel: { value: 1 },
    fogColor: { value: new Vector3(1, 1, 1) }, tint: { value: new Vector3(0.5, 0.5, 0.5) }, grow: { value: 0.04 } } });
  material.userData = userData;
  material.transparent = transparent;
  return { kind, material, rows: null, geometry: null, topology: null, count: 1, modelView: new Matrix4(), culled: true, partsWriter: false };
}

it("takes the near and far distances and one pixel back out of three's projections", () => {
  const ortho = new OrthographicCamera(-10, 10, 7.5, -7.5, 0.5, 200);
  ortho.updateProjectionMatrix();
  const flat = lensOf(ortho.projectionMatrix, 800, 600);
  expect(flat.perspective).toBe(false);
  expect(flat.near).toBeCloseTo(0.5, 6);
  expect(flat.far).toBeCloseTo(200, 3);
  expect(flat.onePixel).toBeCloseTo(20 / 800, 9);
  const lens = new PerspectiveCamera(40, 4 / 3, 1, 500);
  lens.updateProjectionMatrix();
  const deep = lensOf(lens.projectionMatrix, 800, 600);
  expect(deep.perspective).toBe(true);
  expect(deep.near).toBeCloseTo(1, 6);
  expect(deep.far).toBeCloseTo(500, 2);
  expect(deep.onePixel).toBeCloseTo(2 * Math.tan((20 * Math.PI) / 180) / 600, 9);
});

it("searches the contour's width in whole pixels, from one to the cap", () => {
  expect(ringReach(0.04, { near: 1, perspective: false, onePixel: 0.1 })).toBe(1);
  expect(ringReach(0.04, { near: 1, perspective: false, onePixel: 0.016 })).toBe(3);
  expect(ringReach(0.04, { near: 0.01, perspective: true, onePixel: 0.002 })).toBe(RING_MAX_PIXELS);
  expect(ringReach(0.04, { near: 1, perspective: false, onePixel: 0.001 }, 4)).toBe(10);
});

it("says how far round a tile the stage reads, which grows with the contour and not with the occlusion", () => {
  const camera = new OrthographicCamera(-1, 1, 0.75, -0.75, 0.5, 200);
  camera.updateProjectionMatrix();
  const fog = { near: 2, far: 40, level: 1, colour: [1, 1, 1] }, outline = { ink: [0, 0, 0], width: 0.04 };
  const view = { projection: camera.projectionMatrix, width: 3200, height: 2400, cssHeight: 600, background: [1, 1, 1, 1] as const };
  expect(effectsReach(view)).toBe(0);
  expect(effectsReach({ ...view, effects: { outline, fog } })).toBe(11);
  expect(effectsReach({ ...view, progressive: true, effects: { outline, fog } })).toBe(RING_MAX_PIXELS + 1);
  expect(effectsReach({ ...view, effects: { ambientOcclusion: true, fog } })).toBe(AO_MAX_PIXELS + AO_BLOCK + 3);
});

it("hands the opaque scene contour to the stage and keeps every other edge as meshes", () => {
  const solid = itemOf("atoms"), contour = itemOf("atoms", { sceneContour: true }), faded = itemOf("bonds", { sceneContour: true }, true);
  expect([solid, contour, faded].map(isSceneContour)).toEqual([false, true, false]);
  const camera = new OrthographicCamera();
  const off = screenEffectsOf([solid, faded], camera);
  expect(off.effects).toBeUndefined();
  const on = screenEffectsOf([solid, contour, faded], camera);
  expect(on.items).toEqual([solid, faded]);
  expect(on.effects?.outline).toEqual({ ink: [0.5, 0.5, 0.5], width: 0.04 });
  expect(on.effects?.fog).toEqual({ near: 2, far: 40, level: 1, colour: [1, 1, 1] });
  camera.userData.screenEffects = { ambientOcclusion: true };
  expect(screenEffectsOf([solid], camera).effects).toMatchObject({ ambientOcclusion: true, outline: undefined });
});

it("writes the stage's words and keeps a profile's budget within bounds", () => {
  const camera = new OrthographicCamera(-10, 10, 7.5, -7.5, 0.5, 200);
  camera.updateProjectionMatrix();
  const view = { projection: camera.projectionMatrix, width: 800, height: 600, background: [1, 1, 1, 1] as const };
  const words = effectsWords(view, { outline: { ink: [0.2, 0.3, 0.4], width: 0.04 }, ambientOcclusion: true,
    fog: { near: 2, far: 40, level: 1, colour: [1, 1, 1] } }, [400, 300], { aoSlices: 3, aoSteps: 6 });
  expect(words.length).toBe(32);
  expect([...words.slice(8, 12)]).toEqual([400, 300, Math.fround(20 / 800), 0]);
  expect(words[19]).toBeCloseTo(0.04, 6);
  expect([...words.slice(28, 30)]).toEqual([3, 6]);
  expect(effectsBudgetOf(null)).toEqual(DEFAULT_EFFECTS_BUDGET);
  expect(effectsBudgetOf({ effects: { aoSlices: 4, aoSteps: 99 } })).toEqual({ aoSlices: 4, aoSteps: DEFAULT_EFFECTS_BUDGET.aoSteps });
});
