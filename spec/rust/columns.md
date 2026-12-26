# Columns and identity

## Demand

- "Identity is a digest of raw input bytes, never of parsed values" *(user's standing rule)*. A stored key survives
  its reader being edited.
- A selection made in the page has to come back to Python and to an agent as exactly the atom that was drawn
  *(user, 2026-10-21: "we also serves for human agent communication on material structures")*.

## Behaviour

**Columns** (`rust/cavitas-core/src/lib.rs`):
- `Cell`: lattice rows `a b c` in Å, origin in Å, periodic per axis.
- `Sites`: `symbols` (each element once), `species: u16` indexing it, `cartesian: f64` ×3 row-major, in the source
  file's own order. Site index `i` always means the file's `i`-th site.
- `Residues`, on `Sites` where the file is a protein's or a nucleic acid's: a row a residue (chain, name, number,
  insertion code, `HETATM`), each site's residue, atom name, alternate location and B factor as `f32`, and the first and
  last residue of each recorded helix and strand. Names are listed once and indexed.
- `Bonds`: `first, second: u32`; `image: i32` ×3, the lattice translation of `second`'s copy relative to `first`; and
  `order: u8`.
- `FrameSource`: any frame, or any sites of a frame, read without reading the others. Each frame's energy, forces and
  stress where the file has them.
- Scientific values are f64. f32 or 16-bit appear only in display data, under `rendering/full-view.md`.

**Run identity** (`RunId`):
- `sha256("cavitas-run/1\n" + one line per input file, in order: "<sha256 of the file's bytes> <byte length>\n")`, in
  lowercase hex.
- Input files are the trajectory and, when separate, the structure or topology file it is read with.
- An array handed over from Python is hashed as its bytes, after a header line `"<numpy dtype.str> <shape joined by commas>\n"` (for example `"<f4 64,1107392,3\n"`), C-contiguous
  and little-endian; its length is the header plus the data.
- File names, modification times and parsed values are not part of it.
- A file's digest may be cached under `(path, size, mtime)` so it is computed once. The cache is a shortcut and never
  the identity.

**Selection identity** (`Selection`):
- `(run, frame, site, image)`. The drawn position is the frame's stored cartesian of `site` plus `image` · lattice.
- It is what the page sends back, what Python's `selection` returns, what the agent channel speaks and what checks
  cite as evidence.

## Never

- A digest of parsed coordinates, settings or a policy version in an identity.
- Site numbering that depends on drawing order, tiles or culling.

## Where it lives

`rust/cavitas-core`; `cavitas/native.py`; `cavitas/identity.py` (`RunId`, `Selection`, `Refused`,
the core's since 2026-11-03, `../library/components.md`); the page's selection state (`web/src/state/selection.ts`).

## Checks

- The same file under two names gets the same `RunId`.
- One changed byte gives a new `RunId`.
- A selection round-trips page → Python → page to the same atom.
