"""The two one-way doors out: a chemiscope map, and a file of frames."""

from __future__ import annotations

from pathlib import Path

import pytest

from cavitas.export.chemiscope import CAVITY_ELEMENT, MAPPED, chemiscope_input
from cavitas.export.store import read_jsonl
from cavitas.optimade import field

DATA = Path(__file__).resolve().parent / "data"


@pytest.fixture(scope="module")
def records(tmp_path_factory):
    """A real export of the two reference cells, one cavity each."""
    from cavitas.export import export, plan_for, read_directory

    root = tmp_path_factory.mktemp("views")
    export(
        read_directory(DATA),
        plan=plan_for("CO2", top_k=1),
        directory=root / "store",
        cache=root / "cache",
        workers=1,
    )
    return read_jsonl(root / "store" / "poses.jsonl")


# --- chemiscope --------------------------------------------------------------


@pytest.mark.heavy
def test_every_atom_of_every_structure_gets_one_shape_entry(records):
    """The trap this exporter exists to avoid.

    A per-atom shape parameter list is flat across every atom of every
    structure, in structure order. One entry too few and every cavity after it
    is drawn on the wrong atom, of the wrong structure, silently.
    """
    written = chemiscope_input(records, structures=DATA)
    atoms = sum(frame["size"] for frame in written["structures"])
    assert len(written["shapes"]["cavity"]["parameters"]["atom"]) == atoms
    assert len(written["properties"]["cavity_free_radius"]["values"]) == atoms


@pytest.mark.heavy
def test_a_cavity_is_a_pseudo_atom_at_the_centre_the_record_names(records):
    written = chemiscope_input(records, structures=DATA)
    for frame, entry in zip(written["structures"], records):
        poses = entry["attributes"][field("guest_poses")]
        assert frame["names"][-len(poses) :] == [CAVITY_ELEMENT] * len(poses)
        for offset, pose in enumerate(poses, start=len(poses)):
            index = frame["size"] - offset
            centre = [
                pose["translation"][axis] - pose["shift"][axis] for axis in range(3)
            ]
            assert [frame["x"][index], frame["y"][index], frame["z"][index]] == pytest.approx(
                centre, abs=1e-9
            )


@pytest.mark.heavy
def test_the_shape_radius_is_the_free_radius_and_a_framework_atom_has_none(records):
    written = chemiscope_input(records, structures=DATA)
    shapes = written["shapes"]["cavity"]["parameters"]["atom"]
    radii = written["properties"]["cavity_free_radius"]["values"]
    drawn = [shape["radius"] for shape in shapes if shape]
    assert drawn == [radius for radius in radii if radius]
    assert drawn, "the reference cells have cavities"
    assert all(radius > 1.0 for radius in drawn)


@pytest.mark.heavy
def test_the_map_opens_on_the_two_quantities_somebody_came_to_compare(records):
    written = chemiscope_input(records, structures=DATA)
    assert written["settings"]["map"] == {
        "x": {"property": "free_radius_max"},
        "y": {"property": "margin_min"},
    }
    assert set(written["properties"]) - {"cavity_free_radius"} <= set(MAPPED)
    assert written["properties"]["margin_min"]["target"] == "structure"
    assert written["properties"]["margin_min"]["units"] == "angstrom"


@pytest.mark.heavy
def test_the_description_names_the_tool_the_version_and_the_backend(records):
    import cavitas

    written = chemiscope_input(records, structures=DATA)
    assert cavitas.__version__ in written["meta"]["description"]
    assert "backend" in written["meta"]["description"]


def test_nothing_to_write_is_said_rather_than_written():
    with pytest.raises(ValueError, match="nothing to write"):
        chemiscope_input([], structures=DATA)


@pytest.mark.heavy
def test_the_exporter_does_not_need_chemiscope_installed(records):
    """It is a one-way door, not a dependency: a dictionary, and no import."""
    import sys

    assert "chemiscope" not in sys.modules
    chemiscope_input(records, structures=DATA)
    assert "chemiscope" not in sys.modules


# --- a movie -----------------------------------------------------------------




@pytest.fixture(scope="module")
def frames():
    """Two frames of one structure: the smallest thing that is a sequence."""
    import numpy as np
    from pymatgen.core import Lattice, Structure

    lattice = Lattice.cubic(9.0)
    return [
        Structure(lattice, ["C", "O", "O"], [[0.5, 0.5, 0.5], [0.6, 0.5, 0.5], [0.4, 0.5, 0.5]]),
        Structure(
            lattice,
            ["C", "O", "O"],
            [[0.5, 0.5, 0.5], [0.5, 0.6, 0.5], [0.5, 0.4, 0.5]],
        ),
    ]


@pytest.mark.heavy
def test_a_sequence_is_written_as_numbered_frames_and_as_a_gif(chromium, frames, tmp_path):
    import cavitas

    directory = cavitas.save_movie(frames, tmp_path / "stills", size=(200, 150), scale=1)
    assert sorted(path.name for path in Path(directory).iterdir()) == [
        "frame-00000.png",
        "frame-00001.png",
    ]

    gif = cavitas.save_movie(frames, tmp_path / "spin.gif", fps=4, size=(200, 150), scale=1)
    from PIL import Image

    with Image.open(gif) as image:
        assert image.n_frames == 2
        assert image.info["duration"] == 250, "the duration is the rate asked for"


def test_a_format_cavitas_does_not_write_is_refused_with_the_ones_it_does(frames, tmp_path):
    import cavitas

    with pytest.raises(ValueError, match="It does not write .avi"):
        cavitas.save_movie(frames, tmp_path / "spin.avi")


@pytest.mark.heavy
def test_a_still_of_a_frame_is_that_frame_and_not_the_morph_towards_it(chromium, tmp_path):
    """Three copies of one structure are three identical pictures.

    A step morphs between frames on screen; a picture taken a fixed moment
    after one caught it part way, and on this cell every frame after the first
    came out differing from the first by 146 and 207 pixels.
    """
    from PIL import Image, ImageChops
    from pymatgen.core import Structure

    import cavitas

    cell = Structure.from_file(DATA / "Al_0co2_empty.cif")
    written = cavitas.save_frames([cell] * 3, tmp_path / "same", size=(640, 480), scale=1, crop=False)
    with Image.open(written[0]) as first:
        for path in written[1:]:
            with Image.open(path) as later:
                assert ImageChops.difference(first, later).getbbox() is None, f"{path.name} is not frame 0's picture"


@pytest.mark.heavy
def test_stills_are_transparent_trimmed_and_registered_with_each_other(chromium, frames, tmp_path):
    """A figure of each frame: its own alpha, and one box for the sequence."""
    import cavitas
    from PIL import Image

    written = cavitas.save_frames(
        frames, tmp_path / "band", size=(200, 150), scale=1, name="{frame:02d}.png"
    )
    assert [path.name for path in written] == ["00.png", "01.png"]

    pictures = [Image.open(path) for path in written]
    assert {picture.mode for picture in pictures} == {"RGBA"}, "a still carries its own alpha"
    assert pictures[0].size == pictures[1].size, "frames trimmed apart no longer line up"
    assert pictures[0].size < (200, 150), "the window's empty margin is trimmed away"
    for picture in pictures:
        assert picture.getpixel((0, 0))[3] == 0, "the ground is transparent, not the page's colour"


def test_a_still_directory_cannot_be_named_like_a_file(frames, tmp_path):
    import cavitas

    with pytest.raises(ValueError, match="save_frames writes a directory"):
        cavitas.save_frames(frames, tmp_path / "band.png")
