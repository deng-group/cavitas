"""Browsing from the panel: the page asks, the session says what is there."""

from __future__ import annotations

import json
from pathlib import Path
from urllib.request import Request, urlopen

from pymatgen.core import Lattice, Structure
import pytest

from cavitas import Cavity
from cavitas.studio.panel_browse import PANEL_BROWSE_VERSION, browse_request, listing, places
from cavitas.studio.transport import LoopbackTransport
from cavitas.studio.web import View


@pytest.fixture()
def viewer():
    structure = Structure(Lattice.cubic(10.0), ["C", "O"], [[0.4, 0.5, 0.5], [0.6, 0.5, 0.5]])
    cavity = Cavity((0.5, 0.5, 0.5), (5.0, 5.0, 5.0), 2.5, 0, "A1")
    return View(structure, cavities=[cavity])


@pytest.fixture()
def tree(tmp_path) -> Path:
    (tmp_path / "results").mkdir()
    (tmp_path / "results" / "day-one").mkdir()
    (tmp_path / "notes.txt").write_text("a file, not a way onward", encoding="utf-8")
    (tmp_path / ".hidden").mkdir()
    return tmp_path


def _ask(**fields) -> dict:
    return {"version": PANEL_BROWSE_VERSION, "id": "browse-1", **fields}


def test_a_listing_says_what_is_there_and_which_of_it_can_be_walked_into(tree) -> None:
    answer = listing(tree)

    assert answer["path"] == str(tree)
    assert answer["parent"] == str(tree.parent)
    assert [entry["name"] for entry in answer["entries"]] == ["results", "notes.txt"]
    # Directories first, then files, because one of them is the way onward.
    assert [entry["kind"] for entry in answer["entries"]] == ["dir", "file"]
    assert answer["writable"] is True


def test_the_dotted_names_a_file_manager_hides_are_hidden_here_too(tree) -> None:
    assert ".hidden" not in [entry["name"] for entry in listing(tree)["entries"]]


def test_the_places_offered_start_with_the_session_s_own_directory(tree) -> None:
    offered = places(tree)

    assert offered[0] == {"label": "Working directory", "path": str(tree)}
    # Every one of them is somewhere that exists; a row pointing at nothing is
    # worse than a row that is not there.
    assert all(Path(place["path"]).is_dir() for place in offered)
    assert len({place["path"] for place in offered}) == len(offered)


def test_a_directory_that_is_not_there_comes_back_as_a_sentence(tree) -> None:
    """Nothing here has a traceback anyone would see: the panel is the only reader."""
    answer = browse_request(_ask(action="list", path=str(tree / "nowhere")), directory=tree)

    assert not answer["ok"]
    assert "is not there" in answer["error"]
    assert answer["id"] == "browse-1"


def test_a_new_folder_is_made_and_answered_with_it_open(tree) -> None:
    answer = browse_request(_ask(action="folder", path=str(tree), name="day two"), directory=tree)

    assert answer["ok"]
    assert answer["path"] == str(tree / "day two")
    assert (tree / "day two").is_dir()


def test_a_new_folder_cannot_carry_a_path_of_its_own(tree) -> None:
    answer = browse_request(_ask(action="folder", path=str(tree), name="../elsewhere"), directory=tree)

    assert not answer["ok"]
    assert "plain name" in answer["error"]
    assert not (tree.parent / "elsewhere").exists()


def test_a_page_from_another_version_is_refused(tree) -> None:
    answer = browse_request({"version": PANEL_BROWSE_VERSION + 1, "id": "browse-1"}, directory=tree)

    assert not answer["ok"]
    assert "version" in answer["error"]


@pytest.mark.heavy
def test_the_served_page_asks_what_is_in_a_directory_and_is_told(viewer, tree) -> None:
    """The whole loop over the channel a served page has: POST, look, answer."""
    viewer.save_directory = tree
    handle = viewer.serve(port=0)
    try:
        posted = Request(
            f"{handle.url}browse",
            data=json.dumps(_ask(action="list", path="")).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with urlopen(posted, timeout=10) as answer:
            result = json.loads(answer.read())
    finally:
        handle.stop()

    assert result["ok"] and result["id"] == "browse-1"
    assert result["path"] == str(tree)
    assert [entry["name"] for entry in result["entries"]] == ["results", "notes.txt"]


@pytest.mark.heavy
def test_a_linked_window_browses_through_the_session_it_was_served_from(viewer, tree) -> None:
    from cavitas.studio.session import serve_link

    viewer.save_directory = tree
    transport = LoopbackTransport()
    transport.bind_browse(viewer.browse_request)
    link = serve_link(lambda: "<html></html>", session="one", on_browse=transport.browse)
    try:
        posted = Request(
            f"{link.url}browse",
            data=json.dumps(_ask(action="list", path=str(tree / "results"))).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with urlopen(posted, timeout=10) as answer:
            result = json.loads(answer.read())
    finally:
        link.stop()

    assert result["ok"]
    assert [entry["name"] for entry in result["entries"]] == ["day-one"]


@pytest.mark.heavy
def test_a_session_with_no_browsing_behind_it_answers_no_such_route() -> None:
    from urllib.error import HTTPError

    from cavitas.studio.session import serve_link

    link = serve_link(lambda: "<html></html>", session="one")
    try:
        posted = Request(f"{link.url}browse", data=b"{}", headers={"Content-Type": "application/json"})
        with pytest.raises(HTTPError) as refused:
            urlopen(posted, timeout=10)
    finally:
        link.stop()

    assert refused.value.code == 404


def test_a_loopback_channel_with_no_session_behind_it_says_so() -> None:
    transport = LoopbackTransport()

    assert transport.browse(b"{}") == {"ok": False, "error": "this viewer has no session to browse"}


@pytest.mark.heavy
def test_the_widget_answers_when_the_kernel_next_reads_its_traits(viewer, tree) -> None:
    pytest.importorskip("anywidget")
    from cavitas.studio.transport import WidgetTransport

    viewer.save_directory = tree
    transport = WidgetTransport(viewer.page_html(), "")
    if not transport.available():
        pytest.skip("no live kernel to carry widget traits")
    transport.bind_browse(viewer.browse_request)

    transport.widget.browse_request = _ask(action="list", path=str(tree))

    assert transport.widget.browse_result["ok"]
    assert transport.widget.browse_result["path"] == str(tree)
