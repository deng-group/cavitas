"""What has to be true before any test module is imported.

There are two things. The first is how many threads numpy's BLAS may start.

Left alone, OpenBLAS starts one thread per core in every process that imports
numpy, and they spin after every call. Many workers doing that at once were
most of the suite's CPU, and no test here multiplies matrices
large enough to want a second thread. So one thread, set before numpy is first
imported, and inherited by every subprocess a test starts.

The second is about running the suite in parallel.

The linked-window tests bind real sockets on a real, fixed port, because a fixed
port is the feature: nothing forwards this one for the user, so an ephemeral one
could never be reached, and the tests assert the number rather than accepting
whatever was free. Under ``pytest -n`` that assertion is a race — four workers
reach for 8766 and three of them are told it is taken — and the failure looks
like a defect in the hub rather than two tests standing on each other.

So each worker is given a band of its own, four numbers wide, starting where the
last one ended. ``gw0`` keeps 8766 when it is free, so the numbers in the
assertions and in the README stay the ones somebody actually forwards.

**A band somebody else is standing on is passed over.** Sixty-four workers
reach from 8766 to 9021, and a shared login node has other people's servers in
that range (a Jupyter on 8888, something on 9005 to 9009, a user's own kernel on
8766); the tests that happened to land on those workers failed, differently in
every run, because xdist hands tests out differently every run. So a worker
checks every port of its band can be bound before taking it, and otherwise
tries the band one lap of workers further on, and the next: worker ``w`` of
``n`` tries bands ``w``, ``w + n``, ``w + 2n``, which no other worker tries, so
no two workers can move onto the same one.

This is done at import rather than in a fixture because a test module writes
``from cavitas.studio.session import DEFAULT_LINK_PORT`` and takes a copy of the
number as it stands. conftest is imported before any of them, which is the one
moment the copy can still be changed — and it is why
:func:`cavitas.studio.session.link_ports` reads the constant when it is called
instead of capturing it as a default argument.

And no test keeps a streamed run's pieces in the user's own store: ``CAVITAS_STORE``
points into a directory of the session's own, and ``CAVITAS_FEATURES`` with it, set before cavitas is imported.
"""

from __future__ import annotations

import os
import socket
import tempfile

for _threads in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ.setdefault(_threads, "1")
os.environ["CAVITAS_STORE"] = tempfile.mkdtemp(prefix="cavitas-store-")
os.environ["CAVITAS_FEATURES"] = os.path.join(tempfile.mkdtemp(prefix="cavitas-features-"), "features")

import pytest  # noqa: E402

from cavitas.studio import session  # noqa: E402


def _worker_index() -> int:
    """Which parallel worker this is, or zero when the run is serial.

    ``PYTEST_XDIST_WORKER`` is ``gw0``, ``gw1`` and so on, and is absent
    entirely without ``-n``. Anything else is read as the first worker rather
    than raising: a suite that refused to start because it could not parse a
    worker name would be a worse answer than a port clash.
    """
    name = os.environ.get("PYTEST_XDIST_WORKER", "")
    digits = name[2:] if name.startswith("gw") else ""
    return int(digits) if digits.isdigit() else 0


def _workers() -> int:
    """How many parallel workers there are, or one when the run is serial."""
    count = os.environ.get("PYTEST_XDIST_WORKER_COUNT", "")
    return int(count) if count.isdigit() and int(count) > 0 else 1


def _free(first: int, width: int) -> bool:
    """Whether every port of a band can be bound now, which is what its tests will do."""
    for port in range(first, first + width):
        with socket.socket() as probe:
            try:
                probe.bind(("127.0.0.1", port))
            except OSError:
                return False
    return True


def _band() -> int:
    """The first port of this worker's band: its own, or its next lap's where that is taken."""
    width = session.LINK_PORT_BAND
    worker, workers = _worker_index(), _workers()
    for lap in range(16):
        first = session.DEFAULT_LINK_PORT + (worker + lap * workers) * width
        if first + width > 65536:
            break
        if _free(first, width):
            return first
    return session.DEFAULT_LINK_PORT + worker * width


session.DEFAULT_LINK_PORT = _band()


@pytest.fixture(scope="session")
def chromium() -> None:
    """Skip, once a run, every test that needs playwright's Chromium where it will not start.

    A fixture rather than a ``skipif`` evaluated at import: that launched a
    browser while the suite was still being collected, in every module that
    asked, whether or not one test of it was going to run.
    """
    try:
        from playwright.sync_api import sync_playwright

        _close_kept_browsers()
        with sync_playwright() as driver:
            driver.chromium.launch(args=["--use-gl=angle", "--enable-unsafe-swiftshader"]).close()
    except Exception as refused:  # noqa: BLE001 - a browser that will not start is a skip
        pytest.skip(f"playwright's chromium will not start: {refused}")


def _close_kept_browsers() -> None:
    """Close the Chromium cavitas keeps for this thread's pictures (``movie._BROWSERS``).

    Playwright runs one sync driver a thread: while a picture test's browser is kept, a test that starts a driver of
    its own fails with "using Playwright Sync API inside the asyncio loop", and this fixture's probe failed the same
    way and skipped every browser test after it.
    """
    from cavitas.studio import movie

    movie._close_all()


@pytest.fixture
def own_driver() -> None:
    """For a test that starts its own ``sync_playwright()``: cavitas's kept browser closed first."""
    _close_kept_browsers()
