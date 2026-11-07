"""Asking the editor that started this kernel to open an address for us.

A linked window is served on a loopback port beside the kernel, and when the
kernel is on a server the browser that has to reach it is on somebody's laptop.
Something has to carry the port across, and the editor on the far end of the SSH
connection is the only party in a position to: it already holds the connection,
and it already knows how to forward a port over it.

It will not do that for a link clicked in a notebook output. VS Code opens such a
link through its opener without ``allowTunneling``, and that flag is the only
thing that makes the desktop resolver build a tunnel, so the loopback address is
handed to the browser exactly as written and lands on nothing.

It *will* do it when asked properly. The extension host runs a small HTTP server
on a unix socket for its own command line — the ``code`` on the remote's PATH is
a shim that talks to it — and one of the four things that server accepts is a
request to open an address externally. That request runs ``_remoteCLI.openExternal``,
which is one of the three callers in the whole editor that passes the flag. So
the tunnel is made, and the address that reaches the browser is the forwarded one.

The socket's path is in ``VSCODE_IPC_HOOK_CLI``, which the extension host sets on
its own environment and every process it starts inherits, a Jupyter kernel
included. No variable means no editor to ask, which is the ordinary case for a
notebook served by anything else, and this module then says so rather than
guessing.

**The inherited path is a reading taken once and it goes stale.** The editor
mints a new socket per window and per reconnection, and the old file is left
behind rather than removed; a kernel outlives all of that, because the Jupyter
server holding it is not the editor's child. So a laptop that slept, a
Remote-SSH connection that dropped and came back, or a window closed and
reopened leaves the variable naming a socket nobody is listening on, and the
kernel goes on asking it for the rest of its life. That is not a rare corner:
the account this was written on had 136 of these files and 4 of them live. The
editor is therefore looked for rather than assumed -- the inherited path first,
because it is the one that names this session when it is still up, and then the
newest of the sockets beside it. See :func:`cli_sockets`.

Nothing here is VS Code-specific beyond the name of that variable and the shape
of the message, both of which are the editor's published command-line protocol.
"""

from __future__ import annotations

import json
import os
import socket
from pathlib import Path

#: Where the editor's command line is listening, if this process was started by
#: one. Set by the extension host on itself, so anything it spawns inherits it.
CLI_SOCKET = "VSCODE_IPC_HOOK_CLI"

#: How long to wait for the editor to say it opened the address. The answer comes
#: after the tunnel is built and the browser has been handed the address, so it
#: is a round trip to the user's own machine rather than a local call — but it is
#: also what the panel is waiting on, so it cannot be generous.
TIMEOUT = 5.0

#: As much of the answer as is worth keeping. The body is a short JSON message
#: and only the status line is read, but a reply is drained to its end so the
#: editor is never left writing into a socket that has gone.
_LIMIT = 64 * 1024

#: What the editor names the files it leaves in that directory.
_SOCKET_GLOB = "vscode-ipc-*.sock"

#: How many sockets beside the inherited one are worth asking.
#:
#: They are tried newest first, and only a handful of the newest can belong to a
#: connection that is still up -- the rest are months of closed windows. A dead
#: one costs a refused connect, which is immediate, so the bound is about not
#: walking a year of them rather than about time.
SIBLINGS = 4


def cli_socket() -> str | None:
    """The editor command line's socket, or ``None`` if there is no editor here.

    ``AF_UNIX`` is part of the question because the same variable on Windows names
    a pipe this cannot speak to. That is no loss: a tunnel is only ever wanted
    when the kernel and the browser are on different machines, and on Windows the
    editor and the kernel are the same machine by construction.
    """
    if not hasattr(socket, "AF_UNIX"):
        return None
    path = os.environ.get(CLI_SOCKET)
    return path or None


def cli_sockets() -> tuple[str, ...]:
    """Every socket worth asking, the one this process inherited first.

    The inherited path leads, because while it is up it is the editor window
    this kernel actually belongs to and the only one whose SSH connection is
    certainly the user's. The rest are its siblings in the same directory,
    newest first, and they are a guess: with two windows open on this machine
    the newest live one need not be the one in front of the user. It is the
    right guess to make anyway. The alternative when the inherited socket has
    died is not a better window, it is no window at all -- an address printed
    for a browser that cannot reach it -- and a window opening on the wrong
    desktop is a mistake somebody can see and close.

    Empty when no editor started this process. Nothing is scanned in that case:
    a directory full of sockets says an editor was here once, not that this
    process has any business asking one to open a browser.
    """
    inherited = cli_socket()
    if inherited is None:
        return ()
    try:
        siblings = sorted(
            (path for path in Path(inherited).parent.glob(_SOCKET_GLOB) if str(path) != inherited),
            key=_written,
            reverse=True,
        )
    except OSError:
        return (inherited,)
    return (inherited, *(str(path) for path in siblings[:SIBLINGS]))


def _written(path: Path) -> float:
    """When a socket file was last written, or the beginning of time if it has gone."""
    try:
        return path.stat().st_mtime
    except OSError:
        return float("-inf")


def open_request(url: str) -> bytes:
    """The whole message, as the editor's own command line sends it.

    A POST to ``/`` carrying one JSON object. ``Connection: close`` because there
    is exactly one question to ask and waiting for the end of the body is then
    waiting for the end of the socket.
    """
    body = json.dumps({"type": "openExternal", "uris": [url]}).encode("utf-8")
    head = (
        "POST / HTTP/1.1\r\n"
        "Host: localhost\r\n"
        "Content-Type: application/json\r\n"
        "Accept: application/json\r\n"
        "Connection: close\r\n"
        f"Content-Length: {len(body)}\r\n\r\n"
    )
    return head.encode("ascii") + body


def accepted(answer: bytes) -> bool:
    """Whether the editor said it opened the address.

    The status line is the whole test. It is written after the command has run,
    so a 200 means the tunnel was built and the browser was given the forwarded
    address — not merely that something was listening on the socket.
    """
    return answer.split(b"\r\n", 1)[0].endswith(b" 200 OK")


def _send(path: str, message: bytes, timeout: float) -> bytes:
    """One request to the editor's socket, and everything it says back."""
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as pipe:
        pipe.settimeout(timeout)
        pipe.connect(path)
        pipe.sendall(message)
        chunks: list[bytes] = []
        size = 0
        while size < _LIMIT:
            piece = pipe.recv(4096)
            if not piece:
                break
            chunks.append(piece)
            size += len(piece)
        return b"".join(chunks)


def open_external(url: str, *, timeout: float = TIMEOUT) -> bool:
    """Have the editor open ``url`` in the user's own browser, tunnelling it first.

    Answers whether it did. Every way of not doing it is the same answer, because
    the caller's next move does not depend on which: no editor started this
    kernel, every socket has gone with the windows that made them, the editor
    refused, or it was too slow. In all of them the address has to be put in
    front of the user some other way, and the caller has one.

    A socket that cannot be reached at all is passed over and the next is tried.
    A socket that answers decides, whatever it answers: an editor that declined
    to open the address is a refusal and not a dead end, and asking four more
    windows the same question would only open four browsers on somebody's
    desktop the once it worked.
    """
    message = open_request(url)
    for path in cli_sockets():
        try:
            answer = _send(path, message, timeout)
        except (OSError, socket.timeout):
            continue
        return accepted(answer)
    return False
