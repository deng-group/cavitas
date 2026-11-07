"""What a guest is doing inside a pore, as an OPTIMADE property vocabulary.

Every pore-analysis tool in the field characterises the *empty* framework. A
guest's position and orientation relative to the cavity it occupies, with its
margin, closest contact and limiting element pair, is a property of one loaded
configuration, and no pore tool computes it. That is what this serialises, in
the shape the field already reports it in and under names another producer can
adopt.

Two tiers, split by who needs which. Tier 1 is one record per guest, nested;
Tier 2 is the frame's scalars, which is what a flat ledger can hold. The
prefix belongs to the vocabulary and not to cavitas: if cavitas is never
released the definitions still stand and ``_tool`` names whatever produced the
numbers.

Nothing here imports a consumer or knows a consumer's schema.
"""

from __future__ import annotations

import csv
import json
from hashlib import sha256
from io import StringIO
from typing import Any, Iterable, Mapping

import numpy as np

from . import __version__
from .cavity.analysis import CavityAnalysis, settings_digest
from .formula import hill_formula
from .guest.insertion import InsertionResult, MultiInsertionResult
from .recipe import RECIPE_VERSION

#: The vocabulary's OPTIMADE prefix, checked against the 29 registered
#: providers at ``https://providers.optimade.org`` on 2026-09-11 and free. It
#: names the group's vocabulary rather than this tool, and it is served but not
#: advertised until the first dataset is published and the prefix registered.
PREFIX = "guestpose"

#: Where the definitions of these properties live.
#:
#: In their own repository -- ``guest-pose-definitions`` -- rather than in this
#: package, because a vocabulary that lives inside one tool dies with it. If
#: cavitas disappeared the definitions would still stand, ``_guestpose_tool``
#: would name whatever produced a dataset, and nothing downstream would change.
#: The cross-check runs there, against records this module wrote, because that
#: is the direction that finds mistakes: a definition validating its own
#: examples proves only that it agrees with itself.
DEFINITIONS = f"https://{PREFIX}.org/schemas/v1.0/properties/structures"


def definition_id(name: str) -> str:
    """The resolvable ``$id`` of one property's definition."""
    return f"{DEFINITIONS}/{field(name)}"

#: The per-guest keys of the Tier-1 record, in the order they are written.
POSE_FIELDS = (
    "guest_site_indices",
    "guest_formula",
    "guest_body_offsets",
    "translation",
    "centroid_fractional",
    "rotation",
    "euler_xyz_extrinsic",
    "axis",
    "shift",
    "cavity_label",
    "cavity_free_radius",
    "cavity_nearest_site_index",
    "cavity_fractional",
    "closest_contact_distance",
    "closest_contact_elements",
    "margin",
    "insertable",
    "tilt_tolerance",
    "site_name",
    "pose_kind",
)

#: The flat per-guest row's columns, in the order they are written. The store
#: gives each one a type; it checks the two lists against each other rather
#: than keeping a second copy of the order.
POSE_ROW_COLUMNS = (
    "locator",
    "structure_fingerprint",
    "guest_index",
    "guest_formula",
    "cavity_label",
    "cavity_free_radius",
    "cavity_nearest_site_index",
    "margin",
    "closest_contact_distance",
    "closest_contact_guest_element",
    "closest_contact_framework_element",
    "insertable",
    "tilt_tolerance",
    "translation_x",
    "translation_y",
    "translation_z",
    "euler_x",
    "euler_y",
    "euler_z",
    "shift_x",
    "shift_y",
    "shift_z",
    "axis_x",
    "axis_y",
    "axis_z",
    "cavity_fractional_x",
    "cavity_fractional_y",
    "cavity_fractional_z",
    "site_name",
    "pose_kind",
)

#: The frame scalars, in the order they are written. There is deliberately no
#: mean or spread of tilt angle: a tilt angle needs a stated reference frame
#: and cavitas supplies none, so averaging them would produce a number that
#: looks meaningful and is not.
FRAME_FIELDS = (
    "guest_count",
    "guest_formula",
    "margin_min",
    "contact_min",
    "tilt_tolerance_min",
    "insertable_all",
    "cavity_count",
    "free_radius_max",
    "poses_sha256",
    "settings_sha256",
)


def field(name: str) -> str:
    """``name`` as the prefixed OPTIMADE property key."""
    return f"_{PREFIX}_{name}"


def pose_record(
    result: InsertionResult,
    *,
    site_name: str | None = None,
    lattice: Any | None = None,
) -> dict[str, Any]:
    """One guest's pose, as the Tier-1 dictionary.

    ``rotation`` is the primitive: a 3x3 matrix acting on ``guest_body_offsets``
    in the global Cartesian frame of the cell, the same basis as OPTIMADE's
    ``lattice_vectors`` and ``cartesian_site_positions``.
    ``euler_xyz_extrinsic`` is the derived convenience -- extrinsic x-y-z,
    ``R = Rz @ Ry @ Rx``, in degrees, reporting x as 0 and letting z carry the
    turn under gimbal lock -- and ``axis`` the unit-vector form for plotting.

    ``cavity_fractional`` is the cavity's own centre in fractional coordinates,
    which is a different point from ``centroid_fractional`` -- that one is the
    *guest's* centroid, and for a measured pose it is wherever the molecule
    actually sits. The cavity centre is the only quantity in a record that
    locates a cavity in a way a second frame can be compared against, so it is
    written in every tier rather than left in the search that found it.

    ``closest_contact_distance`` is the raw interatomic distance;
    ``margin`` is the separate radius-corrected quantity and is the one that
    decides ``insertable``. ``closest_contact_elements`` holds element symbols
    only: the neighbour index is computed and discarded, and the framework k-d
    trees are bucketed per element, so the atom indices are not recoverable.

    ``site_name`` is the operator's name for the site ("Site II", "small
    pore"). cavitas never writes one.

    ``lattice`` is taken from the placed structure when the pose was placed. A
    pose the search rejected has no structure of its own, so the caller passes
    the frame's lattice and ``centroid_fractional`` stays three numbers rather
    than becoming an empty list in some records and not others.
    """
    distance, guest_symbol, framework_symbol = result.closest_contact
    offsets = result.guest_body_offsets
    symbols = _guest_symbols(result)
    cell = lattice if lattice is not None else (result.structure.lattice if result.structure is not None else None)
    translation = np.asarray(result.translation, dtype=float)
    return {
        "guest_site_indices": [int(index) for index in result.inserted_guest_indices],
        "guest_formula": hill_formula(symbols),
        "guest_body_offsets": [[float(value) for value in row] for row in offsets],
        "translation": [float(value) for value in translation],
        "centroid_fractional": _wrapped_fractional(cell, translation),
        "rotation": [[float(value) for value in row] for row in np.asarray(result.rotation)],
        "euler_xyz_extrinsic": [float(value) for value in result.angles],
        "axis": [float(value) for value in result.axis],
        "shift": [float(value) for value in result.shift],
        "cavity_label": result.cavity.label,
        "cavity_free_radius": float(result.cavity.free_radius),
        "cavity_nearest_site_index": int(result.cavity.nearest_site_index),
        "cavity_fractional": [float(value) for value in result.cavity.fractional_coords],
        "closest_contact_distance": float(distance),
        "closest_contact_elements": [guest_symbol, framework_symbol],
        "margin": float(result.margin),
        "insertable": bool(result.insertable),
        "tilt_tolerance": int(round(float(result.tilt_tolerance))),
        "site_name": site_name,
        "pose_kind": result.pose_kind,
    }


def to_optimade(
    result: MultiInsertionResult | InsertionResult,
    *,
    entry_id: str,
    site_names: Mapping[str, str] | None = None,
) -> dict[str, Any]:
    """One frame's poses as an OPTIMADE ``structures`` entry.

    ``entry_id`` is the caller's name for the frame -- a locator, a corpus key.
    It is not an identity: identity is the digest of the bytes the structure was
    parsed from, which the caller holds and this function never sees.

    The insertion must carry its :class:`~cavitas.CavityAnalysis`, because the
    settings digest and the resolved backend are the provenance without which
    the record cannot be reproduced.
    """
    results = result.results if isinstance(result, MultiInsertionResult) else (result,)
    analysis = result.cavity_analysis
    if analysis is None:
        raise ValueError(
            "this insertion carries no cavity analysis, so its record would name no settings. "
            "Pass cavity_analysis=analyze_cavities(...) to insert_guest."
        )
    names = site_names or {}
    lattice = next(
        (item.structure.lattice for item in results if item.structure is not None),
        None,
    )
    poses = [
        pose_record(item, site_name=names.get(item.cavity.label), lattice=lattice) for item in results
    ]
    attributes: dict[str, Any] = {
        field("guest_poses"): poses,
        field("source_structure_fingerprint"): analysis.structure_fingerprint,
    }
    attributes |= {field(name): value for name, value in frame_scalars(result, poses).items()}
    attributes["property_metadata"] = {
        field("guest_poses"): provenance(analysis, results[0]),
    }
    return {"type": "structures", "id": entry_id, "attributes": attributes}


def frame_scalars(
    result: MultiInsertionResult | InsertionResult,
    poses: Iterable[Mapping[str, Any]] | None = None,
) -> dict[str, Any]:
    """The Tier-2 aggregates, which is what a flat ledger can hold."""
    results = result.results if isinstance(result, MultiInsertionResult) else (result,)
    analysis = result.cavity_analysis
    records = list(poses) if poses is not None else [pose_record(item) for item in results]
    symbols = [symbol for item in results for symbol in _guest_symbols(item)]
    return {
        "guest_count": len(records),
        "guest_formula": hill_formula(symbols),
        "margin_min": min(record["margin"] for record in records) if records else None,
        "contact_min": min(record["closest_contact_distance"] for record in records) if records else None,
        "tilt_tolerance_min": min(record["tilt_tolerance"] for record in records) if records else None,
        "insertable_all": int(all(record["insertable"] for record in records)) if records else 0,
        "cavity_count": len(result.cavities),
        "free_radius_max": max((float(cavity.free_radius) for cavity in result.cavities), default=None),
        "poses_sha256": poses_digest(records),
        "settings_sha256": settings_digest(analysis.settings) if analysis is not None else "",
    }


def poses_digest(poses: Iterable[Mapping[str, Any]]) -> str:
    """The digest of the Tier-1 document, so a Tier-2 row names what it summarises."""
    payload = json.dumps(list(poses), sort_keys=True, separators=(",", ":"))
    return sha256(payload.encode("utf-8")).hexdigest()


def provenance(analysis: CavityAnalysis, search: InsertionResult) -> dict[str, Any]:
    """Everything needed to run this search again, as ``property_metadata``."""
    return {
        field("tool"): "cavitas",
        field("tool_version"): __version__,
        field("recipe_version"): RECIPE_VERSION,
        field("settings_sha256"): settings_digest(analysis.settings),
        field("backend_resolved"): analysis.backend_resolved,
        field("symprec"): analysis.settings.label_symprec,
        field("position_tolerance"): analysis.settings.label_position_tolerance,
        field("angle_symprec"): analysis.settings.label_angle_symprec,
        field("translation_spacing"): search.translation_spacing,
        field("orientation_count"): search.orientation_count,
    }


def label_header_lines(entry: Mapping[str, Any] | None) -> list[str]:
    """The ``#`` header of the Tier-2 file, without the leading marker.

    A ledger that stores a value it did not compute can trace it only through
    the file that carried it, so it refuses a file with no comment header and
    asks for one saying *what produced these values and by what rule*. That is
    the first two lines; the rest is the machine-readable version of the same
    thing, and it is what the rows cannot carry -- one tool, one version, one
    settings digest for the whole file.

    Taken from the first record, so a file mixing settings would misdescribe
    itself. Which is why an export resolves its settings and its backend once,
    before it starts, rather than per structure.
    """
    lines = [
        f"Rigid-guest pose geometry from cavitas {__version__}: for each frame, the tightest "
        "guest's clearance margin and closest contact, the cavity count and widest free radius, "
        "and the tilt tolerance. Geometry only -- no force field, no energy, no ML potential.",
        "The per-guest records these summarise are in poses.jsonl beside this file, and the "
        "same scalars are in frames.parquet. Property names are OPTIMADE, prefixed guestpose.",
        f"{field('tool')}=cavitas",
        f"{field('tool_version')}={__version__}",
    ]
    if entry is None:
        return lines
    metadata = entry["attributes"].get("property_metadata", {}).get(field("guest_poses"), {})
    return lines + [
        f"{key}={metadata[key]}"
        for key in (field("recipe_version"), field("settings_sha256"), field("backend_resolved"))
        if key in metadata
    ]


#: The Tier-2 file's columns. Written as a comment rather than as a row,
#: because the ledger that reads this file matches every non-comment line
#: against its own frames and would report the column names as a key that
#: names nothing -- on every ingest, for ever. ``frames.parquet`` is the same
#: scalars for a reader that wants them typed and named.
LABEL_COLUMNS = ("locator", "name", "value")


def label_rows(entry: Mapping[str, Any]) -> list[tuple[str, str, str]]:
    """One frame's Tier-2 scalars as ``locator, name, value`` triples."""
    attributes = entry["attributes"]
    rows = []
    for name in FRAME_FIELDS:
        value = attributes.get(field(name))
        if value is not None:
            rows.append((entry["id"], field(name), _cell(value)))
    return rows


def to_label_rows(entries: Iterable[Mapping[str, Any]]) -> str:
    """The Tier-2 scalars as a whole ``locator,name,value`` file."""
    entries = list(entries)
    buffer = StringIO()
    writer = csv.writer(buffer)
    for line in label_header_lines(entries[0] if entries else None):
        buffer.write(f"# {line}\n")
    buffer.write(f"# {','.join(LABEL_COLUMNS)}\n")
    for entry in entries:
        writer.writerows(label_rows(entry))
    return buffer.getvalue()


def flat_pose_rows(entries: Iterable[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """One flat row per guest: the single concession to a second format.

    A nested list is the faithful shape and a flat table is what a spreadsheet,
    a dataframe and the nearest industry system read. Vectors are written
    component by component so no cell needs parsing. This is the data; the CSV
    and the parquet are two renderings of it, which is what keeps their numbers
    the same.
    """
    rows = []
    for entry in entries:
        attributes = entry["attributes"]
        fingerprint = attributes.get(field("source_structure_fingerprint"), "")
        for index, pose in enumerate(attributes.get(field("guest_poses"), ())):
            rows.append(_flat_pose(entry["id"], fingerprint, index, pose))
    return rows


def to_pose_rows(entries: Iterable[Mapping[str, Any]]) -> str:
    """The flat per-guest rows as CSV, header first."""
    buffer = StringIO()
    writer = csv.DictWriter(buffer, fieldnames=POSE_ROW_COLUMNS, lineterminator="\n", extrasaction="raise")
    writer.writeheader()
    writer.writerows(flat_pose_rows(entries))
    return buffer.getvalue()


def _flat_pose(locator: str, fingerprint: str, index: int, pose: Mapping[str, Any]) -> dict[str, Any]:
    guest_element, framework_element = pose["closest_contact_elements"]
    row = {
        "locator": locator,
        "structure_fingerprint": fingerprint,
        "guest_index": index,
        "closest_contact_guest_element": guest_element,
        "closest_contact_framework_element": framework_element,
    }
    for name in ("translation", "euler_xyz_extrinsic", "shift", "axis",
                 "cavity_fractional"):
        stem = {"euler_xyz_extrinsic": "euler",
                "cavity_fractional": "cavity_fractional"}.get(name, name)
        for axis, value in zip("xyz", pose.get(name, (None, None, None))):
            row[f"{stem}_{axis}"] = value
    scalars = (
        "guest_formula",
        "cavity_label",
        "cavity_free_radius",
        "cavity_nearest_site_index",
        "margin",
        "closest_contact_distance",
        "insertable",
        "tilt_tolerance",
        "site_name",
        "pose_kind",
    )
    # 1 and 0 rather than True and False: this file is read by a spreadsheet
    # and by pandas, and neither agrees with the other about the word "True".
    return row | {name: _flat(pose[name]) for name in scalars}


def _flat(value: Any) -> Any:
    return int(value) if isinstance(value, bool) else value


def _cell(value: Any) -> str:
    if isinstance(value, bool):
        return str(int(value))
    if isinstance(value, float):
        return repr(value)
    return str(value)


def _guest_symbols(result: InsertionResult) -> list[str]:
    if result.structure is None:
        return []
    return [str(result.structure[index].specie.symbol) for index in result.inserted_guest_indices]


def _wrapped_fractional(lattice: Any, cartesian: np.ndarray) -> list[float]:
    if lattice is None:
        return []
    fractional = np.mod(np.asarray(lattice.get_fractional_coords(cartesian), dtype=float), 1.0)
    return [float(value) for value in fractional]
