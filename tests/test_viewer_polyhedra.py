"""Coordination polyhedra: which sites get one, and what shape it comes out."""

from __future__ import annotations

import json

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

from cavitas.studio.document import build_scene_document
from cavitas.studio.molecules import molecule_geometry
from cavitas.studio.polyhedra import coordination_polyhedra, validate_elements


def _octahedron() -> Structure:
    """One aluminium with six oxygens around it, well inside a large cell."""
    centre = np.array([0.5, 0.5, 0.5])
    arms = np.eye(3) * 0.19
    coords = [centre] + [centre + sign * arm for arm in arms for sign in (1, -1)]
    return Structure(Lattice.cubic(10.0), ["Al"] + ["O"] * 6, coords)


def _polyhedra(structure: Structure, **options) -> list[dict]:
    geometry = molecule_geometry(structure, 0.2, 3.0, ())
    symbols = [site.species.elements[0].symbol for site in structure]
    return coordination_polyhedra(structure, geometry, symbols=symbols, **options)


def test_a_metal_with_six_neighbours_encloses_an_octahedron() -> None:
    solids = _polyhedra(_octahedron())
    assert len(solids) == 1
    solid = solids[0]
    assert solid["site"] == 0
    assert solid["symbol"] == "Al"
    assert len(solid["vertices"]) == 6
    # Eight faces, which is what a convex hull of six octahedral points is.
    assert len(solid["faces"]) == 8


def test_every_face_is_wound_so_its_normal_points_out_of_the_solid() -> None:
    solid = _polyhedra(_octahedron())[0]
    vertices = np.asarray(solid["vertices"])
    centroid = vertices.mean(axis=0)
    for face in solid["faces"]:
        first, second, third = (vertices[index] for index in face)
        normal = np.cross(second - first, third - first)
        assert float(normal @ (first - centroid)) > 0


def test_the_light_elements_of_a_linker_are_left_as_atoms() -> None:
    """Carbon is bonded to plenty and is never a node; only the metal is."""
    structure = Structure(
        Lattice.cubic(10.0),
        ["C", "H", "H", "H", "H"],
        [
            [0.5, 0.5, 0.5],
            [0.56, 0.56, 0.56],
            [0.44, 0.44, 0.56],
            [0.44, 0.56, 0.44],
            [0.56, 0.44, 0.44],
        ],
    )
    assert _polyhedra(structure) == []


def test_a_node_named_outright_is_built_whatever_element_it_is() -> None:
    structure = Structure(
        Lattice.cubic(10.0),
        ["C", "H", "H", "H", "H"],
        [
            [0.5, 0.5, 0.5],
            [0.56, 0.56, 0.56],
            [0.44, 0.44, 0.56],
            [0.44, 0.56, 0.44],
            [0.56, 0.44, 0.44],
        ],
    )
    solids = _polyhedra(structure, elements=["C"])
    assert [solid["symbol"] for solid in solids] == ["C"]
    assert len(solids[0]["faces"]) == 4


def test_a_guest_is_never_a_node() -> None:
    structure = _octahedron()
    assert _polyhedra(structure, guest_indices=[0]) == []


def test_too_few_neighbours_leaves_the_site_as_its_atoms() -> None:
    structure = Structure(
        Lattice.cubic(10.0),
        ["Al", "O", "O"],
        [[0.5, 0.5, 0.5], [0.69, 0.5, 0.5], [0.31, 0.5, 0.5]],
    )
    assert _polyhedra(structure) == []


def test_flat_coordination_encloses_nothing_and_is_refused() -> None:
    """Four oxygens in one plane make a square, not a solid, and Qhull says so."""
    structure = Structure(
        Lattice.cubic(10.0),
        ["Al", "O", "O", "O", "O"],
        [
            [0.5, 0.5, 0.5],
            [0.69, 0.5, 0.5],
            [0.31, 0.5, 0.5],
            [0.5, 0.69, 0.5],
            [0.5, 0.31, 0.5],
        ],
    )
    assert _polyhedra(structure) == []


def test_a_node_on_a_cell_face_is_completed_across_it() -> None:
    """The bond that needs a cell hop is followed, not dropped.

    The same six oxygens, with the aluminium moved onto the origin so that half
    of them are the periodic images of atoms stored at the far side of the cell.
    A hull built from only the near half would be a wedge; it is an octahedron.
    """
    arms = np.eye(3) * 0.19
    coords = [np.zeros(3)] + [sign * arm for arm in arms for sign in (1, -1)]
    structure = Structure(Lattice.cubic(10.0), ["Al"] + ["O"] * 6, coords)
    solid = _polyhedra(structure)[0]
    assert len(solid["vertices"]) == 6
    assert len(solid["faces"]) == 8
    centre = np.asarray(structure.cart_coords[0])
    distances = np.linalg.norm(np.asarray(solid["vertices"]) - centre, axis=1)
    assert np.allclose(distances, 1.9)


def test_the_document_carries_the_hulls_and_stays_json() -> None:
    document = build_scene_document(_octahedron())
    assert len(document["polyhedra"]) == 1
    json.dumps(document)


def test_one_polyhedron_colour_reaches_the_view_s_settings() -> None:
    from cavitas.studio.web import _split_style

    assert _split_style({"show_polyhedra": True, "polyhedra_color": "#4f9dde"}) == {
        "showPolyhedra": True,
        "polyhedraColor": "#4f9dde",
    }
    with pytest.raises(ValueError, match="polyhedra_color must match"):
        _split_style({"polyhedra_color": "blue"})


def test_the_document_takes_the_elements_a_caller_names() -> None:
    document = build_scene_document(_octahedron(), polyhedra_elements=["O"])
    assert document["polyhedra"] == []


def test_element_lists_are_checked_rather_than_guessed_at() -> None:
    assert validate_elements(None) is None
    assert validate_elements(["Al", "Si"]) == ("Al", "Si")
    with pytest.raises(TypeError):
        validate_elements("Al")
    with pytest.raises(ValueError):
        validate_elements(["al"])


# --- a cutoff is a cliff, and the octahedron a distorted cell still has -------


def _stretched(over: float) -> Structure:
    """An octahedron with one arm pulled just past the Al-O cutoff.

    The cutoff is 2.431 A. `over` is the fraction past it the sixth oxygen sits,
    so 0.02 puts it at 2.480 A -- forty-nine thousandths of an angstrom outside
    a rule that has no opinion about forty-nine thousandths of an angstrom.
    """
    cutoff = 2.431
    centre = np.array([5.0, 5.0, 5.0])
    arms = [
        centre + np.array([1.9, 0, 0]),
        centre - np.array([1.9, 0, 0]),
        centre + np.array([0, 1.9, 0]),
        centre - np.array([0, 1.9, 0]),
        centre + np.array([0, 0, 1.9]),
        centre - np.array([0, 0, cutoff * (1.0 + over)]),
    ]
    lattice = Lattice.cubic(20.0)
    coords = [lattice.get_fractional_coords(point) for point in [centre, *arms]]
    return Structure(lattice, ["Al"] + ["O"] * 6, coords)


def _built(structure: Structure, **options) -> list[dict]:
    """Through the document, so the declined contacts are the real ones."""
    document = build_scene_document(structure, **options)
    return document["polyhedra"]


def test_a_pair_a_hairs_breadth_outside_the_cutoff_still_gives_a_corner() -> None:
    """The defect, and the fix, in one comparison.

    Under `bonds` the sixth oxygen is not bonded, the centre has five corners,
    and the solid drawn is whatever five points enclose -- a square pyramid
    where the structure plainly has an octahedron. Under `contacts` the near
    miss gives its corner back.
    """
    structure = _stretched(0.02)

    strict = _built(structure, polyhedra_from="bonds")
    forgiving = _built(structure, polyhedra_from="contacts")

    assert len(strict) == 1 and len(forgiving) == 1
    assert len(strict[0]["vertices"]) == 5, "the arm outside the cutoff was counted"
    assert len(forgiving[0]["vertices"]) == 6, "the near miss did not give its corner back"


def test_the_solid_says_which_rule_built_it_and_what_it_admitted() -> None:
    """A hull built from a declined contact is a weaker claim, and says so."""
    solid = _built(_stretched(0.02), polyhedra_from="contacts")[0]

    assert solid["rule"] == "contacts"
    assert solid["bonded"] == 5
    assert solid["declined"] == 1

    plain = _built(_stretched(0.02), polyhedra_from="bonds")[0]
    assert plain["rule"] == "bonds" and plain["declined"] == 0


def test_contacts_is_the_default_because_it_is_the_one_that_draws() -> None:
    assert _built(_stretched(0.02))[0]["declined"] == 1


def test_a_contact_too_far_out_to_be_dashed_gives_no_corner_either() -> None:
    """The band is the same tenth the viewer dashes at, and is not open-ended.

    A corner drawn from a contact nothing on screen marks as declined would be
    a claim with no evidence beside it.
    """
    assert len(_built(_stretched(0.2), polyhedra_from="contacts")[0]["vertices"]) == 5


def test_nearest_draws_a_solid_where_even_the_band_misses() -> None:
    far = _built(_stretched(0.2), polyhedra_from="nearest")

    assert far[0]["rule"] == "nearest"
    # Six by default, not four: taking `min_vertices` of them would draw a
    # tetrahedron around every octahedral node and look plausible doing it.
    assert len(far[0]["vertices"]) == 6


def test_a_tetrahedral_framework_can_ask_for_four_by_name() -> None:
    solid = _built(_stretched(0.2), polyhedra_from="nearest", polyhedra_nearest=4)

    assert len(solid[0]["vertices"]) == 4


def test_a_declined_contact_is_never_promoted_to_a_bond() -> None:
    """The whole of the licence: a corner, and nothing else.

    It joins no component, changes no formula and draws no stick. If it did,
    the picture would be asserting exactly what the bonding rule declined to.
    """
    document = build_scene_document(_stretched(0.02), polyhedra_from="contacts")

    drawn = {(bond["start"], bond["end"]) for bond in document["bonds"]}
    assert (0, 6) not in drawn and (6, 0) not in drawn
    assert any(contact["start"] == 0 and contact["end"] == 6 for contact in document["declined"])
    assert document["polyhedra"][0]["declined"] == 1


def test_every_face_of_a_distorted_hull_still_winds_outward() -> None:
    """The octahedron above is symmetric enough that Qhull may already hand
    back every facet the same way round; a stretched one is not, so it is more
    likely to need some faces reversed and others left alone -- the branch the
    batched cross product has to get right facet by facet, not hull by hull.
    """
    solid = _built(_stretched(0.02), polyhedra_from="contacts")[0]
    vertices = np.asarray(solid["vertices"])
    centroid = vertices.mean(axis=0)
    for face in solid["faces"]:
        first, second, third = (vertices[index] for index in face)
        normal = np.cross(second - first, third - first)
        assert float(normal @ (first - centroid)) > 0


def test_an_unknown_rule_is_refused_by_name() -> None:
    with pytest.raises(ValueError, match="polyhedra_from is contacts, bonds, nearest"):
        _polyhedra(_octahedron(), rule="whatever")


def _corners_at(solid: dict, coordinates: np.ndarray, lattice: np.ndarray) -> np.ndarray:
    corners = np.asarray(solid["corners"])
    return coordinates[corners[:, 0]] + corners[:, 1:] @ lattice


def test_every_corner_names_the_site_and_cell_hop_it_stands_on() -> None:
    """A played frame moves each corner with its site, so the corner has to say which site, across a face too.

    A corner-sharing cubic framework, one aluminium and three oxygens a cell: three of the six corners of its
    octahedron are oxygens of the neighbouring cells.
    """
    structure = Structure(Lattice.cubic(3.8), ["Al", "O", "O", "O"],
                          [[0, 0, 0], [0.5, 0, 0], [0, 0.5, 0], [0, 0, 0.5]])
    geometry = molecule_geometry(structure, 0.2, 3.0, ())
    solid = _polyhedra(structure)[0]
    hops = np.asarray(solid["corners"])[:, 1:]
    assert hops.any()
    assert np.allclose(_corners_at(solid, np.asarray(geometry.coordinates), structure.lattice.matrix), solid["vertices"])


def test_moving_a_site_into_another_cell_keeps_each_corner_on_its_atom() -> None:
    from cavitas.studio.periodic_context import _move_document

    document = build_scene_document(_octahedron())
    lattice = np.asarray(document["lattice"]["matrix"])
    coordinates = np.asarray([site["cartesian"] for site in document["sites"]])
    coordinates[[1, 3]] += lattice[0]
    coordinates[0] -= lattice[2]
    _move_document(document, coordinates)
    solid = document["polyhedra"][0]
    assert np.allclose(_corners_at(solid, coordinates, lattice), solid["vertices"])


@pytest.mark.heavy
def test_a_played_frame_draws_the_hull_of_that_frame(chromium, tmp_path) -> None:
    """An octahedron whose oxygens turn between two frames: frame 1 played is drawn as frame 1 built on its own, and
    not as frame 0, which is what a hull fixed to the reference frame drew."""
    from PIL import Image

    import cavitas

    first = _octahedron()
    second = first.copy()
    turn = np.array([[np.cos(0.4), -np.sin(0.4), 0], [np.sin(0.4), np.cos(0.4), 0], [0, 0, 1]])
    centre = first.cart_coords[0]
    for index in range(1, 7):
        second.replace(index, "O", (first.cart_coords[index] - centre) @ turn.T + centre, coords_are_cartesian=True)
    style = dict(atom_scale=0, stick_radius=0, show_polyhedra=True, show_cavities=False, polyhedra_opacity=1,
                 camera_angles=[0, 0, 0], camera_projection="orthographic")

    def still(frames, index):
        path, = cavitas.save_frames(cavitas.View(frames, **style), tmp_path / f"{len(list(tmp_path.iterdir()))}",
                                    frames=[index], crop=False, scale=1, size=(300, 300))
        return np.asarray(Image.open(path).convert("RGBA"), dtype=int)

    played, built, reference = still([first, second], 1), still([second, first], 0), still([first, second], 0)
    hull = played[..., 3] > 0
    differs = lambda one, other: int((np.abs(one - other).max(axis=-1) > 8).sum())  # noqa: E731
    assert hull.sum() > 1000
    assert differs(played, built) == 0
    assert differs(played, reference) > hull.sum() // 10


def test_hulls_solved_a_block_at_a_time_are_those_solved_at_once(monkeypatch) -> None:
    """Every column of the Python solver, value and type, is the same whatever block size it gathers hulls in."""
    from cavitas.studio import polyhedra as polyhedra_module

    generator = np.random.default_rng(11)
    octahedron = np.vstack([np.eye(3), -np.eye(3)]) * 2.0
    sets = [octahedron + generator.normal(0, 0.1, octahedron.shape) for _ in range(9)]
    sets[3] = np.column_stack([generator.normal(size=(6, 2)), np.zeros(6)])
    sets[5] = sets[5][:3]
    points = np.vstack(sets) + generator.normal(0, 5.0, 3)
    starts = np.cumsum([0, *map(len, sets)])
    site = np.arange(len(points), dtype=np.int64)
    hop = generator.integers(-1, 2, (len(points), 3)).astype(np.int64)
    lattice = np.diag([11.0, 12.0, 13.0])
    monkeypatch.setattr(polyhedra_module, "SOLVE_BLOCK", 10**6)
    whole = polyhedra_module._solids(points, lattice, starts, site, hop, 4)
    for block in (1, 2, 4):
        monkeypatch.setattr(polyhedra_module, "SOLVE_BLOCK", block)
        for mine, theirs in zip(polyhedra_module._solids(points, lattice, starts, site, hop, 4), whole):
            assert mine.dtype == theirs.dtype
            assert np.array_equal(mine, theirs)
    # Every set but the three-point one encloses a volume (the hops lift the flat set off its plane).
    assert len(whole[0]) == 8
