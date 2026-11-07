"""A split page: several views in one bundle, stepped and turned together."""

from __future__ import annotations

import json
import re
import urllib.parse
import urllib.request
from pathlib import Path

import pytest
from pymatgen.core import Structure

from cavitas import Split, View
from cavitas.studio.web import bundle_html

pytestmark = pytest.mark.heavy

DATA = Path(__file__).resolve().parent / "data"


@pytest.fixture(scope="module")
def framework():
    return Structure.from_file(DATA / "Al_0co2_empty.cif")


def _band(framework, count, amplitude):
    frames = []
    for index in range(count):
        frame = framework.copy()
        frame.translate_sites(range(len(frame)), [0, 0, amplitude * index / count], frac_coords=False)
        frames.append(frame)
    return frames


@pytest.fixture(scope="module")
def split(framework):
    return Split(View(_band(framework, 3, 0.2), title="NEB"), View(_band(framework, 5, 0.4), title="CI-NEB"))


def _panes(page: str) -> dict:
    """The panes payload as the page reads it (`web/src/served.ts`), each scene filled in from its own data block."""
    blocks = {
        name: json.loads(text.replace("<\\/", "</"))
        for name, text in re.findall(r'<script type="application/json" id="(cavitas-pane[s0-9-]*)">(.*?)</script>', page, re.S)
    }
    assert "cavitas-panes" in blocks, "the page carries no panes"
    fill = lambda value: blocks[value["$block"]] if isinstance(value, dict) and "$block" in value else value
    payload = blocks["cavitas-panes"]
    for pane in payload["panes"]:
        pane["scene"] = fill(pane["scene"])
        if pane.get("selection", {}).get("documents"):
            pane["selection"]["documents"] = [fill(one) for one in pane["selection"]["documents"]]
    return payload


def test_the_page_carries_the_application_once_and_every_scene(split):
    page = split.page_html()
    application = bundle_html()
    assert page.count('<script type="module"') == application.count('<script type="module"')
    panes = _panes(page)
    assert panes["version"] == 1
    assert [pane["scene"]["frames"]["count"] for pane in panes["panes"]] == [3, 5]
    assert panes["layout"] == {"split": "row", "sizes": [1.0, 1.0], "children": [{"pane": 0}, {"pane": 1}]}
    assert panes["link"] == {"camera": ["rotation", "pan", "zoom"]}


def test_a_nested_split_numbers_its_panes_in_reading_order(framework):
    a, b, c = (View(_band(framework, 2, shift)) for shift in (0.1, 0.2, 0.3))
    layout = Split(a, Split(b, c, direction="column", sizes=[1, 3]), sizes=[0.6, 0.4]).layout()
    assert layout == {
        "split": "row",
        "sizes": [0.6, 0.4],
        "children": [
            {"pane": 0},
            {"split": "column", "sizes": [1.0, 3.0], "children": [{"pane": 1}, {"pane": 2}]},
        ],
    }


def test_each_pane_is_its_own_view(split):
    assert len(split) == 2
    assert [view.title for view in split.views] == ["NEB", "CI-NEB"]
    assert split[1] is split.views[1]


@pytest.mark.parametrize(
    ("link", "channels"),
    [(True, ["rotation", "pan", "zoom"]), (False, []), (("zoom", "rotation"), ["rotation", "zoom"]), ("pan", ["pan"])],
)
def test_the_link_carries_the_channels_asked_for_in_their_fixed_order(split, link, channels):
    page = Split(*split.views, link=link).page_html()
    assert _panes(page)["link"]["camera"] == channels


@pytest.mark.parametrize(
    ("call", "message"),
    [
        (lambda views: Split(), "needs its panes"),
        (lambda views: Split(*views, direction="diagonal"), "'row' or a 'column'"),
        (lambda views: Split(*views, sizes=[1]), "one positive share per pane"),
        (lambda views: Split(*views, sizes=[1, 0]), "one positive share per pane"),
        (lambda views: Split(*views, link="tilt"), "rotation, pan, zoom"),
    ],
)
def test_a_split_that_cannot_be_drawn_is_refused_by_name(split, call, message):
    with pytest.raises(ValueError, match=message):
        call(split.views)


def test_a_request_goes_to_the_pane_that_asked(split, monkeypatch):
    asked = []
    for index, view in enumerate(split.views):
        monkeypatch.setattr(view, "browse_request", lambda request, index=index: asked.append(index) or {"ok": True})
    split.browse_request({"id": "a", "pane": 1})
    split.browse_request({"id": "b", "pane": 0})
    assert asked == [1, 0]
    with pytest.raises(ValueError, match="names pane 2, and this split holds 2"):
        split.browse_request({"id": "c", "pane": 2})


def test_a_reported_state_is_filed_under_its_own_pane(split):
    split.states[:] = [None, None]
    split._take({"version": 2, "pane": 1, "poses": {}, "frame": 4})
    split._take({"version": 2, "poses": {}, "frame": 9})
    assert split.states[0] is None
    assert split.states[1]["frame"] == 4


def test_a_served_split_hands_each_view_its_own_state(framework):
    served = Split(_band(framework, 2, 0.1), _band(framework, 2, 0.2)).serve(port=0)
    try:
        with urllib.request.urlopen(served.url, timeout=10) as response:
            assert 'id="cavitas-panes"' in response.read().decode("utf-8")
        for pane, frame in ((0, 1), (1, 0)):
            body = json.dumps({"version": 2, "pane": pane, "poses": {}, "frame": frame}).encode()
            request = urllib.request.Request(served.url + "state", data=body, method="POST")
            request.add_header("Content-Type", "application/json")
            urllib.request.urlopen(request, timeout=10).read()
        assert served[0].panel_state()["frame"] == 1
        assert served[1].panel_state()["frame"] == 0
    finally:
        served.stop()



def test_a_split_window_is_the_whole_page_linked_to_this_one(framework, monkeypatch):
    """The window a notebook opens for a split is the page, answering home as it does.

    It carries every pane, the session's address and the reading the page was
    at when it asked; what a pane in it reports is filed under that pane, and
    what it asks is answered by that pane's own View.
    """
    from cavitas.studio import editor

    monkeypatch.setattr(editor, "open_external", lambda _url, **_options: False)
    for name in ("SSH_CONNECTION", "SSH_CLIENT", "SSH_TTY"):
        monkeypatch.delenv(name, raising=False)
    split = Split(View(_band(framework, 3, 0.2), title="NEB"), View(_band(framework, 2, 0.2), title="VASP"))
    asked = []
    monkeypatch.setattr(split.views[1], "browse_request", lambda request: asked.append(request["pane"]) or {"ok": True})
    opening = {"split": {"page": {"shown": [True, False]}, "motion": {"kind": "still", "at": 1}}}
    reply = split._link_reply(opening)
    try:
        assert reply["kind"] == "opened" and reply["session"] == split._link.session
        assert "delivered" not in reply and "tunnel" not in reply, "nothing opened it, and the browser is here"
        with urllib.request.urlopen(reply["url"], timeout=10) as response:
            page = response.read().decode("utf-8")
        assert 'id="cavitas-panes"' in page
        linked = json.loads(re.search(r"window\.__CAVITAS_LINKED__=(.*?);</script>", page).group(1))
        assert linked["base"] == urllib.parse.urlparse(reply["url"]).path
        assert linked["state"] == opening
        post = lambda route, payload: urllib.request.urlopen(
            urllib.request.Request(reply["url"] + route, data=json.dumps(payload).encode(), method="POST"), timeout=10
        ).read()
        post("state", {"version": 2, "pane": 1, "poses": {}, "frame": 1})
        assert split[1].panel_state()["frame"] == 1
        post("browse", {"id": "a", "pane": 1})
        assert asked == [1]
    finally:
        split.stop()


def test_every_pane_is_shown_unless_the_call_names_some(framework, split):
    assert _panes(split.page_html())["show"] == [0, 1]
    three = Split(
        View(_band(framework, 3, 0.1), title="NEB"),
        View(_band(framework, 3, 0.2), title="CI-NEB"),
        View(_band(framework, 2, 0.3), title="VASP"),
        show=["CI-NEB", 0],
    )
    page = _panes(three.page_html())
    assert page["show"] == [0, 1]
    assert len(page["panes"]) == 3, "a pane not shown is still carried, ready to be shown"


def test_align_places_each_frame_of_a_pane_on_the_playhead(framework):
    dense = View(_band(framework, 5, 0.4), title="NEB")
    sparse = View(_band(framework, 3, 0.4), title="VASP")
    page = _panes(Split(dense, sparse, align={"VASP": [0, 2, 4]}).page_html())
    assert "at" not in page["panes"][0], "a pane left out of align is placed frame for frame"
    assert page["panes"][1]["at"] == [0, 2, 4]


def test_leading_is_the_default_and_writes_nothing(framework):
    page = _panes(Split(View(_band(framework, 5, 0.4), title="NEB"), View(_band(framework, 3, 0.4), title="VASP")).page_html())
    assert "distribute" not in page
    assert all("at" not in pane and "spread" not in pane for pane in page["panes"])


def test_normalize_spreads_every_pane_over_the_whole_playhead(framework):
    dense = View(_band(framework, 12, 0.4), title="NEB")
    sparse = View(_band(framework, 7, 0.4), title="CI-NEB")
    lone = View(framework, title="start")
    split = Split(dense, sparse, lone, distribute="normalize")
    page = _panes(split.page_html())
    assert page["distribute"] == "normalize"
    assert "at" not in page["panes"][0], "a pane as long as the playhead stays frame for frame"
    assert page["panes"][1]["at"] == [k * 11 / 6 for k in range(7)]
    assert page["panes"][1]["at"][-1] == 11
    assert page["panes"][2]["at"] == [0]
    assert all(pane["spread"] for pane in page["panes"])
    assert "distribute=normalize" in repr(split)


def test_align_overrides_normalize_for_the_panes_it_names(framework):
    dense = View(_band(framework, 5, 0.4), title="NEB")
    sparse = View(_band(framework, 3, 0.4), title="VASP")
    short = View(_band(framework, 2, 0.4), title="ends")
    split = Split(dense, sparse, short, align={"VASP": [0, 4, 8]}, distribute="normalize")
    assert split._placed({"VASP": [0, 4, 8]}) == {1: [0, 4, 8]}
    page = _panes(split.page_html())
    assert page["panes"][1]["at"] == [0, 4, 8] and "spread" not in page["panes"][1]
    assert page["panes"][0]["at"] == [0, 2, 4, 6, 8], "the playhead reaches as far as the aligned pane"
    assert page["panes"][2]["at"] == [0, 8]


@pytest.mark.parametrize("link", ["playhead", ("rotation", "playhead"), ("rotation", "pan", "zoom", "playhead")])
def test_link_also_names_the_playhead_which_a_split_always_shares(split, link):
    page = _panes(Split(*split.views, link=link).page_html())
    names = (link,) if isinstance(link, str) else link
    assert page["link"]["camera"] == [name for name in ("rotation", "pan", "zoom") if name in names]


def test_a_distribution_that_is_not_one_is_refused_by_name(split):
    with pytest.raises(ValueError, match="'leading' or 'normalize'"):
        Split(*split.views, distribute="spread")


def test_grid_draws_the_shown_panes_in_rows_and_columns(framework):
    views = [View(_band(framework, 3, 0.2), title=title) for title in ("Start", "NEB", "CI-NEB", "VASP")]
    assert _panes(Split(*views, grid=(2, 2)).page_html())["grid"] == [2, 2]
    assert "grid" not in _panes(Split(*views).page_html()), "without grid the page draws the layout tree"
    assert _panes(Split(*views, show=[0, 1, 2], grid=(2, 2)).page_html())["grid"] == [2, 2], "one cell may go spare"


@pytest.mark.parametrize(
    "options, message",
    [
        ({"show": []}, "names no pane"),
        ({"show": ["MEP"]}, "titled 'NEB', 'VASP'"),
        ({"align": {"VASP": [0, 2]}}, "2 positions, one per frame, and it has 3 frames"),
        ({"align": {"VASP": [0, 4, 2]}}, "each frame must come after the one before it"),
        ({"align": {"VASP": [0, 1.5, 3]}}, "a position is a whole frame number"),
        ({"align": {7: [0, 1, 2]}}, "panes 0 to 1"),
        ({"grid": (2, 2)}, "2 shown panes fill (1, 2), (2, 1) with no row or column to spare"),
        ({"grid": (2, 1), "sizes": [1, 2]}, "without direction, sizes or a nested Split"),
    ],
)
def test_a_show_or_align_that_cannot_be_read_is_refused_by_name(framework, options, message):
    with pytest.raises(ValueError, match=re.escape(message)):
        Split(View(_band(framework, 5, 0.4), title="NEB"), View(_band(framework, 3, 0.4), title="VASP"), **options)




@pytest.mark.slow
def test_a_pane_put_away_loads_when_python_asks_for_its_state(chromium, framework, own_driver):
    """A pane put away is not loaded until shown; asked for its state, it loads and reports."""
    import time

    from playwright.sync_api import sync_playwright

    served = Split(View(_band(framework, 3, 0.2), title="NEB"), View(_band(framework, 2, 0.2), title="VASP"), show=["NEB"])
    served.serve(port=0)
    try:
        with sync_playwright() as driver:
            browser = driver.chromium.launch(args=["--use-gl=angle", "--enable-unsafe-swiftshader"])
            page = browser.new_page()
            page.goto(served.url)
            page.wait_for_function("document.querySelector('.shell[data-revealed]') !== null", timeout=30_000)
            with pytest.raises(RuntimeError, match="a pane put away starts when asked"):
                served[1].panel_state()
            deadline = time.monotonic() + 20
            while served.states[1] is None and time.monotonic() < deadline:
                page.wait_for_timeout(200)
            assert served[1].panel_state()["frame"] == 0
            browser.close()
    finally:
        served.stop()
