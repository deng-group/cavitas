"""The cavity search a viewer runs for a scene handed none, asked once per question.

Every search a page asks for goes through :func:`search_cavities`, which is
where the process decides how many run at once and where the same question
asked twice is answered from a table of finished searches.
"""

from __future__ import annotations

import json
import threading
from collections import OrderedDict
from collections.abc import Iterable
from dataclasses import asdict
from hashlib import sha256
from typing import Any

from .. import __version__
from ..guest.identity import infer_probe_guest
from ..queries import searches


#: How many finished searches one interpreter keeps.
#:
#: A notebook draws a handful of structures at a time and draws each of them in
#: as many cells as the argument needs; sixty-four covers that with room over,
#: and the entries are cavity menus rather than geometry, so the whole table is
#: smaller than one scene document. It is a cache and not a record: nothing is
#: lost when an entry is dropped, only spent again.
SEARCHES_KEPT = 64

_finished: "OrderedDict[str, Any]" = OrderedDict()
_running: dict[str, threading.Event] = {}
_searching = threading.Lock()


def forget_searches() -> None:
    """Empty the table of finished searches.

    Nothing in a session needs this: an entry is only ever an answer that was
    already correct, and dropping it costs the search again. It exists for a
    test that is about what the search *costs* -- how many run at once, and what
    a caller past the end of the line is told -- because a question already
    answered never reaches the queue, which is the whole point of the table and
    would otherwise make those tests depend on which of them ran first.
    """
    with _searching:
        _finished.clear()


def _search_key(
    structure: Any,
    guest_indices: tuple[int, ...],
    guest: str | None,
    bonding: Any,
    bonds: Any,
    min_radius: float | None,
    min_separation: float | None,
    accuracy: str = "low",
    shape: tuple = (0.4, None, "pymatgen", None, None),
) -> str | None:
    """What two searches have to agree on to be the same search, or ``None``.

    ``None`` means "ask again": an argument this cannot digest is an argument
    two callers might disagree about invisibly, and serving one of them the
    other's cavities would be worse than searching twice. Nothing here guesses.

    The structure is named by its fingerprint rather than by the bytes it was
    parsed from, which is the opposite of the rule :mod:`cavitas.cache` follows
    and for the opposite reason: that store is a corpus that must survive this
    package being edited, and this table dies with the interpreter, so the risk
    it is guarding against -- a parser change silently re-keying everything --
    cannot arise here. A viewer handed a structure built in the session has no
    bytes to digest at all, and that is the ordinary case in a notebook.
    """
    from ..bonding import resolve_bonding
    from ..cavity.analysis import _structure_fingerprint

    try:
        payload = json.dumps(
            {
                "cavitas": __version__,
                "structure": _structure_fingerprint(structure),
                "excluded": sorted(guest_indices),
                "guest": guest,
                "bonding": asdict(resolve_bonding(bonding)),
                "bonds": None if bonds is None else list(bonds),
                "minRadius": min_radius,
                "minSeparation": min_separation,
                "accuracy": accuracy,
                "shape": list(shape),
            },
            sort_keys=True,
            separators=(",", ":"),
            default=list,
        )
    except Exception:  # noqa: BLE001 - an undigestible argument is not an error
        return None
    return sha256(payload.encode("utf-8")).hexdigest()


def search_cavities(
    structure: Any,
    guest_indices: Iterable[int] = (),
    *,
    guest: str | None = None,
    bonding: Any = None,
    bonds: Any = None,
    min_radius: float | None = None,
    min_separation: float | None = None,
    pressed: bool = True,
    accuracy: str = "low",
    narrowing: float = 0.4,
    region_probe: float | None = None,
    radii: str = "pymatgen",
    depth: float | None = None,
    separation: float | None = None,
) -> Any:
    """The cavities of the host in ``structure``, for a scene handed none.

    Every maximum rather than a ranked few: the viewer draws a whole cell, and a
    marker limit is a claim about which cavities matter that a picture of the
    structure cannot support. Naming a ``guest`` raises the floor to what that
    molecule needs, so the markers then mean "cavities that admit it". When no
    guest is named, one detected molecular species with a known kinetic diameter
    supplies that identity automatically; mixed, unknown, or absent guests keep
    the search unsized. ``min_radius`` says the same thing as a length,
    and ``min_separation`` is how far apart two clearance maxima have to be
    before they are two cavities rather than one -- the tolerance under which
    the same void found twice is merged back into itself.

    The molecules the structure arrived with are kept out of the host, because a
    guest sitting in a cavity would otherwise fill the cavity it is sitting in,
    and the scene names each of those molecules for the cavity it is found in.

    Hydrogen positions are not checked here. The warning is about the input and
    not about the search, and a viewer that repeated it every time a structure
    was drawn would train somebody to stop reading it; :func:`cavitas.load_structure`
    and :func:`cavitas.analyze_cavities` are where it is raised.

    The whole :class:`~cavitas.cavity.analysis.CavityAnalysis` comes back rather
    than its cavities alone. It is a sequence of them, so it draws the same, and
    it carries the settings the scene then states: the floor the search ran at,
    which is the floor the panel's own size filter may not go below.

    ``narrowing``, ``region_probe`` and ``radii`` are the search's own (:class:`~cavitas.cavity.analysis.
    CavitySearchSettings`). ``accuracy`` is the search's (:attr:`~cavitas.cavity.analysis.CavitySearchSettings.accuracy`):
    a viewer reads its spheres and regions off one 0.6 angstrom grid unless asked
    for ``"medium"`` or ``"exact"``.

    This is the one door every search a page asks for goes through -- the scene's
    own, a member of a set's, and the one the panel's button presses -- so it is
    where the process decides how many of them run at once. A caller on its own
    waits for nothing and takes the machine; the fourth caller waits, and the
    twentieth is refused in a sentence. See :mod:`cavitas.queries`.

    It is also where the same question asked twice is answered once. A notebook
    holds one viewer per cell and a page of them is usually a page *about* one
    structure, so twenty cells drawing one framework used to be twenty identical
    searches -- and every reload was twenty more, because the page's own
    book-keeping of what it had already asked lasts only as long as the page.
    The first caller searches; callers behind it on the same question wait for
    that answer rather than for a slot, and callers arriving afterwards read it.
    An analysis is immutable, so there is one of it and they all hold it.
    """
    from ..cavity.analysis import analyze_cavities

    # Materialised before anything reads them: both are declared as iterables,
    # and a generator that had been digested for the key would reach the search
    # already spent.
    guest_indices = tuple(int(index) for index in guest_indices)
    bonds = None if bonds is None else tuple(bonds)
    if guest is None:
        guest = infer_probe_guest(structure, bonding=bonding, bonds=bonds)

    def run() -> Any:
        with searches().slot(pressed=pressed):
            return analyze_cavities(
                structure,
                top_k=None,
                guest=guest,
                min_radius=min_radius,
                **({} if min_separation is None else {"min_separation": min_separation}),
                excluded_indices=guest_indices,
                auto_exclude_guests=True,
                bonding=bonding,
                bonds=bonds,
                check_hydrogens=False,
                accuracy=accuracy,
                narrowing=narrowing,
                region_probe=region_probe,
                radii=radii,
                depth=depth,
                separation=separation,
            )

    key = _search_key(structure, guest_indices, guest, bonding, bonds, min_radius, min_separation, accuracy,
                      (narrowing, region_probe, radii, depth, separation))
    if key is None:
        return run()

    while True:
        with _searching:
            if key in _finished:
                _finished.move_to_end(key)
                return _finished[key]
            ahead = _running.get(key)
            if ahead is None:
                _running[key] = threading.Event()
                break
        # Waited on outside the lock and without a slot, so a caller queued
        # behind an identical search is not also occupying the line for a
        # different one. A search that failed leaves nothing filed, and whoever
        # wakes to find that takes its turn rather than inheriting the failure.
        ahead.wait()

    answer: Any = None
    try:
        answer = run()
    finally:
        with _searching:
            if answer is not None:
                _finished[key] = answer
                while len(_finished) > SEARCHES_KEPT:
                    _finished.popitem(last=False)
            # Filed before the others are woken, so nobody wakes into a table
            # that does not yet hold the answer they waited for.
            waiting = _running.pop(key, None)
        if waiting is not None:
            waiting.set()
    return answer
