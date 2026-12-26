"""Where a map being built can be stopped: a caller gives a check for the length of a search, and the search calls it
between its pieces. The check raises to stop it; a search given none pays one lookup a piece."""

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from contextvars import ContextVar

_check: ContextVar[Callable[[], None] | None] = ContextVar("cavity_stop", default=None)


@contextmanager
def stoppable(check: Callable[[], None]) -> Iterator[None]:
    token = _check.set(check)
    try:
        yield
    finally:
        _check.reset(token)


def checkpoint() -> None:
    check = _check.get()
    if check is not None:
        check()
