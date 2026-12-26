"""A feature's Python: functions the feature's page calls by name (``spec/engine/workers.md``).

A function named with :func:`command` is given the run as it is on screen, a job to report to, and the parameters the page
passed, and returns arrays, values and layers::

    from cavitas.feature import command

    @command
    def msd(run, job, sites):
        return {"arrays": {"msd": mean_squared_displacement(run.positions, run.cells, sites, job.progress)}}

In a notebook it runs in the notebook's own process; the app runs it in one of its own (:mod:`cavitas.feature_worker`).
"""

from __future__ import annotations

import inspect
import math
import threading
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from time import monotonic
from typing import Any

import numpy as np

__all__ = ["Answer", "BadCall", "Cancelled", "Job", "Refused", "Run", "call", "call_view", "command", "commands"]

#: Seconds between two progress reports, at least; the last one is always sent.
REPORT_SECONDS = 0.05


@dataclass(frozen=True)
class Run:
    """The frames of a run as they are on screen."""

    id: str
    snapshot: int
    """The same number, the same coordinates."""
    first: int
    symbols: Sequence[str]
    positions: np.ndarray
    """``(frames, sites, 3)`` Cartesian angstroms; a site a frame lacks is NaN."""
    cells: np.ndarray
    """``(frames, 3, 3)``, each frame's cell vectors as rows."""

    @property
    def frames(self) -> range:
        """The numbers of the frames given, counted from zero in the run."""
        return range(self.first, self.first + len(self.positions))


class Cancelled(BaseException):
    """The page no longer wants the answer. No ``Exception``, so a function's own error handling lets it through."""


class BadCall(TypeError):
    """No command has the name asked for, or it does not take the parameters given."""


class Refused(Exception):
    """The command will not do what was asked: the page shows its words as they stand."""


class Job:
    """One call of a command: where it says how far it is, and hears that it was cancelled."""

    def __init__(self, report: Callable[[float, float], None] | None = None) -> None:
        self._report = report
        self._stopped = threading.Event()
        self._reported = -REPORT_SECONDS

    @property
    def cancelled(self) -> bool:
        return self._stopped.is_set()

    def cancel(self) -> None:
        self._stopped.set()

    def check(self) -> None:
        """Stop the function here if it was cancelled."""
        if self.cancelled:
            raise Cancelled("cancelled")

    def progress(self, done: float, total: float) -> None:
        """Say that ``done`` of ``total`` is finished, and stop the function here if it was cancelled."""
        self.check()
        now = monotonic()
        if self._report is not None and (done >= total or now - self._reported >= REPORT_SECONDS):
            self._reported = now
            self._report(float(done), float(total))


@dataclass(frozen=True)
class Answer:
    """What a command returned, in the forms that reach the page."""

    values: dict[str, Any] = field(default_factory=dict)
    arrays: dict[str, np.ndarray] = field(default_factory=dict)
    layers: dict[str, Any] = field(default_factory=dict)
    layer_arrays: dict[str, np.ndarray] = field(default_factory=dict)
    """The arrays that stood in ``layers``, where ``{"$array": name}`` stands now."""


_commands: dict[tuple[str | None, str], Callable[..., Any]] = {}
_view_commands: dict[tuple[str | None, str], Callable[..., Any]] = {}


def command(
    function: Callable[..., Any] | None = None, /, *, name: str | None = None, feature: str | None = None, view: bool = False
) -> Any:
    """Let a feature's page call this function by its name, or by ``name``; with ``feature``, only that feature's page.

    With ``view`` it works on the :class:`~cavitas.View` whose page asks: it is given that view where another function is
    given the run, and no coordinates are written for it. It is called only where there is a view, a notebook or a served
    page, before one of the same name that takes the run.
    """

    def declare(declared: Callable[..., Any]) -> Callable[..., Any]:
        (_view_commands if view else _commands)[feature, name or declared.__name__] = declared
        return declared

    return declare if function is None else declare(function)


def commands(feature: str | None = None) -> list[str]:
    """The names ``feature`` can call; without one, every name declared."""
    names = set()
    for owner, name in _commands:
        if feature is None or owner in (None, feature):
            names.add(name)
    return sorted(names)


def call_view(name: str, view: Any, job: Job, parameters: Mapping[str, Any], feature: str | None = None) -> Answer | None:
    """Run the command ``name`` on ``view``, or answer ``None`` when no command of that name takes a view."""
    function = _view_commands.get((feature, name)) or _view_commands.get((None, name))
    return None if function is None else _called(name, function, view, job, parameters)


def call(name: str, run: Run, job: Job, parameters: Mapping[str, Any], feature: str | None = None) -> Answer:
    """Run the command ``name`` and check what it returned."""
    function = _commands.get((feature, name)) or _commands.get((None, name))
    if function is None:
        offered = ", ".join(commands(feature)) or "none"
        raise BadCall(f'there is no command "{name}" here; the commands are: {offered}')
    return _called(name, function, run, job, parameters)


def _called(name: str, function: Callable[..., Any], given: Any, job: Job, parameters: Mapping[str, Any]) -> Answer:
    try:
        inspect.signature(function).bind(given, job, **parameters)
    except TypeError as mismatch:
        raise BadCall(f'the command "{name}" was called wrongly: {mismatch}') from None
    job.check()
    return _checked(name, function(given, job, **parameters))


def _checked(name: str, given: Any) -> Answer:
    given = {} if given is None else given
    if not isinstance(given, Mapping) or not set(given) <= {"arrays", "layers", "values"}:
        got = f"the keys {', '.join(map(str, given))}" if isinstance(given, Mapping) else type(given).__name__
        raise TypeError(f'the command "{name}" returns a mapping of "arrays", "values" and "layers", not {got}')
    arrays = {}
    for key, value in given.get("arrays", {}).items():
        arrays[str(key)] = _typed(key, np.asarray(value))
    layers, layer_arrays = _layers(given.get("layers", {}))
    return Answer(_json(given.get("values", {}), "values"), arrays, layers, layer_arrays)


def _layers(given: Mapping[str, Any]) -> tuple[dict[str, Any], dict[str, np.ndarray]]:
    """Layer descriptions with a name where each numpy array stood, in the form a page reads: one with the run's frames on
    its first axis says so (:mod:`cavitas.studio.layer_arrays`)."""
    layers: dict[str, Any] = {}
    taken: dict[str, np.ndarray] = {}
    if given:
        from .studio.layer_arrays import attached, detached
    for name, description in given.items():
        plain, arrays = detached(description)
        places = {}
        for key, array in arrays.items():
            if isinstance(array, np.ndarray):
                place = str(len(taken))
                taken[place] = _typed(f"layers.{name}", array)
                places[key] = {"$array": place}
            else:
                places[key] = array
        layers[str(name)] = _json(attached(plain, places), f"layers.{name}")
    return layers, taken


def _typed(name: Any, array: np.ndarray) -> np.ndarray:
    """``array`` as one of the four kinds a page has, in C order."""
    kind, size = array.dtype.kind, array.dtype.itemsize
    if kind == "f" and size <= 8:
        wanted = "<f4" if size <= 4 else "<f8"
    elif kind == "b" or (kind == "u" and size <= 4):
        wanted = "<u4"
    elif kind == "i" and size <= 4:
        wanted = "<i4"
    elif kind in "iu":
        low, high = (int(array.min()), int(array.max())) if array.size else (0, 0)
        if max(-low, high) > 2**53:
            raise ValueError(f'the array "{name}" holds whole numbers beyond 2^53, which a page cannot hold exactly')
        wanted = "<i4" if -(2**31) <= low and high < 2**31 else "<f8"
    else:
        raise TypeError(f'the array "{name}" is of {array.dtype}; a page takes real numbers and whole numbers')
    return np.ascontiguousarray(array, dtype=wanted).reshape(array.shape)


def _json(value: Any, path: str) -> Any:
    """``value`` as JSON holds it: numpy's numbers as Python's, and its arrays as lists."""
    if isinstance(value, Mapping):
        out = {}
        for key, item in value.items():
            out[str(key)] = _json(item, f"{path}.{key}")
        return out
    if isinstance(value, (np.ndarray, np.generic)):
        return _json(value.tolist(), path)
    if isinstance(value, (list, tuple)):
        return [_json(item, f"{path}.{at}") for at, item in enumerate(value)]
    if value is None or isinstance(value, (str, int)) or (isinstance(value, float) and math.isfinite(value)):
        return value
    raise ValueError(f'{path} is {value!r}, which JSON does not hold; an array may go in "arrays"')
