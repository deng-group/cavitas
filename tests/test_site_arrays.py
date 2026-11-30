"""A structure read as arrays holds what pymatgen's sites would, to the bit."""

from __future__ import annotations

import numpy as np
from pymatgen.core import Lattice, Structure

from cavitas.site_arrays import ArrayStructure, site_symbols


def _pair() -> tuple[Structure, ArrayStructure]:
    lattice = Lattice.from_parameters(9.3, 11.2, 13.7, 71.3, 103.9, 117.2)
    cartesian = np.random.default_rng(7).uniform(-3.0, 20.0, (60, 3))
    symbols = ["C", "O", "O", "Al", "H"] * 12
    return Structure(lattice, symbols, cartesian, coords_are_cartesian=True), ArrayStructure.of(lattice, symbols, cartesian)


def test_the_arrays_are_the_values_the_sites_hold() -> None:
    built, held = _pair()
    assert np.array_equal(held.frac_coords, built.frac_coords)
    assert np.array_equal(held.cart_coords, built.cart_coords)
    assert site_symbols(held) == site_symbols(built)
    assert held.arrays_current


def test_the_neighbour_list_is_the_one_the_sites_give() -> None:
    built, held = _pair()
    for mine, theirs in zip(held.get_neighbor_list(3.1), built.get_neighbor_list(3.1)):
        assert np.array_equal(mine, theirs)
    assert held.arrays_current


def test_asking_for_a_site_makes_the_structure_pymatgen_would_have_built() -> None:
    built, held = _pair()
    assert held[5] == built[5]
    assert not held.arrays_current
    assert [site.species for site in held] == [site.species for site in built]
    assert np.array_equal(held.frac_coords, built.frac_coords)
    held.translate_sites([0], [0.5, 0.0, 0.0])
    assert not np.array_equal(held.frac_coords, built.frac_coords)


def test_a_copy_is_a_structure_like_any_other() -> None:
    built, held = _pair()
    copied = held.copy()
    assert np.array_equal(copied.cart_coords, built.cart_coords)
    assert site_symbols(copied) == site_symbols(built)


def test_a_neighbour_list_cut_as_it_is_made_is_the_whole_list_cut_after() -> None:
    """A chunked search with a reader's cut gives the whole search's rows that the cut keeps, in its order."""
    from cavitas import site_arrays

    built, held = _pair()
    keep = lambda centres, others, distances: (distances > 1.2) & ((centres + others) % 3 != 0)  # noqa: E731
    whole = site_arrays.neighbour_list(held, 3.1)
    rows = np.flatnonzero(keep(whole[0], whole[1], whole[3]))
    chunk = site_arrays.SEARCH_CHUNK
    try:
        for size in (1, 7, 59):
            site_arrays.SEARCH_CHUNK = size
            for mine, theirs in zip(site_arrays.neighbour_list(held, 3.1, keep=keep), whole):
                assert mine.dtype == theirs.dtype
                assert np.array_equal(mine, theirs[rows])
    finally:
        site_arrays.SEARCH_CHUNK = chunk
