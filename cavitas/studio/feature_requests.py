"""A feature's Python called in the process that drew the page: what a shown view answers on the ``compute`` route
(``spec/engine/workers.md``, "In a notebook and on a served page").

The page asks for a command to be run, then waits for news of it, one held question at a time, until it ends. A result's
arrays stay here as ``.npy`` bytes, fetched as a run's frames are (:mod:`cavitas.studio.stream_serving`), until the page
lets them go.
"""

from __future__ import annotations

import io
import secrets
import sys
import threading
import traceback
from collections.abc import Mapping
from typing import Any

import numpy as np

from ..feature import Answer, BadCall, Cancelled, Job, Refused, Run, call, call_view
from ..features.bundle import Refused as NotInstalled
from ..features.page import features_question
from ..features.workers import WORKERS, Failed

#: Seconds one question about running work is held, at most.
HOLD_SECONDS = 20.0
#: Seconds a question about work not asked for yet is held: two messages of a page may overtake each other.
OVERTAKEN_SECONDS = 5.0


class _Work:
    """One command being run: the last progress it told, and how it ended."""

    def __init__(self, changed: threading.Condition) -> None:
        self._changed = changed
        self.job = Job(self._told)
        self.progress: tuple[float, float] | None = None
        self.reports = 0
        self.end: dict[str, Any] | None = None
        self.arrays: list[int] = []

    def _told(self, done: float, total: float) -> None:
        with self._changed:
            self.progress = (done, total)
            self.reports += 1
            self._changed.notify_all()

    def ended(self, end: dict[str, Any]) -> None:
        with self._changed:
            self.end = {"error": "cancelled"} if self.job.cancelled else end
            self._changed.notify_all()


class Works:
    """The work one view's pages have asked for, and the arrays they have still to fetch."""

    def __init__(self, view: Any) -> None:
        from .stream_serving import register_answers

        self.token = secrets.token_hex(12)
        self._view = view
        self._changed = threading.Condition()
        self._works: dict[str, _Work] = {}
        self._arrays: dict[int, np.ndarray] = {}
        self._numbered = 0
        register_answers(self)

    def answer(self, asked: Mapping[str, Any]) -> dict[str, Any]:
        name = str(asked.get("work"))
        answers = {
            "run": self._run,
            "wait": self._wait,
            "cancel": self._cancel,
            "release": self._release,
        }
        if asked.get("op") not in answers:
            return {"ok": False, "work": name, "error": f"a compute question is one of {', '.join(answers)}"}
        return {"ok": True, "work": name, **answers[asked["op"]](name, asked)}

    def _run(self, name: str, asked: Mapping[str, Any]) -> dict[str, Any]:
        with self._changed:
            if name in self._works:
                return {"ok": False, "error": "this work was asked for twice under one name"}
            work = self._works[name] = _Work(self._changed)
            self._changed.notify_all()
        threading.Thread(target=self._work, args=(work, dict(asked)), name=f"cavitas-{asked.get('command')}", daemon=True).start()
        return {}

    def _work(self, work: _Work, asked: Mapping[str, Any]) -> None:
        try:
            command, parameters, feature = str(asked["command"]), asked.get("parameters") or {}, asked.get("feature")
            if feature and WORKERS.runs(feature):
                answer = WORKERS.call(feature, command, run_on_screen(self._view, asked), work.job, parameters)
            else:
                answer = call_view(command, self._view, work.job, parameters, feature)
                if answer is None:
                    answer = call(command, run_on_screen(self._view, asked), work.job, parameters, feature)
            work.ended(self._kept(work, answer))
        except Cancelled:
            work.job.cancel()
            work.ended({})
        except (BadCall, Failed, NotInstalled, Refused) as refused:
            work.ended({"error": str(refused)})
        except BaseException as failure:  # noqa: BLE001 - the page shows this to somebody
            traceback.print_exc(file=sys.stderr)
            work.ended({"error": f"{type(failure).__name__}: {failure}"})

    def _kept(self, work: _Work, answer: Answer) -> dict[str, Any]:
        """The answer with a number where each array stood."""

        def numbered(arrays: Mapping[str, np.ndarray]) -> dict[str, int]:
            places = {}
            for name, array in arrays.items():
                self._numbered += 1
                self._arrays[self._numbered] = array
                work.arrays.append(self._numbered)
                places[name] = self._numbered
            return places

        with self._changed:
            work.job.check()
            return {
                "token": self.token,
                "values": answer.values,
                "layers": answer.layers,
                "arrays": numbered(answer.arrays),
                "layerArrays": numbered(answer.layer_arrays),
            }

    def _wait(self, name: str, asked: Mapping[str, Any]) -> dict[str, Any]:
        seen = int(asked.get("seen") or 0)
        with self._changed:
            self._changed.wait_for(lambda: name in self._works, OVERTAKEN_SECONDS)
            work = self._works.get(name)
            if work is None:
                return {"end": {"error": "this session is not running that work; it may have been restarted"}}
            self._changed.wait_for(lambda: work.end is not None or work.reports > seen, HOLD_SECONDS)
            return {"seen": work.reports, "progress": work.progress, "end": work.end}

    def _cancel(self, name: str, _asked: Mapping[str, Any]) -> dict[str, Any]:
        with self._changed:
            work = self._works.get(name)
        if work is not None:
            work.job.cancel()
            # A function that never says how far it is runs on; nobody waits for it any more.
            work.ended({})
        return {}

    def _release(self, name: str, _asked: Mapping[str, Any]) -> dict[str, Any]:
        with self._changed:
            work = self._works.pop(name, None)
            for number in work.arrays if work is not None else ():
                self._arrays.pop(number, None)
            if work is not None and work.end is None:
                # Let go before its cancel was read, which a page sends beside it: nothing else would stop the function.
                work.job.cancel()
        return {}

    def array(self, number: int) -> bytes | None:
        """An array of an answer, as the bytes of a ``.npy`` file."""
        array = self._arrays.get(number)
        if array is None:
            return None
        written = io.BytesIO()
        np.save(written, array, allow_pickle=False)
        return written.getvalue()


class FeatureRequests:
    """What a view does when a feature of its page asks for Python."""

    def compute_request(self, request: Mapping[str, Any]) -> dict[str, Any]:
        told = features_question(self, request)
        if told is not None:
            return told
        works = self.__dict__.get("_works") or self.__dict__.setdefault("_works", Works(self))
        return works.answer(dict(request.get("compute") or {}))


def run_on_screen(view: Any, asked: Mapping[str, Any]) -> Run:
    """The frames ``first`` to ``last`` of a view as its page draws them, with the sites the page says it moved."""
    from .trajectory_view import _drawn_sites

    first, last = int(asked["first"]), int(asked["last"])
    document = view.document
    frames = document.get("frames") or {}
    symbols = [site["symbol"] for site in document["sites"]]
    given = range(first, last + 1)
    cells = np.broadcast_to(np.asarray(document["lattice"]["matrix"], dtype=float), (len(given), 3, 3))
    if frames.get("count"):
        count = int(frames["count"])
        _within(given, count)
        if frames.get("stream"):
            positions = view.stream.frames_placed(given)
        else:
            positions = _carried(frames, given)
    elif view.selection is not None:
        items = view.selection.get("items") or []
        _within(given, len(items))
        members = [_member(view, index) for index in given]
        symbols = [site["symbol"] for site in members[0]["sites"]]
        if any(len(member["sites"]) != len(symbols) for member in members):
            raise ValueError("these structures hold different numbers of atoms, so they are no run; ask for one of them")
        positions = np.stack([_drawn_sites(member) for member in members])
        cells = np.stack([np.asarray(member["lattice"]["matrix"], dtype=float) for member in members])
    else:
        _within(given, 1)
        positions = np.array(_drawn_sites(document))[None]
    for moved in asked.get("moved") or ():
        positions[int(moved["frame"]) - first, moved["sites"]] = np.asarray(moved["positions"], dtype=float).reshape(-1, 3)
    positions.flags.writeable = False
    return Run(str(asked.get("run")), int(asked.get("snapshot") or 0), first, symbols, positions, cells)


def _within(given: range, count: int) -> None:
    if not given or given[0] < 0 or given[-1] >= count:
        raise ValueError(f"frames {given.start} to {given.stop - 1} are not in this run (0 to {count - 1})")


def _carried(frames: Mapping[str, Any], given: range) -> np.ndarray:
    """Frames that ride inside the document; a site a frame lacks is NaN."""
    import base64

    sites = int(frames["sites"])
    held = np.frombuffer(base64.b64decode(frames["positions"]), dtype=np.float32).reshape(-1, sites, 3)
    positions = held[given.start : given.stop].astype(float)
    if frames.get("present"):
        present = np.frombuffer(base64.b64decode(frames["present"]), dtype=np.uint8).reshape(-1, sites)
        positions[present[given.start : given.stop] == 0] = np.nan
    return positions


def _member(view: Any, index: int) -> Mapping[str, Any]:
    documents = view.selection.get("documents") or []
    if index < len(documents) and documents[index] is not None:
        return documents[index]
    from .selection import member_document

    return member_document(view._members.items[index], **view._member_options)
