"""Molecules that lie across a cell face are drawn whole, and on both sides."""

from __future__ import annotations

import sys
from types import SimpleNamespace

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

from cavitas.studio.molecules import molecule_geometry, stored_geometry
from cavitas.studio.web import View


def _carbon_dioxide_across_a_face() -> Structure:
    """CO2 lying across x = 1, stored the way a CIF stores it: every atom inside."""
    return Structure(
        Lattice.cubic(8.0),
        ["C", "O", "O"],
        [[0.98, 0.5, 0.5], [1.125, 0.5, 0.5], [0.835, 0.5, 0.5]],
        to_unit_cell=True,
    )


def _carbon_dioxide_near_a_face() -> Structure:
    """CO2 lying 0.8 A from y = 0 without extending outside the cell."""
    return Structure(
        Lattice.cubic(10.0),
        ["C", "O", "O"],
        [[0.5, 0.08, 0.5], [0.382, 0.08, 0.5], [0.618, 0.08, 0.5]],
    )


def _layout_a_molecules() -> Structure:
    """The six unique CO2 molecules whose boundary images form layout A."""
    centers_and_axes = (
        ((0.0, 0.5, 0.982529239), 0),
        ((0.5, 0.982529239, 0.0), 2),
        ((1.0, 0.0, 0.5), 2),
        ((0.5, 0.5, 1.0), 2),
        ((1.0, 0.5, 0.5), 1),
        ((0.5, 1.0, 0.517470762), 0),
    )
    species, fractional = [], []
    half_length = 1.178658 / 11.4477
    for center, axis in centers_and_axes:
        offset = np.zeros(3)
        offset[axis] = half_length
        species.extend(("C", "O", "O"))
        fractional.extend((center, np.asarray(center) + offset, np.asarray(center) - offset))
    return Structure(Lattice.cubic(11.4477), species, fractional)


def _drawn(structure, **options) -> list[tuple[str, tuple[float, float, float]]]:
    """Every atom the scene draws, in the order it draws them.

    The reassembly this file is about -- a molecule a CIF stored folded back
    into the cell, drawn whole, and repeated on the face it crosses -- is the
    document's work, not a renderer's. It used to be read off a fake py3Dmol
    view's XYZ blocks, which meant a geometry claim was being checked through a
    drawing of it. `sites` is the cell's own atoms and `copies` are the images
    beside it, which is the same list the old `models[0]` was.
    """
    from cavitas.studio.document import build_scene_document

    document = build_scene_document(structure, cavities=(), **options)
    matrix = document["lattice"]["matrix"]
    sites = document["sites"]
    drawn = [
        (site["symbol"], tuple(round(float(value), 6) for value in site["cartesian"]))
        for site in sites
    ]
    for copy in document.get("copies", ()):
        shift = [
            sum(copy["image"][axis] * matrix[axis][k] for axis in range(3)) for k in range(3)
        ]
        drawn.extend(
            (
                sites[index]["symbol"],
                tuple(round(float(sites[index]["cartesian"][k]) + shift[k], 6) for k in range(3)),
            )
            for index in copy["sites"]
        )
    return drawn


def _atoms(block: str) -> list[tuple[str, tuple[float, float, float]]]:
    return [
        (line.split()[0], tuple(round(float(value), 6) for value in line.split()[1:]))
        for line in block.splitlines()[2:]
    ]


def test_a_molecule_stored_across_a_face_is_reassembled_around_its_first_atom() -> None:
    geometry = molecule_geometry(_carbon_dioxide_across_a_face(), 0.2, 3.0)

    # The stored oxygen sits at x = 1.0 A, against the opposite wall from the
    # carbon it is bonded to. Drawn, it belongs one cell over, at x = 9.0 A.
    assert geometry.coordinates[:, 0].tolist() == [7.84, 9.0, 6.68]
    assert geometry.molecules == ((0, 1, 2),)
    assert sorted(geometry.bonds) == [(0, 1), (0, 2)]
    # Nothing crosses a cell any more, so no bond is left to draw as a cylinder.
    assert geometry.cross_bonds == ()
    assert geometry.copies == (((0, 1, 2), (-1, 0, 0)),)


def test_an_extended_framework_keeps_the_coordinates_it_was_solved_in() -> None:
    """A chain bonded to its own image has no whole copy to be drawn as."""
    chain = Structure(
        Lattice.cubic(5.6),
        ["C"] * 4,
        [[index / 4.0, 0.5, 0.5] for index in range(4)],
    )

    geometry = molecule_geometry(chain, 0.2, 3.0)

    assert not np.any(geometry.shifts)
    assert geometry.molecules == ()
    assert geometry.copies == ()
    assert [image for _first, _second, image in geometry.cross_bonds] == [(-1, 0, 0)]


def test_an_atom_bonded_to_its_own_image_is_extended_on_its_own() -> None:
    """The one-atom cell is the smallest framework there is, and it still is one."""
    geometry = molecule_geometry(Structure(Lattice.cubic(1.5), ["C"], [[0.0, 0.0, 0.0]]), 0.2, 3.0)

    assert geometry.molecules == ()
    assert geometry.copies == ()
    assert all(first == second == 0 for first, second, _image in geometry.cross_bonds)
    assert geometry.cross_bonds


def test_a_split_molecule_is_drawn_whole_and_repeated_on_the_far_side() -> None:
    assert _drawn(_carbon_dioxide_across_a_face()) == [
        ("C", (7.84, 4.0, 4.0)),
        ("O", (9.0, 4.0, 4.0)),
        ("O", (6.68, 4.0, 4.0)),
        ("C", (-0.16, 4.0, 4.0)),
        ("O", (1.0, 4.0, 4.0)),
        ("O", (-1.32, 4.0, 4.0)),
    ]
    # The bond that used to reach back across the cell is gone: the two atoms
    # it joined are now side by side, so there is no cross-boundary bond left to
    # draw as a stick of its own.
    from cavitas.studio.document import build_scene_document

    assert build_scene_document(_carbon_dioxide_across_a_face(), cavities=())["crossBonds"] == []


def test_a_molecule_in_the_boundary_region_is_drawn_on_both_sides() -> None:
    structure = _carbon_dioxide_near_a_face()

    geometry = molecule_geometry(structure, 0.2, 3.0)


    assert geometry.copies == (((0, 1, 2), (0, 1, 0)),)
    assert _drawn(structure) == [
        ("C", (5.0, 0.8, 5.0)),
        ("O", (3.82, 0.8, 5.0)),
        ("O", (6.18, 0.8, 5.0)),
        ("C", (5.0, 10.8, 5.0)),
        ("O", (3.82, 10.8, 5.0)),
        ("O", (6.18, 10.8, 5.0)),
    ]


def test_layout_a_draws_eighteen_co2_images() -> None:
    structure = _layout_a_molecules()

    geometry = molecule_geometry(structure, 0.2, 3.0)

    assert len(geometry.molecules) == 6
    assert 6 + len(geometry.copies) == 18
    assert len(_drawn(structure)) == 18 * 3


# A test stood here counting atoms per drawn cell across a 3x3 repeat, because
# the retired renderer held a lattice repeat as one model per cell and the claim
# was about which cell carried a boundary copy. The panel instances the cells on
# the GPU from one list of sites, so there are no per-cell models to count; what
# the claim was protecting -- that a molecule is completed once rather than by
# every neighbour -- is the `copies` list the tests above read.


def test_the_stored_images_can_be_drawn_untouched() -> None:
    assert _drawn(_carbon_dioxide_across_a_face(), whole_molecules=False) == [
        ("C", (7.84, 4.0, 4.0)),
        ("O", (1.0, 4.0, 4.0)),
        ("O", (6.68, 4.0, 4.0)),
    ]
    assert stored_geometry(_carbon_dioxide_across_a_face(), 0.2, 3.0).copies == ()


@pytest.mark.heavy
def test_an_exported_scene_carries_the_same_whole_molecules() -> None:
    """What the canvas shows and what the file holds have to agree."""
    from cavitas.studio.export import ExportCell, ExportScene, _build_meshes

    structure = _carbon_dioxide_across_a_face()
    lattice = np.asarray(structure.lattice.matrix)
    scene = ExportScene(
        structure=structure,
        cells=(ExportCell((0.0, 0.0, 0.0), 1.0), ExportCell(tuple(lattice[0]), 0.5)),
        guest_indices=(),
        markers=(),
        show_unit_cell=True,
        complete_bonds_across_faces=True,
    )

    bounds = np.concatenate([mesh.vertices for mesh in _build_meshes(scene).values()])[:, 0]

    # The far oxygen of the second cell's molecule is centred at 17.0 A, past
    # that cell's own face, and the first cell's molecule is repeated below
    # x = 0 at -1.32. Neither is folded back, so the drawn range runs well
    # outside both cells -- these are mesh vertices, so each end stands an
    # oxygen's van der Waals radius past its own centre.
    assert float(bounds.max()) == pytest.approx(18.5, abs=1.0)
    assert float(bounds.min()) == pytest.approx(-2.82, abs=1.0)


def test_a_guest_touching_a_wall_is_still_a_molecule_of_its_own() -> None:
    """A guest close enough to read as bonded to the framework must not stay split."""
    sites = [("C", [index / 4.0, 0.2, 0.2]) for index in range(4)]
    sites += [("C", [0.98, 0.45, 0.2]), ("O", [1.125, 0.45, 0.2]), ("O", [0.835, 0.45, 0.2])]
    structure = Structure(
        Lattice.cubic(5.6),
        [symbol for symbol, _fractional in sites],
        [fractional for _symbol, fractional in sites],
        to_unit_cell=True,
    )

    # Unnamed, the guest is close enough to the chain to be taken for part of
    # it, and an extended framework is never moved.
    assert molecule_geometry(structure, 0.2, 3.0).molecules == ()

    geometry = molecule_geometry(structure, 0.2, 3.0, guest_indices=(4, 5, 6))

    assert geometry.molecules == ((4, 5, 6),)
    assert geometry.shifts[5].tolist() == [1, 0, 0]
    assert not np.any(geometry.shifts[:4])
    assert geometry.copies == (((4, 5, 6), (-1, 0, 0)),)
