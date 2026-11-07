import os
import io
import base64
from pathlib import Path

import numpy as np
import pytest


def _co2_in_a_box():
    from pymatgen.core import Lattice, Structure

    return Structure(Lattice.cubic(10.0), ["C", "O", "O"], [[5, 5, 5], [6.16, 5, 5], [3.84, 5, 5]],
                     coords_are_cartesian=True)


def _rgba(png: bytes) -> np.ndarray:
    from PIL import Image

    return np.asarray(Image.open(io.BytesIO(png)).convert("RGBA"))


def test_marks_take_only_the_picture_keywords():
    from cavitas.studio.still_page import mark_fields

    with pytest.raises(TypeError, match="marks take arrows"):
        mark_fields({}, bonds=[])
    assert mark_fields({}) == {}


@pytest.mark.heavy
def test_one_page_gives_the_box_the_scene_and_the_axis_display_apart(chromium):
    import cavitas

    with cavitas.stills(_co2_in_a_box(), size=(400, 300), show_cavities=False, theme="light", camera_zoom=0.3, show_unit_cell=True,
                        camera_angles=(0.3, 0.5, 0), axes={"labels": "xyz", "at": [0, 0, 0]}) as page:
        left, top, right, bottom = page.cell_box()
        scene = _rgba(page.still(density=2, axes=False))
        triad = _rgba(page.still(density=2, axes="only"))
        assert "SwiftShader" in page.gpu or page.gpu
    assert scene.shape == (600, 800, 4)
    rows, columns = np.nonzero(scene[:, :, 3] > 8)
    # The drawn box is the projected one, give or take its one-pixel line and the antialiased fringe.
    assert abs(columns.min() / 2 - left) < 1.5 and abs(columns.max() / 2 - right) < 1.5
    assert abs(rows.min() / 2 - top) < 1.5 and abs(rows.max() / 2 - bottom) < 1.5
    assert triad.shape[0] < 300 and triad.shape[1] < 300 and (triad[:, :, 3] > 0).any()


@pytest.mark.heavy
def test_marks_handed_to_an_open_page_are_inked_without_a_new_page(chromium):
    import cavitas

    with cavitas.stills(_co2_in_a_box(), size=(400, 300), show_cavities=False, theme="light") as page:
        bare = _rgba(page.still(density=1, axes=False))
        page.marks(atom_text={0: "A"})
        marked = _rgba(page.still(density=1, axes=False))
        texts = page.painted()["atom_text"]["texts"]
    assert [text["site"] for text in texts] == [0]
    assert (np.abs(marked.astype(int) - bare.astype(int)).max(axis=2) > 32).sum() > 10


@pytest.mark.heavy
def test_a_parts_border_is_whole_at_a_density_that_leaves_a_fraction_of_a_pixel(chromium):
    """At 3.149 device pixels per CSS pixel a 400 px canvas is 1259.6 px: three floors that and rounds the viewport,
    and a parts depth sized from the rounded one dropped half of each border (cavitas plan 019)."""
    import cavitas

    def black(density: float) -> float:
        with cavitas.stills(_co2_in_a_box(), size=(400, 300), show_cavities=False, theme="light", axes=False,
                            parts={"co2": {"sites": [0, 1, 2], "edge_through": "parts", "edge_color": "#000000"}}) as page:
            picture = _rgba(page.still(density=density))
        inked = (picture[:, :, 3] > 200) & (picture[:, :, :3].max(axis=2) < 40)
        return inked.sum() / density**2

    whole, fractional = black(3.15), black(3.149)
    assert whole > 0 and abs(fractional - whole) / whole < 0.03


@pytest.mark.heavy
def test_a_set_kept_as_documents_stands_on_the_member_asked_for(chromium):
    import cavitas
    from pymatgen.core import Lattice, Structure

    lattice = Lattice.cubic(10.0)
    members = [Structure(lattice, [symbol], [[x, 5, 5]], coords_are_cartesian=True)
               for symbol, x in (("C", 2.0), ("N", 5.0), ("O", 8.0))]
    view = cavitas.View(members, show_cavities=False)
    assert view.storage == "documents"
    with cavitas.stills(view, size=(300, 300), frame=2) as page:
        points = np.asarray(page._tab.evaluate("window.cavitas.points()"), float)
    assert np.isclose(points[:, 0], 8.0).any() and not np.isclose(points[:, 0], 2.0).any()


@pytest.mark.heavy
def test_a_still_larger_than_the_browser_buffer_has_exact_requested_pixels(chromium):
    import cavitas

    with cavitas.stills(_co2_in_a_box(), size=(890, 740), theme="light", show_cavities=False, axes=False) as page:
        picture = _rgba(page.still(density=8))
    assert picture.shape == (5920, 7120, 4)
    assert (picture[:, :, 3] > 4).any()


@pytest.mark.heavy
def test_forced_tiles_join_the_same_pixels_as_one_buffer(chromium):
    import cavitas

    with cavitas.stills(_co2_in_a_box(), size=(300, 220), theme="light", show_cavities=False,
                        show_unit_cell=True, axes=False) as page:
        whole = _rgba(page.still(density=2, axes=False))
        uri = page._tab.evaluate("async () => window.cavitas.capture({scale:1, transparent:true, crop:false,"
                                 " margin:8, density:2, part:'scene', tileSize:128})")
        tiled = _rgba(base64.b64decode(uri.split(",", 1)[1]))
    assert whole.shape == tiled.shape
    assert np.abs(whole.astype(np.int16) - tiled.astype(np.int16)).max() <= 2


@pytest.mark.heavy
def test_fill_frames_the_painted_extent_with_margin(chromium):
    import cavitas

    with cavitas.stills(_co2_in_a_box(), size=(400, 300), theme="light", show_cavities=False,
                        show_unit_cell=True, axes=False, camera_zoom=0.2) as page:
        picture = _rgba(page.still(density=2, fill=True, margin=10, axes=False))
    rows, columns = np.nonzero(picture[:, :, 3] > 4)
    gaps = (columns.min(), rows.min(), picture.shape[1] - 1 - columns.max(), picture.shape[0] - 1 - rows.max())
    assert all(gap >= 18 for gap in gaps)
    assert min(gaps) <= 24


@pytest.mark.heavy
@pytest.mark.skipif(not Path(os.environ.get("CAVITAS_MIXED_CIF", "/nonexistent/CoNi-mixed-occupancy.cif")).is_file(),
                    reason="the local mixed-occupancy CIF is absent")
def test_fill_frames_the_mixed_occupancy_cif_at_print_resolution(chromium):
    import cavitas
    from pymatgen.core import Structure

    source = Path(os.environ.get("CAVITAS_MIXED_CIF", "/nonexistent/CoNi-mixed-occupancy.cif"))
    with cavitas.stills(Structure.from_file(source), size=(618, 514), show_unit_cell=True,
                        theme="light", cavities=False, axes="bottom-left", fog=0) as page:
        picture = _rgba(page.still(density=4, fill=True, margin=12, axes=False))
    rows, columns = np.nonzero(picture[:, :, 3] > 4)
    gaps = (columns.min(), rows.min(), picture.shape[1] - 1 - columns.max(), picture.shape[0] - 1 - rows.max())
    assert picture.shape == (2056, 2472, 4)
    assert all(gap >= 44 for gap in gaps)
    assert min(gaps) <= 56
