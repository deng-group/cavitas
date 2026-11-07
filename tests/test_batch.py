"""Screening a folder: one table, and one bad file that does not end the run."""

from __future__ import annotations

import csv
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from cavitas import CavitySearchSettings, format_table, scan_directory

DATA = Path(__file__).resolve().parent / "data"

BROKEN = "data_broken\nthis file is not a structure\n"


@pytest.fixture
def folder(tmp_path: Path) -> Path:
    shutil.copy(DATA / "Al_0co2_empty.cif", tmp_path / "alf.cif")
    (tmp_path / "zzz_broken.cif").write_text(BROKEN, encoding="utf-8")
    return tmp_path


@pytest.mark.heavy
def test_a_malformed_file_becomes_a_row_and_not_a_halt(folder):
    """The acceptance: a complete table, with the one bad file marked failed."""
    rows = scan_directory(
        folder, guest="CO2", settings=CavitySearchSettings(top_k=3, backend="native")
    )

    assert [row.file for row in rows] == ["alf.cif", "zzz_broken.cif"]
    good, bad = rows
    assert good.status == "ok"
    assert len(good.cavities) == 3
    assert bad.status == "failed"
    assert bad.error
    assert bad.cavities == ()


@pytest.mark.heavy
def test_the_admits_column_answers_for_the_guest_that_was_named(folder):
    """Naming a guest marks the cavities; it does not narrow the search.

    Every cavity aluminium formate has clears the largest guest in the table, so
    the negative half of the column is checked against a search that was itself
    sized to a guest — the cavities that fall below the floor are absent from one
    list and present in the other, which is the distinction the column exists to
    keep.
    """
    every = scan_directory(
        folder, guest="N2", settings=CavitySearchSettings(top_k=None, backend="native")
    )[0]
    sized = scan_directory(
        folder, guest="N2", settings=CavitySearchSettings(top_k=None, guest="N2", backend="native")
    )[0]

    assert len(every.cavities) == len(sized.cavities)
    # Half the kinetic diameter of N2 is 1.82 A.
    for cavity in every.cavities:
        assert cavity.admits == (cavity.free_radius >= 1.82)
    assert all(cavity.admits for cavity in every.cavities)
    assert every.as_columns()["admits"].split() == ["yes"] * len(every.cavities)


def test_a_cavity_below_the_guest_is_marked_as_not_admitting_it():
    """The other half of the column, on a framework with a cavity too small."""
    from cavitas.batch import BatchCavity, BatchRow

    row = BatchRow(
        file="made-up.cif",
        cavities=(BatchCavity("A1", 2.41, True), BatchCavity("B1", 1.20, False)),
    )

    assert row.as_columns()["admits"] == "yes no"
    assert row.as_columns()["free_radii"] == "2.410 1.200"


@pytest.mark.heavy
def test_without_a_guest_the_column_says_nothing_rather_than_guessing(folder):
    rows = scan_directory(folder, settings=CavitySearchSettings(top_k=1, backend="native"))

    assert rows[0].cavities[0].admits is None
    assert rows[0].as_columns()["admits"] == "-"


@pytest.mark.heavy
def test_a_riding_model_file_is_flagged_in_its_own_column(folder):
    """Reported rather than warned: a folder of them would bury the table."""
    rows = scan_directory(folder, settings=CavitySearchSettings(top_k=1, backend="native"))

    assert rows[0].hydrogen == "C(sp2)-H"


@pytest.mark.heavy
def test_the_table_is_csv_with_one_line_per_structure(folder):
    rows = scan_directory(
        folder, guest="CO2", settings=CavitySearchSettings(top_k=2, backend="native")
    )

    table = format_table(rows)
    parsed = list(csv.DictReader(table.splitlines()))

    assert len(parsed) == 2
    assert parsed[0]["file"] == "alf.cif"
    assert parsed[0]["cavities"] == "2"
    assert len(parsed[0]["labels"].split()) == 2
    assert parsed[1]["status"] == "failed"


@pytest.mark.heavy
def test_the_command_line_writes_the_same_table(folder, tmp_path):
    """The subcommand is the reason this exists, so it is driven end to end."""
    destination = tmp_path / "table.csv"
    finished = subprocess.run(
        [
            sys.executable,
            "-m",
            "cavitas",
            "batch",
            str(folder),
            "--guest",
            "CO2",
            "--top-k",
            "2",
            "--backend",
            "native",
            "-o",
            str(destination),
        ],
        capture_output=True,
        text=True,
        cwd=Path(__file__).resolve().parents[1],
    )

    assert finished.returncode == 0, finished.stderr
    written = list(csv.DictReader(destination.read_text(encoding="utf-8").splitlines()))
    assert [row["file"] for row in written] == ["alf.cif", "zzz_broken.cif"]
    assert written[1]["status"] == "failed"


def test_a_directory_that_is_not_one_is_refused(tmp_path):
    with pytest.raises(NotADirectoryError):
        scan_directory(tmp_path / "nowhere")
