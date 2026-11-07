"""Saving from the panel, in the interpreter that opened it.

A browser download lands beside the *browser*. Over an SSH tunnel that is a
laptop, and the structure the panel is holding is wanted on the machine running
the calculation — which is the machine running Python. So the panel does not
write these files at all. It says what it drew and what it wants written, and
this module writes it, in the working directory of the session that opened the
viewer, through the same two exporters :mod:`cavitas.studio.export` uses.

What arrives is a description of the picture, not a description of the
structure: the drawn cells and their opacity, every cavity marker where the
panel put it, the palette the panel drew the elements in, and the sizes its
sliders were left at. The panel is the renderer, so the panel is what a model
has to agree with; anything derived here instead would be this module's idea of
the picture rather than the one on the screen.

Everything in a request is data from a browser. The name is reduced to a bare
file name, so a request chooses the name of one file and never a path to it, and
the format has to be one of the writers' own. Where that file goes is the one
thing the panel may name: a directory it found by browsing this machine through
:mod:`cavitas.studio.panel_browse`, which is the save dialog the browser will
not open. A request that names none is written where it always was, in the
session's own directory. See :mod:`cavitas.studio.transport` for the two
channels a request arrives on.
"""

from __future__ import annotations

import base64
import binascii
from pathlib import Path
from typing import Any, Mapping, Sequence

import numpy as np

from .document import PERCEIVE_BOND_ORDERS, _stated_orders
from .export import ExportCell, ExportMarker, ExportScene, ExportStyle
from .model_files import write_model
from .structure_files import write_structure
from .structures import frame_structure, posed_structure
from ..cavity.detection import Cavity

#: The shape of the request the panel sends. Bumped when a field's meaning
#: changes, so a page cached from an older wheel is refused rather than misread.
#:
#: **It has to equal the literal in ``web/src/lib/exportRequest.ts``, and for a
#: while it did not.** The client went to 3 when ``connectPeriodicBonds`` was
#: renamed ``completeBondsAcrossFaces`` and this was left at 2, which refused
#: every save the panel made -- a model, a structure and an image alike, because
#: the version is checked before the kind is looked at. Nothing caught it: the
#: tests built their requests from this constant, so the two could never
#: disagree in a test the way they disagreed in the wheel.
#:
#: Accepting 3 is the fix rather than minting a 4. The rename that caused the
#: bump is one :func:`panel_scene` already reads under both spellings, so a
#: request at 3 has always been one this module could answer.
#:
#: A field *added* to the request is not a bump. An older page then omits it and
#: the reader's own default stands in, which describes the drawing that page
#: actually made; refusing it instead would take away a working save to avoid a
#: setting nobody had moved. ``tests/test_viewer_panel_export.py`` holds this to
#: the browser's copy.
PANEL_EXPORT_VERSION = 4

#: The largest file the panel may hand over, as base64 rather than as bytes,
#: because that is the form it arrives in. Sixteen megabytes is a 4x capture of
#: a large window several times over, and well under what a kernel's socket will
#: carry in one message.
MAX_FILE_BASE64 = 16 * 1024 * 1024

#: Geometry the scene was built with, which a request cannot choose: it decides
#: which atoms are bonded, not how the picture looks, and the panel is drawing
#: the document these values already produced.
GEOMETRY_KEYS = (
    "bonding",
    "bonds",
    "bond_orders",
    "whole_molecules",
    "show_boundary_molecule_images",
    "boundary_molecule_tolerance",
)


def run_export(
    request: Mapping[str, Any],
    *,
    document: Mapping[str, Any],
    structure: Any = None,
    geometry: Mapping[str, Any] | None = None,
    directory: str | Path | None = None,
) -> dict[str, Any]:
    """Write what one panel request asks for, and answer where it landed.

    Errors come back as an answer rather than as an exception: the caller is a
    request handler on a background thread or a widget callback in an idle
    kernel, and in neither place would a traceback reach the person who pressed
    the button. The panel shows what this returns.
    """
    answer: dict[str, Any] = {"id": str(request.get("id", "")), "ok": False}
    try:
        if int(request.get("version", 0)) != PANEL_EXPORT_VERSION:
            raise ValueError("this page was built against a different version of cavitas")
        path = _target(request, directory)
        kind = str(request.get("kind", ""))
        if kind == "model":
            written = write_model(path, _model_primitives(request, document, structure, geometry))
        elif kind == "structure":
            written = write_structure(path, _posed(request, document, structure))
        elif kind == "file":
            written = _write_bytes(path, request.get("data"))
        else:
            raise ValueError(f"a panel export is a model, a structure or a file, not {kind!r}")
    except Exception as error:  # noqa: BLE001 - the panel is the only place this can be reported
        return {**answer, "error": f"{type(error).__name__}: {error}"}
    paths = [written] if isinstance(written, Path) else list(written)
    return {**answer, "ok": True, "path": str(paths[0]), "paths": [str(item) for item in paths]}


def _target(request: Mapping[str, Any], directory: str | Path | None) -> Path:
    """Where the file goes: the directory the panel chose, under a name it chose.

    Only the last component of the requested name survives, so a request names
    one file and never a path to it: whichever directory is in force, the file
    lands directly in it rather than somewhere reached from it. The format
    decides the extension.

    ``directory`` on the request is a folder the person at the panel walked to
    through :mod:`cavitas.studio.panel_browse`, and it has to exist already —
    the panel makes folders through the button that says so, so a save that
    would create one is a path that was mistyped. Without it the file goes where
    it always went, in the session's directory, which is made if it is missing.
    """
    suffix = "." + str(request.get("format", "")).lower().lstrip(".")
    if suffix == "." or any(character in suffix for character in "/\\ "):
        raise ValueError("a panel export needs a format to write")
    stem = Path(str(request.get("name") or "cavitas")).name.strip()
    for character in '\\/:*?"<>|':
        stem = stem.replace(character, "-")
    stem = stem.removesuffix(suffix) or "cavitas"
    if stem in {".", ".."} or stem.startswith("."):
        stem = f"cavitas{stem}"
    chosen = str(request.get("directory") or "").strip()
    root = _root(chosen, directory)
    path = (root / f"{stem}{suffix}").resolve()
    if path.parent != root:
        raise ValueError("a panel export is written directly in the directory it named")
    return path


def _root(chosen: str, directory: str | Path | None) -> Path:
    """The directory in force, made only when it is the session's own."""
    if chosen:
        root = Path(chosen).expanduser().resolve()
        if not root.is_dir():
            raise NotADirectoryError(f"{root} is not a directory on this machine")
        return root
    root = Path(directory).expanduser().resolve() if directory is not None else Path.cwd().resolve()
    root.mkdir(parents=True, exist_ok=True)
    return root


def _write_bytes(path: Path, data: Any) -> Path:
    """Write a file the panel made itself, carried here as base64.

    A picture is drawn by the browser and a CIF is written by it, so for these
    two there is nothing to build at this end: the bytes already exist and the
    only thing missing is a place to put them on this machine. They come over
    the same channel as everything else, which is why they are base64 — a Comm
    message and a JSON body both carry text.
    """
    if not isinstance(data, str) or not data:
        raise ValueError("a file export carries the bytes to write")
    if len(data) > MAX_FILE_BASE64:
        raise ValueError("that file is too large to send through the panel")
    try:
        decoded = base64.b64decode(data, validate=True)
    except (binascii.Error, ValueError) as error:
        raise ValueError("the file the panel sent was not readable base64") from error
    path.write_bytes(decoded)
    return path


def _posed(request: Mapping[str, Any], document: Mapping[str, Any], structure: Any) -> Any:
    """The structure with every guest where the panel currently has it.

    A scene carrying frames is written out as the frame on screen: its images
    are different structures, and the pose fields are read against the one in
    front of whoever pressed Save.
    """
    poses = request.get("poses")
    poses = poses if isinstance(poses, Mapping) else {}
    if document.get("frames"):
        return frame_structure(document, poses, structure, int(request.get("frame", 0) or 0))
    return posed_structure(document, poses, structure)


def _model_primitives(
    request: Mapping[str, Any],
    document: Mapping[str, Any],
    structure: Any,
    geometry: Mapping[str, Any] | None,
) -> Sequence[Any]:
    from .export import _scene_primitives

    drawing = request.get("scene") or {}
    if "primitives" in drawing:
        from .display_primitives import display_primitives

        return display_primitives(drawing["primitives"])

    return _scene_primitives(panel_scene(request, document, structure, geometry))


def panel_scene(
    request: Mapping[str, Any],
    document: Mapping[str, Any],
    structure: Any = None,
    geometry: Mapping[str, Any] | None = None,
) -> ExportScene:
    """The picture the panel reported, as a scene the model exporter can write."""
    drawing = request.get("scene")
    if not isinstance(drawing, Mapping):
        raise ValueError("a model export has to say what the panel drew")
    options = {key: value for key, value in (geometry or {}).items() if key in GEOMETRY_KEYS}
    from ..bonding import Bonding, resolve_bonding

    bonding_value = options.pop("bonding", None)
    if bonding_value is None:
        payload = dict(document.get("bonding") or {})
        bonding_value = Bonding(
            **{key: payload[key] for key in Bonding.__dataclass_fields__ if key in payload}
        )
    bonding = resolve_bonding(bonding_value)
    raw_bonds = options.pop("bonds", None)
    bond_orders = _stated_orders(options.pop("bond_orders", PERCEIVE_BOND_ORDERS))
    return ExportScene(
        structure=_posed(request, document, structure),
        cells=tuple(
            ExportCell(_vector(cell.get("offset")), float(cell.get("alpha", 1.0))) for cell in drawing.get("cells", ())
        ),
        guest_indices=tuple(int(index) for index in document.get("guestIndices", ())),
        markers=tuple(_markers(drawing, document)),
        show_unit_cell=bool(drawing.get("showUnitCell", False)),
        complete_bonds_across_faces=bool(
            drawing.get("completeBondsAcrossFaces", drawing.get("connectPeriodicBonds", False))
        ),
        bonding=bonding,
        bonds=None if raw_bonds is None else tuple(raw_bonds),
        bond_orders=bond_orders,
        style=_style(drawing),
        **options,
    )


def _markers(drawing: Mapping[str, Any], document: Mapping[str, Any]) -> list[ExportMarker]:
    """Every marker the panel drew, at the centre and opacity it drew it with.

    A marker is placed by its centre rather than by its cell, because the panel
    already resolved which copies it draws — the cell repeats, the images spilling
    across a face — and re-deriving that here would be a second answer to a
    question already answered.
    """
    cavities = {str(cavity.get("label")): cavity for cavity in document.get("cavities", ())}
    markers = []
    for marker in drawing.get("markers", ()):
        cavity = cavities.get(str(marker.get("label")))
        if cavity is None:
            continue
        center = np.asarray(_vector(marker.get("center")), dtype=float)
        origin = np.asarray(cavity["cartesian"], dtype=float)
        markers.append(
            ExportMarker(
                Cavity(
                    tuple(float(value) for value in cavity["fractional"]),
                    tuple(float(value) for value in origin),
                    float(marker.get("radius", cavity["radius"])),
                    0,
                    str(cavity.get("label", "")),
                ),
                str(marker.get("color", "#888888")),
                tuple(float(value) for value in center - origin),
                float(marker.get("alpha", 1.0)),
                # A tag is text in front of a marker, not part of the model.
                False,
            )
        )
    return markers


def _panel_default(key: str) -> Any:
    """What the panel opens this setting on, as the schema records it."""
    from .web import settings_schema

    return settings_schema()["properties"][key]["default"]


def _style(drawing: Mapping[str, Any]) -> ExportStyle:
    """The palette and the sizes the panel drew with, as the exporter's own."""
    colors = drawing.get("colors")
    return ExportStyle(
        element_colors=(
            {str(symbol): str(value) for symbol, value in colors.items()} if isinstance(colors, Mapping) else None
        ),
        # A page built before the tables could be chosen drew van der Waals,
        # because that was the only table there was. Reading its request as
        # covalent would shrink an export nobody had touched.
        atom_radii=str(drawing.get("atomRadii", "vdw")),
        guest_atom_radii=str(drawing.get("guestAtomRadii", "vdw")),
        # The sizes are the panel's defaults and move with them, so they are
        # read off the schema rather than written out again here. A size has
        # been in every request since the first one this file ever read, so a
        # request without one is not an older page -- it is a dict somebody
        # typed, and the only reading that is anybody's picture is what the
        # panel draws. They used to be four numbers on this line; the panel's
        # atom scale moved and these did not, and an export quietly stopped
        # being the picture.
        atom_scale=float(drawing.get("atomScale", _panel_default("atomScale"))),
        guest_atom_scale=float(drawing.get("guestAtomScale", _panel_default("guestAtomScale"))),
        stick_radius=float(drawing.get("stickRadius", _panel_default("stickRadius"))),
        guest_stick_radius=float(
            drawing.get("guestStickRadius", _panel_default("guestStickRadius"))
        ),
        # The panel draws whole molecules wherever they stand, so a single-cell
        # export from it is the cell it drew rather than an unwrapped copy.
        unwrap_single_cell=False,
    )


def _vector(value: Any) -> tuple[float, float, float]:
    if not isinstance(value, Sequence) or len(value) != 3:
        raise ValueError("a panel export carries three numbers per point")
    return tuple(float(item) for item in value)
