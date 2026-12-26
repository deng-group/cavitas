"""Getting the structure on screen back into the session that opened it.

The transport is an interface with two implementations and a selection rule, so
what is checked here is the rule and the shape rather than a live browser: that
the accessors never learn which channel carried the answer, that the structure
they return is the one ``insert_guest`` produces for the pose the panel reports,
and that a viewer with no channel at all says so instead of quietly handing back
a structure with the user's adjustments missing.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from pymatgen.core import Structure

import cavitas
from cavitas import analyze_cavities, insert_guest, View
from cavitas.studio import posed_structure
from cavitas.studio.transport import (
    PANEL_STATE_VERSION,
    LoopbackTransport,
    PanelTransport,
    select_transport,
)

DATA = Path(__file__).resolve().parent / "data"


class FakeTransport:
    """A channel that is simply handed the state, standing in for a browser."""

    def __init__(self, name: str, state: dict | None, available: bool = True) -> None:
        self.name = name
        self._state = state
        self._available = available
        self.messages: list[dict] = []
        self.exporter = None

    def available(self) -> bool:
        return self._available

    def send(self, message):
        self.messages.append(dict(message))

    def receive(self):
        return self._state

    def bind_export(self, handler):
        self.exporter = handler

    def bind_browse(self, handler):
        self.browser = handler

    def bind_item(self, handler):
        self.member = handler

    def bind_search(self, handler):
        self.searcher = handler

    def bind_agent(self, handler):
        self.agent = handler

    def bind_compute(self, handler):
        self.computer = handler

    def bind_device(self, handler):
        self.device = handler


@pytest.fixture(scope="module")
def placed():
    framework = Structure.from_file(DATA / "Al_0co2_empty.cif")
    analysis = analyze_cavities(
        framework, guest="CO2", top_k=None, backend="native", check_hydrogens=False
    )
    result = insert_guest(framework, "CO2", cavity="A1", cavity_analysis=analysis)
    return framework, analysis, result


def _state(poses: dict) -> dict:
    return {"version": PANEL_STATE_VERSION, "poses": poses, "title": "", "fileName": "scene"}


def test_both_implementations_satisfy_the_protocol():
    """The accessors talk to an interface, so both sides have to be one."""
    assert isinstance(LoopbackTransport(), PanelTransport)
    assert isinstance(FakeTransport("widget", None), PanelTransport)


def test_the_widget_is_preferred_and_the_loopback_is_the_fallback():
    """A notebook must never silently land on the channel that needs a second port."""
    widget = FakeTransport("widget", _state({}))
    loopback = FakeTransport("loopback", _state({}))

    assert select_transport([loopback, widget]) is widget
    assert select_transport([loopback]) is loopback

    widget._available = False
    assert select_transport([loopback, widget]) is loopback


@pytest.mark.heavy
def test_a_viewer_with_no_channel_names_both_routes(placed):
    """Failing loudly beats returning a structure missing the user's edits."""
    _framework, _analysis, result = placed
    viewer = View(result)

    with pytest.raises(RuntimeError) as failure:
        viewer.to_pymatgen()
    assert "anywidget" in str(failure.value)
    assert "serve" in str(failure.value)


@pytest.mark.heavy
def test_a_channel_that_has_heard_nothing_is_not_an_empty_structure(placed):
    """Silence is not a report, and must not be read as "nothing was moved"."""
    _framework, _analysis, result = placed
    viewer = View(result)
    viewer.transports.append(FakeTransport("widget", None))

    with pytest.raises(RuntimeError, match="has not reported"):
        viewer.to_pymatgen()


@pytest.mark.heavy
def test_the_structure_returned_is_the_one_insert_guest_produces(placed):
    """The acceptance: adjust the angles, ask Python, get that adjusted structure."""
    framework, analysis, result = placed
    angles = tuple(value + delta for value, delta in zip(result.angles, (3.0, -2.0, 1.0)))
    viewer = View(result)
    viewer.transports.append(
        FakeTransport("widget", _state({"A1": {"angles": list(angles), "shift": list(result.shift)}}))
    )

    returned = viewer.to_pymatgen()
    direct = insert_guest(
        framework, "CO2", cavity="A1", cavity_analysis=analysis, angles=angles, shift=result.shift
    )

    assert direct.structure is not None
    assert [str(site.specie) for site in returned] == [str(site.specie) for site in direct.structure]
    assert np.allclose(
        np.mod(returned.frac_coords, 1.0), np.mod(direct.structure.frac_coords, 1.0), atol=1e-9
    )


@pytest.mark.heavy
def test_the_pose_a_search_reported_returns_the_guest_to_where_it_left_it(placed):
    """Zero adjustment is not a special case; it is the same arithmetic run once."""
    _framework, _analysis, result = placed
    viewer = View(result)
    poses = {"A1": {"angles": list(result.angles), "shift": list(result.shift)}}

    returned = posed_structure(viewer.document, poses, viewer.structure)

    assert np.allclose(returned.frac_coords, result.structure.frac_coords, atol=1e-9)


@pytest.mark.heavy
def test_an_ase_atoms_carries_the_same_cell_and_positions(placed):
    """The other library a downstream calculation may want, from the same state."""
    _framework, _analysis, result = placed
    viewer = View(result)
    viewer.transports.append(
        FakeTransport("widget", _state({"A1": {"angles": list(result.angles), "shift": list(result.shift)}}))
    )

    atoms = viewer.to_ase()

    assert len(atoms) == len(result.structure)
    assert np.allclose(atoms.get_cell()[:], result.structure.lattice.matrix, atol=1e-9)


@pytest.mark.heavy
def test_the_document_is_enough_when_no_structure_was_kept(placed):
    """A viewer built from a document alone still answers, with element symbols."""
    _framework, _analysis, result = placed
    viewer = View(result)
    poses = {"A1": {"angles": list(result.angles), "shift": list(result.shift)}}

    rebuilt = posed_structure(viewer.document, poses, None)

    assert len(rebuilt) == len(result.structure)
    assert np.allclose(
        np.mod(rebuilt.frac_coords, 1.0), np.mod(result.structure.frac_coords, 1.0), atol=1e-9
    )


def test_the_loopback_takes_a_posted_state_and_refuses_a_malformed_one():
    """A page may post anything; only a report of the right shape is a report."""
    transport = LoopbackTransport()
    assert not transport.available()
    transport.bind()

    transport.record(b"not json at all")
    assert transport.receive() is None

    transport.record(json.dumps({"version": 999, "poses": {}}).encode("utf-8"))
    assert transport.receive() is None

    transport.record(json.dumps(_state({"A1": {"angles": [1, 2, 3], "shift": [0, 0, 0]}})).encode("utf-8"))
    assert transport.receive()["poses"]["A1"]["angles"] == [1, 2, 3]


def test_asking_for_a_fresh_report_is_a_counter_the_page_can_poll():
    """`send` has to mean something on both channels or the interface is a fiction."""
    transport = LoopbackTransport()
    transport.bind()
    before = transport.pulls()

    transport.send({"kind": "pull"})

    assert transport.pulls() == before + 1


def test_a_settings_patch_rides_the_poll_with_its_number():
    """`View.move_box` reaches a served page on the poll it already makes."""
    transport = LoopbackTransport()
    transport.bind()
    assert "settings" not in transport.poll()

    transport.send({"kind": "settings", "patch": {"window": {"origin": [0.1, 0, 0]}}})
    transport.send({"kind": "settings", "patch": {"window": {"origin": [0.2, 0, 0]}}, "anchor": None})

    assert transport.poll() == {"pull": 0, "settings": {"n": 2, "patch": {"window": {"origin": [0.2, 0, 0]}}, "anchor": None}}


@pytest.mark.heavy
def test_move_box_reaches_the_widget_and_box_reads_back(placed):
    """The box moved from Python is what the page is told; the box the page reports is what Python reads."""
    pytest.importorskip("anywidget")
    from cavitas.studio.transport import WidgetTransport, build_widget

    _framework, _analysis, result = placed
    viewer = View(result)
    widget = build_widget(viewer.page_html(), viewer._frame_style())
    transport = WidgetTransport.__new__(WidgetTransport)
    transport.widget = widget
    viewer.transports.append(transport)

    window = viewer.move_box((0.1, 0.2, 0.3), offset=(0.05, 0, 0))

    told = json.loads(widget.settings_in)
    assert told == {"n": 1, "patch": {"window": viewer.document["style"]["window"]}, "anchor": None}
    assert window == {**viewer.document["style"]["window"], "corner": pytest.approx([0.15, 0.2, 0.3])}
    reported = {"origin": [0.1, 0.2, 0.3], "offset": [0.25, 0.0, 0.0], "tolerance": 1.0}
    widget.state = {**_state({}), "window": reported}
    assert viewer.box == {**reported, "corner": pytest.approx([0.35, 0.2, 0.3])}

    # A change to the tolerance alone keeps the box where the page holds it,
    # the hand's drag included, not where Python last put it.
    viewer.move_box(tolerance=0.5)
    told = json.loads(widget.settings_in)["patch"]["window"]
    assert told["offset"] == [0.25, 0.0, 0.0] and told["origin"] == [0.1, 0.2, 0.3] and told["tolerance"] == 0.5


@pytest.mark.heavy
def test_the_served_page_carries_the_address_it_answers_on(placed):
    """A page with nowhere to report to would report nowhere, silently."""
    _framework, _analysis, result = placed
    viewer = View(result)

    # The application reads the name whatever happens; what a served page adds is
    # the one line that sets it, so that is what is looked for.
    assert 'window.__CAVITAS_RETURN__="state"' in viewer.page_html(return_url="state")
    assert 'window.__CAVITAS_RETURN__=' not in viewer.page_html()


@pytest.mark.heavy
def test_a_served_viewer_answers_on_the_port_it_was_fetched_from(placed):
    """The loopback route end to end, with a real request standing in for a page."""
    import urllib.request

    framework, analysis, result = placed
    angles = tuple(value + 5.0 for value in result.angles)
    viewer = View(result)
    handle = viewer.serve()
    try:
        page = urllib.request.urlopen(handle.url).read().decode("utf-8")
        assert 'window.__CAVITAS_RETURN__="state"' in page
        assert json.loads(urllib.request.urlopen(handle.url + "pull").read())["pull"] == 0

        body = json.dumps(
            _state({"A1": {"angles": list(angles), "shift": list(result.shift)}})
        ).encode("utf-8")
        posted = urllib.request.Request(
            handle.url + "state", data=body, headers={"Content-Type": "application/json"}
        )
        assert urllib.request.urlopen(posted).status == 204

        returned = viewer.to_pymatgen()
    finally:
        handle.stop()

    direct = insert_guest(
        framework, "CO2", cavity="A1", cavity_analysis=analysis, angles=angles, shift=result.shift
    )
    assert np.allclose(
        np.mod(returned.frac_coords, 1.0), np.mod(direct.structure.frac_coords, 1.0), atol=1e-9
    )


@pytest.mark.heavy
def test_the_widget_carries_the_page_and_relays_what_the_page_says(placed):
    """The notebook route, built for real.

    A class body is not a closure over the function around it, so a trait filled
    from an argument of the same name raises before the widget exists. That is
    exactly the kind of failure nobody sees until a notebook user installs the
    extra, which is why the widget is constructed here rather than mocked.
    """
    anywidget = pytest.importorskip("anywidget")
    assert anywidget

    from cavitas.studio.transport import WidgetTransport, build_widget

    framework, analysis, result = placed
    viewer = View(result)
    widget = build_widget(viewer.page_html(), viewer._frame_style())

    assert set(widget.trait_names()) >= {"page", "frame_style", "state", "pull", "settings_in"}
    assert widget.page == viewer.page_html()
    assert widget.frame_style == viewer._frame_style()
    assert "save_changes" in widget._esm
    assert 'local-network-access' in widget._esm

    transport = WidgetTransport.__new__(WidgetTransport)
    transport.widget = widget
    assert transport.available()
    assert transport.receive() is None

    transport.send({"kind": "pull"})
    assert widget.pull == 1

    angles = tuple(value + 5.0 for value in result.angles)
    widget.state = _state({"A1": {"angles": list(angles), "shift": list(result.shift)}})
    viewer.transports.append(transport)
    assert select_transport(viewer.transports) is transport

    direct = insert_guest(
        framework, "CO2", cavity="A1", cavity_analysis=analysis, angles=angles, shift=result.shift
    )
    assert np.allclose(
        np.mod(viewer.to_pymatgen().frac_coords, 1.0),
        np.mod(direct.structure.frac_coords, 1.0),
        atol=1e-9,
    )


@pytest.mark.heavy
def test_the_widget_stamps_the_id_on_every_answer_it_carries(placed):
    """The rule the page recognises an answer by, checked where it is kept.

    A page waiting on the kernel takes an answer as its own by the id it asked
    under and by nothing else, so an answer handed up without one is dropped
    inside the frame and the press looks like a session that never replied. The
    loopback route stamps it on the way back and this one stamps it on the way
    out, which is why it is checked here rather than in each of the four
    handlers: a handler is free to answer with what it knows and nothing more.
    """
    pytest.importorskip("anywidget")

    from cavitas.studio.transport import WidgetTransport, build_widget

    _, _, result = placed
    viewer = View(result)
    transport = WidgetTransport.__new__(WidgetTransport)
    transport.widget = build_widget(viewer.page_html(), viewer._frame_style())
    transport.bind_item(lambda request: {"ok": True, "index": request["index"]})

    transport.widget.item_request = {"id": "item-1", "index": 3}

    assert transport.widget.item_result == {"id": "item-1", "ok": True, "index": 3}


@pytest.mark.heavy
def test_every_half_of_the_storage_bridge_names_the_same_key(placed):
    """The viewer's memory crosses three files, and one name has to reach all of them.

    The page cannot read its own storage — it is sandboxed without
    ``allow-same-origin`` — so the record is kept on the notebook's origin and
    handed over. A key that drifted between the two halves would not fail: the
    page would simply be told there is nothing remembered, on every reload, for
    ever. So the name is checked where each half of the conversation is written,
    including inside the built bundle.
    """
    from cavitas.studio.transport import STATE_KEY, storage_bridge
    from cavitas.studio.web import bundle_html

    framework, analysis, result = placed
    viewer = View(result)

    bridge = storage_bridge()
    assert STATE_KEY in bridge
    assert "__CAVITAS_STATE_KEY__" not in bridge
    # Both directions: the parent hands the record over, and takes it back.
    assert '"memory"' in bridge and '"recall"' in bridge and '"storage"' in bridge

    assert STATE_KEY in bundle_html()

    # The plain frame carries the bridge beside it, and is written in full first
    # so a page that strips the script still shows the scene.
    output = viewer._repr_html_()
    assert 'sandbox="allow-scripts' in output
    # The key is inside the frame as well, escaped into the bundle it carries,
    # so it is the script tag rather than the name that has to come afterwards.
    assert output.index("</iframe>") < output.index("<script>") < output.index("</script>")


@pytest.mark.heavy
def test_a_record_written_in_another_browser_tab_reaches_this_one(placed):
    """"Device-wide" has to mean the device and not the page.

    ``localStorage`` belongs to the origin, so a viewer in a second JupyterLab
    tab writes into the same record this one reads -- and the only way this page
    hears about it is the browser's own ``storage`` event, which is raised in
    every document on the origin except the one that wrote. The relay walks this
    document's frames and can see no further, so without the listener two tabs
    of one notebook are two devices that happen to share a disk.

    It is installed once per document rather than once per viewer, because a
    notebook holds one viewer per cell: twenty widgets each adding a listener
    would hand every arriving record on twenty times.
    """
    pytest.importorskip("anywidget")

    from cavitas.studio.transport import _WIDGET_JS, storage_bridge

    for half in (storage_bridge(), _WIDGET_JS):
        assert 'addEventListener("storage"' in half
        assert "window.__cavitasTabs" in half
        assert "__cavitasRelay(event.key, event.newValue, null)" in half


@pytest.mark.heavy
def test_the_frame_is_told_which_press_the_kernel_is_answering(placed):
    """Two presses racing must not settle on each other's reply.

    The page holding the frame counts the presses and Python stamps every reply
    with the one it answers, so the number is on the wire in both directions.
    What was missing was saying it back to the frame, which had a single global
    slot and took whichever reply arrived first -- so a press that failed could
    be reported as the address another press had opened.
    """
    pytest.importorskip("anywidget")

    from cavitas.studio.transport import _WIDGET_JS

    assert 'kind: "accepted", request: press' in _WIDGET_JS
    assert 'model.set("link_request", press)' in _WIDGET_JS

    frame = Path(cavitas.__file__).parents[1].joinpath("web", "src", "link", "host.ts")
    if frame.exists():
        source = frame.read_text(encoding="utf-8")
        assert "data.request !== mine" in source, (
            "web/src/link/host.ts no longer ignores a reply to somebody else's press"
        )


@pytest.mark.heavy
def test_a_batch_from_a_link_that_is_gone_is_not_published_into_the_one_that_is(placed):
    """A relayed batch names its session, and both ends check it.

    The frame cannot reach the session's port, so Python carries both directions
    for it over the kernel's socket. That makes the widget a pipe with no idea
    what is in it, and the session name is what lets each end refuse a reading
    left over from a link that has been replaced -- the same rule the window's
    own channel already applies to what arrives over the port.
    """
    pytest.importorskip("anywidget")

    from cavitas.studio.transport import _WIDGET_JS

    assert "session: data.session" in _WIDGET_JS
    assert "session: payload.session" in _WIDGET_JS

    framework, analysis, result = placed
    viewer = View(result)

    class Link:
        session = "the-one-being-served"
        published: list[Any] = []

        def publish_from(self, peer, messages):
            type(self).published.append((peer, messages))

    viewer._link = Link()
    viewer._relay_from_notebook([{"kind": "ready"}], "a-link-that-is-gone")
    assert Link.published == [], "a batch from a replaced link was published anyway"

    viewer._relay_from_notebook([{"kind": "ready"}], "the-one-being-served")
    assert len(Link.published) == 1
    # A batch with no session at all is taken: it comes from a page older than
    # this build, which has only ever had one link to send it from.
    viewer._relay_from_notebook([{"kind": "ready"}])
    assert len(Link.published) == 2


@pytest.mark.heavy
def test_the_widget_hands_the_record_over_rather_than_answering_for_it(placed):
    """The widget builds its own frame, so it can inject instead of being asked."""
    pytest.importorskip("anywidget")

    from cavitas.studio.transport import STATE_KEY, build_widget

    framework, analysis, result = placed
    viewer = View(result)
    widget = build_widget(viewer.page_html(), viewer._frame_style())

    assert STATE_KEY in widget._esm
    assert "__CAVITAS_STATE_KEY__" not in widget._esm
    assert "window.__CAVITAS_STATE__=" in widget._esm
    assert "allow-popups-to-escape-sandbox" in widget._esm


@pytest.mark.heavy
def test_the_panel_structure_is_written_by_ase_beside_the_interpreter(placed, tmp_path):
    """The other way out: a file where the calculation is, not where the browser is."""
    _framework, _analysis, result = placed
    viewer = View(result)
    viewer.transports.append(
        FakeTransport("widget", _state({"A1": {"angles": list(result.angles), "shift": list(result.shift)}}))
    )

    from ase.io import read

    path = viewer.save_structure(tmp_path / "panel")

    assert path == (tmp_path / "panel.cif").resolve()
    assert read(path).get_chemical_symbols() == viewer.to_ase().get_chemical_symbols()


def test_the_ssh_line_is_named_the_same_in_every_half_of_the_conversation():
    """The forward advice crosses four files, and one name has to reach all of them.

    Python decides there is a tunnel to describe, the widget's front end draws
    it, and the panel inside the frame changes what it says because of it. A key
    that drifted between them would not fail: the address would simply be opened
    with no explanation of why the window is blank, which is the state this whole
    reply exists to end.
    """
    from pathlib import Path

    from cavitas.studio.transport import _WIDGET_JS

    # The front end draws it only when the reply carries one, so a viewer on the
    # user's own machine is not told to forward a port to itself.
    assert "reply.tunnel" in _WIDGET_JS
    assert "advice.style.display" in _WIDGET_JS
    assert "command.textContent = reply.tunnel" in _WIDGET_JS
    # And the link is not followed when the editor has already opened it, which
    # would be a second window at an address that was never forwarded.
    assert "if (!reply.delivered) link.click();" in _WIDGET_JS

    from cavitas.studio import web as web_module

    package = Path(web_module.__file__).resolve().parent
    assert 'reply["tunnel"] = tunnel_command(' in (package / "page.py").read_text(encoding="utf-8")

    # The TypeScript half only exists in a checkout, not in an installed wheel.
    sources = package.parents[1] / "web" / "src" / "link"
    if sources.is_dir():
        for name in ("host.ts", "open.ts"):
            assert "tunnel" in (sources / name).read_text(encoding="utf-8"), name
