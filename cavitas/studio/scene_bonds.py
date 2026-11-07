"""A scene's bonds as the document carries them: each drawn bond's length and its strain against a stated
reference, as records or as columns (`records.py`), and the sites of a set of elements.

Split from `document.py`, which builds the rest of the scene around them.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from typing import Any

import numpy as np

from ..native import native
from ..site_arrays import held_coordinates, site_codes
from ..topology import Bond
from .records import BondRecords


def _bond_documents(
    structure: Any,
    geometry: Any,
    topology: Any,
    symbols: Sequence[str],
    reference: Any | None,
    orders: Mapping[Bond, int],
    columns: bool = False,
    codes: np.ndarray | None = None,
) -> tuple[Sequence[dict[str, Any]], Sequence[dict[str, Any]]]:
    """The drawn bonds, each with length and strain against a stated reference; held as columns if ``columns``.

    ``codes`` is each site's element as its place in the sorted elements, when already in hand.
    """
    shifts = np.asarray(geometry.shifts)
    lattice = np.asarray(structure.lattice.matrix, dtype=float)
    side_by_side = geometry.bond_rows
    hopping = geometry.cross_rows
    plain = len(side_by_side)
    first = np.concatenate([side_by_side[:, 0], hopping[:, 0]]) if not columns or orders or reference is not None or native is None else None
    second = np.concatenate([side_by_side[:, 1], hopping[:, 1]]) if first is not None else None
    coordinates = np.asarray(geometry.coordinates)
    lengths = np.concatenate([
        _plain_lengths(coordinates, side_by_side),
        np.linalg.norm(coordinates[hopping[:, 1]] + hopping[:, 2:] @ lattice - coordinates[hopping[:, 0]], axis=1),
    ])

    def original_image(at: int) -> np.ndarray:
        """The image of bond ``at`` on the stored sites, before the drawn shifts moved them."""
        image = hopping[at - len(side_by_side), 2:] if at >= len(side_by_side) else np.zeros(3, dtype=np.int64)
        return image + shifts[second[at]] - shifts[first[at]]

    if reference is None:
        elements = sorted(set(symbols))
        of_site = site_codes(symbols, elements) if codes is None else codes
        if native is not None:
            strains = native.geometry.bond_strains(
                lengths,
                np.ascontiguousarray(side_by_side, dtype=np.int32).reshape(-1, 2),
                np.ascontiguousarray(hopping, dtype=np.int32).reshape(-1, 5),
                np.ascontiguousarray(of_site, dtype=np.uint16),
                len(elements),
            )
        else:
            pairs = np.minimum(of_site[first], of_site[second]) * len(elements) + np.maximum(of_site[first], of_site[second])
            strains = _pair_strains(lengths, pairs)
        del of_site
    else:
        matrix = np.asarray(reference.lattice.matrix, dtype=float)
        held = held_coordinates(reference)[0]
        baselines = np.asarray([
            float(np.linalg.norm(held[end] + original_image(at) @ matrix - held[start]))
            for at, (start, end) in enumerate(zip(first.tolist(), second.tolist()))
        ]).reshape(-1)
        with np.errstate(divide="ignore", invalid="ignore"):
            strains = np.where(baselines == 0, 0.0, lengths / baselines - 1.0)
    bond_orders = np.ones(len(lengths), dtype=np.uint8)
    if orders:
        ordered = {site for bond in orders for site in bond[:2]}
        for at in np.flatnonzero(np.isin(first, list(ordered))).tolist():
            key = (int(first[at]), int(second[at]), tuple(original_image(at).tolist()))
            bond_orders[at] = orders.get(key, 1)

    if columns:
        return (
            BondRecords(side_by_side, lengths[:plain], strains[:plain], bond_orders[:plain]),
            BondRecords(hopping[:, :2], lengths[plain:], strains[plain:], bond_orders[plain:], hopping[:, 2:]),
        )
    images = np.concatenate([np.zeros((plain, 3), dtype=np.int64), hopping[:, 2:]])
    inside: list[dict[str, Any]] = []
    crossing: list[dict[str, Any]] = []
    for start, end, image, length, strain, order in zip(
        first.tolist(), second.tolist(), images.tolist(), lengths.tolist(), strains.tolist(), bond_orders.tolist()
    ):
        entry = {"start": start, "end": end, "length": length, "strain": strain, "order": order}
        if any(image):
            entry["image"] = image
            crossing.append(entry)
        else:
            inside.append(entry)
    return inside, crossing


def _sites_of(symbols: Sequence[str], elements: Iterable[str], codes: np.ndarray | None = None) -> list[int]:
    """The sites whose element is one of ``elements``, in order; ``codes`` each site's place in the sorted elements."""
    names = sorted(set(symbols))
    wanted = np.isin(np.arange(len(names)), [names.index(element) for element in elements if element in names])
    return np.flatnonzero(wanted[site_codes(symbols, names) if codes is None else codes]).tolist()


def _plain_lengths(coordinates: np.ndarray, ends: np.ndarray) -> np.ndarray:
    """How long each bond drawn side by side is: the norm of the difference of its drawn ends."""
    if native is not None:
        return native.geometry.bond_lengths(
            np.ascontiguousarray(coordinates, dtype=np.float64), np.ascontiguousarray(ends, dtype=np.int32).reshape(-1, 2)
        )
    return np.linalg.norm(coordinates[ends[:, 1]] - coordinates[ends[:, 0]], axis=1)


def _pair_strains(lengths: np.ndarray, pairs: np.ndarray) -> np.ndarray:
    """Each bond's strain against the median length of its own element pair, zero where that median is zero: the
    Python oracle of ``geometry.bond_strains``."""
    baselines = np.empty(len(lengths))
    for pair in np.unique(pairs).tolist():
        chosen = pairs == pair
        baselines[chosen] = float(np.median(lengths[chosen]))
    with np.errstate(divide="ignore", invalid="ignore"):
        return np.where(baselines == 0, 0.0, lengths / baselines - 1.0)
