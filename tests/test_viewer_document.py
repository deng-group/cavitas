"""The scene document: what the panelled viewer is handed, and in what shape."""

from __future__ import annotations

import json

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

from cavitas import Bonding, Cavity, InsertionResult, SearchResolution, analyze_cavities
from cavitas.studio.document import (
    DEFAULT_REPEAT,
    build_scene_document,
    repeat_range,
    validate_repeat,
)
from cavitas.studio.poses import insertion_guest_controls


def _framework() -> Structure:
    return Structure(
        Lattice.cubic(10.0),
        ["Al", "O", "C", "O"],
        [[0.0, 0.0, 0.0], [0.38, 0.5, 0.5], [0.5, 0.5, 0.5], [0.62, 0.5, 0.5]],
    )


def _cavity(label: str = "A1") -> Cavity:
    return Cavity((0.5, 0.5, 0.5), (5.0, 5.0, 5.0), 2.5, 0, label)


def _result() -> InsertionResult:
    cavity = _cavity()
    return InsertionResult(
        insertable=True,
        margin=0.5,
        closest_contact=(3.0, "O", "Al"),
        axis=(1.0, 0.0, 0.0),
        angles=(0.0, 90.0, 0.0),
        shift=(0.1, 0.0, -0.2),
        tilt_tolerance=90.0,
        translation_spacing=0.1,
        orientation_count=1000,
        resolution=SearchResolution(0.1, 10.0, 8, 8),
        warnings=[],
        structure=_framework(),
        cavity=cavity,
        rotation=np.eye(3),
        translation=(5.0, 5.0, 5.0),
        cavities=(cavity,),
        guest_indices=(1, 2, 3),
        inserted_guest_indices=(1, 2, 3),
    )


def test_repeat_range_grows_outwards_or_to_one_side() -> None:
    assert repeat_range(1, "both") == [0]
    assert repeat_range(3, "both") == [-1, 0, 1]
    assert repeat_range(5, "both") == [-2, -1, 0, 1, 2]
    assert repeat_range(3, "positive") == [0, 1, 2]
    assert repeat_range(3, "negative") == [-2, -1, 0]
    # An even count cannot be centred, so it takes the extra cell on the far side.
    assert repeat_range(2, "both") == [0, 1]


def test_every_repeat_range_keeps_the_cell_under_study() -> None:
    for count in range(1, 10):
        for mode in ("both", "positive", "negative"):
            assert 0 in repeat_range(count, mode)
            assert len(repeat_range(count, mode)) == count


def test_repeat_defaults_are_filled_in_and_bounds_enforced() -> None:
    # The scene opens on the cell that was asked about; repeating the lattice is
    # something the panel offers rather than where it starts.
    assert validate_repeat({}) == {axis: {"count": 1, "mode": "both"} for axis in "abc"}
    assert validate_repeat({}) == DEFAULT_REPEAT
    assert validate_repeat({"c": {"count": 2}})["c"] == {"count": 2, "mode": "both"}
    assert validate_repeat({"a": {"mode": "positive"}})["a"]["count"] == 1

    with pytest.raises(ValueError, match="between 1 and 9"):
        validate_repeat({"a": {"count": 0}})
    with pytest.raises(ValueError, match="must be one of"):
        validate_repeat({"b": {"mode": "sideways"}})


@pytest.mark.heavy
def test_document_is_json_serialisable_and_carries_the_structure() -> None:
    structure = _framework()
    document = build_scene_document(structure, cavities=[_cavity()], title="ALF")

    assert json.loads(json.dumps(document))["title"] == "ALF"
    assert len(document["sites"]) == len(structure)
    assert document["sites"][0]["symbol"] == "Al"
    np.testing.assert_allclose(document["lattice"]["lengths"], [10.0, 10.0, 10.0])
    # The inverse is what turns an edited cartesian position back into a CIF row.
    np.testing.assert_allclose(
        np.asarray(document["lattice"]["matrix"]) @ np.asarray(document["lattice"]["inverse"]),
        np.eye(3),
        atol=1e-12,
    )


def test_document_describes_each_cavity_without_resolving_its_opacity() -> None:
    document = build_scene_document(_framework(), cavities=[_cavity("A1"), _cavity("B1")])

    labels = [cavity["label"] for cavity in document["cavities"]]
    assert labels == ["A1", "B1"]
    first = document["cavities"][0]
    assert first["group"] == "A"
    assert first["radius"] == pytest.approx(2.5)
    assert first["color"].startswith("#")
    # Opacity is a live setting, so it belongs to the panel rather than the document.
    assert "opacity" not in first


@pytest.mark.heavy
def test_document_carries_the_pose_a_search_reported() -> None:
    result = _result()
    document = build_scene_document(
        result.structure,
        cavities=result.cavities,
        guest_indices=result.guest_indices,
        guest_controls=insertion_guest_controls(result),
    )

    guest = document["guests"][0]
    assert guest["label"] == "A1"
    assert guest["sites"] == [1, 2, 3]
    assert guest["angles"] == [0.0, 90.0, 0.0]
    assert guest["shift"] == [0.1, 0.0, -0.2]
    # Every guest atom needs an offset in the body frame for the panel to rotate it.
    assert len(guest["bodyOffsets"]) == len(guest["sites"])
    assert document["cavities"][0]["occupied"] is True


def test_document_rejects_guest_indices_outside_the_structure() -> None:
    with pytest.raises(IndexError, match="out of range"):
        build_scene_document(_framework(), guest_indices=[99])


def test_style_overrides_travel_but_defaults_do_not() -> None:
    document = build_scene_document(_framework(), style={"cavityOpacity": 0.2})

    assert document["style"] == {"cavityOpacity": 0.2}


def test_the_document_carries_the_bonds_rather_than_leaving_them_to_the_page():
    """A page handed only positions perceives a bond by a covalent radius sum,
    which is short of the long arm of a metal's coordination octahedron. So the
    perception travels with the scene, and the pair cutoff that decides it is
    data."""
    structure = Structure(
        Lattice.cubic(10.0),
        ["Ni", "O", "O"],
        [[0.0, 0.0, 0.0], [0.20, 0.0, 0.0], [0.0, 0.24, 0.0]],
    )
    bonds = build_scene_document(structure)["bonds"]
    assert sorted((bond["start"], bond["end"]) for bond in bonds) == [(0, 1), (0, 2)]
    narrow = Bonding(pairs={"Ni-O": 2.2})
    assert [bond["end"] for bond in build_scene_document(structure, bonding=narrow)["bonds"]] == [1]


def test_explicit_bond_orders_overlay_the_perceived_topology() -> None:
    structure = Structure(Lattice.cubic(10), ["C", "O", "H"], [[0, 0, 0], [0.12, 0, 0], [0, 0.11, 0]])

    document = build_scene_document(
        structure,
        detect_guests=False,
        bond_orders=[(1, 0, (0, 0, 0), 2)],
    )

    orders = {(bond["start"], bond["end"]): bond["order"] for bond in document["bonds"]}
    assert orders[(0, 1)] == 2
    assert orders[(0, 2)] == 1


def test_a_cross_cell_bond_keeps_its_order_after_canonicalisation() -> None:
    structure = Structure(Lattice.cubic(10), ["C", "N"], [[0.95, 0, 0], [0.05, 0, 0]])
    document = build_scene_document(
        structure,
        detect_guests=False,
        whole_molecules=False,
        bonds=[(0, 1, (1, 0, 0))],
        bond_orders=[(1, 0, (-1, 0, 0), 3)],
    )

    assert document["crossBonds"][0]["order"] == 3


def test_a_bond_order_without_an_image_takes_the_one_the_pair_is_bonded_in() -> None:
    structure = Structure(Lattice.cubic(10), ["C", "N"], [[0.95, 0, 0], [0.05, 0, 0]])
    document = build_scene_document(
        structure,
        detect_guests=False,
        whole_molecules=False,
        bonds=[(0, 1, (1, 0, 0))],
        bond_orders=[(1, 0, 3)],
    )

    assert document["crossBonds"][0]["order"] == 3


def test_an_image_free_bond_order_follows_a_molecule_across_a_face() -> None:
    """The spelling exists so one list serves every frame of a moving guest."""
    inside = Structure(Lattice.cubic(10), ["C", "O"], [[0.50, 0, 0], [0.62, 0, 0]])
    across = Structure(Lattice.cubic(10), ["C", "O"], [[0.95, 0, 0], [0.07, 0, 0]])

    for structure, key in ((inside, "bonds"), (across, "crossBonds")):
        document = build_scene_document(
            structure, detect_guests=False, whole_molecules=False, bond_orders=[(0, 1, 2)]
        )
        assert document[key][0]["order"] == 2


def test_an_image_free_bond_order_is_refused_when_the_pair_is_bonded_twice() -> None:
    structure = Structure(Lattice.cubic(2.4), ["C", "C"], [[0, 0, 0], [0.5, 0, 0]])
    with pytest.raises(ValueError, match="bonded in more than one periodic image"):
        build_scene_document(structure, detect_guests=False, bond_orders=[(0, 1, 2)])


def test_an_image_free_bond_order_cannot_invent_connectivity() -> None:
    structure = Structure(Lattice.cubic(10), ["C", "O"], [[0, 0, 0], [0.4, 0, 0]])
    with pytest.raises(ValueError, match="not bonded in the scene topology"):
        build_scene_document(structure, detect_guests=False, bond_orders=[(0, 1, 2)])


@pytest.mark.parametrize("order", [0, 5, 1.5, True])
def test_an_invalid_bond_order_is_refused(order) -> None:
    structure = Structure(Lattice.cubic(10), ["C", "O"], [[0, 0, 0], [0.12, 0, 0]])
    with pytest.raises(ValueError, match="order must be one of"):
        build_scene_document(structure, detect_guests=False, bond_orders=[(0, 1, (0, 0, 0), order)])


def test_a_bond_order_cannot_invent_connectivity() -> None:
    structure = Structure(Lattice.cubic(10), ["C", "O"], [[0, 0, 0], [0.4, 0, 0]])
    with pytest.raises(ValueError, match="not a bond in the scene topology"):
        build_scene_document(structure, detect_guests=False, bond_orders=[(0, 1, (0, 0, 0), 2)])


def _guest_and_framework():
    """One extended atom, a finite guest, and a close contact between them."""
    structure = Structure(
        Lattice.cubic(6.0),
        ["C", "C", "O"],
        [[0.0, 0.0, 0.0], [0.92, 0.0, 0.0], [0.12, 0.0, 0.0]],
    )
    # Site zero is an extended one-atom framework. Sites one and two are a
    # finite guest, and the third entry is a close cross-face contact between
    # them that an upstream tool deliberately supplied as a bond.
    return structure, [(0, 0, (1, 0, 0)), (1, 2, (1, 0, 0)), (0, 1, (-1, 0, 0))]


def test_guest_framework_contacts_do_not_escape_as_scene_bonds():
    structure, _supplied = _guest_and_framework()
    document = build_scene_document(structure, guest_indices=(1, 2), detect_guests=False)

    assert all(
        (bond["start"] in {1, 2}) == (bond["end"] in {1, 2})
        for bond in [*document["bonds"], *document["crossBonds"]]
    )


def test_a_supplied_bond_across_a_named_guest_is_refused_rather_than_dropped():
    """The caller stated the chemistry twice, and one statement cannot win silently.

    Dropping the pair leaves a picture that looks exactly like one the list never
    named it in, which is how the one contact a figure exists to show goes missing.
    """
    structure, supplied = _guest_and_framework()
    with pytest.raises(ValueError, match="parts="):
        build_scene_document(
            structure,
            guest_indices=(1, 2),
            detect_guests=False,
            bonds=supplied,
        )


def test_a_supplied_list_carries_no_declined_contacts():
    """A rule that chose none of the sticks has refused nothing worth dashing.

    Dashing its near misses beside another program's bonds splits one close pair
    into two marks over a tenth of an angstrom and credits neither chemistry.
    """
    structure = Structure(
        Lattice.cubic(10.0),
        ["Ni", "O", "O"],
        [[0.0, 0.0, 0.0], [0.20, 0.0, 0.0], [0.0, 0.24, 0.0]],
    )
    narrow = Bonding(pairs={"Ni-O": 2.2})
    perceived = build_scene_document(structure, bonding=narrow, detect_guests=False)
    stated = build_scene_document(
        structure, bonding=narrow, detect_guests=False, bonds=[(0, 1, (0, 0, 0))]
    )

    assert [contact["end"] for contact in perceived["declined"]] == [2]
    assert stated["declined"] == []


@pytest.mark.heavy
def test_scene_records_bonding_and_refuses_to_redraw_an_analysis_under_another_rule():
    structure = _framework()
    analysis = analyze_cavities(structure, top_k=1, backend="native", check_hydrogens=False)
    document = build_scene_document(structure, cavities=analysis)

    assert document["bonding"]["sha256"] == analysis.settings.bonding.sha256
    assert document["bonding"]["description"].startswith("Cordero × 1.30")
    with pytest.raises(ValueError, match="analysis .* viewer"):
        build_scene_document(structure, cavities=analysis, bonding=Bonding(scale=1.2))


def test_bond_strain_uses_a_reference_structure_when_one_is_given():
    structure = Structure(Lattice.cubic(10), ["C", "O"], [[0, 0, 0], [0.14, 0, 0]])
    reference = Structure(Lattice.cubic(10), ["C", "O"], [[0, 0, 0], [0.12, 0, 0]])
    document = build_scene_document(structure, bond_reference=reference)

    assert document["bonds"][0]["length"] == pytest.approx(1.4)
    assert document["bonds"][0]["strain"] == pytest.approx(1.4 / 1.2 - 1)
    assert document["bonding"]["strainReference"] == "structure"


@pytest.mark.heavy
def test_the_document_states_the_search_its_markers_came_out_of() -> None:
    """A picture of cavities that cannot say what counted as one says too little."""
    structure = _framework()
    analysis = analyze_cavities(structure, top_k=None, min_radius=0.8, backend="native")

    document = build_scene_document(structure, cavities=analysis)

    search = document["search"]
    assert search["probeRadius"] == pytest.approx(0.8)
    assert search["minSeparation"] == pytest.approx(analysis.settings.min_separation)
    assert search["backend"] == analysis.backend_resolved


def test_a_scene_handed_bare_cavities_says_it_does_not_know_the_floor() -> None:
    """A list of cavities carries no settings, and a guessed floor would be a lie."""
    assert build_scene_document(_framework(), cavities=[_cavity()])["search"] is None


@pytest.mark.heavy
def test_the_size_filter_the_panel_applies_is_the_searchs_own_gate() -> None:
    """What the probe slider leaves is what a search at that floor would report.

    The panel filters an answer it already holds rather than asking Python
    again, which is only honest while the two agree. They agree because
    ``find_cavities`` drops undersized candidates before it merges the rest by
    separation and merges them largest first, so no accepted cavity ever
    depended on one below the floor.
    """
    structure = _framework()
    every = analyze_cavities(structure, top_k=None, backend="native")
    probe = 0.9

    filtered = [cavity for cavity in every if cavity.free_radius >= probe]
    searched = analyze_cavities(structure, top_k=None, min_radius=probe, backend="native")

    assert [cavity.label for cavity in filtered] == [cavity.label for cavity in searched]
    assert [cavity.fractional_coords for cavity in filtered] == [
        cavity.fractional_coords for cavity in searched
    ]


@pytest.mark.heavy
def test_the_document_carries_every_grouping_its_cavities_admit() -> None:
    """A tolerance decides the labels, so the page is given the whole ladder.

    Which cavities count as one symmetry family is a tolerance in angstrom, and
    it is the one decision in a search a reader is entitled to change after the
    fact. It is not a second search -- the cavities, their radii and their
    places are the same on every rung -- so the scene ships the grouping at each
    rung and the panel moves along them without a session.
    """
    structure = _framework()
    analysis = analyze_cavities(structure, top_k=None, min_radius=0.8, backend="native")

    grouping = build_scene_document(structure, cavities=analysis)["grouping"]

    rungs = grouping["rungs"]
    assert [rung["symprec"] for rung in rungs] == sorted(rung["symprec"] for rung in rungs)
    assert rungs[grouping["index"]]["symprec"] == pytest.approx(
        analysis.settings.label_symprec
    )
    for rung in rungs:
        assert sorted(index for family in rung["families"] for index in family) == list(
            range(len(analysis.cavities))
        )


@pytest.mark.heavy
def test_the_rung_a_scene_opens_on_writes_the_labels_the_scene_carries() -> None:
    """The page opens saying what Python said, or it is disagreeing with itself."""
    structure = _framework()
    analysis = analyze_cavities(structure, top_k=None, min_radius=0.8, backend="native")

    document = build_scene_document(structure, cavities=analysis)

    grouping = document["grouping"]
    assert grouping["rungs"][grouping["index"]]["labels"] == [
        cavity["label"] for cavity in document["cavities"]
    ]


@pytest.mark.heavy
def test_a_loose_tolerance_gathers_what_a_tight_one_reads_as_one_family_each() -> None:
    """The ladder has to be able to reach past a cell that relaxed out of P1.

    A framework whose symmetry is broken by a fraction of an angstrom is read as
    P1 at the default tolerance, and every cavity is then its own family with the
    letters ranking them by size. That is the state a reader wants to get out of,
    so the rungs the panel offers have to go far enough that the grouping
    actually changes.
    """
    rng = np.random.default_rng(0)
    structure = Structure(
        Lattice.cubic(12.0),
        ["Al"] * 8,
        [
            [x + rng.normal(scale=0.004), y + rng.normal(scale=0.004), z + rng.normal(scale=0.004)]
            for x in (0.25, 0.75)
            for y in (0.25, 0.75)
            for z in (0.25, 0.75)
        ],
    )
    analysis = analyze_cavities(structure, top_k=None, min_radius=0.8, backend="native")

    rungs = build_scene_document(structure, cavities=analysis)["grouping"]["rungs"]

    families = [len(rung["families"]) for rung in rungs]
    assert min(families) < max(families), families
