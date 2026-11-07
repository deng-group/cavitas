"""How much of this machine one piece of geometry may take.

Two policies, and they are one question asked at two scales.

**How many cavity searches this process runs at once.** A served viewer answers
``/search`` on a thread per request, so a second window, a second tab, or a
second person through the same forward starts a second search while the first
is still running, and until this module existed nothing bounded that. The panel
stops one page pressing twice; it cannot stop two pages, and the process serving
them is one process.

**How many threads one spatial query inside a search may ask for.** Both halves
of the package search k-d trees -- the cavity refiner over the periodic image
shell, the pose search over the framework -- and both were asking SciPy for
every core on the machine regardless of how much there was to do.

They belong in one module because the second answer depends on the first. A
search that asks for every core is right when it is the only one running and
wrong when four are: four searches each taking the whole machine get a quarter
of it each, and every one of them finishes later than it would have alone. So
the number running is also the divisor, and a search takes its share rather
than the lot.

It lives at the top level because the callers are in different subpackages and
neither may import the other: ``cavitas.guest`` reaches ``cavitas.cavity``
through its own ``__init__``, so a constant shared the other way round closes a
cycle at import time. Nothing here imports anything of cavitas's own.
"""

from __future__ import annotations

import os
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from time import perf_counter

#: Points below which one thread answers a tree query sooner than many do.
#: ``cKDTree.query(workers=-1)`` pays to start its pool and then answers in
#: nearly flat time, while one thread answers in time proportional to the
#: points, so the pool first repays itself somewhere near fourteen thousand
#: points. The figure needs no tuning to a machine: the
#: callers ask about a thousand poses, about eighteen hundred simplex vertices
#: and about two hundred thousand grid nodes -- orders of magnitude either side
#: of it. Either way the answer is identical, which is why this decides only how
#: long a search takes and is part of no search's recorded settings.
PARALLEL_QUERY_POINTS = 16384

#: The most searches to run at once, however many cores there are. A cavity
#: search holds one core for most of its length, so the ceiling is not about
#: saturating the machine: it is about a login node shared with everybody else's
#: work, where a viewer somebody has open should cost a handful of cores and not
#: sixty-four. A machine with fewer cores than this runs fewer.
#:
#: Eight rather than four because a notebook is one viewer per cell and every
#: cell searches as its frame loads, so the number decides how long a page of
#: twenty takes to fill: four at a time is five rounds, eight is three. Two of
#: the eight are held back for whoever is at the panel
#: (:data:`RESERVED_FOR_A_PRESS`), so the fan-out runs six wide -- still half as
#: much again as the whole allowance used to be. Eight of a shared node's cores,
#: briefly, for the thing somebody is looking at is a fair share; it is the
#: order of magnitude below the node that the argument above is about.
SEARCH_LIMIT = 8

#: How many searches may wait per running slot before the next one is refused.
#: A line has to be bounded as well as the running, because the page at the far
#: end gives up after two minutes and a search nobody is waiting for any more
#: still costs a core when its turn comes.
#:
#: This was four, and the argument for four was that "forty deep is a page in a
#: loop, and the refusal is the only thing that tells them so". That argument
#: was about one page pressing one button repeatedly, and it no longer reaches
#: this line: an identical question asked again waits on the search already
#: running for it and takes no place here at all, so forty presses now occupy
#: one slot and nothing else. See :func:`cavitas.studio.web.search_cavities`.
#:
#: What the bound has to fit instead is a notebook. One viewer per cell is the
#: ordinary way this is used, each cell a different structure, and every one of
#: them asks as its frame loads -- so twenty panels are twenty distinct searches
#: arriving together, and a line four deep per slot refused every panel past the
#: twentieth by name. Sixteen holds a notebook several times over while still
#: refusing something that is genuinely unbounded.
WAITING_PER_SLOT = 16

#: Running slots a scene opening on its own may not take, so that somebody who
#: presses the button is answered now rather than behind the fan-out.
#:
#: The two searches cost the session exactly the same and are worth completely
#: different amounts. A scene that opens and searches itself is nobody's
#: question: twenty frames do it at once as a page loads, and no one is watching
#: any particular one of them. A press is somebody sitting in front of the
#: panel having just asked. Without a reservation the press is simply the
#: twenty-first arrival and waits out the whole fan-out -- several seconds in
#: which the button says "Searching" and the session looks broken.
#:
#: Two, so that a press is still answered at once while another press is being
#: answered -- a linked window and the notebook frame it was opened from are two
#: people's worth of pressing on one session, and a panel whose own button had
#: to wait for somebody else's would be the same complaint one level in. A
#: machine granted so few cores that the limit falls to two or one keeps fewer,
#: or none, because there would be nothing left to open a scene with.
RESERVED_FOR_A_PRESS = 2


def granted_cores() -> int:
    """The cores this process may use: what the scheduler granted, else the machine's.

    ``NCPUS`` is what PBS sets on a job, and it is the honest number inside one:
    ``os.cpu_count()`` reports the node, which on a shared node is not what this
    job was given.
    """
    granted = os.environ.get("NCPUS")
    if granted and granted.isdigit():
        return max(1, int(granted))
    return os.cpu_count() or 1


class Busy(RuntimeError):
    """Raised when the waiting line is full, saying what to do about it."""


@dataclass(frozen=True, slots=True)
class Place:
    """Where one search stood in the line, and how long it stood there."""

    behind: int
    """How many searches were ahead of this one when it arrived."""

    waited: float
    """Seconds spent waiting for a slot, which is zero when one was free."""


class SearchQueue:
    """A bounded number of searches running, and a bounded line for the rest.

    A semaphore alone would bound the running and let the line grow without
    limit, which is the failure that looks like success: every request is
    accepted, none is refused, and the page that asked first has long since
    given up by the time its turn comes. So the line is bounded too, and a
    request past the end of it is refused in a sentence rather than queued into
    a timeout.

    Turns are taken in the order they were asked for, because that is what
    CPython's semaphore does -- ``release`` notifies the condition, and the
    condition wakes the oldest waiter. It is a property of the implementation
    rather than a promise of the interface, which is worth knowing but not worth
    writing a second queue to guarantee: what this has to prevent is thrashing
    and unbounded growth, and both are prevented by the two numbers.
    """

    def __init__(self, running: int | None = None, waiting: int | None = None) -> None:
        self.limit = max(1, running or min(SEARCH_LIMIT, granted_cores()))
        self.line = self.limit * WAITING_PER_SLOT if waiting is None else max(0, int(waiting))
        #: What a scene opening on its own may take, leaving the rest for a
        #: press. Never the whole allowance and never less than one: on a
        #: machine granted one slot there is nothing to reserve out of.
        self.opening_limit = max(1, self.limit - RESERVED_FOR_A_PRESS)
        # A condition rather than a semaphore, because the ceiling is not the
        # same for every caller and a semaphore has only one. Waiters are woken
        # all together for the same reason: they are waiting on different
        # ceilings, so waking one would sooner or later wake a caller that
        # cannot proceed while one that could went on waiting.
        self._room = threading.Condition()
        self._running = 0
        self._waiting = 0

    @property
    def running(self) -> int:
        """Searches doing geometry right now."""
        return self._running

    @property
    def waiting(self) -> int:
        """Searches holding a place in the line."""
        return self._waiting

    def share(self) -> int:
        """How many threads one query inside a running search may ask for.

        Every core when this search is the only one, and a share of them when it
        is not. Read at the moment the query starts rather than when the search
        did, so a search that began alone and now has company gives ground to it.
        """
        return max(1, granted_cores() // max(1, self._running))

    @contextmanager
    def slot(self, *, pressed: bool = True) -> Iterator[Place]:
        """Hold a running slot for the length of one search, or refuse to queue.

        A free slot is taken without joining the line at all, which is the
        common case and the one that has to cost nothing: a session showing one
        scene to one person queues for nothing, ever. Only a search that would
        have to wait is a search the line can be too long for.

        ``pressed`` says whether somebody is waiting for this particular answer.
        A press may take the whole allowance; a scene searching itself as it
        opens may not (:data:`RESERVED_FOR_A_PRESS`), so a page of twenty frames
        filling itself can never be the reason the button does nothing. It
        defaults to true, because every caller that has not thought about it is
        one a person is waiting on -- the panel's button, a linked window, a
        script at a prompt -- and the automatic case is the one place in the
        codebase that says so.

        The refusal is the interesting half. Everything else here is arithmetic
        on two counters; :class:`Busy` is the sentence somebody reads when the
        session is already doing as much as it is willing to.
        """
        ceiling = self.limit if pressed else self.opening_limit
        behind, waited = 0, 0.0
        with self._room:
            if self._running >= ceiling:
                if self._waiting >= self.line:
                    raise Busy(
                        f"this session is already running {self._running} cavity searches with "
                        f"{self._waiting} waiting, which is as many as it holds at once. Wait for "
                        "one to finish and ask again, or search fewer structures at a time"
                    )
                behind = self._running + self._waiting
                self._waiting += 1
                arrived = perf_counter()
                try:
                    while self._running >= ceiling:
                        self._room.wait()
                finally:
                    self._waiting -= 1
                waited = perf_counter() - arrived
            self._running += 1
        try:
            yield Place(behind=behind, waited=waited)
        finally:
            with self._room:
                self._running -= 1
                self._room.notify_all()


_queue: SearchQueue | None = None
_queue_lock = threading.Lock()


def searches() -> SearchQueue:
    """The one queue every cavity search a page asks for goes through.

    Built on first use rather than at import, so a process that reads ``NCPUS``
    from a job script sourced after cavitas was imported still gets the number
    the scheduler granted it.
    """
    global _queue
    with _queue_lock:
        if _queue is None:
            _queue = SearchQueue()
        return _queue


def set_searches(queue: SearchQueue | None) -> None:
    """Give this process a queue of its own, or clear it so the next call builds one.

    The built-in numbers suit a machine nobody else is on and a login node
    everybody is. A session that knows better -- a node reserved for one person,
    a viewer left open on a shared front end -- says so here rather than by
    editing a constant. Searches already running are unaffected: they hold slots
    in the queue they started under, and it lives until they let go of them.
    """
    global _queue
    with _queue_lock:
        _queue = queue


def query_workers(count: int) -> int:
    """The ``workers`` a ``cKDTree.query`` of ``count`` points should be given."""
    return searches().share() if count >= PARALLEL_QUERY_POINTS else 1
