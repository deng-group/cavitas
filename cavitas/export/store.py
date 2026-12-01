"""Where an export lands: one file per shape, not one file per structure.

Plan 23a specifies a JSON document per structure, and ``optimade-maker``
consumes a directory of them. At ten thousand structures that costs two to ten
milliseconds per file to create over a network filesystem -- a minute of pure
bookkeeping, and worse to read back -- so the *store* is a handful of whole-set
files and the per-structure documents are a view materialised on request. The
document shape plan 23a fixes is unchanged; only the layout is.

Five files, each answering a different question:

``poses.jsonl``
    Every record in full, one OPTIMADE entry per line, sorted by id. The
    faithful form, and what ``optimade-maker`` itself consumes. Sorted so that
    a hundred and twenty-eight workers' results merge byte-identically with a
    serial run's.
``guest_poses.parquet`` / ``guest_poses.csv``
    One flat row per guest. This is what an agent filters and hands back to
    ``cavitas.show``, and what a spreadsheet reads.
``frames.parquet``
    One row per structure: the Tier-2 scalars, columnar.
``poses.csv``
    The Tier-2 scalars again as ``locator,name,value`` behind a ``#`` header.
    Plan 23a fixes this file's name and shape because a ledger ingests it.
``manifest.json``
    What ran: the tool and its version, the settings digest, the resolved
    backend, the counts, and the split timings. A speedup with no split
    timings explains nothing.
``README.md``
    What the other six are, for whoever finds the directory without the
    conversation that produced it. Written from the manifest rather than
    typed, so it cannot describe a run that did not happen.
"""

from __future__ import annotations

import csv
import json
from dataclasses import asdict, dataclass, field as dataclass_field
from pathlib import Path
from typing import Any, Iterable, Mapping, Sequence

from .. import __version__
from ..optimade import (
    FRAME_FIELDS,
    LABEL_COLUMNS,
    POSE_ROW_COLUMNS,
    field,
    flat_pose_rows,
    label_header_lines,
    label_rows,
)

#: Rows per parquet row group. Big enough that the file is not a thousand tiny
#: groups, small enough that memory does not follow corpus size.
_BLOCK = 4096

#: The flat per-guest columns, and the parquet type of each. Stated rather than
#: inferred: ``site_name`` is null in every row cavitas writes, and an inferred
#: schema would make the column untyped and a later non-null value unwritable.
POSE_COLUMNS: dict[str, str] = {
    "locator": "string",
    "structure_fingerprint": "string",
    "guest_index": "int32",
    "guest_formula": "string",
    "cavity_label": "string",
    "cavity_free_radius": "float64",
    "cavity_nearest_site_index": "int32",
    "margin": "float64",
    "closest_contact_distance": "float64",
    "closest_contact_guest_element": "string",
    "closest_contact_framework_element": "string",
    "insertable": "int8",
    "tilt_tolerance": "int32",
    "translation_x": "float64",
    "translation_y": "float64",
    "translation_z": "float64",
    "euler_x": "float64",
    "euler_y": "float64",
    "euler_z": "float64",
    "shift_x": "float64",
    "shift_y": "float64",
    "shift_z": "float64",
    "axis_x": "float64",
    "axis_y": "float64",
    "axis_z": "float64",
    "cavity_fractional_x": "float64",
    "cavity_fractional_y": "float64",
    "cavity_fractional_z": "float64",
    "site_name": "string",
    "pose_kind": "string",
}

# The flat row's order lives in one place, next to the code that fills it.
assert tuple(POSE_COLUMNS) == POSE_ROW_COLUMNS

#: The Tier-2 columns, with ``locator`` in front.
FRAME_COLUMNS: dict[str, str] = {
    "locator": "string",
    "structure_fingerprint": "string",
    "guest_count": "int32",
    "guest_formula": "string",
    "margin_min": "float64",
    "contact_min": "float64",
    "tilt_tolerance_min": "int32",
    "insertable_all": "int8",
    "cavity_count": "int32",
    "free_radius_max": "float64",
    "poses_sha256": "string",
    "settings_sha256": "string",
}


@dataclass(slots=True)
class ExportReport:
    """What the export did, written beside what it produced."""

    structures: int = 0
    poses: int = 0
    cached: int = 0
    computed: int = 0
    failed: int = 0
    workers: int = 1
    backend_resolved: str = ""
    settings_sha256: str = ""
    seconds: dict[str, float] = dataclass_field(default_factory=dict)
    """Wall-clock seconds by stage, so a speedup says which stage it came from."""

    errors: dict[str, str] = dataclass_field(default_factory=dict)
    """Locator to error text, for every structure that could not be read."""

    skipped: dict[str, str] = dataclass_field(default_factory=dict)
    """Locator to reason, for every structure that produced no pose record.

    A framework with no cavity big enough for the guest is not a failure and
    is not a record either: a cavity record with no guest in it belongs to a
    different question, and a frame that turns out to hold no guest at all has
    no pose to measure. Counted here so that the corpus total still adds up.
    """

    files: list[str] = dataclass_field(default_factory=list)


def write(entries: Iterable[Mapping[str, Any]], directory: str | Path, report: ExportReport) -> ExportReport:
    """Write every file of the store from one pass over ``entries``.

    ``entries`` is consumed once, in the order given, and must already be
    sorted: the caller's sort is what makes a hundred-and-twenty-eight-worker
    run byte-identical to a serial one, and re-sorting here would mean holding
    a corpus in memory to do it.
    """
    root = Path(directory)
    root.mkdir(parents=True, exist_ok=True)
    with _OpenStore(root) as open_store:
        for entry in entries:
            open_store.add(entry)
        report.structures = open_store.structures
        report.poses = open_store.poses
        report.files = sorted(path.name for path in open_store.files) + ["manifest.json"]
    return report


def write_manifest(directory: str | Path, report: ExportReport) -> Path:
    """The last word on a run, written once its own timings are known."""
    payload = {"tool": "cavitas", "tool_version": __version__} | asdict(report)
    destination = Path(directory) / "manifest.json"
    written = _write_text(destination, json.dumps(payload, indent=1, sort_keys=True) + "\n")
    _write_text(Path(directory) / "README.md", _readme(report))
    return written


def _readme(report: ExportReport) -> str:
    """What this directory holds, for whoever finds it without the conversation.

    Generated from the report rather than typed, so it describes the run that
    happened. A store that has to be explained in a message somewhere else is a
    store that arrives at somebody undocumented.
    """
    prefix = field("").strip("_")
    return f"""# Guest-pose records from cavitas {__version__}

{report.structures} structures, {report.poses} guest poses.
{report.failed} could not be read and {len(report.skipped)} held no pose to report.
Cavity search backend: `{report.backend_resolved}`. Settings digest:
`{report.settings_sha256}`.

Geometry only. Every number here is a distance, an angle or a count -- there is
no force field, no energy and no machine-learned potential anywhere in it.

| File | What it is |
| --- | --- |
| `poses.jsonl` | Every record in full, one OPTIMADE entry per line, sorted by locator. The faithful form, and what `optimade-maker` consumes |
| `guest_poses.parquet` | One flat row per guest. **The file to filter** |
| `guest_poses.csv` | The same rows as text |
| `frames.parquet` | One row per structure: the frame scalars, typed |
| `poses.csv` | The frame scalars as `locator,name,value` behind a `#` header, for a ledger that ingests them |
| `manifest.json` | What ran, with the time split by stage |

## Reading it

```python
import pandas

poses = pandas.read_parquet("guest_poses.parquet")   # one row per guest
frames = pandas.read_parquet("frames.parquet")       # one row per structure
tight = poses[poses.margin < 0.2]
```

```python
import cavitas

cavitas.show(tight, query="margin < 0.2 A", structures="<the directory this was exported from>")
```

## Handing the frame scalars to a ledger

`poses.csv` is keyed on the locator each structure was exported under and
carries its derivation in `#` comments, which is what a store that keeps values
it did not compute needs in order to say where they came from. Its property
names are OPTIMADE, prefixed `{prefix}`:

{_names_table()}

A `#` header line is not optional to some readers and is not decoration to any:
it names the tool, its version, the settings digest and the resolved backend
for the whole file. Do not strip it.

## What a number means

`margin` is the separation of the tightest atom pair less that pair's collision
diameter, so it is negative when the pose collides and it is the quantity that
decides `insertable`. `closest_contact_distance` is the **raw** interatomic
distance and is a different number. `closest_contact_elements` holds element
symbols only -- the atom indices are not recoverable.

`cavity_fractional_x/y/z` is the **cavity's** own centre.
`centroid_fractional` in `poses.jsonl` is the **guest's** centroid, which for a
measured pose is wherever the molecule actually sits; the two are different
points and only the first locates a cavity.

A `cavity_label` is scoped to one structure at one set of settings. It is not a
global identifier and it renumbers when either changes: its letter is the
symmetry family the search put the cavity in, so where the framework is read as
P1 -- a thermally perturbed frame, at a tight enough `label_symprec` -- every
cavity is its own family and the letter ranks them by size instead. Compare
cavities across frames through `cavity_fractional_x/y/z`, and check what the
tolerance is doing to your own material with `cavitas tolerance`.
"""


def _names_table() -> str:
    """The frame scalars, named on both sides of the hand-off."""
    lines = ["| Property | Meaning |", "| --- | --- |"]
    meanings = {
        "guest_count": "How many guests the frame holds",
        "guest_formula": "Their combined formula, in Hill order",
        "margin_min": "The tightest guest's margin, in angstroms. Negative means it collides",
        "contact_min": "The closest raw guest-to-framework distance, in angstroms",
        "tilt_tolerance_min": "How far the tightest guest tilts before colliding, in degrees",
        "insertable_all": "1 when every guest reported fits",
        "cavity_count": "How many cavities the search reported",
        "free_radius_max": "The widest of them, in angstroms",
        "poses_sha256": "The digest of the per-guest records these summarise",
        "settings_sha256": "The digest of the search settings that produced them",
    }
    for name in FRAME_FIELDS:
        lines.append(f"| `{field(name)}` | {meanings.get(name, name)} |")
    return "\n".join(lines)


class _OpenStore:
    """The five output files, written a record at a time.

    A corpus-sized export holds tens of thousands of records at twenty
    kilobytes each, so nothing here keeps more than one block of rows: the two
    line-based files are appended to, and parquet takes a row group every
    ``_BLOCK`` records.
    """

    def __init__(self, root: Path):
        self.root = root
        self.structures = 0
        self.poses = 0
        self._pose_block: list[dict[str, Any]] = []
        self._frame_block: list[dict[str, Any]] = []
        self._first: Mapping[str, Any] | None = None

    def __enter__(self) -> "_OpenStore":
        try:
            import pyarrow.parquet
        except ImportError as error:
            raise ImportError("cavitas export writes its tables as parquet, which needs pyarrow: pip install 'cavitas[export]'") from error

        self._jsonl = (self.root / "poses.jsonl").open("w", encoding="utf-8", newline="\n")
        self._guest_csv = (self.root / "guest_poses.csv").open("w", encoding="utf-8", newline="")
        self._guest_writer = csv.DictWriter(self._guest_csv, fieldnames=POSE_ROW_COLUMNS, lineterminator="\n")
        self._guest_writer.writeheader()
        self._writers = {
            name: pyarrow.parquet.ParquetWriter(self.root / name, _schema(columns), compression="zstd")
            for name, columns in (("guest_poses.parquet", POSE_COLUMNS), ("frames.parquet", FRAME_COLUMNS))
        }
        self._label_csv = (self.root / "poses.csv").open("w", encoding="utf-8", newline="")
        self._label_writer = csv.writer(self._label_csv, lineterminator="\n")
        return self

    def add(self, entry: Mapping[str, Any]) -> None:
        if self._first is None:
            self._first = entry
            for line in label_header_lines(entry):
                self._label_csv.write(f"# {line}\n")
            self._label_csv.write(f"# {','.join(LABEL_COLUMNS)}\n")
        self.structures += 1
        self._label_writer.writerows(label_rows(entry))
        self._jsonl.write(json.dumps(entry, sort_keys=True, separators=(",", ":")) + "\n")
        poses = flat_pose_rows([entry])
        self.poses += len(poses)
        self._guest_writer.writerows(poses)
        self._pose_block.extend(poses)
        self._frame_block.extend(frame_rows([entry]))
        if len(self._pose_block) >= _BLOCK or len(self._frame_block) >= _BLOCK:
            self._flush()

    def _flush(self) -> None:
        for name, columns, block in (
            ("guest_poses.parquet", POSE_COLUMNS, self._pose_block),
            ("frames.parquet", FRAME_COLUMNS, self._frame_block),
        ):
            if block:
                self._writers[name].write_table(_table(block, columns))
                block.clear()

    def __exit__(self, *_exception: object) -> None:
        self._flush()
        for writer in self._writers.values():
            writer.close()
        self._jsonl.close()
        self._guest_csv.close()
        if self._first is None:
            for line in label_header_lines(None):
                self._label_csv.write(f"# {line}\n")
            self._label_csv.write(f"# {','.join(LABEL_COLUMNS)}\n")
        self._label_csv.close()

    @property
    def files(self) -> list[Path]:
        return [
            self.root / name
            for name in ("poses.jsonl", "guest_poses.csv", "poses.csv", "guest_poses.parquet", "frames.parquet")
        ]


def _schema(columns: Mapping[str, str]) -> Any:
    import pyarrow

    return pyarrow.schema([(column, _arrow(kind)) for column, kind in columns.items()])


def _table(rows: Sequence[Mapping[str, Any]], columns: Mapping[str, str]) -> Any:
    import pyarrow

    return pyarrow.Table.from_pylist(
        [{key: row.get(key) for key in columns} for row in rows], schema=_schema(columns)
    )


def read_jsonl(path: str | Path) -> list[dict[str, Any]]:
    """Every record in a ``poses.jsonl``, in the order written."""
    with Path(path).open("r", encoding="utf-8") as handle:
        return [json.loads(line) for line in handle if line.strip()]


def materialise_documents(entries: Iterable[Mapping[str, Any]], directory: str | Path) -> list[Path]:
    """One ``<stem>.guest_pose.json`` per structure, for ``optimade-maker``.

    A view, asked for when a directory of documents is what the consumer
    wants. It is not how the export stores its work, for the reason in this
    module's docstring.
    """
    root = Path(directory)
    root.mkdir(parents=True, exist_ok=True)
    written = []
    for entry in entries:
        stem = Path(entry["id"]).stem or "structure"
        destination = root / f"{stem}.guest_pose.json"
        destination.write_text(json.dumps(entry, indent=1, sort_keys=True) + "\n", encoding="utf-8")
        written.append(destination)
    return written


def frame_rows(entries: Iterable[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """One Tier-2 row per structure."""
    rows = []
    for entry in entries:
        attributes = entry["attributes"]
        row: dict[str, Any] = {"locator": entry["id"]}
        row["structure_fingerprint"] = attributes.get(field("source_structure_fingerprint"), "")
        for name in FRAME_COLUMNS:
            if name in ("locator", "structure_fingerprint"):
                continue
            row[name] = attributes.get(field(name))
        rows.append(row)
    return rows


def _arrow(kind: str) -> Any:
    import pyarrow

    return getattr(pyarrow, kind)()


def _write_text(destination: Path, text: str) -> Path:
    destination.write_text(text, encoding="utf-8", newline="\n")
    return destination
