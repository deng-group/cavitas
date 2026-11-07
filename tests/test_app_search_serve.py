import json
import subprocess
import sys
from pathlib import Path

import pytest

STRUCTURE = Path(__file__).parent / "data" / "Al_0co2_empty.cif"


@pytest.mark.heavy
def test_the_resident_search_answers_each_request_line_and_survives_a_bad_one():
    requests = [{"path": str(STRUCTURE)}, {"path": str(STRUCTURE.with_name("missing.cif"))}, {"nope": 1},
                {"path": str(STRUCTURE), "accuracy": "low"}]
    run = subprocess.run([sys.executable, "-m", "cavitas.studio.app_search", "--serve"], capture_output=True, text=True,
                         input="".join(json.dumps(request) + "\n" for request in requests), timeout=300)
    lines = [json.loads(line) for line in run.stdout.splitlines()]
    assert run.returncode == 0
    assert lines[0] == {"ready": True}
    assert [line["ok"] for line in lines[1:]] == [True, False, False, True]
    assert len(lines[1]["fields"]["cavities"]) == len(lines[4]["fields"]["cavities"]) == 8
    assert "not understood" in lines[3]["error"]


@pytest.mark.heavy
def test_the_resident_search_follows_a_run_through_its_frames(tmp_path):
    from ase.io import read, write

    atoms = read(STRUCTURE)
    frames = []
    for step in range(4):
        moved = atoms.copy()
        moved.positions += 0.04 * step
        frames.append(moved)
    run_path = tmp_path / "run.extxyz"
    write(run_path, frames)
    base = {"path": str(run_path), "frame": 0, "accuracy": "low"}
    requests = [base, {**base, "follow": [0, 2]}, {**base, "cachedTrack": 2}, {**base, "follow": [2, 4]},
                {**base, "track": True}]
    run = subprocess.run([sys.executable, "-m", "cavitas.studio.app_search", "--serve"], capture_output=True, text=True,
                         input="".join(json.dumps(request) + "\n" for request in requests), timeout=600)
    lines = [json.loads(line) for line in run.stdout.splitlines()]
    assert [line["ok"] for line in lines[1:]] == [True] * 5
    assert lines[3]["cavityTrack"]["pending"] is True
    track = lines[5]["cavityTrack"]
    names = sorted(cavity["label"] for cavity in lines[1]["fields"]["cavities"])
    for frame in track["frames"]:
        labels = []
        for cavity in frame:
            labels.append(cavity["label"])
        assert sorted(labels) == names


@pytest.mark.heavy
def test_a_run_whose_cell_changes_is_followed_each_frame_in_its_own_cell(tmp_path):
    import numpy as np
    from ase.io import read, write

    atoms = read(STRUCTURE)
    frames = []
    for step in range(3):
        moved = atoms.copy()
        moved.set_cell(atoms.cell.array * (1 + 0.01 * step), scale_atoms=True)
        frames.append(moved)
    run_path = tmp_path / "npt.extxyz"
    write(run_path, frames)
    base = {"path": str(run_path), "frame": 0, "accuracy": "low"}
    requests = [base, {**base, "follow": [0, 3]}, {**base, "track": True}]
    run = subprocess.run([sys.executable, "-m", "cavitas.studio.app_search", "--serve"], capture_output=True, text=True,
                         input="".join(json.dumps(request) + "\n" for request in requests), timeout=600)
    lines = [json.loads(line) for line in run.stdout.splitlines()]
    assert [line["ok"] for line in lines[1:]] == [True] * 3
    track = lines[3]["cavityTrack"]
    names = sorted(cavity["label"] for cavity in lines[1]["fields"]["cavities"])
    for index, frame in enumerate(track["frames"]):
        cell = frames[index].cell.array
        labels = []
        for cavity in frame:
            labels.append(cavity["label"])
            assert np.allclose(np.asarray(cavity["fractional"]) @ cell, cavity["cartesian"], atol=1e-3)
        assert sorted(labels) == names


def test_a_runs_bond_plan_keeps_a_bond_one_frame_stretches_past_its_cutoff(tmp_path):
    import numpy as np
    from ase.io import read, write
    from pymatgen.io.ase import AseAtomsAdaptor

    from cavitas.studio import app_search
    from cavitas.topology import _bonded_images

    atoms = read(STRUCTURE)
    first, second, _image = next(bond for bond in _bonded_images(AseAtomsAdaptor.get_structure(atoms))
                                 if atoms[bond[0]].symbol != "H" and atoms[bond[1]].symbol == "H")
    stretched = atoms.copy()
    away = stretched.get_distance(second, first, mic=True, vector=True)
    stretched.positions[second] -= 0.8 * away / np.linalg.norm(away)  # away from its partner
    run_path = tmp_path / "stretch.extxyz"
    write(run_path, [atoms, stretched])
    pair = (min(first, second), max(first, second))
    alone = {(min(a, b), max(a, b)) for a, b, _ in _bonded_images(AseAtomsAdaptor.get_structure(stretched))}
    assert pair not in alone
    plan = app_search.bond_plan(run_path)
    assert pair in plan
    # The pair is bonded in the stretched frame too, across the image nearest in that frame.
    structure = AseAtomsAdaptor.get_structure(stretched)
    bonds = {(a, b): image for a, b, image in app_search.planned_bonds(structure, plan)}
    a, b = pair
    reach = structure[b].coords + np.asarray(bonds[pair]) @ structure.lattice.matrix - structure[a].coords
    assert np.linalg.norm(reach) < 3.0
    assert app_search.bond_plan(STRUCTURE) is None


@pytest.mark.heavy
def test_a_killed_resident_search_closes_its_answers_and_leaves_no_workers(tmp_path):
    import signal
    import time

    from ase.io import read, write

    atoms = read(STRUCTURE)
    run_path = tmp_path / "run.extxyz"
    write(run_path, [atoms, atoms.copy()])
    serve = subprocess.Popen([sys.executable, "-m", "cavitas.studio.app_search", "--serve"], stdin=subprocess.PIPE,
                             stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    assert json.loads(serve.stdout.readline()) == {"ready": True}
    serve.stdin.write(json.dumps({"path": str(run_path), "frame": 0}) + "\n")
    serve.stdin.flush()
    assert json.loads(serve.stdout.readline())["ok"] is True
    workers = subprocess.run(["pgrep", "-P", str(serve.pid)], capture_output=True, text=True).stdout.split()
    assert workers, "the frame workers were started"
    serve.send_signal(signal.SIGKILL)
    began = time.monotonic()
    assert serve.stdout.read() == ""
    assert time.monotonic() - began < 2.0, "a worker held the answers' pipe open"
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        alive = [pid for pid in workers if subprocess.run(["kill", "-0", pid], capture_output=True).returncode == 0]
        if not alive:
            break
        time.sleep(0.5)
    assert not alive, f"workers {alive} outlived the search that started them"
