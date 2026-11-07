"""One clearance grid gives the spheres, the cavities they make up and each cavity's region (cavitas/cavity/grid.py)."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest
from pymatgen.core import Structure

from cavitas.cavity.analysis import CavitySearchSettings, analyze_cavities, settings_digest
from cavitas.cavity.grid import grid_cavities, region_floor

REFERENCE = Path(__file__).resolve().parent / "data" / "Al_0co2_optimized.cif"


@pytest.fixture(scope="module")
def framework() -> Structure:
    return Structure.from_file(REFERENCE)


def test_an_exact_search_names_the_digest_it_always_did() -> None:
    from dataclasses import asdict
    import json
    from hashlib import sha256

    written = asdict(CavitySearchSettings())
    for name in ("accuracy", "narrowing", "region_probe", "radii", "depth", "separation"):
        del written[name]
    before = sha256(json.dumps(written, sort_keys=True, separators=(",", ":"), default=list).encode()).hexdigest()
    assert settings_digest(CavitySearchSettings()) == before
    assert settings_digest(CavitySearchSettings(accuracy="low")) != before
    assert settings_digest(CavitySearchSettings(radii="alvarez")) != before
    assert settings_digest(CavitySearchSettings(narrowing=0.3)) != before
    assert settings_digest(CavitySearchSettings(depth=0.5)) != before
    assert settings_digest(CavitySearchSettings(separation=1.0)) != before


def test_an_accuracy_that_is_not_one_is_refused() -> None:
    with pytest.raises(ValueError, match="accuracy must be one of"):
        CavitySearchSettings(accuracy="rough")


@pytest.mark.heavy
def test_the_largest_cavities_match_the_exact_search(framework) -> None:
    exact = analyze_cavities(framework, top_k=None, min_radius=2.0, check_hydrogens=False)
    low = analyze_cavities(framework, top_k=None, min_radius=2.0, check_hydrogens=False, accuracy="low")
    # Every accuracy is the cavity component's search (plan 021); only its region grid is coarser.
    assert low.backend_resolved == "component"
    distances = framework.lattice.get_all_distances([c.fractional_coords for c in exact],
                                                    [c.fractional_coords for c in low])
    for row, cavity in zip(distances, exact):
        nearest = int(np.argmin(row))
        assert row[nearest] < 0.6
        assert abs(low[nearest].free_radius - cavity.free_radius) < 0.05


@pytest.mark.heavy
def test_every_sphere_stands_in_its_own_cavitys_region(framework) -> None:
    cavities, groups, regions = grid_cavities(framework, spacing=0.6)
    assert len(groups) == len(cavities) and min(groups) == 0
    held = regions.region_at([cavity.fractional_coords for cavity in cavities])
    assert all(region in (group + 1, 0) for region, group in zip(held, groups))
    assert sum(region == group + 1 for region, group in zip(held, groups)) >= 0.9 * len(cavities)
    leads = [next(cavity for cavity, g in zip(cavities, groups) if g == group) for group in range(max(groups) + 1)]
    assert [region.label for region in regions.regions] == [lead.label for lead in leads]
    assert regions.probe == region_floor(0.3)


@pytest.mark.heavy
def test_symmetric_cavities_are_one_family(framework) -> None:
    exact = analyze_cavities(framework, top_k=None, min_radius=1.0, check_hydrogens=False)
    medium = analyze_cavities(framework, top_k=None, min_radius=1.0, check_hydrogens=False, accuracy="medium")
    distances = framework.lattice.get_all_distances([c.fractional_coords for c in medium],
                                                    [c.fractional_coords for c in exact])
    family = lambda cavity: cavity.label.rstrip("0123456789")  # noqa: E731
    pairs = [(family(cavity), family(exact[int(np.argmin(row))])) for cavity, row in zip(medium, distances)
             if row.min() < 0.6]
    assert len(pairs) >= 4
    for grid_family, exact_family in pairs:
        assert {e for g, e in pairs if g == grid_family} == {exact_family}
        assert {g for g, e in pairs if e == exact_family} == {grid_family}
