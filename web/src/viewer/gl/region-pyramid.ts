import type { Data3DTexture, WebGLRenderer } from "three";
import { fieldPyramidTo, type FieldKind, type FieldLevel } from "../field-pyramid";
import { fieldTexture } from "./region-textures";

export interface RegionLevel extends FieldLevel { texture: Data3DTexture }
interface Held { data: ArrayBufferView; levels: readonly RegionLevel[]; initialized: WeakMap<WebGLRenderer, number> }
const cached = new WeakMap<Data3DTexture, Held>();

/** Levels zero to `level` of `source`'s pyramid, each with its texture. Source uniforms stay at level zero; temporary drawing bindings never become preparation inputs. */
export function regionPyramid(source: Data3DTexture, kind: FieldKind, level = Infinity): readonly RegionLevel[] {
  let held = cached.get(source);
  if (held?.data === source.image.data && (held.levels.length - 1 >= level || lastLevel(held.levels))) return held.levels;
  if (held && held.data !== source.image.data) {
    for (const old of held.levels.slice(1)) old.texture.dispose();
    held = undefined;
  }
  const { data, width, height, depth } = source.image;
  if (!(data instanceof Uint8Array)) throw Error("Region pyramid requires prepared RGBA byte samples");
  const before = held?.levels ?? [];
  const levels = fieldPyramidTo(data as Uint8Array<ArrayBuffer>, [width, height, depth], kind, level).map((built, at) => {
    if (before[at]) return before[at];
    const texture = built.level ? fieldTexture() : source;
    if (built.level) {
      texture.image = { data: built.data as Uint8Array<ArrayBuffer>, width: built.size[0], height: built.size[1], depth: built.size[2] };
      texture.needsUpdate = true;
    }
    return { ...built, texture };
  });
  if (!cached.has(source)) source.addEventListener("dispose", () => {
    const current = cached.get(source);
    if (current) for (const old of current.levels.slice(1)) old.texture.dispose();
    cached.delete(source);
  });
  held = { data, levels, initialized: held?.initialized ?? new WeakMap() };
  cached.set(source, held);
  return levels;
}

function lastLevel(levels: readonly RegionLevel[]): boolean {
  return levels[levels.length - 1].size.every(n => n === 1);
}

/**
 * Reserve levels zero to `level` the first time a pane selects them; once reserved they stay with the source, so camera motion back and
 * forth initialises nothing again, and a source drawn only at its finest level (each played step's) reserves no coarser one.
 */
export function reserveRegionPyramid(renderer: WebGLRenderer, source: Data3DTexture, kind: FieldKind, level = Infinity): readonly RegionLevel[] {
  const levels = regionPyramid(source, kind, level), held = cached.get(source)!;
  const ready = held.initialized.get(renderer) ?? 0;
  if (ready < levels.length) {
    const capacity = (renderer.getContext() as WebGL2RenderingContext).getParameter(0x8073) as number;
    if (levels.some(one => one.size.some(n => n > capacity))) throw Error(`Cannot reserve periodic field pyramid: texture capacity ${capacity}`);
    for (const one of levels.slice(ready)) renderer.initTexture(one.texture);
    const gl = renderer.getContext();
    if (gl.getError() === gl.OUT_OF_MEMORY) throw Error("Cannot reserve the complete periodic field pyramid: GPU memory capacity exhausted");
    held.initialized.set(renderer, levels.length);
  }
  return levels;
}
