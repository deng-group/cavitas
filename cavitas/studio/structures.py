"""The structure as the panel currently has it, as an object rather than a file.

A browser download is the right way to keep a picture and the wrong way to
continue a calculation: the file lands beside the browser, which over a tunnel is
not the machine holding the interpreter. These two functions are the other route
— the same structure, handed straight to whichever library the next step wants.

Nothing here talks to a browser. What arrives is a state the panel reported and a
document it was built from; see :mod:`cavitas.studio.transport` for how the two
meet.
"""

from __future__ import annotations

import base64
from typing import Any, Mapping, Sequence

import numpy as np

from ..guest.geometry import rotation_from_angles
from .contacts import guest_positions


def posed_structure(
    document: Mapping[str, Any],
    poses: Mapping[str, Mapping[str, Sequence[float]]],
    structure: Any | None = None,
) -> Any:
    """The framework with every guest moved to the pose the panel reports.

    ``structure`` is the object the scene was built from. It is applied to rather
    than rebuilt whenever it is available, because a document carries element
    symbols and a structure carries species — oxidation states, site properties,
    partial labels — and none of that survives a round trip through JSON.

    A pose is a fresh rotation of the body the search recorded, so re-applying
    the pose a search reported returns the guest exactly to where it left it.
    """
    result = _base_structure(document) if structure is None else structure.copy()
    if len(result) != len(document["sites"]):
        raise ValueError("this structure is not the one the scene document describes")
    for guest in document["guests"]:
        pose = poses.get(guest["label"])
        if pose is None:
            continue
        placed = guest_positions(guest, pose["angles"], pose["shift"])
        for site, position in zip(guest["sites"], placed):
            # Moved by the difference rather than assigned, which keeps the
            # site's species and properties and lets pymatgen decide the
            # fractional coordinate. `to_unit_cell` stays off so a guest that
            # straddles a cell face comes out whole rather than cut in two.
            result.translate_sites(
                [site], position - np.asarray(result[site].coords), frac_coords=False, to_unit_cell=False
            )
    return result


def _base_structure(document: Mapping[str, Any]) -> Any:
    """Rebuild a bare structure from the document, for a viewer given no object."""
    from pymatgen.core import Lattice, Structure

    lattice = Lattice(np.asarray(document["lattice"]["matrix"], dtype=float))
    return Structure(
        lattice,
        [site["symbol"] for site in document["sites"]],
        [site["fractional"] for site in document["sites"]],
    )


def to_ase(structure: Any) -> Any:
    """The same structure as an ``ase.Atoms``."""
    from pymatgen.io.ase import AseAtomsAdaptor

    return AseAtomsAdaptor.get_atoms(structure)


def frame_coordinates(document: Mapping[str, Any], index: int) -> np.ndarray:
    """One frame of a sequence, as the ``(sites, 3)`` cartesian block it rides as.

    The numbers are the ones the page draws: unwrapped, so a molecule crossing a
    cell face is whole, and rebased onto the reference frame the rest of the
    scene document describes.
    """
    frames = document.get("frames")
    if not frames:
        raise ValueError("this scene carries no frames")
    count = int(frames["count"])
    sites = int(frames["sites"])
    packed = np.frombuffer(base64.b64decode(frames["positions"]), dtype=np.float32)
    positions = packed.reshape(count, sites, 3)
    if not 0 <= index < count:
        raise IndexError(f"frame {index} is outside this sequence of {count}")
    return np.asarray(positions[index], dtype=float)


def frame_structure(
    document: Mapping[str, Any],
    poses: Mapping[str, Mapping[str, Sequence[float]]],
    structure: Any | None = None,
    index: int = 0,
) -> Any:
    """One image of a sequence, with every guest where the panel now has it.

    A scene carrying frames is many structures behind one document, and the pose
    fields are read against the image on screen: that image's own arrangement is
    the guest's zero, so the angles say how far it has been turned from where
    that file had it and the offset how far it has been moved. This returns that
    image, adjusted -- never the reference frame, and never the file on disk,
    which nothing here writes to.

    A site the frame does not hold is left out of the result rather than parked
    at the pose the writer gave it, because a structure with an atom in it that
    the frame does not have is not that frame.
    """
    result = _base_structure(document) if structure is None else structure.copy()
    if len(result) != len(document["sites"]):
        raise ValueError("this structure is not the one the scene document describes")
    coordinates = frame_coordinates(document, index)
    for guest in document["guests"]:
        pose = poses.get(guest["label"])
        if pose is None:
            continue
        angles = np.asarray(pose["angles"], dtype=float)
        shift = np.asarray(pose["shift"], dtype=float)
        if not angles.any() and not shift.any():
            continue
        sites = list(guest["sites"])
        held = coordinates[sites]
        weights = guest.get("masses") or None
        center = np.average(held, axis=0, weights=weights)
        coordinates[sites] = center + shift + (held - center) @ rotation_from_angles(angles).T
    for site, position in enumerate(coordinates):
        result.translate_sites(
            [site], position - np.asarray(result[site].coords), frac_coords=False, to_unit_cell=False
        )
    absent = _absent_sites(document, index)
    if absent:
        result.remove_sites(absent)
    return result


def poses_on_frame(state: Mapping[str, Any], index: int) -> Mapping[str, Any]:
    """The poses one frame of a sequence carries, out of a panel's report.

    A pose belongs to the frame it was set on, and the report carries every
    frame's own record under ``framePoses``, keyed by frame index as a string. A
    page built before poses were kept per frame sends only ``poses``, which it
    applied to every frame, and that is what is read back from it.
    """
    frame_poses = state.get("framePoses")
    if isinstance(frame_poses, Mapping):
        own = frame_poses.get(str(index))
        return own if isinstance(own, Mapping) else {}
    return state.get("poses") or {}


def posed_frames(document: Mapping[str, Any], state: Mapping[str, Any], structure: Any | None = None) -> list[Any]:
    """Every image of a sequence, each with the guests its own frame was posed to."""
    count = int((document.get("frames") or {}).get("count", 0))
    if not count:
        raise ValueError("this scene carries no frames; take the one structure with to_pymatgen()")
    return [frame_structure(document, poses_on_frame(state, index), structure, index) for index in range(count)]


def _absent_sites(document: Mapping[str, Any], index: int) -> list[int]:
    """Which sites this frame does not hold, out of the presence mask it carries."""
    frames = document.get("frames") or {}
    mask = frames.get("present")
    if not mask:
        return []
    sites = int(frames["sites"])
    present = np.frombuffer(base64.b64decode(mask), dtype=np.uint8).reshape(-1, sites)
    return [site for site in range(sites) if not present[index][site]]
