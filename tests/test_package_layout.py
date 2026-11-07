"""The package's shape: what each subpackage offers, and what still resolves."""

from __future__ import annotations

import subprocess
import sys

import pytest

import cavitas
from cavitas import cavity, guest, viewer


def test_every_public_name_is_reachable_from_the_top_level():
    for name in cavitas.__all__:
        assert hasattr(cavitas, name), name


def test_each_subpackage_offers_its_own_concern():
    assert cavity.find_cavities is cavitas.find_cavities
    assert cavity.distinct_guest_configurations is cavitas.distinct_guest_configurations
    assert guest.insert_guest is cavitas.insert_guest
    assert guest.loading_series is cavitas.loading_series
    assert viewer.View is cavitas.View
    # The viewer's parts stay in the viewer: a notebook needs none of them.
    assert callable(viewer.posed_structure) and not hasattr(cavitas, "posed_structure")
    assert callable(viewer.panel_margin) and not hasattr(cavitas, "panel_margin")
    # The kinetic diameters sit above both, because both read them.
    assert cavitas.guest_probe_radius.__module__ == "cavitas.radii"


def test_the_names_that_sit_above_every_subpackage_are_at_the_top_level():
    """A recipe, a hydrogen check and a directory scan each read more than one."""
    assert cavitas.build_recipe.__module__ == "cavitas.recipe"
    assert cavitas.check_hydrogen_positions.__module__ == "cavitas.hydrogen"
    assert cavitas.scan_directory.__module__ == "cavitas.batch"


def test_every_public_name_is_documented_in_the_reference():
    """A capability nobody can find is worth what an unbuilt one is worth."""
    from pathlib import Path

    readme = Path(cavitas.__file__).resolve().parents[1] / "docs" / "reference.md"
    text = readme.read_text(encoding="utf-8")
    missing = [name for name in cavitas.__all__ if name not in text]

    assert missing == []


def test_the_documented_module_paths_still_resolve():
    from cavitas.export_ppt_models import export_ppt_model

    assert callable(cavitas.View)
    assert export_ppt_model.__module__ == "cavitas.studio.ppt_models"


@pytest.mark.heavy
def test_both_command_line_entry_points_still_run():
    for module in ("cavitas", "cavitas.export_ppt_models"):
        finished = subprocess.run(
            [sys.executable, "-m", module, "--help"],
            capture_output=True,
            text=True,
            check=True,
        )
        assert "usage:" in finished.stdout
