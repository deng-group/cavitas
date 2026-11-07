"""Measuring the pose a structure already had, rather than choosing a new one.

An insertion search answers "where could this guest go?". A dataset asks the
other question: "where *is* the guest, and how tight is it?" -- which is the
one somebody checking a training set is actually asking. The frames of a loaded
corpus already contain their guests, and inserting a fresh one into a frame
that has four is answering a question nobody asked.

So this measures what is there. The stored pose is its own reference: no search
reported an orientation for it, so ``rotation`` is the identity and the angles
are zero, and what is worth reporting is the margin, the closest contact, the
limiting element pair and the tilt tolerance of the molecule as it stands.

It returns an :class:`~cavitas.InsertionResult` -- the same record an insertion
produces, with ``pose_kind`` reading ``"existing"`` -- so everything downstream
of a pose works on a measured one unchanged: the OPTIMADE record, the viewer,
the recipe check. That equivalence is the point: a measured pose and a searched
one are the same kind of fact about a structure, differing only in how it got
there.
"""

from __future__ import annotations

from typing import Any

import numpy as np

from .geometry import Guest
from .insertion import SIGMA_SCALE, InsertionResult, SearchResolution, _tilt_tolerance
from .occupancy import ExistingGuest
from .pose_search import framework_index, pose_contacts
from ..cavity.detection import Cavity


def measure_guest(
    structure: Any,
    guest: ExistingGuest,
    *,
    cavity: Cavity | None = None,
    collision_scale: float = SIGMA_SCALE,
) -> InsertionResult:
    """Measure a guest the structure already holds, where it already sits.

    ``structure`` is the frame as it was read, guests and all. This guest's own
    sites are taken out of what it is measured against and **every other guest
    is left in**, because a neighbouring molecule is as much of an obstacle as
    a wall and the number is supposed to say how tight this pose is.

    ``cavity`` is the cavity to report it in, which the caller resolves from
    ``guest.label``; a guest sitting in no reported cavity is still measurable
    and gets an empty label.
    """
    if not guest.sites:
        raise ValueError("this guest has no sites, so there is nothing to measure")
    body = _rigid_body(structure, guest)
    others = structure.copy()
    others.remove_sites(sorted(guest.sites))
    index = framework_index(others)

    centre = np.asarray(guest.center, dtype=float) + np.asarray(guest.shift, dtype=float)
    positions = guest.positions(guest.angles, guest.shift)
    margins, distances, guests, frameworks = pose_contacts(
        index, positions[None, :, :], body, collision_scale
    )
    margin = float(margins[0])
    insertable = margin >= 0.0
    rotation = np.eye(3)
    tilt = (
        _tilt_tolerance(index, body, rotation, centre, collision_scale) if insertable else 0.0
    )
    reported = cavity if cavity is not None else _placeholder(structure, guest, centre)
    return InsertionResult(
        insertable=insertable,
        margin=margin,
        closest_contact=(float(distances[0]), str(guests[0]), str(frameworks[0])),
        # A stored guest is its own reference, so the axis is the body's own
        # principal axis and the angles are no turn at all.
        axis=tuple(float(value) for value in body.principal_axis),
        angles=tuple(float(value) for value in guest.angles),
        shift=tuple(float(value) for value in guest.shift),
        tilt_tolerance=tilt,
        resolution=SearchResolution(0.0, 0.0, 1, 1),
        # Nothing was searched, and saying zero is how the record says so
        # rather than reporting a grid nobody walked.
        translation_spacing=0.0,
        orientation_count=0,
        warnings=[],
        structure=structure,
        cavity=reported,
        rotation=rotation,
        translation=tuple(float(value) for value in centre),
        inserted_guest_indices=tuple(int(site) for site in guest.sites),
        guest_indices=tuple(int(site) for site in guest.sites),
        pose_kind="existing",
    )


def _rigid_body(structure: Any, guest: ExistingGuest) -> Guest:
    """The stored molecule as the rigid body the contact test measures.

    Built from the body frame rather than from the placed coordinates, because
    that frame is already reassembled: a molecule the file stored in two halves
    across a cell face has a centre of mass halfway across the cell, and a body
    built on that is a body no atom is near.
    """
    from ase import Atoms

    offsets = np.asarray(guest.body_offsets, dtype=float)
    atoms = Atoms(symbols=list(guest.symbols), positions=offsets)
    return Guest.from_value(atoms)


def _placeholder(structure: Any, guest: ExistingGuest, centre: np.ndarray) -> Cavity:
    """A cavity record for a guest that sits in none that was reported.

    It carries the guest's own centre and a zero radius, and says so with an
    empty label: a measured pose is still a fact about the structure, and
    dropping it because no cavity claimed it would lose the frames where the
    guest has wandered out of every void the search found.
    """
    fractional = np.mod(np.asarray(structure.lattice.get_fractional_coords(centre), dtype=float), 1.0)
    return Cavity(
        fractional_coords=tuple(float(value) for value in fractional),
        cartesian_coords=tuple(float(value) for value in centre),
        free_radius=0.0,
        nearest_site_index=-1,
        label=guest.label,
    )
