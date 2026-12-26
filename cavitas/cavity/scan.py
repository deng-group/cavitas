"""What the symmetry tolerance does to the labels, measured rather than assumed.

A cavity label's letter is the symmetry family the search put the cavity in, and
which cavities count as one family is decided by ``label_symprec`` -- a tolerance in
angstroms handed to the space-group determination. That tolerance is not a detail:
the same eight cavities of the same framework group into two families at one value
and eight at another, and a corpus labelled at the wrong one carries labels that
look like symmetry classes and are really a ranking by size.

**Nothing warns you.** The labels come back well-formed either way, and a reader
comparing them across frames has no way to tell which of the two they are holding.
So this measures the whole ladder: one search per structure, then the grouping
recomputed at every tolerance, with the space group and the family sizes each one
gives. The tolerance a material wants is the one its answer stops changing at, and
that is a question about the material rather than something a package can know in
advance.

The scan is cheap because the tolerance changes nothing about the search. Cavities
are found once -- which is the second a structure costs -- and only the grouping is
redone, which is milliseconds. Reading it the other way round, one full search per
tolerance, would cost eight times as much and produce the same table.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable, Iterable

from .analysis import CavitySearchSettings
from .detection import _included_sites, group_cavities_by_symmetry, labels_for_families
from .engine.stopping import checkpoint

#: The ladder scanned by default: a geometric run of tolerances in angstroms, wide
#: enough to hold both of the package's own defaults -- ``label_symprec`` at 1e-3 and
#: the 0.01 that :func:`cavitas.group_cavities_by_symmetry`'s callers elsewhere use
#: -- and to reach the sloppy end where a distorted cell is read as symmetric.
TOLERANCES = (1e-4, 3e-4, 1e-3, 3e-3, 1e-2, 3e-2, 1e-1, 3e-1)

#: The rungs a scene carries so its panel can regroup without asking Python again.
#: The scan's ladder with one more step on the loose end, because a cell relaxed
#: with guests in it is often read as P1 until the tolerance is a third of an
#: angstrom and the panel has to be able to get past that, not merely up to it.
PANEL_TOLERANCES = (*TOLERANCES, 1.0)


@dataclass(frozen=True, slots=True)
class ToleranceRow:
    """One structure read at one tolerance."""

    locator: str
    symprec: float
    spacegroup: str
    operations: int
    cavities: int
    families: int
    signature: str
    """Family sizes, largest first, as ``2+6`` or ``1+1+1+1+1+1+1+1``."""

    labels: str
    """The labels this tolerance would write, in the order the search reports them."""

    def __repr__(self) -> str:
        return (f"ToleranceRow({self.locator}, symprec={self.symprec:g}, "
                f"{self.spacegroup}, {self.families} families of "
                f"{self.cavities}, {self.signature})")


def scan_structure(structure: Any, *, locator: str = "",
                   settings: CavitySearchSettings | None = None,
                   tolerances: Iterable[float] = TOLERANCES) -> list[ToleranceRow]:
    """One structure at every tolerance: its space group, families and labels.

    ``settings`` is the search the labels would be written by. Its own
    ``label_symprec`` is ignored here -- the ladder replaces it -- and everything
    else about the search, the guest it is sized to and whether the guests are
    excluded from the framework, is honoured exactly, because a scan of a different
    search than the one somebody runs answers a different question.
    """
    settings = settings or CavitySearchSettings(top_k=None,
                                                auto_exclude_guests=True)
    analysis = settings.find(structure)
    cavities = list(analysis.cavities)
    excluded = _excluded(structure, settings)
    rows = []
    for symprec in tolerances:
        families = group_cavities_by_symmetry(
            structure, cavities, excluded_indices=excluded, symprec=symprec,
            position_tolerance=settings.label_position_tolerance)
        sizes = sorted((len(family) for family in families), reverse=True)
        rows.append(ToleranceRow(
            locator=locator, symprec=float(symprec),
            spacegroup=_spacegroup(structure, excluded, symprec),
            operations=_operations(structure, excluded, symprec),
            cavities=len(cavities), families=len(families),
            signature="+".join(str(size) for size in sizes),
            labels=" ".join(_labels(families, len(cavities)))))
    return rows


def grouping_ladder(structure: Any, cavities: Iterable[Any], *,
                    excluded_indices: Iterable[int] = (),
                    tolerances: Iterable[float] = PANEL_TOLERANCES,
                    position_tolerance: float = 0.1,
                    angle_symprec: float = 5.0) -> list[dict]:
    """Every rung's grouping of cavities already found, and the labels it writes.

    The tolerance changes nothing about the search -- that is the whole finding
    of this module -- so a scene that has paid for its cavities can carry every
    grouping they admit for about five milliseconds a rung, and a reader moving
    a tolerance is then reading a table rather than starting a search. It is the
    same call the scan makes, without the space group and without the repeated
    search the scan does not make either.

    ``cavities`` are the ones already found, in the order they are reported, and
    ``excluded_indices`` are the sites the framework leaves out. Both have to be
    what the search itself used: a grouping computed over a framework that still
    holds its guests is a P1 grouping at every tolerance.
    """
    cavities = list(cavities)
    rungs = []
    for symprec in sorted({float(tolerance) for tolerance in tolerances}):
        checkpoint()
        families = group_cavities_by_symmetry(
            structure, cavities, excluded_indices=excluded_indices,
            symprec=symprec, position_tolerance=position_tolerance,
            angle_symprec=angle_symprec)
        rungs.append({
            "symprec": symprec,
            "families": [[int(index) for index in family] for family in families],
            "labels": labels_for_families(families, len(cavities)),
        })
    return rungs


def scan_tolerances(sources: Iterable[tuple[str, Any]], *,
         settings: CavitySearchSettings | None = None,
         tolerances: Iterable[float] = TOLERANCES,
         progress: Callable[[str], None] | None = None) -> list[ToleranceRow]:
    """Every structure at every tolerance, as one flat table.

    ``sources`` is ``(locator, structure)`` pairs, so whoever holds the corpus
    decides what a structure is called and this never opens a file. ``progress`` is
    called with each locator as it finishes: a search is about a second, and a scan
    of a hundred structures is a minute somebody is waiting through.
    """
    rows = []
    for locator, structure in sources:
        rows += scan_structure(structure, locator=locator, settings=settings,
                               tolerances=tolerances)
        if progress is not None:
            progress(locator)
    return rows


def stable_from(rows: Iterable[ToleranceRow]) -> dict:
    """``locator -> the smallest tolerance whose answer holds to the top of the ladder``.

    Read downwards from the loosest tolerance while the family signature is still the
    one the loosest gives. That plateau is what a material's own tolerance looks
    like, and its lower edge is the smallest value that reaches it. A structure whose
    signature changes at every step has no plateau and reports the loosest tolerance
    scanned, which is the truthful answer: nothing below it was stable.
    """
    held: dict = {}
    for row in rows:
        held.setdefault(row.locator, []).append(row)
    out = {}
    for locator, found in held.items():
        ladder = sorted(found, key=lambda row: row.symprec)
        settled = ladder[-1].signature
        edge = ladder[-1].symprec
        for row in reversed(ladder):
            if row.signature != settled:
                break
            edge = row.symprec
        out[locator] = edge
    return out


def _excluded(structure: Any, settings: CavitySearchSettings) -> tuple:
    """The sites the framework leaves out, as the search itself would leave them.

    The guests have to go the same way twice. A grouping computed over a framework
    that still holds its guests is a grouping of a P1 cell whatever the tolerance,
    and the scan would report the search's own labels disagreeing with itself.
    """
    from ..topology import find_guest_molecules

    excluded = tuple(dict.fromkeys(int(index)
                                   for index in settings.excluded_indices))
    if not settings.auto_exclude_guests:
        return excluded
    detected = tuple(index for molecule in find_guest_molecules(
        structure, bonding=settings.bonding, bonds=settings.bonds) for index in molecule)
    return tuple(dict.fromkeys((*excluded, *detected)))


def _framework(structure: Any, excluded: tuple):
    from pymatgen.core import Structure

    included, _fractional, _radii = _included_sites(structure, excluded)
    return Structure(structure.lattice,
                     [structure[index].species for index in included],
                     [structure[index].frac_coords for index in included])


def _analyzer(structure: Any, excluded: tuple, symprec: float):
    from pymatgen.symmetry.analyzer import SpacegroupAnalyzer

    return SpacegroupAnalyzer(_framework(structure, excluded), symprec=symprec)


def _spacegroup(structure: Any, excluded: tuple, symprec: float) -> str:
    return str(_analyzer(structure, excluded, symprec).get_space_group_symbol())


def _operations(structure: Any, excluded: tuple, symprec: float) -> int:
    return len(_analyzer(structure, excluded, symprec).get_symmetry_operations())


def _labels(families: list, count: int) -> list:
    """The labels these families would produce, in cavity order."""
    return labels_for_families(families, count)
