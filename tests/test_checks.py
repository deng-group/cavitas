"""The named checks: silent on the clean ALF cell and its MD, and each one firing on the error it names.

The ALF cell is ``sample_data/Al_0co2-1.cif``: Al 0-7, H 8-31, C 32-55, O 56-103. Site 0 is an Al bonded to
O 56, 64, 72, 81, 89 and 97; H 8 is bonded to C 32, which holds O 56 and O 59.
"""

import json
import os
from pathlib import Path

import numpy as np
import pytest
from pymatgen.core import Lattice, Structure

import cavitas.checks.frames as frames_module
import cavitas.checks.pairs as pairs_module
from cavitas.agent.identity import Selection
from cavitas.checks import CHECKS, CheckPolicy, DEFAULT_POLICY, check_structure, run, run_checks

pytestmark = pytest.mark.heavy

ROOT = Path(__file__).resolve().parents[1]
BENCH = Path(os.environ.get("CAVITAS_BENCH", "/nonexistent/cavitas-bench"))


@pytest.fixture(scope="module")
def alf():
    return Structure.from_file(ROOT / "sample_data" / "Al_0co2-1.cif")


def fired(findings, check):
    return [finding for finding in findings if finding.check == check]


def sites_of(finding):
    return {selection.site for selection in finding.evidence}


def removed(structure, *sites):
    copy = structure.copy()
    copy.remove_sites(list(sites))
    return copy


def test_the_clean_alf_cell_raises_nothing(alf):
    assert check_structure(alf, run="alf") == []


@pytest.mark.skipif(not (BENCH / "cells.npz").exists(), reason="the 60_cavitas-million-atoms bench is not on this machine")
def test_a_300_k_md_frame_of_the_cell_raises_nothing():
    cells = np.load(BENCH / "cells.npz")
    assert run_checks(cells["md_symbols"], cells["md_matrix"], [cells["md_cartesian"]], run="md") == []


def test_an_atom_moved_onto_another_overlaps(alf):
    moved = alf.copy()
    moved.translate_sites([8], moved[56].coords - moved[8].coords + [0.1, 0.0, 0.0], frac_coords=False)
    overlap = fired(check_structure(moved, run="alf"), "atomic-overlap")
    assert len(overlap) == 1 and sites_of(overlap[0]) == {8, 56}
    assert overlap[0].severity == "error" and "Å apart" in overlap[0].message


def test_deleting_a_hydrogens_carbon_leaves_it_bare_and_its_oxygens_terminal(alf):
    found = check_structure(removed(alf, 32), run="alf")
    assert [sites_of(f) for f in fired(found, "hydrogen-coordination")] == [{8}]
    assert {8} in [sites_of(f) for f in fired(found, "isolated-atom")]
    terminal = {min(sites_of(f) - set(range(8))) for f in fired(found, "terminal-oxo")}
    assert terminal == {55, 58}  # O 56 and O 59, one place lower once C 32 is gone


def test_a_hydrogen_between_two_carbons_has_two_bonds():
    box = Lattice.cubic(20.0)
    chain = Structure(box, ["C", "H", "C"], [[5, 5, 5], [6.0, 5, 5], [7.0, 5, 5]], coords_are_cartesian=True)
    hydrogen = fired(check_structure(chain, run="chain"), "hydrogen-coordination")
    assert len(hydrogen) == 1 and sites_of(hydrogen[0]) == {0, 1, 2} and "2 bonds" in hydrogen[0].message


def test_a_carbon_with_five_bonds_is_over_coordinated():
    offsets = np.array([[1, 1, 1], [-1, -1, 1], [-1, 1, -1], [1, -1, -1], [0, 0, -1.6]]) * 0.62
    carbon = Structure(Lattice.cubic(20.0), ["C"] + ["H"] * 5, np.vstack([[5, 5, 5], 5 + offsets]),
                       coords_are_cartesian=True)
    over = fired(check_structure(carbon, run="ch5"), "over-coordinated")
    assert len(over) == 1 and 0 in sites_of(over[0]) and "more than 4" in over[0].message


def test_a_formate_that_lost_its_hydrogen_is_a_bent_two_bonded_carbon(alf):
    under = fired(check_structure(removed(alf, 8), run="alf"), "under-coordinated")
    assert len(under) == 1 and "bent" in under[0].message
    assert sites_of(under[0]) == {31, 55, 58}  # C 32 and its oxygens, one place lower


def test_a_lone_nitrogen_on_a_saturated_carbon_is_under_coordinated():
    offsets = np.array([[1, 1, 1], [-1, -1, 1], [-1, 1, -1]]) * 0.63
    amine = Structure(Lattice.cubic(20.0), ["C", "H", "H", "H", "N"], np.vstack([[5, 5, 5], 5 + offsets, [5.85, 5.85, 4.15]]),
                      coords_are_cartesian=True)
    under = fired(check_structure(amine, run="amine"), "under-coordinated")
    assert len(under) == 1 and 4 in sites_of(under[0]) and "not a nitrile" in under[0].message


def test_an_aluminium_stripped_of_its_oxygens_has_impossible_coordination(alf):
    found = check_structure(removed(alf, 56, 64, 72, 81, 89, 97), run="alf")
    metal = fired(found, "metal-coordination")
    assert len(metal) == 1 and sites_of(metal[0]) == {0} and "0 bonds" in metal[0].message


def test_a_bond_stretched_in_one_frame_is_reported_for_that_frame(alf):
    first = alf.cart_coords
    pulled = first.copy()
    pulled[8] += 0.6 * (first[8] - first[32]) / np.linalg.norm(first[8] - first[32])
    found = run_checks([site.specie.symbol for site in alf], alf.lattice.matrix, [first, pulled, first], run="md")
    stretched = fired(found, "stretched-bond")
    assert [(f.evidence[0].frame, sites_of(f)) for f in stretched] == [(1, {8, 32})]
    assert "at frame 1, past 1.391 Å" in stretched[0].message


def test_a_molecule_pulled_apart_in_one_frame_is_reported_for_that_frame():
    box = Lattice.cubic(15.0)
    whole = np.array([[5.0, 5, 5], [6.16, 5, 5], [3.84, 5, 5]])
    apart = whole.copy()
    apart[1, 0] += 2.0
    found = run_checks(["C", "O", "O"], box, [whole, whole, apart], run="co2")
    broken = fired(found, "broken-molecule")
    assert [(f.evidence[0].frame, sites_of(f)) for f in broken] == [(2, {0, 1, 2})]
    assert "CO2" in broken[0].message and "2 pieces" in broken[0].message


def test_evidence_is_the_agent_channels_selection_with_the_bond_image():
    box = Lattice.cubic(10.0)
    across = Structure(box, ["H", "H"], [[0.1, 5, 5], [9.95, 5, 5]], coords_are_cartesian=True)
    overlap = fired(check_structure(across, run="r"), "atomic-overlap")[0]
    assert overlap.evidence == (Selection("r", 0, 0, (0, 0, 0)), Selection("r", 0, 1, (-1, 0, 0)))
    assert json.loads(json.dumps(overlap.to_json()))["evidence"][1]["image"] == [-1, 0, 0]


def test_the_python_path_finds_what_the_native_one_does(alf, monkeypatch):
    damaged = removed(alf, 8, 32 + 1)
    native = check_structure(damaged, run="alf")
    monkeypatch.setattr(pairs_module, "native", None)
    monkeypatch.setattr(frames_module, "native", None)
    assert check_structure(damaged, run="alf") == native and native


def test_a_check_past_its_evidence_limit_says_how_many_more(alf):
    policy = CheckPolicy(evidence_limit=2)
    found = fired(check_structure(removed(alf, *range(32, 56)), run="alf", policy=policy), "hydrogen-coordination")
    assert len(found) == 3 and found[-1].evidence == () and found[-1].message == "and 22 more at frame 0"


def test_the_policy_round_trips_through_json_and_names_its_digest():
    policy = CheckPolicy(stretch_factor=1.2, metal_coordination={"Al": (4, 6)})
    again = CheckPolicy.from_json(policy.to_json())
    assert again == policy and again.sha256 == policy.sha256 != DEFAULT_POLICY.sha256
    with pytest.raises(ValueError, match="unknown check policy fields: threshold"):
        CheckPolicy.from_json('{"threshold": 1}')


def test_an_unknown_check_is_refused_with_the_names_there_are(alf):
    with pytest.raises(ValueError, match="no check named 'overlap'; the checks are atomic-overlap"):
        check_structure(alf, run="alf", names=["overlap"])
    assert len(CHECKS) == 9


class _View:
    def __init__(self, structure):
        self.structure = structure
        self.document = {}


def test_run_answers_the_agent_channel_with_selections_of_the_views_run(alf):
    from cavitas.agent.identity import view_run

    view = _View(removed(alf, 8))
    found = run(view, names=["under-coordinated"])
    assert [set(finding) for finding in found] == [{"check", "severity", "message", "evidence"}]
    assert {selection.run for selection in found[0]["evidence"]} == {view_run(view)}
    assert run(_View(alf)) == []


@pytest.mark.slow
@pytest.mark.skipif(not (BENCH / "M2" / "coords.npy").exists(), reason="the M2 bench is not on this machine")
def test_every_m2_finding_sits_on_a_seam_between_tiles_cut_from_different_snapshots():
    cell = np.load(BENCH / "M2" / "cell.npz")
    coords = np.load(BENCH / "M2" / "coords.npy", mmap_mode="r")
    found = run_checks(cell["species"], cell["matrix"], [coords[0]], run="m2")
    paired = [f for f in found if f.check in {"atomic-overlap", "hydrogen-coordination", "stretched-bond"} and f.evidence]
    assert paired and all(len({s.site // 104 for s in f.evidence}) > 1 for f in paired)
