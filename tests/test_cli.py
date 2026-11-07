"""The command line: what it builds, what it refuses, and where it serves it."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest
from pymatgen.core import Structure

from cavitas import Bonding
from cavitas import __main__ as cli
from cavitas.studio import reach
from cavitas.studio.web import View


CIF = Path(__file__).parent / "data" / "Al_0co2_empty.cif"


class _Recorder:
    """Stands in for ``View.show``, which would otherwise deliver a page."""

    def __init__(self) -> None:
        self.calls: list[tuple[object, dict]] = []

    def __call__(self, viewer, **keywords):
        self.calls.append((viewer, keywords))
        return None

    @property
    def only(self) -> tuple[object, dict]:
        assert len(self.calls) == 1
        return self.calls[0]


@pytest.fixture
def shown(monkeypatch):
    recorder = _Recorder()
    def capture(viewer, **keywords):
        recorder(viewer, **keywords)
        return viewer

    monkeypatch.setattr(cli.View, "show", capture)
    return recorder


@pytest.fixture
def off_a_server(monkeypatch):
    """A machine nobody reached over SSH, so the mode is nobody's guess but ours."""
    for name in ("SSH_CONNECTION", "SSH_TTY"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("DISPLAY", ":0")
    monkeypatch.setenv("WAYLAND_DISPLAY", "wayland-0")


@pytest.fixture
def over_ssh(monkeypatch):
    """A machine reached over SSH, which is where a page is served rather than opened."""
    for name in ("DISPLAY", "WAYLAND_DISPLAY"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("SSH_CONNECTION", "10.0.0.2 51000 10.0.0.9 22")


# ------------------------------------------------------------ what it builds --


@pytest.mark.heavy
def test_viewing_a_structure_shows_it_exactly_once(shown, off_a_server):
    assert cli.main(["show", str(CIF)]) == 0
    assert len(shown.calls) == 1


def test_the_retired_panel_flag_is_rejected(shown, off_a_server):
    with pytest.raises(SystemExit):
        cli.main(["show", str(CIF), "--panel"])


@pytest.mark.heavy
def test_bonding_file_is_used_by_the_search_and_the_viewer(shown, off_a_server, tmp_path):
    rule = Bonding(scale=1.2, pairs={"Al-O": 2.5})
    path = tmp_path / "bonding.json"
    path.write_text(rule.to_json(), encoding="utf-8")

    cli.main(["show", str(CIF), "--bonding", str(path)])

    viewer, _keywords = shown.only
    assert viewer.document["bonding"]["sha256"] == rule.sha256


@pytest.mark.heavy
def test_a_served_page_stays_up_until_it_is_interrupted(shown, off_a_server):
    cli.main(["show", str(CIF), "--mode", "serve"])

    assert shown.only[1]["block"] is True


@pytest.mark.heavy
def test_the_window_is_named_after_the_file_it_is_showing(shown, off_a_server):
    cli.main(["show", str(CIF)])

    assert shown.only[0].title == CIF.name


# ------------------------------------------------------------ what it refuses -


@pytest.mark.heavy
def test_sizing_a_search_to_a_guest_no_longer_asks_for_the_search_as_well(shown, off_a_server):
    """The search is on by default, so naming a guest is enough to size it."""
    cli.main(["show", str(CIF), "--guest", "CO2"])

    assert shown


def test_a_guest_cannot_be_named_for_a_search_that_was_turned_off(shown, off_a_server):
    with pytest.raises(SystemExit) as raised:
        cli.main(["show", str(CIF), "--guest", "CO2", "--no-cavities"])

    assert "--guest" in str(raised.value) and "--no-cavities" in str(raised.value)


@pytest.mark.heavy
def test_a_guest_that_starts_past_the_last_site_is_refused(shown, off_a_server):
    with pytest.raises(SystemExit) as raised:
        cli.main(["show", str(CIF), "--guest-start", "100000"])

    assert "--guest-start" in str(raised.value)


# -------------------------------------------------------------- where it serves


@pytest.mark.heavy
def test_naming_a_port_serves_a_page_on_it(shown, off_a_server):
    cli.main(["show", str(CIF), "--port", "9000"])

    viewer, keywords = shown.only
    assert keywords["port"] == 9000
    assert keywords["mode"] == "serve"


@pytest.mark.heavy
def test_a_session_reached_over_ssh_serves_on_the_port_a_tunnel_can_expect(shown, over_ssh):
    cli.main(["show", str(CIF)])

    assert shown.only[1]["port"] == cli.DEFAULT_SERVE_PORT


@pytest.mark.heavy
def test_a_window_on_this_machine_claims_no_port_worth_forwarding(shown, off_a_server):
    cli.main(["show", str(CIF), "--mode", "popup"])

    assert shown.only[1]["port"] == 0


@pytest.mark.heavy
def test_a_popup_asked_for_over_ssh_still_claims_no_well_known_port(shown, over_ssh):
    cli.main(["show", str(CIF), "--mode", "popup"])

    assert shown.only[1]["port"] == 0


@pytest.mark.heavy
def test_a_port_something_else_is_already_using_is_said_so_rather_than_swapped(monkeypatch, over_ssh):
    def refuse(*_arguments, **_keywords):
        raise OSError("address already in use")

    monkeypatch.setattr(cli.View, "show", refuse)

    with pytest.raises(SystemExit) as raised:
        cli.main(["show", str(CIF)])

    assert str(cli.DEFAULT_SERVE_PORT) in str(raised.value)
    assert "--port" in str(raised.value)


# ------------------------------------------------ the address --link hands over


@pytest.mark.heavy
def test_asking_for_a_link_serves_it_without_being_told_to(shown, over_ssh, monkeypatch):
    monkeypatch.setattr("cavitas.studio.editor.cli_socket", lambda: None)

    cli.main(["show", str(CIF), "--link"])

    _, keywords = shown.only
    assert keywords["mode"] == "serve"
    assert keywords["port"] == cli.DEFAULT_SERVE_PORT


@pytest.mark.heavy
def test_over_plain_ssh_a_link_is_served_where_the_ssh_came_in(shown, over_ssh, monkeypatch):
    """The address the client reached is the one address it is known to have a
    route to, because it used it to get here."""
    monkeypatch.setattr("cavitas.studio.editor.cli_socket", lambda: None)

    cli.main(["show", str(CIF), "--link"])

    _, keywords = shown.only
    assert keywords["link"] == reach.DIRECT
    assert keywords["host"] == "10.0.0.9"


@pytest.mark.heavy
def test_in_an_editors_terminal_the_page_stays_on_loopback(shown, over_ssh, monkeypatch):
    """The editor carries the port across, so nothing needs to leave loopback."""
    monkeypatch.setattr("cavitas.studio.editor.cli_socket", lambda: "/run/user/1000/vscode.sock")

    cli.main(["show", str(CIF), "--link"])

    _, keywords = shown.only
    assert keywords["link"] == reach.EDITOR
    assert keywords["host"] == "127.0.0.1"


@pytest.mark.heavy
def test_a_host_named_by_hand_outranks_the_one_the_route_would_pick(shown, over_ssh, monkeypatch):
    monkeypatch.setattr("cavitas.studio.editor.cli_socket", lambda: None)

    cli.main(["show", str(CIF), "--link", "--host", "0.0.0.0"])

    assert shown.only[1]["host"] == "0.0.0.0"


@pytest.mark.heavy
def test_a_link_and_a_popup_are_two_different_answers_and_cannot_both_be_asked_for(shown, over_ssh):
    with pytest.raises(SystemExit) as raised:
        cli.main(["show", str(CIF), "--link", "--mode", "popup"])

    assert "--link" in str(raised.value) and "popup" in str(raised.value)


@pytest.mark.heavy
def test_a_page_nobody_asked_for_a_link_to_travels_as_it_always_did(shown, over_ssh):
    cli.main(["show", str(CIF)])

    _, keywords = shown.only
    assert keywords["link"] == ""
    assert keywords["host"] == "127.0.0.1"


def test_a_set_of_structures_is_linked_the_same_way_one_is(monkeypatch, over_ssh, tmp_path):
    """The dispatch, the delivery and the summary are one implementation, so the
    route a set travels by is the route a single structure travels by."""
    monkeypatch.setattr("cavitas.studio.editor.cli_socket", lambda: None)
    recorder = _Recorder()

    def record(target, **keywords):
        recorder.calls.append((target, keywords))
        raise ValueError("stop here; the delivery is what this test is about")

    monkeypatch.setattr(sys.modules["cavitas.show"], "show", record)
    with pytest.raises(SystemExit):
        cli.main(["show", str(CIF), str(CIF), "--query", "two of the same cell"])

    keywords = recorder.only[1]
    assert (keywords["link"], keywords["host"]) == ("", "127.0.0.1")

    recorder.calls.clear()
    with pytest.raises(SystemExit):
        cli.main(["show", str(CIF), str(CIF), "--query", "two of the same cell", "--link"])

    keywords = recorder.only[1]
    assert (keywords["link"], keywords["host"]) == (reach.DIRECT, "10.0.0.9")


# ---------------------------------------------------------- files alone ------

OPTIMIZED = Path(__file__).parent / "data" / "Al_0co2_optimized.cif"


@pytest.fixture
def served(monkeypatch):
    """Stands in for serving and for the browser, and records what each was handed."""
    from cavitas.studio.page import Page

    record: dict = {"opened": []}

    def serve(page, **keywords):
        record.update(page=page, **keywords)
        page.url = f"http://127.0.0.1:{keywords['port']}/"
        return page

    monkeypatch.setattr(Page, "serve", serve)
    monkeypatch.setattr(Page, "wait", lambda page: record.setdefault("waited", True))
    monkeypatch.setattr("webbrowser.open_new", record["opened"].append)
    return record


@pytest.mark.heavy
def test_files_alone_are_a_split_with_a_pane_each_served_until_interrupted(served, over_ssh, monkeypatch):
    from cavitas.studio.split import Split

    monkeypatch.setattr("cavitas.studio.editor.cli_socket", lambda: "/run/user/1000/vscode.sock")

    assert cli.main([str(CIF), str(OPTIMIZED)]) == 0

    assert isinstance(served["page"], Split)
    assert [view.title for view in served["page"].views] == [CIF.name, OPTIMIZED.name]
    assert (served["port"], served["link"], served["host"]) == (cli.DEFAULT_SERVE_PORT, reach.EDITOR, "127.0.0.1")
    assert served["waited"] and served["opened"] == []


@pytest.mark.heavy
def test_files_alone_on_a_desktop_open_the_page_in_its_browser(served, off_a_server, monkeypatch):
    monkeypatch.setattr("cavitas.studio.editor.cli_socket", lambda: None)

    cli.main([str(CIF), str(OPTIMIZED), "--port", "9001"])

    assert served["opened"] == ["http://localhost:9001/"]
