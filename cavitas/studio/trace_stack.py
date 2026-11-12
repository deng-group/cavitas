"""A trace's layers stacked into one structure: the moving bodies brought home, each layer's recession and its outline."""

from __future__ import annotations

import hashlib
from collections.abc import Mapping
from typing import Any, Iterable, Sequence

import numpy as np

from ..topology import Bond, periodic_topology
from .trajectory import FrameSet


#: What the earliest ghost looks like at full recession, as a fraction of the
#: final frame's.
#:
#: **Opacity is not in the ramp, and that is the point.** A translucent ghost
#: over a solid structure does not read as a layer behind it; it reads as both
#: molecules at once, and two of them crossing read as neither. Fog recedes a
#: layer while leaving it opaque -- it is drawn solid, in the colour something
#: that far away would be -- so a near layer hides a far one the way a near
#: thing does, and every layer stays a molecule somebody can follow. Size ramps
#: with it because thinning the representation is the other half of the same
#: trick, and it stops short of small enough to stop reading as the same atom.
#:
#: **Size is not in the ramp either.** Shrinking a layer is the thinning trick
#: the NMR-ensemble convention uses, and on a molecule it costs more than it
#: buys: an atom drawn smaller is no longer the same atom, the picture stops
#: being comparable with every other figure of that structure, and a reader
#: measuring a distance off the page measures a lie. Every layer is drawn at the
#: size the scene draws that element.
#:
#: Both are still there for whoever wants them -- ``ghost={"opacity": 0.3}``,
#: ``ghost={"scale": 0.8}`` -- because a very open framework is the case where
#: seeing through is what a reader needs. They are choices, not the default.
FULL_RECESSION = {"opacity": 1.0, "scale": 1.0, "fog": 3.0}

#: The name every ghost silhouette shares when the outline is drawn merged.
MERGED_GROUP = "trace"


def _recession(ghost: float | Mapping[str, Any]) -> dict[str, float]:
    """The earliest ghost's departure from the final frame, by name."""
    if isinstance(ghost, Mapping):
        unknown = sorted(set(ghost) - set(FULL_RECESSION))
        if unknown:
            raise ValueError(
                f"ghost= was given {', '.join(repr(key) for key in unknown)}, which it does not "
                f"understand. It takes {', '.join(sorted(FULL_RECESSION))}, or a single number"
            )
        return {key: float(ghost.get(key, FULL_RECESSION[key])) for key in FULL_RECESSION}
    amount = float(ghost)
    if not 0.0 <= amount <= 1.0:
        raise ValueError(f"ghost= is how far the earliest layer recedes, from 0 to 1, not {amount}")
    return {key: 1.0 + (value - 1.0) * amount for key, value in FULL_RECESSION.items()}


def _ramp(earliest: dict[str, float], count: int) -> list[dict[str, float]]:
    """One layer's style per ghost, running from the earliest up to the final."""
    if count == 1:
        return [{key: 1.0 for key in earliest}]
    return [
        {key: value + (1.0 - value) * step / (count - 1) for key, value in earliest.items()}
        for step in range(count)
    ]


def _bodies(moving: Sequence[int], perceived: Iterable[Bond]) -> list[tuple[list[int], bool]]:
    """The moving atoms grouped into bodies, each said to be free or anchored.

    A body with no bond leaving the moving set is a guest: carrying it across a
    face moves a whole molecule and changes nothing about its geometry. A body
    bonded into the framework is not free at any price -- its sticks would
    stretch a lattice vector -- so it stays where the sequence put it.

    Indices are positions in ``moving``, which is how the layers are numbered.
    """
    place = {int(site): index for index, site in enumerate(moving)}
    parent = list(range(len(moving)))

    def root(index: int) -> int:
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index

    anchored = set()
    for first, second, _image in perceived:
        left, right = place.get(int(first)), place.get(int(second))
        if left is None and right is None:
            continue
        if left is None or right is None:
            anchored.add(right if left is None else left)
            continue
        parent[root(left)] = root(right)
    bodies: dict[int, list[int]] = {}
    for index in range(len(moving)):
        bodies.setdefault(root(index), []).append(index)
    held = {root(index) for index in anchored}
    return [(members, key not in held) for key, members in bodies.items()]


def _homing(
    frames: FrameSet,
    moving: Sequence[int],
    shown: Sequence[int],
    perceived: Iterable[Bond],
    home: bool | Sequence[int],
) -> np.ndarray:
    """How far each moving atom is carried to sit in the one cell being drawn.

    See :func:`~cavitas.studio.periodic_context.occupied_image` for the rule; a
    body is carried by whole lattice vectors or not at all, so nothing here
    changes a distance, an angle or a bond.
    """
    from .periodic_context import occupied_image

    offsets = np.zeros((len(moving), 3))
    if home is False or home is None:
        return offsets
    lattice = np.asarray(frames.reference.lattice.matrix, dtype=float)
    drawn = [frames.reference_index, *[int(index) for index in shown]]
    stated = None
    if home is not True:
        stated = [int(value) for value in home]
        if len(stated) != 3:
            raise ValueError(f"home= is a lattice image, so it has three components, not {len(stated)}")
    for members, free in _bodies(moving, perceived):
        if not free:
            continue
        sites = [int(moving[index]) for index in members]
        image = stated if stated is not None else occupied_image(
            frames.positions[np.ix_(drawn, sites)], lattice
        )
        offsets[members] = -np.asarray(image, dtype=float) @ lattice
    return offsets


def _reconstruct(document: dict[str, Any]) -> None:
    """Give the scene the periodic context that completes it across a face.

    A structure drawn as one cell stops at its faces, and a wall that stops is
    read as a hole. The viewer fills those in from supplemental copies, but the
    envelope they are chosen against is prepared by whoever built the scene --
    playback does it for a band, a selection does it for a set, and a document
    assembled here has to do it too or the picture arrives with its edges cut.

    One frame, so the envelope is the coordinates themselves, and no rigid units:
    nothing in a still sweeps anywhere.
    """
    from .periodic_context import envelope

    coordinates = np.asarray([[site["cartesian"] for site in document["sites"]]], dtype=float)
    lattice = np.asarray(document["lattice"]["matrix"], dtype=float)
    context = envelope(coordinates, lattice, ())
    context.update(
        id=hashlib.sha256(coordinates.tobytes()).hexdigest()[:20],
        index=0,
        tracks=list(range(len(document["sites"]))),
        required=[],
    )
    for bond in document.get("crossBonds", ()):
        context["required"].extend(
            [
                {"site": bond["end"], "image": bond["image"]},
                {"site": bond["start"], "image": [-value for value in bond["image"]]},
            ]
        )
    document["periodicContext"] = context


def _flattened(
    frames: FrameSet,
    *,
    moving: Sequence[int],
    shown: Sequence[int],
    ghost: float | Mapping[str, Any],
    outline: str,
    start: bool,
    home: bool | Sequence[int],
    bonding: Any,
    bonds: Iterable[Bond] | None,
) -> tuple[Any, dict[str, Any], list[Bond], tuple[int, ...]]:
    """One structure holding every atom once, and every position of the movers."""
    from pymatgen.core import Structure

    reference = frames.positions[frames.reference_index].copy()
    symbols = list(frames.symbols)
    guests = set(int(index) for index in frames.guest_indices)

    # Perceived against the coordinates this picture actually draws, not the
    # ones the file stored. Reassembly has already moved whole molecules by a
    # lattice vector, so a bond that crossed a face in the file does not cross
    # one here, and its recorded image would send the stick to the wrong cell.
    assembled = Structure(frames.reference.lattice, list(frames.symbols), reference, coords_are_cartesian=True)
    # A named guest's close pairs with the framework are contacts, as everywhere else, not sticks.
    perceived = periodic_topology(
        assembled, bonding=bonding, bonds=None if bonds is None else tuple(bonds), separate_indices=frames.guest_indices
    ).bonds
    # One cell is drawn, so a body that spends the sequence in the next one is
    # carried into this one first -- before anything is copied, so that every
    # layer of it moves together and the reference position it is measured from
    # moves with them.
    carried = _homing(frames, moving, shown, perceived, home)
    reference[list(moving)] += carried
    coordinates = [reference]

    # The reference frame's own movers are the first layer, drawn from the sites
    # already in the structure rather than from copies of them.
    styles = _ramp(_recession(ghost), len(shown) + 1)
    parts: dict[str, Any] = {}
    layer_bonds: list[Bond] = list(perceived)
    if start:
        parts[f"frame {frames.reference_index}"] = {
            "sites": [int(site) for site in moving],
            **_layer_style(styles[0], outline, 0),
        }
    else:
        # Hidden rather than cut out: taking the sites away would renumber every
        # index after them, and the bonds that reached them would have to be
        # found again by hand. Their sticks go with them, so nothing is left
        # reaching into a place where an atom is no longer drawn.
        parts[f"frame {frames.reference_index}"] = {
            "sites": [int(site) for site in moving],
            "opacity": 0.0,
            "stick_radius": 0.0,
            "periodic_opacity": 0.0,
            "edge": False,
        }
        held = set(int(site) for site in moving)
        layer_bonds = [bond for bond in layer_bonds if bond[0] not in held and bond[1] not in held]
        # Hidden, and with their sticks gone, they are no longer framework atoms
        # that happen to have no bond -- which is a finding the bond check is
        # right to make about every atom except these.
        guests.update(held)
    for layer, (index, style) in enumerate(zip(shown, styles[1:], strict=True), start=1):
        first = len(symbols)
        placed, joined = _layer(frames, index, moving, carried, bonding, bonds)
        coordinates.append(placed)
        symbols.extend(frames.symbols[site] for site in moving)
        # Every copied layer counts as a guest, which is what the word means
        # here: not part of the framework. It is also what keeps the bond check
        # honest -- a moving oxygen whose neighbours stayed put has no stick to
        # draw, and a framework atom with no bond is a finding while an overlay
        # atom with none is the design.
        guests.update(range(first, first + len(moving)))
        layer_bonds.extend((first + a, first + b, (0, 0, 0)) for a, b in joined)
        parts[f"frame {index}"] = {
            "sites": list(range(first, first + len(moving))),
            **_layer_style(style, outline, layer),
        }
    lattice = frames.reference.lattice
    structure = Structure(lattice, symbols, np.concatenate(coordinates), coords_are_cartesian=True)
    return structure, parts, layer_bonds, tuple(sorted(guests))


def _layer(
    frames: FrameSet,
    index: int,
    moving: Sequence[int],
    carried: np.ndarray,
    bonding: Any,
    bonds: Iterable[Bond] | None,
) -> tuple[np.ndarray, list[tuple[int, int]]]:
    """One layer's movers with every body whole, and the bonds its own frame has between them.

    A layer is drawn with no periodic copies, so a bond in it is a stick in
    plain cartesian space and only joins its atoms if they stand at the shortest
    image of each other. The walk keeps them there between frames that differ
    by a small step, but nothing promises a step is small, so each body is
    joined again here along its bonds and then put back, by a whole lattice
    vector, where the walk had it. The bonds are this frame's, not the
    reference's: a hydrogen the band pulls off its carbon is drawn off it.
    A bond that still cannot close at the shortest image, round a chain that
    runs through the whole cell, is left out rather than drawn across it.

    Indices are positions in ``moving``, which is how the layers are numbered.
    """
    from ase.geometry import find_mic
    from pymatgen.core import Structure

    lattice = np.asarray(frames.reference.lattice.matrix, dtype=float)
    walked = frames.positions[index][list(moving)] + carried
    frame = Structure(frames.reference.lattice, list(frames.symbols), frames.positions[index], coords_are_cartesian=True)
    perceived = periodic_topology(
        frame, bonding=bonding, bonds=None if bonds is None else tuple(bonds), separate_indices=frames.guest_indices
    ).bonds
    within = {int(site): place for place, site in enumerate(moving)}
    shown = frames.present[index]
    pairs = []
    neighbours: dict[int, list[int]] = {place: [] for place in range(len(moving))}
    for first, second, _image in perceived:
        if first in within and second in within and shown[first] and shown[second]:
            pairs.append((within[first], within[second]))
            neighbours[within[first]].append(within[second])
            neighbours[within[second]].append(within[first])

    placed = walked.copy()
    reached: set[int] = set()
    for root in range(len(moving)):
        if root in reached:
            continue
        reached.add(root)
        body = [root]
        for here in body:
            for there in neighbours[here]:
                if there not in reached:
                    reached.add(there)
                    step, _ = find_mic(walked[there] - walked[here], lattice)
                    placed[there] = placed[here] + step
                    body.append(there)
        offset = walked[body].mean(axis=0) - placed[body].mean(axis=0)
        nearest, _ = find_mic(offset, lattice)
        placed[body] += offset - nearest

    joined = []
    for first, second in pairs:
        _shortest, length = find_mic(placed[second] - placed[first], lattice)
        if np.linalg.norm(placed[second] - placed[first]) <= float(length) + 1e-6:
            joined.append((first, second))
    return placed, joined


def _layer_style(style: Mapping[str, float], outline: str, stack: int) -> dict[str, Any]:
    """One layer's whole appearance: how far it has receded, and how it is traced."""
    from .web import settings_schema

    size = float(settings_schema()["properties"]["atomScale"].get("default", 0.5))
    drawn: dict[str, Any] = {
        # Painted over the scene in turn rather than into it, so each position
        # of the molecule lands on the page whole instead of being cut up by
        # whatever it stands behind.
        "stack": stack,
        "opacity": round(float(style["opacity"]), 4),
        "atom_scale": round(size * float(style["scale"]), 4),
        "fog": round(float(style["fog"]), 4),
        # A layer's periodic copies are the same layer again at every face,
        # which is a picture of the cell rather than of the motion.
        "periodic_opacity": 0.0,
    }
    if outline == "none":
        return {**drawn, "edge": False}
    if outline == "merged":
        return {**drawn, "edge": True, "edge_group": MERGED_GROUP}
    return {**drawn, "edge": True}
