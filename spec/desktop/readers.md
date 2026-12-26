# Native desktop readers

## Demand and behaviour

CIF with symmetry, POSCAR/CONTCAR, XYZ, PDB, extxyz, LAMMPS data/dump,
XDATCAR, XTC and ASE's binary trajectory (`.traj`, user 2026-11-06: "Add traj
support") enter the existing column schema without Python. A `.traj` is read
in place: its per-frame JSON records once, a frame's positions when asked for;
its cell is kept per frame, its atomic numbers must not change, and each
frame's calculator energy, forces and stress are its properties. Scientific
coordinates remain f64; near-right cell angles are retained (only an exact
90° angle takes the orthorhombic shortcut); the rendering pack alone rounds to f32. Persistent
file IDs map later frames into the first frame's order, with duplicate,
missing or changed IDs refused by name. Cell metadata remains frame-specific.

Missing readers copy the MIT megane routines at the pinned revision in
rust/THIRD-PARTY.md. CIF keeps pymatgen's cell orientation and expanded species
order. Explicit symmetry operations take priority; a CIF naming only a space
group uses the corresponding frozen pymatgen symmetry table, with attribution.
Unknown groups are refused with advice to include explicit symmetry operations.
PDBx/mmCIF is read by the copied lexer, which indexes its model spans; a frame
read parses only that model's rows. File-provided atom IDs are retained. A
protein's or a nucleic acid's chains and residues are kept beside its sites, from
PDB and mmCIF alike ([Bio](../figure/bio.md)).

The input is mapped and scanned for frame offsets; it never collects all frame
coordinates. Fixed-cell trajectories use the kernel's stream format. Changing
cells use indexed frame documents, as described in app.md. XTC receives its
matching topology and both files contribute to RunId. The existing Python
reader contracts and variable-cell refusals remain unchanged.

## Checks

Stored Python/ASE/pymatgen expectations cover positions within 1e-6 Å, cells,
species, IDs and frame count, read in reverse order. XTC's small uncompressed
XDR fixture is also checked through cavitas's existing Python-accessible reader
without MDAnalysis. Native document fixtures cover ALF 3×3×3, a dense triclinic
crystal and a disordered box. New malformed-input checks exercise refusals and
identity. Exact stream-byte samples span three chunks and the auxiliary formats.

## Never and status

Do not infer species from VASP 4 numeric proxies, silently discard identities,
or substitute a guessed symmetry expansion. Reader and native-scene checks pass;
platform window checks remain in the unrun Windows/macOS JOB files.
