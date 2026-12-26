"""Chains and residues of a protein's or a nucleic acid's file, read by Python and carried to the page (``spec/figure/bio.md``)."""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path

import numpy as np
import pytest

import cavitas
from cavitas.residues import read_biomolecule
from cavitas.studio.codec_blocks import _values

DATA = Path(__file__).parent / "data" / "bio"
_spec = importlib.util.spec_from_file_location("bio_generate", DATA / "generate.py")
generate = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(generate)


def test_the_stored_answers_are_the_readers() -> None:
    assert generate.expected() == json.loads((DATA / "expected.json").read_text())
    assert generate.page() == json.loads((DATA / "page.json").read_text())


def test_one_entry_in_both_formats_is_one_structure() -> None:
    (first, first_frames), (second, second_frames) = read_biomolecule(DATA / "1crn.pdb"), read_biomolecule(DATA / "1crn.cif")
    assert first.residues.document() == second.residues.document()
    assert first.symbols == second.symbols
    np.testing.assert_allclose(first.lattice.matrix, second.lattice.matrix, atol=1e-6)
    np.testing.assert_array_equal(first_frames, second_frames)


def test_the_scene_carries_them_and_opens_without_the_crystals_own() -> None:
    document = cavitas.View(DATA / "2ptn.pdb").document
    residues = document["residues"]
    assert (residues["count"], residues["sites"], residues["chains"]) == (306, 1712, ["A"])
    of = _values(residues["residueOf"], (1712,))
    assert of[0] == 0 and of[-1] == 305 and (np.diff(of) >= 0).all()
    assert document["cavities"] == []
    assert document["style"] == {"findCavitiesOnOpen": False, "showPeriodicContext": False, "showDeclinedBonds": False, "stretchedBondThreshold": 0.5, "showUnitCell": False}
    shown = cavitas.View(DATA / "2ptn.pdb", show_unit_cell=True, feature_settings={"cavitas.bio": {"color": "structure"}}).document
    assert shown["style"]["showUnitCell"] is True
    assert shown["featureSettings"] == {"cavitas.bio": {"color": "structure"}}


def test_a_crystal_is_the_document_it_was() -> None:
    document = cavitas.View(Path(__file__).parents[1] / "sample_data" / "Al_0co2-1.cif", cavities=()).document
    assert "residues" not in document and "featureSettings" not in document and document["style"] == {}


def test_a_crystal_written_as_pdb_has_no_residues(tmp_path) -> None:
    from ase.build import bulk

    path = tmp_path / "calcium.pdb"
    bulk("Ca", cubic=True).repeat(2).write(path)
    assert read_biomolecule(path) is None
    assert "residues" not in cavitas.View(path, cavities=()).document


def test_the_models_of_an_entry_are_a_run() -> None:
    run = cavitas.View(cavitas.Trajectory.read(DATA / "1l2y.pdb"))
    assert run.document["frames"]["count"] == 3
    assert run.document["residues"]["count"] == 20


def test_a_run_over_an_entry_keeps_its_residues() -> None:
    structure, frames = read_biomolecule(DATA / "1crn.pdb")
    run = cavitas.View(cavitas.Trajectory(structure, np.stack([frames[0], frames[0] + 0.1])))
    assert run.document["residues"] == structure.residues.document()


def test_an_xtc_takes_them_from_its_topology(tmp_path) -> None:
    mda = pytest.importorskip("MDAnalysis")
    universe = mda.Universe(str(DATA / "1crn.pdb"))
    with mda.Writer(str(tmp_path / "run.xtc"), len(universe.atoms)) as writer:
        for _ in range(3):
            writer.write(universe.atoms)
    run = cavitas.View(cavitas.Trajectory.read(tmp_path / "run.xtc", topology=DATA / "1crn.pdb"))
    assert run.document["residues"]["count"] == 46


def test_models_of_other_atoms_are_refused(tmp_path) -> None:
    lines = (DATA / "1crn.pdb").read_text().splitlines()
    atoms = [line for line in lines if line.startswith("ATOM")]
    path = tmp_path / "two.pdb"
    path.write_text("\n".join(["MODEL        1", *atoms, "ENDMDL", "MODEL        2", *atoms[:-1], "ENDMDL"]) + "\n")
    with pytest.raises(ValueError, match="model 2 of two.pdb holds other atoms"):
        read_biomolecule(path)


def test_feature_settings_are_plain_values() -> None:
    with pytest.raises(ValueError, match="feature_settings\\['cavitas.bio'\\] must be a mapping"):
        cavitas.View(DATA / "1crn.pdb", feature_settings={"cavitas.bio": {"color": ["chain"]}})
