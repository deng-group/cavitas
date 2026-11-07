"""One framework, one guest, several loadings, in a single call.

Placing a guest and then asking what two of them do, and three, is the ordinary
next question, and answering it by calling :func:`insert_guest` once per loading
does the same searches over again: filling is sequential, so the four-guest run
already contains the one-, two- and three-guest runs inside it.

So the fill is run once, to the deepest loading asked for, and each shallower
loading is the prefix of that run. Every semantic of :func:`insert_guest` is
kept, because it is literally the same results being reported — each guest still
avoids the guests placed before it as well as the walls, order still matters, and
a cavity that admits no pose is still reported and skipped rather than ending the
run.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from ..cavity.analysis import CavityAnalysis
from ..cavity.detection import Cavity
from .insertion import MultiInsertionResult, SIGMA_SCALE, insert_guest


@dataclass(frozen=True, slots=True)
class Loading:
    """One rung of the series: how many guests were asked for, and what came of it."""

    count: int
    """How many cavities were offered — the loading this rung answers for."""

    filled: tuple[str, ...]
    """The cavities that took a guest, in the order they were filled."""

    skipped: tuple[str, ...]
    """The cavities that admitted no pose, in the order they were tried."""

    result: MultiInsertionResult
    """The full result, identical to what ``insert_guest`` gives for this prefix."""

    @property
    def structure(self) -> Any | None:
        """The framework with this rung's guests in it, or None when none were placed."""
        return self.result.structure


def loading_series(
    framework: Any,
    guest: str | Path | Any,
    *,
    cavity: Iterable[str],
    loadings: Iterable[int] | None = None,
    cavity_analysis: CavityAnalysis | None = None,
    cavities: list[Cavity] | None = None,
    collision_scale: float = SIGMA_SCALE,
    translation_spacing: float = 0.1,
    orientation_count: int = 1000,
) -> tuple[Loading, ...]:
    """Fill an ordered list of cavities and report the series of loadings along it.

    ``cavity`` is the order the cavities are filled in, and it is the order that
    decides the answer: the tightest cavities are worth naming first, while they
    still have the most room to work with.

    ``loadings`` names how many of them each rung uses, counted from the front of
    that list. It defaults to every loading from one guest up to the whole list.
    Duplicates are dropped and the order asked for is the order returned.

    The structure at loading three is the structure
    ``insert_guest(cavity=labels[:3])`` produces, exactly — the deeper run is
    where it comes from, and a sequential fill's prefix is the shallower fill.
    """
    labels = tuple(str(label) for label in cavity)
    wanted = _requested_loadings(loadings, len(labels))
    filled = insert_guest(
        framework,
        guest,
        cavity=list(labels[: max(wanted)]),
        cavity_analysis=cavity_analysis,
        cavities=cavities,
        collision_scale=collision_scale,
        translation_spacing=translation_spacing,
        orientation_count=orientation_count,
    )
    return tuple(_rung(filled, count) for count in wanted)


def _requested_loadings(loadings: Iterable[int] | None, available: int) -> tuple[int, ...]:
    """Check the rungs asked for against the list of cavities they count into."""
    if available == 0:
        raise ValueError("a loading series needs at least one cavity label")
    if loadings is None:
        return tuple(range(1, available + 1))
    wanted = tuple(dict.fromkeys(int(value) for value in loadings))
    if not wanted:
        raise ValueError("loadings must name at least one loading")
    out_of_range = sorted(value for value in wanted if not 1 <= value <= available)
    if out_of_range:
        raise ValueError(
            f"loadings {out_of_range} are outside the {available} cavities named; "
            "a loading counts guests into the cavity list, so it cannot exceed its length"
        )
    return wanted


def _rung(filled: MultiInsertionResult, count: int) -> Loading:
    """One prefix of a finished sequential fill, reported as its own result."""
    results = filled.results[:count]
    warnings: list[str] = []
    for result in results:
        for warning in result.warnings:
            entry = f"{result.cavity.label}: {warning}"
            if entry not in warnings:
                warnings.append(entry)
    guest_indices = tuple(index for result in results for index in result.inserted_guest_indices)
    # The last result that actually placed something carries the structure every
    # earlier guest is already in, because each search is handed the structure
    # the one before it produced.
    structure = next((result.structure for result in reversed(results) if result.structure is not None), None)
    return Loading(
        count=count,
        filled=tuple(result.cavity.label for result in results if result.structure is not None),
        skipped=tuple(result.cavity.label for result in results if result.structure is None),
        result=MultiInsertionResult(
            insertable=all(result.insertable for result in results),
            results=results,
            structure=structure,
            warnings=warnings,
            cavities=filled.cavities,
            cavity_analysis=filled.cavity_analysis,
            guest_indices=guest_indices,
        ),
    )
