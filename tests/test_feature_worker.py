"""The process a feature's Python runs in: the exchanges both sides are held to, and how it ends."""

import json
import os
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
import pytest

from cavitas import __version__

HERE = Path(__file__).parent
FIXTURE = json.loads((HERE / "data" / "feature-protocol.json").read_text(encoding="utf-8"))

pytestmark = pytest.mark.heavy


class Host:
    """One worker, and what it has written."""

    def __init__(self, module, folder):
        self.folder = folder
        np.save(folder / "positions.npy", np.arange(18, dtype="<f8").reshape(2, 3, 3))
        np.save(folder / "cells.npy", np.stack([np.eye(3), 2 * np.eye(3)]))
        np.save(folder / "species.npy", np.array([0, 1, 1], dtype="<u2"))
        environment = {**os.environ, "PYTHONPATH": os.pathsep.join([str(HERE), str(HERE.parent)])}
        self.process = subprocess.Popen([sys.executable, "-m", "cavitas.feature_worker", module], stdin=subprocess.PIPE,
                                        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=environment, text=True, encoding="utf-8")

    def say(self, line):
        text = line if isinstance(line, str) else json.dumps(line)
        self.process.stdin.write(text.replace("{folder}", str(self.folder)) + "\n")
        self.process.stdin.flush()

    def hear(self):
        return json.loads(self.process.stdout.readline())

    def initialize(self):
        self.say({"jsonrpc": "2.0", "id": 0, "method": "initialize", "params": {"protocol": 1, "cavitas": "0"}})
        return self.hear()

    def run(self, number, command, **parameters):
        asked = next(sent["line"] for exchange in FIXTURE["exchanges"] for sent in exchange["host"] if sent["line"]["method"] == "run")
        self.say({**asked, "id": number, "params": {**asked["params"], "command": command, "parameters": parameters}})


@pytest.fixture
def host(tmp_path):
    host = Host("feature_commands", tmp_path)
    yield host
    host.process.kill()
    host.process.wait()


def same(answer, expected):
    text = json.dumps(expected).replace("{version}", __version__)
    if "{anything}" in text:
        return answer["id"] == expected["id"] and answer["error"]["code"] == expected["error"]["code"]
    return answer == json.loads(text)


def test_every_exchange_of_the_fixture(host):
    for exchange in FIXTURE["exchanges"]:
        for sent in exchange["host"]:
            host.say(sent["line"])
        for expected in exchange["worker"]:
            answer = host.hear()
            assert same(answer, expected), f"{exchange['name']}: {answer}"
    assert np.array_equal(np.load(host.folder / "array-0.npy"), [0, 1])
    assert np.array_equal(np.load(host.folder / "layer-0.npy"), np.arange(9).reshape(3, 3))
    assert host.process.stdout.read() == ""
    assert host.process.wait(timeout=5) == 0


def test_requests_run_beside_each_other_and_end_in_any_order(host):
    host.initialize()
    host.run(1, "slow")
    host.run(2, "counted", to=5)
    host.run(3, "about")
    ended, told = [], []
    while len(ended) < 2:
        message = host.hear()
        if message.get("method") == "progress":
            told.append(message["params"]["id"])
        else:
            ended.append(message["id"])
    assert ended == [3, 2]
    assert set(told) == {2}
    host.say({"jsonrpc": "2.0", "method": "cancel", "params": {"id": 1}})
    assert host.hear()["error"]["message"] == "cancelled"


def test_the_end_of_input_ends_it_at_once_with_requests_in_flight(host):
    host.initialize()
    host.run(1, "slow")
    began = time.monotonic()
    host.process.stdin.close()
    host.process.wait(timeout=5)
    assert time.monotonic() - began < 1


def test_a_module_that_cannot_be_imported_says_so(tmp_path):
    host = Host("no_such_module", tmp_path)
    assert host.initialize()["error"]["message"] == "no_such_module could not be imported: ModuleNotFoundError: No module named 'no_such_module'"
    host.process.stdin.close()
    host.process.wait(timeout=5)
