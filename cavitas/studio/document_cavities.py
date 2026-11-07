"""The cavity half of a scene document: the markers, the search that found them, their grouping ladder and the guests' poses."""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from typing import Any

from .cavity_layer import (
    boundary_images as _boundary_cavity_images,
    plane_offset as _plane_offset,
)
from .legend import cavity_group_name
from ..cavity.analysis import CavityAnalysis, settings_digest
from ..cavity.scan import PANEL_TOLERANCES, grouping_ladder
from ..cavity.detection import Cavity
from ..radii import guest_probe_radius
from .document_inputs import _floats, _ints


def _cavity_document(
    structure: Any,
    cavities: Sequence[Cavity],
    families: Sequence[Sequence[int]],
    colors: Sequence[str],
    size_groups: Sequence[Sequence[int]],
    occupied: set[int],
    cavity_plane: str | None,
    cavity_plane_position: float,
    boundary_tolerance: float,
) -> list[dict[str, Any]]:
    """One entry per cavity, carrying everything a marker needs but its opacity."""
    family_of = {index: place for place, family in enumerate(families) for index in family}
    size_of = {index: place for place, group in enumerate(size_groups) for index in group}
    entries = []
    for index, cavity in enumerate(cavities):
        offset = _plane_offset(structure.lattice, cavity, cavity_plane, cavity_plane_position)
        images = _boundary_cavity_images(structure.lattice, cavity, boundary_tolerance, offset)
        entries.append(
            {
                "index": index,
                "label": cavity.label,
                "group": cavity_group_name(cavity) if cavity.label else "",
                "family": family_of.get(index, index),
                "sizeGroup": size_of.get(index, index),
                "radius": float(cavity.free_radius),
                "diameter": float(cavity.free_diameter),
                "fractional": _floats(cavity.fractional_coords),
                "cartesian": _floats(cavity.cartesian_coords),
                "planeOffset": _floats(offset),
                "boundaryImages": [_ints(image) for image, _offset in images],
                "color": colors[index],
                "occupied": index in occupied,
            }
        )
    return entries


def _search_document(analysis: CavityAnalysis | None) -> dict[str, Any] | None:
    """The search these markers came out of, so the scene states its own floor.

    A cavity's free radius is a length, and the floor under it is one too: the
    radius of the largest sphere that has to fit before a clearance maximum is
    reported at all. The panel filters the markers by that length without
    asking Python again, and the filter is exact rather than approximate -- the
    size gate in :func:`cavitas.cavity.detection.find_cavities` runs before the
    separation merge, and the merge visits candidates in order of decreasing
    radius, so dropping the small ones cannot change which of the large ones
    were accepted. What the page must not do is offer a floor *below* the one
    the search ran at, because no candidate under it was ever refined. That is
    what ``probeRadius`` is here to say.

    ``guest`` is what the floor was a statement about, when it was one.
    """
    if analysis is None:
        return None
    settings = analysis.settings
    probe = (
        float(settings.min_radius)
        if settings.min_radius is not None
        else guest_probe_radius(settings.guest)
        if settings.guest is not None
        else 0.3
    )
    return {
        "probeRadius": probe,
        # 0.3 A is the package's numerical guard rather than a claim about what
        # fits, so a search that named neither a guest nor a radius reported
        # every clearance maximum it found. The panel has to tell the two apart:
        # under the first there is nothing a second search would add.
        "everyMaximum": settings.min_radius is None and settings.guest is None,
        "minSeparation": float(settings.min_separation),
        "guest": settings.guest,
        "topK": settings.top_k,
        "backend": analysis.backend_resolved,
        "accuracy": settings.accuracy,
        "sha256": settings_digest(settings),
    }


def _grouping_document(
    structure: Any,
    cavities: Sequence[Cavity],
    excluded_indices: Sequence[int],
    analysis: CavityAnalysis | None,
) -> dict[str, Any] | None:
    """Every grouping these cavities admit, so the panel can move between them.

    Which cavities are one symmetry family is a tolerance, and it is the one
    number in a cavity search that a reader is entitled to change after the fact:
    it decides every label in the list, it is a property of the material rather
    than of the search, and no default can answer it -- see
    :mod:`cavitas.cavity.scan`. What it cannot be is a second search. The
    cavities, their radii and their positions are the same at every tolerance;
    only the partition over them moves, and that is about five milliseconds a
    rung.

    So the scene carries the whole ladder and the panel reads it. The alternative
    was a round trip for each move of a slider, which would have made the one
    number a reader most wants to sweep the one number they cannot sweep, and
    would have left a saved page unable to answer at all.

    ``index`` is the rung the labels in this document were written at, so a page
    opens on its own search's answer and a reader can find the way back to it.
    """
    if not cavities:
        return None
    settings = analysis.settings if analysis is not None else None
    symprec = 0.01 if settings is None else float(settings.label_symprec)
    rungs = grouping_ladder(
        structure,
        cavities,
        excluded_indices=excluded_indices,
        tolerances=(*PANEL_TOLERANCES, symprec),
        position_tolerance=0.1 if settings is None else float(settings.label_position_tolerance),
        angle_symprec=5.0 if settings is None else float(settings.label_angle_symprec),
    )
    return {
        "rungs": rungs,
        "index": min(
            range(len(rungs)), key=lambda place: abs(rungs[place]["symprec"] - symprec)
        ),
    }


def _guest_document(guest_controls: Iterable[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """Rigid-body pose metadata, keyed by the cavity label each guest sits in.

    ``source`` says where the pose came from, because it decides what the panel
    can offer to write down: a guest a search placed can be pinned with an
    ``insert_guest`` call, and one the structure arrived with can only be moved
    from where it was found. Anything that does not say is a placed guest, which
    is what every control was before an existing one could be edited.
    """
    return [
        {
            "source": str(control.get("source", "insertion")),
            "label": str(control["label"]),
            "sites": _ints(control["sites"]),
            # Only a sequence reads these: there a guest is turned about the
            # centre of mass of the frame on screen rather than about the body
            # the document carries, and weights are the part the browser cannot
            # work out for itself. A control written by hand may leave them out,
            # and the plain centroid stands in.
            **({"masses": _floats(control["masses"])} if "masses" in control else {}),
            "center": _floats(control["center"]),
            "angles": _floats(control["angles"]),
            "shift": _floats(control["shift"]),
            "bodyOffsets": [_floats(offset) for offset in control["bodyOffsets"]],
        }
        for control in guest_controls
    ]
