import { DataTexture, FloatType, NearestFilter, RGBAFormat } from "three";

export type Presence = Uint8Array | null | undefined;
const ROW = 2048;

export function texture(sites: number): DataTexture {
  const [width, height] = shapeOf(sites);
  const made = new DataTexture(new Float32Array(width * height * 4), width, height, RGBAFormat, FloatType);
  // Nearest, and never anything else: a site's position is fetched by exact
  // index, and an interpolated one would be a blend of two unrelated atoms.
  made.magFilter = NearestFilter;
  made.minFilter = NearestFilter;
  made.generateMipmaps = false;
  made.needsUpdate = true;
  return made;
}

/** The width and height of a texture holding `sites` texels. */
export function shapeOf(sites: number): [number, number] {
  const width = Math.min(ROW, Math.max(1, sites));
  return [width, Math.ceil(sites / width)];
}

/** A texture's buffer at full size for `sites`, replacing the one texel it was made with. */
export function grow(texture: DataTexture, sites: number): Float32Array {
  const [width, height] = shapeOf(sites);
  if (texture.image.width !== width || texture.image.height !== height || (texture.image.data as Float32Array).length < width * height * 4) {
    texture.image = { data: new Float32Array(width * height * 4), width, height };
    texture.dispose();
  }
  return texture.image.data as Float32Array;
}

/**
 * Copy `sites` xyz triples into an RGBA texture's buffer, with their presence.
 *
 * An absent site keeps whatever coordinates it was given rather than being
 * moved to the origin: the atom is not drawn at all while its presence is
 * zero, and part way through an arrival it has to be *somewhere* — which is
 * where the frame that does hold it puts it, not at the middle of the cell.
 */
export function write(
  into: DataTexture,
  sites: number,
  source: ArrayLike<number>,
  offset: number,
  present: Presence,
): void {
  const data = grow(into, sites);
  for (let site = 0; site < sites; site += 1) {
    const at = site * 4;
    const from = offset + site * 3;
    data[at] = source[from];
    data[at + 1] = source[from + 1];
    data[at + 2] = source[from + 2];
    data[at + 3] = present ? (present[site] ? 1 : 0) : 1;
  }
  into.needsUpdate = true;
}
