"""What the viewer says about the bonding it is about to draw from.

A viewer draws the bonds it is handed, and a rule with a cutoff in it draws a
pair a hundredth of an angstrom past that cutoff as empty space -- identically
to a pair that was never near. The reading below is what stops that being
silent. It has to stay silent on a structure with nothing wrong with it, or it
is noise nobody will read by the third run.
"""

from __future__ import annotations

import warnings

import pytest

from cavitas.bondcheck import BondingWarning, check_perceived_bonds


def _bond(start: int, end: int, length: float, strain: float = 0.0) -> dict:
    return {"start": start, "end": end, "length": length, "strain": strain}


def _contact(start: int, end: int, length: float, cutoff: float) -> dict:
    return {"start": start, "end": end, "length": length, "cutoff": cutoff}


SYMBOLS = ["Al", "O", "O", "C"]


def test_a_structure_with_nothing_wrong_says_nothing() -> None:
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        said = check_perceived_bonds(
            SYMBOLS,
            [_bond(0, 1, 1.886), _bond(0, 2, 1.886), _bond(3, 1, 1.28)],
            [],
            [],
        )
    assert said == ""


def test_a_bond_much_longer_than_its_own_kind_is_named_with_its_length() -> None:
    with pytest.warns(BondingWarning) as caught:
        said = check_perceived_bonds(
            SYMBOLS,
            [_bond(0, 1, 1.886), _bond(0, 2, 2.42, strain=0.28)],
            [],
            [],
        )
    assert "2.420" in said and "+28%" in said and "Al–O" in said
    assert "drawn grey" in said
    assert str(caught[0].message) == said


def test_a_contact_that_just_missed_its_cutoff_is_named_with_the_cutoff() -> None:
    """The cliff, which is the case a picture cannot show by itself."""
    with pytest.warns(BondingWarning) as caught:
        said = check_perceived_bonds(
            SYMBOLS,
            [_bond(3, 1, 1.28)],
            [],
            [_contact(0, 1, 1.886, 1.720), _contact(0, 2, 1.886, 1.720)],
            # The carbon is bonded and the oxygens are; only the aluminium is
            # left bare, which is the other half of what a refusal costs.
        )
    assert "2× Al–O" in said and "1.886" in said and "1.720" in said
    assert "cutoff is a cliff" in said
    assert "no bond at all" in said and "1× Al" in said
    assert caught[0].category is BondingWarning


def test_a_contact_that_missed_by_a_mile_is_not_a_near_miss() -> None:
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        said = check_perceived_bonds(
            SYMBOLS,
            [_bond(0, 1, 1.886), _bond(0, 2, 1.886), _bond(3, 1, 1.28)],
            [],
            [_contact(0, 3, 3.9, 2.0)],
        )
    assert said == ""


def test_a_monatomic_guest_is_not_a_framework_atom_left_bare() -> None:
    """A xenon in a cage is unbonded because it is a xenon, not because the
    rule refused it."""
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        said = check_perceived_bonds(
            ["Al", "O", "Xe"],
            [_bond(0, 1, 1.886)],
            [],
            [],
            guest_indices=[2],
        )
    assert said == ""


def test_the_rule_that_produced_the_reading_is_named_in_it() -> None:
    with pytest.warns(BondingWarning):
        said = check_perceived_bonds(
            SYMBOLS,
            [_bond(3, 1, 1.28)],
            [],
            [_contact(0, 1, 1.886, 1.720)],
            description="Cordero × 0.92",
        )
    assert "Cordero × 0.92" in said
    # And it names the way out, because a warning that only says something is
    # wrong leaves the reader where it found them.
    assert "bonding=" in said and "scale=" in said


def test_a_cross_boundary_bond_counts_as_a_bond_for_the_bare_atom_check() -> None:
    """An atom bonded only across a cell face is bonded."""
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        said = check_perceived_bonds(
            ["Al", "O"],
            [],
            [{**_bond(0, 1, 1.886), "image": [1, 0, 0]}],
            [],
        )
    assert said == ""


def test_a_supplied_list_is_not_blamed_on_the_rule_that_did_not_draw_it() -> None:
    """The finding is the same; the rule and the remedy are not.

    A caller who already wrote the bonds out by hand was told, word for word, to
    write the bonds out by hand — under the digest of a rule that chose none of
    them.
    """
    with pytest.warns(BondingWarning):
        said = check_perceived_bonds(
            SYMBOLS,
            [_bond(0, 1, 1.902, strain=0.85)],
            [],
            [],
            description="Cordero × 1.30",
            supplied=True,
        )
    assert "Cordero" not in said
    assert "bonds= an explicit list" not in said
    assert "supplied" in said
