"""The app's cavity commands, called as a feature's are and in the process the app keeps."""

import json
import os
import signal
import subprocess
import sys
import time
from itertools import count
from pathlib import Path

import numpy as np
import pytest

from cavitas.feature import Job, Run, call
from cavitas.studio import app_search

STRUCTURE = Path(__file__).parent / "data" / "Al_0co2_empty.cif"
snapshots = count()


def run_of(images):
    positions = np.stack([image.get_positions() for image in images])
    cells = np.stack([image.cell.array for image in images])
    return Run("run", next(snapshots), 0, images[0].get_chemical_symbols(), positions, cells)


def moving(scale=0.0, frames=4):
    """The framework drifting, its cell growing by ``scale`` a frame."""
    from ase.io import read

    atoms = read(STRUCTURE)
    images = []
    for step in range(frames):
        image = atoms.copy()
        image.positions += 0.04 * step
        image.set_cell(atoms.cell.array * (1 + scale * step), scale_atoms=True)
        images.append(image)
    return images


def asked(command, run, **parameters):
    return call(command, run, Job(), parameters).values


def direct(structure, bonds=None):
    """The fields of the same search as a notebook runs it."""
    from cavitas.studio.document import build_scene_document
    from cavitas.studio.scene_search import forget_searches, search_cavities

    forget_searches()
    analysis = search_cavities(structure, bonds=bonds, accuracy="low")
    document = build_scene_document(structure, cavities=analysis, bonds=bonds)
    return json.loads(json.dumps({key: document[key] for key in app_search.FIELDS if key in document}, default=float))


def described(fields):
    cavities = []
    for cavity in fields["cavities"]:
        cavities.append((cavity["label"], cavity["label"][0], round(cavity["radius"], 9), *(np.round(cavity["fractional"], 3) % 1)))
    return cavities


@pytest.mark.heavy
def test_a_structures_cavities_are_those_a_notebook_finds():
    from pymatgen.core import Structure
    from pymatgen.io.ase import AseAtomsAdaptor

    structure = Structure.from_file(STRUCTURE)
    run = run_of([AseAtomsAdaptor.get_atoms(structure)])
    fields = asked("search", run)["fields"]
    assert fields == direct(app_search._structure(run, 0))
    # Which of two copies of a cavity a symmetric crystal names first hangs on a coordinate's last bit.
    assert sorted(cavity[1:] for cavity in described(fields)) == sorted(cavity[1:] for cavity in described(direct(structure)))


@pytest.mark.heavy
def test_what_was_moved_on_screen_is_searched_where_it_is():
    from pymatgen.core import Structure
    from pymatgen.io.ase import AseAtomsAdaptor

    structure = Structure.from_file(STRUCTURE)
    before = AseAtomsAdaptor.get_atoms(structure)
    moved = [index for index, site in enumerate(structure) if site.specie.symbol == "H"][0]
    structure.translate_sites([moved], [0.3, 0.2, 0.1], frac_coords=False)
    fields = asked("search", run_of([AseAtomsAdaptor.get_atoms(structure)]))["fields"]
    assert described(fields) == described(direct(structure))
    assert described(fields) != described(asked("search", run_of([before]))["fields"])


@pytest.mark.heavy
@pytest.mark.parametrize("scale", [0.0, 0.01])
def test_a_run_is_followed_each_frame_in_its_own_cell(scale):
    images = moving(scale)
    run = run_of(images)
    fields = asked("search", run, frame=1)["fields"]
    assert asked("follow", run, frame=1, start=0, end=2) == {"kept": 1, "count": 4}
    assert asked("link", run, frame=1, end=2)["cavityTrack"]["pending"] is True
    asked("follow", run, frame=1, start=2, end=4)
    track = asked("link", run, frame=1)["cavityTrack"]
    names = sorted(cavity["label"] for cavity in fields["cavities"])
    assert track["reference"] == 1 and len(track["frames"]) == 4
    for image, frame in zip(images, track["frames"]):
        assert sorted(cavity["label"] for cavity in frame) == names
        for cavity in frame:
            assert np.allclose(np.asarray(cavity["fractional"]) @ image.cell.array, cavity["cartesian"], atol=1e-3)


def test_one_frame_has_nothing_to_follow():
    with pytest.raises(ValueError, match="one frame"):
        asked("link", run_of(moving(frames=1)))


def test_a_runs_bond_plan_keeps_a_bond_one_frame_stretches_past_its_cutoff():
    from ase.io import read
    from pymatgen.io.ase import AseAtomsAdaptor

    from cavitas.topology import _bonded_images

    atoms = read(STRUCTURE)
    first, second, _image = next(bond for bond in _bonded_images(AseAtomsAdaptor.get_structure(atoms))
                                 if atoms[bond[0]].symbol != "H" and atoms[bond[1]].symbol == "H")
    stretched = atoms.copy()
    away = stretched.get_distance(second, first, mic=True, vector=True)
    stretched.positions[second] -= 0.8 * away / np.linalg.norm(away)  # away from its partner
    pair = (min(first, second), max(first, second))
    alone = {(min(a, b), max(a, b)) for a, b, _ in _bonded_images(AseAtomsAdaptor.get_structure(stretched))}
    assert pair not in alone
    plan = app_search.bond_plan(run_of([atoms, stretched]), Job())
    assert pair in plan
    # The pair is bonded in the stretched frame too, across the image nearest in that frame.
    structure = AseAtomsAdaptor.get_structure(stretched)
    bonds = {(a, b): image for a, b, image in app_search.planned_bonds(structure, plan)}
    a, b = pair
    reach = structure[b].coords + np.asarray(bonds[pair]) @ structure.lattice.matrix - structure[a].coords
    assert np.linalg.norm(reach) < 3.0
    assert app_search.bond_plan(run_of([atoms]), Job()) is None


class Resident:
    """The process the app keeps, as the app starts it."""

    def __init__(self, folder):
        self.folder, self.number = folder, 0
        environment = {**os.environ, "PYTHONPATH": str(Path(__file__).parents[1])}
        self.process = subprocess.Popen([sys.executable, "-m", "cavitas.feature_worker", "cavitas.studio.app_search"], env=environment,
                                        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
        self.say("initialize", protocol=1, cavitas="0")
        assert self.answer(1)["result"]["commands"] == ["follow", "link", "search"]

    def say(self, method, **params):
        self.number += 1
        self.write(id=self.number, method=method, params=params)
        return self.number

    def write(self, **message):
        self.process.stdin.write(json.dumps({"jsonrpc": "2.0", **message}) + "\n")
        self.process.stdin.flush()

    def answer(self, number):
        for line in self.process.stdout:
            message = json.loads(line)
            if message.get("id") == number:
                return message
        raise AssertionError("the process ended")

    def run(self, run, command, **parameters):
        names = list(dict.fromkeys(run.symbols))
        np.save(self.folder / "positions.npy", run.positions)
        np.save(self.folder / "cells.npy", run.cells)
        np.save(self.folder / "species.npy", np.array([names.index(symbol) for symbol in run.symbols], dtype="<u2"))
        return self.say("run", command=command, parameters=parameters, run=run.id, snapshot=run.snapshot, first=0, last=len(run.positions) - 1,
                        symbols=names, folder=str(self.folder), positions="positions.npy", cells="cells.npy", species="species.npy")


@pytest.fixture
def resident(tmp_path):
    resident = Resident(tmp_path)
    yield resident
    resident.process.kill()
    resident.process.wait()


@pytest.mark.heavy
def test_the_process_answers_as_the_function_does(resident):
    run = run_of(moving())
    answer = resident.answer(resident.run(run, "search", frame=0, accuracy="low"))["result"]
    assert answer["values"]["fields"] == json.loads(json.dumps(asked("search", run)["fields"]))
    refused = resident.answer(resident.run(run, "search", frame=9))["error"]
    assert refused["message"] == "ValueError: frame 9 is not among the frames given, 0 to 3"


@pytest.mark.heavy
def test_a_search_cancelled_halfway_stops_and_the_next_is_answered(resident):
    from ase.io import read

    large = read(STRUCTURE).repeat((2, 2, 2))
    large.positions += np.random.default_rng(0).normal(0, 0.01, large.positions.shape)
    number = resident.run(run_of([large]), "search")
    time.sleep(0.5)
    began = time.monotonic()
    resident.write(method="cancel", params={"id": number})
    assert resident.answer(number)["error"] == {"code": -32800, "message": "cancelled"}
    assert time.monotonic() - began < 1
    assert "result" in resident.answer(resident.run(run_of(moving(frames=1)), "search"))


@pytest.mark.heavy
@pytest.mark.skipif(sys.platform == "win32", reason="signals and pgrep")
def test_a_killed_process_closes_its_answers_and_leaves_no_workers(resident):
    assert "result" in resident.answer(resident.run(run_of(moving(frames=2)), "search"))
    process = resident.process
    workers = subprocess.run(["pgrep", "-P", str(process.pid)], capture_output=True, text=True).stdout.split()
    assert workers, "the frame workers were started"
    process.send_signal(signal.SIGKILL)
    began = time.monotonic()
    assert process.stdout.read() == ""
    assert time.monotonic() - began < 2.0, "a worker held the answers' pipe open"
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        alive = [pid for pid in workers if subprocess.run(["kill", "-0", pid], capture_output=True).returncode == 0]
        if not alive:
            break
        time.sleep(0.5)
    assert not alive, f"workers {alive} outlived the search that started them"
