"""The frame card read back: a file's digest and frame, the view, and the refusals (`spec/panel/frame-card.md`)."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest
from ase import Atoms
from ase.io import write

import cavitas
from cavitas.studio.frame_card import file_digest, read_card, trajectory_source


@pytest.fixture
def band(tmp_path):
    images = [
        Atoms("COO", positions=[[5, 5, 5 + shift], [5, 5, 3.84 + shift], [5, 5, 6.16 + shift]], cell=[10, 10, 10], pbc=True)
        for shift in (0.0, 0.4, 0.8)
    ]
    path = tmp_path / "band.extxyz"
    write(path, images, format="extxyz")
    return path


def _card(path, sha256: str, extra: str = "") -> str:
    return f"cavitas frame v1\nfile     cluster:{path}\nsha256   {sha256}\nframe    2 of 3\n{extra}"


@pytest.mark.heavy
def test_a_trajectory_read_from_a_file_carries_it_and_a_card_opens_on_its_frame(band) -> None:
    view = cavitas.View(cavitas.Trajectory.read(band))
    assert view.document["source"]["path"] == str(band)
    assert view.document["source"]["sha256"] == file_digest(band)
    assert view.document["source"]["frames"] == 3

    card = _card(
        band,
        file_digest(band),
        "title    CO2 sliding\nselect   #0 C, #2 O (cell 0 0 1)\n"
        'view     camera_zoom=1.4, cut={"hkl": (0, 0, 1), "distance": 1.5}\n',
    )
    opened = cavitas.View(card)
    assert opened.document["frames"]["start"] == 2
    assert opened.document["picked"] == [{"site": 0, "image": [0, 0, 0]}, {"site": 2, "image": [0, 0, 1]}]
    assert opened.title == "CO2 sliding"
    assert opened.document["style"]["cut"] == {"hkl": [0.0, 0.0, 1.0], "distance": 1.5}


def test_a_file_changed_since_the_card_was_copied_is_refused_with_both_digests(band) -> None:
    with pytest.raises(ValueError, match="has changed since the card was copied"):
        read_card(_card(band, "0" * 64))


def test_a_card_from_a_scene_built_in_memory_opens_nothing_and_says_where_it_was_launched() -> None:
    card = "cavitas frame v1\nfrom     script cluster:/runs/show.py:12\nline     cavitas.View(images)\nframe    2 of 3\n"
    with pytest.raises(ValueError, match=r"built in memory.*script cluster:/runs/show.py:12"):
        read_card(card)


@pytest.mark.heavy
def test_a_script_names_itself_and_the_line_that_built_the_view(tmp_path) -> None:
    script = tmp_path / "show.py"
    script.write_text("import json\nfrom cavitas.studio.frame_card import launch_document\nprint(json.dumps(launch_document()))\n")
    # The checkout under test, not whichever cavitas the interpreter has installed.
    env = {**os.environ, "PYTHONPATH": os.pathsep.join(filter(None, [str(Path(__file__).resolve().parents[1]), os.environ.get("PYTHONPATH")]))}
    launched = json.loads(subprocess.run([sys.executable, str(script)], capture_output=True, text=True, check=True, env=env).stdout)
    assert (launched["kind"], launched["path"], launched["line"]) == ("script", str(script), 3)
    assert launched["code"] == "print(json.dumps(launch_document()))"


@pytest.mark.heavy
def test_a_notebook_names_its_file_and_a_short_cell_whole_a_long_one_by_its_last_line() -> None:
    from IPython.core.interactiveshell import InteractiveShell

    shell = InteractiveShell.instance()
    try:
        shell.user_ns["__vsc_ipynb_file__"] = "/runs/display/turns.ipynb"
        shell.run_cell("from cavitas.studio.frame_card import launch_document\nshort = launch_document()", store_history=True)
        shell.run_cell("a = 1\nb = 2\nc = 3\nlong = launch_document()", store_history=True)
        short, long = shell.user_ns["short"], shell.user_ns["long"]
    finally:
        InteractiveShell.clear_instance()
    assert (short["kind"], short["path"]) == ("notebook", "/runs/display/turns.ipynb")
    assert short["code"] == "from cavitas.studio.frame_card import launch_document\nshort = launch_document()"
    assert long["code"] == "long = launch_document()  (last of 4 lines)"


def test_a_source_that_is_not_the_frames_file_is_refused(band) -> None:
    with pytest.raises(ValueError, match="holds 3 frames of 3 sites"):
        trajectory_source(band, np.zeros((5, 3, 3)))
    assert trajectory_source(band, np.zeros((3, 3, 3)))["frames"] == 3
