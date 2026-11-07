"""Named parts: what they select, what they refuse, and what they survive.

The refusals are most of this file, and deliberately. A part is a claim about
which atoms somebody meant, and every way that claim can quietly become false --
an overlap resolved by declaration order, a selector that matched nothing, an
index that points at a different atom than it did last week -- fails by drawing
a picture that looks entirely normal. So each of them is tested for the sentence
it raises rather than only for the fact that it raises.
"""

from __future__ import annotations

import pytest

pytest.importorskip("pymatgen")

from pymatgen.core import Lattice, Structure  # noqa: E402

from cavitas.studio.document import DOCUMENT_VERSION, build_scene_document  # noqa: E402
from cavitas.studio.parts import (  # noqa: E402
    DEFAULT_EDGE_COLOR,
    DEFAULT_EDGE_WIDTH,
    PartDriftError,
    fingerprint,
    parts_summary,
    rebind_parts,
    resolve_parts,
)

#: Two aluminium nodes, two framework oxygens, and a three-atom guest.
GUEST = (4, 5, 6)


def _structure() -> Structure:
    return Structure(
        Lattice.cubic(8.0),
        ["Al", "Al", "O", "O", "C", "O", "O"],
        [
            [0, 0, 0],
            [0.5, 0.5, 0.5],
            [0.25, 0, 0],
            [0, 0.25, 0],
            [0.5, 0.5, 0.25],
            [0.55, 0.5, 0.25],
            [0.45, 0.5, 0.25],
        ],
    )


def _document(**options):
    return build_scene_document(
        _structure(), cavities=[], guest_indices=GUEST, detect_guests=False, **options
    )


def test_a_shortcut_names_the_guests_the_scene_is_about_to_draw() -> None:
    document = _document(parts={"co2": "guest"})
    assert [part["sites"] for part in document["parts"]] == [list(GUEST)]


def test_framework_is_every_site_that_is_not_a_guest() -> None:
    document = _document(parts={"host": "framework"})
    assert document["parts"][0]["sites"] == [0, 1, 2, 3]


def test_a_part_may_name_its_sites_outright() -> None:
    document = _document(parts={"nodes": [1, 0, 1]})
    # Deduplicated, and in the order the caller wrote them: a part is a set, and
    # the one thing a caller can reasonably expect back is what they typed.
    assert document["parts"][0]["sites"] == [1, 0]


def test_naming_a_part_is_asking_for_a_border() -> None:
    edge = _document(parts={"co2": "guest"})["parts"][0]["edge"]
    assert edge == {
        "color": DEFAULT_EDGE_COLOR,
        "width": DEFAULT_EDGE_WIDTH,
        "through": True,
        "opacity": 1.0,
    }


@pytest.mark.parametrize("given, kept", [(True, True), (False, False), ("parts", "parts"), (1, True), (0, False)])
def test_edge_through_is_true_false_or_parts(given: object, kept: object) -> None:
    edge = _document(parts={"co2": {"sites": "guest", "edge_through": given}})["parts"][0]["edge"]
    assert edge["through"] == kept and type(edge["through"]) is type(kept)


@pytest.mark.parametrize("given", ["part", "yes", 2, None])
def test_edge_through_refuses_anything_else_by_name(given: object) -> None:
    with pytest.raises(ValueError, match="edge_through= is True"):
        _document(parts={"co2": {"sites": "guest", "edge_through": given}})


def test_a_part_can_decline_the_border_it_would_otherwise_wear() -> None:
    document = _document(parts={"host": {"sites": "framework", "edge": False}})
    assert document["parts"][0]["edge"] is None


def test_a_style_is_taken_where_it_is_given_and_defaulted_where_it_is_not() -> None:
    document = _document(parts={"co2": {"sites": "guest", "edge_color": "#ff3b30"}})
    edge = document["parts"][0]["edge"]
    assert edge["color"] == "#ff3b30"
    assert edge["width"] == DEFAULT_EDGE_WIDTH


def test_a_part_style_is_sparse_and_preserves_an_explicit_zero() -> None:
    part = _document(
        parts={
            "co2": {
                "sites": "guest",
                "edge": False,
                "periodic_opacity": 0.0,
                "fog": 0.0,
                "atom_radii": "vdw",
                "atom_scale": 0.35,
                "stick_radius": 0.08,
            }
        }
    )["parts"][0]
    assert part["style"] == {
        "periodicOpacity": 0.0,
        "fog": 0.0,
        "atomRadii": "vdw",
        "atomScale": 0.35,
        "stickRadius": 0.08,
    }
    assert "opacity" not in part["style"]


def test_a_resolved_part_round_trips_its_edge_and_style() -> None:
    original = _document(
        parts={
            "co2": {
                "sites": "guest",
                "edge_color": "#ff3b30",
                "edge_width": 0.09,
                "opacity": 0.4,
            }
        }
    )["parts"][0]
    repeated = _document(parts={"co2": original})["parts"][0]
    assert repeated["edge"] == original["edge"]
    assert repeated["style"] == original["style"]

    unmarked = _document(
        parts={"co2": {"sites": "guest", "edge": False, "periodic_opacity": 0}}
    )["parts"][0]
    assert _document(parts={"co2": unmarked})["parts"][0]["edge"] is None


def test_a_part_may_name_bonds_as_well_as_atoms() -> None:
    document = _document(
        parts={"co2": {"sites": "guest", "bonds": [(4, 5), (4, 6, (1, 0, 0))]}}
    )
    assert document["parts"][0]["bonds"] == [
        {"start": 4, "end": 5},
        {"start": 4, "end": 6, "image": [1, 0, 0]},
    ]


def test_the_document_says_which_version_writes_parts() -> None:
    assert DOCUMENT_VERSION >= 7
    assert _document()["parts"] == []


# --- what it refuses -------------------------------------------------------


def test_two_parts_cannot_claim_one_atom() -> None:
    with pytest.raises(ValueError, match="both claim site 1"):
        _document(parts={"a": [0, 1], "b": [1, 2]})


def test_the_overlap_names_both_parts_so_the_remedy_is_obvious() -> None:
    with pytest.raises(ValueError) as raised:
        _document(parts={"nodes": [0, 1], "co2": [1]})
    assert "'nodes'" in str(raised.value) and "'co2'" in str(raised.value)
    assert "belongs to one part" in str(raised.value)


def test_a_site_this_structure_does_not_have_is_refused_by_number() -> None:
    with pytest.raises(IndexError, match=r"names sites \[99\]"):
        _document(parts={"a": [99]})


def test_an_unknown_selector_names_the_ones_that_exist() -> None:
    with pytest.raises(ValueError) as raised:
        _document(parts={"a": "solvent"})
    for word in ("'guest'", "'framework'", "'all'"):
        assert word in str(raised.value)


def test_a_part_that_selected_nothing_is_a_mistake_and_says_so() -> None:
    structure = Structure(Lattice.cubic(8.0), ["Al"], [[0, 0, 0]])
    with pytest.raises(ValueError, match="selected no atoms"):
        build_scene_document(
            structure, cavities=[], guest_indices=(), detect_guests=False,
            parts={"co2": "guest"},
        )


def test_part_color_is_stored_as_six_lowercase_hex_digits() -> None:
    long = _document(parts={"co2": {"sites": "guest", "color": "#A0A0A0"}})["parts"][0]
    short = _document(parts={"co2": {"sites": "guest", "color": "#abc"}})["parts"][0]
    assert long["style"] == {"color": "#a0a0a0"}
    assert short["style"]["color"] == "#aabbcc"


def test_part_polyhedra_keys_are_stored_in_the_browser_s_spelling() -> None:
    part = _document(parts={"co2": {"sites": "guest", "polyhedra_color": "#D63", "polyhedra": False}})["parts"][0]
    assert part["style"] == {"polyhedraColor": "#dd6633", "polyhedra": False}


def test_a_style_key_nobody_recognises_is_refused_rather_than_ignored() -> None:
    with pytest.raises(ValueError, match="does not understand"):
        _document(parts={"a": {"sites": [0], "edge_colour": "#ff3b30"}})


@pytest.mark.parametrize(
    ("key", "value", "message"),
    [
        ("opacity", 1.1, "between 0 and 1"),
        ("periodic_opacity", -0.1, "between 0 and 1"),
        ("fog", -0.1, "zero or greater"),
        ("atom_scale", -1, "zero or greater"),
        ("stick_radius", -0.01, "zero or greater"),
        ("atom_radii", "ionic", "'vdw' or 'covalent'"),
        ("color", "grey", "'#rgb' or '#rrggbb'"),
        ("color", "#12345", "'#rgb' or '#rrggbb'"),
        ("polyhedra_color", "red", "polyhedra_color must be '#rgb' or '#rrggbb'"),
        ("polyhedra", "no", "polyhedra must be True or False"),
    ],
)
def test_an_invalid_part_style_is_refused_by_field(key, value, message) -> None:
    with pytest.raises(ValueError, match=message):
        _document(parts={"a": {"sites": [0], key: value}})


# --- identity --------------------------------------------------------------


def test_a_fingerprint_is_recorded_for_every_site_a_part_holds() -> None:
    part = _document(parts={"co2": "guest"})["parts"][0]
    assert len(part["fingerprints"]) == len(part["sites"])
    assert part["fingerprints"][0].startswith("C|")


def test_a_reordered_structure_raises_instead_of_drawing_the_wrong_atoms() -> None:
    recorded = _document(parts={"co2": "guest"})["parts"][0]
    original = _structure()
    order = [4, 5, 6, 0, 1, 2, 3]
    reordered = Structure(
        original.lattice,
        [original[index].specie for index in order],
        [original[index].frac_coords for index in order],
    )
    with pytest.raises(PartDriftError) as raised:
        build_scene_document(
            reordered, cavities=[], guest_indices=(0, 1, 2), detect_guests=False,
            parts={"co2": recorded},
        )
    assert "held C" in str(raised.value) and "holds Al now" in str(raised.value)


def test_a_caller_who_knows_better_can_turn_the_check_off() -> None:
    recorded = _document(parts={"co2": "guest"})["parts"][0]
    original = _structure()
    order = [4, 5, 6, 0, 1, 2, 3]
    reordered = Structure(
        original.lattice,
        [original[index].specie for index in order],
        [original[index].frac_coords for index in order],
    )
    document = build_scene_document(
        reordered, cavities=[], guest_indices=(0, 1, 2), detect_guests=False,
        parts={"co2": recorded}, verify_parts=False,
    )
    assert document["parts"][0]["sites"] == list(GUEST)


def test_a_part_moves_onto_a_reordered_structure_by_what_its_atoms_are() -> None:
    recorded = _document(parts={"co2": "guest"})["parts"][0]
    original = _structure()
    order = [4, 5, 6, 0, 1, 2, 3]
    reordered = Structure(
        original.lattice,
        [original[index].specie for index in order],
        [original[index].frac_coords for index in order],
    )
    assert rebind_parts(reordered, [recorded])[0]["sites"] == [0, 1, 2]


def test_an_atom_on_a_cell_face_is_one_atom_however_it_was_written() -> None:
    """0.9997 and 0.0002 are the same atom, and a text comparison says they are not."""
    structure = Structure(Lattice.cubic(8.0), ["O", "Al"], [[0.0002, 0.5, 0.5], [0.3, 0.3, 0.3]])
    part = {"name": "edge", "fingerprints": [fingerprint("O", [0.9997, 0.5, 0.5])]}
    assert rebind_parts(structure, [part])[0]["sites"] == [0]


def test_an_atom_that_is_not_there_is_refused_rather_than_guessed() -> None:
    structure = Structure(Lattice.cubic(8.0), ["Al"], [[0, 0, 0]])
    part = {"name": "co2", "fingerprints": [fingerprint("C", [0.5, 0.5, 0.5])]}
    with pytest.raises(PartDriftError, match="no atom at"):
        rebind_parts(structure, [part])


def test_a_fingerprint_never_matches_a_different_element() -> None:
    structure = Structure(Lattice.cubic(8.0), ["Al"], [[0.25, 0.25, 0.25]])
    part = {"name": "a", "fingerprints": [fingerprint("O", [0.25, 0.25, 0.25])]}
    with pytest.raises(PartDriftError):
        rebind_parts(structure, [part])


# --- what the call says back ----------------------------------------------


def test_the_summary_leads_with_how_many_atoms_each_selector_caught() -> None:
    parts = resolve_parts(_structure(), {"co2": "guest", "nodes": [0, 1]}, guest_indices=GUEST)
    summary = parts_summary(parts)
    assert "co2 (3 atoms)" in summary
    assert "nodes (2 atoms)" in summary


def test_the_summary_names_the_defaults_once_and_only_when_one_was_taken() -> None:
    structure = _structure()
    stated = resolve_parts(
        structure,
        {"co2": {"sites": "guest", "edge_color": "#ff3b30", "edge_width": 0.1,
                 "edge_through": False, "edge_opacity": 0.5}},
        guest_indices=GUEST,
    )
    assert "Unstated borders" not in parts_summary(stated)
    defaulted = resolve_parts(structure, {"co2": "guest"}, guest_indices=GUEST)
    assert "Unstated borders" in parts_summary(defaulted)


def test_a_part_drawn_without_a_border_says_so() -> None:
    parts = resolve_parts(
        _structure(), {"host": {"sites": "framework", "edge": False}}, guest_indices=GUEST
    )
    assert "no border" in parts_summary(parts)


def test_a_scene_with_no_parts_says_nothing_at_all() -> None:
    assert parts_summary([]) == ""


def test_one_atom_is_an_atom_and_not_one_atoms() -> None:
    parts = resolve_parts(_structure(), {"a": [0]}, guest_indices=GUEST)
    assert "a (1 atom)" in parts_summary(parts)


def _formate() -> Structure:
    """A formate-like C with its H 1.0 A away and two O, and an Al far from both."""
    return Structure(
        Lattice.cubic(10.0),
        ["C", "H", "O", "O", "Al"],
        [[0.5, 0.76, 0.74], [0.5, 0.70, 0.82], [0.39, 0.76, 0.70], [0.61, 0.76, 0.70], [0.0, 0.2, 0.2]],
    )


def test_with_bonded_adds_the_neighbours_of_that_element() -> None:
    document = build_scene_document(_formate(), cavities=[], detect_guests=False,
                                    parts={"ch": {"sites": [0], "with_bonded": "H"}})
    assert document["parts"][0]["sites"] == [0, 1]


def test_with_bonded_true_takes_every_neighbour() -> None:
    document = build_scene_document(_formate(), cavities=[], detect_guests=False,
                                    parts={"formate": {"sites": [0], "with_bonded": True}})
    assert document["parts"][0]["sites"] == [0, 1, 2, 3]


def test_with_bonded_that_finds_nothing_is_refused() -> None:
    with pytest.raises(ValueError, match="with_bonded='H'"):
        build_scene_document(_formate(), cavities=[], detect_guests=False,
                             parts={"al": {"sites": [4], "with_bonded": "H"}})
