"""One cavity search and one guest insertion per structure, over a whole corpus.

The serial cost is about two seconds a structure, which is eight hours for ten
thousand of them, so the export is four levers rather than one algorithm. In
the order they are worth:

1. **One thread per k-d tree query, not sixty-four.** Already done, in
   :mod:`cavitas.queries`: a query of a few hundred points spent more time
   starting threads than searching.
2. **One process per core.** ``_export_one`` is a pure function of bytes and
   settings, so this is embarrassingly parallel and needs no new geometry.
3. **A cache keyed on the input bytes.** A re-export of an unchanged corpus
   does no geometry at all, which is the operation that actually gets repeated.
4. **A store of whole-set files**, because ten thousand small files cost a
   minute of bookkeeping over a network filesystem.

The cache is also the resume: a run killed at ninety per cent has filed ninety
per cent of its records, and starting again picks up the remainder. There is no
separate progress file to go stale.

This runs one process per core, which on a compute node is a hundred and
twenty-eight of them. That is not a login-node operation; put it in a job.
"""

from __future__ import annotations

import os
import time
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any, Iterable, Iterator

from ..bonding import Bonding, resolve_bonding
from ..topology import Bond
from .. import config
from .time_limit import time_limit
from ..cache import RecordCache, SearchIdentity, guest_digest
from ..cavity.analysis import CavitySearchSettings, settings_digest
from ..cavity.detection import resolve_backend
from ..queries import granted_cores
from ..guest.insertion import SIGMA_SCALE
from . import store
from .sources import StructureBytes
from .store import ExportReport

#: Records filed per cache commit. Small enough that a killed run loses
#: seconds of work, large enough that the commit is not the bottleneck.
COMMIT_BLOCK = 64

#: Thread limits every worker inherits. One process per core already uses the
#: machine, so a library that helpfully starts a thread per core inside each of
#: them oversubscribes it by a factor of a hundred.
SINGLE_THREADED = {
    "OMP_NUM_THREADS": "1",
    "OPENBLAS_NUM_THREADS": "1",
    "MKL_NUM_THREADS": "1",
    "NUMEXPR_NUM_THREADS": "1",
    "VECLIB_MAXIMUM_THREADS": "1",
}


@dataclass(frozen=True, slots=True)
class Outcome:
    """What became of one structure, on its way back from a worker.

    Three endings and they are not the same: a record, a failure with its
    error, and a frame that simply had no pose in it. A bare host is not a
    broken file, and counting it as one would make a corpus of mixed loadings
    look like a corpus that half failed to read.
    """

    locator: str
    entry: dict[str, Any] | None = None
    error: str = ""
    skipped: str = ""


@dataclass(frozen=True, slots=True)
class ExportPlan:
    """Everything besides the structure that decides a record.

    Frozen, slotted and free of objects built in the session, so it pickles to
    a worker unchanged and digests into a cache key.
    """

    guest: str
    """A g2 molecule name or a path to a guest file. Not an ``ase.Atoms``: an
    object built in this process has no identity a cache key can name."""

    settings: CavitySearchSettings = CavitySearchSettings(top_k=3)
    collision_scale: float = SIGMA_SCALE
    translation_spacing: float = 0.1
    orientation_count: int = 1000

    pose_kind: str = "searched"
    """Which question the export asks of each frame.

    ``"searched"`` places a fresh guest in each cavity and reports where it
    could go. ``"existing"`` reports the guest the frame **already had**, where
    it already sits, which is the question somebody checking a loaded corpus is
    actually asking -- inserting a fourth molecule into a frame that has three
    answers a question nobody asked.
    """

    @property
    def guest_value(self) -> str | Path:
        """The guest as :func:`cavitas.insert_guest` takes it.

        A name that is also a readable file is that file: an operator who
        writes ``--guest ./co2.xyz`` means the file, and ASE's g2 set holds no
        name with a path separator or a suffix in it.
        """
        path = Path(self.guest)
        return path if path.is_file() else self.guest

    def identity(self) -> SearchIdentity:
        """The half of the cache key that does not come from the structure."""
        return SearchIdentity(
            settings_sha256=settings_digest(self.settings),
            guest=guest_digest(self.guest_value),
            backend_resolved=resolve_backend(self.settings.backend),
            collision_scale=self.collision_scale,
            translation_spacing=self.translation_spacing,
            orientation_count=self.orientation_count,
            pose_kind=self.pose_kind,
        )


def plan_for(
    guest: str,
    *,
    top_k: int | None = 3,
    pose_kind: str = "searched",
    bonding: Bonding | str | None = None,
    bonds: Iterable[Bond] | None = None,
    **overrides: Any,
) -> ExportPlan:
    """An export plan for ``guest``, with the search sized to it.

    ``guest`` does two jobs and both matter: it sizes the cavity floor, so the
    search reports cavities large enough to hold *this* molecule rather than
    maxima above an arbitrary number, and it is the molecule inserted.

    ``top_k`` is the package's own default of three rather than every cavity,
    and the reason is cost: a cavity search is about half a second and each
    insertion is another half, so an export of every cavity in a
    highly-symmetric framework costs four times one of the three widest. Pass
    ``top_k=None`` for all of them when that is what the question needs.

    ``pose_kind="existing"`` measures the guests a frame already holds instead
    of placing new ones, and then the cavity search must be told to look past
    them -- otherwise it finds the cavities of the *loaded* cell rather than of
    the host, and reports none of the voids the guests are sitting in. So that
    is set here rather than left to be remembered.
    """
    if pose_kind not in {"searched", "existing"}:
        raise ValueError(f"pose_kind is 'searched' or 'existing', not {pose_kind!r}")
    settings = CavitySearchSettings(
        top_k=top_k,
        guest=guest,
        auto_exclude_guests=pose_kind == "existing",
        bonding=resolve_bonding(bonding),
        bonds=None if bonds is None else tuple(bonds),
    )
    return replace(ExportPlan(guest=guest, settings=settings, pose_kind=pose_kind), **overrides)


def export(
    sources: Iterable[StructureBytes],
    *,
    plan: ExportPlan,
    directory: str | Path,
    cache: str | Path | None = None,
    workers: int | None = None,
    timeout: float | None = None,
) -> ExportReport:
    """Export every structure in ``sources``, and write the store.

    ``workers`` defaults to ``$NCPUS`` -- what PBS grants the job -- then the
    core count. ``timeout`` is a per-structure limit in seconds: a structure
    that exceeds it is recorded as a failure and abandoned rather than allowed
    to hold up the corpus.

    ``cache`` defaults to the configured cache directory. Passing the same one
    twice is what makes the second export instant.
    """
    started = time.perf_counter()
    identity = plan.identity()
    # Resolved here, once, and handed to every worker as a name rather than as
    # a request, so every row of a run names the same backend.
    plan = replace(plan, settings=replace(plan.settings, backend=identity.backend_resolved))
    listed = list(sources)
    keys = {source.locator: identity.key(source.content_sha256) for source in listed}
    listing = time.perf_counter() - started

    report = ExportReport(
        workers=_worker_count(workers),
        backend_resolved=identity.backend_resolved,
        settings_sha256=identity.settings_sha256,
    )

    cache_directory = config.cache_directory(cache)
    with RecordCache(cache_directory) as records:
        held = records.get(keys.values())
    for source in listed:
        outcome = held.get(keys[source.locator])
        if outcome is None:
            continue
        report.cached += 1
        if outcome.get("entry") is None:
            report.skipped[source.locator] = outcome.get("skipped") or "no pose to report"
    outstanding = [source for source in listed if keys[source.locator] not in held]

    searching = time.perf_counter()
    for block in _finished(outstanding, plan, timeout, report.workers):
        # A failure is not filed: it may be a file being written while this
        # ran, or a machine out of memory, and a cached failure would make a
        # transient one permanent. A record and a skip are both findings about
        # those bytes, and both are filed.
        with RecordCache(cache_directory) as records:
            records.put(
                (keys[outcome.locator], outcome.locator, {"entry": outcome.entry, "skipped": outcome.skipped})
                for outcome in block
                if not outcome.error
            )
        for outcome in block:
            if outcome.error:
                report.errors[outcome.locator] = outcome.error
                report.failed += 1
            elif outcome.entry is None:
                report.skipped[outcome.locator] = outcome.skipped or "no pose to report"
            else:
                report.computed += 1
    searching = time.perf_counter() - searching

    writing = time.perf_counter()
    with RecordCache(cache_directory) as records:
        wanted = [keys[source.locator] for source in listed]
        store.write(records.stream(wanted), directory, report)
    report.seconds = {
        "listing": round(listing, 3),
        "searching": round(searching, 3),
        "writing": round(time.perf_counter() - writing, 3),
        "total": round(time.perf_counter() - started, 3),
    }
    store.write_manifest(directory, report)
    return report


def _finished(
    sources: list[StructureBytes],
    plan: ExportPlan,
    timeout: float | None,
    workers: int,
) -> Iterator[list[Outcome]]:
    """Results in blocks, as the workers return them.

    Blocks rather than one at a time so the cache commits once per sixty-four
    records instead of once per record; as they arrive rather than at the end
    so a killed run keeps what it did.
    """
    if not sources:
        return
    if workers <= 1:
        block: list[Outcome] = []
        for source in sources:
            block.append(_export_one(source, plan, timeout))
            if len(block) >= COMMIT_BLOCK:
                yield block
                block = []
        if block:
            yield block
        return

    os.environ.update(SINGLE_THREADED)
    with ProcessPoolExecutor(
        max_workers=workers, mp_context=_context(), initializer=_single_threaded
    ) as pool:
        block: list[Outcome] = []
        for result in pool.map(_export_one, sources, [plan] * len(sources), [timeout] * len(sources), chunksize=4):
            block.append(result)
            if len(block) >= COMMIT_BLOCK:
                yield block
                block = []
        if block:
            yield block


def _context() -> Any:
    """A start method that does not fork a multi-threaded process.

    ``fork`` copies a parent that may already hold threads -- a notebook
    kernel does -- and the copy inherits their locks without the threads that
    would release them. ``forkserver`` forks from a small process started
    before any of that, and it has a second advantage here: a child imports
    numpy after the initialiser has set the thread limits, so the limits
    actually take effect rather than being read too late.
    """
    import multiprocessing

    try:
        return multiprocessing.get_context("forkserver")
    except ValueError:
        return multiprocessing.get_context()


def _single_threaded() -> None:
    os.environ.update(SINGLE_THREADED)


def _export_one(
    source: StructureBytes,
    plan: ExportPlan,
    timeout: float | None = None,
) -> Outcome:
    """One structure's record, its failure, or the reason it has neither.

    A pure function of bytes and settings, which is what lets it run in a
    worker and what lets a test pin it. Every failure is returned rather than
    raised: one unreadable file in ten thousand must not end the run.

    The timeout is a wall-clock limit (:mod:`.time_limit`), so it interrupts between the search's
    Python-visible steps -- a few hundred of them per structure -- and not
    inside a single compiled call. That is enough for the case it exists for,
    a pathological cell whose refinement will not settle, and it is stated
    rather than promised as pre-emption.
    """
    from ..optimade import to_optimade

    try:
        with time_limit(timeout):
            structure = source.to_structure()
            analysis = plan.settings.find(structure)
            if not analysis.cavities:
                return Outcome(source.locator, skipped="no cavity admits the guest")
            result = (
                _measured(structure, analysis, plan)
                if plan.pose_kind == "existing"
                else _searched(structure, analysis, plan)
            )
            if result is None:
                return Outcome(
                    source.locator,
                    skipped=(
                        "this frame holds no guest of that formula"
                        if plan.pose_kind == "existing"
                        else "no cavity admits the guest"
                    ),
                )
            return Outcome(source.locator, entry=to_optimade(result, entry_id=source.locator))
    except Exception as failure:  # noqa: BLE001 - one bad structure must not end the run
        return Outcome(source.locator, error=f"{type(failure).__name__}: {failure}")


def _searched(structure: Any, analysis: Any, plan: ExportPlan) -> Any:
    """A fresh guest in each cavity: where one could go."""
    from ..guest.insertion import MultiInsertionResult, insert_guest

    result = insert_guest(
        structure,
        plan.guest_value,
        cavity=[cavity.label for cavity in analysis.cavities],
        cavity_analysis=analysis,
        collision_scale=plan.collision_scale,
        translation_spacing=plan.translation_spacing,
        orientation_count=plan.orientation_count,
    )
    if isinstance(result, MultiInsertionResult) and not result.results:
        return None
    return result


def _measured(structure: Any, analysis: Any, plan: ExportPlan) -> Any:
    """The guests the frame already had, where they already sit.

    Only the molecules that are the guest this export is about: a frame may
    hold a solvent as well, and a solvent's pose is a fact about a different
    question. The match is on formula, which is what a molecule can be
    recognised by without asking anyone.
    """
    from ..guest.geometry import Guest
    from ..guest.insertion import MultiInsertionResult
    from ..guest.measure import measure_guest
    from ..guest.occupancy import find_existing_guests
    from ..formula import hill_formula

    wanted = hill_formula(Guest.from_value(plan.guest_value).symbols)
    cavities = {cavity.label: cavity for cavity in analysis.cavities}
    measured = [
        measure_guest(
            structure,
            guest,
            cavity=cavities.get(guest.label),
            collision_scale=plan.collision_scale,
        )
        for guest in find_existing_guests(
            structure,
            list(analysis.cavities),
            bonding=analysis.settings.bonding,
            bonds=analysis.settings.bonds,
        )
        if hill_formula(guest.symbols) == wanted
    ]
    if not measured:
        return None
    return MultiInsertionResult(
        insertable=all(item.insertable for item in measured),
        results=tuple(measured),
        structure=structure,
        cavities=analysis.cavities,
        cavity_analysis=analysis,
        guest_indices=tuple(site for item in measured for site in item.inserted_guest_indices),
    )


def _worker_count(requested: int | None) -> int:
    return max(1, int(requested)) if requested else granted_cores()
