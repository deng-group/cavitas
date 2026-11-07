"""A process pool for a script, hosted by a helper interpreter the script starts.

A spawned worker imports its parent's ``__main__`` before anything else. Under
a kernel or ``python -m`` that is a guarded launcher; under ``python script.py``
it is the script, run again in every worker -- a script that serves a page and
waits for Ctrl-C would hang every worker on its own copy. So a script's pool is
not started in the script. It is started in a helper run as ``python -m
cavitas.studio.frame_pool``, whose ``__main__`` is this module, and the script
hands it work over a pipe.

The helper answers a whole :meth:`FramePool.map` at once: one length-prefixed
pickled request of a callable and its argument tuples, one answer of the
results or the exception they raised. A request the helper cannot load -- a
function defined in the script itself -- is answered as a broken pool, so the
caller runs it on threads in its own interpreter. Anything that ends the conversation -- the helper gone,
a pipe closed, an answer that will not unpickle -- is reported as
:class:`~concurrent.futures.process.BrokenProcessPool`, which is what a caller of
a pool already handles. The helper exits when the script's end of the pipe
closes, so it never outlives the script, and it runs in a session of its own (a
process group of its own on Windows, which Ctrl-C does not reach),
so the Ctrl-C that stops the script is not also a traceback from every worker.
"""

from __future__ import annotations

import contextlib
import multiprocessing
import os
import pickle
import subprocess
import sys
import threading
import time
from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from typing import Any, Callable, Iterable


class FramePool:
    """``map`` over a process pool living in a helper interpreter."""

    def __init__(self, workers: int):
        self._helper = subprocess.Popen(
            [sys.executable, "-m", __name__, str(workers)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            env={**os.environ, "PYTHONPATH": os.pathsep.join(path for path in sys.path if path)},
            start_new_session=True,
            creationflags=getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0),
        )
        self._talking = threading.Lock()

    def map(self, function: Callable[..., Any], *iterables: Iterable[Any]) -> list[Any]:
        try:
            request = pickle.dumps((function, list(zip(*iterables))))
        except Exception as failure:  # noqa: BLE001 - work only this interpreter can run
            raise BrokenProcessPool(f"the frame search cannot be sent to the helper ({failure!r})") from failure
        with self._talking:
            try:
                _send(self._helper.stdin, request)
                status, answer = pickle.loads(_receive(self._helper.stdout))
            except Exception as failure:  # noqa: BLE001 - every way the conversation ends
                raise BrokenProcessPool(f"the frame-search helper stopped answering ({failure!r})") from failure
        if status == BROKEN:
            raise BrokenProcessPool(answer)
        if status == FAILED:
            raise answer
        return answer

    def shutdown(self, wait: bool = True, **_: Any) -> None:
        with contextlib.suppress(OSError):
            self._helper.stdin.close()
        if wait:
            self._helper.wait()


DONE, FAILED, BROKEN = "done", "failed", "broken"


def _send(stream: Any, message: bytes) -> None:
    stream.write(len(message).to_bytes(8, "little") + message)
    stream.flush()


def _receive(stream: Any) -> bytes:
    size = int.from_bytes(_exactly(stream, 8), "little")
    return _exactly(stream, size)


def _exactly(stream: Any, size: int) -> bytes:
    message = stream.read(size)
    if len(message) != size:
        raise EOFError("the other end of the frame-search pipe closed")
    return message


def _answer(pool: ProcessPoolExecutor, request: bytes) -> tuple[str, Any]:
    try:
        function, arguments = pickle.loads(request)
    except Exception as failure:  # noqa: BLE001 - a request only its sender can run
        return BROKEN, f"the helper cannot load this frame search ({failure!r})"
    try:
        return DONE, list(pool.map(function, *zip(*arguments))) if arguments else []
    except BrokenProcessPool as failure:
        return BROKEN, str(failure)
    except Exception as failure:  # noqa: BLE001 - handed back to the caller to raise
        return FAILED, failure


def one_thread() -> None:
    """Run this worker's search on one thread: a pool of frame searches is already one process per core, and a search
    that also spread each nearest-atom query over every core would start eight threads per query in each of eight
    workers. On the M1 that made the 61 frames of a 270-site run take 44 s; one thread each takes the work the cores
    have (``cavitas.cavity.engine.native.worker_count`` reads ``NCPUS``)."""
    os.environ["NCPUS"] = "1"
    os.environ["OMP_NUM_THREADS"] = "1"


def frame_worker(parent: int) -> None:
    """Start a frame worker: one thread, and gone once the process that started it is (``_leave_with``), so a kernel
    or an app's search that was killed leaves no workers behind."""
    _leave_with(parent)


def _leave_with(helper: int, every: float = 2.0) -> None:
    """End this worker once the helper that started it is gone, however it went."""
    one_thread()
    if sys.platform == "win32":
        watch = _waiter_on_windows(helper)
    else:

        def watch() -> None:
            while os.getppid() == helper:
                time.sleep(every)
            os._exit(0)

    threading.Thread(target=watch, daemon=True).start()


def _waiter_on_windows(helper: int) -> Callable[[], None]:
    """Windows never re-parents an orphan, so ``getppid`` would not change: wait on the helper's handle instead."""
    import ctypes
    from ctypes import wintypes

    synchronize, infinite = 0x00100000, 0xFFFFFFFF
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.WaitForSingleObject.argtypes = (wintypes.HANDLE, wintypes.DWORD)
    handle = kernel32.OpenProcess(synchronize, False, helper)

    def watch() -> None:
        if handle:
            kernel32.WaitForSingleObject(handle, infinite)
        os._exit(0)

    return watch


def serve(workers: int) -> None:
    """Answer requests on stdin until it closes; every worker's output goes to stderr."""
    requests = os.fdopen(os.dup(0), "rb")
    answers = os.fdopen(os.dup(1), "wb")
    os.dup2(2, 1)
    with ProcessPoolExecutor(
        workers, mp_context=multiprocessing.get_context("spawn"), initializer=_leave_with, initargs=(os.getpid(),)
    ) as pool:
        while True:
            try:
                request = _receive(requests)
            except EOFError:
                return
            answer = _answer(pool, request)
            try:
                message = pickle.dumps(answer)
            except Exception:  # noqa: BLE001 - an exception that will not pickle
                message = pickle.dumps((FAILED, RuntimeError(f"{type(answer[1]).__name__}: {answer[1]}")))
            _send(answers, message)


if __name__ == "__main__":
    serve(int(sys.argv[1]))
