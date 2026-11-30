import { Color, DataTexture, FloatType, NearestFilter, RGBAFormat } from "three";
import { blockFloats, type Block } from "../document/codec";
import { ROW_WIDTH } from "./gl/instances";

/**
 * A vector at every site, drawn as an arrow from its atom (a force, a velocity, a displacement, a normal mode), as Python wrote it: `values` is a block of `frames x sites x 3` floats, in the scene's units per the vector's own unit; one frame holds for the whole run.
 *
 * `scale` is ångström of arrow per unit of vector, absent for an arrow of 1.5 Å at the 95th percentile of the vectors' lengths; `radius` the shaft's radius in ångström; `color` one colour for every arrow (amber unless given, a colour no element is drawn in); `head` the share of an arrow's length its head takes.
 */
export interface VectorsDocument {
  values: Block;
  /** Where each arrow stands, Cartesian ångström in the cell's frame, when the arrows are not at the atoms: `n x 3`, one an arrow. */
  origins?: Block;
  label?: string;
  unit?: string;
  scale?: number;
  radius?: number;
  color?: string;
  head?: number;
}

/** Texels a site takes in the vector texture: the vector in scene units and the shaft's radius, then the colour and the head's share. */
export const VECTOR_TEXELS = 2;
/** Texels a free arrow takes in its own rows: where it stands and the shaft's radius, the vector in scene units and the head's share, the colour. */
export const FREE_ARROW_TEXELS = 3;

/** How many arrows stand at points of their own, 0 when the arrows are at the atoms. */
export const freeArrows = (vectors: VectorsDocument): number => (vectors.origins ? blockFloats(vectors.origins).length / 3 : 0);

/** The rows of arrows that stand at points of their own, for one frame (FREE_ARROW_TEXELS a row). */
export function freeArrowTexture(vectors: VectorsDocument, frame = 0): DataTexture {
  const origins = blockFloats(vectors.origins!);
  const values = blockFloats(vectors.values);
  const count = origins.length / 3;
  const frames = Math.max(1, Math.floor(values.length / (3 * count)));
  const at = Math.min(Math.max(0, frame), frames - 1) * count * 3;
  const scale = vectors.scale ?? autoScale(values, count, at);
  const radius = vectors.radius ?? 0.07;
  const head = vectors.head ?? 0.3;
  const { r, g, b } = new Color(vectors.color ?? "#f59f00");
  const rows = Math.max(1, Math.ceil((count * FREE_ARROW_TEXELS) / ROW_WIDTH));
  const data = new Float32Array(ROW_WIDTH * rows * 4);
  for (let arrow = 0; arrow < count; arrow++) {
    const out = arrow * FREE_ARROW_TEXELS * 4;
    data[out] = origins[3 * arrow]; data[out + 1] = origins[3 * arrow + 1]; data[out + 2] = origins[3 * arrow + 2]; data[out + 3] = radius;
    data[out + 4] = values[at + 3 * arrow] * scale; data[out + 5] = values[at + 3 * arrow + 1] * scale; data[out + 6] = values[at + 3 * arrow + 2] * scale; data[out + 7] = head;
    data[out + 8] = r; data[out + 9] = g; data[out + 10] = b; data[out + 11] = 1;
  }
  const texture = new DataTexture(data, ROW_WIDTH, rows, RGBAFormat, FloatType);
  texture.minFilter = NearestFilter;
  texture.magFilter = NearestFilter;
  texture.needsUpdate = true;
  return texture;
}

/** The arrows' texture for one frame: per site, the vector already scaled to ångström with the shaft's radius, then the colour and the head's share. */
export function vectorTexture(vectors: VectorsDocument, sites: number, frame = 0): DataTexture {
  const values = blockFloats(vectors.values);
  const frames = Math.max(1, Math.floor(values.length / (3 * sites)));
  const at = Math.min(Math.max(0, frame), frames - 1) * sites * 3;
  const scale = vectors.scale ?? autoScale(values, sites, at);
  const radius = vectors.radius ?? 0.07;
  const head = vectors.head ?? 0.3;
  // In three's working space, linear, as every atom's colour is.
  const { r, g, b } = new Color(vectors.color ?? "#f59f00");
  const rows = Math.max(1, Math.ceil((sites * VECTOR_TEXELS) / ROW_WIDTH));
  const data = new Float32Array(ROW_WIDTH * rows * 4);
  for (let site = 0; site < sites; site++) {
    const out = site * VECTOR_TEXELS * 4;
    data[out] = values[at + 3 * site] * scale;
    data[out + 1] = values[at + 3 * site + 1] * scale;
    data[out + 2] = values[at + 3 * site + 2] * scale;
    data[out + 3] = radius;
    data[out + 4] = r;
    data[out + 5] = g;
    data[out + 6] = b;
    data[out + 7] = head;
  }
  const texture = new DataTexture(data, ROW_WIDTH, rows, RGBAFormat, FloatType);
  texture.minFilter = NearestFilter;
  texture.magFilter = NearestFilter;
  texture.needsUpdate = true;
  return texture;
}

/** The scale that draws the 95th percentile of one frame's vector lengths as 1.5 Å, from a sample of at most 65,536 sites. */
function autoScale(values: ArrayLike<number>, sites: number, at: number): number {
  const stride = Math.max(1, Math.floor(sites / 65_536));
  const lengths: number[] = [];
  for (let site = 0; site < sites; site += stride) {
    const x = values[at + 3 * site], y = values[at + 3 * site + 1], z = values[at + 3 * site + 2];
    lengths.push(Math.hypot(x, y, z));
  }
  lengths.sort((a, b) => a - b);
  const typical = lengths[Math.floor(0.95 * (lengths.length - 1))] ?? 0;
  return typical > 0 ? 1.5 / typical : 1;
}
