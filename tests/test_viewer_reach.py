"""Which of the three ways a page reaches a browser that is somewhere else."""

from __future__ import annotations

from cavitas.studio import reach


def _nothing_here(monkeypatch) -> None:
    """A machine with no editor and no connection behind it."""
    monkeypatch.delenv("SSH_CONNECTION", raising=False)
    monkeypatch.setattr("cavitas.studio.editor.cli_socket", lambda: None)


def test_an_editor_that_started_this_process_is_the_route_taken(monkeypatch) -> None:
    """The one arrangement where a loopback address really does open a laptop's browser."""
    monkeypatch.setenv("SSH_CONNECTION", "10.0.0.2 51000 10.0.0.9 22")
    monkeypatch.setattr("cavitas.studio.editor.cli_socket", lambda: "/run/user/1000/vscode.sock")

    assert reach.route() == reach.EDITOR
    # Nothing leaves loopback: the editor is what carries the port across.
    assert reach.bind_host(reach.EDITOR) == "127.0.0.1"


def test_a_session_over_ssh_with_no_editor_is_served_where_the_ssh_came_in(monkeypatch) -> None:
    _nothing_here(monkeypatch)
    monkeypatch.setenv("SSH_CONNECTION", "10.0.0.2 51000 10.0.0.9 22")

    assert reach.route() == reach.DIRECT
    assert reach.client_host() == "10.0.0.9"
    # The one interface the client is known to have a route to, and not every
    # interface: a node's list of those includes fabrics nobody asked for.
    assert reach.bind_host(reach.DIRECT) == "10.0.0.9"


def test_a_machine_nobody_reached_over_ssh_falls_back_to_the_forward(monkeypatch) -> None:
    _nothing_here(monkeypatch)

    assert reach.route() == reach.TUNNEL
    assert reach.client_host() == ""
    assert reach.bind_host(reach.TUNNEL) == "127.0.0.1"


def test_a_connection_variable_that_is_not_four_fields_is_not_read(monkeypatch) -> None:
    """It is a fact off the environment, so a shape that is not the fact is none."""
    _nothing_here(monkeypatch)
    monkeypatch.setenv("SSH_CONNECTION", "10.0.0.2 51000")

    assert reach.client_host() == ""
    assert reach.route() == reach.TUNNEL


def test_the_editor_is_asked_rather_than_assumed(monkeypatch) -> None:
    """A window that has closed leaves its variable behind on what it started.

    So the answer to "did it open" is the attempt's, and a refusal has to fall
    through to the address rather than leave somebody looking at nothing.
    """
    asked: list[str] = []

    def refuse(url: str) -> bool:
        asked.append(url)
        return False

    monkeypatch.setattr("cavitas.studio.editor.open_external", refuse)

    assert reach.deliver("http://localhost:8765/") is False
    assert asked == ["http://localhost:8765/"]


class _Page:
    """A page as :func:`reach.deliver_checked` sees it, recording where it stood."""

    def __init__(self, *, movable: bool = True) -> None:
        self.port = 40000
        self.movable = movable

    @property
    def address(self) -> str:
        return f"http://localhost:{self.port}/"

    def expect_fetch(self) -> None:
        pass

    def fetched_within(self, _seconds: float) -> bool:
        return False

    def move(self) -> bool:
        if self.movable:
            self.port += 1
        return self.movable


def _editor_that_says_yes(monkeypatch) -> list[str]:
    asked: list[str] = []
    monkeypatch.setattr("cavitas.studio.editor.cli_socket", lambda: "/run/user/1000/vscode.sock")
    monkeypatch.setattr("cavitas.studio.editor.open_external", lambda url, **_: asked.append(url) or True)
    return asked


def test_the_editor_is_never_handed_the_port_a_page_started_on(monkeypatch) -> None:
    asked = _editor_that_says_yes(monkeypatch)

    delivery = reach.deliver_checked(_Page())

    assert asked == ["http://localhost:40001/", "http://localhost:40002/"]
    assert delivery == reach.Delivery(delivered=True, reachable=False)


def test_a_page_that_cannot_move_is_asked_for_where_it_stands(monkeypatch) -> None:
    asked = _editor_that_says_yes(monkeypatch)

    delivery = reach.deliver_checked(_Page(movable=False))

    assert asked == ["http://localhost:40000/"]
    assert delivery == reach.Delivery(delivered=True, reachable=False)


def test_with_no_editor_nothing_moves(monkeypatch) -> None:
    _nothing_here(monkeypatch)
    page = _Page()

    assert reach.deliver_checked(page) == reach.Delivery(delivered=False)
    assert page.port == 40000
