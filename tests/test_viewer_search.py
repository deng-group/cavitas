"""Finding the cavities from the panel: the page asks, the session searches."""

from __future__ import annotations

import json
import threading
import time
from urllib.request import Request, urlopen

import numpy as np
import pytest
from pymatgen.core import Structure

from cavitas import DEFAULT_BONDING, queries
from cavitas.studio.selection import Selection, SelectionItem, _build_selection
from cavitas.studio.transport import LoopbackTransport
from cavitas.studio import web
from cavitas.studio.web import forget_searches, View

from pathlib import Path
from cavitas.cavity.component import guest_probe

REFERENCE = Path(__file__).resolve().parent / "data" / "Al_0co2_empty.cif"


@pytest.fixture(scope="module")
def framework() -> Structure:
    return Structure.from_file(REFERENCE)


def _with_co2(framework: Structure) -> Structure:
    occupied = framework.copy()
    center = np.asarray((0.0, 0.5, 0.0))
    offset = np.asarray((1.17866 / float(framework.lattice.a), 0.0, 0.0))
    occupied.append("C", center)
    occupied.append("O", np.mod(center + offset, 1.0))
    occupied.append("O", np.mod(center - offset, 1.0))
    return occupied


@pytest.fixture(autouse=True)
def cold_searches() -> None:
    """Every test here starts with nothing already answered.

    The session answers a question it has already been asked without searching
    again, which is what makes twenty viewers of one framework cost one search.
    It also means a test that asks what a search *costs* -- how many run at
    once, what the caller past the end of the line is told -- would measure
    whichever test happened to run before it. So the table is emptied between
    them, and each test asks its question for the first time.
    """
    forget_searches()


@pytest.mark.heavy
def test_a_structure_handed_no_cavities_finds_its_own(framework) -> None:
    """The default the whole feature exists for: a viewer over a bare framework
    opens with the cavities of that framework already in it."""
    viewer = View(framework)

    assert [cavity["label"] for cavity in viewer.document["cavities"]] == [
        "A1", "A2", "B1", "B2", "B3", "B4", "B5", "B6"
    ]


@pytest.mark.heavy
def test_a_structure_with_one_guest_species_uses_its_probe_automatically(framework) -> None:
    viewer = View(_with_co2(framework))

    assert viewer.analysis.settings.guest == "CO2"
    assert viewer.document["search"]["guest"] == "CO2"
    assert viewer.document["search"]["probeRadius"] == pytest.approx(1.65)


@pytest.mark.heavy
def test_an_empty_sequence_means_no_cavities_rather_than_search_for_them(framework) -> None:
    """``None`` asks the viewer to decide; ``()`` is the caller deciding.

    A trajectory and a set of structures both pass the empty one, because
    markers standing still while the atoms move is a claim about the frames
    that a search of one of them cannot support.
    """
    assert View(framework, cavities=()).document["cavities"] == []


@pytest.mark.heavy
def test_the_panel_asks_for_a_search_and_is_handed_the_whole_scene(framework) -> None:
    viewer = View(framework, cavities=())

    answer = viewer.search_request({"id": "search-1"})

    assert answer["ok"]
    assert [cavity["label"] for cavity in answer["document"]["cavities"]] == [
        "A1", "A2", "B1", "B2", "B3", "B4", "B5", "B6"
    ]
    # What it cost, because the panel says so rather than leaving somebody to
    # wonder whether the press registered.
    assert answer["seconds"] > 0.0


@pytest.mark.heavy
def test_the_panel_can_name_the_floor_the_search_runs_at(framework) -> None:
    """The first half of the panel's two-step probe: a number is set, and the
    press sends it, so the answer is a search at that floor rather than a filter
    over one already run."""
    viewer = View(framework, cavities=())

    # The floor sets the guest probe a cavity must hold (spec/rendering/cavities.md, plan 021): 4.4 A asks for a
    # 2.15 A probe, which the six smaller cavities (2.05 A) cannot hold and the two large ones (2.34 A) can.
    answer = viewer.search_request({"id": "floor", "minRadius": 4.4})

    assert answer["ok"]
    assert answer["document"]["search"]["probeRadius"] == 4.4
    assert [cavity["label"] for cavity in answer["document"]["cavities"]] == ["A1", "A2"]
    assert all(cavity["radius"] >= guest_probe(4.4, None) for cavity in answer["document"]["cavities"])


@pytest.mark.heavy
def test_a_merge_distance_a_request_names_does_not_change_the_search(framework) -> None:
    """The cavity component (plan 021) makes two widest points one cavity when a
    guest centre passes between them, nearer than two probe radii; it reads no
    merge distance. A request that names one is answered with the search it
    would have had, and says what it was sent."""
    viewer = View(framework, cavities=())

    default = viewer.search_request({"id": "sep-default"})
    named = viewer.search_request({"id": "sep-wide", "minSeparation": 6.0})

    assert named["ok"]
    assert named["document"]["search"]["minSeparation"] == 6.0
    labels = lambda answer: [cavity["label"] for cavity in answer["document"]["cavities"]]
    assert labels(named) == labels(default)


@pytest.mark.heavy
def test_a_search_parameter_that_is_not_a_number_is_ignored_rather_than_coerced(
    framework,
) -> None:
    """A malformed request runs the search the session would have run, rather
    than quietly changing what the scene means."""
    viewer = View(framework, cavities=())

    answer = viewer.search_request({"id": "junk", "minRadius": "2.0", "minSeparation": None})

    assert answer["ok"]
    assert answer["document"]["search"]["probeRadius"] == 0.3
    assert answer["document"]["search"]["minSeparation"] == 2.0


@pytest.mark.heavy
def test_one_member_of_a_set_is_searched_at_the_floor_the_panel_named(framework) -> None:
    viewer = _build_selection(
        Selection(
            items=(
                SelectionItem(name="one", target=_unlike(framework), values={"n": 1}),
                SelectionItem(name="two", target=framework, values={"n": 2}),
            ),
            query="every framework",
            value="n",
        ),
        query="every framework",
    )

    answer = viewer.search_request({"id": "member-floor", "index": 1, "minRadius": 4.4})

    assert answer["ok"]
    assert answer["document"]["search"]["probeRadius"] == 4.4
    assert [cavity["label"] for cavity in answer["document"]["cavities"]] == ["A1", "A2"]


@pytest.mark.heavy
def test_a_searched_scene_is_the_scene_the_viewer_would_have_been_built_as(framework) -> None:
    """Not a cavity layer laid over the document: the same document, rebuilt.

    A cavity search decides which cavity each molecule the structure arrived
    with is named for, so a scene that gained cavities afterwards has to be the
    scene the search would have produced in the first place.
    """
    searched = View(framework, cavities=(), atom_scale=0.4).search_request({"id": "s"})

    assert searched["document"] == View(framework, atom_scale=0.4).document


@pytest.mark.heavy
def test_the_viewer_keeps_the_scene_it_searched(framework) -> None:
    """The search ran here, so this is the scene this viewer now has.

    A viewer that handed the answer to the page and kept its old document would
    leave the notebook holding a scene nobody is looking at: no cavities to read,
    none written by ``write``, and a model saved from the panel losing every
    marker, because an export reads each marker's cavity out of this document.
    """
    viewer = View(framework, cavities=())

    viewer.search_request({"id": "search-kept"})

    assert [cavity["label"] for cavity in viewer.cavities] == [
        "A1", "A2", "B1", "B2", "B3", "B4", "B5", "B6"
    ]
    # The analysis and not only its serialized form: that is what a cavity is
    # handed to `insert_guest` as.
    assert [cavity.label for cavity in viewer.analysis] == [cavity["label"] for cavity in viewer.cavities]
    assert viewer.analysis.settings.bonding.sha256 == DEFAULT_BONDING.sha256


@pytest.mark.heavy
def test_a_viewer_built_with_cavities_already_carries_the_analysis(framework) -> None:
    """Built or searched afterwards, the attribute means the same thing."""
    assert len(View(framework).analysis) == 8
    assert View(framework, cavities=()).analysis is None



def _unlike(framework):
    """A member the framework does not correspond to, so the set keeps documents.

    A set whose members correspond is packed into one scene and a block of
    coordinates, and a packed page has no per-member document to search -- its
    cavity menu is the one scene's, the way a sequence's always was. These
    tests are about the member search, so their members have to be members.
    """
    return Structure(framework.lattice, ["Si", "O", "O"], [[0, 0, 0], [0.1, 0, 0], [0.9, 0, 0]])

@pytest.mark.heavy
def test_the_searched_member_is_kept_against_the_member_it_is(framework) -> None:
    """Filed where the page files it, so a window opened later opens on it."""
    selection = Selection(
        items=(SelectionItem("first", _unlike(framework), {}), SelectionItem("second", framework, {})),
        query="two that do not correspond",
    )
    viewer = _build_selection(selection, query=selection.query)

    viewer.search_request({"id": "search-kept-member", "index": 1})

    assert len(viewer.selection["documents"][1]["cavities"]) == 8
    # The member nobody searched is left exactly as it was, and the viewer's own
    # document is the member the page opens on, which is the first.
    assert viewer.selection["documents"][0]["cavities"] == []
    assert viewer.cavities == []


@pytest.mark.heavy
def test_one_member_of_a_set_is_searched_by_index(framework) -> None:
    selection = Selection(
        items=(
            SelectionItem("first", _unlike(framework), {"margin": 0.1}),
            SelectionItem("second", framework, {"margin": 0.2}),
        ),
        query="two that do not correspond",
    )
    viewer = _build_selection(selection, query=selection.query)

    answer = viewer.search_request({"id": "search-2", "index": 1})

    assert answer["ok"]
    assert len(answer["document"]["cavities"]) == 8
    assert answer["document"]["title"] == "second"


@pytest.mark.heavy
def test_a_member_that_is_not_in_the_set_is_named_rather_than_guessed(framework) -> None:
    selection = Selection(
        items=(SelectionItem("only", _unlike(framework), {}), SelectionItem("other", framework, {})),
        query="two",
    )
    viewer = _build_selection(selection, query=selection.query)

    answer = viewer.search_request({"id": "search-3", "index": 9})

    assert answer["ok"] is False
    assert "9 is not one" in answer["error"]


@pytest.mark.heavy
def test_a_scene_read_from_a_file_says_it_has_no_structure_to_search(framework, tmp_path) -> None:
    """A written scene carries documents and no structure, and says so."""
    from cavitas.studio.web import _read_view

    written = View(framework, cavities=()).write(tmp_path / "scene")
    answer = _read_view(written).search_request({"id": "search-4"})

    assert answer["ok"] is False
    assert "no structure to search" in answer["error"]


@pytest.mark.heavy
def test_the_served_page_posts_a_search_and_is_answered(framework) -> None:
    """The whole loop over the channel a served page has: POST, search, answer."""
    viewer = View(framework, cavities=())
    handle = viewer.serve(port=0)
    try:
        posted = Request(
            f"{handle.url}search",
            data=json.dumps({"id": "search-5"}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with urlopen(posted, timeout=60) as answer:
            result = json.loads(answer.read())
    finally:
        handle.stop()

    assert result["ok"] and result["id"] == "search-5"
    assert len(result["document"]["cavities"]) == 8


def test_a_loopback_channel_with_no_session_behind_it_says_so() -> None:
    transport = LoopbackTransport()

    assert transport.search(b"{}") == {
        "ok": False,
        "error": "this viewer has no session to search the cavities of",
    }


@pytest.mark.heavy
def test_the_widget_answers_when_the_kernel_next_reads_its_traits(framework) -> None:
    """The notebook route, which is the only one a VS Code frame can take.

    The answer carries the id it was asked under, and that is not a detail: the
    page recognises its own answer by nothing else, so a search answered without
    one is a press that finds the cavities here and never draws them there. The
    widget is built rather than asked for, because ``WidgetTransport`` makes one
    only where a live kernel is, and there is none under pytest.

    The answer is waited for rather than read straight back, because this is the
    one question the panel asks that is not answered on the thread the request
    arrived on. A search that held that thread would hold every other message
    and every cell in the session for as long as it ran.
    """
    pytest.importorskip("anywidget")
    from cavitas.studio.transport import WidgetTransport, build_widget

    viewer = View(framework, cavities=())
    transport = WidgetTransport(viewer.page_html(), "")
    transport.widget = build_widget(viewer.page_html(), "")
    transport.bind_search(viewer.search_request)

    transport.widget.search_request = {"id": "search-6"}

    deadline = time.monotonic() + 60
    while not transport.widget.search_result and time.monotonic() < deadline:
        time.sleep(0.01)

    assert transport.widget.search_result["id"] == "search-6"
    assert transport.widget.search_result["ok"]
    assert len(transport.widget.search_result["document"]["cavities"]) == 8


@pytest.mark.heavy
def test_a_search_does_not_hold_the_thread_the_request_arrived_on(framework) -> None:
    """What the notebook gets back for answering this one question off-thread.

    An observer runs on the thread that delivers comm messages, which is the
    thread that runs cells. Twenty frames asking as a page loads used to mean
    the session stopped answering anything at all until the twentieth search
    finished. The observer now returns while the search is still running, so the
    kernel is free the moment the request lands.
    """
    pytest.importorskip("anywidget")
    from cavitas.studio.transport import WidgetTransport, build_widget

    viewer = View(framework, cavities=())
    transport = WidgetTransport(viewer.page_html(), "")
    transport.widget = build_widget(viewer.page_html(), "")

    searching = threading.Event()
    finish = threading.Event()

    def slow(request):
        searching.set()
        finish.wait(timeout=30)
        return viewer.search_request(request)

    transport.bind_search(slow)

    transport.widget.search_request = {"id": "off-thread"}
    try:
        # The observer has already returned even though the search has not, so
        # this assertion runs on a thread a synchronous handler would still hold.
        assert searching.wait(timeout=30)
        assert transport.widget.search_result == {}
    finally:
        finish.set()

    deadline = time.monotonic() + 60
    while not transport.widget.search_result and time.monotonic() < deadline:
        time.sleep(0.01)

    assert transport.widget.search_result["id"] == "off-thread"
    assert transport.widget.search_result["ok"]


@pytest.mark.heavy
def test_a_handler_that_raises_still_answers_the_page(framework) -> None:
    """The panel is waiting on a trait, so silence is a two-minute stall.

    Nothing the handlers do is expected to raise -- each reports its own
    failures in the answer -- but a handler answering off-thread has nowhere to
    raise *to*, and an unanswered press looks to somebody at the panel exactly
    like a press that never registered.
    """
    pytest.importorskip("anywidget")
    from cavitas.studio.transport import WidgetTransport, build_widget

    viewer = View(framework, cavities=())
    transport = WidgetTransport(viewer.page_html(), "")
    transport.widget = build_widget(viewer.page_html(), "")

    def broken(_request):
        raise RuntimeError("no backend here")

    transport.bind_search(broken)

    transport.widget.search_request = {"id": "raises"}

    deadline = time.monotonic() + 60
    while not transport.widget.search_result and time.monotonic() < deadline:
        time.sleep(0.01)

    assert transport.widget.search_result["id"] == "raises"
    assert transport.widget.search_result["ok"] is False
    assert "no backend here" in transport.widget.search_result["error"]


@pytest.mark.heavy
def test_a_file_read_without_a_search_is_not_searched_by_the_viewer(tmp_path) -> None:
    """``cavities=False`` asked for a file only to be looked at, and means it."""
    from cavitas import load_structure

    read = load_structure(REFERENCE, cavities=False)

    assert read.analysis is None
    assert View(read).document["cavities"] == []


# ----------------------------------------- several searches asked for at once


@pytest.mark.heavy
def test_two_windows_searching_at_once_take_turns_rather_than_the_machine(framework, monkeypatch) -> None:
    """The panel stops one page pressing twice; it cannot stop two pages.

    A served viewer answers `/search` on a thread per request, so a second
    window, a second tab, or a second person through the same forward starts a
    second search while the first is still running. What bounds that is the
    process's own queue, and this is what it is for: both searches are answered,
    and only one of them is doing geometry at a time.
    """
    monkeypatch.setattr(queries, "_queue", queries.SearchQueue(running=1, waiting=4))
    viewer = View(framework, cavities=())
    answers: list[dict] = []
    highest = 0

    def press() -> None:
        nonlocal highest
        answer = viewer.search_request({"id": f"at-once-{len(answers)}"})
        highest = max(highest, queries.searches().running)
        answers.append(answer)

    pressers = [threading.Thread(target=press) for _ in range(3)]
    for presser in pressers:
        presser.start()
    for presser in pressers:
        presser.join(timeout=180)

    assert len(answers) == 3
    assert all(answer["ok"] for answer in answers)
    assert all(len(answer["document"]["cavities"]) == 8 for answer in answers)
    assert highest <= 1
    assert queries.searches().running == 0


@pytest.mark.heavy
def test_a_page_asking_past_the_end_of_the_line_is_told_so_in_a_sentence(framework, monkeypatch) -> None:
    """Not a traceback and not a timeout: the words the panel puts on screen.

    A refusal the page can show is the only thing that tells somebody the
    session is already doing as much as it is willing to. Queuing instead would
    be accepted, then abandoned by the browser two minutes later, and still cost
    a core when its turn came.
    """
    monkeypatch.setattr(queries, "_queue", queries.SearchQueue(running=1, waiting=0))
    viewer = View(framework, cavities=())
    held = threading.Event()
    release = threading.Event()

    def hold() -> None:
        with queries.searches().slot():
            held.set()
            release.wait(timeout=30)

    holder = threading.Thread(target=hold)
    holder.start()
    try:
        assert held.wait(timeout=10)
        answer = viewer.search_request({"id": "too-many"})
    finally:
        release.set()
        holder.join(timeout=30)

    assert answer["ok"] is False
    assert "cavity searches" in answer["error"]
    # The sentence itself, not the name of the exception carrying it.
    assert not answer["error"].startswith("Busy")


@pytest.mark.heavy
def test_twenty_viewers_of_one_framework_cost_one_search(framework, monkeypatch) -> None:
    """The notebook case this table exists for.

    A page of cells about one structure is the ordinary way this viewer is
    used, and every cell used to pay the whole search. Twenty of them now pay
    it once: the first searches and the rest are handed the answer, which is
    immutable, so there is one of it and they all hold it.
    """
    from cavitas.cavity import analysis

    runs = 0
    real = analysis.analyze_cavities

    def counted(*arguments, **keywords):
        nonlocal runs
        runs += 1
        return real(*arguments, **keywords)

    monkeypatch.setattr(analysis, "analyze_cavities", counted)

    viewers = [View(framework, cavities=()) for _ in range(20)]
    answers = [viewer.search_request({"id": f"cell-{number}"}) for number, viewer in enumerate(viewers)]

    assert runs == 1
    assert all(answer["ok"] for answer in answers)
    assert all(len(answer["document"]["cavities"]) == 8 for answer in answers)
    # Every viewer keeps the answer, not just the one that paid for it: an
    # export reads the cavity each marker names out of the viewer's own
    # document, so a viewer holding somebody else's answer by reference is the
    # point rather than a shortcut.
    assert all(len(viewer.cavities) == 8 for viewer in viewers)


@pytest.mark.heavy
def test_a_search_asked_for_at_once_by_many_is_run_once(framework, monkeypatch) -> None:
    """Twenty frames opening together, which is what a notebook actually does.

    The cells are drawn as the page loads, so the requests arrive together
    rather than one after another, and a table consulted only after a search
    finished would let all twenty start. Callers behind the first wait for its
    answer -- not for a slot, which is what would have made this a queue of
    twenty identical searches four at a time.
    """
    from cavitas.cavity import analysis

    runs = 0
    guard = threading.Lock()
    real = analysis.analyze_cavities

    def counted(*arguments, **keywords):
        nonlocal runs
        with guard:
            runs += 1
        return real(*arguments, **keywords)

    monkeypatch.setattr(analysis, "analyze_cavities", counted)

    viewers = [View(framework, cavities=()) for _ in range(20)]
    answers: list[dict] = []
    collect = threading.Lock()

    def press(viewer, number: int) -> None:
        answer = viewer.search_request({"id": f"at-once-{number}"})
        with collect:
            answers.append(answer)

    pressers = [
        threading.Thread(target=press, args=(viewer, number))
        for number, viewer in enumerate(viewers)
    ]
    for presser in pressers:
        presser.start()
    for presser in pressers:
        presser.join(timeout=180)

    assert runs == 1
    assert len(answers) == 20
    assert all(answer["ok"] for answer in answers)
    assert all(len(answer["document"]["cavities"]) == 8 for answer in answers)


@pytest.mark.heavy
def test_a_failed_search_is_not_filed_and_is_not_inherited(framework, monkeypatch) -> None:
    """A failure is this caller's, and the next caller asks again.

    Filing it would make one bad moment permanent for the rest of the session,
    and handing it to whoever was waiting would report a failure they did not
    have. So nothing is stored, and the waiter takes its own turn.
    """
    from cavitas.cavity import analysis

    real = analysis.analyze_cavities

    def refuse(*_arguments, **_keywords):
        raise RuntimeError("the backend fell over")

    monkeypatch.setattr(analysis, "analyze_cavities", refuse)
    viewer = View(framework, cavities=())
    failed = viewer.search_request({"id": "fails"})

    assert failed["ok"] is False
    assert "the backend fell over" in failed["error"]

    monkeypatch.setattr(analysis, "analyze_cavities", real)
    recovered = viewer.search_request({"id": "recovers"})

    assert recovered["ok"] is True
    assert len(recovered["document"]["cavities"]) == 8


@pytest.mark.heavy
def test_a_searched_viewer_reloads_carrying_its_cavities(framework) -> None:
    """What a redisplay puts back into the frame.

    A redisplay reloads the iframe from the page the widget holds, and that page
    was built when the widget was made. A viewer that searched afterwards used
    to reload into a scene with no markers and ask for them again -- once per
    viewer, every time any picture on the page changed. The page follows the
    document now.
    """
    viewer = View(framework, cavities=())

    assert viewer.document["cavities"] == []
    assert '"cavities": []' in viewer.page_html() or '"cavities":[]' in viewer.page_html()

    viewer.search_request({"id": "then-reload"})
    built = viewer.page_html()

    assert len(viewer.document["cavities"]) == 8
    for label in ("A1", "B6"):
        assert label in built


@pytest.mark.heavy
def test_a_notebook_of_different_structures_is_not_refused(framework) -> None:
    """Twenty-four panels, twenty-four structures, all of them answered.

    The line used to hold four per running slot, which came to twenty, so a
    notebook of twenty-four cells had four of its panels told the session was
    too busy rather than shown their cavities. Nothing here is cached: every
    structure is a different cell, which is the case a cache cannot help with
    and the line has to.
    """
    from concurrent.futures import ThreadPoolExecutor

    def nudged(step: int):
        structure = framework.copy()
        structure.scale_lattice(structure.volume * (1 + step * 1e-4))
        return structure

    viewers = [View(nudged(step), cavities=()) for step in range(24)]
    with ThreadPoolExecutor(max_workers=24) as pool:
        answers = list(
            pool.map(lambda pair: pair[1].search_request({"id": f"panel-{pair[0]}"}), enumerate(viewers))
        )

    assert [answer["ok"] for answer in answers] == [True] * 24
    assert all(len(answer["document"]["cavities"]) == 8 for answer in answers)


@pytest.mark.heavy
def test_a_scene_searching_itself_says_so_and_a_press_does_not(framework, monkeypatch) -> None:
    """Which of the two a request is, as the request itself carries it.

    The page marks a scene that searched itself on opening; anything that does
    not say is a press, because every other caller has somebody waiting on it.
    The session holds slots back for the second kind. See `cavitas.queries`.
    """
    seen: list[bool] = []
    real = web.search_cavities

    def noting(*arguments, pressed: bool = True, **keywords):
        seen.append(pressed)
        return real(*arguments, pressed=pressed, **keywords)

    monkeypatch.setattr(web, "search_cavities", noting)
    viewer = View(framework, cavities=())

    viewer.search_request({"id": "by-hand"})
    viewer.search_request({"id": "on-open", "opening": True})

    assert seen == [True, False]


@pytest.mark.heavy
def test_a_packed_band_is_searched_as_the_one_scene_it_is(framework) -> None:
    """A press of Find on a band answers, rather than refusing by index.

    The members of a band correspond, so they ride as frames of one scene and
    none of them stands behind an index. The page used to send the cursor
    anyway and got "this viewer is not showing a set of structures" back for
    every band there is; the cavity menu it was asking for is the scene's, and
    the frames it was drawing have to survive the answer.
    """
    nudged = framework.copy()
    nudged.translate_sites(range(len(nudged)), [0.0, 0.0, 0.01])
    selection = Selection(
        items=(
            SelectionItem("00", framework, {"image": 0}),
            SelectionItem("01", nudged, {"image": 1}),
        ),
        query="a band",
        value="image",
    )
    viewer = _build_selection(selection, query=selection.query)
    assert viewer.selection["packed"] is True

    answer = viewer.search_request({"id": "packed-band", "index": 1})

    assert answer["ok"], answer.get("error")
    assert len(answer["document"]["cavities"]) == 8
    assert answer["document"]["frames"]["count"] == 2


@pytest.mark.heavy
def test_the_two_reasons_there_is_no_member_are_told_apart(framework) -> None:
    """A set with no member documents is not the same as no set at all.

    Both used to answer "this viewer is not showing a set of structures", which
    is true of the first and plainly false of the second -- a band is a set, and
    it is on screen. The sentence a page shows somebody has to name the absence
    it actually met.
    """
    alone = View(framework)
    band = _build_selection(
        Selection(
            items=(
                SelectionItem("00", framework, {"image": 0}),
                SelectionItem("01", framework.copy(), {"image": 1}),
            ),
            query="a band",
        ),
        query="a band",
    )

    assert alone.search_request({"id": "no-set", "index": 0})["error"] == (
        "ValueError: this viewer is not showing a set of structures"
    )
    assert band.packed is True
    assert "rides as frames of one scene" in band.item_request({"index": 1})["error"]
