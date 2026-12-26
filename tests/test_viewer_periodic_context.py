"""Whole-list coordinates, identity, periodic copies and model export contract."""

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

import cavitas
from cavitas.studio.correspondence import SequenceCutWarning, correspond
from cavitas.studio.periodic_context import prepare_selection
from cavitas.studio.selection import build_selection, selection_document, _build_selection
from cavitas.studio.trajectory import build_trajectory, _build_trajectory
from cavitas.studio.display_primitives import display_primitives
from cavitas.studio.model_files import Sphere, Cylinder


def molecule(x, angle=0, lattice=None):
    lattice = lattice or Lattice.cubic(10)
    axis = np.array([np.cos(angle), np.sin(angle), 0]) * 1.16
    center = np.array([x, 5, 5])
    xyz = np.array([center, center + axis, center - axis])
    return Structure(lattice, ["C", "O", "O"], (xyz @ lattice.inv_matrix) % 1)


def docs(frames):
    selection = build_selection([(frame, {"image": i}) for i, frame in enumerate(frames)],
                                query="band", sort="image")
    return selection_document(selection)[1]


def test_whole_list_unwraps_and_keeps_a_common_envelope():
    documents = docs([molecule(8), molecule(9.9, 0.3), molecule(11.8, 0.6)])
    assert len({d["periodicContext"]["id"] for d in documents}) == 1
    for i, document in enumerate(documents):
        xyz = np.array([s["cartesian"] for s in document["sites"]])
        assert xyz.mean(0)[0] == pytest.approx([8, 9.9, 11.8][i])
        assert np.linalg.norm(xyz[1] - xyz[0]) == pytest.approx(1.16)
        assert document["periodicContext"]["low"] == documents[0]["periodicContext"]["low"]
    assert documents[2]["periodicContext"]["incoming"]["step"]["rung"] != "none"


def test_reordered_frame_cuts_instead_of_inventing_atom_identities():
    a, b = molecule(8), molecule(9.9, 0.3)
    b = Structure.from_sites([b[i] for i in [2, 0, 1]])
    documents = docs([a, b])
    assert documents[1]["selectionCut"]
    assert all("periodicContext" not in document for document in documents)


def test_atom_indexed_rotation_plays_without_symmetry_reversal():
    angles = np.deg2rad([-90, -181.688, -273.212, -359.788])
    structures = [molecule(5, angle) for angle in angles]
    documents = docs(structures)

    rendered = []
    for document in documents[1:]:
        incoming = document["periodicContext"]["incoming"]
        assert incoming["mapping"] == [0, 1, 2]
        quaternion = incoming["turns"][0]["quaternion"]
        rendered.append(np.degrees(2 * np.arctan2(quaternion[3], quaternion[0])))
    assert rendered == pytest.approx([-91.688, -91.524, -86.576])

    trajectory = build_trajectory(structures)
    played = [
        np.degrees(2 * np.arctan2(moves[0].quaternion[3], moves[0].quaternion[0]))
        for moves in trajectory.rigid_moves
    ]
    assert played == pytest.approx(rendered)


def test_triclinic_unwrap_keeps_molecule_whole():
    lattice = Lattice([[10, 0, 0], [8, 6, 0], [0, 0, 10]])
    documents = docs([molecule(8, lattice=lattice), molecule(10, lattice=lattice)])
    a, b = [np.array([s["cartesian"] for s in d["sites"]]) for d in documents]
    np.testing.assert_allclose(b - a, np.tile([2, 0, 0], (3, 1)), atol=1e-8)


def test_trajectory_uses_continuous_whole_molecules_too():
    frames = build_trajectory([molecule(8), molecule(9.9, 0.3), molecule(11.8, 0.6)])
    assert not any(step.cut for step in frames.steps)
    np.testing.assert_allclose(frames.positions.mean(1)[:, 0], [8, 9.9, 11.8])
    document = _build_trajectory(frames).document
    assert "periodicContext" in document
    assert document["periodicContext"]["fractionalHigh"][0][0] > 1


def test_trajectory_context_uses_supplied_bonds_for_overlapping_molecules():
    first = molecule(5)
    second = molecule(5.1)
    overlaid = Structure.from_sites([*first, *second])
    bonds = [
        (0, 1, (0, 0, 0)),
        (0, 2, (0, 0, 0)),
        (3, 4, (0, 0, 0)),
        (3, 5, (0, 0, 0)),
    ]

    viewer = _build_trajectory([overlaid], bonds=bonds)

    assert viewer.document["periodicContext"]["units"] == [[0, 1, 2], [3, 4, 5]]


def test_indistinguishable_molecules_keep_the_identities_their_indices_supply():
    a, b = molecule(2), molecule(7)
    first = Structure.from_sites([*a, *b])
    second = Structure.from_sites([*molecule(4.5), *molecule(9.5)])
    match = correspond(first, second)
    assert not match.cut
    assert match.mapping == tuple(range(6))


def test_half_cell_translation_does_not_guess_a_direction():
    assert correspond(molecule(2), molecule(7)).cut


def test_initial_split_molecule_is_assembled_before_trajectory_unwrap():
    frames = build_trajectory([molecule(9.9, .1), molecule(11.8, .4)])
    for xyz in frames.positions:
        assert np.linalg.norm(xyz[1] - xyz[0]) == pytest.approx(1.16)
    shifted = frames.rebased(frames.positions[0] + [10, 0, 0])
    np.testing.assert_allclose(shifted.rigid_moves[0][0].start_center,
                               np.asarray(frames.rigid_moves[0][0].start_center) + [10, 0, 0])


def test_a_deforming_molecule_keeps_the_sequence_and_loses_only_its_rigid_turn():
    """A reaction path deforms the thing that reacts, and indices still hold.

    The shape of a finite unit is evidence about whether a rigid morph is an
    honest picture, never about which atom is which. `fit_rigid` is where that
    evidence is weighed, and it weighs it per unit; weighing it again here cost
    a whole NEB band its continuity over one stretched bond.
    """
    changed = molecule(3)
    changed.translate_sites([1], [.15, 0, 0], frac_coords=False)
    documents = docs([molecule(3), changed])
    assert not any(document.get("selectionCut") for document in documents)
    assert len({document["periodicContext"]["id"] for document in documents}) == 1
    assert documents[1]["periodicContext"]["incoming"]["turns"] == []


def test_lazy_list_does_not_claim_to_have_scanned_missing_frames():
    document = docs([molecule(3)])[0]
    prepare_selection([document, None])
    assert "periodicContext" not in document


@pytest.mark.parametrize("opening", [False, True])
def test_cavity_search_preserves_the_band_coordinates_and_matching(monkeypatch, opening):
    from copy import deepcopy
    from cavitas.studio import web

    monkeypatch.setattr(web, "search_cavities", lambda *args, **kwargs: ())
    # `cavities=True` is what keeps this band on the document path. A band whose
    # members correspond is otherwise packed into one scene and a block of
    # coordinates, and a packed page has no per-member document to search or to
    # preserve -- see `pack_selection`. Asking for a cavity menu per member is
    # asking for something one shared scene cannot hold, so it refuses to pack,
    # and that refusal is what this test needs.
    viewer = _build_selection(
        [molecule(8), molecule(9.9, .3), molecule(11.8, .6)], query="band", cavities=True
    )
    original = deepcopy(viewer.selection["documents"])
    # Search every member, including the one that has crossed the cell face,
    # then search it again just as changing the cavity threshold would do.
    for index in [0, 1, 2, 2]:
        answer = viewer.search_request({"index": index, "opening": opening})
        assert answer["ok"], answer
        document = answer["document"]
        assert document["periodicContext"] == original[index]["periodicContext"]
        assert document["selectionIndex"] == index
        np.testing.assert_allclose([s["cartesian"] for s in document["sites"]],
                                   [s["cartesian"] for s in original[index]["sites"]])
        assert document["bonds"] == original[index]["bonds"]
        assert document["crossBonds"] == original[index]["crossBonds"]
        for guest, before in zip(document["guests"], original[index]["guests"], strict=True):
            np.testing.assert_allclose(guest["center"], before["center"])
    assert viewer.document is viewer.selection["documents"][0]


def test_search_preserves_trajectory_and_explicit_selection_cut(monkeypatch):
    from copy import deepcopy
    from cavitas.studio import web

    monkeypatch.setattr(web, "search_cavities", lambda *args, **kwargs: ())
    viewer = _build_trajectory(build_trajectory([molecule(8), molecule(9.9, .3)]))
    before = deepcopy(viewer.document)
    answer = viewer.search_request({})
    assert answer["ok"], answer
    for key in ("frames", "periodicContext", "sites"):
        assert answer["document"][key] == before[key]

    reordered = molecule(9.9, 0.3)
    reordered = Structure.from_sites([reordered[i] for i in [2, 0, 1]])
    viewer = _build_selection([molecule(8), reordered], query="reordered atoms")
    reason = viewer.selection["documents"][1]["selectionCut"]
    answer = viewer.search_request({"index": 1})
    assert answer["ok"], answer
    assert answer["document"]["selectionCut"] == reason


def test_sequence_metadata_is_not_transferred_to_different_atoms():
    from cavitas.studio.periodic_context import retain_sequence

    before = docs([molecule(8), molecule(9.9)])[0]
    changed = docs([molecule(4)])[0]
    retain_sequence(before, changed)
    assert "periodicContext" not in changed
    assert "selectionIndex" not in changed


def test_export_uses_explicit_display_geometry_and_validates_it():
    rows = [{"start": [11, 2, 3], "radius": .2, "color": 0xFF0000, "alpha": .5},
            {"start": [11, 2, 3], "end": [12, 2, 3], "radius": .1, "color": 0, "alpha": 1}]
    primitives = display_primitives(rows)
    assert isinstance(primitives[0], Sphere)
    assert primitives[0].center == (11, 2, 3)
    assert isinstance(primitives[1], Cylinder)
    with pytest.raises(ValueError, match="finite"):
        display_primitives([{**rows[0], "start": [float("nan"), 0, 0]}])


def test_a_band_that_corresponds_is_packed_and_keeps_its_playhead():
    """The merge, from the other side: a queried band is a sequence if it is one.

    It used to be a gallery of strangers because it carried a `query=`, and
    `prepare_selection` gave it a `periodicContext` per member with an
    `incoming` step to morph across. Packed, there is one document and one
    `periodicContext` from `prepare_trajectory`, and the frames themselves are
    the correspondence -- which is what lets the playhead draw a curve through
    them rather than a chord between each pair.
    """
    viewer = _build_selection([molecule(8), molecule(9.9, .3), molecule(11.8, .6)], query="band")
    assert viewer.selection["packed"] is True
    assert viewer.selection["query"] == "band", "and it is still the set it was"
    assert [row["name"] for row in viewer.selection["items"]]
    assert viewer.selection["documents"] == [None, None, None]

    block = viewer.document["frames"]
    assert block["count"] == 3
    assert [step["rung"] for step in block["steps"]] != ["none", "none"], "it corresponds"
    assert viewer.document["periodicContext"]["index"] == 0
    assert "selectionIndex" not in viewer.document


def chained(gap, slide=0.0):
    """An extended carbon chain, and an O2 that reaches it when the gap closes.

    At a wide gap the O2 is a finite unit of its own; closed up it bonds onto
    the chain and the frame has no finite unit at all. The guest is a guest in
    both, which is the thing the host ceiling must not be asked about.
    """
    lattice = Lattice.cubic(9)
    chain = [[1.5 * i + slide, 1, 1] for i in range(6)]
    guest = [[2, 1 + gap, 1], [2, 2.2 + gap, 1]]
    xyz = np.array(chain + guest)
    return Structure(lattice, ["C"] * 6 + ["O", "O"], xyz @ lattice.inv_matrix)


def test_a_guest_that_binds_the_wall_is_still_judged_as_a_guest():
    documents = docs([chained(3.5), chained(1.4)])
    assert not any(document.get("selectionCut") for document in documents)
    assert len({document["periodicContext"]["id"] for document in documents}) == 1


def test_the_host_ceiling_still_holds_when_the_guest_changes_membership():
    documents = docs([chained(3.5), chained(1.4, slide=2.0)])
    assert documents[1]["selectionCut"] == "indexed framework sites exceed the matching distance"


def test_a_cut_set_says_on_the_terminal_that_it_became_several_runs():
    reordered = molecule(9.9, 0.3)
    reordered = Structure.from_sites([reordered[i] for i in [2, 0, 1]])
    with pytest.warns(SequenceCutWarning, match="member 1"):
        docs([molecule(8), reordered])


def test_an_uncut_set_says_nothing():
    import warnings

    with warnings.catch_warnings():
        warnings.simplefilter("error", category=SequenceCutWarning)
        docs([molecule(8), molecule(9.9, 0.3), molecule(11.8, 0.6)])


def test_a_molecule_stored_whole_across_another_face_does_not_jump_a_cell():
    documents = docs([molecule(0.5), molecule(0.6)])
    for document in documents:
        del document["periodicContext"], document["selectionIndex"]
    first = documents[0]
    first["sites"][2]["cartesian"][0] += 10
    first["crossBonds"] = [{**first["bonds"].pop(1), "image": [-1, 0, 0]}]
    prepare_selection(documents)
    assert documents[1]["periodicContext"]["incoming"]["step"]["worst"] == pytest.approx(0.1)



def test_a_served_run_is_boxed_where_its_atoms_go_and_a_wandering_molecule_where_it_starts():
    side, count = 12.0, 40
    first = np.array([[0.4, 5, 5], [10.4, 1.5, 9], [9.24, 1.5, 9], [11.56, 1.5, 9], [3, 6, 3], [1.84, 6, 3], [4.16, 6, 3]])
    frames = np.repeat(first[None], count, 0)
    frames[-3:, 0, 0] -= 0.9
    frames[-3:, 1:4, 0] += 1.8
    frames[:, 4:, 1] += np.linspace(0, 30, count)[:, None]
    structure = Structure(Lattice.cubic(side), ["Au", *["C", "O", "O"] * 2], first, coords_are_cartesian=True)
    context = cavitas.View(cavitas.Trajectory(structure, frames % side, stream=True), cavities=()).document["periodicContext"]
    low, high = (np.array(context[key]) * side for key in ("fractionalLow", "fractionalHigh"))
    np.testing.assert_allclose([low[0, 0], high[0, 0]], [-0.5, 0.4], atol=1e-6)
    np.testing.assert_allclose(high[1:4, 0], 12.2 + 1.16, atol=1e-6)
    np.testing.assert_allclose([low[4:, 1].min(), high[4:, 1].max()], [6 - 1.16, 6 + 1.16], atol=1e-6)


def test_a_served_run_names_what_travels_a_cell_and_follows_a_lone_atom_on_its_own_path():
    side, count = 12.0, 60
    first = np.array([[0.4, 5, 5], [3, 6, 3], [1.84, 6, 3], [4.16, 6, 3], [6, 6, 9], [1, 1, 10]])
    frames = np.repeat(first[None], count, 0)
    frames[:, 1:4, 1] += np.linspace(0, 30, count)[:, None]
    frames[:, 4, 0] -= np.linspace(0, 26, count)
    frames[:, 5, 2] += np.linspace(0, 7, count)
    structure = Structure(Lattice.cubic(side), ["Au", "C", "O", "O", "Li", "Li"], first, coords_are_cartesian=True)
    view = cavitas.View(cavitas.Trajectory(structure, frames % side, stream=True), cavities=())
    assert view.document["periodicContext"]["travels"] == [[1, 2, 3], [4]]
    placed = view.stream.frames_placed(range(count))
    np.testing.assert_allclose(placed, frames, atol=1e-5)
    # The one that goes half a cell and no more is boxed where it goes.
    high = np.array(view.document["periodicContext"]["fractionalHigh"]) * side
    np.testing.assert_allclose(high[5, 2], 17, atol=1e-5)
