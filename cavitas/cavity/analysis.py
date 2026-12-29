"""Reusable cavity-search results and the settings that produced them."""

from __future__ import annotations

import json
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import asdict, dataclass, field
from hashlib import sha256
from typing import Any, overload

import numpy as np

from ..bonding import DEFAULT, Bonding, resolve_bonding
from ..topology import Bond
from .detection import Cavity, find_cavities, resolve_backend
from .grid import ACCURACIES, grid_cavities
from .clearance import CLEARANCE_RADII
from .regions import NARROWING, RegionMap


@dataclass(frozen=True, slots=True)
class CavitySearchSettings:
    """All inputs that determine a cavity search."""

    top_k: int | None = 3
    excluded_indices: tuple[int, ...] = ()
    guest: str | None = None
    min_radius: float | None = None
    min_separation: float = 2.0
    plane: str | None = None
    plane_position: float = 0.0
    plane_tolerance: float = 0.3
    refine: bool = True
    require_maximum: bool = True
    stationarity_tolerance: float = 1e-2
    backend: str = "native"
    """Which implementation to use. ``"auto"`` is a request; the answer it
    resolved to on the machine that ran the search is recorded beside the
    result, as :attr:`CavityAnalysis.backend_resolved`."""

    auto_exclude_guests: bool = False
    bonding: Bonding = DEFAULT
    bonds: tuple[Bond, ...] | None = None
    label_symprec: float = 0.01
    """How far apart, in angstroms, the space-group determination may call two
    sites the same when it groups cavities into symmetry families. 0.01 is the
    value every other symmetry entry point in this package uses; a tighter one
    reads a thermally perturbed cell as P1, which makes every cavity its own
    family and turns the label's letter into a ranking by size. See
    :func:`cavitas.scan_tolerances`, which measures what a given material does
    across the whole ladder."""

    label_position_tolerance: float = 0.1
    label_angle_symprec: float = 5.0
    """The angle tolerance in degrees that goes with ``label_symprec``, so the
    grouping can be tuned in both of spglib's directions rather than one."""

    accuracy: str = "exact"
    """Every accuracy groups cavities using the continuous clearance network.
    ``"exact"`` retains :func:`find_cavities`' sphere menu and samples regions
    at 0.15 angstrom. ``"medium"`` and ``"low"`` report network peaks and
    sample regions at 0.35 and 0.6 angstrom; those ignore the refinement,
    stationarity, backend and plane settings. Sampling changes boundaries and
    volumes, while continuous peaks and windows decide the partition."""

    narrowing: float = NARROWING
    """How much narrower than the smaller of two cavities a window between them has to be, in angstroms, before
    they are two cavities (:func:`cavitas.cavity.network.merge_network`)."""

    radii: str | None = None
    """The van der Waals table clearance is measured from (:data:`cavitas.cavity.clearance.CLEARANCE_RADII`); None is
    the search's own, Alvarez's."""

    region_probe: float | None = None
    """The clearance, in angstroms, a cavity's region is drawn down to and where two cavities can meet; None is half
    the search's floor, and at least 0.3 (:func:`cavitas.cavity.grid.region_floor`)."""

    depth: float | None = None
    """A space is its own cavity when its widest clearance exceeds the window leading out of it by at least this, in
    angstroms; None chooses it automatically, at the largest relative gap among the spaces' depths
    (:mod:`cavitas.components.cavity`)."""

    separation: float | None = None
    """Windows at least this wide, in angstroms, always join the spaces on either side; None joins nothing this way."""

    def __post_init__(self) -> None:
        if self.radii is not None and self.radii not in CLEARANCE_RADII:
            raise ValueError(f"radii must be one of {', '.join(CLEARANCE_RADII)}; got {self.radii!r}")
        if self.narrowing < 0 or (self.region_probe is not None and self.region_probe < 0):
            raise ValueError("narrowing and region_probe must not be negative")
        if self.accuracy != "exact" and self.accuracy not in ACCURACIES:
            raise ValueError(f"accuracy must be one of exact, {', '.join(ACCURACIES)}; got {self.accuracy!r}")
        object.__setattr__(self, "excluded_indices", tuple(int(value) for value in self.excluded_indices))
        object.__setattr__(self, "bonding", resolve_bonding(self.bonding))
        if self.bonds is not None:
            object.__setattr__(
                self,
                "bonds",
                tuple(
                    (int(first), int(second), tuple(int(value) for value in image))
                    for first, second, image in self.bonds
                ),
            )

    def find(self, structure: Any) -> CavityAnalysis:
        """Run these settings against ``structure`` and retain their provenance: the cavity component maps the
        structure's empty space and gives one sphere per cavity at its widest point, and each cavity's region."""
        from .component import component_cavities

        cavities, groups, regions = component_cavities(structure, self)
        return CavityAnalysis(tuple(cavities), self, _structure_fingerprint(structure), "component", tuple(groups),
                              regions)

    def find_previous(self, structure: Any) -> CavityAnalysis:
        """The search before the cavity component, kept until plan 021 removes it."""
        if self.accuracy != "exact":
            cavities, groups, regions = grid_cavities(
                structure,
                spacing=ACCURACIES[self.accuracy],
                top_k=self.top_k,
                excluded_indices=self.excluded_indices,
                auto_exclude_guests=self.auto_exclude_guests,
                bonding=self.bonding,
                bonds=self.bonds,
                guest=self.guest,
                min_radius=self.min_radius,
                min_separation=self.min_separation,
                narrowing=self.narrowing,
                region_probe=self.region_probe,
                radii=self.radii or "pymatgen",
                label_symprec=self.label_symprec,
                label_angle_symprec=self.label_angle_symprec,
            )
            return CavityAnalysis(tuple(cavities), self, _structure_fingerprint(structure), "grid",
                                  tuple(groups), regions)
        cavities = find_cavities(
            structure,
            top_k=self.top_k,
            excluded_indices=self.excluded_indices,
            auto_exclude_guests=self.auto_exclude_guests,
            bonding=self.bonding,
            bonds=self.bonds,
            guest=self.guest,
            min_radius=self.min_radius,
            min_separation=self.min_separation,
            plane=self.plane,
            plane_position=self.plane_position,
            plane_tolerance=self.plane_tolerance,
            refine=self.refine,
            require_maximum=self.require_maximum,
            stationarity_tolerance=self.stationarity_tolerance,
            backend=self.backend,
            label_symprec=self.label_symprec,
            label_position_tolerance=self.label_position_tolerance,
            label_angle_symprec=self.label_angle_symprec,
            radii=self.radii or "pymatgen",
        )
        return CavityAnalysis(
            tuple(cavities),
            self,
            _structure_fingerprint(structure),
            resolve_backend(self.backend),
        )


@dataclass(frozen=True, slots=True)
class CavityAnalysis(Sequence[Cavity]):
    """An immutable cavity menu tied to its source structure and search settings."""

    cavities: tuple[Cavity, ...]
    settings: CavitySearchSettings
    structure_fingerprint: str
    backend_resolved: str = "native"
    """The implementation that actually ran, with ``settings.backend`` resolved.

    Two machines running the identical settings can reach different code, so
    the settings alone do not say what produced these cavities. This does.
    """

    groups: tuple[int, ...] | None = None
    """Per cavity, the index of the cavity it belongs to, where the search
    grouped them itself (a grid search); otherwise None, and
    :func:`cavitas.cavity.regions.cavity_groups` groups them."""

    regions: RegionMap | None = field(default=None, compare=False, repr=False)
    """The region each cavity owns, where the search found them (a grid search)."""

    @overload
    def __getitem__(self, index: int) -> Cavity: ...

    @overload
    def __getitem__(self, index: slice) -> tuple[Cavity, ...]: ...

    def __getitem__(self, index: int | slice) -> Cavity | tuple[Cavity, ...]:
        return self.cavities[index]

    def __iter__(self) -> Iterator[Cavity]:
        return iter(self.cavities)

    def __len__(self) -> int:
        return len(self.cavities)

    def matches(self, structure: Any) -> bool:
        """Whether ``structure`` is the one this analysis describes."""
        return self.structure_fingerprint == _structure_fingerprint(structure)


def analyze_cavities(
    structure: Any,
    *,
    top_k: int | None = 3,
    excluded_indices: Iterable[int] = (),
    auto_exclude_guests: bool = False,
    bonding: Bonding | str | None = None,
    bonds: Iterable[Bond] | None = None,
    guest: str | None = None,
    min_radius: float | None = None,
    min_separation: float = 2.0,
    plane: str | None = None,
    plane_position: float = 0.0,
    plane_tolerance: float = 0.3,
    refine: bool = True,
    require_maximum: bool = True,
    stationarity_tolerance: float = 1e-2,
    backend: str = "native",
    label_symprec: float = 0.01,
    label_position_tolerance: float = 0.1,
    label_angle_symprec: float = 5.0,
    check_hydrogens: bool = True,
    accuracy: str = "exact",
    narrowing: float = NARROWING,
    region_probe: float | None = None,
    radii: str | None = None,
    depth: float | None = None,
    separation: float | None = None,
) -> CavityAnalysis:
    """Find cavities once and return a reusable, provenance-carrying result.

    ``check_hydrogens`` looks at the X–H distances before searching and warns
    when they cluster on their X-ray values, because a riding-model hydrogen
    leaves every radius this returns too large in the same direction. It is a
    warning about the input and not a property of the search, so it is not part
    of :class:`CavitySearchSettings` and does not change what is found. See
    :mod:`cavitas.hydrogen`.

    ``accuracy`` is ``"exact"``, ``"medium"`` or ``"low"``; see
    :attr:`CavitySearchSettings.accuracy`. ``narrowing`` and ``region_probe`` tune what is one cavity and how far its
    region reaches; see :attr:`CavitySearchSettings.narrowing` and :attr:`CavitySearchSettings.region_probe`.
    """
    if check_hydrogens:
        from ..hydrogen import check_hydrogen_positions

        check_hydrogen_positions(structure)
    settings = CavitySearchSettings(
        top_k=top_k,
        excluded_indices=tuple(dict.fromkeys(int(index) for index in excluded_indices)),
        auto_exclude_guests=auto_exclude_guests,
        bonding=resolve_bonding(bonding),
        bonds=None if bonds is None else tuple(bonds),
        guest=guest,
        min_radius=min_radius,
        min_separation=min_separation,
        plane=plane,
        plane_position=plane_position,
        plane_tolerance=plane_tolerance,
        refine=refine,
        require_maximum=require_maximum,
        stationarity_tolerance=stationarity_tolerance,
        backend=backend,
        label_symprec=label_symprec,
        label_position_tolerance=label_position_tolerance,
        label_angle_symprec=label_angle_symprec,
        accuracy=accuracy,
        narrowing=narrowing,
        region_probe=region_probe,
        radii=radii,
        depth=depth,
        separation=separation,
    )
    return settings.find(structure)


def settings_digest(settings: CavitySearchSettings) -> str:
    """A digest of exactly the settings as written, for a record to carry.

    Taken over the fields themselves rather than anything derived from them, so
    two runs agree when and only when they were asked for the same search. It
    deliberately does not include the resolved backend: the backend is what the
    machine answered, not what the caller asked, and it travels beside this as
    its own field.
    """
    written = asdict(settings)
    # Left out at their defaults, so every digest written before they existed still names the same search.
    # ``radii`` is left out when the search's own table is used, which is what every stored search was made with.
    for name, default in (("accuracy", "exact"), ("narrowing", NARROWING), ("region_probe", None), ("radii", None),
                          ("depth", None), ("separation", None)):
        if written[name] == default:
            del written[name]
    payload = json.dumps(written, sort_keys=True, separators=(",", ":"), default=list)
    return sha256(payload.encode("utf-8")).hexdigest()


def _structure_fingerprint(structure: Any) -> str:
    """Stable-enough identity for rejecting analysis from a different structure."""
    digest = sha256()
    lattice = np.round(np.asarray(structure.lattice.matrix, dtype=float), 12)
    digest.update(lattice.tobytes())
    for site in structure:
        digest.update(site.species_string.encode("utf-8"))
        digest.update(b"\0")
        digest.update(np.round(np.asarray(site.frac_coords, dtype=float), 12).tobytes())
    return digest.hexdigest()
