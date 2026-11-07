"""The symmetry tolerance: what it does to the labels, and the plate that says so."""

from __future__ import annotations

import csv
import inspect
import json
from dataclasses import replace
from pathlib import Path

import numpy as np
import pytest
from pymatgen.core import Structure

import cavitas
from cavitas.cavity.analysis import CavitySearchSettings, settings_digest
from cavitas.cavity.scan import (
    TOLERANCES,
    ToleranceRow,
    scan_structure,
    scan_tolerances,
    stable_from,
)
from cavitas.cavity.symmetry import framework_operations

DATA = Path(__file__).resolve().parent / "data"
#: The reference cell, whose eight CO2-sized cavities are two symmetry families.
IDEAL = DATA / "Al_0co2_optimized.cif"


@pytest.fixture(scope="module")
def ideal() -> Structure:
    return Structure.from_file(IDEAL)


@pytest.fixture(scope="module")
def settings() -> CavitySearchSettings:
    """Every cavity that admits the guest, with any guests kept out of the host."""
    return CavitySearchSettings(top_k=None, guest="CO2", auto_exclude_guests=True)


# --- the defaults this scan exists because of --------------------------------


def test_the_label_tolerance_is_the_one_the_rest_of_the_package_uses():
    """Two symmetry tolerances in one package is the package disagreeing with
    itself about what space group a framework has."""
    theirs = inspect.signature(framework_operations).parameters["symprec"].default
    assert CavitySearchSettings().label_symprec == theirs
    assert CavitySearchSettings().label_angle_symprec == inspect.signature(
        framework_operations).parameters["angle_symprec"].default


def test_the_grouping_can_be_tuned_in_both_of_spglib_s_directions():
    parameters = inspect.signature(cavitas.group_cavities_by_symmetry).parameters
    assert "angle_symprec" in parameters
    plain = CavitySearchSettings()
    assert settings_digest(replace(plain, label_angle_symprec=1.0)) \
        != settings_digest(plain)


@pytest.mark.heavy
def test_a_relaxed_cell_keeps_the_grouping_it_was_built_with(ideal, settings):
    """The whole point of the default: a cell nobody has idealised is still read
    with its own symmetry."""
    np.random.seed(0)
    jittered = ideal.copy()
    jittered.perturb(0.001)
    cavities = settings.find(jittered).cavities
    # The grouping is the point: two of family A and six of family B. They are listed widest first, and jittered,
    # the two of a family are no longer exactly as wide as each other, so their order is not.
    assert sorted(cavity.label for cavity in cavities) == [
        "A1", "A2", "B1", "B2", "B3", "B4", "B5", "B6"]


# --- the scan ----------------------------------------------------------------


@pytest.mark.heavy
def test_the_ideal_cell_is_two_families_at_every_tolerance(ideal, settings):
    rows = scan_structure(ideal, locator="ideal", settings=settings)
    assert [row.symprec for row in rows] == list(TOLERANCES)
    assert {row.signature for row in rows} == {"6+2"}
    assert {row.cavities for row in rows} == {8}
    assert {row.spacegroup for row in rows} == {"Im-3"}
    assert rows[0].labels.split() == ["A1", "A2", "B1", "B2", "B3", "B4", "B5", "B6"]
    assert stable_from(rows) == {"ideal": min(TOLERANCES)}


@pytest.mark.heavy
def test_a_perturbed_cell_shows_the_step_and_where_it_settles(ideal, settings):
    """A tenth of an angstrom of noise is not a symmetry finding, and the scan is
    how somebody sees that before trusting a letter."""
    np.random.seed(1)
    jittered = ideal.copy()
    jittered.perturb(0.05)
    rows = scan_structure(jittered, locator="jittered", settings=settings)
    tight = next(row for row in rows if row.symprec == 1e-4)
    loose = next(row for row in rows if row.symprec == max(TOLERANCES))
    assert tight.families == tight.cavities and tight.spacegroup == "P1"
    assert loose.families < loose.cavities
    edge = stable_from(rows)["jittered"]
    assert 1e-4 < edge <= max(TOLERANCES)


@pytest.mark.heavy
def test_the_scan_excludes_the_guests_the_way_the_search_does(settings):
    """The finding this whole feature came out of: a framework still holding its
    guests is P1 whatever the tolerance, so the grouping has to see the host."""
    host = Structure.from_file(DATA / "Al_0co2_optimized.cif")
    loaded = cavitas.insert_guest(
        host, "CO2", cavity="A1",
        cavity_analysis=cavitas.analyze_cavities(host, guest="CO2")).structure
    kept = scan_structure(loaded, locator="kept", settings=settings)
    bare = scan_structure(
        loaded, locator="bare",
        settings=replace(settings, auto_exclude_guests=False,
                         excluded_indices=tuple(
                             index for molecule in cavitas.find_guest_molecules(loaded)
                             for index in molecule)))
    assert [row.signature for row in kept] == [row.signature for row in bare]
    assert [row.spacegroup for row in kept] == [row.spacegroup for row in bare]


@pytest.mark.heavy
def test_one_search_per_structure_however_long_the_ladder(ideal, settings,
                                                          monkeypatch):
    """The tolerance changes nothing about the search, so reading the ladder the
    other way round would cost eight times as much for the same table."""
    from cavitas.cavity import scan as scanning

    searches = []
    original = CavitySearchSettings.find

    def counted(self, structure):
        searches.append(structure)
        return original(self, structure)

    monkeypatch.setattr(CavitySearchSettings, "find", counted)
    rows = scanning.scan_structure(ideal, locator="once", settings=settings)
    assert len(searches) == 1 and len(rows) == len(TOLERANCES)


@pytest.mark.heavy
def test_a_ladder_of_your_own_is_scanned_as_given(ideal, settings):
    rows = scan_structure(ideal, settings=settings, tolerances=(0.02, 0.2))
    assert [row.symprec for row in rows] == [0.02, 0.2]


def test_a_structure_whose_answer_never_settles_reports_the_loosest_value():
    made = [ToleranceRow("x", value, "P1", 1, 4, families, signature, "")
            for value, families, signature in ((1e-3, 4, "1+1+1+1"),
                                               (1e-2, 3, "2+1+1"),
                                               (1e-1, 2, "2+2"))]
    assert stable_from(made) == {"x": 1e-1}
    # A plateau that reaches the top is reported at its lower edge, not its top.
    settled = made[:2] + [replace(made[1], symprec=1e-1)]
    assert stable_from(settled) == {"x": 1e-2}


@pytest.mark.heavy
def test_every_structure_is_scanned_and_the_progress_is_reported(ideal, settings):
    seen = []
    rows = scan_tolerances([("a", ideal), ("b", ideal)], settings=settings,
                           tolerances=(0.01,), progress=seen.append)
    assert seen == ["a", "b"]
    assert [row.locator for row in rows] == ["a", "b"]


# --- the plate ---------------------------------------------------------------


@pytest.fixture(scope="module")
def scanned(tmp_path_factory, ideal, settings) -> cavitas.Scanned:
    pytest.importorskip("matplotlib")
    np.random.seed(2)
    jittered = ideal.copy()
    jittered.perturb(0.05)
    rows = scan_tolerances([("ideal", ideal), ("jittered", jittered)],
                           settings=settings)
    return cavitas.draw_tolerances(rows, tmp_path_factory.mktemp("tolerance"),
                                   progress=False)


@pytest.mark.heavy
def test_the_plate_is_drawn_with_its_table_and_the_document(scanned):
    """One panel, so there is no standalone version of it to write."""
    written = {Path(path).name for path in scanned.files}
    assert {"tolerance.pdf", "tolerance.png", "tolerance.csv",
            "tolerance.json"} <= written
    assert not any(name.startswith("tolerance-") for name in written)
    assert all(Path(path).is_file() for path in scanned.files)


@pytest.mark.heavy
def test_the_plate_says_what_the_structures_disagreed_about(scanned):
    """The bar is the median and the number past it is the range, so a scan of
    one structure has no empty mark on any row."""
    report = json.loads(Path(scanned.document).read_text())
    totals = report["plates"]["tolerance"]["totals"]
    assert totals["families"]["0.0001"] > totals["families"]["0.3"]
    assert "median number of families" in \
        report["plates"]["tolerance"]["rules"]["mark_rule"]


@pytest.mark.heavy
def test_the_table_carries_every_structure_at_every_tolerance(scanned):
    rows = list(csv.DictReader(
        (Path(scanned.directory) / "tolerance.csv").open()))
    assert len(rows) == 2 * len(TOLERANCES)
    assert {row["locator"] for row in rows} == {"ideal", "jittered"}
    assert all(row["spacegroup"] and row["signature"] for row in rows)
    assert {float(row["settles_at"]) for row in rows} == set(scanned.settles.values())


@pytest.mark.heavy
def test_the_document_names_the_default_this_version_ships(scanned):
    report = json.loads(Path(scanned.document).read_text())
    totals = report["plates"]["tolerance"]["totals"]
    assert totals["shipped_default"] == CavitySearchSettings().label_symprec
    assert totals["agreement_at_the_default"] == scanned.agreement
    assert report["settles"] == {name: value for name, value
                                 in sorted(scanned.settles.items())}
    assert "p1_rule" in report["plates"]["tolerance"]["rules"]


@pytest.mark.heavy
def test_the_return_value_says_what_a_reader_needs_to_decide_with(scanned):
    said = repr(scanned)
    assert "2 structures" in said and "8 tolerances" in said
    assert "labelled as the loosest reading does" in said


@pytest.mark.heavy
def test_the_mark_on_the_shipped_default_can_be_left_off(tmp_path, ideal,
                                                         settings):
    """Furniture, and switchable: a plate drawn for a paper is about somebody's
    material, not about which value this version happens to ship."""
    pytest.importorskip("matplotlib")
    from cavitas.figures import Presentation

    rows = scan_tolerances([("ideal", ideal)], settings=settings,
                           tolerances=(0.001, 0.01, 0.1))
    plain = cavitas.draw_tolerances(rows, tmp_path / "with", progress=False)
    bare = cavitas.draw_tolerances(rows, tmp_path / "without", progress=False,
                                   presentation=Presentation(
                                       name="bare", show={"default": False}))
    assert ((tmp_path / "with" / "tolerance.pdf").read_bytes()
            != (tmp_path / "without" / "tolerance.pdf").read_bytes())
    # The value it marks is in the document either way.
    for scanned in (plain, bare):
        report = json.loads(Path(scanned.document).read_text())
        assert report["plates"]["tolerance"]["totals"]["shipped_default"] == 0.01


def test_the_legend_names_every_mark_the_plate_actually_carries(tmp_path):
    """A reader told what the line is and left to guess at two filled areas has
    been given half a legend."""
    pytest.importorskip("matplotlib")
    from cavitas.figures import Presentation, style
    from cavitas.figures.plates import tolerance as plate

    look = style.Look(Presentation(), plate.keys())
    shades = plate._shades([0.01], 0.01, Presentation())
    spread = {0.01: {"median": 3.0, "inner": (2.0, 4.0), "outer": (1.0, 8.0)}}
    entries = plate._legend(look, shades, spread, structures=5)
    assert [kind for _text, kind, _shade in entries] == [
        "line", "band", "band", "marker"]
    assert [text for text, _kind, _shade in entries] == [
        "median over the structures scanned", "middle half of them",
        "p5 to p95 of them", "default tolerance"]

    # One structure has no median and no spread: the line is the answer, and the
    # only mark left to name is the one on the setting.
    alone = {0.01: {"median": 2.0, "inner": (2.0, 2.0), "outer": (2.0, 2.0)}}
    assert [text for text, _kind, _shade in
            plate._legend(look, shades, alone, structures=1)] == [
        "default tolerance"]

    off = style.Look(Presentation(show={"legend": False}), plate.keys())
    assert plate._legend(off, shades, spread, structures=5) == []


def test_a_scan_that_read_nothing_is_refused_with_what_to_do(tmp_path):
    pytest.importorskip("matplotlib")
    with pytest.raises(ValueError, match="nothing to draw"):
        cavitas.draw_tolerances([], tmp_path / "none")


@pytest.mark.heavy
def test_the_command_line_scans_a_folder_and_draws_it(tmp_path, capsys):
    pytest.importorskip("matplotlib")
    from cavitas.__main__ import main

    corpus = tmp_path / "cells"
    corpus.mkdir()
    (corpus / "ideal.cif").write_text(IDEAL.read_text())
    assert main(["tolerance", str(corpus), "--guest", "CO2", "--symprec", "0.01",
                 "-o", str(tmp_path / "out")]) == 0
    assert "Scanned(" in capsys.readouterr().out
    assert (tmp_path / "out" / "tolerance.json").is_file()
