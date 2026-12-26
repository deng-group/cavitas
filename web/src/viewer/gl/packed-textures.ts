import type { Material, Object3D, Texture } from "three";
import { decodeFloats, halfStep, packedSite, packingOf, type Layout } from "./packed-positions";
import { recordMainLoop } from "../../lib/probe";
import type { Floats } from "../../types";

/**
 * A position texture holding a packed frame (`gl/packed-positions.ts`), on its `userData.packed`: what the sender
 * sends in place of the floats and decodes on the card into the texture's own storage, what WebGPU's mirror sends
 * and decodes, and what writes the texture's floats on the page when something there wants them. The frame's own
 * buffer is the texture's `userData.frame` until the texture takes another, and its floats are the texture's own
 * array (`image.data`), written from the packing only when wanted (`userData.stale` until then).
 */
export interface Packed {
  /** Whose staging this is: one set of the card's packed textures each, given back once `disposed`. */
  key: { disposed?: boolean };
  /** Three integers a site, in the groups' order (`packed-positions.ts`). */
  texels: Uint16Array;
  /** `tiles × 8`: each tile's origin xyz and its span on each axis. */
  tiles: Float32Array;
  layout: Layout;
  /** The most a site is off on an axis, in angstroms: half a 65535th of the largest tile's span. */
  half: number;
}

/** How a fetched run's frames are packed: its sites' tiles, the groups' order of its sites, its tiles (`FrameStream`). */
export interface Packing extends Layout {
  /** The renderer consumes packed frames directly, including exports (points path). */
  readonly keepPacked?: boolean;
}

/**
 * Count a change to `texture`'s contents in `userData.written`: a swap or a slice changes what it holds without
 * moving `texture.version`, which would upload it whole, so WebGPU's mirror (`gpu/drawer.ts`) follows this.
 */
export const changed = (texture: Texture): void => {
  texture.userData.written = ((texture.userData.written as number | undefined) ?? 0) + 1;
};

/**
 * Mark `texture` as holding the packed frame in `buffer`, or, with null, as holding its floats alone: what `Packed`
 * says of it, or null. The buffer it held before is forgotten here; whoever replaces it takes it first (`frameOf`).
 */
export function markPacked(texture: Texture, buffer: ArrayBuffer | null, texels: number, packing: Packing | undefined, key: Packed["key"]): Packed | null {
  delete texture.userData.packed;
  delete texture.userData.column;
  delete texture.userData.approximate;
  delete texture.userData.whole;
  delete texture.userData.stale;
  delete texture.userData.frame;
  delete texture.userData.stagedAs;
  const packed = buffer && packing ? packingOf(buffer, texels, packing.tiles) : null;
  if (!packed) return null;
  const made: Packed = { key, texels: packed.texels, tiles: packed.tiles, layout: packing!, half: halfStep(packed.tiles) };
  texture.userData.packed = made;
  texture.userData.frame = buffer;
  texture.userData.stale = true;
  if (packing?.keepPacked) texture.userData.keepPacked = true;
  return made;
}

/**
 * Mark `texture` as holding `column`, three floats a site that nobody writes again (a scene's own coordinates): it is read
 * where it is, by the page and by WebGPU's mirror, and the texture's four floats a texel are made only where WebGL wants them.
 */
export function markColumn(texture: Texture, column: Floats): void {
  texture.userData.column = column;
  texture.userData.stale = true;
  texture.userData.whole = true;
}

/** The column `texture` holds in place of floats of its own, or null where it has its own. */
export const columnOf = (texture: Texture): Floats | null => (texture.userData.stale ? (texture.userData.column as Floats | undefined) ?? null : null);

/** Texels `first` on of a texture holding `column` into `texels`, four floats each: a site's place and its presence, 1; nothing past the last site. */
export function columnTexels(column: Floats, first: number, texels: Float32Array): void {
  const last = Math.min(first + texels.length / 4, column.length / 3);
  let to = 0;
  for (let site = first; site < last; site += 1, to += 4) {
    texels[to] = column[3 * site];
    texels[to + 1] = column[3 * site + 1];
    texels[to + 2] = column[3 * site + 2];
    texels[to + 3] = 1;
  }
  texels.fill(0, to);
}

/** The packed frame's buffer `texture` holds, if it holds one. */
export const frameOf = (texture: Texture): ArrayBuffer | null => (texture.userData.frame as ArrayBuffer | undefined) ?? null;

/** Write `texture`'s floats from its packing or its column where they are still to be written: a walk over its sites. */
export function floatsOf(texture: Texture): void {
  const packed = texture.userData.packed as Packed | undefined, column = columnOf(texture);
  if (!(packed || column) || !texture.userData.stale) return;
  const image = texture.image as { data: Float32Array; width: number; height: number };
  const values = image.width * image.height * 4;
  if (image.data.length < values) image.data = new Float32Array(values);
  if (column) columnTexels(column, 0, image.data);
  else decodeFloats(image.data, packed!, packed!.layout);
  delete texture.userData.stale;
  recordMainLoop("frame");
}

/** Site `site` of `texture`, from its packing or its column where its floats are still to be written; null where they are written. */
export function pendingSite(texture: Texture, site: number, out: Float64Array): Float64Array | null {
  const packed = texture.userData.packed as Packed | undefined, column = columnOf(texture);
  if (column) {
    // As the texture's floats and the card hold it: a column written exact is rounded there.
    for (let axis = 0; axis < 3; axis += 1) out[axis] = Math.fround(column[3 * site + axis]);
    return out;
  }
  if (!packed || !texture.userData.stale) return null;
  return packedSite(packed.texels, packed.tiles, packed.layout, site, out);
}

/** Each position texture read under `root`, once. */
function texturesUnder(root: Object3D, visit: (texture: Texture) => void): void {
  const seen = new Set<Texture>();
  root.traverse((object) => {
    for (const material of [(object as { material?: Material | Material[] }).material ?? []].flat()) {
      const uniforms = (material as { uniforms?: Record<string, { value: unknown }> }).uniforms;
      for (const name in uniforms) {
        const texture = uniforms[name].value as Texture | null;
        if (!texture?.isTexture || seen.has(texture) || !(texture.userData.packed || texture.userData.column)) continue;
        seen.add(texture);
        visit(texture);
      }
    }
  });
}

/**
 * Make every texture under `root` whose card copy was decoded from a packed frame exact again, where it is off by
 * `finest` angstroms or more: its floats written and uploaded whole when it is next drawn. An exported picture is
 * drawn from the exact frame (`full-view.md`), every one of them; a frame drawn where a device pixel is finer than
 * its error.
 */
export function exactUnder(root: Object3D, finest = 0): void {
  texturesUnder(root, (texture) => {
    const off = texture.userData.approximate as number | undefined;
    // A points scene draws its played frames packed, exports included (`points/frames.ts`): its floats are never written.
    if (off === undefined || off < finest || texture.userData.keepPacked) return;
    floatsOf(texture);
    delete texture.userData.approximate;
    delete texture.userData.packed;
    delete texture.userData.whole;
    delete texture.userData.stagedAs;
    texture.needsUpdate = true;
    changed(texture);
  });
}

/**
 * Before WebGL draws `root`: the floats of every packed texture it will upload whole (one whose packing did not
 * reach its card copy, `userData.whole`) written first, since those are what three uploads.
 */
export function floatsBeforeUpload(root: Object3D): void {
  texturesUnder(root, (texture) => {
    if (!texture.userData.whole) return;
    floatsOf(texture);
    delete texture.userData.whole;
  });
}

/** Lazy frame views follow the current slot textures; accessing one does not materialize its neighbours. */
export function floatViews(textures: readonly Texture[]): readonly Float32Array[] {
  const views: Float32Array[] = [];
  for (let slot = 0; slot < textures.length; slot += 1) Object.defineProperty(views, slot, {
    enumerable: true,
    get() {
      const texture = textures[slot];
      floatsOf(texture);
      return (texture.image as { data: Float32Array }).data;
    },
  });
  return views;
}
