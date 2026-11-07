"""Opening a file: one call from a path to the structure, its cavities and its scene."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest
from pymatgen.core import Structure

from cavitas import LoadedStructure, View, analyze_cavities, load_structure

DATA = Path(__file__).resolve().parent / "data"
EMPTY = DATA / "Al_0co2_empty.cif"


@pytest.fixture(scope="module")
def occupied(tmp_path_factory) -> Path:
    """The empty framework with one CO2 written into its largest cavity."""
    structure = Structure.from_file(EMPTY, primitive=False)
    analysis = analyze_cavities(structure, guest="CO2", top_k=1, backend="native")
    centre = np.asarray(analysis[0].cartesian_coords, dtype=float)
    for symbol, offset in (("C", 0.0), ("O", 1.16), ("O", -1.16)):
        structure.append(symbol, centre + np.array([offset, 0.0, 0.0]), coords_are_cartesian=True)
    path = tmp_path_factory.mktemp("occupied") / "framework_with_co2.cif"
    structure.to(filename=str(path))
    return path


@pytest.mark.heavy
def test_one_call_reads_the_file_finds_its_cavities_and_names_its_guests(occupied):
    """The acceptance: the three answers a first look wants, from a path alone."""
    record = load_structure(occupied, guest="CO2", backend="native")

    assert isinstance(record, LoadedStructure)
    assert record.path == occupied
    assert len(record.structure) == len(Structure.from_file(occupied, primitive=False))
    assert record.analysis is not None and len(record.analysis) > 0
    assert record.analysis.matches(record.structure)
    # The CO2 written in above is the file's one finite molecule.
    assert len(record.guest_indices) == 3
    assert {record.structure[index].specie.symbol for index in record.guest_indices} == {"C", "O"}


@pytest.mark.heavy
def test_the_search_is_sized_to_the_guest_and_looks_past_the_ones_already_there():
    """Both are settings of the search, and both are kept in its provenance."""
    record = load_structure(EMPTY, guest="CO2", backend="native")

    assert record.analysis is not None
    assert record.analysis.settings.guest == "CO2"
    assert record.analysis.settings.auto_exclude_guests is True
    # Every cavity, not the three largest: a shortcut that truncates misleads.
    assert record.analysis.settings.top_k is None


@pytest.mark.heavy
def test_naming_no_guest_leaves_the_search_unsized():
    """An empty framework gives the detector no guest identity to use."""
    record = load_structure(EMPTY, backend="native")

    assert record.analysis is not None
    assert record.analysis.settings.guest is None


@pytest.mark.heavy
def test_one_detected_guest_species_sizes_the_search_automatically(occupied):
    record = load_structure(occupied, backend="native")

    assert record.analysis is not None
    assert record.analysis.settings.guest == "CO2"
    assert len(record.guest_indices) == 3


@pytest.mark.heavy
def test_the_same_reading_is_what_the_primitives_would_have_given():
    record = load_structure(EMPTY, guest="CO2", backend="native")
    expected = analyze_cavities(
        Structure.from_file(EMPTY, primitive=False),
        guest="CO2",
        top_k=None,
        auto_exclude_guests=True,
        backend="native",
    )

    assert record.analysis is not None
    assert [cavity.label for cavity in record.analysis] == [cavity.label for cavity in expected]
    assert [cavity.free_radius for cavity in record.analysis] == [cavity.free_radius for cavity in expected]


@pytest.mark.heavy
def test_a_file_can_be_read_without_searching_it_at_all():
    record = load_structure(EMPTY, cavities=False)

    assert record.analysis is None
    assert View(record).document["cavities"] == []


@pytest.mark.heavy
def test_the_scene_is_titled_with_the_file_name_unless_it_is_told_otherwise():
    record = load_structure(EMPTY, cavities=False)

    assert View(record).document["title"] == EMPTY.name
    assert View(record, title=" ").document["title"] == " "


@pytest.mark.heavy
def test_view_composes_with_a_loaded_structure_and_keeps_viewer_settings_separate():
    record = load_structure(EMPTY, guest="CO2", backend="native")
    viewer = View(record, cavity_opacity=0.25)

    assert viewer.document["cavities"]
    assert viewer.document["style"]["cavityOpacity"] == 0.25


@pytest.mark.heavy
def test_search_settings_and_viewer_settings_are_never_read_as_each_other():
    """``title`` is the scene's; ``min_radius`` is the search's; neither reaches the other."""
    record = load_structure(EMPTY, guest="CO2", min_radius=2.2, backend="native")
    viewer = View(record, title="As synthesised")

    assert viewer.document["title"] == "As synthesised"
    assert viewer.document["cavities"]
    assert viewer.document["search"]["probeRadius"] == 2.2


def test_the_removed_panel_switch_is_not_accepted():
    with pytest.raises(TypeError):
        View(EMPTY, cavities=False, panel=False)


@pytest.mark.heavy
def test_the_record_draws_again_without_searching_again(monkeypatch):
    """Holding the reading is what makes the second look free."""
    record = load_structure(EMPTY, guest="CO2", backend="native")

    def refuse(*_arguments, **_options):
        raise AssertionError("the search ran a second time")

    monkeypatch.setattr("cavitas.files.analyze_cavities", refuse)
    monkeypatch.setattr("cavitas.files.Structure", refuse)

    assert View(record).document["cavities"] == View(record).document["cavities"]


@pytest.mark.heavy
def test_show_and_view_share_the_same_object_contract(monkeypatch):
    from cavitas.studio import web

    monkeypatch.setattr(web.View, "_display_inline", lambda self: None)
    viewer = View(EMPTY, cavities=False)
    assert viewer.show(mode="notebook") is viewer


def test_the_record_says_what_it_holds_without_printing_the_structure():
    record = load_structure(EMPTY, cavities=False)

    assert repr(record) == f"LoadedStructure({EMPTY.name!r}, {len(record.structure)} sites, no search, 0 guest sites)"
