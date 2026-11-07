"""The per-structure time limit raises the same error by SIGALRM in the main thread and by a timer thread elsewhere.

The timer thread is the only path Windows has; running the limit in a worker thread exercises it here.
"""

import threading
import time

import pytest

from cavitas.export.time_limit import time_limit


def _spin_under(seconds: float) -> str:
    try:
        with time_limit(seconds):
            stop = time.perf_counter() + 5.0
            while time.perf_counter() < stop:
                sum(range(100))
    except Exception as failure:
        return f"{type(failure).__name__}: {failure}"
    return "finished"


def _in_a_thread(work, *arguments):
    found = []
    worker = threading.Thread(target=lambda: found.append(work(*arguments)))
    worker.start()
    worker.join()
    return found[0]


EXPIRED = "TimeoutError: exceeded the 0.02s limit for one structure"


def test_the_main_thread_is_stopped_with_the_limit_named():
    assert _spin_under(0.02) == EXPIRED


def test_another_thread_is_stopped_with_the_same_message():
    assert _in_a_thread(_spin_under, 0.02) == EXPIRED


@pytest.mark.parametrize("where", ["main", "thread"])
def test_a_block_that_ends_in_time_is_not_interrupted_afterwards(where):
    def quick() -> str:
        with time_limit(0.02):
            pass
        time.sleep(0.04)
        return "finished"

    assert (quick() if where == "main" else _in_a_thread(quick)) == "finished"


def test_no_limit_is_no_limit():
    with time_limit(None):
        pass
