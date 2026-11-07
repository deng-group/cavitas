"""``cavitas.checks.run(view)``: the checks on what a view shows, as the agent channel asks for them."""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any

import numpy as np

from .policy import DEFAULT_POLICY, CheckPolicy
from .runner import run_checks


def _arrays(view: Any) -> tuple[list[str], np.ndarray, np.ndarray, tuple[bool, bool, bool]]:
    """Symbols, lattice rows, the first frame's cartesian and the periodic axes of the view's structure."""
    from ..site_arrays import site_symbols

    structure = getattr(view, "structure", None)
    if structure is not None and hasattr(structure, "get_chemical_symbols"):
        periodic = tuple(bool(axis) for axis in structure.pbc)
        return structure.get_chemical_symbols(), np.asarray(structure.cell[:]), structure.get_positions(), periodic
    if structure is not None:
        periodic = tuple(bool(axis) for axis in structure.pbc)
        return site_symbols(structure), structure.lattice.matrix, structure.cart_coords, periodic
    document = getattr(view, "document", None) or {}
    if not document.get("sites") or not document.get("lattice"):
        raise ValueError("this view carries no structure and no sites, so there is nothing to check")
    from ..studio.structures import _base_structure

    base = _base_structure(document)
    return site_symbols(base), base.lattice.matrix, base.cart_coords, (True, True, True)


def _frames(view: Any, first: np.ndarray) -> Iterable[np.ndarray]:
    """Every frame the view's document carries, or the structure alone."""
    from ..studio.structures import frame_coordinates

    frames = (getattr(view, "document", None) or {}).get("frames")
    if not frames:
        yield first
        return
    for index in range(int(frames["count"])):
        yield frame_coordinates(view.document, index)


def run(
    view: Any,
    names: Iterable[str] | None = None,
    *,
    policy: CheckPolicy = DEFAULT_POLICY,
    bonding: Any = None,
) -> list[dict[str, Any]]:
    """Every chosen check on every frame the view carries, each finding ``{check, severity, message, evidence}``.

    Bonds are perceived with the rule the view was built with, unless ``bonding`` names another. Evidence is a list
    of :class:`cavitas.agent.identity.Selection` of the view's own run.
    """
    from ..identity import view_run

    symbols, lattice, first, periodic = _arrays(view)
    rule = bonding if bonding is not None else (getattr(view, "_build", None) or {}).get("bonding")
    found = run_checks(
        symbols, lattice, _frames(view, np.asarray(first)), run=view_run(view),
        names=names, policy=policy, bonding=rule, periodic=periodic,
    )
    return [finding.record() for finding in found]
