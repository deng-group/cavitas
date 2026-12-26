"""A trajectory file read where it lies, one frame at a time.

A run of a hundred thousand frames is not read into memory to be shown: the
file is scanned once for where each frame starts, and a frame is parsed when
something asks for it -- the page's first frame, or a block of frames the
browser is about to play (see :mod:`cavitas.studio.streams`). What this hands
back slices like a ``(frames, sites, 3)`` array of cartesian angstroms, which
is the shape :class:`~cavitas.studio.trajectory.Trajectory` takes.

Two formats, the two a VASP or ASE run leaves behind, read here:

- **XDATCAR**, VASP's molecular-dynamics trajectory, in one fixed cell. A
  variable-cell run (a header before every configuration) is refused: a scene
  is drawn in one cell.
- **extended XYZ**, ASE's own, in one fixed cell (another is refused), read through the
  ``Properties`` column that names the positions. Each frame's ``energy``,
  ``stress`` or ``virial`` and its ``forces`` column are read in the same scan
  (see :mod:`cavitas.studio.properties`).

And two a classical MD code leaves, read through MDAnalysis where it is
installed (``pip install 'cavitas[md]'``):

- **XTC** and **DCD**, positions only, so they are read with the topology they
  were written from (a GRO, a PDB, a PSF), which names the elements. The cell
  is the first frame's; a run whose last frame has another is refused.

With cavitas's compiled layer installed (``pip install 'cavitas[native]'``),
``cavitas_native.io`` reads the XDATCAR, the extended XYZ and the XTC frames
instead: the same values, bit for bit, from an index scanned in parallel over
the memory-mapped file. It also reads one format the Python path does not:

- **LAMMPS dump** (``.lammpstrj``, ``.lammpsdump``, ``.dump``), its sites in
  atom-id order and its elements from the ``element`` column.

And ASE's own binary trajectory, **.traj**, its frames read where they lie, by
``cavitas_native`` or else through ASE's ULM reader, each frame's calculator
energy, forces and stress with them.

And the models of a **PDB** or **mmCIF** file of a protein or a nucleic acid,
with its chains and residues (:mod:`cavitas.residues`), which an XTC or a DCD
takes from a PDB or mmCIF topology.

Anything else -- a TRR, say -- is read by the library that knows it into an
array, and a ``numpy.memmap`` of that array is read in place just the same.
"""

from __future__ import annotations

import re
import threading
from pathlib import Path
from typing import Any

import numpy as np

from ..residues import read_biomolecule
from ..site_arrays import ArrayStructure
from .run_files import in_one_cell


class FrameFile:
    """A trajectory file as an array of frames: ``shape``, and a frame per index."""

    def __init__(self, path: Path, starts: np.ndarray, sites: int, parse: Any) -> None:
        self.path = path
        self.starts = starts
        self.shape = (len(starts), sites, 3)
        self._parse = parse

    def frame(self, index: int) -> np.ndarray:
        with self.path.open("rb") as handle:
            handle.seek(int(self.starts[index]))
            return self._parse(handle)

    def __len__(self) -> int:
        return self.shape[0]

    def __getitem__(self, key: Any) -> np.ndarray:
        if isinstance(key, slice):
            return np.stack([self.frame(index) for index in range(*key.indices(len(self)))])
        index = int(key)
        if index < 0:
            index += len(self)
        if not 0 <= index < len(self):
            raise IndexError(f"frame {key} of a trajectory of {len(self)} frames")
        return self.frame(index)


#: What MDAnalysis reads here, by suffix.
MD_FORMATS = (".xtc", ".dcd")

#: What only the compiled layer reads, by suffix.
DUMP_FORMATS = (".lammpstrj", ".lammpsdump", ".dump")


def _native_io() -> Any:
    from ..native import native

    return getattr(native, "io", None)


def read_trajectory(path: str | Path, topology: str | Path | None = None) -> tuple[Any, Any, Any]:
    """The structure a trajectory file describes, its frames read in place, and what each frame computed."""
    location = Path(path)
    if not location.is_file():
        raise FileNotFoundError(f"no trajectory at {location}")
    name = location.name.upper()
    if location.suffix.lower() in MD_FORMATS:
        return (*_md(location, topology), None)
    if topology is not None:
        raise ValueError(f"{location.name} carries its own atoms; a topology is only read beside an XTC or a DCD")
    if "XDATCAR" in name:
        return (*_xdatcar(location), None)
    if location.suffix.lower() in {".xyz", ".extxyz"}:
        return _native_extxyz(location) if _native_io() is not None else _extxyz(location)
    if location.suffix.lower() in DUMP_FORMATS:
        return (*_lammps_dump(location), None)
    if location.suffix.lower() == ".traj":
        return _traj(location)
    models = read_biomolecule(location)
    if models is not None:
        return (*models, None)
    raise ValueError(
        f"{location.name} is not an XDATCAR, an extended XYZ, a LAMMPS dump, an ASE trajectory, an XTC or a DCD file. Read other formats into a "
        "(frames, sites, 3) array -- a numpy.memmap will do -- and pass cavitas.Trajectory(structure, array)"
    )


class MDFrames:
    """An MDAnalysis trajectory as an array of frames, read a frame at a time.

    One reader, and a lock around it: the reader holds a file position, and
    the page's pieces are built on the serving threads.
    """

    def __init__(self, universe: Any, paths: tuple[Path, ...]) -> None:
        self._trajectory = universe.trajectory
        self._lock = threading.Lock()
        self.shape = (len(self._trajectory), len(universe.atoms), 3)
        #: The trajectory and the topology it is read with: the run's inputs.
        self.paths = paths

    def frame(self, index: int) -> np.ndarray:
        with self._lock:
            return np.array(self._trajectory[index].positions, dtype=float)

    def __len__(self) -> int:
        return self.shape[0]

    def __getitem__(self, key: Any) -> np.ndarray:
        if isinstance(key, slice):
            return np.stack([self.frame(index) for index in range(*key.indices(len(self)))])
        index = int(key)
        if index < 0:
            index += len(self)
        if not 0 <= index < len(self):
            raise IndexError(f"frame {key} of a trajectory of {len(self)} frames")
        return self.frame(index)


def _md(path: Path, topology: str | Path | None) -> tuple[Any, MDFrames]:
    try:
        import MDAnalysis
    except ImportError as missing:
        raise ImportError(
            f"reading {path.name} needs MDAnalysis, which is not installed; install it with "
            "pip install 'cavitas[md]'"
        ) from missing
    from pymatgen.core import Lattice, Structure

    if topology is None:
        raise ValueError(
            f"{path.name} holds positions only; pass the topology it was written from, which names the "
            f"elements: cavitas.Trajectory.read({str(path)!r}, topology='run.gro')"
        )
    universe = MDAnalysis.Universe(str(topology), str(path), to_guess=("elements",))
    trajectory = universe.trajectory
    if not len(trajectory):
        raise ValueError(f"{path.name} holds no frames")
    first = trajectory[0].dimensions
    if first is None or not np.all(np.asarray(first[:3]) > 0):
        raise ValueError(f"{path.name} names no cell in its first frame; a periodic scene needs its cell")
    first = np.array(first, dtype=float)
    last = np.array(trajectory[len(trajectory) - 1].dimensions, dtype=float)
    in_one_cell(path, first, last, "its last frame")
    native_io = _native_io()
    if native_io is not None and path.suffix.lower() == ".xtc":
        frames = native_io.open_frames(str(path), str(topology))
    else:
        frames = MDFrames(universe, (path, Path(topology)))
    species = [str(element).capitalize() for element in universe.atoms.elements]
    named = read_biomolecule(topology)
    if named is not None and len(named[0]) == len(species):
        structure = ArrayStructure.of(Lattice.from_parameters(*first), named[0].symbols, frames[0])
        structure.residues = named[0].residues
        return structure, frames
    structure = Structure(Lattice.from_parameters(*first), species, frames[0], coords_are_cartesian=True, to_unit_cell=False)
    return structure, frames


def _xdatcar(path: Path) -> tuple[Any, Any]:
    from pymatgen.core import Lattice, Structure

    from ..site_arrays import _rows_times

    native_io = _native_io()
    if native_io is not None:
        return _native_structure(native_io, path), native_io.open_frames(str(path))

    with path.open("rb") as handle:
        header = [handle.readline().decode() for _ in range(7)]
        scale = float(header[1].split()[0])
        matrix = np.asarray([[float(value) for value in line.split()[:3]] for line in header[2:5]]) * scale
        symbols = header[5].split()
        counts = [int(value) for value in header[6].split()]
        sites = sum(counts)
        starts: list[int] = []
        while True:
            at = handle.tell()
            line = handle.readline()
            if not line:
                break
            if line.lstrip().lower().startswith((b"direct", b"cartesian")):
                starts.append(at)
                for _ in range(sites):
                    handle.readline()
            elif line.strip():
                raise ValueError(
                    f"{path.name} holds a cell per configuration, which is a variable-cell run; a Trajectory is drawn "
                    "in one cell. Open it by its path, cavitas.View(path), or as a list of its frames, cavitas.View(frames)"
                )
    if not starts:
        raise ValueError(f"{path.name} holds no configurations")
    species = [symbol for symbol, count in zip(symbols, counts) for _ in range(count)]

    def parse(handle: Any) -> np.ndarray:
        kind = handle.readline().decode().strip().lower()
        values = np.array([handle.readline().split()[:3] for _ in range(sites)], dtype=float)
        return values if kind.startswith("cartesian") else _rows_times(values, matrix)

    frames = FrameFile(path, np.asarray(starts, dtype=np.int64), sites, parse)
    structure = Structure(Lattice(matrix), species, frames[0], coords_are_cartesian=True, to_unit_cell=False)
    return structure, frames


def _native_structure(native_io: Any, path: Path) -> Any:
    """A file's first frame as ``cavitas_native`` reads it: its elements, cell and positions."""
    from pymatgen.core import Lattice

    read = native_io.read_structure(str(path))
    symbols = np.asarray(read["symbols"], dtype=object)[read["species"]].tolist()
    return ArrayStructure.of(Lattice(read["lattice"]), symbols, read["cartesian"])


def _lammps_dump(path: Path) -> tuple[Any, Any]:
    from ..native import required

    native_io = required(f"reading the LAMMPS dump {path.name}").io
    return _native_structure(native_io, path), native_io.open_frames(str(path))


class TrajFrames:
    """An ASE trajectory as an array of frames, each read from ASE's ULM reader when asked for."""

    def __init__(self, path: Path, reader: Any, sites: int) -> None:
        self._reader = reader
        self._lock = threading.Lock()
        self.shape = (len(reader), sites, 3)
        self.path = path

    def frame(self, index: int) -> np.ndarray:
        with self._lock:
            return np.array(_stored(self._reader[index].positions), dtype=float)

    def __len__(self) -> int:
        return self.shape[0]

    def __getitem__(self, key: Any) -> np.ndarray:
        if isinstance(key, slice):
            return np.stack([self.frame(index) for index in range(*key.indices(len(self)))])
        index = int(key)
        if index < 0:
            index += len(self)
        if not 0 <= index < len(self):
            raise IndexError(f"frame {key} of a trajectory of {len(self)} frames")
        return self.frame(index)


class _TrajForces:
    """Each frame's calculator forces, read from the file when asked for: ``None`` for a frame with none."""

    def __init__(self, reader: Any, present: list[bool]) -> None:
        self._reader = reader
        self._lock = threading.Lock()
        self._present = present

    def __len__(self) -> int:
        return len(self._present)

    def __getitem__(self, index: int) -> np.ndarray | None:
        if not self._present[index]:
            return None
        with self._lock:
            return np.array(_stored(self._reader[index].calculator.forces), dtype=float)


def _stored(value: Any) -> Any:
    """A ULM value as numbers: an array stored in the file is read, one written in the record (a list) is itself."""
    return value.read() if hasattr(value, "read") else value


def _traj(path: Path) -> tuple[Any, Any, Any]:
    """An ASE ``.traj``: its first frame's structure, its frames read in place, and each frame's calculator results.

    The records are read once through ASE's ULM reader (JSON only; no array is read until asked for).
    """
    from ase.io import ulm
    from ase.io.trajectory import Trajectory as AseTrajectory
    from pymatgen.io.ase import AseAtomsAdaptor

    from .properties import GPA_PER_EV_PER_A3, _voigt, Properties

    reader = ulm.open(str(path))
    if reader.get_tag() != "ASE-Trajectory":
        raise ValueError(f"{path.name} is an ASE ULM file tagged {reader.get_tag()!r}, not an ASE trajectory")
    if not len(reader):
        raise ValueError(f"{path.name} holds no frames")
    with AseTrajectory(str(path)) as first:
        structure = AseAtomsAdaptor.get_structure(first[0])
    energies: list[float | None] = []
    stress: list[np.ndarray | None] = []
    present: list[bool] = []
    for index in range(len(reader)):
        record = reader[index]
        if "cell" in record:
            in_one_cell(path, structure.lattice.matrix, _stored(record.cell), f"frame {index}")
        calculator = record.get("calculator")
        energies.append(float(calculator.energy) if calculator is not None and "energy" in calculator else None)
        tensor = _stored(calculator.stress) if calculator is not None and "stress" in calculator else None
        stress.append(_voigt(np.asarray(tensor, dtype=float)) * GPA_PER_EV_PER_A3 if tensor is not None else None)
        present.append(calculator is not None and "forces" in calculator)
    frames = None
    native_io = _native_io()
    if native_io is not None:
        try:
            frames = native_io.open_frames(str(path))
        except ValueError:  # a compiled layer built before it read .traj
            frames = None
    if frames is None:
        frames = TrajFrames(path, reader, len(structure))
    properties = Properties(
        energy=energies if any(value is not None for value in energies) else None,
        forces=_TrajForces(ulm.open(str(path)), present) if any(present) else None,
        stress=stress if any(value is not None for value in stress) else None,
    )
    found = any(value is not None for value in (properties.energy, properties.forces, properties.stress))
    return structure, frames, properties if found else None


class _Forces:
    """Each frame's forces, read from the file when asked for: ``None`` for a frame whose comment names none."""

    def __init__(self, frames: Any, present: np.ndarray) -> None:
        self._frames = frames
        self._present = present

    def __len__(self) -> int:
        return len(self._present)

    def __getitem__(self, index: int) -> np.ndarray | None:
        return self._frames.properties(index)["forces"] if self._present[index] else None


def _native_extxyz(path: Path) -> tuple[Any, Any, Any]:
    """:func:`_extxyz` through ``cavitas_native``: the same frames, structure and properties."""
    from .properties import Properties

    native_io = _native_io()
    frames = native_io.open_frames(str(path))
    structure = _native_structure(native_io, path)
    last = _last_lattice(path)
    if last is not None:
        in_one_cell(path, structure.lattice.matrix, last, "its last frame")
    read = frames.summary()
    energies = [float(value) if present else None for value, present in zip(read["energy"], read["has_energy"])]
    kinds = {1: "stress", 2: "virial"}
    tensors = [
        (kinds[int(kind)], list(row[: int(count)])) if kind else None
        for kind, row, count in zip(read["tensor_kind"], read["tensor"], read["tensor_count"])
    ]
    stress = [_stress(tensor, structure.volume) for tensor in tensors]
    present = np.asarray(read["has_forces"], dtype=bool)
    properties = Properties(
        energy=energies if any(value is not None for value in energies) else None,
        forces=_Forces(frames, present) if present.any() else None,
        stress=stress if any(value is not None for value in stress) else None,
    )
    found = any(value is not None for value in (properties.energy, properties.forces, properties.stress))
    return structure, frames, properties if found else None


_LATTICE = re.compile(r'Lattice="([^"]+)"', re.IGNORECASE)
_PROPERTIES = re.compile(r"Properties=(\S+)", re.IGNORECASE)


def _lattice_of(comment: str) -> np.ndarray | None:
    found = _LATTICE.search(comment)
    return None if found is None else np.array(found.group(1).split(), dtype=float).reshape(3, 3)


def _last_lattice(path: Path) -> np.ndarray | None:
    """The cell of an extended XYZ's last frame, read from the file's end."""
    size, step = path.stat().st_size, 1 << 16
    with path.open("rb") as handle:
        while True:
            handle.seek(max(0, size - step))
            found = list(_LATTICE.finditer(handle.read().decode(errors="replace")))
            if found or step >= size:
                return _lattice_of(found[-1].group(0)) if found else None
            step *= 4


def _extxyz(path: Path) -> tuple[Any, FrameFile, Any]:
    from ase.io import read
    from pymatgen.io.ase import AseAtomsAdaptor

    from .properties import ENERGY_KEYS, FORCE_KEYS, STRESS_KEYS, VIRIAL_KEYS, Properties

    starts: list[int] = []
    sites = None
    comment = ""
    energies: list[float | None] = []
    tensors: list[tuple[str, list[float]] | None] = []
    forces: list[np.ndarray | None] = []
    with path.open("rb") as handle:
        while True:
            at = handle.tell()
            line = handle.readline()
            if not line.strip():
                if not line:
                    break
                continue
            count = int(line.split()[0])
            said = handle.readline().decode()
            if sites is None:
                sites = count
                comment = said
                first_cell = _lattice_of(said)
            elif count != sites:
                raise ValueError(f"{path.name} changes its atom count at frame {len(starts)}; one structure's frames keep theirs")
            cell = _lattice_of(said)
            if first_cell is not None and cell is not None:
                in_one_cell(path, first_cell, cell, f"frame {len(starts)}")
            starts.append(at)
            fields = _comment_fields(said)
            energies.append(_number(_first_field(fields, ENERGY_KEYS)))
            tensors.append(_tensor(fields, STRESS_KEYS, VIRIAL_KEYS))
            column = _column(_PROPERTIES.search(said), FORCE_KEYS)
            if column is None:
                for _ in range(count):
                    handle.readline()
                forces.append(None)
            else:
                forces.append(np.array([handle.readline().split()[column] for _ in range(count)], dtype=float))
    if not starts or sites is None:
        raise ValueError(f"{path.name} holds no frames")
    lattice = _LATTICE.search(comment)
    if not lattice:
        raise ValueError(f"{path.name} names no Lattice in its comment line; a periodic scene needs its cell")
    columns = _position_columns(_PROPERTIES.search(comment))

    def parse(handle: Any) -> np.ndarray:
        handle.readline()
        handle.readline()
        return np.array([handle.readline().split()[columns] for _ in range(sites)], dtype=float)

    frames = FrameFile(path, np.asarray(starts, dtype=np.int64), sites, parse)
    structure = AseAtomsAdaptor.get_structure(read(str(path), index=0))
    stress = [_stress(tensor, structure.volume) for tensor in tensors]
    properties = Properties(
        energy=energies if any(value is not None for value in energies) else None,
        forces=forces if any(value is not None for value in forces) else None,
        stress=stress if any(value is not None for value in stress) else None,
    )
    return structure, frames, properties if any(value is not None for value in (properties.energy, properties.forces, properties.stress)) else None


_FIELD = re.compile(r'(\w+)=(?:"([^"]*)"|(\S+))')


def _comment_fields(comment: str) -> dict[str, str]:
    """An extended XYZ comment line's ``key=value`` pairs, a quoted value whole."""
    return {match.group(1): match.group(2) if match.group(2) is not None else match.group(3) for match in _FIELD.finditer(comment)}


def _first_field(fields: dict[str, str], keys: tuple[str, ...]) -> str | None:
    return next((fields[key] for key in keys if key in fields), None)


def _number(text: str | None) -> float | None:
    try:
        return None if text is None else float(text)
    except ValueError:
        return None


def _tensor(fields: dict[str, str], stress_keys: tuple[str, ...], virial_keys: tuple[str, ...]) -> tuple[str, list[float]] | None:
    for kind, keys in (("stress", stress_keys), ("virial", virial_keys)):
        text = _first_field(fields, keys)
        if text is not None:
            try:
                return kind, [float(value) for value in text.split()]
            except ValueError:
                return None
    return None


def _stress(tensor: tuple[str, list[float]] | None, volume: float) -> np.ndarray | None:
    """A comment line's stress (eV/A^3) or virial (eV) as Voigt GPa, in ASE's sign."""
    from .properties import GPA_PER_EV_PER_A3, _voigt

    if tensor is None or len(tensor[1]) not in {6, 9}:
        return None
    kind, values = tensor
    voigt = _voigt(values) * GPA_PER_EV_PER_A3
    return -voigt / volume if kind == "virial" else voigt


def _position_columns(match: Any) -> slice:
    """Which columns of an atom line are its position, from the ``Properties`` field."""
    return _column(match, ("pos",)) or slice(1, 4)


def _column(match: Any, names: tuple[str, ...]) -> slice | None:
    """The three columns of an atom line the ``Properties`` field names first among ``names``."""
    if not match:
        return None
    fields = match.group(1).split(":")
    found: dict[str, slice] = {}
    column = 0
    for at in range(0, len(fields) - 2, 3):
        name, _kind, width = fields[at], fields[at + 1], int(fields[at + 2])
        if width == 3:
            found.setdefault(name.lower(), slice(column, column + 3))
        column += width
    return next((found[name.lower()] for name in names if name.lower() in found), None)
