/**
 * What a frame's shared effects stage draws (`gpu/screen-effects.ts`, `spec/rendering/md60.md`), decided on the page:
 * the scene's contour taken from its widened meshes, which WebGPU then does not draw, ambient occlusion where the
 * setting asks for it, and the fog both fade with; and the uniform words the stage's shaders read.
 */
import type { Camera, Matrix4 } from "three";
import { htmlBoot } from "../../state/html-boot";
import type { FrameView, Item } from "./drawer-context";
import { MAX_PIXELS } from "../outline";

/** The effects a frame applies over its opaque picture. */
export interface ScreenEffects {
  /** The scene's contour: its ink, 0 to 1 a channel, and its width in angstrom. */
  readonly outline?: { readonly ink: readonly number[]; readonly width: number };
  /** Ambient occlusion over the opaque picture. */
  readonly ambientOcclusion?: boolean;
  /** The scene's fog as its groups have it: near and far distance, level and colour. */
  readonly fog: { readonly near: number; readonly far: number; readonly level: number; readonly colour: readonly number[] };
}

/** What a device may spend on the effects: occlusion slices and steps a pixel (`points/device-profile.ts`). */
export interface EffectsBudget {
  readonly aoSlices: number;
  readonly aoSteps: number;
}

/** The budget a device without a measured one draws with: two slices of four steps a side. */
export const DEFAULT_EFFECTS_BUDGET: EffectsBudget = { aoSlices: 2, aoSteps: 4 };

/**
 * The effects budget a device profile gives (`effects`, `spec/rendering/device-profile.md`), each count kept within
 * 1 to 8; the default where the profile has none. Never a choice by device name.
 */
export function effectsBudgetOf(profile: { readonly effects?: Partial<EffectsBudget> } | null): EffectsBudget {
  const given = profile?.effects;
  const within = (value: number | undefined, otherwise: number) =>
    Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 8 ? (value as number) : otherwise;
  return { aoSlices: within(given?.aoSlices, DEFAULT_EFFECTS_BUDGET.aoSlices), aoSteps: within(given?.aoSteps, DEFAULT_EFFECTS_BUDGET.aoSteps) };
}

/** The occlusion's world radius in angstrom: about one atom's reach, so a neighbour's shadow falls on its contact. */
export const AO_RADIUS = 2.5;
/** The power the visible share is raised to, as XeGTAO's final value power (2.2 there): 1 takes it as it is, 2 deepens the creases. */
export const AO_POWER = 2;
/** The farthest a horizon is searched, in drawn pixels, whatever the zoom: the stage's cost bound per pixel. */
export const AO_MAX_PIXELS = 48;
/** The widest the outline's search reaches at one pixel to a CSS pixel: the contour is capped at 2.5 CSS pixels (`viewer/outline.ts`). */
export const RING_MAX_PIXELS = 3;
/** The occlusion's pattern and the blocks its denoising stays within, in drawn pixels: a tile begun on a multiple of it repeats the whole picture's. */
export const AO_BLOCK = 16;

/** `window.__CAVITAS_SCREEN_OUTLINE__ = false`, read once at boot, keeps the contour as widened meshes: for checks. */
const SCREEN_OUTLINE = htmlBoot("__CAVITAS_SCREEN_OUTLINE__") !== false;

/** A uniform's value as three numbers, from a Vector3, a Color or an array. */
function tripleOf(value: unknown): number[] {
  const v = value as { x?: number; y?: number; z?: number; r?: number; g?: number; b?: number } | number[] | null;
  if (Array.isArray(v)) return [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0];
  if (v && typeof v.x === "number") return [v.x, v.y ?? 0, v.z ?? 0];
  if (v && typeof v.r === "number") return [v.r, v.g ?? 0, v.b ?? 0];
  return [0, 0, 0];
}

/** A material uniform's number, or `otherwise`. */
const numberOf = (item: Item, name: string, otherwise = 0): number => {
  const value = (item.material.uniforms[name] as { value?: unknown } | undefined)?.value;
  return typeof value === "number" ? value : otherwise;
};

/**
 * Whether `item` is the scene's contour as an opaque widened copy (`gl/scene.ts` `applyEdges` marks it), which the
 * stage draws from depth instead; a guest's or a part's edge, a faded or a stacked group's keep their meshes.
 */
export function isSceneContour(item: Item): boolean {
  const m = item.material;
  return m.userData.sceneContour === true && !m.transparent && m.depthTest && (item.kind === "atoms" || item.kind === "bonds");
}

/**
 * The items WebGPU draws and the effects it applies over them: the scene's contour leaves its meshes for the stage,
 * and ambient occlusion is on where `camera.userData.screenEffects` says so (`viewer/viewport-lifecycle.tsx`). Returns
 * `items` untouched and no effects when neither applies.
 */
export function screenEffectsOf<T extends Item>(items: readonly T[], camera: Camera): { items: readonly T[]; effects?: ScreenEffects } {
  const contours = SCREEN_OUTLINE ? items.filter(isSceneContour) : [];
  const ambientOcclusion = Boolean((camera.userData.screenEffects as { ambientOcclusion?: boolean } | undefined)?.ambientOcclusion);
  const source = contours[0] ?? items.find((item) => item.kind === "atoms" || item.kind === "bonds");
  if ((!contours.length && !ambientOcclusion) || !source) return { items };
  const fog = { near: numberOf(source, "fogNear"), far: numberOf(source, "fogFar", 1), level: numberOf(source, "fogLevel"),
    colour: tripleOf(source.material.uniforms.fogColor?.value) };
  const outline = contours.length ? { ink: tripleOf(contours[0].material.uniforms.tint?.value), width: numberOf(contours[0], "grow") } : undefined;
  const dropped = new Set<Item>(contours);
  return { items: contours.length ? items.filter((item) => !dropped.has(item)) : items, effects: { outline, ambientOcclusion, fog } };
}

/**
 * The near and far distances of `projection` (three's, column-major), whether it is a perspective, and one pixel in
 * angstrom at unit distance (orthographic: anywhere) for a picture `width` x `height`.
 */
export function lensOf(projection: Matrix4, width: number, height: number): { near: number; far: number; perspective: boolean; onePixel: number } {
  const e = projection.elements;
  const perspective = e[15] < 0.5;
  const near = perspective ? e[14] / (e[10] - 1) : (e[14] + 1) / e[10];
  const far = perspective ? e[14] / (e[10] + 1) : (e[14] - 1) / e[10];
  return { near, far, perspective, onePixel: Math.max(2 / width / e[0], 2 / height / e[5]) };
}

/** The outline's search reach in whole pixels: its width at the nearest the camera can see, from 1 to `RING_MAX_PIXELS` or what the contour's cap spans at `density` pixels to a CSS pixel. */
export function ringReach(width: number, lens: { near: number; perspective: boolean; onePixel: number }, density = 1): number {
  const nearest = lens.onePixel * (lens.perspective ? Math.max(lens.near, 1e-6) : 1);
  return Math.max(1, Math.min(Math.max(RING_MAX_PIXELS, Math.ceil(MAX_PIXELS * density)), Math.ceil(width / nearest)));
}

/** The pixels of a picture to a CSS pixel of the page, which the contour's search follows; a frame on screen keeps to `RING_MAX_PIXELS`, as the search's cost grows with the square of its reach. */
const densityOf = (view: FrameView): number => (view.cssHeight && !view.progressive ? view.height / view.cssHeight : 1);

/** How far round a pixel the stage reads the depth, in pixels: what a tile is drawn with beyond its own edge (`gpu/backend-tiles.ts`). */
export function effectsReach(view: FrameView): number {
  if (!view.effects) return 0;
  const ring = view.effects.outline ? ringReach(view.effects.outline.width, lensOf(view.projection, view.width, view.height), densityOf(view)) + 1 : 0;
  // The farthest step and the pixel its rounding adds, from any pixel of the block the denoising takes in, and the next block's first, which the upsampling reads.
  return Math.max(ring, view.effects.ambientOcclusion ? AO_MAX_PIXELS + 1 + AO_BLOCK + 2 : 0);
}

/**
 * The stage's uniform words (`Effects` in `gpu/shader-effects.ts`) for `view` drawn at `drawn` pixels: the lens, the
 * drawn rectangle in its picture, the contour, the fog, the occlusion's radius and the `budget`.
 */
export function effectsWords(view: FrameView, effects: ScreenEffects, drawn: readonly [number, number], budget: EffectsBudget): Float32Array<ArrayBuffer> {
  const e = view.projection.elements;
  const lens = lensOf(view.projection, view.width, view.height);
  const words = new Float32Array(new ArrayBuffer(128));
  words.set([e[0], e[5], e[8], e[9], e[12], e[13], lens.near, lens.far], 0);
  words.set([drawn[0], drawn[1], lens.onePixel, lens.perspective ? 1 : 0], 8);
  words.set([view.tile?.left ?? 0, view.tile?.top ?? 0, view.width, view.height], 12);
  words.set([...(effects.outline?.ink ?? [0, 0, 0]).slice(0, 3), effects.outline?.width ?? 0], 16);
  words.set([...effects.fog.colour.slice(0, 3), effects.fog.level], 20);
  words.set([effects.fog.near, effects.fog.far, effects.ambientOcclusion ? AO_RADIUS : 0, AO_POWER], 24);
  words.set([budget.aoSlices, budget.aoSteps, AO_MAX_PIXELS, effects.outline ? ringReach(effects.outline.width, lens, densityOf(view)) : 0], 28);
  return words;
}
