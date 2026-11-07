"""The unit of input: the bytes a structure was parsed from, and a name for it.

An export keys its work on the digest of raw input bytes, so the bytes are the
thing that travels -- not a path, which says nothing about content, and not a
parsed object, whose digest changes when the parser does.

That also settles how a corpus reaches the export. cavitas reads structure
files; it does not grow adapters for archive formats. A caller holding
something else -- a database, an ASE trajectory, an AiiDA group -- writes each
frame out in a format named below and hands over the bytes with a locator of
its choosing. The accepted input is documented and anything else is refused by
name, which is cheaper for the operator than an adapter that silently
misreads one dialect.
"""

from __future__ import annotations

from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path
from typing import Any, Iterator

#: File suffix to the pymatgen format name that reads it. A name not in here
#: is refused rather than guessed.
FORMATS = {
    ".cif": "cif",
    ".vasp": "poscar",
    ".poscar": "poscar",
    ".json": "json",
    ".xsf": "xsf",
    ".cssr": "cssr",
    ".res": "res",
    ".yaml": "yaml",
}

#: Bare names VASP uses instead of a suffix.
BARE_NAMES = {"POSCAR": "poscar", "CONTCAR": "poscar"}


@dataclass(frozen=True, slots=True)
class StructureBytes:
    """One structure as the bytes it came in, with the name to report it under."""

    locator: str
    """What to call this structure in a record. Never part of its identity."""

    content: bytes
    """The bytes a parser is handed. Their digest *is* the identity."""

    format: str
    """The pymatgen format name that reads ``content``."""

    @property
    def content_sha256(self) -> str:
        return sha256(self.content).hexdigest()

    def to_structure(self) -> Any:
        from pymatgen.core import Structure

        return Structure.from_str(self.content.decode("utf-8"), fmt=self.format)

    @classmethod
    def from_path(cls, path: str | Path, *, root: str | Path | None = None) -> "StructureBytes":
        """Read one structure file, naming it relative to ``root`` when given.

        The locator is relative so that two files of the same basename in
        different subdirectories do not collide -- which is the bug a bare
        filename key has.
        """
        path = Path(path)
        locator = str(path.relative_to(root)) if root is not None else str(path)
        return cls(locator=locator, content=path.read_bytes(), format=structure_format(path))


def structure_format(path: str | Path) -> str:
    """The format that reads ``path``, or a refusal naming what is accepted."""
    path = Path(path)
    named = BARE_NAMES.get(path.name) or FORMATS.get(path.suffix.lower())
    if named:
        return named
    accepted = ", ".join(sorted(FORMATS) + sorted(BARE_NAMES))
    raise ValueError(f"cavitas does not read {path.name}; rename it to one of: {accepted}")


def read_directory(
    directory: str | Path,
    *,
    pattern: str = "*.cif",
    recursive: bool = False,
) -> Iterator[StructureBytes]:
    """Every matching structure file under ``directory``, in sorted order.

    ``find -L`` rather than ``Path.rglob``: a corpus directory here is often a
    symlink into other storage, and neither ``glob`` nor ``rglob`` descends
    through one, so a recursive scan would silently find nothing.
    """
    root = Path(directory)
    if not root.is_dir():
        raise NotADirectoryError(f"{root} is not a directory")
    paths = sorted(_walk(root, pattern) if recursive else root.glob(pattern))
    for path in paths:
        yield StructureBytes.from_path(path, root=root)


def _walk(root: Path, pattern: str) -> Iterator[Path]:
    from fnmatch import fnmatch
    from os import walk

    for directory, _subdirectories, names in walk(root, followlinks=True):
        for name in names:
            if fnmatch(name, pattern):
                yield Path(directory) / name
