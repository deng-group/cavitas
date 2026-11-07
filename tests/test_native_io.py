"""``cavitas_native.io`` against the Python readers it replaces: every frame, site and property bit for bit."""

from __future__ import annotations

import os
import random
from pathlib import Path

import numpy as np
import pytest

native = pytest.importorskip("cavitas_native")

from cavitas.studio import readers  # noqa: E402
from cavitas.studio import stream_store  # noqa: E402

io = native.io

ALF_300K = Path(os.environ.get("CAVITAS_ALF_300K", "/nonexistent/empty-300K.extxyz"))
BENCH = Path(os.environ.get("CAVITAS_BENCH", "/nonexistent/cavitas-bench"))
CORPUS = Path(os.environ.get("CAVITAS_ALF_CORPUS", "/nonexistent/alf_valid.extxyz"))
NEB_XDATCAR = Path(os.environ.get("CAVITAS_NEB_XDATCAR", "/nonexistent/XDATCAR"))


def _python(monkeypatch: pytest.MonkeyPatch, path: Path, topology: Path | None = None):
    """What the Python readers give for ``path``, with the compiled layer out of reach."""
    with monkeypatch.context() as patched:
        patched.setattr(readers, "_native_io", lambda: None)
        return readers.read_trajectory(path, topology)


def _same(a, b) -> None:
    a, b = np.asarray(a, dtype=float), np.asarray(b, dtype=float)
    assert a.shape == b.shape
    assert np.array_equal(a.view(np.uint64), b.view(np.uint64)), f"{np.count_nonzero(a != b)} values differ"


def _same_structure(a, b) -> None:
    assert [str(site.specie) for site in a] == [str(site.specie) for site in b]
    _same(a.lattice.matrix, b.lattice.matrix)
    _same(a.cart_coords, b.cart_coords)
    _same(a.frac_coords, b.frac_coords)


def _numbers(rng: random.Random) -> str:
    """Decimal text a float parser gets wrong when it is not correctly rounded."""
    kind = rng.randrange(6)
    if kind == 0:
        return f"{rng.uniform(-30, 30):.{rng.randrange(1, 18)}f}"
    if kind == 1:
        return f"{rng.uniform(-1, 1):.{rng.randrange(1, 17)}e}"
    if kind == 2:
        return f"{rng.uniform(-30, 30):.25g}"
    if kind == 3:
        return rng.choice(["-0.00000000", "0.1000000000000000055511151231257827", "9007199254740993", "2.2250738585072011e-308",
                           "4.9406564584124654e-324", "1.7976931348623157e308", ".5", "5.", "+1E-5", "1e-320"])
    if kind == 4:
        return repr(rng.uniform(-30, 30))
    return f"{rng.randrange(-10**6, 10**6)}"


def _extxyz(path: Path, frames: int, sites: int, seed: int = 7, blank_between: bool = False) -> list[list[list[str]]]:
    rng = random.Random(seed)
    written = []
    lines = []
    for frame in range(frames):
        rows = [[_numbers(rng) for _ in range(6)] for _ in range(sites)]
        written.append(rows)
        tensor = (f'stress="{" ".join(_numbers(rng) for _ in range(rng.choice([6, 9])))}"' if frame % 3 == 0 else
                  f'REF_virial="{" ".join(_numbers(rng) for _ in range(9))}"' if frame % 3 == 1 else "")
        energy = f"REF_energy={_numbers(rng)}" if frame % 2 == 0 else ""
        forces = ":REF_forces:R:3" if frame % 4 != 3 else ":velo:R:3"
        lines += [str(sites), f'Lattice="9.1 0.0 0.0 0.3 8.7 0.0 0.1 0.2 9.9" Properties=species:S:1:pos:R:3{forces} {energy} {tensor} pbc="T T T"']
        lines += [f"{'Al' if site % 3 else 'O'} {' '.join(row)}" for site, row in enumerate(rows)]
        if blank_between:
            lines.append("")
    path.write_text("\n".join(lines) + "\n")
    return written


@pytest.mark.heavy
@pytest.mark.parametrize("blank_between", [False, True])
def test_an_extended_xyz_is_read_as_python_reads_it(tmp_path, monkeypatch, blank_between) -> None:
    path = tmp_path / "walk.extxyz"
    written = _extxyz(path, frames=9, sites=40, blank_between=blank_between)
    structure, frames, properties = _python(monkeypatch, path)
    own_structure, own, own_properties = readers.read_trajectory(path)
    assert isinstance(own, io.NativeFrames) and own.shape == frames.shape == (9, 40, 3)
    _same(own.starts, frames.starts)
    for index in range(9):
        _same(own[index], frames[index])
        _same(own[index], [[float(value) for value in row[:3]] for row in written[index]])
        _same(own.sites(index, [39, 0, 7]), frames[index][[39, 0, 7]])
    _same(own[2:7:2], frames[2:7:2])
    _same_structure(own_structure, structure)
    assert own_properties.energy == properties.energy
    for mine, theirs in zip(own_properties.stress, properties.stress):
        assert (mine is None) == (theirs is None)
        if mine is not None:
            _same(mine, theirs)
    assert len(own_properties.forces) == len(properties.forces)
    for mine, theirs in zip(own_properties.forces, properties.forces):
        assert (mine is None) == (theirs is None)
        if mine is not None:
            _same(mine, theirs)
    assert own_properties.document(9, 40) == properties.document(9, 40)


def _xdatcar(path: Path, frames: int = 7, variable: bool = False) -> None:
    rng = np.random.default_rng(3)
    header = ["walk", "1.0", "9.1 0.0 0.0", "0.3 8.7 0.0", "0.1 0.2 9.9", "Ni O C", "3 4 2"]
    lines = list(header)
    for index in range(1, frames + 1):
        if variable and index > 1:
            lines += header
        lines.append(f"Direct configuration=     {index}")
        lines += [" ".join(f"{value:.8f}" for value in row) for row in rng.random((9, 3))]
    path.write_text("\n".join(lines) + "\n")


@pytest.mark.heavy
def test_an_xdatcar_is_read_as_python_reads_it(tmp_path, monkeypatch) -> None:
    path = tmp_path / "XDATCAR"
    _xdatcar(path)
    structure, frames, _ = _python(monkeypatch, path)
    own_structure, own, _ = readers.read_trajectory(path)
    assert isinstance(own, io.NativeFrames)
    _same(own[0:7], frames[0:7])
    _same_structure(own_structure, structure)
    _xdatcar(path, variable=True)
    with pytest.raises(ValueError, match="variable-cell"):
        io.open_frames(str(path))


def _dump(path: Path, frames: int, sites: int, columns: str = "x y z") -> list[np.ndarray]:
    rng = np.random.default_rng(5)
    expected, lines = [], []
    for step in range(frames):
        values = rng.uniform(0.0, 1.0 if "s" in columns else 20.0, (sites, 3))
        order = rng.permutation(sites)
        lines += ["ITEM: TIMESTEP", str(10 * step), "ITEM: NUMBER OF ATOMS", str(sites), "ITEM: BOX BOUNDS pp pp pp",
                  "0.0 20.0", "-1.5 18.5", "0.0 20.0", f"ITEM: ATOMS id type element {columns}"]
        lines += [f"{site + 1} {1 + site % 2} {'CO'[site % 2]} {' '.join(f'{v:.6f}' for v in values[site])}" for site in order]
        expected.append(np.array([[float(f"{v:.6f}") for v in row] for row in values]))
    path.write_text("\n".join(lines) + "\n")
    return expected


def test_a_lammps_dump_is_its_frames_in_atom_id_order(tmp_path) -> None:
    path = tmp_path / "run.lammpstrj"
    expected = _dump(path, frames=4, sites=30)
    structure, frames, properties = readers.read_trajectory(path)
    assert frames.shape == (4, 30, 3) and properties is None
    for index in range(4):
        _same(frames[index], expected[index])
    assert [str(site.specie) for site in structure] == ["C", "O"] * 15
    _same(structure.lattice.matrix, np.diag([20.0, 20.0, 20.0]))


def test_scaled_dump_coordinates_go_through_the_cell(tmp_path) -> None:
    path = tmp_path / "run.lammpstrj"
    expected = _dump(path, frames=2, sites=12, columns="xs ys zs")
    origin = np.array([0.0, -1.5, 0.0])
    _same(io.open_frames(str(path))[1], (expected[1][:, :1] * [20.0, 0, 0] + expected[1][:, 1:2] * [0, 20.0, 0] + expected[1][:, 2:3] * [0, 0, 20.0]) + origin)


@pytest.mark.heavy
def test_lammps_data_reads_as_ase_reads_it(tmp_path) -> None:
    from ase.io import read

    rng = np.random.default_rng(11)
    positions = rng.uniform(0.0, 12.0, (20, 3))
    order = rng.permutation(20)
    atoms = "\n".join(f"{i + 1} 1 {1 + i % 2} 0.0 {' '.join(f'{v:.7f}' for v in positions[i])}" for i in order)
    bonds = "\n".join(f"{k + 1} 1 {2 * k + 1} {2 * k + 2}" for k in range(10))
    path = tmp_path / "pairs.data"
    path.write_text(f"pairs\n\n20 atoms\n10 bonds\n2 atom types\n1 bond types\n\n0.0 12.0 xlo xhi\n0.0 12.0 ylo yhi\n0.0 12.0 zlo zhi\n\n"
                    f"Masses\n\n1 1.008\n2 15.999 # O\n\nAtoms # full\n\n{atoms}\n\nBonds\n\n{bonds}\n")
    read_here = io.read_structure(str(path))
    theirs = read(str(path), format="lammps-data", atom_style="full")
    _same(read_here["cartesian"], [[float(f"{v:.7f}") for v in row] for row in positions])
    assert np.abs(read_here["cartesian"] - theirs.positions).max() < 1e-13
    _same(read_here["lattice"], theirs.cell.array)
    assert [read_here["symbols"][s] for s in read_here["species"]] == ["H", "O"] * 10
    assert list(read_here["bonds"]["first"]) == list(range(0, 20, 2)) and list(read_here["bonds"]["second"]) == list(range(1, 20, 2))
    gap = positions[1::2] - positions[0::2]
    assert np.array_equal(read_here["bonds"]["image"], -np.round(gap / 12.0).astype(int))


@pytest.mark.heavy
def test_an_xtc_is_read_as_mdanalysis_reads_it(tmp_path, monkeypatch) -> None:
    mda = pytest.importorskip("MDAnalysis")
    rng = np.random.default_rng(2)
    symbols = ["C", "O", "H"] * 20
    universe = mda.Universe.empty(len(symbols), trajectory=True)
    for name, values in (("names", symbols), ("elements", symbols), ("resnames", ["RUN"])):
        universe.add_TopologyAttr(name, values)
    universe.dimensions = [19.0, 19.0, 19.0, 90.0, 90.0, 90.0]
    universe.atoms.positions = rng.uniform(0, 19, (60, 3))
    topology, path = tmp_path / "walk.pdb", tmp_path / "walk.xtc"
    universe.atoms.write(str(topology))
    with mda.Writer(str(path), len(symbols)) as writer:
        for _ in range(6):
            universe.atoms.positions = rng.uniform(0, 19, (60, 3))
            writer.write(universe.atoms)
    structure, frames, _ = _python(monkeypatch, path, topology)
    own_structure, own, _ = readers.read_trajectory(path, topology=topology)
    assert isinstance(own, io.NativeFrames) and [Path(p) for p in own.paths] == [path, topology]
    assert frames.paths == (path, topology)
    for index in range(6):
        _same(own[index], frames[index])
        _same(own.sites(index, [59, 3]), frames[index][[59, 3]])
    _same_structure(own_structure, structure)


def test_run_identity_is_the_bytes_as_the_store_digests_them(tmp_path) -> None:
    one, two = tmp_path / "a.xyz", tmp_path / "b.xyz"
    one.write_bytes(b"1\nLattice=\"1 0 0 0 1 0 0 0 1\"\nH 0 0 0\n")
    two.write_bytes(one.read_bytes())
    assert io.run_id([one]) == io.run_id([str(two)]) == stream_store.run_id(stream_store.sources_of(type("F", (), {"path": one})()))
    two.write_bytes(two.read_bytes().replace(b"H 0", b"H 1"))
    assert io.run_id([two]) != io.run_id([one])
    array = np.lib.format.open_memmap(tmp_path / "frames.npy", mode="w+", dtype=np.float32, shape=(4, 5, 3))
    array[:] = np.arange(60, dtype=np.float32).reshape(4, 5, 3)
    array.flush()
    held = np.load(tmp_path / "frames.npy", mmap_mode="r")
    assert io.run_id([held]) == stream_store.run_id(stream_store.sources_of(held))


def test_refusals_name_what_is_missing(tmp_path) -> None:
    path = tmp_path / "run.trr"
    path.write_bytes(b"\0" * 16)
    with pytest.raises(ValueError, match="read it in Python instead"):
        io.open_frames(str(path))
    plain = tmp_path / "plain.xyz"
    plain.write_text("1\nno cell here\nH 0 0 0\n")
    with pytest.raises(ValueError, match="names no Lattice"):
        io.open_frames(str(plain))
    with pytest.raises(FileNotFoundError):
        io.open_frames(str(tmp_path / "absent.extxyz"))


def _real(path: Path) -> Path:
    if not path.is_file():
        pytest.skip(f"{path} is not on this machine")
    return path


@pytest.mark.slow
def test_the_alf_300k_run_reads_as_python_reads_it(monkeypatch) -> None:
    path = _real(ALF_300K)
    structure, frames, properties = _python(monkeypatch, path)
    own_structure, own, own_properties = readers.read_trajectory(path)
    _same(own.starts, frames.starts)
    for index in np.unique(np.linspace(0, len(frames) - 1, 240).astype(int)):
        _same(own[index], frames[index])
    _same_structure(own_structure, structure)
    assert own_properties is None and properties is None


@pytest.mark.slow
def test_the_corpus_export_reads_as_python_reads_it(monkeypatch) -> None:
    path = _real(CORPUS)
    try:
        expected = _python(monkeypatch, path)
    except ValueError as refusal:
        with pytest.raises(ValueError, match="atom count"):
            readers.read_trajectory(path)
        assert "atom count" in str(refusal)
        return
    own = readers.read_trajectory(path)
    _same(own[1].starts, expected[1].starts)
    assert own[2].document(*expected[1].shape[:2]) == expected[2].document(*expected[1].shape[:2])


@pytest.mark.slow
def test_a_real_neb_xdatcar_reads_as_python_reads_it(monkeypatch) -> None:
    path = _real(NEB_XDATCAR)
    structure, frames, _ = _python(monkeypatch, path)
    own_structure, own, _ = readers.read_trajectory(path)
    _same(own[0 : len(own)], frames[0 : len(frames)])
    _same_structure(own_structure, structure)


@pytest.mark.slow
def test_the_million_site_xtc_reads_as_mdanalysis_reads_it(tmp_path) -> None:
    mda = pytest.importorskip("MDAnalysis")
    path = tmp_path / "M2.xtc"
    os.symlink(_real(BENCH / "M2.xtc"), path)
    theirs = mda.coordinates.XTC.XTCReader(str(path))
    own = io.open_frames(str(BENCH / "M2.xtc"))
    assert own.shape == (len(theirs), theirs.n_atoms, 3)
    for index in range(len(theirs)):
        _same(own[index], theirs[index].positions.astype(float))


def _dump_oracle(path: Path) -> tuple[list[int], list[np.ndarray]]:
    """A LAMMPS dump read in plain Python: each frame's ``float()`` positions placed by atom id."""
    starts, frames = [], []
    with path.open("rb") as handle:
        while True:
            at = handle.tell()
            if not handle.readline():
                return starts, frames
            starts.append(at)
            for _ in range(2):
                handle.readline()
            sites = int(handle.readline())
            for _ in range(5):
                handle.readline()
            if len(frames) < 3 or len(starts) % 16 == 0:
                rows = [handle.readline().split() for _ in range(sites)]
                frame = np.empty((sites, 3))
                for row in rows:
                    frame[int(row[0]) - 1] = [float(value) for value in row[3:6]]
                frames.append((len(starts) - 1, frame))
            else:
                for _ in range(sites):
                    handle.readline()


@pytest.mark.slow
def test_the_million_site_dump_reads_as_plain_python_reads_it() -> None:
    path = _real(BENCH / "M2.lammpstrj")
    starts, frames = _dump_oracle(path)
    own = io.open_frames(str(path))
    _same(own.starts, starts)
    for index, frame in frames:
        _same(own[index], frame)


@pytest.mark.slow
def test_the_million_site_structures_read_as_ase_reads_them(monkeypatch) -> None:
    from ase.io import read

    extxyz, data = _real(BENCH / "S2.extxyz"), _real(BENCH / "S2.data")
    structure, frames, _ = _python(monkeypatch, extxyz)
    own_structure, own, _ = readers.read_trajectory(extxyz)
    _same(own[0], frames[0])
    _same_structure(own_structure, structure)
    read_here = io.read_structure(str(data))
    atoms, bonds = _data_oracle(data)
    _same(read_here["cartesian"], atoms)
    _same(read_here["bonds"]["first"], bonds[:, 0])
    _same(read_here["bonds"]["second"], bonds[:, 1])
    theirs = read(str(data), format="lammps-data", atom_style="full")
    assert np.abs(read_here["cartesian"] - theirs.positions).max() < 1e-12
    _same(read_here["lattice"], theirs.cell.array)
    assert [read_here["symbols"][s] for s in read_here["species"]] == theirs.get_chemical_symbols()


def _data_oracle(path: Path) -> tuple[np.ndarray, np.ndarray]:
    """A ``full``-style data file's Atoms by id, ``float()`` of their text, and its Bonds as site pairs."""
    lines = path.read_text().splitlines()
    sites = int(next(line.split()[0] for line in lines if line.strip().endswith(" atoms")))
    count = int(next(line.split()[0] for line in lines if line.strip().endswith(" bonds")))
    start = next(at for at, line in enumerate(lines) if line.startswith("Atoms")) + 2
    rows = sorted((int(row[0]), [float(value) for value in row[4:7]]) for row in (line.split() for line in lines[start : start + sites]))
    first = next(at for at, line in enumerate(lines) if line.startswith("Bonds")) + 2
    bonds = np.array([[int(row[2]) - 1, int(row[3]) - 1] for row in (line.split() for line in lines[first : first + count])])
    return np.array([position for _, position in rows]), bonds
