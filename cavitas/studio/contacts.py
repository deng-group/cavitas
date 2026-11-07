"""The collision margin the panel shows, and the reference it is checked against.

The panel answers "does this pose clash?" while an angle is being typed, so the
number has to be found in the browser: a round trip to Python for every keystroke
is not a readout, it is a wait. What travels into the scene document is therefore
the two things the browser cannot derive for itself — the van der Waals radius of
every element in the structure, and the collision scale — and the arithmetic is
repeated on the other side.

One quantity written twice is a drift risk, so this module holds the reference.
It is the same reduction as :func:`cavitas.guest.pose_search.pose_contacts`,
written against the scene document rather than against a pymatgen structure, and
the test suite pins it to that function. ``web/src/lib/contacts.ts`` is pinned to
this one in turn. Neither is the browser's fast path — that uses a cell list —
and both exist to say what the fast path has to agree with.
"""

from __future__ import annotations

from dataclasses import dataclass
from itertools import product
from typing import Any, Iterable, Mapping, Sequence

import numpy as np

from ..guest.geometry import _element_radius, rotation_from_angles

#: The lattice images a contact can come from. A guest sits inside the cell it
#: was placed in and its reach is a fraction of a cell edge, so the first shell
#: of images is every image that can ever set the margin. This is the shift set
#: ``pose_search.framework_index`` replicates over, and it is the same here so
#: the two answers cannot differ by an image.
_SHIFTS = np.asarray(list(product((-1, 0, 1), repeat=3)), dtype=float)


@dataclass(frozen=True, slots=True)
class PanelContact:
    """The tightest atom pair of one pose, as the panel reports it."""

    margin: float
    distance: float
    guest: str
    framework: str


def element_radii(symbols: Iterable[str]) -> dict[str, float]:
    """The radius each of a structure's elements, given site by site, contributes to a contact test.

    Read from the same place :mod:`cavitas.guest.pose_search` reads it, so a
    margin found in the browser and a margin found by an insertion search are
    measuring against the same atoms rather than against two radius tables.

    An element with no tabulated radius is left out rather than raised on. It is
    a readout, and losing one element of it is a smaller failure than refusing to
    draw the scene at all; the panel says the number is unavailable instead.
    """
    radii = {}
    for symbol in sorted(set(symbols)):
        try:
            radii[symbol] = _element_radius(symbol)
        except ValueError:
            continue
    return radii


def guest_positions(guest: Mapping[str, Any], angles: Sequence[float], shift: Sequence[float]) -> np.ndarray:
    """Where one guest's atoms sit at a pose, in the frame its search left it in.

    A pose is a fresh rotation of the recorded body followed by a shift of its
    centre, never a rotation composed onto the placed coordinates: composing
    would make typing an angle twice differ from typing it once.
    """
    rotation = rotation_from_angles(angles)
    center = np.asarray(guest["center"], dtype=float) + np.asarray(shift, dtype=float)
    return center + np.asarray(guest["bodyOffsets"], dtype=float) @ rotation.T


def _obstacle_points(
    document: Mapping[str, Any], label: str, poses: Mapping[str, Mapping[str, Sequence[float]]]
) -> tuple[np.ndarray, list[str], np.ndarray]:
    """Everything the named guest has to avoid, and the images it repeats over.

    The framework is taken from its fractional coordinates rather than from the
    cartesian ones the scene draws, because those have been shifted to keep
    molecules whole and a shifted atom would be replicated about the wrong
    origin. Every other guest is an obstacle too, at wherever the panel currently
    has it, which is what the sequential filling in ``insert_guest`` also does.

    Returns the obstacle points once (not replicated), their symbols, and the
    lattice-image offsets to shift them by; the caller walks the images without
    materialising a ``27 x N x 3`` array.
    """
    matrix = np.asarray(document["lattice"]["matrix"], dtype=float)
    guest_sites = {site for guest in document["guests"] for site in guest["sites"]}
    sites = document["sites"]
    base = [
        (np.asarray(sites[index]["fractional"], dtype=float) @ matrix, sites[index]["symbol"])
        for index in range(len(sites))
        if index not in guest_sites
    ]
    for guest in document["guests"]:
        if guest["label"] == label:
            continue
        pose = poses.get(guest["label"], {"angles": guest["angles"], "shift": guest["shift"]})
        placed = guest_positions(guest, pose["angles"], pose["shift"])
        base.extend((position, sites[site]["symbol"]) for site, position in zip(guest["sites"], placed))
    if not base:
        return np.empty((0, 3)), [], _SHIFTS @ matrix
    points = np.asarray([position for position, _symbol in base])
    return points, [symbol for _position, symbol in base], _SHIFTS @ matrix


def panel_margin(
    document: Mapping[str, Any],
    label: str,
    angles: Sequence[float],
    shift: Sequence[float],
    poses: Mapping[str, Mapping[str, Sequence[float]]] | None = None,
) -> PanelContact:
    """The tightest contact one guest makes at a pose, from the document alone.

    ``poses`` is where the panel currently has every *other* guest; the one being
    measured takes ``angles`` and ``shift`` directly. Omit it and the other
    guests stay where their search left them.
    """
    guest = next((entry for entry in document["guests"] if entry["label"] == label), None)
    if guest is None:
        raise KeyError(f"no guest sits in cavity {label!r}")
    contacts = document.get("contacts")
    if not contacts:
        raise ValueError("this scene document carries no contact radii")
    radii = contacts["radii"]
    scale = float(contacts["scale"])

    positions = guest_positions(guest, angles, shift)
    symbols = [document["sites"][site]["symbol"] for site in guest["sites"]]
    points, neighbours, offsets = _obstacle_points(document, label, poses or {})
    known = [index for index, symbol in enumerate(neighbours) if symbol in radii]
    points, neighbours = points[known], [neighbours[index] for index in known]
    if len(points) == 0:
        return PanelContact(float("inf"), float("inf"), "", "")
    neighbour_radii = np.asarray([radii[other] for other in neighbours])

    best = PanelContact(float("inf"), float("inf"), "", "")
    for position, symbol in zip(positions, symbols):
        if symbol not in radii:
            continue
        scale_sum = scale * (radii[symbol] + neighbour_radii)
        for offset in offsets:
            distances = np.linalg.norm(points + offset - position, axis=1)
            margins = distances - scale_sum
            closest = int(np.argmin(margins))
            if margins[closest] < best.margin:
                best = PanelContact(
                    float(margins[closest]), float(distances[closest]), symbol, neighbours[closest]
                )
    return best
