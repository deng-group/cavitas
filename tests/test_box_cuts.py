"""`View(box=...)`, `box_cuts` and `quiet_box` (`cavitas/studio/box.py`): where a lattice box cuts, from Python."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest

pytest.importorskip("pymatgen")

from pymatgen.core import Lattice, Structure  # noqa: E402

import cavitas  # noqa: E402
from cavitas.studio.box import placement  # noqa: E402

pytestmark = pytest.mark.heavy

DATA = Path(__file__).resolve().parent / "data"


@pytest.fixture(scope="module")
def alf() -> Structure:
    return Structure.from_file(DATA / "Al_0co2_empty.cif")


def test_box_takes_a_corner_or_atoms_and_refuses_what_reads_both_ways(alf):
    assert cavitas.View(alf, box=(0.1, 0.37, 0.62)).document["style"]["window"]["origin"] == [0.1, 0.37, 0.62]
    assert cavitas.View(alf, box={"corner": (0.1, 0.37, 0.62), "tolerance": 0}).document["style"]["window"]["tolerance"] == 0
    assert cavitas.View(alf, box={"sites": [3]}).document["windowAnchor"] == {"sites": [3]}
    assert cavitas.View(alf, box=[3]).document["windowAnchor"] == {"sites": [3]}
    with pytest.raises(ValueError, match="a list of indices"):
        cavitas.View(alf, box=[0.1, 0.37, 0.62])
    with pytest.raises(ValueError, match="give box only"):
        cavitas.View(alf, box=(0, 0, 0), window={"origin": (0, 0, 0)})
    with pytest.raises(ValueError, match="finite"):
        cavitas.View(alf, box=(float("nan"), 0, 0))
    with pytest.raises(ValueError, match="'corner'"):
        cavitas.box_cuts(alf, {"corner": (0, 0, 0), "sites": [1]})


def test_box_cuts_draws_every_atom_once_and_names_each_cut(alf):
    report = cavitas.box_cuts(alf, {"corner": (0.1, 0.37, 0.62)})
    assert [atom["site"] for atom in report["atoms"]] == list(range(len(alf)))
    assert report["summary"] == {"atoms": len(alf), "moved": sum(a["moved"] for a in report["atoms"]), "cut": len(report["cut"])}
    for bond in report["cut"]:
        assert bond["images"][0] != bond["images"][1] or bond["faces"]
        assert bond["faces"] and all(face[0] in "abc" and face[1] in "+-" for face in bond["faces"])
    for atom in report["atoms"]:
        assert atom["beyond_A"] < report["box"]["tolerance"] + 1e-9


def test_the_tolerance_does_not_depend_on_the_order_the_sites_come_in():
    lattice = Lattice.cubic(10.0)
    forward = Structure(lattice, ["C", "C"], [[0.45, 0.5, 0.5], [0.55, 0.5, 0.5]])
    backward = Structure(lattice, ["C", "C"], [[0.55, 0.5, 0.5], [0.45, 0.5, 0.5]])
    drawn = []
    for structure in (forward, backward):
        document = cavitas.View(structure).document
        window = {"origin": [-0.5, 0.0, 0.0], "offset": [0.0, 0.0, 0.0], "tolerance": 1.0}
        images = placement(document, window, np.asarray([site["cartesian"] for site in document["sites"]]))
        drawn.append(sorted(round(float(site.frac_coords[0] + image[0]), 6) for site, image in zip(structure, images)))
    assert drawn[0] == drawn[1] == [-0.55, -0.45]


def test_a_guest_is_drawn_whole_in_the_image_its_centroid_is_in():
    # A CO2 lying in the face a = 0, its atoms 1e-5 of a cell either side of it.
    structure = Structure(Lattice.cubic(10.0), ["Zr", "C", "O", "O"],
                          [[0.25, 0.25, 0.25], [1e-5, 0.5, 0.5], [-1e-5, 0.5, 0.617], [1e-5, 0.5, 0.383]])
    view = cavitas.View(structure, guest_indices=[1, 2, 3])
    cartesian = np.asarray([site["cartesian"] for site in view.document["sites"]])
    for tolerance in (0.0, 1.0):
        window = {"origin": [0.0, 0.0, 0.0], "offset": [0.0, 0.0, 0.0], "tolerance": tolerance}
        assert placement(view.document, window, cartesian)[1:].tolist() == [[0, 0, 0]] * 3
    report = cavitas.box_cuts(view, {"corner": (0.5, 0, 0), "tolerance": 0})
    assert [atom["image"] for atom in report["atoms"][1:]] == [[1, 0, 0]] * 3
    assert not [bond for bond in report["cut"] if set(bond["sites"]) <= {1, 2, 3}]


def test_box_guests_picks_which_image_a_guest_lying_in_a_face_is_drawn_in():
    structure = Structure(Lattice.cubic(10.0), ["Zr", "C", "O", "O"],
                          [[0.25, 0.25, 0.25], [1e-5, 0.5, 0.5], [-1e-5, 0.5, 0.617], [1e-5, 0.5, 0.383]])
    guest_images = {}
    for name, guests in {"low": None, "high": "high", "step": (0, 1, 0), "named": {"sites": [2], "side": "high"},
                         "other": {"sites": [0], "side": "high"}, "last": ["high", {"sites": [1], "image": (0, 0, -1)}]}.items():
        view = cavitas.View(structure, guest_indices=[1, 2, 3], box={"guests": guests})
        window = view.document["style"]["window"]
        assert ("guests" in window) == (guests is not None)
        guest_images[name] = cavitas.box_cuts(view, {"guests": guests})["atoms"][1]["image"]
        assert window["origin"] == [0.0, 0.0, 0.0]
    assert guest_images == {"low": [0, 0, 0], "high": [1, 0, 0], "step": [0, 1, 0], "named": [1, 0, 0],
                            "other": [0, 0, 0], "last": [0, 0, -1]}
    for wrong, match in (("middle", "'low' or 'high'"), ((1.5, 0, 0), "guests"), ({"image": (1, 0)}, "3 integers"),
                         ({"sites": [-1]}, "atom indices"), ({"face": "a"}, "takes 'sites'")):
        with pytest.raises(ValueError, match=match):
            cavitas.View(structure, guest_indices=[1, 2, 3], box={"guests": wrong})


def test_quiet_box_cuts_no_more_than_other_boxes_and_holds_kept_atoms_inside(alf):
    quiet = cavitas.quiet_box(alf)
    for corner in [(0.0, 0.0, 0.0), (0.1, 0.37, 0.62), (0.25, 0.5, 0.75)]:
        assert quiet["cut"] <= cavitas.box_cuts(alf, {"corner": corner})["summary"]["cut"]
    assert quiet["cut"] == cavitas.box_cuts(alf, quiet["box"])["summary"]["cut"]
    assert set(quiet["planes"]) == {"a", "b", "c"}
    kept = cavitas.quiet_box(alf, keep=[0], clearance=1.0)
    atom = cavitas.box_cuts(alf, kept["box"])["atoms"][0]
    corner = np.asarray(kept["box"]["corner"])
    spacing = 1 / np.linalg.norm(np.linalg.inv(alf.lattice.matrix), axis=0)
    inner = np.minimum(np.asarray(atom["fractional"]) - corner, corner + 1 - np.asarray(atom["fractional"])) * spacing
    assert inner.min() >= 1.0
    with pytest.raises(ValueError, match="the closest reached"):
        cavitas.quiet_box(alf, keep=list(range(len(alf))), clearance=2.9)
