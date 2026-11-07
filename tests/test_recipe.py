"""A prepared structure is only an artefact if it can be made again.

Two things matter and both are checked: replaying a recipe against the structure
it was made for reproduces that structure exactly, and replaying it against
anything else fails by name rather than producing something that merely looks
like a structure.
"""

from __future__ import annotations

import json
from dataclasses import replace
from pathlib import Path

import numpy as np
import pytest
from pymatgen.core import Structure

from cavitas import (
    Bonding,
    RECIPE_VERSION,
    Recipe,
    analyze_cavities,
    build_recipe,
    insert_guest,
    replay_recipe,
)

pytestmark = pytest.mark.heavy

DATA = Path(__file__).resolve().parent / "data"
ORIENTATIONS = 60


@pytest.fixture(scope="module")
def filled():
    framework = Structure.from_file(DATA / "Al_0co2_empty.cif")
    analysis = analyze_cavities(
        framework, guest="CO2", top_k=None, backend="native", check_hydrogens=False
    )
    result = insert_guest(
        framework,
        "CO2",
        cavity=["A1", "A2"],
        cavity_analysis=analysis,
        orientation_count=ORIENTATIONS,
    )
    return framework, analysis, result


def test_a_recipe_carries_the_settings_the_fingerprint_and_every_pose(filled):
    _framework, analysis, result = filled

    recipe = build_recipe(result, guest="CO2")

    assert recipe.guest == "CO2"
    assert recipe.settings == analysis.settings
    assert recipe.structure_fingerprint == analysis.structure_fingerprint
    assert [placement.cavity for placement in recipe.placements] == ["A1", "A2"]
    assert recipe.placements[0].angles == pytest.approx(result.results[0].angles)
    assert recipe.placements[0].shift == pytest.approx(result.results[0].shift)


def test_a_recipe_survives_json_unchanged(filled):
    """It is written to sit beside the structure for months, so it is read back."""
    _framework, _analysis, result = filled

    recipe = build_recipe(result, guest="CO2")
    again = Recipe.from_json(recipe.to_json())

    assert again == recipe
    assert json.loads(recipe.to_json())["version"] == RECIPE_VERSION


def test_replaying_against_the_same_cif_reproduces_the_structure(filled):
    """The acceptance: the same input and the same record give the same output."""
    framework, analysis, result = filled

    recipe = Recipe.from_json(build_recipe(result, guest="CO2").to_json())
    replayed = replay_recipe(recipe, framework, cavity_analysis=analysis)

    assert replayed.insertable
    assert len(replayed.structure) == len(result.structure)
    assert [str(site.specie) for site in replayed.structure] == [
        str(site.specie) for site in result.structure
    ]
    assert np.allclose(
        np.mod(replayed.structure.frac_coords, 1.0),
        np.mod(result.structure.frac_coords, 1.0),
        atol=1e-9,
    )


def test_replaying_against_a_different_structure_names_the_mismatch(filled):
    """The failure worth catching loudly: the labels would still have resolved."""
    framework, analysis, result = filled
    recipe = build_recipe(result, guest="CO2")
    moved = framework.copy()
    moved.translate_sites([0], [0.02, 0.0, 0.0])

    with pytest.raises(ValueError, match="made for a different structure"):
        replay_recipe(recipe, moved, cavity_analysis=analysis)


def test_an_insertion_with_no_provenance_cannot_be_recorded():
    """A search handed a bare cavity list has nothing to replay it from."""
    framework = Structure.from_file(DATA / "Al_0co2_empty.cif")
    analysis = analyze_cavities(
        framework, guest="CO2", top_k=None, backend="native", check_hydrogens=False
    )
    result = insert_guest(
        framework,
        "CO2",
        cavity="A1",
        cavities=list(analysis.cavities),
        orientation_count=ORIENTATIONS,
    )

    with pytest.raises(ValueError, match="no cavity analysis"):
        build_recipe(result, guest="CO2")


def test_a_hand_adjusted_pose_is_what_gets_recorded(filled):
    """A pose found in the panel is the pose worth keeping, not the searched one."""
    _framework, _analysis, result = filled
    adjusted = {"A1": {"angles": (10.0, 20.0, 30.0), "shift": (0.1, 0.2, 0.3)}}

    recipe = build_recipe(result, guest="CO2", poses=adjusted)

    assert recipe.placements[0].angles == (10.0, 20.0, 30.0)
    assert recipe.placements[0].shift == (0.1, 0.2, 0.3)
    assert recipe.placements[1].angles == pytest.approx(result.results[1].angles)


def test_a_recipe_from_the_future_is_refused_rather_than_guessed_at(filled):
    _framework, _analysis, result = filled
    payload = json.loads(build_recipe(result, guest="CO2").to_json())
    payload["version"] = RECIPE_VERSION + 1

    with pytest.raises(ValueError, match="version"):
        Recipe.from_json(json.dumps(payload))


def test_a_version_one_recipe_replays_under_the_old_pymatgen_rule(filled):
    framework, analysis, result = filled
    legacy = Bonding.legacy_pymatgen(tolerance=0.2, max_length=3.0)
    legacy_analysis = replace(analysis, settings=replace(analysis.settings, bonding=legacy))
    legacy_result = insert_guest(
        framework,
        "CO2",
        cavity=["A1", "A2"],
        cavity_analysis=legacy_analysis,
        orientation_count=ORIENTATIONS,
    )
    payload = json.loads(build_recipe(legacy_result, guest="CO2").to_json())
    payload["version"] = 1
    payload["settings"].pop("bonding")
    payload["settings"].pop("bonds")
    payload["settings"]["bond_tolerance"] = 0.2
    payload["settings"]["bond_max_length"] = 3.0

    migrated = Recipe.from_json(json.dumps(payload))
    replayed = replay_recipe(migrated, framework)

    assert migrated.version == RECIPE_VERSION
    assert migrated.settings.bonding == legacy
    np.testing.assert_allclose(
        np.mod(replayed.structure.frac_coords, 1.0),
        np.mod(legacy_result.structure.frac_coords, 1.0),
        atol=1e-9,
    )
