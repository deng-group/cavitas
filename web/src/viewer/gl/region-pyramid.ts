import type { Data3DTexture, WebGLRenderer } from "three";
import { fieldPyramid, type FieldKind, type FieldLevel } from "../field-pyramid";
import { fieldTexture } from "./region-textures";

export interface RegionLevel extends FieldLevel { texture: Data3DTexture }
interface Held { data: ArrayBufferView; levels: readonly RegionLevel[]; initialized: WeakSet<WebGLRenderer> }
const cached = new WeakMap<Data3DTexture, Held>();

/** Keep source uniforms at level zero. Temporary drawing bindings never become preparation inputs. */
export function regionPyramid(source: Data3DTexture, kind: FieldKind): readonly RegionLevel[] {
  let held = cached.get(source);
  if (held?.data === source.image.data) return held.levels;
  if (held) for (const level of held.levels.slice(1)) level.texture.dispose();
  const { data, width, height, depth } = source.image;
  if (!(data instanceof Uint8Array)) throw Error("Region pyramid requires prepared RGBA byte samples");
  const levels = fieldPyramid(data as Uint8Array<ArrayBuffer>, [width, height, depth], kind).map(level => {
    const texture = level.level ? fieldTexture() : source;
    if (level.level) {
      texture.image = { data: level.data as Uint8Array<ArrayBuffer>, width: level.size[0], height: level.size[1], depth: level.size[2] };
      texture.needsUpdate = true;
    }
    return { ...level, texture };
  });
  if (!held) source.addEventListener("dispose", () => {
    const current = cached.get(source);
    if (current) for (const level of current.levels.slice(1)) level.texture.dispose();
    cached.delete(source);
  });
  held = { data, levels, initialized: new WeakSet() };
  cached.set(source, held);
  return levels;
}

/** Reserve the complete pyramid on first use, never on a camera threshold crossing. */
export function reserveRegionPyramid(renderer: WebGLRenderer, source: Data3DTexture, kind: FieldKind): readonly RegionLevel[] {
  const levels = regionPyramid(source, kind), held = cached.get(source)!;
  if (!held.initialized.has(renderer)) {
    const capacity = (renderer.getContext() as WebGL2RenderingContext).getParameter(0x8073) as number;
    if (levels.some(level => level.size.some(n => n > capacity))) throw Error(`Cannot reserve periodic field pyramid: texture capacity ${capacity}`);
    for (const level of levels) renderer.initTexture(level.texture);
    const gl = renderer.getContext();
    if (gl.getError() === gl.OUT_OF_MEMORY) throw Error("Cannot reserve the complete periodic field pyramid: GPU memory capacity exhausted");
    held.initialized.add(renderer);
  }
  return levels;
}
