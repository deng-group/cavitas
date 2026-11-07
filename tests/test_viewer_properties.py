"""Energies, forces and stresses read off what a run left, and carried to the page."""

from __future__ import annotations

import numpy as np
import pytest
from ase import Atoms
from ase.calculators.calculator import Calculator, all_changes
from ase.calculators.singlepoint import SinglePointCalculator
from pymatgen.core import Lattice, Structure
from pymatgen.io.ase import AseAtomsAdaptor

import cavitas
from cavitas.studio.properties import GPA_PER_EV_PER_A3, frame_values

def _chain() -> Structure:
    return Structure(
        Lattice.cubic(9.0),
        ["Ni", "O", "Ni", "O", "Ni", "O", "C", "O", "O"],
        [
            [0.0, 2.0, 2.0], [1.5, 2.0, 2.0], [3.0, 2.0, 2.0], [4.5, 2.0, 2.0], [6.0, 2.0, 2.0],
            [7.5, 2.0, 2.0], [4.0, 6.0, 6.0], [5.16, 6.0, 6.0], [2.84, 6.0, 6.0],
        ],
        coords_are_cartesian=True,
    )


def _atoms(shift: float = 0.0) -> Atoms:
    atoms = AseAtomsAdaptor.get_atoms(_chain())
    atoms.positions[6:] += [shift, 0.0, 0.0]
    return atoms


def _computed(shift: float, energy: float, force: float = 0.0, stress: float = 0.0) -> Atoms:
    atoms = _atoms(shift)
    atoms.calc = SinglePointCalculator(
        atoms,
        energy=energy,
        forces=np.full((len(atoms), 3), force),
        stress=np.array([stress, 2 * stress, 3 * stress, 0.0, 0.0, 0.0]),
    )
    return atoms


class Refuses(Calculator):
    """A calculator that fails if anything asks it to compute: MACE, as far as this module is concerned."""

    implemented_properties = ["energy", "forces", "stress"]

    def calculate(self, atoms=None, properties=("energy",), system_changes=all_changes):
        raise AssertionError("a property was computed rather than read")


def test_a_calculator_s_results_are_read_in_the_page_s_units() -> None:
    energy, forces, stress = frame_values(_computed(0.0, -12.5, force=0.2, stress=0.01))
    assert energy == -12.5
    assert forces.shape == (9, 3)
    assert np.allclose(stress, np.array([0.01, 0.02, 0.03, 0, 0, 0]) * GPA_PER_EV_PER_A3)


def test_nothing_is_computed_to_find_a_property() -> None:
    atoms = _atoms()
    atoms.calc = Refuses()
    assert frame_values(atoms) == (None, None, None)
    atoms.info["MACE_energy"] = -3.0
    atoms.arrays["REF_forces"] = np.ones((9, 3))
    atoms.info["virial"] = np.eye(3) * 729.0
    energy, forces, stress = frame_values(atoms)
    assert energy == -3.0
    assert np.allclose(forces, 1.0)
    assert np.allclose(stress, [-GPA_PER_EV_PER_A3] * 3 + [0.0] * 3)


def test_a_structure_converted_from_ase_keeps_what_its_calculator_held() -> None:
    structure = AseAtomsAdaptor.get_structure(_computed(0.0, -7.0, force=0.3, stress=0.01))
    energy, forces, stress = frame_values(structure)
    assert energy == -7.0
    assert np.allclose(forces, 0.3)
    assert np.allclose(stress[:3], np.array([0.01, 0.02, 0.03]) * GPA_PER_EV_PER_A3)
    plain = _chain()
    plain.properties["energy"] = -2.0
    assert frame_values(plain)[0] == -2.0


def test_one_structure_carries_one_row_of_values() -> None:
    view = cavitas.View(_computed(0.0, -12.5, force=0.2, stress=0.01), cavities=False)
    block = view.document["properties"]
    assert block["count"] == 1 and block["sites"] == 9
    assert block["series"]["energy"] == [-12.5]
    assert np.isclose(block["series"]["fmax"][0], 0.2 * np.sqrt(3))
    assert np.isclose(block["series"]["pressure"][0], -0.02 * GPA_PER_EV_PER_A3)
    assert "properties" not in cavitas.View(_chain(), cavities=False).document


def test_a_sequence_carries_a_value_per_frame_and_a_gap_where_one_has_none() -> None:
    frames = [_computed(0.1 * index, -10.0 + index, force=0.1 * index) for index in range(4)]
    frames[2].calc = None
    view = cavitas.View(frames)
    assert view.storage == "packed"
    series = view.document["properties"]["series"]
    assert series["energy"] == [-10.0, -9.0, None, -7.0]
    assert series["fmax"][2] is None and np.isclose(series["fmax"][3], 0.3 * np.sqrt(3))
    assert "stress" in series


@pytest.mark.heavy
def test_what_the_caller_names_overrides_what_the_frames_said_field_by_field() -> None:
    frames = [_computed(0.1 * index, -10.0 + index) for index in range(4)]
    view = cavitas.View(frames, properties={"x": [0.0, 0.5, 1.5, 2.0], "x_label": "Reaction coordinate"})
    block = view.document["properties"]
    assert block["x"] == [0.0, 0.5, 1.5, 2.0] and block["xLabel"] == "Reaction coordinate"
    assert block["series"]["energy"] == [-10.0, -9.0, -8.0, -7.0]
    given = cavitas.View(frames, properties=cavitas.Properties(energy=[1, 2, 3, 4], slopes=[0, 1, 0, -1]))
    assert given.document["properties"]["series"]["energy"] == [1.0, 2.0, 3.0, 4.0]
    assert given.document["properties"]["slopes"] == [0.0, 1.0, 0.0, -1.0]


@pytest.mark.heavy
def test_a_malformed_properties_argument_is_refused_by_name() -> None:
    frames = [_computed(0.1 * index, -10.0 + index) for index in range(4)]
    with pytest.raises(ValueError, match="3 values for 4 frames"):
        cavitas.View(frames, properties={"energy": [1, 2, 3]})
    with pytest.raises(ValueError, match="strictly increasing"):
        cavitas.View(frames, properties={"x": [0, 1, 1, 2]})
    with pytest.raises(TypeError, match="no field 'energies'"):
        cavitas.View(frames, properties={"energies": [1, 2, 3, 4]})


def test_properties_for_a_set_that_does_not_correspond_are_refused() -> None:
    other = Structure(Lattice.cubic(7.0), ["Ni", "O"], [[0, 0, 0], [0.5, 0.5, 0.5]])
    with pytest.raises(ValueError, match="do not correspond"):
        cavitas.View([_chain(), other], properties={"energy": [1.0, 2.0]})


class Vasprun:
    """What a pymatgen Vasprun hands this module: its ionic steps."""

    def __init__(self, count: int) -> None:
        self.ionic_steps = []
        for index in range(count):
            structure = _chain()
            structure.translate_sites([6, 7, 8], [0.05 * index, 0, 0], frac_coords=False)
            stress = np.diag([10.0, 20.0, 30.0]) * (index + 1)
            self.ionic_steps.append(
                {"structure": structure, "e_0_energy": -20.0 - index, "forces": np.full((9, 3), 0.01 * index), "stress": stress}
            )


def test_a_vasprun_is_played_step_by_step_with_its_stress_in_ase_s_sign() -> None:
    view = cavitas.View(Vasprun(3))
    assert view.document["frames"]["count"] == 3
    series = view.document["properties"]["series"]
    assert series["energy"] == [-20.0, -21.0, -22.0]
    # 10, 20, 30 kilobar of VASP's compressive stress is -1, -2, -3 GPa in ASE's sign, and 2 GPa of pressure.
    assert np.allclose(series["stress"][0], [-1.0, -2.0, -3.0, 0, 0, 0])
    assert np.isclose(series["pressure"][0], 2.0)


@pytest.mark.heavy
def test_an_array_trajectory_and_a_streamed_one_carry_the_block() -> None:
    structure = _chain()
    coordinates = np.stack([structure.cart_coords + [0.02 * index, 0, 0] for index in range(5)])
    energy = [float(-index) for index in range(5)]
    embedded = cavitas.View(cavitas.Trajectory(structure, coordinates, properties=cavitas.Properties(energy=energy)))
    assert embedded.document["properties"]["series"]["energy"] == energy
    streamed = cavitas.View(cavitas.Trajectory(structure, coordinates, stream=True), properties={"energy": energy})
    assert streamed.storage == "streamed"
    assert streamed.document["properties"]["count"] == 5


@pytest.mark.heavy
def test_an_extended_xyz_carries_each_frame_s_energy_stress_and_forces(tmp_path) -> None:
    from ase.io import write

    images = [_computed(0.05 * index, -5.0 + 0.1 * index, force=0.1 * index, stress=0.001 * index) for index in range(4)]
    path = tmp_path / "run.extxyz"
    write(str(path), images, format="extxyz")
    trajectory = cavitas.Trajectory.read(path)
    block = cavitas.View(trajectory).document["properties"]
    assert np.allclose(block["series"]["energy"], [-5.0, -4.9, -4.8, -4.7])
    assert np.allclose(block["series"]["fmax"], [0.1 * index * np.sqrt(3) for index in range(4)])
    assert np.isclose(block["series"]["stress"][2][1], 0.004 * GPA_PER_EV_PER_A3)
