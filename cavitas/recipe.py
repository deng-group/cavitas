"""The small record that regenerates a prepared structure months later.

A structure with a guest in it is only a research artefact if someone else can
make it again. Everything that decided one is already an object here — the
search settings are a frozen dataclass, the input structure has a fingerprint,
and a pose is six numbers — so this is a serialisation problem and not a design
one. What it adds is the guarantee at the other end: a recipe replayed against a
different structure says so, by name, rather than quietly producing something
else.

A recipe records what was decided, not what came out. It does not vouch for the
input: a clearance computed on a chemically wrong framework is a correct number
about a wrong structure, and replaying a recipe reproduces both faithfully.
"""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Iterable, Mapping

from .bonding import Bonding
from .cavity.analysis import CavityAnalysis, CavitySearchSettings, _structure_fingerprint
from .guest.insertion import (
    InsertionResult,
    MultiInsertionResult,
    SIGMA_SCALE,
    insert_guest,
)

#: Bumped when a field's meaning changes, so an old record is refused rather
#: than read under the new meaning and silently replayed as something else.
RECIPE_VERSION = 2


@dataclass(frozen=True, slots=True)
class Placement:
    """One guest: the cavity it went in, and the pose it was left at."""

    cavity: str
    angles: tuple[float, float, float]
    shift: tuple[float, float, float]


@dataclass(frozen=True, slots=True)
class Recipe:
    """Every input that determines one prepared structure, and nothing else."""

    guest: str
    """The guest as :func:`cavitas.insert_guest` was given it: a g2 name or a path."""

    settings: CavitySearchSettings
    """The cavity search that produced the labels the placements name."""

    structure_fingerprint: str
    """The framework the placements were solved against."""

    placements: tuple[Placement, ...]
    """One per guest, in the order they were placed. Order decides the answer."""

    collision_scale: float = SIGMA_SCALE

    translation_spacing: float = 0.1
    """The grid spacing the insertion search was given."""

    orientation_count: int = 1000
    """The orientation count the insertion search was given."""

    version: int = RECIPE_VERSION

    def to_json(self, *, indent: int | None = 2) -> str:
        """This recipe as JSON, ready to sit beside the structure it describes."""
        return json.dumps(
            {
                "version": self.version,
                "guest": self.guest,
                "collisionScale": self.collision_scale,
                "translationSpacing": self.translation_spacing,
                "orientationCount": self.orientation_count,
                "structureFingerprint": self.structure_fingerprint,
                "settings": asdict(self.settings),
                "placements": [asdict(placement) for placement in self.placements],
            },
            indent=indent,
        )

    @classmethod
    def from_json(cls, text: str | bytes) -> "Recipe":
        """Read a recipe back, refusing a version this code does not understand."""
        payload = json.loads(text)
        version = int(payload.get("version", 0))
        if version not in {1, RECIPE_VERSION}:
            raise ValueError(
                f"this recipe is version {version}; cavitas writes version {RECIPE_VERSION} and reads versions 1 and 2"
            )
        settings = dict(payload["settings"])
        if version == 1:
            # Version one delegated to pymatgen's organic-pair table and used
            # atomic-radius sums for everything else. Preserve both floats; an
            # old record is replayed under its old decision, never under the
            # new default merely because that default is newer.
            settings["bonding"] = Bonding.legacy_pymatgen(
                tolerance=float(settings.pop("bond_tolerance", 0.2)),
                max_length=float(settings.pop("bond_max_length", 3.0)),
            )
        else:
            settings["bonding"] = Bonding(**dict(settings.get("bonding") or {}))
        raw_bonds = settings.get("bonds")
        settings["bonds"] = (
            None
            if raw_bonds is None
            else tuple((int(first), int(second), tuple(int(value) for value in image)) for first, second, image in raw_bonds)
        )
        return cls(
            guest=str(payload["guest"]),
            settings=CavitySearchSettings(
                **{**settings, "excluded_indices": tuple(settings.get("excluded_indices") or ())}
            ),
            structure_fingerprint=str(payload["structureFingerprint"]),
            placements=tuple(
                Placement(
                    cavity=str(entry["cavity"]),
                    angles=tuple(float(value) for value in entry["angles"]),
                    shift=tuple(float(value) for value in entry["shift"]),
                )
                for entry in payload["placements"]
            ),
            collision_scale=float(payload.get("collisionScale", SIGMA_SCALE)),
            translation_spacing=float(payload.get("translationSpacing", 0.1)),
            orientation_count=int(payload.get("orientationCount", 1000)),
        )

    def write(self, path: str | Path) -> Path:
        """Write this recipe beside whatever it describes."""
        destination = Path(path)
        destination.write_text(self.to_json(), encoding="utf-8")
        return destination

    @classmethod
    def read(cls, path: str | Path) -> "Recipe":
        return cls.from_json(Path(path).read_text(encoding="utf-8"))


def build_recipe(
    result: InsertionResult | MultiInsertionResult,
    *,
    guest: str | Path,
    poses: Mapping[str, Mapping[str, Iterable[float]]] | None = None,
) -> Recipe:
    """Record what produced ``result``, so the same structure can be made again.

    The insertion must have been given a :class:`~cavitas.CavityAnalysis`: the
    settings and the structure fingerprint live there, and an insertion handed a
    bare cavity list has no provenance to record.

    ``guest`` is asked for rather than read off the result because a guest may
    arrive as an ``ase.Atoms`` built in the session, and an object built in a
    session is exactly what a recipe cannot promise to rebuild. Name the g2
    molecule or the file instead.

    ``poses`` overrides the pose of any cavity it names, in the form the panel
    reports — ``{"A1": {"angles": (...), "shift": (...)}}`` — which is how a
    hand adjustment made in the viewer reaches the record.
    """
    results = result.results if isinstance(result, MultiInsertionResult) else (result,)
    analysis = result.cavity_analysis
    if analysis is None:
        raise ValueError(
            "this insertion carries no cavity analysis, so there is nothing to replay it from. "
            "Pass cavity_analysis=analyze_cavities(...) to insert_guest."
        )
    adjustments = poses or {}
    placements = []
    for item in results:
        pose = adjustments.get(item.cavity.label)
        angles = tuple(float(value) for value in (pose["angles"] if pose else item.angles))
        shift = tuple(float(value) for value in (pose["shift"] if pose else item.shift))
        placements.append(Placement(cavity=item.cavity.label, angles=angles, shift=shift))
    # Every placement in one call shared one set of search parameters, and an
    # insertion names at least one cavity, so the first result carries them.
    search = results[0]
    return Recipe(
        guest=str(guest),
        settings=analysis.settings,
        structure_fingerprint=analysis.structure_fingerprint,
        placements=tuple(placements),
        translation_spacing=search.translation_spacing,
        orientation_count=search.orientation_count,
    )


def replay_recipe(
    recipe: Recipe,
    structure: Any,
    *,
    cavity_analysis: CavityAnalysis | None = None,
) -> MultiInsertionResult:
    """Rebuild the structure a recipe describes, or say why it cannot be.

    The fingerprint is checked before any work is done. Replaying against a
    different structure is the failure worth catching loudly, because the labels
    would still resolve and the answer would still look like a structure.

    ``cavity_analysis`` skips the search when the caller already holds it. It
    must be the analysis the recipe names; anything else is refused for the same
    reason.
    """
    fingerprint = _structure_fingerprint(structure)
    if fingerprint != recipe.structure_fingerprint:
        raise ValueError(
            "this recipe was made for a different structure: it names fingerprint "
            f"{recipe.structure_fingerprint[:16]}... and this one is {fingerprint[:16]}..."
        )
    analysis = cavity_analysis if cavity_analysis is not None else recipe.settings.find(structure)
    if not analysis.matches(structure):
        raise ValueError("cavity_analysis was produced for a different framework")
    return _replay_placements(recipe, structure, analysis)


def _replay_placements(recipe: Recipe, structure: Any, analysis: CavityAnalysis) -> MultiInsertionResult:
    """Measure each recorded pose in turn, against the guests already back in place."""
    cavities = list(analysis.cavities)
    filled = structure
    results: list[InsertionResult] = []
    guest_indices: tuple[int, ...] = ()
    for placement in recipe.placements:
        before = len(filled)
        item = insert_guest(
            filled,
            recipe.guest,
            cavity=placement.cavity,
            cavities=cavities,
            collision_scale=recipe.collision_scale,
            translation_spacing=recipe.translation_spacing,
            orientation_count=recipe.orientation_count,
            angles=placement.angles,
            shift=placement.shift,
        )
        item.cavities = tuple(cavities)
        item.cavity_analysis = analysis
        if item.structure is not None:
            item.inserted_guest_indices = tuple(range(before, len(item.structure)))
            guest_indices += item.inserted_guest_indices
            filled = item.structure
        item.guest_indices = guest_indices
        results.append(item)
    warnings = [
        f"{item.cavity.label}: {warning}" for item in results for warning in item.warnings
    ]
    return MultiInsertionResult(
        insertable=all(item.insertable for item in results),
        results=tuple(results),
        structure=filled if filled is not structure else None,
        warnings=list(dict.fromkeys(warnings)),
        cavities=tuple(cavities),
        cavity_analysis=analysis,
        guest_indices=guest_indices,
    )
