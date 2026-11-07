import io
from pathlib import Path

import numpy as np
import pytest

KEY = {"camera_angles": (180, 0, 0), "axes": {"at": "box bottom-left", "labels": "abc", "size": 224}, "theme": "print",
       "show_cavities": False}


def _framework():
    from pymatgen.core import Lattice, Structure

    return Structure(Lattice.from_parameters(10.0, 11.0, 12.0, 90, 100, 90), ["C", "O", "O"],
                     [[5, 5, 5], [6.16, 5, 5], [3.84, 5, 5]], coords_are_cartesian=True)


def _rgba(path: Path) -> np.ndarray:
    from PIL import Image

    return np.asarray(Image.open(path).convert("RGBA")).astype(int)


def test_save_axes_refuses_a_path_that_is_not_a_png_and_a_hidden_display(tmp_path):
    import cavitas

    with pytest.raises(ValueError, match="ends in .png"):
        cavitas.save_axes(None, tmp_path / "axes")
    with pytest.raises(ValueError, match="axes=False leaves it nothing"):
        cavitas.save_axes(None, tmp_path / "axes.png", axes=False)


@pytest.mark.heavy
def test_save_axes_refuses_a_printed_size_for_a_bare_cell(tmp_path):
    import cavitas

    with pytest.raises(ValueError, match="a bare cell draws none"):
        cavitas.save_axes(np.eye(3) * 10, tmp_path / "axes.png", size="89mm", dpi=600)


@pytest.mark.heavy
def test_the_key_is_the_triad_of_a_still_with_the_same_settings_and_nothing_else(chromium, tmp_path):
    import cavitas

    structure = _framework()
    settings = {**KEY, "camera_zoom": 0.3}  # the box small enough that the display beside it stays on the canvas
    with_axes = _rgba(cavitas.save_frames([structure], tmp_path / "with", size=(1000, 800), crop=False, **settings)[0])
    without = _rgba(cavitas.save_frames([structure], tmp_path / "without", size=(1000, 800), crop=False,
                                        **{**settings, "axes": False})[0])
    key = _rgba(cavitas.save_axes(structure, tmp_path / "axes.png", size=(1000, 800), margin=0, **settings))

    triad = np.any(with_axes != without, axis=2)
    rows, columns = np.nonzero(triad)
    assert not (triad & (without[..., 3] > 0)).any(), "the triad overlaps the scene, so this check cannot isolate it"
    cropped = with_axes[rows.min():rows.max() + 1, columns.min():columns.max() + 1]
    assert key.shape == cropped.shape
    assert np.count_nonzero(key[..., 3]) == np.count_nonzero(triad)
    assert np.count_nonzero(np.abs(key - cropped).max(axis=2) > 2) == 0
    assert np.count_nonzero(without[..., 3]) > 0, "the scene drew no atom, so the key had none to leave out"


@pytest.mark.heavy
def test_a_bare_cell_gives_the_key_of_the_structure_in_it_to_a_pixel(chromium, tmp_path):
    import cavitas

    structure = _framework()
    drawn = _rgba(cavitas.save_axes(structure, tmp_path / "structure.png", size=(500, 400), **KEY))
    bare = _rgba(cavitas.save_axes(structure.lattice.matrix, tmp_path / "cell.png", size=(500, 400), **KEY))
    assert np.abs(np.subtract(drawn.shape, bare.shape)).max() <= 1
    assert np.count_nonzero(bare[..., 3]) == pytest.approx(np.count_nonzero(drawn[..., 3]), rel=0.02)


@pytest.mark.heavy
def test_a_printed_key_has_the_scale_of_the_figure_drawn_without_axes(chromium, tmp_path):
    import cavitas
    from PIL import Image

    structure = _framework()
    no_axes = {**KEY, "axes": False}
    figure = cavitas.save_frames([structure], tmp_path / "printed", size="30mm", dpi=300, **no_axes)[0]
    raw_figure = cavitas.save_frames([structure], tmp_path / "raw", size=(1280, 960), scale=2, **no_axes)[0]
    raw_key = Image.open(cavitas.save_axes(structure, tmp_path / "raw.png", size=(1280, 960), scale=2, **KEY))
    key = Image.open(cavitas.save_axes(structure, tmp_path / "printed.png", size="30mm", dpi=300, **KEY))

    factor = Image.open(figure).width / Image.open(raw_figure).width
    assert Image.open(figure).width == round(30 / 25.4 * 300)
    assert abs(key.width - raw_key.width * factor) <= 1
    assert abs(key.height - raw_key.height * factor) <= 1
    assert key.info["dpi"] == pytest.approx((300, 300), abs=0.01)
