"""The clearance readout: one quantity computed twice, pinned to each other.

The panel shows a pose's collision margin while an angle is being typed, which
means the arithmetic runs in the browser. Two implementations of one number is a
drift risk, so the chain is nailed down at both joints:

* here, that ``cavitas.studio.panel_margin`` — the reduction written against the scene
  document — gives exactly what ``pose_contacts`` gives an insertion search;
* in ``web/scripts/contacts.test.mjs``, that the cell list in
  ``web/src/lib/contacts.ts`` gives exactly what this file recorded.

Both ends read ``web/scripts/contacts.fixture.json``, so neither test needs the
other language and neither can drift without the other noticing. Regenerate the
fixture with ``python tests/test_viewer_contacts.py`` after any change to what
the document carries.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest
from pymatgen.core import Structure

from cavitas import SIGMA_SCALE, analyze_cavities, insert_guest, View
from cavitas.studio import panel_margin
from cavitas.guest.geometry import Guest, rotation_from_angles
from cavitas.guest.pose_search import framework_index, pose_contacts

DATA = Path(__file__).resolve().parent / "data"
FIXTURE = Path(__file__).resolve().parents[1] / "web" / "scripts" / "contacts.fixture.json"

#: A spread of poses rather than one: the answer has to hold where the guest is
#: comfortable, where it is turned into a wall, and where the offset has walked
#: it out of the cavity it was placed in.
POSES = [
    {"angles": [0.0, 0.0, 0.0], "shift": [0.0, 0.0, 0.0]},
    {"angles": [90.0, 0.0, 0.0], "shift": [0.0, 0.0, 0.0]},
    {"angles": [30.0, -20.0, 15.0], "shift": [0.0, 0.0, 0.0]},
    {"angles": [12.0, -34.0, 56.0], "shift": [0.4, -0.3, 0.2]},
    {"angles": [0.0, 0.0, 0.0], "shift": [1.8, 0.0, 0.0]},
    {"angles": [-170.0, 20.0, 95.0], "shift": [-0.5, 0.9, -1.2]},
]

#: The tolerance the two answers are held to. Both reduce the same finite sum in
#: the same order of magnitude, so anything above rounding is a real difference.
TOLERANCE = 1e-9


def _scene() -> tuple[Structure, dict, str]:
    framework = Structure.from_file(DATA / "Al_0co2_empty.cif")
    analysis = analyze_cavities(
        framework, guest="CO2", top_k=None, backend="native", check_hydrogens=False
    )
    result = insert_guest(framework, "CO2", cavity="A1", cavity_analysis=analysis)
    return framework, View(result).document, "A1"


@pytest.fixture(scope="module")
def scene() -> tuple[Structure, dict, str]:
    return _scene()


def _search_margin(framework: Structure, document: dict, label: str, pose: dict) -> tuple:
    """What an insertion search measures for one pose, through its own machinery."""
    guest = Guest.from_value("CO2")
    entry = next(item for item in document["guests"] if item["label"] == label)
    center = np.asarray(entry["center"]) + np.asarray(pose["shift"])
    positions = center + guest.offsets @ rotation_from_angles(pose["angles"]).T
    margins, distances, guests, frameworks = pose_contacts(
        framework_index(framework), positions[None, :, :], guest, SIGMA_SCALE
    )
    return float(margins[0]), float(distances[0]), str(guests[0]), str(frameworks[0])


@pytest.mark.heavy
def test_the_document_carries_the_radii_the_search_uses(scene):
    """The browser cannot look a radius up, so the document brings it every one."""
    framework, document, _label = scene
    contacts = document["contacts"]

    assert contacts["scale"] == pytest.approx(SIGMA_SCALE, abs=0)
    assert set(contacts["radii"]) == {site.specie.symbol for site in framework}
    for _radius, symbol, _tree in framework_index(framework).trees:
        assert contacts["radii"][symbol] == pytest.approx(_radius, abs=0)


@pytest.mark.heavy
def test_the_panel_margin_is_the_margin_a_search_reports(scene):
    """The number beside the angle fields is the number ``insert_guest`` gives."""
    framework, document, label = scene

    for pose in POSES:
        expected = _search_margin(framework, document, label, pose)
        found = panel_margin(document, label, pose["angles"], pose["shift"])
        assert found.margin == pytest.approx(expected[0], abs=TOLERANCE)
        assert found.distance == pytest.approx(expected[1], abs=TOLERANCE)
        assert (found.guest, found.framework) == expected[2:]


@pytest.mark.heavy
def test_a_pose_walked_into_a_wall_reports_a_negative_margin(scene):
    """The readout's whole point is the sign, so both signs are actually reached."""
    _framework, document, label = scene
    margins = [panel_margin(document, label, pose["angles"], pose["shift"]).margin for pose in POSES]

    assert max(margins) > 0
    assert min(margins) < 0


def test_the_browser_fixture_still_says_what_python_says():
    """The file the TypeScript check reads has not gone stale against Python."""
    fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))
    document, label = fixture["document"], fixture["label"]

    assert len(fixture["expected"]) == len(fixture["poses"])
    for pose, expected in zip(fixture["poses"], fixture["expected"]):
        found = panel_margin(document, label, pose["angles"], pose["shift"])
        assert found.margin == pytest.approx(expected["margin"], abs=TOLERANCE)
        assert found.distance == pytest.approx(expected["distance"], abs=TOLERANCE)
        assert (found.guest, found.framework) == (expected["guest"], expected["framework"])


def _write_fixture() -> None:
    """Rebuild the file both sides of the check read. Run this module to do it."""
    framework, document, label = _scene()
    expected = []
    for pose in POSES:
        margin, distance, guest, wall = _search_margin(framework, document, label, pose)
        expected.append({"margin": margin, "distance": distance, "guest": guest, "framework": wall})
    FIXTURE.write_text(
        json.dumps(
            {"document": document, "label": label, "poses": POSES, "expected": expected},
            separators=(",", ":"),
        ),
        encoding="utf-8",
    )
    print(f"wrote {FIXTURE} ({FIXTURE.stat().st_size} bytes)")


if __name__ == "__main__":
    _write_fixture()
