"""The volume layer in a drawn picture (spec/rendering/volume-transparency.md).

The coverage of the order-independent blend is exact: over-compositing sheets of alphas ``a_i`` in any order covers
``1 - prod(1 - a_i)`` of a pixel, which is what depth peeling gives. Down the axis of two nested spherical shells a
ray crosses four sheets.
"""

from __future__ import annotations

import base64
import io

import numpy as np
import pytest

pytestmark = [pytest.mark.slow, pytest.mark.heavy]

EDGE = 12.0
OPACITY = 0.35


def _host():
    from pymatgen.core import Lattice, Structure

    # Two atoms on opposite corners frame the cell's centre, where the density's shells are and no atom is.
    return Structure(Lattice.cubic(EDGE), ["H", "H"], [[0.1, 0.1, 0.1], [0.9, 0.9, 0.9]])


def _field():
    import cavitas

    n = 48
    fractional = np.stack(np.meshgrid(*[np.arange(n) / n] * 3, indexing="ij"), -1)
    radius = np.linalg.norm((fractional - 0.5) * EDGE, axis=-1)
    return cavitas.Density(np.exp(-radius**2 / (2 * 1.5**2)), cell=np.eye(3) * EDGE)


def _rgb(png: bytes) -> np.ndarray:
    from PIL import Image

    return np.asarray(Image.open(io.BytesIO(png)).convert("RGB"), dtype=float)


def _centre(picture: np.ndarray) -> np.ndarray:
    row, column = picture.shape[0] // 2, picture.shape[1] // 2
    return picture[row - 1 : row + 2, column - 1 : column + 2].reshape(-1, 3).mean(axis=0)


OPTIONS = dict(size=(500, 500), theme="light", find_cavities_on_open=False, show_unit_cell=True,
               camera_projection="orthographic")


def _still(page) -> np.ndarray:
    return _rgb(page.still(density=1, transparent=False))


def test_volume_off_draws_the_picture_a_scene_without_one_draws(chromium):
    import cavitas

    with cavitas.stills(_host(), cavities=[], **OPTIONS) as page:
        plain = _still(page)
    with cavitas.stills(_host(), cavities=[], volume=_field(), **OPTIONS) as page:
        page.set(show_volume=False)
        off = _still(page)
    assert np.array_equal(plain, off)


def _coverage(page) -> float:
    """How much of the pixel at the picture's centre the layer covers: measured over a white and a black ground, with
    the layer off and on, so it holds whatever colour and shading the layer draws in."""
    centre = {}
    for ground in ("#ffffff", "#000000"):
        page.set(background_color=ground, show_volume=False)
        off = _centre(_still(page))
        page.set(show_volume=True)
        centre[ground] = (off, _centre(_still(page)))
    (white_off, white_on), (black_off, black_on) = centre["#ffffff"], centre["#000000"]
    channel = int(np.argmax(np.abs(white_off - black_off)))
    return 1 - (white_on[channel] - black_on[channel]) / (white_off[channel] - black_off[channel])


#: Down the shells' axis a ray crosses the outer level twice at 0.7 of the opacity and the inner level twice at all of it.
NESTED = 1 - (1 - 0.7 * OPACITY) ** 2 * (1 - OPACITY) ** 2


def test_nested_shells_give_the_exact_over_coverage_in_any_triangle_order(chromium):
    import cavitas
    from cavitas.studio.codec_blocks import _block

    view = cavitas.View(_host(), cavities=[], volume=_field(), volume_style={"mode": "surface", "levels": (0.1, 0.5)},
                        **{key: value for key, value in OPTIONS.items() if key != "size"})
    with cavitas.stills(view, size=OPTIONS["size"]) as page:
        assert abs(_coverage(page) - NESTED) < 0.02
        drawn = _still(page)

    rng = np.random.default_rng(0)
    for surface in view.document["volume"]["surfaces"]:
        order = None
        for key in ("positions", "normals"):
            raw = np.frombuffer(b"".join(base64.b64decode(chunk) for chunk in surface[key]["chunks"]), np.uint8)
            values = raw.reshape(4, -1).T.copy().view("<f4").reshape(-1, 3, 3)
            order = rng.permutation(len(values)) if order is None else order
            shuffled = values[order].reshape(-1, 3)
            surface[key] = _block(shuffled, "f32", shuffled.shape)
    with cavitas.stills(view, size=OPTIONS["size"]) as page:
        page.set(background_color="#000000")
        shuffled = _still(page)
    assert np.abs(shuffled - drawn).max() <= 2


def test_a_cavity_marker_in_front_never_erases_the_density_behind_it(chromium):
    import cavitas
    from cavitas.cavity.detection import Cavity

    marker = Cavity((0.5, 0.5, 0.5), (EDGE / 2,) * 3, 2.0, 0, "A")
    with cavitas.stills(_host(), cavities=[marker], volume=_field(), volume_style={"mode": "surface"}, **OPTIONS) as page:
        assert abs(_coverage(page) - NESTED) < 0.02
