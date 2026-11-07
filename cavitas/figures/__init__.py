"""Four plates saying what a pose store holds, and one JSON document behind them.

An export writes tens of thousands of guest poses and says nothing about them. What
the distribution *is* -- where the median guest sits relative to the wall, which
element limits the contact, whether the widest cavities are the ones that get filled
-- took a script per question, and a script that lives in somebody's session is not
in the product, so the next store arrives as undescribed as the last one did.

Four plates answer it for any store: what the poses are made of, how they fall across
loadings, how far each group reaches across the structures, and how the three
distances are spread.

**Nothing here writes a claim.** Each plate reports the rules it applied and the
totals it counted, and ``describe.json`` carries the store's own
``settings_sha256`` -- which is how a reader proves the figures describe the search
that produced the records. What the numbers *show* is the reader's finding about
their own data, and a package that wrote that sentence would be writing somebody's
methods section for them.
"""

from __future__ import annotations

import csv
import dataclasses
import datetime
import json
import sys
import time
from pathlib import Path

from . import store, style
from .plates import (clearance, composition, counts, fit, loading, orientation,
                     sizes, tolerance)
from .presentation import Presentation

__all__ = ["Description", "Presentation", "Scanned", "default", "describe",
           "draw_tolerances"]

#: In drawing order, which is also the order they answer questions in: what the
#: poses are, how many of them a structure holds and how many cavities it was found
#: to have, how wide those cavities are, how the mix changes with loading, how tight
#: every pose is, how often one fits, and which way the guests point.
PLATES = (composition, counts, sizes, loading, clearance, fit, orientation)
#: The one plate that is not drawn over a store. It describes a *setting* rather
#: than a corpus -- what the symmetry tolerance does to the labels -- so its numbers
#: come from :func:`cavitas.scan_tolerances` over structures, and it has its own
#: entry point.
SCANS = (tolerance,)
#: What the plates need and the rest of the package does not. ``scipy`` is already
#: required, so it is not in the extra and not named here.
NEEDS = ("matplotlib",)


def missing() -> list:
    """Which of the plotting dependencies are absent, in the order they are named."""
    absent = []
    for package in NEEDS:
        try:
            __import__(package)
        except ImportError:
            absent.append(package)
    return absent


def refuse_uninstalled() -> None:
    """Describing with no plotting stack, named up front rather than partly done.

    Up front and not per plate: a description that wrote a JSON document and no
    figures would be a description of something nobody can look at, reported as a
    success.
    """
    absent = missing()
    if not absent:
        return
    raise ValueError(
        f"drawing these plates needs {', '.join(absent)}, which cavitas does not "
        f"require: the geometry and the export work without it. Install it with "
        f"'pip install \"cavitas[figures]\"'"
    )


def default(by=()) -> Presentation:
    """A presentation carrying every key these plates read, at its built-in value.

    Fully populated on purpose. An empty ``titles`` tells a reader nothing about
    which keys exist; a file holding every key at the value it already has tells them
    everything, and it is the only documentation of the knobs that cannot go stale.

    One file for both entry points, so an operator who has styled their store's
    plates does not need a second file to style the tolerance scan.
    """
    filled: dict = {"titles": {}, "units": {}, "sizes": {}, "points": {}}
    for plate in PLATES + SCANS:
        for name, entries in plate.keys(list(by)).items():
            filled[name].update(entries)
    return Presentation(name="default", **filled)


def refuse_unknown_keys(presentation: Presentation, by) -> None:
    """A key inside ``titles``, ``units``, ``sizes`` or ``points`` no plate reads.

    Refused rather than ignored: a misspelled key is a title that silently never
    appears, and the file is the only record of what was applied. Checked here and
    not in ``Presentation.load``, because the file reader knows nothing about plates
    and must not -- a palette that imported the plotting would be a cycle.
    """
    known = default(by).asdict()
    names = ("titles", "units", "sizes", "points")
    unknown = sorted(f"{name}.{key}" for name in names
                     for key in getattr(presentation, name)
                     if key not in known[name])
    if not unknown:
        return
    raise ValueError(
        f"the presentation sets {', '.join(unknown)}, and no plate reads those keys, "
        f"so they would be accepted and have no effect. Write the built-in one out "
        f"with 'cavitas describe STORE --write-presentation look.json' and edit that"
    )


@dataclasses.dataclass(frozen=True)
class Description:
    """What was drawn, where, and from which search.

    The return value is the message. Whoever calls this may not be able to open a
    PDF -- it is usually a compute node over SSH -- so the ``repr`` is the sentence
    to pass on, and it cannot be paraphrased wrong because there is nothing to
    paraphrase.
    """

    directory: str
    document: str
    by: tuple
    poses: int
    structures: int
    settings_sha256: str
    presentation_version: str
    report: dict

    @property
    def files(self) -> list:
        """Every file written, in the order the plates were drawn."""
        written = []
        for entry in self.report["plates"].values():
            for paths in entry["figures"].values():
                written += paths
            written.append(entry["table"])
        return written + [self.report["readme"], self.document]

    def asdict(self) -> dict:
        return self.report

    def __repr__(self) -> str:
        return (f"Description({len(self.report['plates'])} plates, "
                f"{len(self.files)} files, {self.poses:,} poses in "
                f"{self.structures:,} structures, by {', '.join(self.by)}, "
                f"settings {self.settings_sha256[:12]}, {self.directory})")


@dataclasses.dataclass(frozen=True)
class Scanned:
    """What a tolerance scan found, and where the plate went.

    The return value is the message here too: the numbers somebody needs out of a
    scan are how many of their structures the shipped default labels the way the
    loosest reading does, and where the rest settle.
    """

    directory: str
    document: str
    structures: int
    tolerances: tuple
    shipped_default: float
    agreement: float
    settles: dict
    report: dict

    @property
    def files(self) -> list:
        written = []
        for entry in self.report["plates"].values():
            for paths in entry["figures"].values():
                written += paths
            written.append(entry["table"])
        return written + [self.document]

    def asdict(self) -> dict:
        return self.report

    def __repr__(self) -> str:
        edges = sorted(set(self.settles.values()))
        return (f"Scanned({self.structures:,} structures over "
                f"{len(self.tolerances)} tolerances, "
                f"{self.agreement:.0f}% labelled as the loosest reading does at the "
                f"shipped {self.shipped_default:g}, settling at "
                f"{', '.join(f'{edge:g}' for edge in edges)}, {self.directory})")


def draw_tolerances(rows, out, presentation=None, progress=None) -> Scanned:
    """The tolerance plate over the rows :func:`cavitas.scan_tolerances` returned.

    Separate from :func:`describe` because the two answer different questions from
    different inputs: that one describes a corpus of records, this one describes what
    a *setting* does to a corpus of structures. Sharing one entry point would mean
    one of the two dispatching on what it was handed.
    """
    import dataclasses as fields

    from ..cavity.analysis import CavitySearchSettings
    from ..cavity.scan import stable_from

    refuse_uninstalled()
    presentation = presentation or Presentation(name="default")
    refuse_unknown_keys(presentation, ())
    rows = list(rows)
    if not rows:
        raise ValueError(
            "there is nothing to draw: the scan produced no rows, which means no "
            "structure was read. Point it at a directory holding the structures to "
            "scan, and name the pattern if they are not *.cif"
        )
    plain = [fields.asdict(row) if fields.is_dataclass(row) else dict(row)
             for row in rows]
    settles = stable_from(rows) if fields.is_dataclass(rows[0]) else {}
    data = {
        "rows": plain,
        "tolerances": sorted({float(row["symprec"]) for row in plain}),
        "structures": len({row["locator"] for row in plain}),
        "settles": settles,
        "default": CavitySearchSettings().label_symprec,
    }
    directory = Path(out)
    directory.mkdir(parents=True, exist_ok=True)
    if progress is None:
        progress = sys.stderr.isatty()
    report = {
        "described": datetime.datetime.now(datetime.timezone.utc).isoformat(
            timespec="seconds"),
        "structures": data["structures"], "tolerances": data["tolerances"],
        "shipped_default": data["default"],
        "settles": {locator: edge for locator, edge in sorted(settles.items())},
        "presentation": presentation.asdict(),
        "presentation_version": presentation.version,
        "plates": {},
    }
    with _Bar(progress, len(SCANS), "tolerance") as tick:
        for plate in SCANS:
            built = plate.build(data, presentation)
            report["plates"][plate.NAME] = _write(directory, plate, built)
            tick(f"{plate.NAME}: {len(built['plates'])} figures")
    document = directory / "tolerance.json"
    document.write_text(json.dumps(report, indent=2, default=str) + "\n", encoding="utf-8")
    totals = report["plates"][tolerance.NAME]["totals"]
    return Scanned(
        directory=str(directory), document=str(document),
        structures=data["structures"], tolerances=tuple(data["tolerances"]),
        shipped_default=data["default"],
        agreement=totals["agreement_at_the_default"], settles=settles,
        report=report)


def describe(source, out, by=(), presentation=None, progress=None) -> Description:
    """Draw the plates over one export store and write the document beside them.

    ``source`` is a directory ``cavitas export -o`` wrote; ``out`` is where the
    figures go. ``by`` names one or two grouping columns and, given none, the store
    decides -- it wrote those columns and knows how many values each holds.

    ``progress`` shows a bar on stderr, defaulting to on where stderr is a terminal.
    Not decoration: reading the tables is fast and rendering is not -- four
    composites and their standalone panels are two dozen files at 600 dpi -- so an
    operator watching a silent command has no way to tell it from a hung one.
    """
    refuse_uninstalled()
    presentation = presentation or Presentation(name="default")
    started = time.perf_counter()
    data = store.read(source, by)
    refuse_unknown_keys(presentation, data["by"])
    if progress is None:
        progress = sys.stderr.isatty()
    directory = Path(out)
    directory.mkdir(parents=True, exist_ok=True)
    with _Bar(progress, len(PLATES), "describe") as tick:
        return _draw(data, presentation, directory, tick,
                     round(time.perf_counter() - started, 3))


class _Bar:
    """A tqdm bar, or nothing at all, behind one call.

    A caller that has to branch on whether there is a bar is a caller that eventually
    forgets to close it.
    """

    def __init__(self, on: bool, total: int, label: str):
        self.bar = None
        if on:
            from tqdm import tqdm

            self.bar = tqdm(total=total, desc=label, unit="plate", leave=False,
                            file=sys.stderr)

    def __enter__(self):
        def tick(said: str = "") -> None:
            if self.bar is not None:
                if said:
                    self.bar.set_postfix_str(said, refresh=False)
                self.bar.update(1)

        return tick

    def __exit__(self, *_exception: object) -> None:
        if self.bar is not None:
            self.bar.close()


def _draw(data: dict, presentation, directory: Path, tick,
          reading: float) -> Description:
    """The plates over one already-read store, and the document beside them.

    The time is split by stage the way the export's own manifest is: reading the
    tables and drawing each plate are different costs, and a run that says only its
    total explains nothing about which of them somebody is waiting for.
    """
    report = {
        "described": datetime.datetime.now(datetime.timezone.utc).isoformat(
            timespec="seconds"),
        "store": data["directory"],
        "search": data["manifest"],
        "records": data["records"],
        # The digest the records themselves carry, because that is what identifies
        # the geometry in this store's rows. A store can hold two: the manifest is
        # stamped before the export resolves `backend="auto"` to a named engine and
        # the records after, so both are written out and neither is chosen for the
        # reader.
        "settings_sha256": data["records"]["settings_sha256"]
        or data["manifest"]["settings_sha256"],
        "manifest_settings_sha256": data["manifest"]["settings_sha256"],
        "settings_digests_agree": (data["records"]["settings_sha256"]
                                   == data["manifest"]["settings_sha256"]),
        "by": list(data["by"]),
        "grouping_caveats": data["caveats"],
        "poses": data["poses"], "structures": data["structures"],
        "cavities_reported": data["cavities"],
        "presentation": presentation.asdict(),
        "presentation_version": presentation.version,
        "seconds": {"reading": reading},
        "plates": {},
    }
    for plate in PLATES:
        started = time.perf_counter()
        built = plate.build(data, presentation)
        report["plates"][plate.NAME] = _write(directory, plate, built)
        report["seconds"][plate.NAME] = round(time.perf_counter() - started, 3)
        tick(f"{plate.NAME}: {len(built['plates'])} figures")
    report["seconds"]["total"] = round(
        reading + sum(value for name, value in report["seconds"].items()
                      if name != "reading"), 3)
    report["readme"] = str(_readme(directory, report))
    document = directory / "describe.json"
    document.write_text(json.dumps(report, indent=2, default=str) + "\n", encoding="utf-8")
    return Description(
        directory=str(directory), document=str(document), by=tuple(data["by"]),
        poses=data["poses"], structures=data["structures"],
        settings_sha256=report["settings_sha256"],
        presentation_version=presentation.version, report=report)


def _write(directory: Path, plate, built: dict) -> dict:
    """One plate's figures, its table, and what it asserts -- minus the figures."""
    figures = {name: style.save(fig, directory / name)
               for name, fig in built["plates"].items()}
    table = directory / f"{plate.NAME}.csv"
    with table.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(plate.COLUMNS))
        writer.writeheader()
        writer.writerows(built["rows"])
    return {"figures": figures, "table": str(table), "rows": len(built["rows"]),
            "totals": built["totals"], "rules": built["rules"],
            "omitted_labels": built["omitted_labels"],
            **({"omitted": built["omitted"]} if "omitted" in built else {}),
            "keys": sorted(key for entries in built["keys"].values()
                           for key in entries)}


def _readme(directory: Path, report: dict) -> Path:
    """What this directory holds, for whoever finds it without the conversation.

    Written from the report rather than typed, the way the export's own README is, so
    it cannot describe a run that did not happen.
    """
    lines = [f"# What this store holds, in figures",
             "",
             f"{report['poses']:,} guest poses over {report['structures']:,} "
             f"structures, grouped by {', '.join(report['by'])}.",
             f"Drawn {report['described']} from `{report['store']}`, which was "
             f"searched by cavitas {report['search']['tool_version']} at settings "
             f"`{report['settings_sha256']}`",
             f"on the `{report['search']['backend_resolved']}` backend.",
             "",
             *([] if report["settings_digests_agree"] else [
                 f"That digest is the one the records carry. This store's "
                 f"`manifest.json` states "
                 f"`{report['manifest_settings_sha256']}` instead, which is the "
                 f"same search stamped before its backend was resolved; both are in "
                 f"`describe.json`.", ""]),
             "Every number on a plate is in the CSV beside it, and every rule each "
             "plate applied is in `describe.json`.",
             *[f"**{field}**: {said}" for field, said
               in report["grouping_caveats"].items()],
             "Geometry only: there is no energy anywhere in a pose store, so there "
             "is no energy plate. `poses.csv` beside the records is shaped for a "
             "ledger to ingest, and an energy distribution belongs to whichever "
             "ledger holds the calculations.",
             "No plate carries a conclusion: what the distributions show is a "
             "finding about this corpus, not about cavitas.",
             "",
             "| Plate | Table | What it draws |",
             "| --- | --- | --- |"]
    said = {"composition": "the poses by group, as one ring per grouping",
            "counts": "guests per structure, and cavities per structure",
            "sizes": "the cavity each guest sits in, and the widest per structure",
            "loading": "the groups against how many guests their structure holds",
            "clearance": "margin and closest contact, as densities over quantile "
                         "strips",
            "fit": "each group's share of the poses against its share of the "
                   "structures, how often one clears the wall, and the room left "
                   "over where it does",
            "orientation": "the guest axis as two folded angles of its own cell's "
                           "frame"}
    for name, entry in report["plates"].items():
        lines.append(f"| `{name}.pdf` | `{Path(entry['table']).name}` | "
                     f"{said.get(name, '')} |")
    lines += ["",
              "Each composite's panels are also written on their own, at the sizes "
              "a single panel is measured for.",
              "",
              "## Changing how it looks",
              "",
              "```bash",
              "cavitas describe STORE -o DIR --write-presentation look.json",
              "# edit look.json: titles, units, colours, heights, type sizes",
              "cavitas describe STORE -o DIR --presentation look.json",
              "```",
              "",
              f"The appearance of these files is `{report['presentation_version']}`. "
              "A presentation changes no number in any table: it is a separate file "
              "from the search settings on purpose, so renaming a legend entry "
              "cannot look like a different search.",
              ""]
    path = directory / "README.md"
    path.write_text("\n".join(lines), encoding="utf-8")
    return path
