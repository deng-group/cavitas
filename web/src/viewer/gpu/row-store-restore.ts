/**
 * A rows texture's page copy rebuilt from what the shared row store holds on the card (`gpu/row-store.ts`), for a
 * reader that needs the rows on the page again after they were let go (`spec/rendering/md60.md`, 2026-11-29): WebGL
 * drawing a fallback or an export, or a layer that owns atom style. Each store row's texels are decoded word for word
 * (`decodeTexel`) into its original row's place, so the copy equals the one let go bit for bit.
 */
import { ATOM_TEXELS, BOND_TEXELS } from "../gl/instances";
import { decodeTexel, type EncodedRows } from "./row-store-encode";

/**
 * The original texels of `encoded`'s rows from `words`, its buffer read back, into an array of `length` floats (the
 * texture's own size; rows past the last are zero, as they were).
 */
export function rowsFromStore(encoded: EncodedRows, words: Uint32Array, length: number): Float32Array {
  const texels = encoded.kind === "atoms" ? ATOM_TEXELS : BOND_TEXELS;
  const out = new Uint32Array(length);
  const read = { ...encoded, words };
  for (let row = 0; row < encoded.count; row += 1) {
    const original = encoded.order[row];
    for (let t = 0; t < texels; t += 1) decodeTexel(read, row, t, out, (original * texels + t) * 4);
  }
  return new Float32Array(out.buffer);
}
