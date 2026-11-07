"""Molecular structure files, written through ASE.

A model file keeps the picture; this keeps the chemistry. ASE already reads and
writes the formats a structure has to travel in — XYZ, extended XYZ, CIF, PDB,
POSCAR, and the rest of its table — so the viewer hands ASE an ``Atoms`` and
lets the extension choose the writer. What is written is the structure the panel
currently has: one cell, every guest at the pose it stands at, with the lattice
and periodicity attached, because the repeats on screen are the same atoms drawn
again rather than a larger structure.

Nothing is invented on the way out. Guests are not marked with ASE tags, and no
tag the caller's own structure never carried is added, so a file written here
holds the structure and nothing about how it happened to be drawn.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

#: Pages are displayed from memory; a saved one is a dead copy of a live thing.
#: ASE would happily write ``.html`` as X3DOM, which is why it is refused here.
BLOCKED_SUFFIXES = frozenset({".html", ".htm"})
DEFAULT_STRUCTURE_SUFFIX = ".cif"

#: Named in the error a bad extension raises. ASE writes far more than these;
#: these are the ones a structure from this package usually leaves in.
COMMON_SUFFIXES = (".cif", ".xyz", ".extxyz", ".pdb", ".vasp", ".xsf", ".traj", ".json")


def structure_atoms(structure: Any) -> Any:
    """The structure as an ``ase.Atoms``, whichever library it arrived from."""
    from ase import Atoms

    if isinstance(structure, Atoms):
        return structure.copy()
    from .structures import to_ase

    return to_ase(structure)


def structure_format(path: Path) -> str:
    """The ASE format that writes this path, raising a helpful error if none does."""
    from ase.io.formats import UnknownFileTypeError, filetype, ioformats

    suffix = path.suffix.lower()
    if suffix in BLOCKED_SUFFIXES:
        raise ValueError("HTML is displayed rather than saved; export a structure or a model instead")
    try:
        name = filetype(str(path), read=False)
    except UnknownFileTypeError:
        name = ""
    # An extension ASE does not know comes back as itself rather than as an
    # error, so the answer is checked against the table before it is trusted:
    # a name that is missing, or that only reads, cannot write this file.
    if name not in ioformats or not ioformats[name].can_write:
        raise ValueError(
            f"ASE cannot write '{suffix or path.name}'. Structure formats include "
            f"{', '.join(COMMON_SUFFIXES)}; see https://ase.gitlab.io/ase/ase/io/io.html for the full table"
        )
    return name


def write_structure(path: Path, structure: Any) -> Path:
    """Write the structure to ``path`` in whichever format its extension names."""
    from ase.io import write

    write(str(path), structure_atoms(structure), format=structure_format(path))
    return path
