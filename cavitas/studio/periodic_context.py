"""A sequence's continuous coordinates and common periodic display envelope.

Only integer lattice images change. Stored fractional coordinates remain the
source structure; the scene's Cartesian coordinates describe its display.
"""

import hashlib
import warnings
from copy import deepcopy

import numpy as np
from ase.geometry import find_mic
from pymatgen.core import Structure

from .correspondence import SequenceCutWarning, correspond, fit_rigid
from .frame_motion import unit_travel
from ..site_arrays import held_coordinates
from .records import RECORDS_FROM_SITES
from .stream_whole import WHOLE_FROM_SITES
from ..topology import periodic_topology


def retain_sequence(previous, document):
    """Keep a member's sequence identity when cavity analysis rebuilds it.

    Analysis adds cavity labels and guest controls, but must not reset the
    integer lattice images chosen for the whole band. Check the source sites
    before transferring anything: inserting atoms creates a different scene.
    """
    if not previous or not any(k in previous for k in ("periodicContext", "selectionIndex", "frames")):
        return
    old, new = previous["sites"], document["sites"]
    if ([s["symbol"] for s in old] != [s["symbol"] for s in new]
            or not np.allclose(previous["lattice"]["matrix"], document["lattice"]["matrix"], atol=1e-8, rtol=0)
            or not np.allclose([s["fractional"] for s in old], [s["fractional"] for s in new], atol=1e-8, rtol=0)):
        return
    _move_document(document, np.asarray([s["cartesian"] for s in old]))
    for key in ("periodicContext", "selectionIndex", "selectionCut", "frames", "properties"):
        if key in previous:
            document[key] = deepcopy(previous[key])


def _move_document(document, coordinates):
    lattice = np.asarray(document["lattice"]["matrix"])
    old = np.asarray([s["cartesian"] for s in document["sites"]])
    shifts = np.rint((coordinates - old) @ np.linalg.inv(lattice)).astype(int)
    for site, xyz in zip(document["sites"], coordinates):
        site["cartesian"] = xyz.tolist()
    bonds, cross = [], []
    for bond in [*document.get("bonds", []), *document.get("crossBonds", [])]:
        image = np.asarray(bond.get("image", [0, 0, 0])) + shifts[bond["start"]] - shifts[bond["end"]]
        updated = {**bond, "image": image.tolist()}
        if image.any():
            cross.append(updated)
        else:
            updated.pop("image", None)
            bonds.append(updated)
    document["bonds"], document["crossBonds"] = bonds, cross
    for bond in document.get("declined", []):
        image = np.asarray(bond.get("image", [0, 0, 0])) + shifts[bond["start"]] - shifts[bond["end"]]
        bond["image"] = image.tolist()
    for guest in document.get("guests", []):
        offset = (coordinates - old)[guest["sites"]].mean(0)
        guest["center"] = (np.asarray(guest["center"]) + offset).tolist()
    for poly in document.get("polyhedra", []):
        offset = shifts[poly["site"]] @ lattice
        poly["vertices"] = (np.asarray(poly["vertices"]) + offset).tolist()
        if "corners" in poly:
            corners = np.asarray(poly["corners"], dtype=int).reshape(-1, 4)
            corners[:, 1:] += shifts[poly["site"]] - shifts[corners[:, 0]]
            poly["corners"] = corners.tolist()


def _turns(first, second, units):
    moves = []
    for unit in units:
        sites = list(unit)
        move = fit_rigid(first[sites], second[sites], sites)
        if move:
            moves.append({"sites": sites, "quaternion": list(move.quaternion),
                          "start": list(move.start_center), "end": list(move.end_center)})
    return moves


#: How many site positions the opening of a served run reads to learn where its atoms go.
READ_AT_MOST = 20_000_000

#: How many atoms of no molecule a served run follows each on a path of its own.
LONE_MOST = 100_000


def envelope(positions, lattice, units):
    """Per-site bounds over endpoints and conservative rigid rotation sweeps."""
    inverse = np.linalg.inv(lattice)
    fractional = positions @ inverse
    flo, fhi = fractional.min(0), fractional.max(0)
    low, high = positions.min(0), positions.max(0)
    for unit in units:
        sites = list(unit)
        body = positions[:, sites]
        centers = body.mean(1)
        radius = np.linalg.norm(body - centers[:, None], axis=2).max()
        # The swept sphere contains every interpolation of a rotated body and
        # its endpoint residual; no sample-count assumption is needed.
        fcenters = centers @ inverse
        reach = radius * np.linalg.norm(inverse, axis=0)
        flo[sites] = np.minimum(flo[sites], fcenters.min(0) - reach)
        fhi[sites] = np.maximum(fhi[sites], fcenters.max(0) + reach)
        low[sites] = np.minimum(low[sites], centers.min(0) - radius)
        high[sites] = np.maximum(high[sites], centers.max(0) + radius)
    flo, fhi = _rows_sharing(flo, fhi)
    low, high = _rows_sharing(low, high)
    return {"fractionalLow": flo, "fractionalHigh": fhi,
            "low": low, "high": high, "units": [list(u) for u in units]}


def travelled(coordinates, matrix, reference, units, context):
    """Where the bodies of a served run go, written into ``context``, made from its first frame: a body is a molecule of
    ``units`` or any other atom. Returns the units its frames are placed by.

    Each body is followed along its own path, step by step by the minimum image. The bounds are widened to where it goes,
    a molecule's turned any way; one that travels a cell or more keeps the first frame's bounds and is named in
    ``context["travels"]``, for the page to draw in the cells it passes through (`spec/rendering/lattice-window.md`,
    "Bodies that travel"). An atom of no molecule that goes half a cell from where it began is a unit of its own in what
    is returned: near its first place it would jump a cell there.

    A run longer than :data:`READ_AT_MOST` positions is read every few frames, its last one always. The Cartesian bounds
    go: they were the first frame's, and nothing reads them. A run the page draws as points (:data:`WHOLE_FROM_SITES`) has
    no copies to lay out, and is not read.
    """
    count, sites = coordinates.shape[0], len(reference)
    if sites >= WHOLE_FROM_SITES:
        return units
    inverse = np.linalg.inv(matrix)
    members = np.array([site for unit in units for site in unit], dtype=int)
    sizes = np.array([len(unit) for unit in units], dtype=int)
    owner = np.repeat(np.arange(len(units)), sizes)
    starts = np.cumsum([0, *sizes[:-1]]) if len(units) else np.zeros(0, dtype=int)
    anchors = members[starts][owner] if len(units) else members
    start = np.asarray(reference, dtype=float) @ inverse
    path, least, most = start.copy(), np.zeros_like(start), np.zeros_like(start)
    for frame in sorted({*range(0, count, -(-count * sites // READ_AT_MOST)), count - 1}):
        placed = np.asarray(coordinates[frame], dtype=float) @ inverse
        if len(units):
            whole = placed[members] - np.round(placed[members] - placed[anchors])
            placed[members] = (np.add.reduceat(whole, starts, axis=0) / sizes[:, None])[owner]
            if frame == 0:
                path[members] = start[members] = (np.add.reduceat(start[members], starts, axis=0) / sizes[:, None])[owner]
        placed -= path
        placed -= np.round(placed)
        path += placed
        np.minimum(least, path - start, out=least)
        np.maximum(most, path - start, out=most)
    alone = np.ones(sites, dtype=bool)
    alone[members] = False
    lone = np.flatnonzero(alone & (np.maximum(-least, most) >= 0.5).any(axis=1))
    if len(lone) > LONE_MOST:
        least[lone], most[lone] = np.maximum(least[lone], -0.5), np.minimum(most[lone], 0.5)
        lone = lone[:0]
    units = (*units, *((int(site),) for site in lone))
    far = ((most - least) >= 1).any(axis=1)
    least[far] = most[far] = 0
    low, high = (np.asarray(context[key], dtype=float) for key in ("fractionalLow", "fractionalHigh"))
    context["fractionalLow"], context["fractionalHigh"] = _rows_sharing(low + least, high + most)
    travels = [list(unit) for unit in units if far[unit[0]]]
    if travels:
        context["travels"] = travels
    del context["low"], context["high"]
    return units


def _rows_sharing(low, high):
    """Both bounds as lists of rows, where a site's two rows hold the same bits they are one list.

    A site that never moves -- every site of a run streamed from its first
    frame -- has one bound, and holding it twice is a list and three floats a
    site for nothing. A large scene keeps them as arrays (:func:`_arrays_sharing`).
    """
    if len(low) >= RECORDS_FROM_SITES:
        return _arrays_sharing(low, high)
    lows, highs = low.tolist(), high.tolist()
    alike = (low.view(np.uint64) == high.view(np.uint64)).all(axis=1).tolist()
    return lows, [first if same else second for first, second, same in zip(lows, highs, alike)]


def _arrays_sharing(low, high):
    """A large scene's bounds as the arrays they are, one array where every row of both holds the same bits.

    As lists they were five Python objects a site: 340 MB at a million sites for the two pairs, held by the document
    for as long as it is served. The codec packs an array as it packs the list (`document_codec.pack_context`), and a
    large document is never written as JSON unpacked.
    """
    same = low.shape == high.shape and np.array_equal(
        np.ascontiguousarray(low).view(np.uint8), np.ascontiguousarray(high).view(np.uint8))
    return low, (low if same else high)


def occupied_image(positions, lattice):
    """The lattice image a body spends the most of a sequence inside.

    A sequence is unwrapped along itself, so a body that leaves through one face
    keeps going instead of reappearing at the opposite one. That is what makes
    the motion continuous, and it is what leaves the body standing outside the
    one cell anybody draws. Which cell it *belongs* in is then a question about
    where it spends its time, not about where it started: the image that holds
    the most frames of it is the cell a picture should be drawn around, and
    moving the body there by that many lattice vectors changes nothing about the
    motion except which copy of the framework it is read against.

    ``positions`` is ``(frames, sites, 3)`` in cartesian coordinates and the body
    is taken by its centre, so a molecule straddling a face counts once rather
    than once per atom. Ties go to the lower image, which keeps the answer the
    same from one run to the next.
    """
    centers = np.asarray(positions, dtype=float).mean(axis=1)
    images = np.floor(centers @ np.linalg.inv(np.asarray(lattice, dtype=float))).astype(int)
    found, counts = np.unique(images, axis=0, return_counts=True)
    return tuple(int(value) for value in found[int(np.argmax(counts))])


def prepare_selection(documents):
    """Attach context to each compatible contiguous run of embedded members.

    Lazy, ragged, changing-cell and ambiguous pairs stay ordinary selection
    cuts. A missing member never produces a purported whole-list envelope.
    Atom indices remain identities throughout every compatible run.
    """
    if len(documents) < 2 or any(d is None or d.get("frames") for d in documents):
        return
    for index, document in enumerate(documents):
        document["selectionIndex"] = index
    structures = [Structure(d["lattice"]["matrix"], [s["symbol"] for s in d["sites"]],
                            [s["cartesian"] for s in d["sites"]], coords_are_cartesian=True)
                  for d in documents]
    topologies = [periodic_topology(s, bonds=[(b["start"], b["end"], tuple(b.get("image", (0, 0, 0))))
                                            for b in [*d.get("bonds", []), *d["crossBonds"]]])
                  for s, d in zip(structures, documents)]
    start = 0
    matches = []
    for index in range(1, len(documents)):
        found = correspond(
            structures[index - 1],
            structures[index],
            topologies=tuple(topologies[index - 1:index + 1]),
        )
        if (
            found.cut
            or found.matched != len(structures[index])
            or len(structures[index - 1]) != len(structures[index])
        ):
            documents[index]["selectionCut"] = found.note or "atom membership changes"
            _prepare_run(documents[start:index], structures[start:index], topologies[start:index], matches, start)
            start, matches = index, []
        else:
            matches.append(found)
    _prepare_run(documents[start:], structures[start:], topologies[start:], matches, start)
    _warn_about_cuts(documents)


#: The most cut members a warning names before it says how many more.
_NAMED_CUTS = 3


def _warn_about_cuts(documents):
    """Say on the terminal that a set handed over as one sequence was split.

    The viewer labels the step, but a notebook cell that renders a band shows
    the label only to somebody already scrubbing across the join. A sequence
    that silently became three is the failure this warning exists to end.
    """
    cuts = [(index, document["selectionCut"])
            for index, document in enumerate(documents)
            if document is not None and document.get("selectionCut") and not _only_the_cell_changed(documents[index - 1], document)]
    if not cuts:
        return
    named = ", ".join(f"member {index} ({note})" for index, note in cuts[:_NAMED_CUTS])
    if len(cuts) > _NAMED_CUTS:
        named += f" and {len(cuts) - _NAMED_CUTS} more"
    warnings.warn(
        f"{len(cuts)} of {len(documents)} members do not continue the sequence before "
        f"them, so this set is drawn as {len(cuts) + 1} separate runs: {named}. A cut "
        "member keeps its own coordinates, and no atom is carried across the join.",
        SequenceCutWarning,
        stacklevel=3,
    )


def _only_the_cell_changed(before, after):
    """Whether two members are frames of one run whose cell changes: the same atoms in one order, which play on as one."""
    return before is not None and before["lattice"]["matrix"] != after["lattice"]["matrix"] and [site["symbol"] for site in before["sites"]] == [site["symbol"] for site in after["sites"]]


def _prepare_run(documents, structures, topologies, matches, start):
    # A run of one is not a sequence. Attaching a context to it would rewrite
    # its coordinates through the lattice for no gain, so the same member would
    # carry different last bits depending on whether it had a neighbour.
    if len(documents) < 2:
        return
    lattice = np.asarray(structures[0].lattice.matrix)
    count = len(structures[0])
    tracks = [np.arange(count)]
    coordinates = [held_coordinates(structures[0])[0]]
    units = [t.finite for t in topologies]
    incoming = [None]
    for index, match in enumerate(matches, 1):
        mapping = np.asarray(match.mapping, dtype=int)
        tracks.append(tracks[-1][mapping])
        before = coordinates[-1][mapping]
        current = held_coordinates(structures[index])[0]
        travel = current - before
        reduced, _ = find_mic(travel, lattice)
        for unit in units[index]:
            sites = list(unit)
            reduced[sites] = unit_travel(travel[sites], lattice)
        current = before + reduced
        coordinates.append(current)
        incoming.append({"mapping": mapping.tolist(), "turns": _turns(before, current, units[index]),
                         "step": {"rung": match.rung, "matched": count, "arrived": 0,
                                  "departed": 0, "worst": float(np.linalg.norm(reduced, axis=1).max()),
                                  "note": "", "describe": f"given {count}; whole molecules"}})
    canonical = np.stack([xyz[np.argsort(ids)] for xyz, ids in zip(coordinates, tracks)])
    bounds = envelope(canonical, lattice, units[0])
    key = hashlib.sha256(canonical.tobytes()).hexdigest()[:20]
    for index, (doc, xyz, ids) in enumerate(zip(documents, coordinates, tracks)):
        _move_document(doc, xyz)
        context = {key_: (np.asarray(value)[ids].tolist() if key_ != "units" else value)
                   for key_, value in bounds.items()}
        inverse_ids = np.argsort(ids)
        context["units"] = [[int(inverse_ids[i]) for i in unit] for unit in units[0]]
        context.update(id=key, index=start + index, tracks=ids.tolist(), incoming=incoming[index])
        doc["periodicContext"] = context
    # Completion atoms are part of the union even when that bond only crosses
    # a face in one frame. Store them in canonical identities, then localise.
    required = set()
    for doc, ids in zip(documents, tracks):
        for bond in doc["crossBonds"]:
            image = tuple(bond["image"])
            required.add((int(ids[bond["end"]]), image))
            required.add((int(ids[bond["start"]]), tuple(-x for x in image)))
    for doc, ids in zip(documents, tracks):
        inverse_ids = np.argsort(ids)
        doc["periodicContext"]["required"] = [
            {"site": int(inverse_ids[i]), "image": list(image)} for i, image in sorted(required)]


def prepare_trajectory(document, frames):
    context = envelope(frames.positions, np.asarray(frames.reference.lattice.matrix), frames.rigid_units)
    # A large scene's tracks are an array, as its bounds are (`_arrays_sharing`): a list was 42 MB at a million sites.
    tracks = np.arange(frames.site_count) if frames.site_count >= RECORDS_FROM_SITES else list(range(frames.site_count))
    context.update(id=hashlib.sha256(frames.positions.tobytes()).hexdigest()[:20], index=0, tracks=tracks, required=[])
    for bond in document["crossBonds"]:
        context["required"].extend([
            {"site": bond["end"], "image": bond["image"]},
            {"site": bond["start"], "image": [-x for x in bond["image"]]},
        ])
    document["periodicContext"] = context
