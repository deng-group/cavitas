"""The commands of installed features, run from a notebook or a served page: each feature's Python is a process of its own
environment, asked in the messages the app asks it in (``spec/engine/workers.md``).
"""

from __future__ import annotations

import atexit
import itertools
import json
import os
import subprocess
import sys
import tempfile
import threading
from collections import deque
from collections.abc import Mapping
from pathlib import Path
from typing import Any

import numpy as np

from .. import __version__
from ..feature import Answer, Cancelled, Job, Run
from ..feature_worker import CANCELLED, PROTOCOL

#: How long a cancelled command has to stop before its process is given up.
GRACE_SECONDS = 0.5


class Failed(RuntimeError):
    """A command's own failure, in the sentence the worker gave."""


class _Worker:
    """One process and the requests it holds."""

    def __init__(self, python: Path, module: str, aloud: bool) -> None:
        self._aloud = aloud
        self._process = subprocess.Popen(
            [str(python), "-m", "cavitas.feature_worker", module], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.PIPE, text=True, encoding="utf-8", errors="replace", cwd=tempfile.gettempdir(),
            env={name: value for name, value in os.environ.items() if name not in ("PYTHONPATH", "PYTHONHOME", "VIRTUAL_ENV")},
        )
        self._changed = threading.Condition()
        self._numbers = itertools.count(1)
        self._jobs: dict[int, Job | None] = {}
        self._ends: dict[int, dict[str, Any]] = {}
        self._said: deque[str] = deque(maxlen=1)
        self.given_up = False
        threading.Thread(target=self._listen, name="cavitas-feature", daemon=True).start()
        self._errors = threading.Thread(target=self._overhear, name="cavitas-feature-errors", daemon=True)
        self._errors.start()
        self._starting = threading.Lock()
        self._initialize: int | None = self._ask("initialize", {"protocol": PROTOCOL, "cavitas": __version__}, None)

    @property
    def takes_requests(self) -> bool:
        return not self.given_up and self._process.poll() is None

    def _overhear(self) -> None:
        for line in self._process.stderr:
            if self._aloud:
                sys.stderr.write(line)
            if line.strip():
                self._said.append(line.strip())

    def _listen(self) -> None:
        for line in self._process.stdout:
            try:
                message = json.loads(line)
            except ValueError:
                continue
            if message.get("method") == "progress":
                told = message["params"]
                job = self._jobs.get(told["id"])
                if job is not None:
                    try:
                        job.progress(told["done"], told["total"])
                    except Cancelled:
                        pass  # the request that waits says so to the process
            elif message.get("id") is not None:
                with self._changed:
                    if message["id"] in self._jobs:
                        self._ends[message["id"]] = message
                    self._changed.notify_all()
        self._process.wait()
        self._errors.join(1)
        with self._changed:
            self._changed.notify_all()

    def _tell(self, **message: Any) -> None:
        try:
            with self._changed:
                self._process.stdin.write(json.dumps({"jsonrpc": "2.0", **message}, separators=(",", ":")) + "\n")
                self._process.stdin.flush()
        except (OSError, ValueError):
            pass  # it has ended, which the request that waits finds

    def _ask(self, method: str, params: dict[str, Any], job: Job | None) -> int:
        with self._changed:
            number = next(self._numbers)
            self._jobs[number] = job
        self._tell(id=number, method=method, params=params)
        return number

    def _end(self, number: int, job: Job | None) -> dict[str, Any]:
        """Wait for a request's answer; one that is cancelled is given ``GRACE_SECONDS`` and then left."""
        told = False
        try:
            with self._changed:
                while number not in self._ends:
                    if self._process.poll() is not None and not self._errors.is_alive():
                        raise Failed(f"the feature's Python stopped: {self._said[0] if self._said else 'it said nothing'}")
                    if told:
                        if not self._changed.wait_for(lambda: number in self._ends, GRACE_SECONDS):
                            self.given_up = True
                        break
                    if job is not None and job.cancelled:
                        self._tell(method="cancel", params={"id": number})
                        told = True
                        continue
                    self._changed.wait(0.05)
                return self._ends.pop(number, {"error": {"code": CANCELLED}})
        finally:
            with self._changed:
                del self._jobs[number]
                idle = not self._jobs
            if self.given_up and idle:
                self.close()

    def run(self, command: str, run: Run, job: Job, parameters: Mapping[str, Any], feature: str) -> Answer:
        with self._starting:
            if self._initialize is not None:
                self._result(self._end(self._initialize, None))
                self._initialize = None
        with tempfile.TemporaryDirectory(prefix="cavitas-feature-") as folder:
            place = Path(folder)
            symbols = list(dict.fromkeys(run.symbols))
            numbers = {symbol: at for at, symbol in enumerate(symbols)}
            np.save(place / "positions.npy", np.asarray(run.positions, dtype="<f8"))
            np.save(place / "cells.npy", np.asarray(run.cells, dtype="<f8"))
            np.save(place / "species.npy", np.array([numbers[symbol] for symbol in run.symbols], dtype="<u2"))
            asked = {
                "command": command,
                "parameters": dict(parameters),
                "feature": feature,
                "run": run.id,
                "snapshot": run.snapshot,
                "first": run.first,
                "last": run.first + len(run.positions) - 1,
                "symbols": symbols,
                "folder": str(place),
                "positions": "positions.npy",
                "cells": "cells.npy",
                "species": "species.npy",
            }
            result = self._result(self._end(self._ask("run", asked, job), job))
            arrays = {name: np.load(place / file, allow_pickle=False) for name, file in result["arrays"].items()}
            layer_arrays = {name: np.load(place / file, allow_pickle=False) for name, file in result["layerArrays"].items()}
            return Answer(result["values"], arrays, result["layers"], layer_arrays)

    @staticmethod
    def _result(end: dict[str, Any]) -> dict[str, Any]:
        error = end.get("error")
        if error is None:
            return end["result"]
        if error["code"] == CANCELLED:
            raise Cancelled("cancelled")
        raise Failed(error["message"])

    def close(self) -> None:
        self.given_up = True
        self._process.kill()
        self._process.wait()


class Workers:
    """The features this process runs Python for, each with the version its page runs."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._places: dict[str, tuple[Path, str, bool]] = {}
        self._running: dict[str, _Worker] = {}
        atexit.register(self.close)

    def start(self, feature: str, folder: Path, module: str | None, aloud: bool = False) -> None:
        """Answer ``feature``'s commands from the version unpacked in ``folder``; its process starts with the first. With ``aloud``, what it prints is printed here."""
        if self._places.get(feature) == (folder, module, aloud):
            return
        self.stop(feature)
        if module:
            with self._lock:
                self._places[feature] = (folder, module, aloud)

    def runs(self, feature: str) -> bool:
        return feature in self._places

    def stop(self, feature: str) -> None:
        with self._lock:
            self._places.pop(feature, None)
            worker = self._running.pop(feature, None)
        if worker is not None:
            worker.close()

    def close(self) -> None:
        for feature in list(self._places):
            self.stop(feature)

    def call(self, feature: str, command: str, run: Run, job: Job, parameters: Mapping[str, Any]) -> Answer:
        from .environment import ready

        with self._lock:
            folder, module, aloud = self._places[feature]
            worker = self._running.get(feature)
            if worker is None or not worker.takes_requests:
                worker = self._running[feature] = _Worker(ready(folder), module, aloud)
        return worker.run(command, run, job, parameters, feature)


#: This process's.
WORKERS = Workers()
