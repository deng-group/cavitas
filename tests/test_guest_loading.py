"""A loading series is the sequential fill it is a prefix of, and nothing new.

The one claim worth testing is that nothing was invented: the structure at
loading three has to be the structure ``insert_guest`` gives for the first three
labels, bit for bit. Everything else about the series follows from that.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest
from pymatgen.core import Structure

from cavitas import analyze_cavities, insert_guest, loading_series

pytestmark = pytest.mark.heavy

DATA = Path(__file__).resolve().parent / "data"

#: Small enough to keep the suite quick, large enough that the poses are real.
ORIENTATIONS = 60


@pytest.fixture(scope="module")
def framework_and_analysis():
    framework = Structure.from_file(DATA / "Al_0co2_empty.cif")
    analysis = analyze_cavities(
        framework, guest="CO2", top_k=None, backend="native", check_hydrogens=False
    )
    return framework, analysis


def test_four_loadings_hold_one_two_three_and_four_guests(framework_and_analysis):
    """The acceptance: one call, one result per loading, each one guest deeper."""
    framework, analysis = framework_and_analysis
    labels = [cavity.label for cavity in analysis][:4]

    series = loading_series(
        framework, "CO2", cavity=labels, cavity_analysis=analysis, orientation_count=ORIENTATIONS
    )

    assert [rung.count for rung in series] == [1, 2, 3, 4]
    for rung in series:
        assert len(rung.structure) == len(framework) + 3 * rung.count
        assert rung.filled == tuple(labels[: rung.count])
        assert rung.skipped == ()


def test_loading_three_is_what_insert_guest_gives_for_three_labels(framework_and_analysis):
    """The series is a prefix of one fill, so it has to be indistinguishable from one."""
    framework, analysis = framework_and_analysis
    labels = [cavity.label for cavity in analysis][:4]

    series = loading_series(
        framework, "CO2", cavity=labels, cavity_analysis=analysis, orientation_count=ORIENTATIONS
    )
    direct = insert_guest(
        framework,
        "CO2",
        cavity=labels[:3],
        cavity_analysis=analysis,
        orientation_count=ORIENTATIONS,
    )

    rung = next(item for item in series if item.count == 3)
    assert np.allclose(rung.structure.frac_coords, direct.structure.frac_coords, atol=0)
    assert rung.result.guest_indices == direct.guest_indices
    assert rung.result.warnings == direct.warnings
    assert [item.margin for item in rung.result.results] == [item.margin for item in direct.results]


def test_the_loadings_asked_for_are_the_loadings_returned(framework_and_analysis):
    """A series need not be every rung, and the order asked for is kept."""
    framework, analysis = framework_and_analysis
    labels = [cavity.label for cavity in analysis][:4]

    series = loading_series(
        framework,
        "CO2",
        cavity=labels,
        loadings=[3, 1, 3],
        cavity_analysis=analysis,
        orientation_count=ORIENTATIONS,
    )

    assert [rung.count for rung in series] == [3, 1]


def test_a_loading_deeper_than_the_cavity_list_is_refused(framework_and_analysis):
    """A loading counts guests into the list, so it cannot exceed its length."""
    framework, analysis = framework_and_analysis
    labels = [cavity.label for cavity in analysis][:2]

    with pytest.raises(ValueError, match="outside the 2 cavities"):
        loading_series(framework, "CO2", cavity=labels, loadings=[3], cavity_analysis=analysis)


def test_a_series_needs_a_cavity_to_count_into(framework_and_analysis):
    framework, analysis = framework_and_analysis

    with pytest.raises(ValueError, match="at least one cavity label"):
        loading_series(framework, "CO2", cavity=[], cavity_analysis=analysis)
