"""A wall-clock limit on one structure's export, on every platform.

Where ``SIGALRM`` exists and the caller is the main thread, the limit is an
interval timer whose handler raises. Elsewhere -- Windows, which has no
``SIGALRM``, or any thread but the main one -- a timer thread raises the same
error in the calling thread through ``PyThreadState_SetAsyncExc``. Both raise
between Python-visible steps and neither inside a single compiled call.
"""

from __future__ import annotations

import ctypes
import signal
import threading


class time_limit:
    """Raise ``TimeoutError`` in the wrapped block once ``seconds`` have passed; nothing when unset."""

    def __init__(self, seconds: float | None):
        self.seconds = seconds
        self.message = f"exceeded the {seconds:g}s limit for one structure" if seconds else ""

    def __enter__(self) -> None:
        if not self.seconds:
            return
        if hasattr(signal, "SIGALRM") and threading.current_thread() is threading.main_thread():
            self._enter_alarm()
        else:
            self._enter_timer()

    def __exit__(self, *_exception: object) -> None:
        if not self.seconds:
            return
        if hasattr(self, "_previous"):
            signal.setitimer(signal.ITIMER_REAL, 0.0)
            signal.signal(signal.SIGALRM, self._previous)
            return
        with self._lock:
            self._timer.cancel()
            self._finished = True
            if self._fired:
                _raise_in(self._thread, None)

    def _enter_alarm(self) -> None:
        def expire(_number: int, _frame: object) -> None:
            raise TimeoutError(self.message)

        self._previous = signal.signal(signal.SIGALRM, expire)
        signal.setitimer(signal.ITIMER_REAL, self.seconds)

    def _enter_timer(self) -> None:
        message = self.message
        expired = type("TimeoutError", (TimeoutError,), {"__str__": lambda _self: message})
        self._thread = threading.get_ident()
        self._lock = threading.Lock()
        self._fired = self._finished = False

        def expire() -> None:
            with self._lock:
                if not self._finished:
                    self._fired = True
                    _raise_in(self._thread, expired)

        self._timer = threading.Timer(self.seconds, expire)
        self._timer.daemon = True
        self._timer.start()


def _raise_in(thread: int, exception: type[BaseException] | None) -> None:
    """Raise ``exception`` in ``thread`` at its next bytecode; ``None`` withdraws one not yet raised."""
    ctypes.pythonapi.PyThreadState_SetAsyncExc(ctypes.c_ulong(thread), ctypes.py_object(exception) if exception else None)
