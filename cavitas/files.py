"""One call from a file on disk to the scene that file describes.

Reading a structure, finding the cavities in it and drawing the result is three
calls with a fixed relationship between them. The cavities have to be measured
on the same structure the viewer is handed, sized to the guest the question is
about, and measured with the molecules the file arrived with left out of the
search but kept in the picture. Nothing about that relationship changes from one
file to the next, so a notebook that writes it out by hand writes the same three
helper functions in every notebook, and every copy is somewhere for it to be got
wrong: a search sized to nothing, or run on a structure the viewer never saw.

:func:`load_structure` returns the same reading without a viewer, and returns the
structure, its cavities and its guest sites together as one
:class:`LoadedStructure`, because those three are only meaningful about each
other.

The defaults here are the ones a file-on-disk question wants, and they are not
all the defaults of the calls underneath. Every cavity is reported rather than
the largest three, because a shortcut that silently truncates is a shortcut that
misleads; the molecules already in the pores are left out of the search, because
a file that arrived occupied is being asked about its host; and the file is read
unchanged, without reduction to a primitive cell, because the answer is about the
structure as it was written. When every finite molecule is the same species and
that species has a tabulated kinetic diameter, its identity sizes the search.
Mixed or unknown guests leave the search unsized rather than guessing.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any

from pymatgen.core import Structure

from .cavity.analysis import CavityAnalysis, analyze_cavities
from .bonding import Bonding
from .guest.identity import infer_probe_guest
from .topology import find_guest_molecules

__all__ = ["LoadedStructure", "load_structure"]


@dataclass(frozen=True, slots=True, repr=False)
class LoadedStructure:
    """A structure read from a file, with what was found in it.

    The reading is kept whole because each part is only meaningful about the
    others: an analysis describes one structure and refuses to be read against
    another, and the guest sites are indices into that same structure. A caller
    composes this record with :class:`cavitas.View` when it wants a scene.
    """

    path: Path
    """Where the structure was read from."""

    structure: Structure
    """The file's contents, exactly as they were written."""

    analysis: CavityAnalysis | None
    """The cavities, or ``None`` when the file was read without a search."""

    guest_indices: tuple[int, ...]
    """The sites of every finite molecule the file arrived with."""

    def __repr__(self) -> str:
        cavities = "no search" if self.analysis is None else f"{len(self.analysis)} cavities"
        return (
            f"LoadedStructure({self.path.name!r}, {len(self.structure)} sites, "
            f"{cavities}, {len(self.guest_indices)} guest sites)"
        )


def load_structure(
    path: str | Path,
    *,
    guest: str | None = None,
    cavities: bool | None = None,
    top_k: int | None = None,
    auto_exclude_guests: bool = True,
    primitive: bool = False,
    bonding: Bonding | str | None = None,
    bonds: Any = None,
    **search: Any,
) -> LoadedStructure:
    """Read one structure file and describe what is in it.

    Naming a ``guest`` sizes the search to it, so the result means "cavities that
    admit CO2" rather than "clearance maxima above an arbitrary floor". Without
    one, one detected molecular species with a known kinetic diameter supplies
    it automatically; mixed, unknown, or absent guests leave the search unsized.
    ``cavities=False`` skips the search altogether, for a file that is only
    being looked at, and a protein or a nucleic acid is searched only with
    ``cavities=True``.

    Any other keyword is :func:`cavitas.analyze_cavities`'s — ``min_radius``,
    ``plane``, ``backend`` and the rest — and is passed to it unchanged.
    """
    path = Path(path)
    structure = _read_structure(path, primitive)
    molecules = find_guest_molecules(structure, bonding=bonding, bonds=bonds)
    guest_indices = tuple(
        index
        for molecule in molecules
        for index in molecule
    )
    if guest is None:
        guest = infer_probe_guest(structure, molecules=molecules)
    if cavities is None:
        cavities = getattr(structure, "residues", None) is None
    analysis = (
        analyze_cavities(
            structure,
            guest=guest,
            top_k=top_k,
            auto_exclude_guests=auto_exclude_guests,
            bonding=bonding,
            bonds=bonds,
            **search,
        )
        if cavities
        else None
    )
    return LoadedStructure(path=path, structure=structure, analysis=analysis, guest_indices=guest_indices)


def _read_structure(path: Path, primitive: bool) -> Structure:
    """A structure file's first frame, read the fastest way that reads it.

    A protein or a nucleic acid with its chains and residues (:mod:`cavitas.residues`); then the compiled readers, held as arrays (extended XYZ, XDATCAR, LAMMPS and XTC, `cavitas_native`); then
    pymatgen; then ASE for what pymatgen does not read, a plain ``Atoms`` held as arrays too
    (``studio/trajectory.py``). ``primitive`` is pymatgen's to reduce, so it takes pymatgen's path.
    """
    from .residues import read_biomolecule
    from .studio.readers import _native_io, _native_structure

    biomolecule = None if primitive else read_biomolecule(path)
    if biomolecule is not None:
        return biomolecule[0]
    native = None if primitive else _native_io()
    if native is not None:
        try:
            return _native_structure(native, path)
        except ValueError:
            pass
    try:
        return Structure.from_file(path, primitive=primitive)
    except ValueError as unread:
        if "Unrecognized extension" not in str(unread):
            raise
    from ase.io import read
    from pymatgen.io.ase import AseAtomsAdaptor

    from .studio.trajectory import _plain_atoms

    atoms = read(path)
    structure = _plain_atoms(atoms) or AseAtomsAdaptor.get_structure(atoms)
    return structure.get_primitive_structure() if primitive else structure
