"""The rigid-body frame a placed guest can be edited in.

An insertion result says where a guest ended up, as a rotation and a
translation applied to the guest's own centre of mass. Editing that pose later
means re-applying a *different* rotation to the same body, not composing another
one onto the placed coordinates: composing would make typing an angle twice
differ from typing it once, and returning a field to its original value would
not return the guest to where the search left it.

So the placed positions are taken back into the body frame here, once. What
travels to the viewer is each atom's offset from the centre of mass with the
insertion rotation undone, alongside the angles and shift that reproduce the
pose as reported. Any later pose is then that body rotated afresh.

A guest that was already in the structure when it was read is described the same
way and edited by the same fields, with one difference the panel is told about
in ``source``: no search reported its orientation, so its zero is the structure
as it arrived rather than a pose that can be handed back to ``insert_guest``.
See :mod:`cavitas.guest.occupancy`.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any

from ..guest.insertion import InsertionResult, MultiInsertionResult
from ..guest.occupancy import ExistingGuest


def _masses(symbols: Iterable[str]) -> list[float]:
    """The atomic mass of each of a guest's atoms, in its own site order.

    A pose turns a guest about its centre of mass, and in a scene carrying
    frames the browser has to find that centre itself: the body frame a guest is
    turned in there is the one the frame on screen holds, and only the reference
    frame's travels in the document. Weights are what it lacks, so they travel.
    """
    from pymatgen.core import Element

    return [float(Element(symbol).atomic_mass) for symbol in symbols]


def insertion_guest_controls(result: InsertionResult | MultiInsertionResult) -> list[dict[str, Any]]:
    """Serialize editable rigid-pose metadata from a completed insertion.

    One entry per cavity that actually received a guest, keyed by that cavity's
    label. A result whose search placed nothing contributes nothing.
    """
    results = result.results if isinstance(result, MultiInsertionResult) else (result,)
    controls = []
    for item in results:
        if item.structure is None or not item.inserted_guest_indices:
            continue
        body_offsets = item.guest_body_offsets
        controls.append(
            {
                "source": "insertion",
                "label": item.cavity.label,
                "sites": list(item.inserted_guest_indices),
                "masses": _masses(
                    item.structure[index].specie.symbol for index in item.inserted_guest_indices
                ),
                "center": list(item.cavity.cartesian_coords),
                "angles": list(item.angles),
                "shift": list(item.shift),
                "bodyOffsets": body_offsets.tolist(),
            }
        )
    return controls


def existing_guest_controls(guests: Iterable[ExistingGuest]) -> list[dict[str, Any]]:
    """Serialize the guests a structure arrived with, in the same shape.

    Only the ones sitting in a reported cavity travel: the panel names a guest
    by the cavity it is in, and a molecule the cavity list cannot name has no
    row to be edited from. It is still drawn as a guest — being unnameable is
    not the same as being framework — which is why the caller keeps the site
    indices rather than reading them back off this list.
    """
    return [
        {
            "source": "structure",
            "label": guest.label,
            "sites": list(guest.sites),
            "masses": _masses(guest.symbols),
            "center": list(guest.center),
            "angles": list(guest.angles),
            "shift": list(guest.shift),
            "bodyOffsets": [list(offset) for offset in guest.body_offsets],
        }
        for guest in guests
        if guest.label
    ]
