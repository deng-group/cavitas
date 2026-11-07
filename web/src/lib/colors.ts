/**
 * The colour every element is drawn in, and that there is only one of it.
 *
 * **This is Jmol's published palette, and the reason it is transcribed here is
 * that it used to be borrowed.** `elementColor` read
 * `window.$3Dmol.elementColors.Jmol` at run time, so the whole scene's colour
 * came from a library the viewer is no longer built on — and an element outside
 * that table came out a flat grey with nothing saying so. Python meanwhile read
 * ASE's `jmol_colors`, which is a second transcription of the same palette by a
 * different project, with a third partial override table in `viewer/export.py`
 * beside it. Three copies, no test holding any two of them together.
 *
 * They were checked before this file was written: **all 109 entries agree, byte
 * for byte, between 3Dmol 2.5.2 and ASE.** So this is a consolidation and not a
 * change — no figure made before it comes out a different colour.
 *
 * `cavitas/data/jmol-colors.json` carries the same numbers for Python, and
 * `tests/test_element_colors.py` holds the two files to each other. Neither can
 * be edited alone, which is the point: a palette that drifts between the
 * picture and the file written from it is a palette that lies about the figure.
 *
 * One entry departs from Jmol on purpose: hydrogen is cool white `0xe6eef7`
 * rather than white, because a white atom vanishes on the white background.
 *
 * The colours are packed 24-bit integers rather than CSS strings because that
 * is what a shader wants and what a hex string costs to parse per atom per
 * frame. `elementColor` spells one as `#rrggbb` for the places that want that.
 */

/** Jmol's palette, by element, as packed `0xrrggbb`. Laid out by periodic row. */
export const ELEMENT_COLORS: Record<string, number> = {
  H: 0xe6eef7,
  He: 0xd9ffff,
  Li: 0xcc80ff, Be: 0xc2ff00, B: 0xffb5b5, C: 0x909090, N: 0x3050f8, O: 0xff0d0d, F: 0x90e050, Ne: 0xb3e3f5,
  Na: 0xab5cf2, Mg: 0x8aff00, Al: 0xbfa6a6, Si: 0xf0c8a0, P: 0xff8000, S: 0xffff30, Cl: 0x1ff01f, Ar: 0x80d1e3,
  K: 0x8f40d4, Ca: 0x3dff00, Sc: 0xe6e6e6, Ti: 0xbfc2c7, V: 0xa6a6ab, Cr: 0x8a99c7, Mn: 0x9c7ac7, Fe: 0xe06633, Co: 0xf090a0, Ni: 0x50d050,
  Cu: 0xc88033, Zn: 0x7d80b0, Ga: 0xc28f8f, Ge: 0x668f8f, As: 0xbd80e3, Se: 0xffa100, Br: 0xa62929, Kr: 0x5cb8d1,
  Rb: 0x702eb0, Sr: 0x00ff00, Y: 0x94ffff, Zr: 0x94e0e0, Nb: 0x73c2c9, Mo: 0x54b5b5, Tc: 0x3b9e9e, Ru: 0x248f8f, Rh: 0x0a7d8c, Pd: 0x006985,
  Ag: 0xc0c0c0, Cd: 0xffd98f, In: 0xa67573, Sn: 0x668080, Sb: 0x9e63b5, Te: 0xd47a00, I: 0x940094, Xe: 0x429eb0,
  Cs: 0x57178f, Ba: 0x00c900, La: 0x70d4ff, Ce: 0xffffc7, Pr: 0xd9ffc7, Nd: 0xc7ffc7, Pm: 0xa3ffc7, Sm: 0x8fffc7, Eu: 0x61ffc7, Gd: 0x45ffc7,
  Tb: 0x30ffc7, Dy: 0x1fffc7, Ho: 0x00ff9c, Er: 0x00e675, Tm: 0x00d452, Yb: 0x00bf38, Lu: 0x00ab24, Hf: 0x4dc2ff, Ta: 0x4da6ff, W: 0x2194d6,
  Re: 0x267dab, Os: 0x266696, Ir: 0x175487, Pt: 0xd0d0e0, Au: 0xffd123, Hg: 0xb8b8d0, Tl: 0xa6544d, Pb: 0x575961, Bi: 0x9e4fb5, Po: 0xab5c00,
  At: 0x754f45, Rn: 0x428296,
  Fr: 0x420066, Ra: 0x007d00, Ac: 0x70abfa, Th: 0x00baff, Pa: 0x00a1ff, U: 0x008fff, Np: 0x0080ff, Pu: 0x006bff, Am: 0x545cf2, Cm: 0x785ce3,
  Bk: 0x8a4fe3, Cf: 0xa136d4, Es: 0xb31fd4, Fm: 0xb31fba, Md: 0xb30da6, No: 0xbd0d87, Lr: 0xc70066, Rf: 0xcc0059, Db: 0xd1004f, Sg: 0xd90045,
  Bh: 0xe00038, Hs: 0xe6002e, Mt: 0xeb0026,
};

/**
 * What an element the palette has no entry for is drawn in.
 *
 * Jmol stops at meitnerium, and everything past it is a handful of atoms that
 * existed for milliseconds in an accelerator — so nothing that appears in a
 * crystal structure is missing. A structure carrying one is still drawn, in the
 * same grey 3Dmol used, rather than refused: the scene is a picture and a
 * missing colour is not a reason to refuse to draw one.
 */
export const UNTABULATED_COLOR = 0x909090;

/**
 * One element's colour as a packed integer, however its symbol is capitalised.
 *
 * The table is keyed the way the periodic table writes a symbol, and the lookup
 * normalises to that — so `FE`, `fe` and `Fe` are one element. 3Dmol's own
 * lookup was exact-case and it carried ninety-five uppercase duplicate entries
 * to cover for it; normalising here is the same answer for half the table.
 */
export function elementColorValue(symbol: string, saturation = 1): number {
  const name = symbol.charAt(0).toUpperCase() + symbol.slice(1).toLowerCase();
  const value = ELEMENT_COLORS[name] ?? UNTABULATED_COLOR;
  return saturation >= 1 ? value : mutedValue(value, saturation);
}

/**
 * The palette filter, applied to a packed colour rather than to a hex string.
 *
 * The scene hands the card three floats per instance, so going through
 * `#rrggbb` and back for every atom of every cell would be a string allocation
 * per atom per rebuild to arrive at arithmetic this simple. It is the same
 * arithmetic `muted` does and is checked against it.
 */
function mutedValue(value: number, strength: number): number {
  const levels = [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  // Rec. 709 luma, the same weights and the same unrounded intermediate `muted`
  // uses, so the two agree to the byte for every entry in the table.
  const grey = 0.2126 * levels[0] + 0.7152 * levels[1] + 0.0722 * levels[2];
  const filtered = levels.map((level) =>
    Math.max(0, Math.min(255, Math.round(grey + strength * (level - grey)))),
  );
  return (filtered[0] << 16) | (filtered[1] << 8) | filtered[2];
}

/** One element's colour as `#rrggbb`, which is what CSS and the panel want. */
export function elementHex(symbol: string): string {
  return `#${elementColorValue(symbol).toString(16).padStart(6, "0")}`;
}
