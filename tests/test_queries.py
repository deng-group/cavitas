"""How much of this machine one search takes, and what happens when several ask."""

from __future__ import annotations

import threading
from time import perf_counter
import time

import pytest

from cavitas import queries
from cavitas.queries import Busy, SearchQueue, granted_cores, query_workers, searches


def _hold(queue: SearchQueue, seen: list, index: int, release: threading.Event) -> None:
    """One search's worth of holding a slot, or the refusal instead of one."""
    try:
        with queue.slot() as place:
            seen.append((index, place.behind))
            release.wait(timeout=10)
    except Busy as full:
        seen.append((index, str(full)))


def test_only_as_many_searches_run_as_the_queue_allows() -> None:
    queue = SearchQueue(running=2, waiting=8)
    release = threading.Event()
    seen: list = []

    threads = [threading.Thread(target=_hold, args=(queue, seen, index, release)) for index in range(5)]
    for thread in threads:
        thread.start()
    deadline = time.monotonic() + 10
    while queue.running < 2 and time.monotonic() < deadline:
        time.sleep(0.01)

    assert queue.running == 2
    assert len(seen) == 2
    release.set()
    for thread in threads:
        thread.join(timeout=10)

    # Everybody ran in the end, and the two counters came back to nothing.
    assert len(seen) == 5
    assert (queue.running, queue.waiting) == (0, 0)


def test_a_line_past_its_length_is_refused_rather_than_queued_into_a_timeout() -> None:
    """The failure that looks like success is accepting everything.

    A page gives up after two minutes, and a search nobody is waiting for any
    more still costs a core when its turn comes. So the line is bounded, and the
    request past the end of it is told so in a sentence it can show somebody.
    """
    queue = SearchQueue(running=1, waiting=1)
    release = threading.Event()
    seen: list = []

    threads = [threading.Thread(target=_hold, args=(queue, seen, index, release)) for index in range(2)]
    for thread in threads:
        thread.start()
    deadline = time.monotonic() + 10
    while (queue.running, queue.waiting) != (1, 1) and time.monotonic() < deadline:
        time.sleep(0.01)

    with pytest.raises(Busy) as refused:
        with queue.slot():
            pass

    assert "1 cavity searches" in str(refused.value)
    assert "wait for one to finish" in str(refused.value).lower()
    release.set()
    for thread in threads:
        thread.join(timeout=10)


def test_a_slot_says_how_many_were_ahead_of_it_and_how_long_it_waited() -> None:
    queue = SearchQueue(running=1, waiting=4)

    with queue.slot() as alone:
        assert (alone.behind, alone.waited < 0.5) == (0, True)


def test_a_search_takes_the_machine_alone_and_a_share_of_it_in_company() -> None:
    """The running limit is also the divisor.

    Four searches that each ask SciPy for every core get a quarter of the
    machine each and all four finish later than any one of them would have
    alone, which is the whole reason the two policies live in one module.
    """
    queue = SearchQueue(running=4, waiting=4)
    cores = granted_cores()

    assert queue.share() == cores
    with queue.slot():
        assert queue.share() == cores
        entered = threading.Event()
        release = threading.Event()

        def second() -> None:
            with queue.slot():
                entered.set()
                release.wait(timeout=10)

        thread = threading.Thread(target=second)
        thread.start()
        assert entered.wait(timeout=10)
        assert queue.share() == max(1, cores // 2)
        release.set()
        thread.join(timeout=10)


def test_a_small_query_asks_for_one_thread_however_many_are_running(monkeypatch) -> None:
    """The threshold is a speed choice about one query and nothing else."""
    monkeypatch.setattr(queries, "_queue", SearchQueue(running=4, waiting=4))

    assert query_workers(queries.PARALLEL_QUERY_POINTS - 1) == 1
    assert query_workers(queries.PARALLEL_QUERY_POINTS) == granted_cores()


def test_the_cores_a_job_was_granted_beat_the_ones_the_node_has(monkeypatch) -> None:
    """``os.cpu_count()`` reports the node, which on a shared one is not the job."""
    monkeypatch.setenv("NCPUS", "3")

    assert granted_cores() == 3


def test_a_session_can_be_given_a_queue_of_its_own(monkeypatch) -> None:
    monkeypatch.setattr(queries, "_queue", None)
    mine = SearchQueue(running=1, waiting=0)
    queries.set_searches(mine)

    assert searches() is mine

    queries.set_searches(None)
    assert searches() is not mine


def test_a_press_is_not_made_to_wait_behind_a_page_filling_itself() -> None:
    """The reservation, which is the whole reason the ceiling is per-caller.

    Twenty frames search as a notebook page loads, and none of those searches is
    anybody's question. The one that is -- somebody pressing the button, right
    now, watching -- must not be the twenty-first arrival.
    """
    queue = SearchQueue()
    filled = threading.Event()
    release = threading.Event()
    opened = []
    guard = threading.Lock()

    def opening() -> None:
        with queue.slot(pressed=False):
            with guard:
                opened.append(1)
                if len(opened) >= queue.opening_limit:
                    filled.set()
            release.wait(timeout=30)

    frames = [threading.Thread(target=opening) for _ in range(queue.opening_limit * 3)]
    try:
        for frame in frames:
            frame.start()
        assert filled.wait(timeout=30)

        started = perf_counter()
        with queue.slot(pressed=True) as place:
            waited = perf_counter() - started

        # Not "quickly": at all. A free slot is taken without joining the line.
        assert place.behind == 0
        assert place.waited == 0.0
        assert waited < 1.0
    finally:
        release.set()
        for frame in frames:
            frame.join(timeout=30)

    assert queue.running == 0
    assert queue.waiting == 0


def test_scenes_opening_on_their_own_cannot_take_the_whole_allowance() -> None:
    """What the reservation costs, stated as the number it is."""
    queue = SearchQueue(running=queries.SEARCH_LIMIT)

    assert queue.opening_limit == queue.limit - queries.RESERVED_FOR_A_PRESS
    assert queue.opening_limit >= 1


def test_a_machine_granted_one_slot_reserves_nothing_out_of_it() -> None:
    """There would be nothing left to open a scene with."""
    queue = SearchQueue(running=1, waiting=0)

    assert queue.limit == 1
    assert queue.opening_limit == 1


def test_a_notebook_of_panels_is_deeper_than_the_line_used_to_be() -> None:
    """One viewer per cell is the ordinary use, and it must not be refused.

    The line was four per slot, which refused every panel past the twentieth by
    name. What that depth defended against -- one page pressing the same button
    over and over -- no longer reaches the line at all, because an identical
    question waits on the search already running for it.
    """
    queue = SearchQueue(running=queries.SEARCH_LIMIT)

    assert queue.limit + queue.line >= 100
