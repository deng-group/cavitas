"""The bonding a scene is drawn with: the rule and bond list it inherits from its search, and the order of each bond."""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from operator import index as integer_index
from typing import Any

import numpy as np

from ..bonding import DEFAULT, Bonding, resolve_bonding
from ..cavity.analysis import CavityAnalysis
from ..cavity.detection import Cavity
from ..site_arrays import site_symbols
from ..topology import Bond
from ..valence import perceive_bond_orders


def _scene_bonding(
    cavities: Iterable[Cavity] | None,
    bonding: Bonding | str | None,
) -> tuple[Bonding, CavityAnalysis | None]:
    """Inherit an analysis decision, refusing a contradictory explicit one."""
    analysis = cavities if isinstance(cavities, CavityAnalysis) else None
    inherited = analysis.settings.bonding if analysis is not None else None
    explicit = None if bonding is None else resolve_bonding(bonding)
    if inherited is not None and explicit is not None and inherited.sha256 != explicit.sha256:
        raise ValueError(
            "viewer bonding disagrees with the cavity analysis: "
            f"analysis {inherited.sha256}, viewer {explicit.sha256}"
        )
    return explicit or inherited or DEFAULT, analysis


def _scene_bonds(
    analysis: CavityAnalysis | None,
    bonds: Iterable[Bond] | None,
) -> tuple[Bond, ...] | None:
    inherited = analysis.settings.bonds if analysis is not None else None
    explicit = None if bonds is None else tuple(bonds)
    if inherited is not None and explicit is not None and inherited != explicit:
        raise ValueError("viewer bonds disagree with the explicit bonds in the cavity analysis")
    return explicit if explicit is not None else inherited


BondOrder = tuple[int, int, tuple[int, int, int], int] | tuple[int, int, int]


def _positive_image(image: tuple[int, int, int]) -> bool:
    return next((component > 0 for component in image if component), False)


def _bond_order_entry(
    place: int, raw: Any
) -> tuple[int, int, tuple[int, int, int] | None, int]:
    """One entry read out, with ``None`` for an image the caller left unsaid."""
    try:
        parts = tuple(raw)
    except TypeError as exc:
        raise ValueError(
            f"bond_orders[{place}] must be (first, second, image, order) or (first, second, order)"
        ) from exc
    if len(parts) == 4:
        first_raw, second_raw, image_raw, order_raw = parts
    elif len(parts) == 3:
        first_raw, second_raw, order_raw = parts
        image_raw = None
    else:
        raise ValueError(
            f"bond_orders[{place}] must be (first, second, image, order) or (first, second, order)"
        )
    try:
        first, second = integer_index(first_raw), integer_index(second_raw)
    except TypeError as exc:
        raise ValueError(f"bond_orders[{place}] site indices must be integers") from exc
    image = None
    if image_raw is not None:
        try:
            components = tuple(image_raw)
        except TypeError as exc:
            raise ValueError(f"bond_orders[{place}] image must contain three integers") from exc
        if len(components) != 3:
            raise ValueError(f"bond_orders[{place}] image must contain three integers")
        try:
            image = tuple(integer_index(value) for value in components)
        except TypeError as exc:
            raise ValueError(f"bond_orders[{place}] image must contain three integers") from exc
    if isinstance(order_raw, bool):
        raise ValueError(f"bond_orders[{place}] order must be one of 1, 2, 3 or 4")
    try:
        order = integer_index(order_raw)
    except TypeError as exc:
        raise ValueError(f"bond_orders[{place}] order must be one of 1, 2, 3 or 4") from exc
    if order not in (1, 2, 3, 4):
        raise ValueError(f"bond_orders[{place}] order must be one of 1, 2, 3 or 4")
    return first, second, image, order


def _sole_bond(place: int, available: set[Bond], first: int, second: int) -> Bond:
    """The one bond joining a pair of sites, whichever image it is drawn in.

    A pair named without an image is the spelling that survives a guest moving:
    the same bond of the same molecule is ``(0, 0, 0)`` in one frame and
    ``(-1, 0, 0)`` in the next, and a list written for one frame would be
    refused on the other.
    """
    ends = (min(first, second), max(first, second))
    found = sorted(bond for bond in available if bond[:2] == ends)
    if not found:
        raise ValueError(
            f"bond_orders[{place}] names sites {(first, second)}, which are not bonded in the "
            "scene topology"
        )
    if len(found) > 1:
        images = ", ".join(str(bond[2]) for bond in found)
        raise ValueError(
            f"bond_orders[{place}] names sites {(first, second)}, which are bonded in more than "
            f"one periodic image ({images}), so the order would be ambiguous. Name the image: "
            f"({first}, {second}, {found[0][2]}, order)"
        )
    return found[0]


#: Read the multiple bonds off the topology rather than being told them.
PERCEIVE_BOND_ORDERS = "perceive"


def _stated_orders(value: Any) -> Any:
    """A stored ``bond_orders`` read back: a spelling stays, a list becomes a tuple."""
    return value if value is None or isinstance(value, str) else tuple(value)


def _bond_order_map(
    structure: Any,
    values: Iterable[Any] | str | None,
    topology: Any,
    symbols: Sequence[str] | None = None,
) -> dict[Bond, int]:
    """The display-only bond orders, perceived or as the caller stated them."""
    if values is None:
        return {}
    if isinstance(values, str):
        if values != PERCEIVE_BOND_ORDERS:
            raise ValueError(
                f"bond_orders={values!r} is not a spelling; pass "
                f"{PERCEIVE_BOND_ORDERS!r}, a list of (first, second, order), or None"
            )
        units = [unit for unit in topology.finite if len(unit) > 1]
        in_unit = np.zeros(len(structure), dtype=bool)
        in_unit[[site for unit in units for site in unit]] = True
        within = topology.table[in_unit[topology.table[:, 0]] & in_unit[topology.table[:, 1]]]
        return perceive_bond_orders(
            site_symbols(structure) if symbols is None else symbols,
            [(first, second, (a, b, c)) for first, second, a, b, c in within.tolist()],
            units,
        )
    available = set(topology.bonds)
    result: dict[Bond, int] = {}
    for place, raw in enumerate(values):
        first, second, image, order = _bond_order_entry(place, raw)
        if first < 0 or first >= len(structure) or second < 0 or second >= len(structure):
            raise IndexError(
                f"bond_orders[{place}] site indices {(first, second)} are outside a structure "
                f"with {len(structure)} sites"
            )
        if first == second and (image is None or not any(image)):
            raise ValueError(f"bond_orders[{place}] joins site {first} to itself in the same cell")
        if image is None:
            bond = _sole_bond(place, available, first, second)
        else:
            if second < first or (first == second and not _positive_image(image)):
                first, second = second, first
                image = tuple(-value for value in image)
            bond = (first, second, image)
            if bond not in available:
                raise ValueError(
                    f"bond_orders[{place}] names {bond}, which is not a bond in the scene topology"
                )
        if bond in result:
            raise ValueError(f"bond_orders[{place}] duplicates {bond}")
        result[bond] = order
    return result
