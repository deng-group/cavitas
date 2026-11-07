"""The CLI's liveness check reads a process without signalling it: on Windows `os.kill(pid, 0)` terminates it."""

import os
import subprocess
import sys

import pytest

from cavitas.agent.cli import _alive


def test_this_interpreter_is_alive_and_survives_being_checked():
    assert _alive(os.getpid())
    assert _alive(os.getpid())


def test_no_process_is_named_by_zero_or_a_negative_pid():
    assert not _alive(0)
    assert not _alive(-1)


@pytest.mark.heavy
def test_a_child_is_alive_after_being_checked_and_dead_once_reaped():
    child = subprocess.Popen([sys.executable, "-c", "import sys; sys.stdin.read()"], stdin=subprocess.PIPE)
    try:
        assert _alive(child.pid)
        assert child.poll() is None
    finally:
        child.communicate(b"")
    assert child.returncode == 0
    assert not _alive(child.pid)
