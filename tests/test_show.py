"""The one verb: what it dispatches to, what it refuses, and what it reports."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

import cavitas
from cavitas import View
from cavitas.show import _dispatch
from cavitas.studio.document import DOCUMENT_VERSION
from cavitas.studio.selection import Selection, build_selection, embedded_members, _build_selection
from cavitas.studio.trajectory import FrameSet, build_trajectory, _build_trajectory
from cavitas.studio.web import SCENE_SUFFIX, _read_view

DATA = Path(__file__).resolve().parent / "data"


@pytest.fixture(scope="module")
def framework():
    return Structure.from_file(DATA / "Al_0co2_empty.cif")


@pytest.fixture(scope="module")
def analysis(framework):
    return cavitas.analyze_cavities(framework, guest="CO2", top_k=2, check_hydrogens=False)


@pytest.fixture(scope="module")
def series(framework, analysis):
    return cavitas.loading_series(
        framework, "CO2", cavity=[cavity.label for cavity in analysis], cavity_analysis=analysis
    )


def _other(framework):
    """Different atoms in the same cell, so only the site list makes it a set.

    The same cell on purpose: a differing lattice would be refused for that
    reason first, and the refusal under test here is the one about the atoms.
    """
    return Structure(framework.lattice, ["Si", "O", "O"], [[0, 0, 0], [0.1, 0, 0], [0.9, 0, 0]])


def _moved(framework, by=0.04):
    """The same structure with one atom nudged: a step that corresponds."""
    coordinates = [list(site.frac_coords) for site in framework]
    coordinates[0][0] += by
    return Structure(
        framework.lattice, [site.specie for site in framework], coordinates
    )


def _walk(count):
    """One atom taking a step per frame: a sequence with nothing to say about itself."""
    lattice = Lattice.cubic(10.0)
    return [Structure(lattice, ["C"], [[0.1 * step, 0.5, 0.5]]) for step in range(count)]


# --- the dispatch ------------------------------------------------------------


@pytest.mark.heavy
def test_one_structure_is_the_single_view(framework):
    assert _dispatch(framework, None) == "structure"
    assert _dispatch(str(DATA / "Al_0co2_empty.cif"), None) == "structure"
    assert _dispatch([framework], None) == "structure", "one member is not a gallery"


@pytest.mark.heavy
def test_more_than_one_of_anything_is_frames(framework, series):
    """A query used to decide this, and deciding it was the whole defect.

    Naming the predicate that produced a set said nothing about whether its
    members are the same structure, and yet it forced them apart: a reaction
    path whose images agree atom for atom was stored as a gallery of strangers
    because its caller had written down where it came from.
    """
    assert _dispatch([framework, framework], "margin < 0.2") == "frames"
    assert _dispatch([framework, framework], None) == "frames"
    assert _dispatch(series, None) == "frames"
    # Ragged too. They used to be refused; a ragged list is a list of frames
    # all the same, and it cuts at every step instead of moving.
    assert _dispatch([framework, _other(framework)], None) == "frames"


@pytest.mark.heavy
def test_a_frame_set_and_a_selection_are_both_already_frames(framework, series):
    """The two storages, handed over directly. Neither is a kind of its own."""
    assert _dispatch(build_trajectory(series), None) == "frames"
    assert _dispatch(build_selection([framework, framework], query="q"), None) == "frames"


@pytest.mark.heavy
def test_one_of_something_is_a_structure(framework):
    assert _dispatch(framework, None) == "structure"
    assert _dispatch([framework], None) == "structure"


@pytest.mark.heavy
def test_an_unknown_kind_is_refused_with_the_two_that_exist(framework):
    with pytest.raises(ValueError, match="pass 'structure' or 'frames'"):
        cavitas.show(framework, kind="gallery")
    with pytest.raises(ValueError, match="pass 'structure' or 'frames'"):
        cavitas.show(framework, kind="selection")


# --- what a set needs, and what the product works out ------------------------


@pytest.mark.heavy
def test_a_set_that_was_never_filtered_says_what_it_is_instead_of_a_predicate(framework):
    shown = cavitas.show([framework, _other(framework)], kind="frames", mode="notebook")
    assert shown.selection["query"] == "2 structures"


def test_an_empty_set_is_a_fact_to_state_and_not_a_screen_to_render():
    with pytest.raises(ValueError, match="empty result is a fact to state"):
        build_selection([], query="margin < 0")


@pytest.mark.heavy
def test_the_product_picks_the_primary_value_when_there_is_one_to_pick(framework):
    selection = build_selection(
        [(framework, {"margin": 0.4}), (framework, {"margin": -0.1})], query="q"
    )
    assert selection.value == "margin"
    assert [item.values["margin"] for item in selection.items] == [-0.1, 0.4], "sorted by it"


@pytest.mark.heavy
def test_several_values_and_no_name_is_refused_with_the_list_it_was_given(framework):
    """Values cavitas did not write and cannot rank. See `PREFERRED`."""
    with pytest.raises(ValueError, match="Pass value= to name it"):
        build_selection(
            [(framework, {"uptake": 0.4, "selectivity": 12.0}), (framework, {"uptake": -0.1, "selectivity": 3.0})],
            query="q",
        )


@pytest.mark.heavy
def test_a_value_that_does_not_exist_is_refused_with_the_ones_that_do(framework):
    with pytest.raises(ValueError, match="it carries margin"):
        build_selection([(framework, {"margin": 0.4})], query="q", value="clearance")


@pytest.mark.heavy
def test_a_table_is_taken_as_it_is_because_its_columns_are_the_values(framework):
    pandas = pytest.importorskip("pandas")

    frame = pandas.DataFrame(
        {
            "locator": ["Al_0co2_empty.cif", "Al_0co2_optimized.cif"],
            "margin": [0.18, 0.12],
            "cavity_label": ["B1", "B1"],
        }
    )
    selection = build_selection(frame, query="margin < 0.2 A", of=10137, structures=DATA)
    assert selection.value == "margin"
    assert [item.name for item in selection.items] == [
        "Al_0co2_optimized.cif",
        "Al_0co2_empty.cif",
    ]
    assert selection.items[0].values == {"margin": 0.12, "cavity_label": "B1"}


@pytest.mark.heavy
def test_a_table_that_names_no_structures_is_refused_by_name():
    pandas = pytest.importorskip("pandas")

    with pytest.raises(ValueError, match="keep the locator column"):
        build_selection(pandas.DataFrame({"margin": [0.1]}), query="q")


def test_a_locator_that_resolves_nowhere_names_the_argument_that_fixes_it():
    pandas = pytest.importorskip("pandas")

    frame = pandas.DataFrame({"locator": ["nowhere.cif"], "margin": [0.1]})
    with pytest.raises(FileNotFoundError, match="Pass structures="):
        build_selection(frame, query="q", structures=DATA)


@pytest.mark.heavy
def test_a_set_handed_its_cavities_draws_them_in_every_member(framework, analysis):
    viewer = View([framework, _moved(framework, by=0.3), _other(framework)], cavities=list(analysis))
    labels = [cavity.label for cavity in analysis]
    assert viewer.storage == "documents"
    assert [[c["label"] for c in document["cavities"]] for document in viewer.selection["documents"]] == [labels] * 3


@pytest.mark.heavy
def test_a_list_of_one_structure_draws_that_structure():
    (only,) = _walk(1)
    assert View([only]).document["sites"] == View(only).document["sites"]


@pytest.mark.heavy
def test_a_set_of_one_renders_the_plain_view_and_no_strip(framework):
    viewer = _build_selection([framework], query="only one")
    assert viewer.selection is None


@pytest.mark.heavy
def test_a_set_carries_a_document_per_member_and_a_row_per_member(framework):
    viewer = _build_selection(
        [(framework, {"margin": 0.4}), (_other(framework), {"margin": -0.1})],
        query="margin < 0.5",
        of=10137,
    )
    manifest = viewer.selection
    assert manifest["query"] == "margin < 0.5"
    assert manifest["of"] == 10137
    assert len(manifest["items"]) == len(manifest["documents"]) == 2
    assert manifest["items"][0]["values"] == {"margin": -0.1}
    assert manifest["items"][0]["formula"] != manifest["items"][1]["formula"]
    # Each member's cavities are its own; nothing leaks between documents.
    assert manifest["documents"][0]["sites"] != manifest["documents"][1]["sites"]


# --- a sequence --------------------------------------------------------------


@pytest.mark.heavy
def test_the_site_list_is_the_union_and_a_rung_says_which_sites_it_has(series):
    frames = build_trajectory(series)
    assert frames.site_count == len(frames.reference)
    assert frames.reference_index == len(frames) - 1, "the longest rung builds the scene"
    counts = frames.present.sum(axis=1)
    assert list(counts) == sorted(counts), "each rung is a prefix of the next"


@pytest.mark.heavy
def test_a_frame_reproduces_the_structure_it_was_read_from(series):
    frames = build_trajectory(series)
    for index, rung in enumerate(rung for rung in series if rung.structure is not None):
        held = frames.frame(index)
        source = np.asarray([site.coords for site in rung.structure])
        assert held == pytest.approx(source, abs=1e-6)


def test_a_guest_crossing_a_face_never_jumps_by_a_lattice_vector():
    """Construct the case rather than waiting to meet it."""
    lattice = Lattice.cubic(10.0)
    walk = [
        Structure(lattice, ["C"], [[(0.8 + 0.1 * step) % 1.0, 0.5, 0.5]]) for step in range(6)
    ]
    frames = build_trajectory(walk)
    steps = np.diff(frames.positions[:, 0, 0])
    assert steps == pytest.approx(np.full(5, 1.0), abs=1e-9)
    assert frames.positions[-1, 0, 0] == pytest.approx(13.0, abs=1e-9)


@pytest.mark.heavy
def test_frames_whose_atoms_disagree_are_refused_as_a_set_instead(framework):
    """Nothing corresponds, so this is a set of structures and not a sequence."""
    with pytest.raises(ValueError, match=r'cavitas\.show\(items, query='):
        build_trajectory([framework, _other(framework)])


@pytest.mark.heavy
def test_one_gap_that_cuts_is_a_sequence_with_a_jump_rather_than_a_refusal(framework):
    """The refusal moved from the build to the step, for everything but a set."""
    frames = build_trajectory([framework, framework, _other(framework), framework])
    assert [step.cut for step in frames.steps] == [False, True, True]
    assert frames.steps[0].rung == "identical"
    assert frames.steps[1].note
    assert len(frames) == 4


def test_a_sequence_whose_cell_changes_is_refused_rather_than_drawn_wrong():
    first = Structure(Lattice.cubic(10.0), ["C"], [[0.5, 0.5, 0.5]])
    second = Structure(Lattice.cubic(10.5), ["C"], [[0.5, 0.5, 0.5]])
    with pytest.raises(ValueError, match="different lattice"):
        build_trajectory([first, second])


def test_a_moving_framework_says_so_so_the_markers_can_be_labelled():
    lattice = Lattice.cubic(10.0)
    still = [Structure(lattice, ["Al"], [[0.5, 0.5, 0.5]])] * 3
    moving = [
        Structure(lattice, ["Al"], [[0.5, 0.5, 0.5 + 0.01 * step]]) for step in range(3)
    ]
    assert build_trajectory(still).moving_framework is False
    assert build_trajectory(moving).moving_framework is True


@pytest.mark.heavy
def test_the_frames_ride_in_the_page_as_bytes_and_not_as_json_numbers(series):
    viewer = _build_trajectory(series, fps=8)
    block = viewer.document["frames"]
    assert viewer.document["version"] == DOCUMENT_VERSION
    assert block["fps"] == 8.0 and block["autoplay"] is False
    decoded = np.frombuffer(__import__("base64").b64decode(block["positions"]), dtype=np.float32)
    assert decoded.size == block["count"] * block["sites"] * 3
    # Frame zero is what the scene draws, to the precision Float32 carries.
    drawn = np.asarray([site["cartesian"] for site in viewer.document["sites"]])
    assert decoded.reshape(block["count"], block["sites"], 3)[
        len(series) - 1
    ] == pytest.approx(drawn, abs=1e-4)


@pytest.mark.heavy
def test_a_rate_below_the_minimum_is_refused(series):
    with pytest.raises(ValueError, match="fps must be at least 0.01"):
        _build_trajectory(series, fps=0)


@pytest.mark.heavy
def test_the_minimum_rate_is_accepted(series):
    assert _build_trajectory(series, fps=0.01).document["frames"]["fps"] == 0.01


@pytest.mark.heavy
def test_frames_loop_unless_the_call_says_otherwise(series):
    """There is no control for this, so the call is the only place it is said."""
    assert _build_trajectory(series).document["frames"]["mode"] == "loop"
    assert _build_trajectory(series, playback_mode="once").document["frames"]["mode"] == "once"


@pytest.mark.heavy
def test_an_unknown_playback_mode_is_refused(series):
    with pytest.raises(ValueError, match="unknown playback_mode"):
        _build_trajectory(series, playback_mode="bounce")


def test_an_empty_sequence_is_refused():
    with pytest.raises(ValueError, match="at least one frame"):
        build_trajectory([])


def test_a_plain_sequence_is_captioned_by_frame_number_until_it_is_told_otherwise():
    walk = _walk(4)
    assert build_trajectory(walk).labels == ("0", "1", "2", "3")
    assert build_trajectory(walk, labels="abcd").labels == ("a", "b", "c", "d")


@pytest.mark.heavy
def test_captions_survive_the_verb_that_shows_the_frames():
    """`show` builds the frame set itself, so the words have to travel with it."""
    shown = cavitas.show(_walk(3), labels=["cold", "warm", "hot"], mode="serve")
    try:
        assert shown.document["frames"]["labels"] == ["cold", "warm", "hot"]
    finally:
        shown.stop()


def test_captions_are_one_per_frame_or_none():
    with pytest.raises(ValueError, match="2 labels for 3 frames"):
        cavitas.show(_walk(3), labels=["cold", "hot"], mode="serve")


# --- the written file --------------------------------------------------------


@pytest.mark.heavy
def test_a_written_scene_is_read_back_without_recomputing_anything(series, tmp_path):
    written = _build_trajectory(series, fps=8).write(tmp_path / "run")
    assert written.name.endswith(SCENE_SUFFIX)
    again = _read_view(written)
    assert again.document["frames"]["count"] == len(build_trajectory(series))
    assert again.document["sites"] == json.loads(written.read_text())["document"]["sites"]


@pytest.mark.heavy
def test_a_member_can_be_titled_in_words_and_keeps_its_identifier(framework):
    """An agent keys rows by a digest; the person reading knows them as words."""
    viewer = _build_selection(
        [
            (framework, {"title": "CO2 in the large cage", "locator": "a1b2c3", "margin": 0.4}),
            (_other(framework), {"title": "CO2 at the window", "margin": -0.1}),
        ],
        query="margin < 0.5 A",
    )
    rows = viewer.selection["items"]
    assert [row["title"] for row in rows] == ["CO2 at the window", "CO2 in the large cage"]
    assert [row["name"] for row in rows] == ["", "a1b2c3"], "the key it was given, and no other"
    assert not any("title" in row["values"] for row in rows), "words are not a value to filter on"
    assert not any("locator" in row["values"] for row in rows), "nor is the key"
    assert viewer.selection["documents"][0]["title"] == "CO2 at the window"


@pytest.mark.heavy
def test_a_member_nothing_names_is_not_given_a_name(framework):
    """A reduced formula standing in for a key is the formula line written twice."""
    viewer = _build_selection(
        [(framework, {"margin": 0.4}), (_other(framework), {"margin": -0.1})], query="q"
    )
    rows = viewer.selection["items"]
    assert [row["name"] for row in rows] == ["", ""]
    assert all(row["formula"] for row in rows), "what it is, which the row draws once"


@pytest.mark.heavy
def test_a_written_set_keeps_its_query_and_its_members(framework, tmp_path):
    viewer = _build_selection(
        [(framework, {"margin": 0.4}), (_other(framework), {"margin": -0.1})], query="q", of=99
    )
    again = _read_view(viewer.write(tmp_path / "set"))
    assert again.selection["query"] == "q"
    assert again.selection["of"] == 99
    assert len(again.selection["documents"]) == 2


def test_a_scene_file_from_a_version_this_code_does_not_read_is_refused(tmp_path):
    path = tmp_path / "old.cavitas.json"
    path.write_text(json.dumps({"version": 0, "document": {}}), encoding="utf-8")
    with pytest.raises(ValueError, match="version 0 scene file"):
        _read_view(path)


@pytest.mark.heavy
def test_showing_a_written_scene_reports_what_is_in_it(series, tmp_path, monkeypatch):
    written = _build_trajectory(series, fps=8).write(tmp_path / "run")
    shown = cavitas.show(str(written), mode="serve")
    try:
        assert isinstance(shown, View)
        assert shown.kind == "structure", "a written scene is drawn, not re-dispatched"
        assert "frames" in repr(shown) or "fps" in repr(shown)
        assert shown.open_url.startswith("http://localhost:")
        # The forward it names, not the spelling of the flags in front of it --
        # `ExitOnForwardFailure` sits between `-N` and `-L`. See `tunnel_command`.
        assert shown.tunnel.startswith("ssh -N ")
        assert ":127.0.0.1:" in shown.tunnel and " -L " in shown.tunnel
    finally:
        shown.stop()


# --- what it reports ---------------------------------------------------------


@pytest.mark.heavy
def test_the_repr_is_the_message_an_agent_relays(framework):
    shown = cavitas.show(
        [(framework, {"margin": 0.4}), (_other(framework), {"margin": -0.031})],
        query="margin < 0.5 A",
        of=10137,
        mode="serve",
    )
    try:
        text = repr(shown)
        assert "2 of 10,137 structures" in text
        assert "sorted by margin" in text
        assert "worst margin -0.031" in text
        assert "http://localhost:" in text
        assert shown.tunnel in text, "the whole forward travels in the message"
        assert "page=" in text and "bytes" in text
    finally:
        shown.stop()


@pytest.mark.heavy
def test_the_summary_of_a_sequence_says_how_long_it_runs(series):
    shown = cavitas.show(series, fps=10, mode="serve")
    try:
        assert "frames of" in repr(shown)
        assert "at 10 fps" in repr(shown)
    finally:
        shown.stop()


# --- delivery is the product's decision ---------------------------------------


@pytest.mark.heavy
def test_a_set_that_fits_rides_in_the_page_and_a_set_that_does_not_asks(framework, monkeypatch):
    """No argument from the caller either way, and the repr says which."""
    from cavitas.studio import selection as module

    items = [(framework, {"margin": 0.4}), (_other(framework), {"margin": -0.1})]

    whole = _build_selection(items, query="q")
    assert embedded_members(whole.selection) == 2
    assert all(document is not None for document in whole.selection["documents"])

    # The budget is the only thing that decides, so shrinking it is how the
    # large-set behaviour is reached without building a large set.
    monkeypatch.setattr(module, "EMBED_BUDGET", 1)
    lean = _build_selection(items, query="q")
    assert embedded_members(lean.selection) == 1, "the scene the page opens on is always carried"
    assert lean.selection["documents"][1] is None


@pytest.mark.heavy
def test_embed_forces_either_mode_for_somebody_who_has_said_which(framework):
    items = [(framework, {"margin": 0.4}), (_other(framework), {"margin": -0.1})]
    assert embedded_members(_build_selection(items, query="q", embed=True).selection) == 2
    assert embedded_members(_build_selection(items, query="q", embed=False).selection) == 1


@pytest.mark.heavy
def test_the_repr_says_which_delivery_it_chose(framework):
    items = [(framework, {"margin": 0.4}), (_other(framework), {"margin": -0.1})]
    shown = cavitas.show(items, query="q", embed=False, mode="serve")
    try:
        assert "storage=documents" in repr(shown)
    finally:
        shown.stop()
    shown = cavitas.show(items, query="q", embed=True, mode="serve")
    try:
        assert "storage=documents" in repr(shown)
    finally:
        shown.stop()


@pytest.mark.heavy
def test_a_member_the_page_did_not_get_is_handed_over_on_request(framework):
    """And it is the same scene either way: one call builds both."""
    members = [(framework, {"m": 0.4}), (_other(framework), {"m": -0.1})]
    lean = _build_selection(members, query="q", embed=False)
    whole = _build_selection(members, query="q", embed=True)

    answer = lean.item_request({"id": "x", "index": 1})
    assert answer["ok"] and answer["index"] == 1
    assert answer["document"]["sites"] == whole.selection["documents"][1]["sites"]
    assert answer["document"]["cavities"] == whole.selection["documents"][1]["cavities"]


@pytest.mark.heavy
def test_an_index_from_a_page_is_checked_rather_than_trusted(framework):
    viewer = _build_selection(
        [(framework, {"m": 0.4}), (_other(framework), {"m": -0.1})], query="q", embed=False
    )
    assert "so 7 is not one" in viewer.item_request({"id": "x", "index": 7})["error"]
    assert "so -1 is not one" in viewer.item_request({"id": "x", "index": -1})["error"]
    assert "by index" in viewer.item_request({"id": "x", "index": "second"})["error"]
    from cavitas.studio.web import View

    plain = View(framework)
    assert "not showing a set" in plain.item_request({"id": "x", "index": 0})["error"]


@pytest.mark.heavy
def test_a_corpus_sized_manifest_still_fits_in_a_page(framework):
    """Eighty bytes a row, so the list scales to anything the export produces."""
    items = [(framework, {"margin": 0.001 * index}) for index in range(10_137)]
    viewer = _build_selection(items, query="margin < 10 A", of=10_137, embed=False)
    manifest = viewer.selection
    assert len(manifest["items"]) == 10_137
    assert embedded_members(manifest) == 1, "one structure built, not ten thousand"
    rows = json.dumps({**manifest, "documents": []}, separators=(",", ":"))
    assert len(rows) < 1_000_000, f"{len(rows)} bytes of manifest"


# --- heterogeneity ------------------------------------------------------------


@pytest.mark.heavy
def test_members_of_different_shapes_keep_their_own_cavities_and_labels(framework):
    """Different formulas, different atom counts, different cavity counts."""
    from pymatgen.core import Lattice

    wide = Structure(
        Lattice.cubic(16.0),
        ["Al", "Al", "Al", "Al"],
        [[0, 0, 0], [0.5, 0, 0], [0, 0.5, 0], [0, 0, 0.5]],
    )
    members = [
        (framework, {"margin": 0.4}),
        (_other(framework), {"margin": -0.1}),
        (wide, {"margin": 0.9}),
    ]
    viewer = _build_selection(members, query="three shapes", cavities=True)
    documents = viewer.selection["documents"]
    counts = [len(document["sites"]) for document in documents]
    assert len(set(counts)) == 3, counts
    formulas = [row["formula"] for row in viewer.selection["items"]]
    assert len(set(formulas)) == 3, formulas
    # No label leaks between members: each list is its own, and a label that
    # names nothing in a member must not arrive from its neighbour.
    labels = [{cavity["label"] for cavity in document["cavities"]} for document in documents]
    for index, document in enumerate(documents):
        assert {cavity["label"] for cavity in document["cavities"]} == labels[index]
    assert len({len(group) for group in labels}) > 1, "the members differ in cavity count"


@pytest.mark.heavy
def test_one_value_and_six_values_produce_the_same_row_shape(framework):
    """The row is a name and a primary value; the rest is the open body."""
    lean = _build_selection(
        [(framework, {"margin": 0.4}), (_other(framework), {"margin": -0.1})], query="q"
    )
    rich = _build_selection(
        [
            (framework, dict(margin=0.4, free_radius=2.4, tilt=90, cavity="A1", contact=3.3, guests=2)),
            (_other(framework), dict(margin=-0.1, free_radius=1.1, tilt=0, cavity="B1", contact=2.2, guests=1)),
        ],
        query="q",
        value="margin",
    )
    assert lean.selection["value"] == rich.selection["value"] == "margin"
    assert set(lean.selection["items"][0]) == set(rich.selection["items"][0])
    assert len(lean.selection["items"][0]["values"]) == 1
    assert len(rich.selection["items"][0]["values"]) == 6


# --- the union list, rung by rung ---------------------------------------------


@pytest.mark.heavy
def test_rung_two_of_a_played_series_is_the_two_guest_insertion(framework, analysis, series):
    """What the panel draws at rung two has to be what that call produces."""
    labels = [cavity.label for cavity in analysis]
    direct = cavitas.insert_guest(
        framework, "CO2", cavity=labels[:2], cavity_analysis=analysis
    )
    frames = build_trajectory(series)
    rung = next(index for index, item in enumerate(series) if item.count == 2)
    held = frames.frame(rung)
    assert len(held) == len(direct.structure)
    assert held == pytest.approx(
        np.asarray([site.coords for site in direct.structure]), abs=1e-6
    )


@pytest.mark.heavy
def test_the_products_own_table_needs_no_value_argument(framework):
    """The one-liner in the docs has twenty-two columns, and has to just work.

    Asking whoever filtered `guest_poses.parquet` to also name which of its
    columns a list should lead with is asking them to do the product's work.
    cavitas wrote those columns and knows which one the vocabulary is about.
    """
    from cavitas.optimade import POSE_ROW_COLUMNS

    row = {name: 0.0 for name in POSE_ROW_COLUMNS if name != "locator"}
    selection = build_selection(
        [(framework, {**row, "margin": 0.4}), (_other(framework), {**row, "margin": -0.1})],
        query="margin < 0.5 A",
    )
    assert selection.value == "margin"
    assert selection.sort == "margin"
    assert [item.values["margin"] for item in selection.items] == [-0.1, 0.4]


@pytest.mark.heavy
def test_a_table_cavitas_did_not_write_still_refuses_by_name(framework):
    """Choosing between a stranger's columns would be a guess, not a decision."""
    with pytest.raises(ValueError, match="Pass value= to name it"):
        build_selection(
            [(framework, {"enthalpy": 1.0, "entropy": 2.0}), (_other(framework), {"enthalpy": 3.0, "entropy": 4.0})],
            query="q",
        )


# --- a set whose members are sequences -----------------------------------------


@pytest.mark.heavy
def test_a_set_of_sequences_plays_each_member_at_the_rate_asked_for(series):
    """The two features compose, so the rate has to survive the one verb."""
    frames = build_trajectory(series)
    shown = cavitas.show(
        [(frames, {"locator": "one"}), (frames, {"locator": "two"})],
        query="every run",
        fps=6,
        mode="notebook",
    )
    assert shown.document["frames"]["fps"] == 6.0
    assert [row["name"] for row in shown.selection["items"]] == ["one", "two"]


@pytest.mark.heavy
def test_a_run_in_a_set_plays_as_a_sequence_does(framework):
    """A Trajectory carries a structure too, and was once drawn as that one still."""
    def run(count):
        return cavitas.Trajectory(framework, np.array([framework.cart_coords + [0, 0, 0.1 * at] for at in range(count)]))

    shown = cavitas.show([(run(2), {"locator": "two"}), (run(3), {"locator": "three"})], query="every run", mode="notebook")
    assert [document["frames"]["count"] for document in shown.selection["documents"]] == [2, 3]


@pytest.mark.heavy
def test_a_set_of_one_sequence_collapses_to_that_sequence(series):
    """A set of one is a detail view, and the detail view of a sequence plays."""
    frames = build_trajectory(series)
    shown = cavitas.show(
        [(frames, {"locator": "only"})], query="every run", fps=6, mode="notebook"
    )
    assert shown.kind == "frames"
    assert shown.selection is None
    assert shown.document["frames"]["fps"] == 6.0


@pytest.mark.heavy
def test_structures_that_correspond_are_packed_and_play_at_the_rate_asked_for(framework):
    """The merge, in one assertion: a queried set is a sequence if it is one.

    This used to assert the opposite -- that a rate never reached a set of
    structures -- because a set of structures could not play. It can now, when
    its members correspond, and that is the point: what decides is the data and
    not the presence of a `query=`.
    """
    shown = cavitas.show(
        [framework, _moved(framework)], query="every run", fps=6, mode="notebook"
    )
    assert shown.kind == "frames"
    assert shown.storage == "packed"
    assert shown.document["frames"]["fps"] == 6.0
    assert shown.selection["query"] == "every run", "and it is still the set it was"


@pytest.mark.heavy
def test_structures_that_do_not_correspond_keep_their_own_documents(framework):
    """Different atoms have no step between them, so there is nothing to pack."""
    shown = cavitas.show([framework, _other(framework)], query="two shapes", mode="notebook")
    assert shown.kind == "frames"
    assert shown.storage == "documents"
    assert "frames" not in shown.document


@pytest.mark.heavy
def test_a_titled_set_of_unrelated_structures_is_titled_by_its_members(framework):
    shifted = framework.copy()
    shifted.remove_sites([0])
    view = View([(framework, {"image": 0}), (shifted, {"image": 1})], title="band", value="image")
    assert view.storage != "packed"
    assert len(view.selection["items"]) == 2
    assert view.title == "band"
