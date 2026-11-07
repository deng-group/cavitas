"""One representative per symmetry class of oriented guests.

This is the item with no reference implementation to check against, so what is
checked is what the reduction has to be true of rather than a number copied from
elsewhere: it must be smaller than the naive count, the pieces it dropped must
add back up to it exactly, each dropped arrangement must name an operation that
really carries the kept one onto it, and two runs must agree.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest
from pymatgen.core import Structure

from cavitas import analyze_cavities, distinct_guest_configurations
from cavitas.cavity.symmetry import rotation_quaternion, rotation_separation
from cavitas.guest.geometry import rotation_from_angles

pytestmark = pytest.mark.heavy

DATA = Path(__file__).resolve().parent / "data"

#: Coarse on purpose. The count is a binomial times a power, so a grid fine
#: enough to be interesting is a suite too slow to run.
ORIENTATIONS = 8


@pytest.fixture(scope="module")
def framework_and_analysis():
    framework = Structure.from_file(DATA / "Al_0co2_empty.cif")
    analysis = analyze_cavities(
        framework, guest="CO2", top_k=None, backend="native", check_hydrogens=False
    )
    return framework, analysis


@pytest.fixture(scope="module")
def two_guests(framework_and_analysis):
    framework, analysis = framework_and_analysis
    labels = [cavity.label for cavity in analysis if cavity.label.startswith("B")]
    return distinct_guest_configurations(
        framework,
        "CO2",
        count=2,
        cavity_analysis=analysis,
        labels=labels,
        orientation_count=ORIENTATIONS,
    )


def test_two_guests_among_equivalent_cavities_reduce(two_guests):
    """The acceptance: fewer configurations than the naive count, by a real factor."""
    assert two_guests.naive_count > 0
    assert len(two_guests) < two_guests.naive_count
    assert len(two_guests.discarded) == two_guests.naive_count - len(two_guests)
    # Six equivalent cavities in aluminium formate give a group worth having.
    assert len(two_guests.operations) > 1


def test_every_kept_configuration_accounts_for_the_ones_it_absorbed(two_guests):
    """Multiplicities have to add back up to the count before the reduction."""
    assert sum(entry.multiplicity for entry in two_guests.configurations) == two_guests.naive_count


def test_every_discarded_configuration_names_the_operation_that_produced_it(two_guests):
    """A reduction that cannot be checked is a reduction that has to be trusted.

    Each dropped arrangement carries one operation, and applying that operation
    to the arrangement that was kept has to give exactly the one that was
    dropped. The cavities it occupies are checked here; the orientations they
    take are checked below, with the metric the enumeration itself uses.
    """
    for discarded in two_guests.discarded:
        operation = two_guests.operation_for(discarded)
        mapping = dict(operation.label_map)
        kept = two_guests.configurations[discarded.representative]

        moved = {mapping[place.cavity] for place in kept.placements}
        assert moved == {place.cavity for place in discarded.placements}
        assert operation.describe().startswith(f"operation {discarded.operation}")


def test_the_operations_really_are_operations_of_the_cavity_set(two_guests):
    """An operation that moved a cavity somewhere empty would not be one of these."""
    for operation in two_guests.operations:
        mapping = dict(operation.label_map)
        assert set(mapping) == set(mapping.values())


def test_an_operation_carries_the_kept_orientations_onto_the_dropped_ones(
    framework_and_analysis, two_guests
):
    """The orientational half, checked with the metric the enumeration uses."""
    framework, _analysis = framework_and_analysis
    cell = np.asarray(framework.lattice.matrix, dtype=float).T

    for discarded in two_guests.discarded[:20]:
        operation = two_guests.operation_for(discarded)
        mapping = dict(operation.label_map)
        rotation = cell @ np.asarray(operation.rotation, dtype=float) @ np.linalg.inv(cell)
        kept = two_guests.configurations[discarded.representative]
        images = {place.cavity: place.angles for place in discarded.placements}

        for place in kept.placements:
            turned = rotation @ rotation_from_angles(place.angles)
            landed = rotation_from_angles(images[mapping[place.cavity]])
            separation = rotation_separation(rotation_quaternion(turned), rotation_quaternion(landed))
            # Up to the guest's own symmetry: CO2 looks the same end for end, so
            # a half turn about any axis through it is no turn at all.
            assert min(separation, abs(180.0 - separation)) <= two_guests.angle_tolerance + 1e-6


def test_the_count_is_the_same_on_a_second_run(framework_and_analysis):
    """Orientations are enumerated, not sampled, so nothing here may drift."""
    framework, analysis = framework_and_analysis
    labels = [cavity.label for cavity in analysis if cavity.label.startswith("B")]

    counts = {
        len(
            distinct_guest_configurations(
                framework,
                "CO2",
                count=2,
                cavity_analysis=analysis,
                labels=labels,
                orientation_count=ORIENTATIONS,
            )
        )
        for _run in range(2)
    }

    assert len(counts) == 1


def test_one_guest_over_every_cavity_still_reduces(framework_and_analysis):
    """The simplest case, where the reduction is entirely about the orientation."""
    framework, analysis = framework_and_analysis

    result = distinct_guest_configurations(
        framework, "CO2", count=1, cavity_analysis=analysis, orientation_count=ORIENTATIONS
    )

    assert result.naive_count == len(analysis) * result.orientation_count
    assert len(result) < result.naive_count
    assert all(len(entry.placements) == 1 for entry in result.configurations)


def test_the_tolerances_are_stated_and_tied_to_the_grid(two_guests):
    """A hidden constant here would decide the answer without saying so."""
    assert two_guests.angle_tolerance == pytest.approx(0.5 * two_guests.angular_spacing)
    assert two_guests.position_tolerance > 0
    assert two_guests.orientation_count <= ORIENTATIONS


def test_a_question_too_large_to_build_says_which_knob_to_turn(framework_and_analysis):
    framework, analysis = framework_and_analysis

    with pytest.raises(ValueError, match="orientation_count"):
        distinct_guest_configurations(
            framework, "CO2", count=4, cavity_analysis=analysis, orientation_count=200
        )


def test_placing_more_guests_than_there_are_cavities_is_refused(framework_and_analysis):
    framework, analysis = framework_and_analysis

    with pytest.raises(ValueError, match="between 1 and"):
        distinct_guest_configurations(
            framework, "CO2", count=2, cavity_analysis=analysis, labels=["A1"]
        )
