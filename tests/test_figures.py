"""Describing a pose store: what it reads, what it writes, and what it refuses."""

from __future__ import annotations

import csv
import json
from pathlib import Path

import numpy as np
import pytest

import cavitas
from cavitas import optimade
from cavitas.export import export, plan_for, read_directory
from cavitas.figures import Presentation, default, describe, store as reading

pytest.importorskip("matplotlib")

DATA = Path(__file__).resolve().parent / "data"
#: Enough poses for a kernel density, over four loadings and three contacts.
FRAMES = 24
CONTACTS = ("H", "C", "O")


def _poses(locator: str, count: int, seed: int) -> list:
    """One structure's guests: every column the export writes, values it could hold."""
    rows = []
    for index in range(count):
        step = (seed + index) % 7
        margin = round(-0.3 + 0.11 * step, 6)
        rows.append({
            "locator": locator, "structure_fingerprint": f"{seed:064x}",
            "guest_index": index, "guest_formula": "CO2",
            "cavity_label": "ABCD"[step % 4],
            "cavity_free_radius": round(1.9 + 0.04 * step, 6),
            "cavity_nearest_site_index": step,
            "margin": margin,
            "closest_contact_distance": round(2.4 + 0.08 * step, 6),
            "closest_contact_guest_element": "O",
            "closest_contact_framework_element": CONTACTS[(seed + index) % 3],
            "insertable": int(margin > 0), "tilt_tolerance": step,
            **{f"{name}_{axis}": 0.1 * step for name in
               ("translation", "euler", "shift", "axis") for axis in "xyz"},
            "site_name": "", "pose_kind": "existing",
        })
    return rows


def _write(root: Path, rows: list) -> Path:
    """A store of the shape the export writes, from the export's own column names."""
    root.mkdir(parents=True, exist_ok=True)
    with (root / reading.POSES).open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=optimade.POSE_ROW_COLUMNS)
        writer.writeheader()
        writer.writerows(rows)
    held: dict = {}
    for row in rows:
        held.setdefault(row["locator"], []).append(row)
    with (root / reading.FRAMES).open("w", newline="") as handle:
        handle.write(f"# {optimade.field('tool')}=cavitas\n")
        handle.write(f"# {optimade.field('tool_version')}=0.0.0-test\n")
        handle.write(f"# {optimade.field('settings_sha256')}={'a' * 64}\n")
        handle.write(f"# {optimade.field('backend_resolved')}=native\n")
        handle.write("# locator,name,value\n")
        writer = csv.writer(handle, lineterminator="\n")
        for locator, held_rows in held.items():
            fits = all(row["insertable"] for row in held_rows)
            for name, value in (("guest_count", len(held_rows)),
                                ("cavity_count", 4),
                                ("insertable_all", int(fits)),
                                ("tilt_tolerance_min", 0),
                                ("margin_min", min(row["margin"]
                                                   for row in held_rows)),
                                ("contact_min", 2.4),
                                ("free_radius_max", round(2.0 + 0.02 * (
                                    int(locator.rsplit("_", 1)[1]) % 9), 3))):
                writer.writerow([locator, optimade.field(name), value])
    (root / reading.MANIFEST).write_text(json.dumps({
        "tool": "cavitas", "tool_version": "0.0.0-test",
        "settings_sha256": "a" * 64, "backend_resolved": "native",
        "structures": len(held), "poses": len(rows), "failed": 0, "skipped": {},
        "seconds": {"total": 1.0}}))
    return root


@pytest.fixture(scope="module")
def store(tmp_path_factory) -> Path:
    """One synthetic store, reused: twenty-four structures at four loadings."""
    rows: list = []
    for index in range(FRAMES):
        rows += _poses(f"frame_{index:03d}", index % 4 + 1, index)
    return _write(tmp_path_factory.mktemp("store") / "poses", rows)


@pytest.fixture(scope="module")
def drawn(tmp_path_factory, store) -> cavitas.Description:
    """One description of it, reused by every test that reads the output."""
    return describe(store, tmp_path_factory.mktemp("figures"), progress=False)


# --- what it writes ----------------------------------------------------------


PLATES = ("composition", "counts", "sizes", "loading", "clearance", "fit",
          "orientation")


@pytest.mark.heavy
def test_every_plate_is_drawn_with_its_panels_its_table_and_the_document(drawn):
    written = {Path(path).name for path in drawn.files}
    for name in PLATES:
        assert f"{name}.pdf" in written and f"{name}.png" in written
        assert f"{name}.csv" in written
    assert {"describe.json", "README.md"} <= written
    # The composite's own panels, at the sizes a single panel is measured for.
    assert {"loading-count.png", "loading-share.png", "fit-share.png",
            "fit-tilt.png", "clearance-margin.png", "counts-guests.png",
            "sizes-per_structure.png", "orientation-polar.png"} <= written
    assert all(Path(path).is_file() for path in drawn.files)


@pytest.mark.heavy
def test_the_document_names_the_search_it_is_describing(drawn, store):
    report = json.loads(Path(drawn.document).read_text())
    manifest = json.loads((store / reading.MANIFEST).read_text())
    assert report["settings_sha256"] == manifest["settings_sha256"]
    assert report["poses"] == manifest["poses"]
    assert report["structures"] == manifest["structures"]
    assert report["search"]["backend_resolved"] == "native"


@pytest.mark.heavy
def test_the_return_value_is_the_sentence_to_pass_on(drawn):
    """Whoever runs this may be on a compute node with no way to open a PDF."""
    said = repr(drawn)
    assert f"{len(PLATES)} plates" in said and f"{drawn.poses:,} poses" in said
    assert drawn.settings_sha256[:12] in said and drawn.directory in said


@pytest.mark.heavy
def test_no_plate_writes_a_claim(drawn):
    """Every plate records the rules it applied; none of them says what it shows."""
    report = json.loads(Path(drawn.document).read_text())
    for name, entry in report["plates"].items():
        assert "claim" not in entry, name
        assert entry["rules"], name


@pytest.mark.heavy
def test_every_number_on_a_plate_is_in_the_table_beside_it(drawn):
    report = json.loads(Path(drawn.document).read_text())
    tables = {name: list(csv.DictReader(Path(entry["table"]).open()))
              for name, entry in report["plates"].items()}
    cells = [row for row in tables["composition"] if row["ring"] == "cell"]
    assert sum(int(row["poses"]) for row in cells) == drawn.poses
    guests = [row for row in tables["counts"] if row["quantity"] == "guests"]
    assert sum(int(row["structures"]) for row in guests) == drawn.structures
    assert (sum(int(row["structures"]) * int(row["count"]) for row in guests)
            == drawn.poses)
    loadings = [row for row in tables["loading"] if row["group"] == "all"]
    assert sum(int(row["poses"]) for row in loadings) == drawn.poses
    assert sum(int(row["frames"]) for row in loadings) == drawn.structures
    groups = [row for row in tables["fit"] if row["group"] != "all"]
    assert sum(int(row["poses"]) for row in groups) == drawn.poses
    assert round(sum(float(row["pct_of_poses"]) for row in groups)) == 100
    for plate, quantities in (("clearance", {"margin", "contact"}),
                              ("orientation", {"polar", "azimuth"})):
        pooled = [row for row in tables[plate] if row["group"] == "all"]
        assert {row["quantity"] for row in pooled} == quantities
        assert all(int(row["n"]) == drawn.poses for row in pooled)
    sizes = {row["quantity"]: int(row["n"]) for row in tables["sizes"]
             if row["group"] in ("all", "all structures")}
    assert sizes == {"per_pose": drawn.poses, "per_structure": drawn.structures}


@pytest.mark.heavy
def test_a_structure_holding_two_groups_is_one_structure_in_each(drawn):
    """The frame counts are unions, not sums, or a plate reports more structures
    than the store has."""
    report = json.loads(Path(drawn.document).read_text())
    rows = list(csv.DictReader(Path(report["plates"]["fit"]["table"]).open()))
    for row in rows:
        assert int(row["frames"]) <= drawn.structures
    assert sum(int(row["frames"]) for row in rows
               if row["group"] != "all") > drawn.structures


@pytest.mark.heavy
def test_the_directory_says_what_it_holds_to_whoever_finds_it(drawn):
    readme = (Path(drawn.directory) / "README.md").read_text()
    assert drawn.settings_sha256 in readme
    assert "describe.json" in readme and "--write-presentation" in readme
    assert f"{drawn.poses:,} guest poses" in readme


# --- the grouping ------------------------------------------------------------


@pytest.mark.heavy
def test_given_no_grouping_the_store_decides_and_says_which(drawn):
    """Cavitas wrote those columns: asking the operator to name one would be
    making them do work the machine can do."""
    assert drawn.by == ("closest_contact_framework_element",)
    report = json.loads(Path(drawn.document).read_text())
    assert report["by"] == ["closest_contact_framework_element"]


@pytest.mark.heavy
def test_two_groupings_draw_two_rings_over_one_set_of_cells(store, tmp_path):
    described = describe(store, tmp_path, by=["insertable", "cavity_label"],
                         progress=False)
    report = json.loads(Path(described.document).read_text())
    rings = {row["ring"] for row in
             csv.DictReader(Path(report["plates"]["composition"]["table"]).open())}
    assert rings == {"cell", "insertable", "cavity_label"}
    assert "composition-by-insertable.pdf" in {Path(p).name
                                               for p in described.files}


@pytest.mark.heavy
def test_this_packages_own_verdict_column_is_drawn_in_its_own_words(store,
                                                                   tmp_path):
    described = describe(store, tmp_path, by=["insertable"], progress=False)
    report = json.loads(Path(described.document).read_text())
    groups = {row["group"] for row in
              csv.DictReader(Path(report["plates"]["fit"]["table"]).open())}
    assert {"fits", "collides"} <= groups
    assert "1" not in groups and "0" not in groups


@pytest.mark.heavy
def test_a_grouping_that_is_not_comparable_across_structures_says_so(store,
                                                                     tmp_path):
    """A cavity label renumbers with the structure and with the settings. The
    plate is still worth drawing; reading it as a global grouping is not."""
    described = describe(store, tmp_path, by=["cavity_label"], progress=False)
    report = json.loads(Path(described.document).read_text())
    said = report["grouping_caveats"]["cavity_label"]
    assert "scoped to one structure" in said
    assert said in (Path(described.directory) / "README.md").read_text()


def test_the_orientation_angles_are_the_record_s_own_axis_in_spherical_form(store):
    """Nothing is re-derived: the two angles are the axis vector the export
    wrote, folded because a linear molecule's axis has no head or tail."""
    axes = {"axis_x": [0, 1, 0, 0, -1, 1 / 2 ** 0.5],
            "axis_y": [0, 0, 1, 0, 0, 1 / 2 ** 0.5],
            "axis_z": [1, 0, 0, -1, 0, 0]}
    angles = reading._angles({name: [str(value) for value in values]
                              for name, values in axes.items()})
    assert np.allclose(angles["polar"], [0, 90, 90, 0, 90, 90])
    assert np.allclose(angles["azimuth"], [0, 0, 90, 0, 0, 45])
    assert angles["polar"].max() <= 90 and angles["azimuth"].max() < 180


def test_a_column_this_package_did_not_write_is_refused_by_name(store, tmp_path):
    with pytest.raises(ValueError, match="not a column"):
        describe(store, tmp_path, by=["kind"], progress=False)


def test_a_measurement_is_refused_as_a_grouping_with_what_would_work(store,
                                                                    tmp_path):
    with pytest.raises(ValueError) as refused:
        describe(store, tmp_path, by=["margin"], progress=False)
    assert "shade per pose" in str(refused.value)
    assert "closest_contact_framework_element" in str(refused.value)


def test_an_identifier_is_refused_as_a_grouping(store, tmp_path):
    with pytest.raises(ValueError) as refused:
        describe(store, tmp_path, by=["locator"], progress=False)
    assert "a shade per pose" in str(refused.value)
    assert "closest_contact_framework_element" in str(refused.value)


def test_more_groups_than_the_palette_has_shades_is_refused(tmp_path):
    """The seventh group would take a colour nobody chose, and on a grey ladder
    a reader could not tell it from the sixth."""
    rows = _poses("frame_000", 8, 0)
    for index, row in enumerate(rows):
        row["cavity_label"] = f"A{index}"
    wide = _write(tmp_path / "wide", rows)
    with pytest.raises(ValueError) as refused:
        describe(wide, tmp_path / "out", by=["cavity_label"], progress=False)
    assert "8 distinct values" in str(refused.value)
    assert "would be drawn in one colour" in str(refused.value)


def test_a_store_whose_manifest_disagrees_with_its_tables_is_refused(store,
                                                                    tmp_path):
    """A figure drawn from half a file is a figure that looks finished."""
    copy = tmp_path / "half"
    copy.mkdir()
    for name in (reading.POSES, reading.FRAMES, reading.MANIFEST):
        (copy / name).write_text((store / name).read_text())
    lines = (copy / reading.POSES).read_text().splitlines()
    (copy / reading.POSES).write_text("\n".join(lines[:-4]) + "\n")
    with pytest.raises(ValueError, match="inconsistent"):
        describe(copy, tmp_path / "out", progress=False)


def test_a_directory_that_is_not_a_store_is_refused_with_the_command(tmp_path):
    with pytest.raises(ValueError, match="not a pose store"):
        describe(tmp_path, tmp_path / "out", progress=False)


# --- the presentation --------------------------------------------------------


@pytest.mark.heavy
def test_a_presentation_changes_no_number(store, tmp_path):
    """Appearance is a separate file from the search settings on purpose."""
    plain = describe(store, tmp_path / "plain", progress=False)
    look = Presentation(name="theirs", titles={"fit.fits": "what gets in"},
                        labels={"H": "hydrogen"}, accent="O",
                        show={"rule": True, "standalone": False})
    styled = describe(store, tmp_path / "styled", presentation=look,
                      progress=False)
    for name in PLATES:
        assert ((tmp_path / "plain" / f"{name}.csv").read_text()
                == (tmp_path / "styled" / f"{name}.csv").read_text())
    assert plain.presentation_version != styled.presentation_version
    assert ((tmp_path / "plain" / "fit.pdf").read_bytes()
            != (tmp_path / "styled" / "fit.pdf").read_bytes())


@pytest.mark.heavy
def test_every_key_a_plate_reads_is_written_out_to_be_edited(store, tmp_path):
    """The file holding every key at its built-in value is the only documentation
    of the knobs that cannot go stale."""
    written = default(["cavity_label"])
    path = written.save(tmp_path / "look.json")
    read = Presentation.load(path)
    described = describe(store, tmp_path / "out", by=["cavity_label"],
                         presentation=read, progress=False)
    report = json.loads(Path(described.document).read_text())
    for entry in report["plates"].values():
        for key in entry["keys"]:
            assert any(key in getattr(read, name) for name in
                       ("titles", "units", "sizes", "points")), key


def test_a_key_no_plate_reads_is_refused_rather_than_ignored(store, tmp_path):
    look = Presentation(name="typo", titles={"fit.fts": "misspelled"})
    with pytest.raises(ValueError, match="fit.fts"):
        describe(store, tmp_path, presentation=look, progress=False)


def test_a_field_that_is_not_a_presentation_field_is_refused(tmp_path):
    path = tmp_path / "look.json"
    path.write_text(json.dumps({"name": "x", "palette": ["#000000"]}))
    with pytest.raises(ValueError, match="palette"):
        Presentation.load(path)


# --- the optional dependency -------------------------------------------------


def test_with_no_plotting_stack_it_refuses_up_front_and_writes_nothing(
        store, tmp_path, monkeypatch):
    from cavitas import figures

    monkeypatch.setattr(figures, "missing", lambda: ["matplotlib"])
    with pytest.raises(ValueError) as refused:
        figures.describe(store, tmp_path / "none", progress=False)
    assert 'pip install "cavitas[figures]"' in str(refused.value)
    assert not (tmp_path / "none").exists()


# --- the command line -------------------------------------------------------


@pytest.mark.heavy
def test_the_command_line_draws_the_plates_and_prints_the_sentence(store, tmp_path,
                                                                  capsys):
    from cavitas.__main__ import main

    assert main(["describe", str(store), "-o", str(tmp_path / "cli")]) == 0
    said = capsys.readouterr().out
    assert "Description(" in said and "poses in" in said
    assert (tmp_path / "cli" / "describe.json").is_file()


def test_the_command_line_writes_a_presentation_and_draws_nothing(store, tmp_path,
                                                                 capsys):
    from cavitas.__main__ import main

    look = tmp_path / "look.json"
    assert main(["describe", str(store), "--write-presentation", str(look)]) == 0
    assert f"wrote {look}" in capsys.readouterr().out
    assert json.loads(look.read_text())["titles"]
    assert not (tmp_path / "figures").exists()


def test_the_command_line_refuses_with_a_sentence_and_not_a_traceback(store,
                                                                     tmp_path):
    from cavitas.__main__ import main

    with pytest.raises(SystemExit) as refused:
        main(["describe", str(store), "-o", str(tmp_path / "x"), "--by", "nope"])
    assert "not a column" in str(refused.value)
    with pytest.raises(SystemExit, match="have to go somewhere"):
        main(["describe", str(store)])


@pytest.mark.heavy
def test_the_progress_bar_is_off_where_stderr_is_not_a_terminal(store, tmp_path,
                                                               capsys):
    """An operator watching a silent command cannot tell it from a hung one, and
    a bar written into a pipe is noise in somebody's log."""
    describe(store, tmp_path / "quiet", progress=False)
    assert capsys.readouterr().err == ""
    describe(store, tmp_path / "loud", progress=True)
    assert "describe" in capsys.readouterr().err


# --- against a real export ---------------------------------------------------


@pytest.fixture(scope="module")
def exported(tmp_path_factory) -> Path:
    """One real export of the two reference cells, written by the real writer."""
    root = tmp_path_factory.mktemp("real")
    report = export(read_directory(DATA), plan=plan_for("CO2", top_k=1),
                    directory=root / "store", cache=root / "cache", workers=1)
    assert report.failed == 0
    return root / "store"


@pytest.mark.heavy
def test_a_store_the_export_wrote_is_read_under_the_names_it_wrote(exported,
                                                                  tmp_path):
    """The column and property names come from cavitas.optimade, so a rename
    there has to break this rather than quietly draw nothing."""
    described = describe(exported, tmp_path / "real", progress=False)
    manifest = json.loads((exported / reading.MANIFEST).read_text())
    assert described.poses == manifest["poses"]
    assert described.structures == manifest["structures"]
    report = json.loads(Path(described.document).read_text())
    loading = list(csv.DictReader(
        Path(report["plates"]["loading"]["table"]).open()))
    assert sum(int(row["frames"]) for row in loading
               if row["group"] == "all") == described.structures


@pytest.mark.heavy
def test_a_series_too_short_for_a_density_is_left_off_and_counted(exported,
                                                                 tmp_path):
    """A kernel density over a handful of points draws the kernel's shape."""
    described = describe(exported, tmp_path / "few", progress=False)
    report = json.loads(Path(described.document).read_text())
    omitted = report["plates"]["clearance"]["omitted"]
    assert omitted and all(entry["n"] < 12 or "no spread" in entry["why"]
                           for entry in omitted)
    assert all(entry["why"] for entry in omitted)


@pytest.mark.heavy
def test_a_series_with_no_spread_has_no_density_and_the_strip_is_still_drawn(
        tmp_path):
    """A point mass has no shape to estimate: the curve goes, the strip stays."""
    rows = [row for index in range(3)
            for row in _poses(f"frame_{index:03d}", 8, index)]
    for row in rows:
        row["cavity_free_radius"] = 2.0
        row["closest_contact_framework_element"] = "H"
    flat = _write(tmp_path / "flat", rows)
    described = describe(flat, tmp_path / "out",
                         by=["closest_contact_framework_element"], progress=False)
    report = json.loads(Path(described.document).read_text())
    omitted = report["plates"]["sizes"]["omitted"]
    assert any("no spread" in entry["why"] for entry in omitted)
    rows = list(csv.DictReader(
        Path(report["plates"]["sizes"]["table"]).open()))
    assert all(float(row["sd"]) == 0.0 for row in rows
               if row["quantity"] == "per_pose")
