"""A view built from one structure or one finished insertion: cavities searched, settings sorted, the scene document made."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import TYPE_CHECKING, Any

from .document import _scene_bonding, _scene_bonds, build_scene_document
from .panel_export import GEOMETRY_KEYS
from .poses import insertion_guest_controls
from .properties import properties_of_sequence, scene_properties
from .style_arguments import _box_as_window, _split_camera, _split_style
from ..cavity.detection import Cavity
from ..guest.insertion import InsertionResult, MultiInsertionResult

if TYPE_CHECKING:
    from .web import View


def _build_web(
    target: Any,
    *,
    cavities: Iterable[Cavity] | None = None,
    guest: str | None = None,
    guest_indices: Iterable[int] = (),
    parts: Mapping[str, Any] | None = None,
    title: str | None = None,
    width: int | str = "100%",
    height: int = 620,
    repeat: Mapping[str, Any] | None = None,
    **options: Any,
) -> View:
    """Build a panelled view for a structure or a finished insertion.

    An insertion result brings its own cavities, guest sites and rigid-body
    poses, so passing one is enough: the panel then opens with each guest's
    angles and offset already in its fields, exactly as the search reported
    them. A plain structure is drawn with whatever cavities are handed to it.

    A structure that already had guests in it when it was read gets the same
    treatment without an insertion having happened. Its finite molecules are
    drawn as guests and each one opens under the cavity it sits in, with the
    structure as it arrived as its zero, so an as-synthesised file can be
    adjusted by hand and read back out with ``to_pymatgen``. Pass
    ``detect_guests=False`` to have those molecules drawn as framework instead,
    or ``guest_cavity_distance`` to say how far from a cavity centre a guest may
    sit and still be that cavity's; the cavity's free radius decides otherwise.

    ``parts`` names sets of atoms and bonds and lets each selectively depart from
    the style it otherwise inherits:
    ``parts={"co2": {"sites": "guest", "edge": False, "periodic_opacity": 0.0},
    "nodes": {"sites": [4, 5, 6], "edge_color": "#ff3b30"}}``.
    ``"guest"``, ``"framework"`` and ``"all"`` are shortcuts resolved against
    this structure on every run; a list of site indices names atoms outright. An
    atom belongs to at most one part. Opacity, periodic opacity, fog level,
    radius table, atom scale and stick radius are optional per part; an omitted
    field keeps the guest/framework value already in force. See
    :mod:`cavitas.studio.parts` for what a part records so that a reordered
    structure raises rather than drawing the wrong atoms.

    Style settings are named as the rest of the viewer names them —
    ``cavity_opacity``, ``background_color``, ``camera_projection`` and the
    others in :data:`STYLE_ARGUMENTS` — and become the panel's starting values
    rather than fixed properties of the picture.

    By default the browser remembers everything the panel holds, in two scopes.
    A device profile carries display and panel settings into any scene, so a
    structure nobody has opened before starts the way the last one was left. A
    snapshot filed under the structure itself carries, on top of those, what
    only means anything there: which cavities were hidden and in what colour,
    where the guests were left, where the camera was, and which tab and groups
    were open. Eight structures are kept, most recently used first.

    Settings named in this call outrank both. ``cavity_opacity=0.25`` is that
    opacity on every run, whatever a slider was last dragged to, because the
    call is the part that is version-controlled and reproducible; anything not
    named here is filled in from memory instead. ``title``, ``repeat`` and the
    three camera arguments work the same way. Pass ``remember_settings=False``
    to switch the memory off.

    ``camera_angles``, ``camera_offset`` and ``camera_zoom`` decide the view the
    scene opens at, and read out in the scene panel as the same six fields and
    one multiplier a guest pose is written in. All three are measured from the
    framing the scene would otherwise open at, so ``camera_zoom=2`` is twice as
    close as the whole structure in view, whatever the structure is. Copying a
    view out of the panel writes these three back in the same form.
    """
    from .web import View, search_cavities

    played = []
    for name in ("playback_mode", "loop_rest", "loop_fade", "loop_ease", "loop_cycle"):
        if name in options:
            played.append(name)
    if played:
        raise ValueError(
            f"{' and '.join(played)} say how a sequence's frames play, and this view has none to play: it is one "
            "structure, or a set whose structures do not correspond atom for atom; give a trajectory, a band or "
            "structures that correspond"
        )
    given = options.pop("properties", None)
    guest_controls: list[Mapping[str, Any]] = []
    if isinstance(target, (InsertionResult, MultiInsertionResult)):
        if target.structure is None:
            raise ValueError("cannot view an insertion result that contains no inserted structure")
        structure = target.structure
        if cavities is None:
            cavities = target.cavity_analysis if target.cavity_analysis is not None else target.cavities
        guest_indices = guest_indices or target.guest_indices
        guest_controls = insertion_guest_controls(target)
    else:
        from .trajectory import _as_structure

        structure = _as_structure(target)
    properties = scene_properties(given, properties_of_sequence([target]), 1, len(structure))

    if cavities is None:
        cavities = search_cavities(
            structure,
            guest_indices,
            guest=guest,
            bonding=options.get("bonding"),
            bonds=options.get("bonds"),
            accuracy=options.get("cavity_accuracy", "low"),
        )

    resolved_bonding, analysis = _scene_bonding(cavities, options.get("bonding"))
    resolved_bonds = _scene_bonds(analysis, options.get("bonds"))
    options["bonding"] = resolved_bonding
    options["bonds"] = resolved_bonds

    from .cell_origin import anchor_sites

    _box_as_window(options)
    anchor = anchor_sites(options.get("window"))
    style = _split_style(options, structure)
    camera = _split_camera(options)
    build = {
        "guest_indices": guest_indices,
        "guest_controls": guest_controls,
        # Beside `guest_indices` rather than inside `style`, because a part is a
        # statement about this structure's atoms and not a display preference:
        # it names sites, so it cannot outlive the structure it names them in,
        # and it has no business in a settings record the browser remembers
        # across scenes. See `cavitas/studio/parts.py`.
        "parts": parts,
        "title": title,
        "style": style,
        "repeat": repeat,
        "camera": camera,
        "properties": properties,
        **options,
    }
    document = build_scene_document(structure, cavities=cavities, **build)
    if anchor is not None:
        document["windowAnchor"] = {"sites": anchor}
    geometry = {key: options[key] for key in GEOMETRY_KEYS if key in options}
    return View._from_document(
        document,
        height=height,
        width=width,
        structure=structure,
        analysis=analysis,
        geometry=geometry,
        build=build,
    )
