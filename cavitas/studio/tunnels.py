"""The SSH that carries a served page to a laptop: the forward a user types, its renumbered repair, and the reverse forward out of a batch job."""

from __future__ import annotations

import getpass
import os
import socket
from typing import Any


def tunnel_host() -> str:
    """The name to put after the ``@`` in the ssh line this page prints.

    ``socket.gethostname()`` is what a machine calls itself, and on a compute
    node that is frequently a name the user's laptop cannot resolve. When the
    session arrived over SSH a better answer is already in the environment:
    ``SSH_CONNECTION`` holds ``client_address client_port server_address
    server_port``, and the third field is the address the user actually reached
    this machine at.

    It is still a guess. Somebody who came through a jump host, or who typed an
    alias out of their own ~/.ssh/config, will see an address that is right for
    the hop rather than the one they type, and will have to substitute their own
    name. The printed line is a template, not a promise.
    """
    fields = os.environ.get("SSH_CONNECTION", "").split()
    if len(fields) == 4:
        return fields[2]
    return socket.gethostname()


def over_ssh() -> bool:
    """Whether this session arrived over SSH, and so is a forward away from a browser.

    Two variables rather than one because they are set at different moments: a
    login shell has ``SSH_TTY``, and anything with a connection behind it —
    including a kernel started by a remote editor, which has no terminal — has
    ``SSH_CONNECTION``.
    """
    return bool(os.environ.get("SSH_CONNECTION") or os.environ.get("SSH_TTY"))


def tunnel_command(port: int, *, local: int | None = None) -> str:
    """The ``ssh -L`` line that carries one loopback port to the user's own machine.

    Both ends carry the same number on purpose. A forward that renumbered would
    work, but then the address printed here and the address the browser is given
    would differ, and the person reading both has enough to keep track of. That
    reasoning inverts once the user's own end of the number is known to be
    taken, which is what ``local`` is for; see :func:`renumbered_advice`.

    ``ExitOnForwardFailure`` for the reason :func:`open_reverse_tunnel` already
    gives for its own line: without it ``ssh`` prints the bind error to stderr
    and *keeps the session*, so a port already held on the user's machine -- by
    an editor's forward left behind, or by an earlier tunnel that never exited
    -- leaves them with a connection that looks open, carries nothing, and is
    indistinguishable from a working one until a browser hangs on it. The
    default is ``no``; this is the whole of what makes the failure legible.

    Inside a batch job the name after the ``@`` is the login node rather than
    this machine: a laptop cannot reach a compute node, and the reverse forward
    below is what puts this port on the login node's own loopback. The line the
    user types is then the same line they always type.
    """
    near = port if local is None else int(local)
    return (
        f"ssh -N -o ExitOnForwardFailure=yes -L {near}:127.0.0.1:{port} "
        f"{getpass.getuser()}@{login_host()}"
    )


#: The highest number a port can be, which an offset has to stay under.
LAST_PORT = 65535


def _nearby_port(port: int) -> int:
    """A different number near ``port``, and still a port.

    Ten thousand up, because the repair binds whatever the kernel offers and a
    number ten thousand away from that is very unlikely to be in use as well.
    Ten thousand down when up would run off the end: the kernel's ephemeral
    range reaches 60999 on Linux, so adding blindly would print 70999 and send
    somebody to a number that cannot exist.
    """
    return port + 10_000 if port + 10_000 <= LAST_PORT else port - 10_000


def renumbered_advice(port: int, *, local: int | None = None) -> list[str]:
    """The forward to run when the user's own end of the number is taken.

    Only ever printed once the address has been shown not to work, because the
    cost of renumbering is that the two ends stop matching and there are then
    two numbers to keep straight. That cost is worth paying exactly here: the
    matching number is the one that failed.
    """
    near = _nearby_port(port) if local is None else int(local)
    return [
        f"  {tunnel_command(port, local=near)}",
        f"  then open http://localhost:{near}",
    ]


def batch_job() -> str:
    """The batch job this process is running inside, or ``""`` outside one."""
    return os.environ.get("PBS_JOBID") or os.environ.get("SLURM_JOB_ID") or ""


def login_host() -> str:
    """The machine a laptop's ``ssh -L`` should name.

    Inside a batch job that is not this machine. A compute node is usually
    unreachable from outside the cluster, and the scheduler already records
    where the job was submitted from -- which is, by construction, a machine
    the user can reach, because they reached it to submit.
    """
    submitted = os.environ.get("PBS_O_HOST") or os.environ.get("SLURM_SUBMIT_HOST")
    return submitted if batch_job() and submitted else tunnel_host()


def reverse_tunnel_command(port: int) -> str:
    """The ``ssh -R`` line that puts this port on the login node's loopback.

    A reverse forward rather than a public bind, because the loopback invariant
    is what keeps a scene -- and the write-back channel behind it -- off a
    shared cluster's network. After this line runs, the login node's own
    ``127.0.0.1:PORT`` *is* this server, so the forward the user already has
    works unchanged and nothing was ever exposed.
    """
    return f"ssh -N -o ExitOnForwardFailure=yes -R {port}:127.0.0.1:{port} {login_host()}"


def open_reverse_tunnel(port: int, *, wait: float = 3.0) -> tuple[Any | None, str]:
    """Put this port on the login node's loopback, and say what happened.

    The product does this rather than printing a line for somebody to run: it
    knows it is inside a job, it knows its own port, and it knows where the job
    was submitted from, so there is nothing for the caller to work out. What the
    caller cannot know is whether a compute node is allowed to ``ssh`` back,
    which is why the attempt reports its own result instead of promising one.

    ``BatchMode`` so a missing key fails instead of waiting at a prompt, and
    ``ExitOnForwardFailure`` so a refused forward is an exit code rather than a
    connection that looks open and carries nothing.
    """
    import subprocess

    if not batch_job():
        return None, "not in a batch job, so no reverse forward is needed"
    command = [
        "ssh",
        "-N",
        "-o",
        "BatchMode=yes",
        "-o",
        "ExitOnForwardFailure=yes",
        "-o",
        "StrictHostKeyChecking=accept-new",
        "-R",
        f"{port}:127.0.0.1:{port}",
        login_host(),
    ]
    try:
        process = subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    except OSError as failure:
        return None, f"could not run ssh ({failure}); run this in the job yourself: {reverse_tunnel_command(port)}"
    try:
        process.wait(timeout=wait)
    except subprocess.TimeoutExpired:
        return process, f"forwarded {login_host()}:{port} to this job"
    reason = (process.stderr.read().decode("utf-8", "replace").strip() if process.stderr else "") or "no reason given"
    return None, f"this node cannot ssh to {login_host()} ({reason}); write the scene to a file instead"
