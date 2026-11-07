"""Run the named checks over a structure or over every frame of a run."""

from __future__ import annotations

from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from typing import Any

import numpy as np

from ..bonding import Bonding, resolve_bonding
from . import frames as trajectory
from . import structure as single
from ..identity import Selection
from .findings import Finding
from .pairs import FrameBonds, cutoff_table, pair_rows, species_codes
from .policy import DEFAULT_POLICY, CheckPolicy


@dataclass(frozen=True, slots=True)
class Check:
    name: str
    severity: str
    description: str
    test: Callable[..., Any]
    against_first_frame: bool = False


CHECKS: dict[str, Check] = {
    check.name: check
    for check in (
        Check("atomic-overlap", "error", "two sites closer than the smaller covalent radius", single.atomic_overlap),
        Check("isolated-atom", "warning", "a site with no bond", single.isolated_atom),
        Check("over-coordinated", "error", "more bonds than the element holds", single.over_coordinated),
        Check("under-coordinated", "warning", "a carbon or nitrogen missing a neighbour", single.under_coordinated),
        Check("hydrogen-coordination", "error", "a hydrogen with no bond or more than one", single.hydrogen_coordination),
        Check("metal-coordination", "error", "a metal with a bond count it cannot hold", single.metal_coordination),
        Check("terminal-oxo", "warning", "an oxo on a metal that does not carry one", single.terminal_oxo),
        Check("broken-molecule", "error", "a molecule of the first frame in pieces", trajectory.broken_molecule, True),
        Check("stretched-bond", "warning", "a first-frame bond past its cutoff", trajectory.stretched_bond, True),
    )
}


def _chosen(names: Iterable[str] | None) -> list[Check]:
    if names is None:
        return list(CHECKS.values())
    names = list(names)
    unknown = [name for name in names if name not in CHECKS]
    if unknown:
        raise ValueError(f"no check named {', '.join(map(repr, unknown))}; the checks are {', '.join(CHECKS)}")
    return [CHECKS[name] for name in names]


def _findings(check: Check, run: str, frame: int, reports, limit: int) -> list[Finding]:
    found: list[Finding] = []
    more = 0
    for message, evidence in reports:
        if len(found) == limit:
            more += 1
            continue
        selections = tuple(Selection(run, frame, int(site), tuple(image)) for site, image in evidence)
        found.append(Finding(check.name, check.severity, message, selections))
    if more:
        found.append(Finding(check.name, check.severity, f"and {more} more at frame {frame}", ()))
    return found


def run_checks(
    symbols: Sequence[str],
    lattice: Any,
    frames: Iterable[np.ndarray],
    *,
    run: str,
    names: Iterable[str] | None = None,
    policy: CheckPolicy = DEFAULT_POLICY,
    bonding: Bonding | str | None = None,
    periodic: Sequence[bool] = (True, True, True),
) -> list[Finding]:
    """Every chosen check on every frame, in frame order and then check order.

    ``frames`` yields each frame's ``(sites, 3)`` cartesian angstroms, the first frame first; its bonds are what
    the trajectory checks hold later frames to. ``run`` is the run's identity (``spec/rust/columns.md``), carried
    by every selection.
    """
    chosen = _chosen(names)
    rule = resolve_bonding(bonding)
    symbols = np.asarray([str(symbol) for symbol in symbols])
    kinds, species = species_codes(symbols.tolist())
    table = cutoff_table(kinds, rule.cutoff)
    matrix = np.asarray(getattr(lattice, "matrix", lattice), dtype=np.float64)
    axes = tuple(bool(axis) for axis in periodic)
    start = None
    findings: list[Finding] = []
    for number, cartesian in enumerate(frames):
        cartesian = np.ascontiguousarray(cartesian, dtype=np.float64)
        if cartesian.shape != (len(symbols), 3):
            raise ValueError(f"frame {number} has shape {cartesian.shape}; every frame is ({len(symbols)}, 3)")
        rows = pair_rows(cartesian, matrix, axes, species, table)
        frame = FrameBonds(number, symbols, kinds, species, cartesian, matrix, axes, rows)
        if start is None:
            start = trajectory.reference(frame, table)
        for check in chosen:
            reports = check.test(frame, start, policy) if check.against_first_frame else check.test(frame, policy)
            findings.extend(_findings(check, run, number, reports, policy.evidence_limit))
    return findings


def check_structure(structure: Any, *, run: str, **options: Any) -> list[Finding]:
    """:func:`run_checks` on one pymatgen ``Structure``, its only frame."""
    from ..site_arrays import site_symbols

    return run_checks(
        site_symbols(structure), structure.lattice.matrix, [structure.cart_coords],
        run=run, periodic=structure.pbc, **options,
    )
