"""Hydrogen placed by a riding model, and what it does to every clearance.

The two reference structures in ``tests/data`` are the same framework refined two
ways, which is exactly the pair this needs: the experimental CIF carries the
0.930 A riding-model C–H that SHELXL applies by default, and the cell-relaxed one
carries a distance near the neutron value. One must raise the warning and the
other must not.
"""

from __future__ import annotations

from pathlib import Path

import pytest
from pymatgen.core import Structure

from cavitas import (
    HydrogenPlacementWarning,
    REFERENCE_DISTANCES,
    analyze_cavities,
    check_hydrogen_positions,
    normalise_hydrogens,
)

DATA = Path(__file__).resolve().parent / "data"


@pytest.mark.heavy
def test_a_riding_model_cif_is_recognised_by_its_distances():
    """Aluminium formate as refined: every C–H at the X-ray value, none at neutron."""
    structure = Structure.from_file(DATA / "Al_0co2_empty.cif")

    report = check_hydrogen_positions(structure, warn=False)

    assert report.riding_model
    assert [group.kind for group in report.riding] == ["C(sp2)-H"]
    group = report.riding[0]
    assert group.count == 24
    assert group.observed == pytest.approx(0.9304, abs=1e-3)
    assert group.shortfall == pytest.approx(0.15, abs=0.01)


@pytest.mark.heavy
def test_a_relaxed_structure_raises_nothing():
    """The same framework with its hydrogens where a calculation put them."""
    structure = Structure.from_file(DATA / "Al_0co2_optimized.cif")

    report = check_hydrogen_positions(structure, warn=False)

    assert not report.riding_model
    assert [group.kind for group in report.groups] == ["C(sp2)-H"]
    assert report.groups[0].observed == pytest.approx(1.106, abs=1e-2)


@pytest.mark.heavy
def test_the_warning_names_the_distances_that_triggered_it():
    """A warning that only says "hydrogen" cannot be acted on."""
    structure = Structure.from_file(DATA / "Al_0co2_empty.cif")

    with pytest.warns(HydrogenPlacementWarning) as caught:
        check_hydrogen_positions(structure)

    message = str(caught[0].message)
    assert "C(sp2)-H" in message
    assert "0.930" in message
    assert "too large" in message


@pytest.mark.heavy
def test_a_cavity_search_says_so_before_it_reports_a_radius():
    """The direction of the error is the same for every radius, so it is said once."""
    structure = Structure.from_file(DATA / "Al_0co2_empty.cif")

    with pytest.warns(HydrogenPlacementWarning):
        analyze_cavities(structure, top_k=1, backend="native")


@pytest.mark.heavy
def test_the_check_can_be_turned_off_without_changing_what_is_found():
    """It is a warning about the input, not a property of the search."""
    structure = Structure.from_file(DATA / "Al_0co2_empty.cif")

    quiet = analyze_cavities(structure, top_k=3, backend="native", check_hydrogens=False)
    with pytest.warns(HydrogenPlacementWarning):
        noisy = analyze_cavities(structure, top_k=3, backend="native")

    assert quiet.cavities == noisy.cavities
    assert quiet.settings == noisy.settings


@pytest.mark.heavy
def test_normalising_moves_the_hydrogens_to_the_neutron_distance():
    """The correction is one line and it changes only the scalar distance."""
    structure = Structure.from_file(DATA / "Al_0co2_empty.cif")
    neutron, _xray = REFERENCE_DISTANCES["C(sp2)-H"]

    corrected = normalise_hydrogens(structure)

    report = check_hydrogen_positions(corrected, warn=False)
    assert not report.riding_model
    assert report.groups[0].observed == pytest.approx(neutron, abs=1e-6)


@pytest.mark.heavy
def test_normalising_narrows_the_cavities_it_reaches_into():
    """A hydrogen that reaches further into a channel leaves less room in it.

    The two largest cavities of aluminium formate are walled by oxygen and do not
    move; the six smaller ones have formate hydrogens pointing into them and lose
    room. A hydrogen moved further out by the C-H lengthening cannot take more
    room than it moved, so the narrowing is bounded by that lengthening.
    """
    structure = Structure.from_file(DATA / "Al_0co2_empty.cif")

    before = analyze_cavities(structure, top_k=None, backend="native", check_hydrogens=False)
    after = analyze_cavities(
        normalise_hydrogens(structure), top_k=None, backend="native", check_hydrogens=False
    )

    smallest_before = min(cavity.free_radius for cavity in before)
    smallest_after = min(cavity.free_radius for cavity in after)
    assert smallest_after < smallest_before
    neutron, xray = REFERENCE_DISTANCES["C(sp2)-H"]
    assert smallest_before - smallest_after <= neutron - xray + 1e-6


def test_a_structure_with_no_hydrogens_reports_nothing_rather_than_failing():
    structure = Structure.from_file(DATA / "Al_0co2_empty.cif")
    structure.remove_species(["H"])

    report = check_hydrogen_positions(structure, warn=False)

    assert report.bonds == ()
    assert report.groups == ()
    assert not report.riding_model
