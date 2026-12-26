"""Chains and residues: what a PDB or PDBx/mmCIF file of a protein or a nucleic acid says of its atoms (``spec/figure/bio.md``).

:func:`read_biomolecule` reads such a file as the app's compiled reader does (``rust/cavitas-io/src/desktop``): the same
sites, cell and residues. The structure it gives is an :class:`~cavitas.site_arrays.ArrayStructure` whose ``residues`` is
a :class:`Residues`, columns that index into short lists of names, and a scene built from it carries them to the page.
"""

from __future__ import annotations

import re
from collections.abc import Iterator, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, NamedTuple

import numpy as np

__all__ = ["Residues", "read_biomolecule"]

#: The amino acids and nucleotides a file of trace atoms alone is known by.
MONOMERS = frozenset(
    "ALA ARG ASN ASP CYS GLN GLU GLY HIS ILE LEU LYS MET PHE PRO SER THR TRP TYR VAL A C G U DA DC DG DT".split()
)
_BACKBONE = {"N": 1, "CA": 2, "C": 4, "C4'": 8, "C4*": 8, "P": 16}

#: How a file with chains opens where nothing else is asked: no cavity search, no bond greyed for being a single one
#: among double ones, and nothing of the crystal it may have been solved in, whose cell a chain seldom lies in (``spec/figure/bio.md``).
OPENING_STYLE = {
    "findCavitiesOnOpen": False,
    "showPeriodicContext": False,
    "showDeclinedBonds": False,
    "stretchedBondThreshold": 0.5,
    "showUnitCell": False,
}

#: A residue as a record names it: chain, number, insertion code.
Place = tuple[str, int, str]


class _Row(NamedTuple):
    symbol: str
    x: float
    y: float
    z: float
    chain: str
    number: int
    insertion: str
    name: str
    hetero: bool
    atom: str
    alternate: str
    b: float


@dataclass
class Residues:
    """The residues of a file, a row each, and what each site is called in its own.

    Chains, numbers and names are the author's. ``chain``, ``name`` and ``atom`` index into ``chains``, ``names`` and
    ``atoms``; ``of`` is a site's residue.
    """

    chains: list[str]
    chain: np.ndarray
    names: list[str]
    name: np.ndarray
    number: np.ndarray
    hetero: np.ndarray
    """Whether the residue's rows are ``HETATM``."""
    insertion: dict[int, str]
    """The insertion code of the residues that have one."""
    atoms: list[str]
    atom: np.ndarray
    of: np.ndarray
    alternate: dict[int, str]
    """The alternate location of the sites that have one."""
    b: np.ndarray | None
    """Each site's B factor in square ångström, or ``None`` where the file gives none."""
    helices: list[tuple[int, int]] = field(default_factory=list)
    """The first and last residue of every helix the file records."""
    strands: list[tuple[int, int]] = field(default_factory=list)

    def __len__(self) -> int:
        return len(self.number)

    def document(self) -> dict[str, Any]:
        """The ``residues`` of a scene document; ``rust/cavitas-scene/src/residues.rs`` writes the same."""
        from .studio.codec_blocks import _block, _index_dtype

        def index(values: np.ndarray, names: int) -> dict[str, Any]:
            return _block(values, _index_dtype(names), (len(values),))

        count, sites = len(self.number), len(self.of)
        document: dict[str, Any] = {
            "columns": 1,
            "count": count,
            "sites": sites,
            "chains": self.chains,
            "chainOf": index(self.chain, len(self.chains)),
            "names": self.names,
            "nameOf": index(self.name, len(self.names)),
            "number": _block(self.number, "i32", (count,)),
            "hetero": _block(self.hetero.astype(np.uint8), "u8", (count,)),
            "atoms": self.atoms,
            "atomOf": index(self.atom, len(self.atoms)),
            "residueOf": index(self.of, count),
        }
        if self.insertion:
            document["insertions"] = [list(entry) for entry in self.insertion.items()]
        if self.alternate:
            document["alternates"] = [list(entry) for entry in self.alternate.items()]
        if self.b is not None:
            document["b"] = _block(self.b, "f32", (sites,))
        if self.helices:
            document["helices"] = [list(ends) for ends in self.helices]
        if self.strands:
            document["strands"] = [list(ends) for ends in self.strands]
        return document


def read_biomolecule(path: str | Path) -> tuple[Any, np.ndarray] | None:
    """The first model of a PDB or mmCIF file as a structure with ``residues``, and every model's coordinates shaped
    ``(models, sites, 3)``; ``None`` for a file of neither proteins nor nucleic acids, which its own reader reads."""
    location = Path(path)
    suffix = location.suffix.lower()
    if suffix not in (".pdb", ".ent", ".cif", ".mmcif"):
        return None
    text = location.read_text(encoding="utf-8", errors="replace")
    if suffix in (".cif", ".mmcif"):
        if "_atom_site." not in text:
            return None
        models, cell, helices, strands = _mmcif(text)
    else:
        models, cell, helices, strands = _pdb(text)
    if not models or not models[0]:
        return None
    residues = _gathered(models[0], helices, strands)
    if residues is None:
        return None
    from pymatgen.core import Lattice

    from .site_arrays import ArrayStructure

    symbols = [row.symbol for row in models[0]]
    for at, model in enumerate(models[1:], start=2):
        if [row.symbol for row in model] != symbols:
            raise ValueError(f"model {at} of {location.name} holds other atoms than the first; open the models as separate structures")
    frames = np.array([[(row.x, row.y, row.z) for row in model] for model in models], dtype=float)
    lattice = Lattice(_box(frames[0]) if cell is None else _cell(*cell), pbc=(cell is not None,) * 3)
    structure = ArrayStructure.of(lattice, symbols, frames[0])
    structure.residues = residues
    return structure, frames


def _cell(a: float, b: float, c: float, alpha: float, beta: float, gamma: float) -> np.ndarray:
    """The cell vectors as rows, ``a`` along x and ``b`` in the xy plane."""
    if alpha == beta == gamma == 90.0:
        return np.diag([a, b, c])
    cos_a, cos_b, cos_g = np.cos(np.radians([alpha, beta, gamma]))
    sin_g = np.sin(np.radians(gamma))
    across, along = c * cos_b, c * (cos_a - cos_b * cos_g) / sin_g
    return np.array([[a, 0, 0], [b * cos_g, b * sin_g, 0], [across, along, np.sqrt(max(c * c - across**2 - along**2, 0.0))]])


def _box(positions: np.ndarray) -> np.ndarray:
    """The box a structure without a cell stands in."""
    return np.diag(np.maximum(10.0, 2 * np.abs(positions).max(axis=0) + 10.0))


def _real_cell(parameters: Sequence[float]) -> tuple[float, ...] | None:
    """``parameters``, or ``None`` for the cube of 1 Å that stands for no cell."""
    values = tuple(parameters)
    return None if min(values[:3]) <= 0 or values == (1.0, 1.0, 1.0, 90.0, 90.0, 90.0) else values


def _symbol(stated: str, atom: str, name: str) -> str:
    """An atom's element: the one its file states, else the one its name begins with."""
    from pymatgen.core import Element

    stated = stated.strip().capitalize()
    if stated in ("D", "T"):
        return "H"
    if stated == "X" or Element.is_valid_symbol(stated):
        return stated
    letters = atom.lstrip("0123456789")
    if name not in MONOMERS and Element.is_valid_symbol(letters[:2].capitalize()) and len(letters) <= 2:
        return letters[:2].capitalize()
    if letters and Element.is_valid_symbol(letters[0].upper()):
        return letters[0].upper()
    raise ValueError(f"atom {atom!r} of residue {name!r} names no element; write it in the file's element column")


def _pdb(text: str) -> tuple[list[list[_Row]], tuple[float, ...] | None, list[tuple[Place, Place]], list[tuple[Place, Place]]]:
    models: list[list[_Row]] = [[]]
    cell = None
    spans: dict[str, list[tuple[Place, Place]]] = {"HELIX ": [], "SHEET ": []}
    symbols: dict[tuple[str, str, str], str] = {}
    for line in text.splitlines():
        record = line[:6]
        if record in ("ATOM  ", "HETATM"):
            atom, name = line[12:16].strip(), line[17:21].strip()
            stated = line[76:78]
            symbol = symbols.get((stated, atom, name))
            if symbol is None:
                symbol = symbols[stated, atom, name] = _symbol(stated, atom, name)
            models[-1].append(_Row(
                symbol, float(line[30:38]), float(line[38:46]), float(line[46:54]),
                line[21:22].strip() or line[72:76].strip(), _whole(line[22:26]) or 0, line[26:27].strip(), name,
                record == "HETATM", atom, line[16:17].strip(), _number(line[60:66]),
            ))
        elif record == "MODEL " and models[-1]:
            models.append([])
        elif record == "CRYST1" and cell is None:
            cell = _real_cell([float(line[start:end]) for start, end in ((6, 15), (15, 24), (24, 33), (33, 40), (40, 47), (47, 54))])
        elif record in spans:
            columns = (19, 21, 25, 31, 33, 37) if record == "HELIX " else (21, 22, 26, 32, 33, 37)
            ends = [(line[c : c + 1].strip(), _whole(line[n : n + 4]), line[i : i + 1].strip()) for c, n, i in (columns[:3], columns[3:])]
            if ends[0][1] is not None and ends[1][1] is not None:
                spans[record].append((ends[0], ends[1]))
    return [model for model in models if model], cell, spans["HELIX "], spans["SHEET "]


def _whole(text: str) -> int | None:
    try:
        return int(text)
    except ValueError:
        return None


def _number(text: str) -> float:
    try:
        return float(text)
    except ValueError:
        return 0.0


_QUOTED = re.compile(r"""'(?:[^'\n]|'(?=\S))*'(?=\s|$)|"(?:[^"\n]|"(?=\S))*"(?=\s|$)|[^\s]+""")


def _words(line: str) -> list[str]:
    """A line's CIF values; ``.`` and ``?``, which say there is none, as nothing."""
    if "'" not in line and '"' not in line:
        return ["" if word in (".", "?") else word for word in line.split()]
    words = []
    for word in _QUOTED.findall(line):
        quoted = len(word) > 1 and word[0] in "'\"" and word[-1] == word[0]
        words.append(word[1:-1] if quoted else "" if word in (".", "?") else word)
    return words


def _categories(text: str, wanted: tuple[str, ...]) -> dict[str, tuple[list[str], list[list[str]]]]:
    """The ``wanted`` categories of an mmCIF file: each one's items, and its rows."""
    found: dict[str, tuple[list[str], list[list[str]]]] = {}
    lines = iter(text.splitlines())
    items: list[str] = []
    values: list[str] = []
    looped = False

    def close() -> None:
        nonlocal items, values
        if items and items[0].split(".")[0] in wanted:
            category = items[0].split(".")[0]
            width = len(items)
            rows = [values[at : at + width] for at in range(0, len(values) - width + 1, width)]
            found[category] = ([item.split(".", 1)[1] for item in items], rows)
        items, values = [], []

    for line in lines:
        if line.startswith(";"):
            held = [line[1:]]
            for more in lines:
                if more.startswith(";"):
                    break
                held.append(more)
            values.append("\n".join(held))
        elif line.startswith("#") or not line.strip():
            continue
        elif line.startswith(("loop_", "data_")):
            close()
            looped = line.startswith("loop_")
        elif line.startswith("_") and "." in line.split()[0]:
            tag, *rest = _words(line) if len(line.split()) > 1 else [line.strip()]
            if items and (tag.split(".")[0] != items[0].split(".")[0] or looped and values):
                close()
                looped = False
            items.append(tag)
            values.extend(rest)
        elif items and items[0].split(".")[0] in wanted:
            values.extend(_words(line))
    close()
    return found


def _mmcif(text: str) -> tuple[list[list[_Row]], tuple[float, ...] | None, list[tuple[Place, Place]], list[tuple[Place, Place]]]:
    found = _categories(text, ("_atom_site", "_cell", "_struct_conf", "_struct_sheet_range"))
    items, rows = found.get("_atom_site", ([], []))
    column = {item: at for at, item in enumerate(items)}

    def read(*names: str) -> Iterator[str]:
        at = next((column[name] for name in names if name in column), None)
        return iter([""] * len(rows)) if at is None else (row[at] for row in rows)

    models: dict[str, list[_Row]] = {}
    symbols: dict[tuple[str, str, str], str] = {}
    for model, stated, x, y, z, chain, number, insertion, name, group, atom, alternate, b in zip(
        read("pdbx_PDB_model_num"), read("type_symbol"), read("Cartn_x"), read("Cartn_y"), read("Cartn_z"),
        read("auth_asym_id", "label_asym_id"), read("auth_seq_id", "label_seq_id"), read("pdbx_PDB_ins_code"),
        read("auth_comp_id", "label_comp_id"), read("group_PDB"), read("auth_atom_id", "label_atom_id"),
        read("label_alt_id"), read("B_iso_or_equiv"),
    ):
        symbol = symbols.get((stated, atom, name))
        if symbol is None:
            symbol = symbols[stated, atom, name] = _symbol(stated, atom, name)
        models.setdefault(model, []).append(_Row(
            symbol, float(x), float(y), float(z), chain, _whole(number) or 0, insertion, name, group == "HETATM", atom, alternate, _number(b)))
    named, cells = found.get("_cell", ([], []))
    cell = None
    if cells:
        held = dict(zip(named, cells[0]))
        given = [held.get(name, "") for name in ("length_a", "length_b", "length_c", "angle_alpha", "angle_beta", "angle_gamma")]
        cell = _real_cell([float(value.split("(")[0]) for value in given]) if all(given) else None

    def ranges(category: str, kind: str = "") -> list[tuple[Place, Place]]:
        names, records = found.get(category, ([], []))
        spans = []
        for record in records:
            held = dict(zip(names, record))
            if not held.get("conf_type_id", "").startswith(kind):
                continue
            ends = []
            for side in ("beg", "end"):
                number = _whole(held.get(f"{side}_auth_seq_id") or held.get(f"{side}_label_seq_id", ""))
                if number is not None:
                    ends.append((held.get(f"{side}_auth_asym_id") or held.get(f"{side}_label_asym_id", ""), number, held.get(f"pdbx_{side}_PDB_ins_code", "")))
            if len(ends) == 2:
                spans.append((ends[0], ends[1]))
        return spans

    ordered = [models[key] for key in sorted(models, key=lambda model: _whole(model) or 1)]
    return ordered, cell, ranges("_struct_conf", "HELX"), [*ranges("_struct_sheet_range"), *ranges("_struct_conf", "STRN")]


def _gathered(rows: list[_Row], helices: list[tuple[Place, Place]], strands: list[tuple[Place, Place]]) -> Residues | None:
    """The rows as residues, or ``None`` where fewer than two are of a protein or a nucleic acid."""
    chains: dict[str, int] = {}
    names: dict[str, int] = {}
    atoms: dict[str, int] = {}
    chain, name, number, hetero, of, atom = [], [], [], [], [], []
    insertion: dict[int, str] = {}
    alternate: dict[int, str] = {}
    held: list[int] = []
    place: Place | None = None
    #: The residues at that place, by name and record: two, atom about atom, where a position holds either of two.
    open_: dict[tuple[str, bool], tuple[int, set[tuple[str, str]]]] = {}
    for site, row in enumerate(rows):
        here = (row.chain, row.number, row.insertion)
        if here != place:
            place, open_ = here, {}
        kind, called = (row.name, row.hetero), (row.atom, row.alternate)
        found = open_.get(kind)
        if found is not None and called in found[1]:
            open_, found = {}, None
        if found is None:
            found = open_[kind] = (len(number), set())
            chain.append(chains.setdefault(row.chain, len(chains)))
            name.append(names.setdefault(row.name, len(names)))
            number.append(row.number)
            hetero.append(row.hetero)
            held.append(0)
            if row.insertion:
                insertion[found[0]] = row.insertion
        found[1].add(called)
        of.append(found[0])
        atom.append(atoms.setdefault(row.atom, len(atoms)))
        held[found[0]] |= _BACKBONE.get(row.atom, 0)
        if row.alternate:
            alternate[site] = row.alternate
    listed = list(names)
    linked = [bits & 7 == 7 or bits & 8 or (bits & 18 and listed[which] in MONOMERS) for bits, which in zip(held, name)]
    if sum(map(bool, linked)) < 2:
        return None
    b = np.array([row.b for row in rows], dtype=np.float32)
    placed: dict[Place, int] = {}
    chain_names = list(chains)
    for residue, which in enumerate(chain):
        placed.setdefault((chain_names[which], number[residue], insertion.get(residue, "")), residue)

    def ranges(spans: list[tuple[Place, Place]]) -> list[tuple[int, int]]:
        ends = ((placed.get(first), placed.get(last)) for first, last in spans)
        return list(dict.fromkeys((first, last) for first, last in ends if first is not None and last is not None and first <= last))

    return Residues(
        chains=chain_names, chain=np.array(chain, dtype=np.uint32), names=listed, name=np.array(name, dtype=np.uint32),
        number=np.array(number, dtype=np.int32), hetero=np.array(hetero, dtype=bool), insertion=insertion,
        atoms=list(atoms), atom=np.array(atom, dtype=np.uint32), of=np.array(of, dtype=np.uint32), alternate=alternate,
        b=b if b.any() else None, helices=ranges(helices), strands=ranges(strands),
    )
