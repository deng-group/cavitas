"""A plain ase.Atoms becomes the structure pymatgen's adaptor would make, without making a site per atom."""

import numpy as np
import pytest
from ase import Atoms
from ase.build import bulk
from ase.constraints import FixAtoms
from pymatgen.io.ase import AseAtomsAdaptor

from cavitas.site_arrays import ArrayStructure, held_coordinates, site_symbols
from cavitas.studio.trajectory import _as_structure


def _water_box(copies: int) -> Atoms:
    rng = np.random.default_rng(7)
    atoms = bulk("Al", "fcc", a=4.05, cubic=True).repeat((copies, copies, copies))
    atoms.positions += rng.normal(0, 0.05, atoms.positions.shape)
    atoms.info["label"] = "box"
    return atoms


@pytest.mark.parametrize("copies", [3, 14])
def test_a_plain_atoms_is_the_adaptor_s_structure_as_arrays(copies):
    atoms = _water_box(copies)
    fast = _as_structure(atoms)
    slow = AseAtomsAdaptor.get_structure(atoms)
    assert isinstance(fast, ArrayStructure) and fast.arrays_current
    assert fast.lattice == slow.lattice and fast.lattice.pbc == slow.lattice.pbc
    assert list(site_symbols(fast)) == list(site_symbols(slow))
    for got, want in zip(held_coordinates(fast), held_coordinates(slow)):
        assert np.array_equal(got, want)
    assert fast.properties == slow.properties


def test_an_atoms_with_what_the_adaptor_carries_goes_through_it():
    atoms = _water_box(2)
    atoms.set_constraint(FixAtoms(indices=[0]))
    assert not isinstance(_as_structure(atoms), ArrayStructure)
    tagged = _water_box(2)
    tagged.set_tags(np.arange(len(tagged)))
    assert not isinstance(_as_structure(tagged), ArrayStructure)


def test_the_scene_is_the_same_document(tmp_path):
    import cavitas

    atoms = _water_box(3)
    fast = cavitas.View(atoms, cavities=[]).document
    slow = cavitas.View(AseAtomsAdaptor.get_structure(atoms), cavities=[]).document
    assert fast["sites"] == slow["sites"] and fast["bonds"] == slow["bonds"] and fast["lattice"] == slow["lattice"]


def test_a_path_handed_its_cavities_is_never_searched(tmp_path, monkeypatch):
    """`cavities=()` means no search: at a million sites the discarded search ran for minutes."""
    import cavitas
    import cavitas.files

    path = tmp_path / "box.extxyz"
    _water_box(2).write(path, format="extxyz")
    monkeypatch.setattr(cavitas.files, "analyze_cavities", lambda *a, **k: (_ for _ in ()).throw(AssertionError("searched")))
    view = cavitas.View(str(path), cavities=())
    assert len(view.document["sites"]) == 32
