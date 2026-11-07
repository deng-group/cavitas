"""Three ways a page on a server reaches the browser on somebody's own machine.

A process running on a remote machine cannot open a window on your laptop:
there is no channel for it, and :file:`plans/002-remote-ssh-viewer-cli.md`
settles that the remote is passive and every bit of initiative comes from the
local side. What it can do is be reachable, and say so in one address. This
module is the answer to "which address", and there are three, in the order of
how little the person reading it has to do:

editor
    An editor started this process and left its command line's socket in the
    environment. Asked through that socket, VS Code forwards the port to the
    machine its window is on and opens the address there -- the one arrangement
    in which a loopback address on a server genuinely opens a browser on a
    laptop, and the reason the notebook's linked window has always worked over
    SSH while the command line has not. See :mod:`cavitas.studio.editor`.

direct
    This session arrived over SSH and no editor is here. The address the client
    reached this machine at is, by construction, an address the client has a
    route to -- it used it to get here -- so the page is served on that
    interface and the address is clickable as it stands, with nothing to set up.
    Off loopback :func:`cavitas.studio.present.serve` already makes the page
    read-only and puts it behind a one-use secret path, which is what makes this
    safe to offer on a shared cluster: the host and the port are not the address.

tunnel
    Neither. The page stays on loopback and the ``ssh -L`` line that reaches it
    is the whole answer, which is what cavitas has always printed.

**The direct address is a good guess and not a promise.** Somebody who came
through a jump host reached this machine from the jump host, so the address is
the one the hop has a route to rather than the one their laptop does; a host
firewall that passes 22 and nothing else refuses the connection. Both fail the
same way -- a browser that does not connect -- so the line that offers it says
which tunnel to fall back to.
"""

from __future__ import annotations

import os
from collections.abc import Callable
from dataclasses import dataclass
from typing import Protocol

#: How long an editor that said it opened an address has to prove it, by the
#: window actually fetching the page.
#:
#: A working forward is answered in well under a second, so almost none of this
#: is spent waiting on the network. It is spent waiting on a browser that may
#: have to start up first, and it is generous because the two failures are not
#: symmetric: calling a dead forward dead a second early moves the page to
#: another port while the window is still on its way to this one, and the user
#: then has a window pointed at an address that has just closed.
FIRST_FETCH = 6.0

#: The same wait after the page has moved, once for the same reasons. Shorter
#: because the browser that was slow the first time is now running.
SECOND_FETCH = 4.0

#: An editor is here and will forward the port and open the address itself.
EDITOR = "editor"

#: The client can reach this machine at the address it arrived at.
DIRECT = "direct"

#: Loopback, and a forward the user makes themselves.
TUNNEL = "tunnel"

#: Every route, in the order :func:`route` prefers them.
ROUTES = (EDITOR, DIRECT, TUNNEL)


def client_host() -> str:
    """The address this machine answered the user's ``ssh`` on, or ``""`` off SSH.

    ``SSH_CONNECTION`` holds ``client_address client_port server_address
    server_port``, and the third field is the interface the connection actually
    landed on. That is a stronger fact than :func:`socket.gethostname`, which is
    what a machine calls itself and on a compute node is frequently a name the
    client cannot resolve at all.
    """
    fields = os.environ.get("SSH_CONNECTION", "").split()
    return fields[2] if len(fields) == 4 else ""


def route() -> str:
    """Which of the three ways this machine can offer, best first."""
    from .editor import cli_socket

    if cli_socket() is not None:
        return EDITOR
    if client_host():
        return DIRECT
    return TUNNEL


def bind_host(name: str) -> str:
    """The interface to bind so that the address handed out is one that works.

    Only the direct route binds anywhere but loopback, and it binds the one
    address the client is known to have a route to rather than every interface:
    a cluster node's list of those includes an InfiniBand fabric and a private
    management network, and a wildcard bind would put the page on all of them to
    reach the one.
    """
    return client_host() if name == DIRECT else "127.0.0.1"


def deliver(url: str) -> bool:
    """Have the editor forward this address and open it, and say whether it did.

    Every way of not doing it is the same answer, because what the caller does
    next does not depend on which: it prints the address instead.
    """
    from .editor import open_external

    return open_external(url)


class Fetched(Protocol):
    """A page being served, as the check below needs to see it."""

    @property
    def address(self) -> str: ...

    def expect_fetch(self) -> None: ...

    def fetched_within(self, seconds: float) -> bool: ...

    def move(self) -> bool:
        """Serve the same page on a port nothing is standing on; False if it cannot."""
        ...


@dataclass(frozen=True)
class Delivery:
    """What happened when the editor was asked to open a page."""

    #: The editor took the address at all. When it did not, nothing was opened
    #: and the caller has to put the address in front of the user another way.
    delivered: bool
    #: The first port reached nothing, and the page was reached on another.
    moved: bool = False
    #: False once neither address was fetched, which no retry here can fix.
    reachable: bool = True


def deliver_checked(page: Fetched, *, asked: Callable[[str], None] | None = None) -> Delivery:
    """Have the editor open ``page`` on a fresh port, and hold it to its word.

    The editor answers that it issued the open and forwarded the port, which is
    not the browser having received anything. A Remote-SSH session rebuilt since
    a forward was made leaves its listener bound on the user's own machine,
    piping to a session that has gone; the editor asked to forward that port
    considers the job done and says yes, and nothing is ever served.

    That is the usual state of a port used before, so the page is moved to one
    nothing has stood on before the editor is asked at all (the user's rule of
    2026-10-14; ``spec/reach/fresh-port.md``). Not fetched, and it moves to a
    second fresh port and the editor is asked once more. Not fetched again, and
    the answer says so, for the caller to word as its reader needs: a line in
    the terminal, or the tooltip on the button that was pressed. ``asked`` hears
    each address the moment the editor has taken it.

    With no editor here nothing moves, since nobody will be asked; and a page
    that cannot move is asked for where it stands, as it always was.
    """
    if route() == EDITOR:
        page.move()
    page.expect_fetch()
    if not deliver(page.address):
        return Delivery(delivered=False)
    if asked is not None:
        asked(page.address)
    if page.fetched_within(FIRST_FETCH):
        return Delivery(delivered=True)
    if page.move() and deliver(page.address):
        if asked is not None:
            asked(page.address)
        if page.fetched_within(SECOND_FETCH):
            return Delivery(delivered=True, moved=True)
    return Delivery(delivered=True, reachable=False)
