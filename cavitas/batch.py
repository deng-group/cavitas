"""Cavity detection across a directory of structures, as one table.

Screening many frameworks and preparing one well are different jobs that share
the same machinery. This is the first of them: point it at a folder, name a
guest, and get a row per file saying which cavities were found, how large each
is, and which of them are large enough to hold the guest.

One unreadable CIF in a directory of hundreds must not end the run, so a failure
is a row carrying its error rather than an exception. A run that stopped halfway
would be worse than useless — the files it did read would have to be read again
to find out which they were.
"""

from __future__ import annotations

import csv
from dataclasses import dataclass
from io import StringIO
from pathlib import Path
from typing import Iterable, Iterator

from .bonding import Bonding, resolve_bonding
from .cavity.analysis import CavitySearchSettings
from .radii import guest_probe_radius

#: The columns of the table, in the order they are written.
COLUMNS = ("file", "status", "cavities", "labels", "free_radii", "admits", "hydrogen", "error")


@dataclass(frozen=True, slots=True)
class BatchCavity:
    label: str
    free_radius: float
    admits: bool | None
    """Whether the guest fits, or None when no guest was named to fit."""


@dataclass(frozen=True, slots=True)
class BatchRow:
    """One structure's line of the table, whether or not it could be read."""

    file: str
    cavities: tuple[BatchCavity, ...] = ()
    hydrogen: str = ""
    error: str = ""

    @property
    def status(self) -> str:
        return "failed" if self.error else "ok"

    def as_columns(self) -> dict[str, str]:
        """This row as the strings the table is written from."""
        return {
            "file": self.file,
            "status": self.status,
            "cavities": str(len(self.cavities)),
            "labels": " ".join(cavity.label for cavity in self.cavities),
            "free_radii": " ".join(f"{cavity.free_radius:.3f}" for cavity in self.cavities),
            "admits": " ".join(
                "-" if cavity.admits is None else ("yes" if cavity.admits else "no")
                for cavity in self.cavities
            ),
            "hydrogen": self.hydrogen,
            "error": self.error,
        }


def scan_directory(
    directory: str | Path,
    *,
    guest: str | None = None,
    settings: CavitySearchSettings | None = None,
    bonding: Bonding | str | None = None,
    pattern: str = "*.cif",
    recursive: bool = False,
) -> tuple[BatchRow, ...]:
    """Run one cavity search over every structure in a directory.

    ``guest`` decides the ``admits`` column, by comparing each free radius with
    half the guest's kinetic diameter. It does not narrow the search: every
    cavity found is reported, and the column says which of them would take the
    molecule. Narrow the search instead by naming the guest in ``settings``.

    Files are taken in sorted order so two runs over the same folder produce the
    same table.
    """
    probe = guest_probe_radius(guest) if guest else None
    if settings is not None and bonding is not None:
        explicit = resolve_bonding(bonding)
        if settings.bonding.sha256 != explicit.sha256:
            raise ValueError(
                "scan_directory bonding disagrees with settings: "
                f"settings {settings.bonding.sha256}, argument {explicit.sha256}"
            )
    search = settings or CavitySearchSettings(top_k=None, bonding=resolve_bonding(bonding))
    return tuple(_row(path, search, probe) for path in _structure_files(directory, pattern, recursive))


def _structure_files(directory: str | Path, pattern: str, recursive: bool) -> Iterator[Path]:
    root = Path(directory)
    if not root.is_dir():
        raise NotADirectoryError(f"{root} is not a directory")
    return iter(sorted(root.rglob(pattern) if recursive else root.glob(pattern)))


def _row(path: Path, settings: CavitySearchSettings, probe: float | None) -> BatchRow:
    """One file, read and searched, with any failure kept as text rather than raised."""
    from pymatgen.core import Structure

    from .hydrogen import check_hydrogen_positions

    try:
        structure = Structure.from_file(path)
        # Reported rather than warned: a folder of riding-model files would
        # otherwise emit one warning per structure into the middle of a table.
        report = check_hydrogen_positions(structure, warn=False)
        analysis = settings.find(structure)
    except Exception as failure:  # noqa: BLE001 - one bad file must not end the run
        return BatchRow(file=path.name, error=f"{type(failure).__name__}: {failure}")
    cavities = tuple(
        BatchCavity(
            label=cavity.label,
            free_radius=float(cavity.free_radius),
            admits=None if probe is None else bool(cavity.free_radius >= probe),
        )
        for cavity in analysis.cavities
    )
    hydrogen = " ".join(group.kind for group in report.riding)
    return BatchRow(file=path.name, cavities=cavities, hydrogen=hydrogen)


def format_table(rows: Iterable[BatchRow]) -> str:
    """The rows as CSV, one line per structure, header first."""
    buffer = StringIO()
    writer = csv.DictWriter(buffer, fieldnames=COLUMNS, lineterminator="\n")
    writer.writeheader()
    for row in rows:
        writer.writerow(row.as_columns())
    return buffer.getvalue()
