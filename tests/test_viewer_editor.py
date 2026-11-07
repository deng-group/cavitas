"""Asking the editor to open an address, and what happens when there is none."""

from __future__ import annotations

import json
import os
import socket
from pathlib import Path

import pytest

from cavitas.studio import editor
from cavitas.studio.editor import CLI_SOCKET, accepted, cli_socket, open_external, open_request


@pytest.fixture
def socket_dir():
    """A directory short enough to bind a unix socket in.

    macOS caps a socket path at 104 bytes and pytest's ``tmp_path`` there, under
    ``/private/var/folders``, is longer, so a bind in it fails before the test runs.
    """
    import shutil
    import tempfile

    path = Path(tempfile.mkdtemp(prefix="cv-", dir="/tmp"))
    yield path
    shutil.rmtree(path, ignore_errors=True)


def test_the_request_is_the_one_the_editors_own_command_line_sends():
    """The verb and the field names are the editor's protocol, not ours.

    ``openExternal`` is the one of its four verbs that runs the command that
    forwards a port, and ``uris`` is the field that command reads. A message it
    does not recognise is answered with a 404 rather than an error, so a name
    that drifted would look exactly like an editor declining to help.
    """
    message = open_request("http://127.0.0.1:8766/")

    head, _, body = message.partition(b"\r\n\r\n")
    assert head.startswith(b"POST / HTTP/1.1\r\n")
    assert b"Content-Type: application/json" in head
    assert f"Content-Length: {len(body)}".encode("ascii") in head
    assert json.loads(body) == {"type": "openExternal", "uris": ["http://127.0.0.1:8766/"]}


def test_only_a_200_counts_as_the_address_having_been_opened():
    # Written after the command has run, so it means the tunnel was built.
    assert accepted(b"HTTP/1.1 200 OK\r\ncontent-type: application/json\r\n\r\nnull")
    # What an unrecognised verb is answered with.
    assert not accepted(b"HTTP/1.1 404 Not Found\r\n\r\nUnknown message type")
    assert not accepted(b"")


def test_no_editor_started_this_kernel_is_an_answer_rather_than_an_error(monkeypatch):
    monkeypatch.delenv(CLI_SOCKET, raising=False)

    assert cli_socket() is None
    assert open_external("http://127.0.0.1:8766/") is False


def test_a_socket_that_has_gone_is_the_same_answer(monkeypatch, tmp_path):
    """A closed editor window leaves the variable behind and the socket not.

    Every way of not opening the address is the same answer, because the caller's
    next move — print the line that makes the port reachable by hand — does not
    depend on which way it was.
    """
    monkeypatch.setenv(CLI_SOCKET, str(tmp_path / "gone.sock"))

    assert open_external("http://127.0.0.1:8766/", timeout=0.2) is False


@pytest.mark.skipif(not hasattr(socket, "AF_UNIX"), reason="no unix sockets on this platform")
def test_the_editors_refusal_is_not_read_as_success(monkeypatch):
    monkeypatch.setenv(CLI_SOCKET, "/run/editor.sock")
    monkeypatch.setattr(editor, "_send", lambda *_: b"HTTP/1.1 404 Not Found\r\n\r\n")

    assert open_external("http://127.0.0.1:8766/") is False


class _OverLoopback:
    """``socket`` with its unix family pointed at a TCP port.

    The transport is worth exercising — it frames a request by hand and reads a
    reply to its end — and unix sockets do not exist on every machine this suite
    runs on. Only the family and the address change; every byte the module writes
    and every byte it reads is its own.
    """

    SOCK_STREAM = socket.SOCK_STREAM
    AF_UNIX = socket.AF_INET
    timeout = socket.timeout

    def __init__(self, port: int) -> None:
        self._port = port

    def socket(self, family, kind):
        return _Redirected(socket.socket(family, kind), self._port)


class _Redirected:
    """One socket whose ``connect`` ignores the path and goes to the port."""

    def __init__(self, wrapped: socket.socket, port: int) -> None:
        self._wrapped, self._port = wrapped, port

    def __enter__(self):
        return self

    def __exit__(self, *_exception):
        self._wrapped.close()

    def settimeout(self, timeout):
        self._wrapped.settimeout(timeout)

    def connect(self, _path):
        self._wrapped.connect(("127.0.0.1", self._port))

    def sendall(self, data):
        self._wrapped.sendall(data)

    def recv(self, size):
        return self._wrapped.recv(size)


def test_the_whole_exchange_against_a_stand_in_editor(monkeypatch):
    """Ask, be answered, and believe it — over a socket that answers as it does."""
    import threading

    heard: list[bytes] = []
    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    listener.listen(1)

    def serve() -> None:
        connection, _ = listener.accept()
        with connection:
            heard.append(connection.recv(4096))
            connection.sendall(b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nnull")

    stand_in = threading.Thread(target=serve, daemon=True)
    stand_in.start()

    monkeypatch.setenv(CLI_SOCKET, "/run/editor.sock")
    monkeypatch.setattr(editor, "socket", _OverLoopback(listener.getsockname()[1]))
    try:
        assert open_external("http://127.0.0.1:8766/") is True
    finally:
        stand_in.join(timeout=5)
        listener.close()

    assert json.loads(heard[0].partition(b"\r\n\r\n")[2])["uris"] == ["http://127.0.0.1:8766/"]


@pytest.mark.skipif(not hasattr(socket, "AF_UNIX"), reason="no unix sockets on this platform")
def test_a_stand_in_editor_is_asked_over_a_real_unix_socket(monkeypatch, socket_dir):
    """The whole round trip against a socket that answers as the editor does."""
    import threading

    path = str(socket_dir / "cli.sock")
    heard: list[bytes] = []

    def serve() -> None:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as listener:
            listener.bind(path)
            listener.listen(1)
            ready.set()
            connection, _ = listener.accept()
            with connection:
                heard.append(connection.recv(4096))
                connection.sendall(b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nnull")

    ready = threading.Event()
    editor_thread = threading.Thread(target=serve, daemon=True)
    editor_thread.start()
    ready.wait(timeout=5)

    monkeypatch.setenv(CLI_SOCKET, path)
    assert open_external("http://127.0.0.1:8766/") is True

    editor_thread.join(timeout=5)
    assert json.loads(heard[0].partition(b"\r\n\r\n")[2])["uris"] == ["http://127.0.0.1:8766/"]


@pytest.mark.skipif(not hasattr(socket, "AF_UNIX"), reason="no unix sockets on this platform")
def test_the_newest_sockets_beside_a_dead_one_are_what_is_tried_next(monkeypatch, tmp_path):
    """The inherited path leads, then the siblings, newest first.

    A window closed and reopened leaves its socket file behind, so the directory
    fills up with sockets nobody is listening on while the variable a kernel
    inherited goes on naming one of them. Only the newest few can belong to a
    connection still up, and the bound keeps a year of dead ones out of the walk.
    """
    inherited = tmp_path / "vscode-ipc-inherited.sock"
    monkeypatch.setenv(CLI_SOCKET, str(inherited))
    for age, name in enumerate(["newest", "older", "oldest"]):
        path = tmp_path / f"vscode-ipc-{name}.sock"
        path.touch()
        os.utime(path, (1_700_000_000 - age, 1_700_000_000 - age))
    (tmp_path / "not-a-socket.txt").touch()

    asked = editor.cli_sockets()

    assert asked[0] == str(inherited)
    assert [Path(path).name for path in asked[1:]] == [
        "vscode-ipc-newest.sock",
        "vscode-ipc-older.sock",
        "vscode-ipc-oldest.sock",
    ]


def test_nothing_is_scanned_where_no_editor_started_this_process(monkeypatch, tmp_path):
    """A directory full of sockets is not a reason to ask one of them.

    The sockets on a shared login node belong to other windows and other people's
    sessions. Without the variable this process has no editor of its own, and a
    viewer that went looking would open a browser on somebody else's desktop.
    """
    monkeypatch.delenv(CLI_SOCKET, raising=False)
    (tmp_path / "vscode-ipc-someone-else.sock").touch()

    assert editor.cli_sockets() == ()


@pytest.mark.skipif(not hasattr(socket, "AF_UNIX"), reason="no unix sockets on this platform")
def test_a_live_sibling_answers_where_the_inherited_socket_has_died(monkeypatch, socket_dir):
    """The failure this walk exists for: the variable is stale and the editor is not.

    A laptop that slept and reconnected leaves the kernel naming a socket nobody
    is listening on, while the window that replaced it is up and one file along.
    """
    import threading

    live = str(socket_dir / "vscode-ipc-live.sock")
    heard: list[bytes] = []

    def serve() -> None:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as listener:
            listener.bind(live)
            listener.listen(1)
            ready.set()
            connection, _ = listener.accept()
            with connection:
                heard.append(connection.recv(4096))
                connection.sendall(b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nnull")

    ready = threading.Event()
    editor_thread = threading.Thread(target=serve, daemon=True)
    editor_thread.start()
    ready.wait(timeout=5)

    monkeypatch.setenv(CLI_SOCKET, str(socket_dir / "vscode-ipc-gone.sock"))
    assert open_external("http://127.0.0.1:8766/", timeout=2) is True

    editor_thread.join(timeout=5)
    assert json.loads(heard[0].partition(b"\r\n\r\n")[2])["uris"] == ["http://127.0.0.1:8766/"]
