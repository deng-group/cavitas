"""The corpus export: its identity, its provenance, and what it writes."""

from __future__ import annotations

import csv
import json
from dataclasses import replace
from io import StringIO
from pathlib import Path

import numpy as np
import pytest

import cavitas
from cavitas import optimade
from cavitas.cache import CACHE_SCHEMA, RecordCache, SearchIdentity, guest_digest
from cavitas.export import ExportPlan, export, plan_for, read_directory
from cavitas.export.sources import StructureBytes, structure_format
from cavitas.export.poses import COMMIT_BLOCK
from cavitas.export.store import read_jsonl

DATA = Path(__file__).resolve().parent / "data"


@pytest.fixture(scope="module")
def plan() -> ExportPlan:
    """One cavity per structure: the export's shape, at a test's cost."""
    return plan_for("CO2", top_k=1)


@pytest.fixture(scope="module")
def exported(tmp_path_factory, plan) -> tuple[Path, Path]:
    """One real export of the two reference cells, reused by every test below."""
    root = tmp_path_factory.mktemp("export")
    report = export(
        read_directory(DATA), plan=plan, directory=root / "store", cache=root / "cache", workers=1
    )
    assert report.failed == 0 and report.structures == 2
    return root / "store", root / "cache"


# --- what it wrote -----------------------------------------------------------


@pytest.mark.heavy
def test_the_store_is_whole_set_files_and_not_one_file_per_structure(exported):
    store, _cache = exported
    assert sorted(path.name for path in store.iterdir()) == [
        "README.md",
        "frames.parquet",
        "guest_poses.csv",
        "guest_poses.parquet",
        "manifest.json",
        "poses.csv",
        "poses.jsonl",
    ]


@pytest.mark.heavy
def test_the_store_says_what_it_is_to_whoever_finds_it(exported):
    """A store that has to be explained in a message somewhere else arrives
    at somebody undocumented."""
    import cavitas

    store, _cache = exported
    readme = (store / "README.md").read_text(encoding="utf-8")
    assert cavitas.__version__ in readme
    assert "2 structures" in readme, "written from the run, not typed"
    # Every file it holds is named, and every frame scalar is named with it.
    for name in store.iterdir():
        if name.name != "README.md":
            assert f"`{name.name}`" in readme, name.name
    for name in optimade.FRAME_FIELDS:
        assert f"`{optimade.field(name)}`" in readme, name
    # The two things the field would otherwise misread.
    assert "raw" in readme and "not recoverable" in readme
    assert "no force field" in readme


@pytest.mark.heavy
def test_the_tier_two_file_carries_the_header_a_ledger_refuses_it_without(exported):
    """A ledger storing a value it did not compute can trace it only here.

    It asks for what produced the values and by what rule, so the first lines
    are that in words; the rest is the same thing machine-readable. The column
    names are a comment too, because every non-comment line is matched against
    the ledger's own frames and a column row would be reported as a key that
    names nothing on every ingest.
    """
    store, _cache = exported
    lines = (store / "poses.csv").read_text(encoding="utf-8").splitlines()
    header = [line for line in lines if line.startswith("#")]
    assert "cavitas" in header[0] and "margin" in header[0], header[0]
    assert "no force field" in header[0]
    assert f"# {optimade.field('tool')}=cavitas" in header
    assert any(line.startswith(f"# {optimade.field('settings_sha256')}=") for line in header)
    assert any(line.startswith(f"# {optimade.field('backend_resolved')}=") for line in header)
    assert f"# {','.join(optimade.LABEL_COLUMNS)}" in header

    body = [line for line in lines if not line.startswith("#")]
    assert body, "there are rows under the header"
    assert all(len(line.split(",")) == len(optimade.LABEL_COLUMNS) for line in body)
    assert all(not line.startswith("locator,") for line in body), "no column row among the data"


@pytest.mark.heavy
def test_the_flat_table_and_the_nested_record_are_the_same_numbers(exported):
    store, _cache = exported
    rows = list(csv.DictReader(StringIO((store / "guest_poses.csv").read_text(encoding="utf-8"))))
    entries = {entry["id"]: entry for entry in read_jsonl(store / "poses.jsonl")}
    assert rows
    for row in rows:
        pose = entries[row["locator"]]["attributes"][optimade.field("guest_poses")][int(row["guest_index"])]
        assert float(row["margin"]) == pose["margin"]
        assert row["cavity_label"] == pose["cavity_label"]
        assert float(row["translation_x"]) == pose["translation"][0]
        assert int(row["insertable"]) == int(pose["insertable"])


@pytest.mark.heavy
def test_the_parquet_holds_the_columns_an_agent_filters_on(exported):
    import pyarrow.parquet

    store, _cache = exported
    table = pyarrow.parquet.read_table(store / "guest_poses.parquet")
    assert {"locator", "margin", "cavity_label", "insertable", "tilt_tolerance"} <= set(table.column_names)
    assert table.num_rows == 2
    frames = pyarrow.parquet.read_table(store / "frames.parquet")
    assert frames.num_rows == 2
    assert frames.column("margin_min").to_pylist() == table.column("margin").to_pylist()


@pytest.mark.heavy
def test_the_manifest_splits_the_time_by_stage(exported):
    store, _cache = exported
    manifest = json.loads((store / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["tool"] == "cavitas"
    assert manifest["tool_version"] == cavitas.__version__
    assert set(manifest["seconds"]) == {"listing", "searching", "writing", "total"}
    assert manifest["backend_resolved"] == "native"


# --- the record is reproducible ----------------------------------------------


@pytest.mark.heavy
def test_the_pose_rebuilds_the_placed_guest_from_what_the_record_says(exported):
    """rotation, body offsets and translation reproduce the coordinates.

    The test most likely to fail silently: an orientation convention recorded
    wrongly still produces a plausible-looking matrix.
    """
    store, _cache = exported
    structure = cavitas.load_structure(DATA / "Al_0co2_empty.cif").structure
    entry = next(entry for entry in read_jsonl(store / "poses.jsonl") if entry["id"].endswith("empty.cif"))
    analysis = cavitas.analyze_cavities(structure, guest="CO2", top_k=1, check_hydrogens=False)
    result = cavitas.insert_guest(
        structure, "CO2", cavity=analysis[0].label, cavity_analysis=analysis
    )

    pose = entry["attributes"][optimade.field("guest_poses")][0]
    rebuilt = np.asarray(pose["translation"]) + np.asarray(pose["guest_body_offsets"]) @ np.asarray(
        pose["rotation"]
    ).T
    placed = np.asarray([result.structure[index].coords for index in result.inserted_guest_indices])
    assert rebuilt == pytest.approx(placed, abs=1e-6)


@pytest.mark.heavy
def test_the_record_names_the_backend_that_actually_ran(exported):
    store, _cache = exported
    entry = read_jsonl(store / "poses.jsonl")[0]
    metadata = entry["attributes"]["property_metadata"][optimade.field("guest_poses")]
    # The cavity component is the search that runs (plan 021), whichever backend was asked for.
    assert metadata[optimade.field("backend_resolved")] == "component"
    assert metadata[optimade.field("tool_version")] == cavitas.__version__
    assert metadata[optimade.field("symprec")] == 0.01
    assert metadata[optimade.field("angle_symprec")] == 5.0
    assert metadata[optimade.field("translation_spacing")] == 0.1
    assert metadata[optimade.field("orientation_count")] == 1000


@pytest.mark.heavy
def test_the_flat_table_locates_the_cavity_and_not_only_the_guest(exported):
    """`centroid_fractional` is the guest's centroid. Comparing cavities across
    frames needs the cavity's own centre, so the flat table carries it."""
    store, _cache = exported
    rows = list(csv.DictReader((store / "guest_poses.csv").open()))
    entry = read_jsonl(store / "poses.jsonl")[0]
    pose = entry["attributes"][optimade.field("guest_poses")][0]
    assert pose["cavity_fractional"] == pytest.approx(
        [float(rows[0][f"cavity_fractional_{axis}"]) for axis in "xyz"])
    # Both are carried, the cavity's beside the guest's, though here they coincide: the large cavity's widest point is
    # the cell origin and the guest is placed centred on it.
    assert {f"cavity_fractional_{axis}" for axis in "xyz"} <= set(rows[0])
    assert {f"translation_{axis}" for axis in "xyz"} <= set(rows[0])


@pytest.mark.heavy
def test_a_label_is_scoped_to_its_settings_and_the_digest_says_so(tmp_path, plan):
    """Changing top_k renumbers the cavities, so the digest must change too."""
    wider = replace(plan, settings=replace(plan.settings, top_k=2))
    assert plan.identity().settings_sha256 != wider.identity().settings_sha256

    first = export(read_directory(DATA), plan=plan, directory=tmp_path / "a", cache=tmp_path / "c", workers=1)
    second = export(read_directory(DATA), plan=wider, directory=tmp_path / "b", cache=tmp_path / "c", workers=1)
    assert second.cached == 0, "a different search must not read the first one's records"
    assert first.poses == 2 and second.poses == 4


# --- identity and the cache ---------------------------------------------------


@pytest.mark.heavy
def test_identity_is_the_input_bytes_and_not_where_the_file_sits(tmp_path, plan):
    """The same structure in another directory must not be searched again."""
    content = (DATA / "Al_0co2_empty.cif").read_bytes()
    here = StructureBytes(locator="here/one.cif", content=content, format="cif")
    there = StructureBytes(locator="elsewhere/two.cif", content=content, format="cif")

    cold = export(sources=[here], plan=plan, directory=tmp_path / "a", cache=tmp_path / "c", workers=1)
    warm = export(sources=[there], plan=plan, directory=tmp_path / "b", cache=tmp_path / "c", workers=1)
    assert (cold.computed, cold.cached) == (1, 0)
    assert (warm.computed, warm.cached) == (0, 1)


@pytest.mark.heavy
def test_a_re_export_of_an_unchanged_corpus_does_no_geometry(tmp_path, plan):
    first = export(read_directory(DATA), plan=plan, directory=tmp_path / "a", cache=tmp_path / "c", workers=1)
    second = export(read_directory(DATA), plan=plan, directory=tmp_path / "b", cache=tmp_path / "c", workers=1)
    assert first.computed == 2 and second.computed == 0 and second.cached == 2
    assert (tmp_path / "a" / "poses.jsonl").read_bytes() == (tmp_path / "b" / "poses.jsonl").read_bytes()


def test_a_new_version_of_the_package_invalidates_every_entry(plan):
    """The code decides the tolerances, so an upgrade cannot serve old geometry."""
    import cavitas.cache as module

    identity = plan.identity()
    key = identity.key("deadbeef")
    was = module.__version__
    try:
        module.__version__ = "9.9.9"
        assert identity.key("deadbeef") != key
    finally:
        module.__version__ = was
    assert identity.key("deadbeef") == key


def test_a_guest_built_in_the_session_cannot_be_cached():
    from ase.build import molecule

    with pytest.raises(TypeError, match="no identity outside this process"):
        guest_digest(molecule("CO2"))


def test_the_cache_schema_is_part_of_the_key(plan):
    identity = plan.identity()
    before = identity.key("deadbeef")
    import cavitas.cache as module

    was = module.CACHE_SCHEMA
    try:
        module.CACHE_SCHEMA = CACHE_SCHEMA + 1
        assert identity.key("deadbeef") != before
    finally:
        module.CACHE_SCHEMA = was


def test_the_cache_returns_records_in_locator_order_whoever_filed_them(tmp_path):
    identity = SearchIdentity("s", "g2:CO2", "native", 0.89, 0.1, 1000)
    keys = {name: identity.key(name) for name in ("x", "y", "z", "w")}
    with RecordCache(tmp_path) as records:
        records.put(
            [
                (keys["z"], "c.cif", {"entry": {"id": "c"}, "skipped": ""}),
                (keys["x"], "a.cif", {"entry": {"id": "a"}, "skipped": ""}),
            ]
        )
        records.put([(keys["y"], "b.cif", {"entry": {"id": "b"}, "skipped": ""})])
        # A frame with no pose in it is filed too, and does not come back out
        # as a record: it is a finding about those bytes, which is what stops
        # a warm re-export searching every bare host again.
        records.put([(keys["w"], "d.cif", {"entry": None, "skipped": "no guest"})])
        assert [entry["id"] for entry in records.stream(keys.values())] == ["a", "b", "c"]
        assert records.get([keys["w"]])[keys["w"]] == {"entry": None, "skipped": "no guest"}


# --- many workers ------------------------------------------------------------


@pytest.mark.heavy
def test_many_workers_and_one_worker_write_the_same_bytes(tmp_path, plan):
    serial = export(
        read_directory(DATA), plan=plan, directory=tmp_path / "one", cache=tmp_path / "c1", workers=1
    )
    parallel = export(
        read_directory(DATA), plan=plan, directory=tmp_path / "many", cache=tmp_path / "c2", workers=2
    )
    assert serial.computed == parallel.computed == 2
    for name in ("poses.jsonl", "guest_poses.csv", "poses.csv"):
        assert (tmp_path / "one" / name).read_bytes() == (tmp_path / "many" / name).read_bytes()


# --- refusals name the fix ---------------------------------------------------


@pytest.mark.heavy
def test_an_unreadable_file_is_recorded_and_does_not_end_the_run(tmp_path, plan):
    corpus = tmp_path / "corpus"
    corpus.mkdir()
    (corpus / "good.cif").write_bytes((DATA / "Al_0co2_empty.cif").read_bytes())
    (corpus / "broken.cif").write_text("this is not a CIF", encoding="utf-8")
    report = export(
        read_directory(corpus), plan=plan, directory=tmp_path / "out", cache=tmp_path / "c", workers=1
    )
    assert report.failed == 1 and report.computed == 1
    assert "broken.cif" in report.errors
    assert report.structures == 1


def test_a_format_cavitas_does_not_read_is_refused_by_name():
    with pytest.raises(ValueError, match="rename it to one of"):
        structure_format("frames.traj")
    assert structure_format("POSCAR") == "poscar"
    assert structure_format("a.CIF") == "cif"


@pytest.mark.heavy
def test_an_insertion_with_no_provenance_will_not_become_a_record():
    structure = cavitas.load_structure(DATA / "Al_0co2_empty.cif").structure
    cavities = cavitas.find_cavities(structure, guest="CO2", top_k=1)
    result = cavitas.insert_guest(structure, "CO2", cavity=cavities[0].label, cavities=cavities)
    with pytest.raises(ValueError, match="analyze_cavities"):
        optimade.to_optimade(result, entry_id="x")


def test_an_unknown_configuration_setting_is_refused_with_the_valid_ones(tmp_path, monkeypatch):
    from cavitas import config

    named = tmp_path / "cavitas.json"
    named.write_text(json.dumps({"cach": "/tmp/x"}), encoding="utf-8")
    monkeypatch.setenv("CAVITAS_CONFIG", str(named))
    with pytest.raises(ValueError, match="cache, signoffs, structures"):
        config.settings()


# --- the loop that closes -----------------------------------------------------


@pytest.mark.heavy
def test_the_documents_view_is_the_same_records_one_file_each(exported, tmp_path):
    from cavitas.export.store import materialise_documents

    store, _cache = exported
    entries = read_jsonl(store / "poses.jsonl")
    written = materialise_documents(entries, tmp_path / "docs")
    assert sorted(path.name for path in written) == [
        "Al_0co2_empty.guest_pose.json",
        "Al_0co2_optimized.guest_pose.json",
    ]
    assert json.loads(written[0].read_text(encoding="utf-8")) == entries[0]


@pytest.mark.heavy
def test_the_parquet_loads_in_pandas_with_no_custom_parsing(exported):
    pandas = pytest.importorskip("pandas")

    store, _cache = exported
    frame = pandas.read_parquet(store / "guest_poses.parquet")
    tight = frame[frame.margin < 10.0]
    assert list(tight.columns) == list(optimade.POSE_ROW_COLUMNS)
    assert len(tight) == 2


# --- the two claims that need a corpus, not two files ------------------------


#: Eight structures past one cache commit block, so a run files its records in two blocks and a pool of four
#: takes eighteen chunks of four, several a worker. That is all the ordering claim needs.
CORPUS_SIZE = COMMIT_BLOCK + 8
POOL = 4


@pytest.fixture(scope="module")
def corpus(tmp_path_factory) -> list:
    """Structures with their own bytes each, from one reference cell.

    Perturbed rather than copied: identical bytes would be one cache entry and
    one worker's work, which would prove nothing about many of them arriving
    from a pool of processes in the right order.
    """
    import numpy as np

    from cavitas.export import StructureBytes

    from pymatgen.core import Structure

    reference = cavitas.load_structure(DATA / "Al_0co2_empty.cif").structure
    symbols = [site.specie.symbol for site in reference]
    fractional = np.asarray([site.frac_coords for site in reference])
    generator = np.random.default_rng(20260911)
    sources = []
    for index in range(CORPUS_SIZE):
        moved = Structure(
            reference.lattice,
            symbols,
            np.mod(fractional + generator.normal(0.0, 0.004, fractional.shape), 1.0),
        )
        sources.append(
            StructureBytes(
                locator=f"frame-{index:03d}.vasp",
                content=moved.to(fmt="poscar").encode("utf-8"),
                format="poscar",
            )
        )
    return sources


@pytest.mark.slow
def test_many_workers_over_a_corpus_equal_one_worker(corpus, tmp_path, plan):
    """Sorted output is what makes a parallel run byte-identical to a serial one.

    Two structures cannot show this: with one worker per structure nothing is
    ever out of order. The claim needs more chunks than workers and more
    records than one commit block, which ``CORPUS_SIZE`` and ``POOL`` give.
    The search is cut to fifty orientations on a 0.3 A grid because the claim
    is about the order of the records, not their quality; the same plan runs
    on both sides.

    Four workers rather than sixteen: where processes are spawned (Windows),
    each worker imports cavitas and pymatgen afresh, and sixteen of them on a
    laptop's cores cost more than the structures they share.
    """
    cheap = replace(plan, orientation_count=50, translation_spacing=0.3)
    serial = export(corpus, plan=cheap, directory=tmp_path / "one", cache=tmp_path / "c1", workers=1)
    parallel = export(
        corpus, plan=cheap, directory=tmp_path / "many", cache=tmp_path / "c2", workers=POOL
    )
    assert serial.structures == parallel.structures == CORPUS_SIZE
    assert serial.computed == parallel.computed == CORPUS_SIZE
    for name in ("poses.jsonl", "guest_poses.csv", "poses.csv"):
        assert (tmp_path / "one" / name).read_bytes() == (tmp_path / "many" / name).read_bytes(), name

    import pyarrow.parquet

    for name in ("guest_poses.parquet", "frames.parquet"):
        first = pyarrow.parquet.read_table(tmp_path / "one" / name)
        second = pyarrow.parquet.read_table(tmp_path / "many" / name)
        assert first.equals(second), name


@pytest.mark.slow
def test_the_loop_that_closes_export_filter_show(corpus, tmp_path, plan):
    """The end-to-end product test: export, filter with pandas, show the rows.

    Every step is somebody else's normal tool. Nothing in the middle is
    cavitas's own format, and nothing has to be reshaped: the parquet's columns
    are the values the strip reads.
    """
    pandas = pytest.importorskip("pandas")

    report = export(
        corpus[:40], plan=plan, directory=tmp_path / "store", cache=tmp_path / "cache", workers=4
    )
    frame = pandas.read_parquet(tmp_path / "store" / "guest_poses.parquet")
    assert len(frame) == report.poses

    cut = float(frame.margin.median())
    tight = frame[frame.margin < cut]
    assert 0 < len(tight) < len(frame), "the filter has to select some and not all"

    # The structures are named by locator, so the corpus they came from is
    # where they are read back from. That is what `structures=` is.
    written = tmp_path / "frames"
    written.mkdir()
    for source in corpus[:40]:
        (written / source.locator).write_bytes(source.content)

    shown = cavitas.show(
        tight, query=f"margin < {cut:.4f} A", of=len(frame), structures=written, mode="serve"
    )
    try:
        manifest = shown.selection
        assert [row["name"] for row in manifest["items"]] == sorted(
            tight.locator, key=lambda name: float(tight[tight.locator == name].margin.iloc[0])
        )
        # Those structures, with those margins, and nothing invented.
        for row in manifest["items"]:
            expected = float(tight[tight.locator == row["name"]].margin.iloc[0])
            assert row["values"]["margin"] == pytest.approx(expected, abs=1e-12)
        assert f"{len(tight)} of {len(frame):,} structures" in repr(shown)
    finally:
        shown.stop()


def test_a_new_cavity_engine_invalidates_every_entry(plan, monkeypatch):
    """A checkout between two releases answers differently under the same package version."""
    identity = plan.identity()
    before = identity.key("deadbeef")
    monkeypatch.setattr("cavitas.cavity.engine.map.VERSION", 0)
    assert identity.key("deadbeef") != before
