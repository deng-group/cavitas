"""trail=: copies of the moving molecule on a single frame (spec/figure/trail.md)."""

import base64
from pathlib import Path

import numpy as np
import pytest
from ase import Atoms

import cavitas
from cavitas.cavity.detection import Cavity

#: A 104-site aluminium formate framework, empty.
SAMPLE = Path(__file__).resolve().parents[1] / "sample_data" / "Al_0co2-1.cif"
from cavitas.studio.still_page import mark_fields

pytestmark = pytest.mark.heavy

#: A CO2 sliding 6 A along x past one Ne that stays put, in 13 frames 0.5 A apart.
STEP_A, FRAMES = 0.5, 13


@pytest.fixture(scope="module")
def band():
    frames = []
    for k in range(FRAMES):
        x = 2.0 + STEP_A * k
        frames.append(Atoms("NeCO2", positions=[(5, 1, 1), (x, 5, 5), (x - 1.16, 5, 5), (x + 1.16, 5, 5)],
                            cell=[10, 10, 10], pbc=True))
    return frames


def view(band, **trail):
    return cavitas.View(band, trail=trail or [0, 6, 12], remember_settings=False, title="")


def bond_set(document):
    return {(b["start"], b["end"], tuple(b.get("image", (0, 0, 0)))) for b in document["bonds"] + document.get("crossBonds", [])}


def test_copies_are_bonded_only_inside_themselves(band):
    document = view(band, frames=[0, 4, 8, 12], frame=6).document
    for copy in document["trail"]["copies"]:
        own = set(copy["sites"])
        touching = [bond for bond in bond_set(document) if own & {bond[0], bond[1]}]
        assert len(touching) == 2 and all({bond[0], bond[1]} <= own for bond in touching)


def test_the_structure_is_untouched(band):
    plain = cavitas.View(band, remember_settings=False, title="").document
    trailed = view(band, frames=[0, 12], frame=6).document
    count = len(plain["sites"])
    assert {b for b in bond_set(trailed) if b[0] < count and b[1] < count} == bond_set(plain)
    assert [s["cartesian"] for s in trailed["sites"][:count]] == [s["cartesian"] for s in plain["sites"]]


def test_copies_stand_where_their_frame_draws_the_molecule(band):
    document = view(band, frames=[0, 12], frame=6).document
    sites = document["sites"]
    for copy in document["trail"]["copies"]:
        carbon = np.asarray(sites[copy["sites"][0]]["cartesian"])
        assert np.allclose(carbon, [2.0 + STEP_A * copy["at"], 5, 5], atol=1e-6)


def test_every_pose_in_band_order_the_shown_one_in_its_place(band):
    # A newer frame sits on an older one (user 2026-10-28), the shown frame included: 12 covers 6.
    parts = {p["name"]: p for p in view(band, frames=[12, 0, 4], frame=6).document["parts"]}
    assert [parts[name]["stack"] for name in ("trail 0", "trail 4", "trail shown", "trail 12")] == [0, 1, 2, 3]
    assert parts["trail shown"]["sites"] == [1, 2, 3]


def test_every_pose_is_drawn_once(band):
    parts = view(band, frames=[0, 12], frame=6).document["parts"]
    assert all(part["style"]["periodicOpacity"] == 0 and part["style"]["opacity"] == 1 for part in parts)


def test_a_caller_part_on_the_molecule_keeps_its_look_and_goes_on_top(band):
    border = {"sites": [1], "with_bonded": "O", "edge_color": "#ff0000", "edge_width": 0.12}
    document = cavitas.View(band, trail={"frames": [0], "frame": 6}, parts={"co2": border},
                            remember_settings=False, title="").document
    parts = {p["name"]: p for p in document["parts"]}
    assert "trail shown" not in parts and parts["co2"]["stack"] == 1 and parts["co2"]["edge"]["color"] == "#ff0000"


def test_labels_sit_on_the_leading_atom(band):
    trail = view(band, frames=[0, 12], frame=6).document["trail"]
    leading = {copy["label"]: copy["sites"][2] for copy in trail["copies"]}  # the O at +x, the way it travels
    assert trail["labels"][3] == "6"
    assert all(trail["labels"][site] == label for label, site in leading.items())


def test_auto_is_a_touching_chain(band):
    # Collinear copies touch while their C stand under 2.32 A (the molecule) + 0.78 A (two O outlines) apart.
    assert view(band, frames="auto", frame=6).document["trail"]["frames"] == [0, 12]


def test_labels_false_places_without_printing(band):
    document = view(band, frames=[0], frame=6, labels=False).document
    assert document["trail"]["labels"] and "atomText" not in document["trail"] and not document.get("atomText")


def test_a_picture_keeps_the_trail_labels_beside_its_own(band):
    document = view(band, frames=[0], frame=6).document
    texts = mark_fields(document, atom_text={0: "Ne"})["atomText"]
    assert len(texts) == 2


def test_refusals_name_the_problem(band):
    with pytest.raises(ValueError, match="13 frames"):
        view(band, frames=[0, 13])
    with pytest.raises(ValueError, match="sequence"):
        cavitas.View(band[0], trail=[0], remember_settings=False, title="")
    with pytest.raises(ValueError, match="not both"):
        view(band, frames=[0], path=[0.5])


def test_every_label_is_on_the_same_atom_and_a_crowded_one_is_dropped(band):
    # Copy 7's leading O stands 0.5 A from the shown frame's labelled O: its number is dropped, never moved to
    # another atom, so every number stands on the same atom of the molecule (user 2026-10-09).
    with pytest.warns(UserWarning, match="dropped"):
        trail = view(band, frames=[0, 7, 12], frame=6).document["trail"]
    assert trail["dropped"] == ["7"]
    on = {site - copy["sites"][0] for copy in trail["copies"] for site in copy["sites"] if site in trail["labels"]}
    assert on == {2} and trail["labels"][3] == "6"


#: The turn: 90 degrees in TURN frames; then the slide, 0.5 A a frame for SLIDE frames.
TURN, SLIDE = 16, 8


def turn_then_slide():
    """A CO2 turning 90 degrees about its C in the yz plane, then sliding 0.5 A a frame along y."""
    frames = []
    for k in range(TURN + SLIDE + 1):
        angle, centre = np.radians(min(k, TURN) * 90 / TURN), np.array([5.0, 5.0 + 0.5 * max(k - TURN, 0), 5.0])
        axis = np.array([0.0, np.sin(angle), np.cos(angle)]) * 1.16
        frames.append(Atoms("NeCO2", positions=[(1, 1, 1), centre, centre + axis, centre - axis], cell=[10, 10, 10],
                            pbc=True))
    return frames


def test_auto_fans_out_a_turn_seen_end_on():
    # Down z the CO2 of frame 0 is end-on, both O over its C; judged on screen every turn frame touched it.
    trail = cavitas.View(turn_then_slide(), trail={"frames": "auto", "frame": TURN}, camera_angles=(0, 0, 0),
                         remember_settings=False, title="").document["trail"]
    assert any(0 < frame < TURN for frame in trail["frames"])


def crossing_a_face(wrap):
    """The sample framework with a CO2 sliding 0.375 A a frame along y through the cell face at y = 0, each frame
    wrapped into the cell or not."""
    import ase.io

    host = ase.io.read(SAMPLE)
    frames = []
    for k in range(13):
        carbon = np.array([0.0, 3.0 - 0.375 * k, host.cell[2, 2] / 2])
        atoms = host + Atoms("CO2", positions=[carbon, carbon + (0, 1.16, 0), carbon - (0, 1.16, 0)])
        if wrap:
            atoms.wrap()
        frames.append(atoms)
    return frames


def bond_lengths(document):
    frames = document["frames"]
    every = np.frombuffer(base64.b64decode(frames["positions"]), "<f4").reshape(frames["count"], frames["sites"], 3)
    return [float(np.linalg.norm(at[b["end"]] - at[b["start"]])) for at in every for b in document["bonds"]]


@pytest.mark.parametrize("wrap", [False, True])
def test_a_band_with_cavities_is_one_sequence_with_no_bond_across_the_cell(wrap):
    # Given a cavity list, the band used to be drawn as one document per frame, each as its file wraps it, carrying the
    # reference frame's bonds: in a frame wrapped differently they crossed the cell.
    cavity = Cavity((0.5, 0.5, 0.5), (5.7, 5.7, 5.7), 2.0, 0, "A1")
    trailed = cavitas.View(crossing_a_face(wrap), cavities=[cavity], trail={"frames": [0, 12], "frame": 6},
                           remember_settings=False, title="")
    assert not (trailed.selection or {}).get("documents") or trailed.selection.get("packed")
    assert len(trailed.document["cavities"]) == 1
    assert max(bond_lengths(trailed.document)) < 3.0


def test_a_molecule_its_first_frame_stores_split_across_a_face_is_drawn_whole():
    # The reference frame's bonds join the molecule whole; the frames used to be drawn as their files store them, so a
    # CO2 stored with one O wrapped past the face drew a C-O bond the length of the cell.
    frames = []
    for k in range(FRAMES):
        atoms = Atoms("NeCO2", positions=[(5, 5, 1), (STEP_A * k, 5, 5), (STEP_A * k - 1.16, 5, 5),
                                          (STEP_A * k + 1.16, 5, 5)], cell=[10, 10, 10], pbc=True)
        atoms.wrap()
        frames.append(atoms)
    document = cavitas.View(frames, trail={"frames": [0, 12], "frame": 6}, remember_settings=False, title="").document
    assert max(bond_lengths(document)) < 3.0


def test_every_pose_is_drawn_in_the_image_the_shown_one_takes():
    # Frames 0 and 1 of this CO2 lie in the face a = 0; the rest slide into the cell. Each pose used to be placed by
    # its own centroid, so box={"guests": "high"} sent the poses in the face to a = 1 and left the others behind.
    import ase.io

    from cavitas.studio.box import placement

    host = ase.io.read(SAMPLE)
    middle = host.cell.lengths() / 2
    frames = [host + Atoms("CO2", positions=[(x, middle[1], middle[2] + dz) for dz in (0, 1.16, -1.16)])
              for x in (1e-6, 1e-6, 0.5, 1.0, 1.5)]

    for box, shift in ((None, 0), ({"guests": "high"}, 1)):
        view = cavitas.View(frames, trail={"frames": [0, 4], "frame": 1}, remember_settings=False, title="",
                            **({} if box is None else {"box": box}))
        document = view.document
        window = document["style"].get("window", {"origin": [0, 0, 0], "offset": [0, 0, 0], "tolerance": 1.0})
        images = placement(document, window, np.asarray([site["cartesian"] for site in document["sites"]]))
        poses = [document["trail"]["sites"], *(copy["sites"] for copy in document["trail"]["copies"])]
        assert {tuple(images[site]) for pose in poses for site in pose} == {(shift, 0, 0)}


def test_show_cavities_searches_the_band():
    document = cavitas.View(crossing_a_face(True), trail={"frames": [0], "frame": 6}, show_cavities=True,
                            remember_settings=False, title="").document
    assert document["cavities"]


def grey_share(png: bytes) -> int:
    """How many pixels of a picture are the C's grey: neither white, black nor red."""
    import io

    from PIL import Image

    pixels = np.asarray(Image.open(io.BytesIO(png)).convert("RGB")).astype(int)
    r, g, b = pixels[..., 0], pixels[..., 1], pixels[..., 2]
    return int(((abs(r - g) < 14) & (abs(g - b) < 14) & (r > 70) & (r < 200)).sum())


@pytest.mark.slow
def test_a_pose_hides_its_own_far_atom(chromium):
    # Seen nearly end-on a CO2's C stands in front of one O. A stacked pose wrote no depth and painted both O over
    # its C; drawn as a pose it now shows as much C as the molecule drawn plainly.
    frames = [Atoms("NeCO2", positions=[(1, 1, 1), (5, 2 + d, 5), (5, 3.16 + d, 5), (5, 0.84 + d, 5)],
                    cell=[10, 10, 10], pbc=True) for d in (0.0, 4.0)]
    seen = {}
    for name, extra in (("pose", {"trail": {"frames": [1], "frame": 0}}), ("plain", {})):
        view = cavitas.View(frames, cavities=(), theme="light", rendering="matte", camera_angles=(70, 0, 0),
                            camera_zoom=2.0, remember_settings=False, title="", show_unit_cell=False, **extra)
        with cavitas.stills(view, size=(400, 400), frame=0) as page:
            seen[name] = grey_share(page.still(density=1.0))
    assert seen["pose"] >= 1.6 * seen["plain"]  # two poses, each showing its C as the plain molecule does
