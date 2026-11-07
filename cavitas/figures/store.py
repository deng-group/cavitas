"""The one read: an export store's two tables, its manifest, and the grouping.

Reads ``guest_poses.csv`` and ``poses.csv`` rather than the parquet beside them, so a
store can be described where ``pyarrow`` is not installed. Both are written by the
same writer from the same records, which is what keeps their numbers the same.

**Which column indexes a group is a decision, not a refusal.** Cavitas wrote every
column in that file and knows how many distinct values each holds, so asking the
operator to name one would be making them do work the machine can do: given no
``--by``, the first column in :data:`GROUPINGS` holding between two and six values is
used and named in ``describe.json``. What is refused is a column that cannot be drawn
-- one this package did not write, or one holding more values than the palette has
shades -- and the refusal names the columns that would work.

**A store whose manifest disagrees with its own tables is refused, not described.**
A figure drawn from half a file is a figure that looks finished.
"""

from __future__ import annotations

import csv
import json
from pathlib import Path

import numpy as np

from .presentation import STEPS, refuse_too_many

#: The flat per-guest table and the frame scalars, as the export names them.
POSES = "guest_poses.csv"
FRAMES = "poses.csv"
MANIFEST = "manifest.json"

#: The columns a plate can group by, in the order the default prefers them: what the
#: pose touches first, because that is what varies most between poses, then the guest
#: and the verdict. ``cavity_label`` comes last of the real columns deliberately --
#: see :data:`CAVEATS` -- because it is the one grouping here that means something
#: different in each structure, so it is a poor thing to choose for somebody.
GROUPINGS = ("closest_contact_framework_element", "closest_contact_guest_element",
             "guest_formula", "insertable", "pose_kind", "cavity_label",
             "site_name")

#: The per-pose quantities read straight out of a column, and the column each comes
#: from. The first three are distances in ångströms and the fourth is in degrees.
QUANTITIES = {"margin": "margin", "contact": "closest_contact_distance",
              "radius": "cavity_free_radius", "tilt": "tilt_tolerance"}
#: The two orientation angles, derived from the axis unit vector the record carries
#: "for plotting" in the cell's own Cartesian frame. Both are folded, because the
#: principal axis of a linear molecule has no head and no tail: the polar angle to
#: the third axis runs 0 to 90 degrees and the azimuth 0 to 180.
ANGLES = ("polar", "azimuth")
#: The per-structure quantities, from the frame scalars.
PER_STRUCTURE = ("guest_count", "cavity_count", "free_radius_max", "margin_min",
                 "contact_min")

#: What a grouping column does not mean, where that is a fact about the export
#: rather than about somebody's data. Written into the document beside the grouping
#: it belongs to: a plate whose groups are not comparable across structures is worth
#: drawing and is not worth reading as though they were.
CAVEATS = {
    "cavity_label": "a cavity label is scoped to one structure at one set of "
                    "settings: it is not a global identifier and it renumbers when "
                    "either changes. Its letter is the symmetry family the search "
                    "put the cavity in, so where a framework is symmetric the "
                    "letters are its orbits -- but a framework the search reads as "
                    "P1 has one cavity per family, and the letter is then the "
                    "cavity's rank by free radius and nothing more. Comparing this "
                    "grouping across structures assumes their labellings agree, "
                    "which the export does not promise and a thermally distorted "
                    "frame does not deliver",
    "site_name": "a site name is the operator's own word for a site and cavitas "
                 "writes none, so this groups whatever a later tool wrote there",
}

#: What this package's own 0/1 column means, so a plate does not print a bare digit
#: for a word cavitas already has. Only for a column cavitas itself defines; a value
#: somebody else wrote is printed as they wrote it.
WORDS = {"insertable": {"0": "collides", "1": "fits"}}

#: What each column is called on a plate. A figure is read by a person, and
#: ``closest_contact_framework_element`` is a key in a table rather than a thing
#: anybody says; the CSV and ``describe.json`` keep the key, because those are read
#: by a machine and a renamed column breaks a script. Cavitas wrote these columns, so
#: it is the right place to know what they are called -- and a presentation can still
#: title any panel whatever the operator's own field is called.
NAMES = {
    "closest_contact_framework_element": "the framework element it touches",
    "closest_contact_guest_element": "the guest atom that touches",
    "guest_formula": "guest formula",
    "insertable": "whether the pose fits",
    "pose_kind": "how the pose was found",
    "cavity_label": "cavity label",
    "site_name": "site name",
}


def name_of(field: str) -> str:
    """The proper name of a column, for a plate to print.

    A column this package did not write falls back to its own name with the
    underscores opened out, which is the most somebody else's key can be read as.
    """
    return NAMES.get(field, str(field).replace("_", " "))

#: The frame scalars this reads back out of the long-format file, less the two
#: digests. Matched on the end of the property name rather than on a prefix: the
#: prefix is OPTIMADE's and belongs to ``cavitas.optimade``, and a second copy of it
#: here is a second definition to keep in step.
FRAME_NUMBERS = ("guest_count", "cavity_count", "insertable_all",
                 "tilt_tolerance_min")
FRAME_FLOATS = ("margin_min", "contact_min", "free_radius_max")
#: What the ``#`` header of the frame-scalar file states for the whole file. The
#: digest here is the one the records carry, which is not always the one the manifest
#: carries -- a store resolves its backend after it stamps its manifest -- so both go
#: into the document rather than one being chosen.
HEADER = ("tool", "tool_version", "recipe_version", "settings_sha256",
          "backend_resolved")


def read(directory, by=()) -> dict:
    """Everything the plates draw, from one pass over each of the two tables."""
    root = Path(directory)
    manifest = _manifest(root)
    poses = _table(root / POSES)
    frames, records = _frames(root / FRAMES)
    _refuse_disagreement(root, manifest, poses, frames)

    fields = _fields(poses, list(by), root)
    groups = [_grouping(poses, field) for field in fields]
    loading = np.array([frames[locator]["guest_count"] if locator in frames else 0
                        for locator in poses["locator"]], dtype=int)
    weights: dict = {}
    for value in groups[0]:
        weights[value] = weights.get(value, 0) + 1
    return {
        "directory": str(root),
        "manifest": manifest,
        "records": records,
        "by": fields,
        "caveats": {field: CAVEATS[field] for field in fields if field in CAVEATS},
        "groups": groups,
        "weights": weights,
        "loading": loading,
        "locator": poses["locator"],
        "poses": len(poses["locator"]),
        "structures": len(frames),
        "values": {**{name: np.array(poses[column], dtype=float)
                      for name, column in QUANTITIES.items()},
                   **_angles(poses)},
        "per_structure": {name: np.array(
            [entry.get(name, 0) for entry in frames.values()], dtype=float)
            for name in PER_STRUCTURE},
        "insertable": np.array(poses["insertable"], dtype=int),
        "frames": frames,
        "cavities": int(sum(entry["cavity_count"] for entry in frames.values())),
        "frames_all_fit": int(sum(entry["insertable_all"] == 1
                                  for entry in frames.values())),
    }


def _angles(poses: dict) -> dict:
    """The two orientation angles of every pose, in degrees.

    The axis is a unit vector in the Cartesian frame of the cell the pose was
    measured in, which is the frame OPTIMADE's own ``lattice_vectors`` are in. That
    frame is the one caveat these two angles carry and the plate states it: comparing
    them across structures assumes those cells are set the same way, and cavitas
    does not enforce a setting.
    """
    axis = np.stack([np.array(poses[f"axis_{name}"], dtype=float)
                     for name in "xyz"], axis=1)
    return {"polar": np.degrees(np.arccos(np.clip(np.abs(axis[:, 2]), 0.0, 1.0))),
            "azimuth": np.degrees(np.arctan2(axis[:, 1], axis[:, 0])) % 180.0}


def candidates(poses: dict, limit: int = STEPS) -> list:
    """Every grouping column holding between two values and one shade each."""
    return [field for field in GROUPINGS if field in poses
            and 2 <= len(_distinct(poses, field)) <= limit]


def _distinct(poses: dict, field: str) -> set:
    return {str(value) for value in poses[field]}


def single_valued(poses: dict) -> list:
    """Every grouping column the whole store agrees on.

    Worth drawing rather than refusing: one wedge, one curve and one strip is a
    truthful description of a store where every pose has the same contact element,
    and it is what a two-structure store or a single-cavity export looks like.
    """
    return [field for field in GROUPINGS if field in poses
            and len(_distinct(poses, field)) == 1]


def _fields(poses: dict, by: list, root: Path) -> list:
    """The grouping columns to draw, chosen where none was named and checked where one was."""
    if not by:
        found = candidates(poses) or single_valued(poses)
        if not found:
            raise ValueError(
                f"{root / POSES} has no column holding between one and {STEPS} "
                f"distinct values, so there is nothing to group by: every column "
                f"this package can group on is wider than the palette. Name one "
                f"with --by, or narrow the store"
            )
        return found[:1]
    for field in by:
        if field not in poses:
            raise ValueError(
                f"{field} is not a column of {root / POSES}. These can group a "
                f"plate: {', '.join(GROUPINGS)}"
            )
        if field not in GROUPINGS:
            raise ValueError(
                f"{field} is an identifier or a measurement, not a grouping: one "
                f"shade per distinct value of it is a shade per pose. These can "
                f"group a plate: {', '.join(GROUPINGS)}"
            )
        refuse_too_many(field, {str(value) for value in poses[field]},
                        alternatives=candidates(poses))
    return list(by)


def _grouping(poses: dict, field: str) -> np.ndarray:
    """One column as the values a plate groups by, with this package's own words."""
    said = WORDS.get(field, {})
    return np.array([said.get(str(value), str(value)) for value in poses[field]],
                    dtype=object)


def _manifest(root: Path) -> dict:
    """What ran, less the per-structure error and skip listings.

    The digests and the counts are kept and the listings are not: ``describe.json``
    says which search it is describing and how much of it there was, and repeating
    seven thousand skip reasons inside it would make a document nobody opens.
    """
    path = root / MANIFEST
    if not path.is_file():
        raise ValueError(
            f"{path} is not there, so this is not a pose store. Point --describe at "
            f"the directory 'cavitas export -o' wrote"
        )
    held = json.loads(path.read_text(encoding="utf-8"))
    return {
        "tool": held.get("tool", ""), "tool_version": held.get("tool_version", ""),
        "settings_sha256": held.get("settings_sha256", ""),
        "backend_resolved": held.get("backend_resolved", ""),
        "structures": int(held.get("structures", 0)),
        "poses": int(held.get("poses", 0)),
        "failed": int(held.get("failed", 0)),
        "skipped": len(held.get("skipped", {}) or {}),
        "seconds": held.get("seconds", {}),
    }


def _table(path: Path) -> dict:
    """The flat per-guest table, column by column, every value still a string."""
    if not path.is_file():
        raise ValueError(f"{path} is not there: a pose store carries the flat table "
                         f"every plate is drawn from")
    with path.open(encoding="utf-8", newline="") as handle:
        reader = csv.reader(handle)
        header = next(reader, [])
        columns: list = [[] for _ in header]
        for row in reader:
            for index, value in enumerate(row):
                columns[index].append(value)
    return dict(zip(header, columns))


def _frames(path: Path):
    """The frame scalars and the file's own header, from the ``locator,name,value`` file.

    Long format because that is the shape a ledger ingests, so it is the shape the
    export writes; a plate wants one row per frame, and turning one into the other is
    a dozen lines here rather than a second file to keep in step.
    """
    if not path.is_file():
        raise ValueError(f"{path} is not there: a pose store carries the frame "
                         f"scalars a loading plate is drawn from")
    held: dict = {}
    lines = path.read_text(encoding="utf-8").splitlines()
    header = _header(line for line in lines if line.startswith("#"))
    for row in csv.reader(line for line in lines if not line.startswith("#")):
        if len(row) != 3 or row == list(("locator", "name", "value")):
            continue
        locator, name, value = row
        entry = held.setdefault(locator, {key: 0 for key in FRAME_NUMBERS})
        for key in FRAME_NUMBERS:
            if _names(name, key):
                entry[key] = int(float(value))
        for key in FRAME_FLOATS:
            if _names(name, key):
                entry[key] = float(value)
    return held, header


def _names(property_name: str, scalar: str) -> bool:
    """Whether an OPTIMADE property name is that scalar under any prefix."""
    return property_name == scalar or property_name.endswith(f"_{scalar}")


def _header(lines) -> dict:
    """The ``key=value`` lines of the frame file's ``#`` header, prefix stripped.

    The header is what the rows cannot carry: one tool, one version, one settings
    digest for the whole file. A ledger refuses a file without it, so it is there to
    be read rather than guessed at.
    """
    held: dict = {key: "" for key in HEADER}
    for line in lines:
        if "=" not in line:
            continue
        name, _, value = line.lstrip("# ").partition("=")
        for key in HEADER:
            if _names(name.strip(), key):
                held[key] = value.strip()
    return held


def _refuse_disagreement(root: Path, manifest: dict, poses: dict,
                         frames: dict) -> None:
    """A store whose tables hold fewer rows than its manifest claims.

    Which happens for one reason worth naming: a run that was killed, or a directory
    copied while it was being written. Either way the figures would be drawn from
    part of a corpus and would look exactly like figures drawn from all of it.
    """
    counted = len(poses.get("locator", ()))
    if counted != manifest["poses"] or len(frames) != manifest["structures"]:
        raise ValueError(
            f"{root} is inconsistent: {MANIFEST} says {manifest['poses']:,} poses "
            f"over {manifest['structures']:,} structures and the tables hold "
            f"{counted:,} over {len(frames):,}. Export it again rather than "
            f"describing part of it"
        )
