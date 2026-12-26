"""The process the app runs a feature's Python in (``spec/engine/workers.md``)::

    python -m cavitas.feature_worker MODULE

It imports ``MODULE``, offers the commands it declares (:mod:`cavitas.feature`), and answers JSON-RPC 2.0 requests, one
message a line, until its input ends.
"""

from __future__ import annotations

import importlib
import json
import os
import sys
import threading
import traceback
from collections.abc import Mapping
from pathlib import Path
from typing import Any, TextIO

import numpy as np

from . import __version__
from .feature import Answer, BadCall, Cancelled, Job, Run, call, commands

PROTOCOL = 1

NOT_JSON, NOT_A_REQUEST, NO_METHOD, BAD_PARAMETERS = -32700, -32600, -32601, -32602
NOT_INITIALIZED, FAILED, CANCELLED = -32002, -32000, -32800


class Refused(Exception):
    def __init__(self, code: int, message: str, data: Any = None) -> None:
        super().__init__(message)
        self.code, self.data = code, data


class Worker:
    """The commands of one module, answered on ``answers``, each ``run`` on a thread of its own."""

    def __init__(self, module: str, answers: TextIO) -> None:
        self._module, self._answers = module, answers
        self._speaking = threading.Lock()
        self._ending = threading.Lock()
        self._jobs: dict[int, Job] = {}
        self._initialized = False

    def serve(self, requests: TextIO) -> None:
        """Answer every line until ``shutdown`` or the end of input."""
        for line in requests:
            if line.strip() and self._hear(line) == "shutdown":
                return

    def _hear(self, line: str) -> str | None:
        number = None
        try:
            try:
                message = json.loads(line)
            except ValueError as error:
                raise Refused(NOT_JSON, f"the line is not JSON: {error}") from None
            if not isinstance(message, dict):
                raise Refused(NOT_A_REQUEST, "a message is an object")
            number = message.get("id")
            method, given = message.get("method"), message.get("params", {})
            if message.get("jsonrpc") != "2.0" or not isinstance(method, str) or not isinstance(given, dict):
                raise Refused(NOT_A_REQUEST, "a message has jsonrpc 2.0, a method and an object of params")
            if number is None:
                if method == "cancel":
                    self._cancel(given.get("id"))
                return None
            if type(number) is not int or number in self._jobs:
                raise Refused(NOT_A_REQUEST, "an id is a whole number no request in flight has")
            if method == "initialize":
                self._initialize(number, given)
            elif method == "run":
                self._start(number, given)
            elif method == "shutdown":
                self._stop_all()
                self._say(id=number, result=None)
            else:
                raise Refused(NO_METHOD, f'there is no method "{method}"')
            return method
        except Refused as refusal:
            self._refuse(number if type(number) is int else None, refusal)
            return None

    def _initialize(self, number: int, given: Mapping[str, Any]) -> None:
        if self._initialized:
            raise Refused(NOT_A_REQUEST, "initialize comes once")
        if given.get("protocol") != PROTOCOL:
            raise Refused(BAD_PARAMETERS, f"protocol {given.get('protocol')} was asked for, and cavitas {__version__} speaks "
                          f"protocol {PROTOCOL}", {"requested": given.get("protocol"), "supported": [PROTOCOL]})
        try:
            module = importlib.import_module(self._module)
        except Exception as error:
            traceback.print_exc(file=sys.stderr)
            raise Refused(FAILED, f"{self._module} could not be imported: {type(error).__name__}: {error}") from None
        self._initialized = True
        self._say(id=number, result={"protocol": PROTOCOL, "cavitas": __version__, "commands": commands()})
        if callable(getattr(module, "warm", None)):
            threading.Thread(target=module.warm, name="cavitas-warm", daemon=True).start()

    def _start(self, number: int, given: Mapping[str, Any]) -> None:
        if not self._initialized:
            raise Refused(NOT_INITIALIZED, "initialize comes first")
        job = Job(lambda done, total: self._report(number, done, total))
        self._jobs[number] = job
        threading.Thread(target=self._run, args=(number, job, given), name=f"cavitas-run-{number}", daemon=True).start()

    def _run(self, number: int, job: Job, given: Mapping[str, Any]) -> None:
        try:
            try:
                folder = Path(given["folder"])
                run, name, parameters = _run_of(folder, given), str(given["command"]), given.get("parameters", {})
            except (KeyError, TypeError, ValueError, OSError) as error:
                raise Refused(BAD_PARAMETERS, f"the run was not understood: {type(error).__name__}: {error}") from None
            result = _written(folder, call(name, run, job, parameters, given.get("feature")))
        except Cancelled:
            job.cancel()
            outcome: dict[str, Any] = {}
        except BadCall as error:
            outcome = {"error": {"code": BAD_PARAMETERS, "message": str(error)}}
        except Refused as error:
            outcome = {"error": {"code": error.code, "message": str(error)}}
        except BaseException as error:  # noqa: BLE001 - every failure is the page's to show in a sentence
            traceback.print_exc(file=sys.stderr)
            outcome = {"error": {"code": FAILED, "message": f"{type(error).__name__}: {error}"}}
        else:
            outcome = {"result": result}
        self._end(number, outcome)

    def _end(self, number: int, outcome: Mapping[str, Any]) -> None:
        """A request's one answer: ``cancelled`` once a cancel has been read, whatever the function came to."""
        with self._ending:
            job = self._jobs.pop(number, None)
            if job is None:
                return
            if job.cancelled:
                outcome = {"error": {"code": CANCELLED, "message": "cancelled"}}
            self._say(id=number, **outcome)

    def _report(self, number: int, done: float, total: float) -> None:
        with self._ending:
            if number in self._jobs:
                self._say(method="progress", params={"id": number, "done": done, "total": total})

    def _cancel(self, number: Any) -> None:
        with self._ending:
            job = self._jobs.get(number) if type(number) is int else None
            if job is not None:
                job.cancel()

    def _stop_all(self) -> None:
        for number, job in list(self._jobs.items()):
            job.cancel()
            self._end(number, {})

    def _refuse(self, number: int | None, refusal: Refused) -> None:
        error = {"code": refusal.code, "message": str(refusal)}
        if refusal.data is not None:
            error["data"] = refusal.data
        self._say(id=number, error=error)

    def _say(self, **message: Any) -> None:
        line = json.dumps({"jsonrpc": "2.0", **message}, separators=(",", ":"), allow_nan=False)
        with self._speaking:
            try:
                self._answers.write(line + "\n")
                self._answers.flush()
            except OSError:
                os._exit(1)  # the host has gone


def _run_of(folder: Path, given: Mapping[str, Any]) -> Run:
    positions = np.load(folder / given["positions"], mmap_mode="r", allow_pickle=False)
    cells = np.load(folder / given["cells"], allow_pickle=False)
    species = np.load(folder / given["species"], allow_pickle=False)
    first, frames, sites = int(given["first"]), int(given["last"]) - int(given["first"]) + 1, len(species)
    if positions.shape != (frames, sites, 3) or cells.shape != (frames, 3, 3):
        raise ValueError(f"{frames} frames of {sites} sites have positions of shape {positions.shape} and cells of {cells.shape}")
    symbols = np.asarray(given["symbols"], dtype=object)[species].tolist()
    return Run(str(given["run"]), int(given["snapshot"]), first, symbols, positions, cells)


def _written(folder: Path, answer: Answer) -> dict[str, Any]:
    """The answer with its arrays written into the request's folder, under names of our own."""

    def files(kind: str, arrays: Mapping[str, np.ndarray]) -> dict[str, str]:
        names = {}
        for at, (name, array) in enumerate(arrays.items()):
            names[name] = f"{kind}-{at}.npy"
            np.save(folder / names[name], array, allow_pickle=False)
        return names

    return {
        "values": answer.values,
        "arrays": files("array", answer.arrays),
        "layers": answer.layers,
        "layerArrays": files("layer", answer.layer_arrays),
    }


def main(module: str) -> None:
    """Serve ``module`` on this process's input and output.

    The real ones are taken before the module is imported and are not passed on: a process it starts would otherwise hold the
    host's end of a pipe open, and what it prints would land among the messages.
    """
    requests = os.fdopen(os.dup(0), "r", encoding="utf-8", errors="replace")
    answers = os.fdopen(os.dup(1), "w", encoding="utf-8", newline="\n")
    nothing = os.open(os.devnull, os.O_RDONLY)
    os.dup2(nothing, 0)
    os.dup2(2, 1)
    Worker(module, answers).serve(requests)
    os._exit(0)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("python -m cavitas.feature_worker MODULE")
    main(sys.argv[1])
