from __future__ import annotations

import urllib.request
from pathlib import Path

import pytest
from pymatgen.core import Lattice, Structure

from cavitas import View
from cavitas.studio import present, serving
from cavitas.studio.present import auto_mode, popup, serve


class _Viewer:
    """A stand-in for the panelled viewer: it knows how to be a whole page.

    It used to stand in for a py3Dmol view, which produced a fragment and a
    legend that `present` had to wrap in a document. There is one viewer now and
    it is already a page, so this is the whole of what `present` asks of it.
    """

    def __init__(self, cavities=None, title=None) -> None:
        self.shown = False
        self.title = title
        self.cavities = cavities or []

    def page_html(self) -> str:
        label = self.title or "Cavitas"
        return f"<!doctype html>\n<html><head><title>{label}</title></head><body>scene</body></html>"

    def show(self) -> None:
        self.shown = True

    def serve(self, **keywords):
        """A served page is the viewer's own, because it is the route that talks back."""
        from cavitas.studio.present import serve as _serve

        return _serve(self.page_html(), **keywords)


def _cavity():
    from cavitas import Cavity

    return Cavity((0.5, 0.5, 0.5), (5.0, 5.0, 5.0), 2.5, 0, "A1")


# These checks cover the whole-page document directly. The renderer is bundled
# into that page, so there is no separate source argument or wrapper to test.


@pytest.mark.parametrize(
    ("environment", "platform", "expected"),
    [
        ({"SSH_CONNECTION": "1.2.3.4 22 5.6.7.8 22"}, "win32", "serve"),
        ({}, "win32", "popup"),
        ({"DISPLAY": ":0"}, "linux", "popup"),
        ({}, "linux", "serve"),
        ({}, "darwin", "popup"),
    ],
)
def test_the_mode_follows_where_the_process_is_running(monkeypatch, environment, platform, expected):
    for name in ("SSH_CONNECTION", "SSH_TTY", "DISPLAY", "WAYLAND_DISPLAY"):
        monkeypatch.delenv(name, raising=False)
    for name, value in environment.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setattr(present.sys, "platform", platform)
    monkeypatch.setattr(present, "_in_notebook", lambda: False)

    assert auto_mode() == expected


def test_a_view_shows_itself_inline_and_returns_it(monkeypatch):
    viewer = View(
        Structure(Lattice.cubic(8.0), ["C"], [[0.5, 0.5, 0.5]]),
        cavities=(),
    )
    monkeypatch.setattr(viewer, "_display_inline", lambda: setattr(viewer, "shown", True))

    assert viewer.show(mode="notebook") is viewer
    assert viewer.shown


@pytest.mark.heavy
def test_a_popup_delivers_the_page_from_memory_without_browser_caching(monkeypatch):
    opened: list[str] = []
    received: list[tuple[str, str]] = []

    def open_page(url: str) -> bool:
        opened.append(url)
        with urllib.request.urlopen(url, timeout=10) as response:
            received.append((response.headers["Cache-Control"], response.read().decode("utf-8")))
        return True

    monkeypatch.setattr(present.webbrowser, "open_new", open_page)

    page = _Viewer().page_html()
    url = popup(page)

    assert opened == [url]
    assert url.startswith("http://127.0.0.1:")
    assert received == [("no-store, max-age=0", page)]


@pytest.mark.heavy
def test_a_served_page_answers_over_http_and_names_its_tunnel():
    page = _Viewer([_cavity()]).page_html()

    handle = serve(page, port=0)
    try:
        with urllib.request.urlopen(handle.url, timeout=10) as response:
            assert response.status == 200
            assert response.headers["Cache-Control"] == "no-store, max-age=0"
            assert response.read().decode("utf-8") == page
        assert f"-L {handle.port}:127.0.0.1:{handle.port}" in handle.tunnel
        assert handle.url in handle.instructions()
    finally:
        handle.stop()

    # The port is released, so the same one can be claimed again.
    reclaimed = serve(page, port=handle.port)
    assert reclaimed.port == handle.port
    reclaimed.stop()


@pytest.mark.heavy
def test_served_requests_do_not_rebuild_the_viewer_page():
    viewer = _Viewer()
    viewer.write_count = 0
    original_write = viewer.page_html

    def counted_write() -> str:
        viewer.write_count += 1
        return original_write()

    viewer.page_html = counted_write
    page = viewer.page_html()
    handle = serve(page, port=0)
    try:
        for _ in range(2):
            with urllib.request.urlopen(handle.url, timeout=10) as response:
                response.read()
        assert viewer.write_count == 1
    finally:
        handle.stop()


def test_an_unknown_mode_is_reported_with_the_ones_that_exist():
    viewer = View(
        Structure(Lattice.cubic(8.0), ["C"], [[0.5, 0.5, 0.5]]),
        cavities=(),
    )
    with pytest.raises(ValueError, match="auto, notebook, popup, or serve"):
        viewer.show(mode="x11")


@pytest.mark.heavy
def test_the_tunnel_names_the_address_the_session_was_reached_at(monkeypatch):
    monkeypatch.setenv("SSH_CONNECTION", "10.0.0.2 51000 10.0.0.9 22")

    handle = serve(_Viewer().page_html(), port=0)
    try:
        assert "@10.0.0.9" in handle.tunnel
        assert f"-L {handle.port}:127.0.0.1:{handle.port}" in handle.tunnel
    finally:
        handle.stop()


# A test stood here for py3Dmol's view answering `hasattr` for any name at all,
# which made `page_html` and `display` ask the class rather than the object. One
# viewer, one real `serve`, no invented methods: the question is gone with the
# thing that made it a question.

def _request(url: str, *, method: str = "GET", body: bytes = b"", length: int | None = None) -> int:
    """The status one request comes back with, however it comes back."""
    import urllib.error
    import urllib.request

    request = urllib.request.Request(url, data=body or None, method=method)
    if length is not None:
        request.add_header("Content-Length", str(length))
    try:
        with urllib.request.urlopen(request, timeout=5) as answer:
            return int(answer.status)
    except urllib.error.HTTPError as refused:
        return int(refused.code)


def _local(handle) -> str:
    """The handle's own path, asked for over loopback.

    A wildcard bind reports this machine's name, which a test has no business
    depending on; the port and the secret path are the parts under test.
    """
    return f"http://127.0.0.1:{handle.port}" + handle.url.split(str(handle.port))[1]


@pytest.mark.heavy
def test_a_page_off_loopback_lives_at_a_secret_path_and_nowhere_else():
    handle = present.serve("<html>scene</html>", host="0.0.0.0", port=0, pulls=lambda: {"pull": 1})
    try:
        base = f"http://127.0.0.1:{handle.port}"
        assert _request(_local(handle)) == 200
        assert _request(base + "/") == 404, "knowing the port is not knowing the address"
        assert _request(base + "/scene.html") == 404
        assert _request(_local(handle) + "pull") == 200, "reading is what it is for"
    finally:
        handle.stop()


@pytest.mark.heavy
def test_a_page_off_loopback_is_read_only_until_somebody_says_otherwise():
    """`/export` writes a file under this uid at a path the request names."""
    wrote = []
    handle = present.serve(
        "<html>scene</html>",
        host="0.0.0.0",
        port=0,
        on_state=wrote.append,
        on_export=lambda body: {"path": "/tmp/x"},
        on_browse=lambda body: {"places": []},
    )
    try:
        for route in ("export", "browse", "state"):
            assert _request(_local(handle) + route, method="POST", body=b"{}") == 404, route
    finally:
        handle.stop()

    handle = present.serve(
        "<html>scene</html>",
        host="0.0.0.0",
        port=0,
        on_export=lambda body: {"path": "/tmp/x"},
        allow_writeback=True,
    )
    try:
        assert _request(_local(handle) + "export", method="POST", body=b"{}") == 200
    finally:
        handle.stop()


@pytest.mark.heavy
def test_on_loopback_nothing_changes():
    handle = present.serve(
        "<html>scene</html>", host="127.0.0.1", port=0, on_export=lambda body: {"path": "x"}
    )
    try:
        base = f"http://127.0.0.1:{handle.port}"
        assert handle.url == f"{base}/"
        assert _request(base + "/whatever-the-tunnel-asked-for") == 200
        assert _request(base + "/export", method="POST", body=b"{}") == 200
    finally:
        handle.stop()


@pytest.mark.heavy
def test_a_body_bigger_than_the_cap_is_refused_before_it_is_read():
    handle = present.serve(
        "<html>scene</html>", host="127.0.0.1", port=0, on_export=lambda body: {"path": "x"}
    )
    try:
        status = _request(
            f"http://127.0.0.1:{handle.port}/export",
            method="POST",
            body=b"{}",
            length=serving.MAX_BODY + 1,
        )
        assert status == 413
    finally:
        handle.stop()


@pytest.mark.heavy
def test_a_route_claims_its_own_name_and_not_a_name_that_starts_with_it():
    """A prefix is not a boundary, and anything gated on a name needs one.

    The status alone cannot say this, because the page is served under the same
    mount and answers 200 to everything below it. What the route does is the
    test: `/pull` answers the counter, and `/pull-anything` answers the page.
    """
    handle = present.serve("<html>scene</html>", host="0.0.0.0", port=0, pulls=lambda: {"pull": 1})
    try:
        assert _read(_local(handle) + "pull") == '{"pull": 1}'
        assert _read(_local(handle) + "pull-anything") == "<html>scene</html>"
        assert _read(_local(handle) + "pull/deeper") == '{"pull": 1}', "below it is its own"
    finally:
        handle.stop()


def _read(url: str) -> str:
    import urllib.request

    with urllib.request.urlopen(url, timeout=5) as answer:
        return answer.read().decode("utf-8")


# ------------------------------------------------- the address somebody clicks


def _editor(behaviour, monkeypatch) -> list[str]:
    """Stand in for the editor's command line and record the addresses it got.

    ``behaviour`` says whether the editor accepted each one. Fetching the
    address from inside it is how a test plays the browser a working forward
    would have delivered the page to; not fetching it is what a forward left
    behind by a dead session looks like from here, which is a yes and silence.
    """
    opened: list[str] = []

    def open_external(url: str, **_options) -> bool:
        opened.append(url)
        return behaviour(url)

    monkeypatch.setattr("cavitas.studio.editor.cli_socket", lambda: "/run/user/1000/vscode.sock")
    monkeypatch.setattr("cavitas.studio.editor.open_external", open_external)
    return opened


def _bound_ports(monkeypatch) -> list[int]:
    """Every port a served page is bound on, in order, the first being the one it started on."""
    bound: list[int] = []
    listen = serving.LoopbackServer.listen

    def recorded(server, *arguments, **options) -> int:
        bound.append(listen(server, *arguments, **options))
        return bound[-1]

    monkeypatch.setattr(serving.LoopbackServer, "listen", recorded)
    return bound


def _fetch(url: str) -> bool:
    urllib.request.urlopen(url, timeout=10).read()
    return True


@pytest.mark.heavy
def test_the_editor_route_opens_the_address_rather_than_printing_it(monkeypatch, capsys):
    """The one arrangement in which a server really does open a laptop's browser.

    Asked through its own command line, the editor forwards the port first, so
    the loopback address it is handed resolves on the machine its window is on.

    The window here actually pulls the page, which is what the route now waits
    for: the editor reports that it issued the open, not that anything arrived.
    """
    from cavitas.studio import reach

    opened = _editor(_fetch, monkeypatch)
    bound = _bound_ports(monkeypatch)
    handle = serve("<html>scene</html>", host="127.0.0.1", port=0, link=reach.EDITOR)
    try:
        assert opened == [f"http://localhost:{handle.port}/"], "one address, asked for once"
        assert len(bound) == 2 and handle.port == bound[1] != bound[0], (
            "the editor is never handed the port the page started on: a forward it "
            "already holds for a number used before is usually dead"
        )
        printed = capsys.readouterr().out
        assert f"opened http://localhost:{handle.port}/" in printed
    finally:
        handle.stop()


@pytest.mark.heavy
def test_a_forward_that_reaches_nothing_moves_the_page_and_asks_the_editor_again(
    monkeypatch, capsys
):
    """The repair, in the command line's own words.

    A forward left behind on the user's machine keeps its listener bound and
    pipes it to a session that has gone, so an editor asked to forward that port
    considers the job done and says yes while nothing is served. The number is
    the whole fault, so the page takes a different one.
    """
    from cavitas.studio import present, reach

    monkeypatch.setattr(reach, "FIRST_FETCH", 0.1)
    monkeypatch.setattr(reach, "SECOND_FETCH", 5.0)
    opened = _editor(lambda url: len(opened) < 2 or _fetch(url), monkeypatch)
    bound = _bound_ports(monkeypatch)

    handle = serve("<html>scene</html>", host="127.0.0.1", port=0, link=reach.EDITOR)
    try:
        assert len(opened) == 2, "the first address is abandoned, not asked for twice"
        assert len(set(bound)) == 3, "the starting port, then two fresh ones"
        assert opened == [f"http://localhost:{port}/" for port in bound[1:]]
        assert opened[1] == f"http://localhost:{handle.port}/"
        printed = capsys.readouterr().out
        assert "opened" in printed
        assert str(handle.port) in printed
        assert b"scene" in urllib.request.urlopen(handle.url, timeout=10).read()
    finally:
        handle.stop()


@pytest.mark.heavy
def test_an_editor_whose_word_does_not_hold_falls_through_to_a_forward_and_says_why(
    monkeypatch, capsys
):
    """What the command line prints when neither port was ever reached.

    The routes offered are the ones it has always offered. What is new is the
    sentence saying why they are being offered at all, and the renumbered line
    for the case the forward cannot bind either -- which is the same stale
    listener, met from the other side.
    """
    from cavitas.studio import present, reach

    monkeypatch.setattr(reach, "FIRST_FETCH", 0.1)
    monkeypatch.setattr(reach, "SECOND_FETCH", 0.1)
    opened = _editor(lambda _url: True, monkeypatch)
    bound = _bound_ports(monkeypatch)

    handle = serve("<html>scene</html>", host="127.0.0.1", port=0, link=reach.EDITOR)
    try:
        assert len(opened) == 2, "both ports are tried before giving up"
        assert handle.port == bound[-1] and bound[0] not in (bound[1], bound[2])
        printed = capsys.readouterr().out
        for url in opened:
            assert f"asked your editor to open {url}" in printed
        assert f"-L {bound[0]}:127.0.0.1:{bound[0]}" not in printed, "the forward names the port being served"
        assert "Your editor said it opened the address" in printed
        assert f"-L {handle.port}:127.0.0.1:{handle.port}" in printed
        assert "Address already in use" in printed, "the error they will actually see"
        near = present._nearby_port(handle.port)
        assert 0 < near <= present.LAST_PORT, "the number offered has to be a port"
        assert f"-L {near}:127.0.0.1:{handle.port}" in printed
    finally:
        handle.stop()


@pytest.mark.heavy
def test_a_moved_page_keeps_answering_on_the_port_it_left_until_it_stops():
    """A move adds a port: an address already handed out is not lost."""
    handle = serve("<html>scene</html>", host="127.0.0.1", port=0)
    left = handle.url
    handle.move()
    try:
        assert handle.url != left
        assert f"-L {handle.port}:127.0.0.1:{handle.port}" in handle.instructions()
        assert b"scene" in urllib.request.urlopen(left, timeout=10).read()
        handle.expect_fetch()
        assert not handle.reached(0.2), "a fetch on the old port is not the new one reached"
        assert b"scene" in urllib.request.urlopen(handle.url, timeout=10).read()
        assert handle.reached(0.2)
    finally:
        handle.stop()
    for address in (left, handle.url):
        with pytest.raises((urllib.error.URLError, OSError)):
            urllib.request.urlopen(address, timeout=2)


def test_the_printed_forward_refuses_rather_than_looking_open(monkeypatch):
    """Without this flag ssh warns on stderr and keeps the session.

    A port already held on the user's own machine then leaves them with a
    connection indistinguishable from a working one until a browser hangs on it,
    which is the failure this whole check exists to end. The default is ``no``.
    """
    from cavitas.studio.present import reverse_tunnel_command, tunnel_command

    assert "ExitOnForwardFailure=yes" in tunnel_command(8765)
    assert "ExitOnForwardFailure=yes" in reverse_tunnel_command(8765)


def test_a_renumbered_forward_keeps_the_far_end_and_moves_only_the_near_one(monkeypatch):
    """The two ends stop matching only where the matching number is what failed."""
    from cavitas.studio.present import tunnel_command

    assert "-L 18765:127.0.0.1:8765" in tunnel_command(8765, local=18765)


@pytest.mark.heavy
def test_an_editor_that_will_not_open_it_falls_through_to_the_address(monkeypatch, capsys):
    from cavitas.studio import reach

    monkeypatch.setattr("cavitas.studio.editor.open_external", lambda url: False)

    handle = serve("<html>scene</html>", host="127.0.0.1", port=0, link=reach.EDITOR)
    try:
        assert handle.url in capsys.readouterr().out
    finally:
        handle.stop()


@pytest.mark.heavy
def test_the_direct_route_hands_over_one_address_and_the_forward_to_fall_back_on(capsys):
    """Off loopback the page is read-only and the address is the secret.

    So the line that offers it says both, and says which tunnel to make when the
    address does not answer — a jump host or a firewall fails exactly this way,
    and a blank tab with no reason for it is the worst of the three outcomes.
    """
    from cavitas.studio import reach

    handle = serve(
        "<html>scene</html>",
        host="127.0.0.1",
        port=0,
        on_export=lambda body: {"path": "x"},
        link=reach.DIRECT,
    )
    try:
        printed = capsys.readouterr().out
        assert handle.open_url in printed
        assert "read-only" in printed
        assert handle.tunnel in printed
    finally:
        handle.stop()


@pytest.mark.heavy
def test_a_page_with_no_route_named_says_what_it_always_said(capsys):
    handle = serve("<html>scene</html>", host="127.0.0.1", port=0)
    try:
        assert handle.offer() == handle.instructions()
        assert "From your laptop" in capsys.readouterr().out
    finally:
        handle.stop()


def test_a_renumbered_forward_stays_inside_the_range_a_port_can_be():
    """The rebound port is whatever the kernel offered, and can be a high one.

    Linux hands out up to 60999, so an offset that only ever added would print
    70999 and send somebody to a number that cannot exist.
    """
    from cavitas.studio.present import LAST_PORT, _nearby_port, renumbered_advice

    for port in (8765, 32768, 55535, 55536, 60999, LAST_PORT):
        near = _nearby_port(port)
        assert 0 < near <= LAST_PORT, port
        assert near != port, port
        assert f"-L {near}:127.0.0.1:{port}" in renumbered_advice(port)[0]
