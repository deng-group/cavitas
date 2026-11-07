"""One representative of each symmetry-distinct arrangement of oriented guests.

A framework with eight equivalent cavities and two guests to put in them offers
twenty-eight pairs, and most of them are the same arrangement under a different
name. Running a calculation on each is running the same calculation several times
over. This returns one per class, and says which operation identified the ones it
dropped, so the reduction can be checked rather than trusted.

The site half of this is solved work — derivative superstructure enumeration, due
to Hart and Forcade — but every implementation of it quotients occupations of
lattice *sites*. Site-Occupancy Disorder gets closest: it will carry a molecule
through the reduction, but as a spherical placeholder, and assigns an orientation
at random on the way out. The orientation is the gap, and it is what is
enumerated here.

The generation strategy is orbit-by-orbit with direct group-action
deduplication, which is what crystallography uses in preference to canonical
augmentation: the group is small and explicitly known, and it acts on a
structured index set rather than on an unstructured graph. Taking each unvisited
configuration in turn and applying every operation to it yields one whole orbit
per pass, and hands out the operation that relates each member to its
representative for free.

The failure mode is one-directional and stated plainly. The orientation grid is
not invariant under the crystal's point group, so an operation carries a grid
orientation *near* another rather than onto it. Where the snap falls outside the
tolerance the image is dropped, which can leave two members of one orbit reported
separately. It never merges two genuinely distinct configurations.
"""

from __future__ import annotations

from dataclasses import dataclass
from itertools import combinations, product
from pathlib import Path
from typing import Any, Iterable, Sequence

import numpy as np

from .analysis import CavityAnalysis
from .detection import Cavity
from .symmetry import (
    CavityAction,
    OrientationGrid,
    SymmetryOperation,
    cartesian_rotation,
    cavity_permutation,
    framework_operations,
    proper_point_group,
)
from ..guest.geometry import Guest, _orientations, euler_angles

#: How many configurations may be built before the caller is asked to narrow the
#: question. The count is the product of a binomial and a power, so it turns from
#: small to impossible over one or two steps of either argument, and a run that
#: exhausts memory says less than a number that says which knob to turn.
CONFIGURATION_BUDGET = 200_000


@dataclass(frozen=True, slots=True)
class GuestPlacement:
    """One guest: the cavity it sits in and the orientation it takes there."""

    cavity: str
    orientation: int
    angles: tuple[float, float, float]


@dataclass(frozen=True, slots=True)
class GuestConfiguration:
    """One arrangement kept, and how many were folded into it."""

    placements: tuple[GuestPlacement, ...]
    multiplicity: int


@dataclass(frozen=True, slots=True)
class DiscardedConfiguration:
    """One arrangement dropped, with the operation that made it a duplicate."""

    placements: tuple[GuestPlacement, ...]
    representative: int
    operation: int


@dataclass(frozen=True, slots=True)
class ConfigurationSet:
    """Every distinct arrangement, everything folded into one, and the group used."""

    configurations: tuple[GuestConfiguration, ...]
    discarded: tuple[DiscardedConfiguration, ...]
    operations: tuple[SymmetryOperation, ...]
    naive_count: int
    orientation_count: int
    angular_spacing: float
    position_tolerance: float
    angle_tolerance: float

    def __len__(self) -> int:
        return len(self.configurations)

    def operation_for(self, discarded: DiscardedConfiguration) -> SymmetryOperation:
        """The operation relating one dropped arrangement to the one that was kept."""
        return self.operations[discarded.operation]


def distinct_guest_configurations(
    framework: Any,
    guest: str | Path | Any,
    *,
    count: int = 1,
    cavity_analysis: CavityAnalysis | None = None,
    cavities: Sequence[Cavity] | None = None,
    labels: Iterable[str] | None = None,
    orientation_count: int = 12,
    position_tolerance: float = 0.5,
    angle_tolerance: float | None = None,
    symprec: float = 0.01,
    angle_symprec: float = 5.0,
) -> ConfigurationSet:
    """Enumerate arrangements of ``count`` guests, one per symmetry class.

    ``orientation_count`` is the size of the SO(3) grid before the guest's own
    rotations are quotiented out of it, and it is the same generator an insertion
    search uses, so an orientation reported here can be asked for by name.

    ``angle_tolerance`` decides when two orientations are the same one, in
    degrees. It defaults to half the grid's own angular spacing, which is the
    only value tied to anything: two grid orientations sit about one spacing
    apart, so half of it can never merge two of them, while still catching an
    orientation a symmetry operation has carried *near* one. Set it higher and
    genuinely different orientations start to merge. ``position_tolerance`` is
    in angstroms and is separate on purpose — a single combined tolerance
    accepts a match where the centre lands and the orientation does not.

    This is geometry and nothing else. No arrangement here is claimed to be
    favourable, only distinct.
    """
    menu = _cavity_menu(cavity_analysis, cavities)
    chosen = _chosen_cavities(menu, labels)
    if not 1 <= count <= len(chosen):
        raise ValueError(f"count must be between 1 and the {len(chosen)} cavities offered")

    guest_value = Guest.from_value(guest)
    rotations, spacing = _orientations(guest_value, orientation_count)
    tolerance = float(0.5 * spacing if angle_tolerance is None else angle_tolerance)
    grid = OrientationGrid(rotations, proper_point_group(guest_value), tolerance)

    actions = _actions(framework, chosen, position_tolerance, symprec, angle_symprec)
    configurations = _enumerate(chosen, len(grid), count)
    kept, discarded = _orbits(configurations, actions, grid)
    return ConfigurationSet(
        configurations=tuple(
            GuestConfiguration(_placements(entry, grid), 1 + sum(1 for item in discarded if item[1] == place))
            for place, entry in enumerate(kept)
        ),
        discarded=tuple(
            DiscardedConfiguration(_placements(entry, grid), representative, operation)
            for entry, representative, operation in discarded
        ),
        operations=tuple(action.operation for action in actions),
        naive_count=len(configurations),
        orientation_count=len(grid),
        angular_spacing=float(spacing),
        position_tolerance=float(position_tolerance),
        angle_tolerance=tolerance,
    )


def _cavity_menu(analysis: CavityAnalysis | None, cavities: Sequence[Cavity] | None) -> list[Cavity]:
    if analysis is not None and cavities is not None:
        raise ValueError("pass cavity_analysis or cavities, not both")
    if analysis is not None:
        return list(analysis.cavities)
    if cavities is None:
        raise ValueError(
            "configuration enumeration needs existing cavity results; pass cavity_analysis "
            "from analyze_cavities or cavities from find_cavities"
        )
    return list(cavities)


def _chosen_cavities(menu: Sequence[Cavity], labels: Iterable[str] | None) -> list[Cavity]:
    """The cavities in play, in the order the menu lists them."""
    if labels is None:
        return list(menu)
    wanted = tuple(dict.fromkeys(str(label) for label in labels))
    available = ", ".join(cavity.label for cavity in menu)
    chosen = []
    for label in wanted:
        matches = [cavity for cavity in menu if cavity.label == label]
        if len(matches) != 1:
            raise ValueError(f"unknown cavity label {label!r}; available labels: {available}")
        chosen.append(matches[0])
    return chosen


def _actions(
    framework: Any,
    chosen: Sequence[Cavity],
    position_tolerance: float,
    symprec: float,
    angle_symprec: float,
) -> list[CavityAction]:
    """Every framework operation that also maps the chosen cavities onto themselves.

    An operation of the framework need not be one of this subset of its cavities,
    and one that carries a chosen cavity onto an unchosen one cannot act on a
    configuration at all. Those are dropped here rather than guarded against
    later, so what comes back is a group acting on exactly the set in play.
    """
    labels = [cavity.label for cavity in chosen]
    fractional = np.asarray([cavity.fractional_coords for cavity in chosen])
    actions = []
    for rotation, translation in framework_operations(
        framework, symprec=symprec, angle_symprec=angle_symprec
    ):
        permutation = cavity_permutation(
            framework.lattice, labels, fractional, rotation, translation, position_tolerance
        )
        if permutation is None:
            continue
        operation = SymmetryOperation(
            index=len(actions),
            rotation=tuple(tuple(float(value) for value in row) for row in rotation),
            translation=tuple(float(value) for value in translation),
            label_map=tuple(sorted(permutation.items())),
        )
        actions.append(
            CavityAction(operation, cartesian_rotation(framework.lattice, rotation), permutation)
        )
    return actions


Configuration = tuple[tuple[str, int], ...]


def _enumerate(chosen: Sequence[Cavity], orientations: int, count: int) -> list[Configuration]:
    """Every arrangement of ``count`` guests, before any of them are identified."""
    labels = [cavity.label for cavity in chosen]
    sites = len(labels)
    total = _binomial(sites, count) * orientations**count
    if total > CONFIGURATION_BUDGET:
        raise ValueError(
            f"{total} configurations is beyond the {CONFIGURATION_BUDGET} this will build. "
            f"Reduce orientation_count (now giving {orientations} distinct orientations), "
            f"place fewer guests (now {count}), or name fewer cavities (now {sites})."
        )
    return [
        tuple(sorted(zip(places, choice)))
        for places in combinations(labels, count)
        for choice in product(range(orientations), repeat=count)
    ]


def _binomial(total: int, taken: int) -> int:
    from math import comb

    return comb(total, taken)


def _orbits(
    configurations: Sequence[Configuration], actions: Sequence[CavityAction], grid: OrientationGrid
) -> tuple[list[Configuration], list[tuple[Configuration, int, int]]]:
    """One representative per orbit, and every other member with the operation to it.

    Each pass takes the first configuration not yet accounted for, applies every
    operation to it, and marks the images as its duplicates. Because the images
    are computed from the representative directly, the operation recorded against
    each one really does map the representative to it — a path through several
    operations would have been true and unusable.
    """
    known = set(configurations)
    seen: set[Configuration] = set()
    kept: list[Configuration] = []
    discarded: list[tuple[Configuration, int, int]] = []
    for configuration in configurations:
        if configuration in seen:
            continue
        place = len(kept)
        kept.append(configuration)
        seen.add(configuration)
        for action in actions:
            image = _act(action, configuration, grid)
            if image is None or image in seen or image not in known:
                continue
            seen.add(image)
            discarded.append((image, place, action.operation.index))
    return kept, discarded


def _act(action: CavityAction, configuration: Configuration, grid: OrientationGrid) -> Configuration | None:
    """Where one operation sends a configuration, or None if it leaves the grid.

    Labels move by the permutation and orientations by composing the operation's
    own rotation onto each guest's, which is the whole of what makes this
    different from a site-occupancy enumeration.
    """
    moved = []
    for label, orientation in configuration:
        snapped = grid.snap(action.cartesian_rotation @ grid.matrix(orientation))
        if snapped is None:
            return None
        moved.append((action.permutation[label], snapped))
    return tuple(sorted(moved))


def _placements(configuration: Configuration, grid: OrientationGrid) -> tuple[GuestPlacement, ...]:
    """One configuration as the angles an insertion search can be handed."""
    return tuple(
        GuestPlacement(cavity=label, orientation=orientation, angles=euler_angles(grid.matrix(orientation)))
        for label, orientation in configuration
    )
