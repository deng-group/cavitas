"""The link session: what it serves, who hears what, and how fast Python speaks."""

from __future__ import annotations

import json
import queue
import threading
import time
import urllib.error
import urllib.request

import pytest

from cavitas.studio.session import (
    BACKLOG,
    DEFAULT_LINK_PORT,
    LINK_PORT_BAND,
    LINKED_PEER,
    SOURCE_PEER,
    TOKEN_DIGITS,
    coalesce,
    is_token,
    link_ports,
    linked_page,
    relay,
    rehome_hub,
    serve_link,
    session_token,
)


@pytest.fixture
def link():
    server = serve_link(lambda: "<html><head></head><body>scene</body></html>", session="s1")
    yield server
    server.stop()


def _drain(stream: queue.Queue, count: int, timeout: float = 2.0) -> list:
    taken = []
    deadline = time.monotonic() + timeout
    while len(taken) < count and time.monotonic() < deadline:
        try:
            taken.append(stream.get(timeout=deadline - time.monotonic()))
        except (queue.Empty, ValueError):
            break
    return taken


# ------------------------------------------------------------- coalescing ----


def test_a_camera_in_motion_is_reduced_to_where_it_ended_up():
    readings = [{"kind": "camera", "n": index} for index in range(5)]
    assert coalesce(readings) == [{"kind": "camera", "n": 4}]


def test_arriving_and_leaving_are_events_and_all_of_them_are_kept():
    readings = [{"kind": "ready"}, {"kind": "camera", "n": 1}, {"kind": "closing"}]
    assert coalesce(readings) == [{"kind": "ready"}, {"kind": "closing"}, {"kind": "camera", "n": 1}]


def test_a_scene_and_a_camera_are_reduced_apart_from_one_another():
    readings = [
        {"kind": "scene", "n": 1},
        {"kind": "camera", "n": 1},
        {"kind": "scene", "n": 2},
    ]
    kept = coalesce(readings)
    assert {reading["kind"]: reading["n"] for reading in kept} == {"scene": 2, "camera": 1}


def test_a_split_pages_views_are_reduced_pane_by_pane():
    readings = [
        {"kind": "view", "pane": 0, "n": 1},
        {"kind": "view", "pane": 1, "n": 1},
        {"kind": "motion", "n": 1},
        {"kind": "view", "pane": 0, "n": 2},
        {"kind": "motion", "n": 2},
        {"kind": "page", "n": 1},
    ]
    kept = coalesce(readings)
    assert sorted((reading["kind"], reading.get("pane"), reading["n"]) for reading in kept) == [
        ("motion", None, 2),
        ("page", None, 1),
        ("view", 0, 2),
        ("view", 1, 1),
    ]


def test_a_reading_that_is_not_a_mapping_is_carried_rather_than_dropped():
    assert coalesce(["odd", {"kind": "camera", "n": 1}]) == ["odd", {"kind": "camera", "n": 1}]


def test_a_panes_own_readings_coalesce_per_pane_and_its_events_are_all_kept():
    scene = lambda pane, n: {"kind": "pane", "pane": pane, "message": {"kind": "scene", "n": n}}
    found = {"kind": "pane", "pane": 0, "message": {"kind": "document", "n": 9}}
    kept = coalesce([scene(0, 1), found, scene(1, 1), scene(0, 2), dict(found), scene(1, 2)])
    assert kept == [found, found, scene(0, 2), scene(1, 2)]


# ------------------------------------------------------------------ peers ----


def test_a_peer_hears_the_other_and_never_its_own_voice(link):
    listener = link.subscribe(LINKED_PEER)
    speaker = link.subscribe(SOURCE_PEER)

    link.publish_from(SOURCE_PEER, [{"kind": "camera", "n": 1}])

    assert _drain(listener, 1) == [{"kind": "camera", "n": 1}]
    assert speaker.empty()


@pytest.mark.heavy
def test_a_peer_that_stopped_collecting_loses_its_oldest_rather_than_the_newest(link):
    listener = link.subscribe(LINKED_PEER)

    link.publish_from(SOURCE_PEER, [{"kind": "camera", "n": index} for index in range(BACKLOG + 20)])

    held = _drain(listener, BACKLOG + 20, timeout=0.5)
    assert len(held) == BACKLOG
    # The peer draws where the camera is, so what survives is the end of the run.
    assert held[-1] == {"kind": "camera", "n": BACKLOG + 19}


def test_a_peer_that_left_stops_being_given_anything(link):
    listener = link.subscribe(LINKED_PEER)
    link.unsubscribe(LINKED_PEER, listener)

    link.publish_from(SOURCE_PEER, [{"kind": "camera", "n": 1}])

    assert listener.empty()


def test_a_published_batch_meant_for_another_session_is_ignored(link):
    listener = link.subscribe(LINKED_PEER)

    link.accept_publish(json.dumps({"session": "not-this-one", "peer": "source", "messages": [1]}).encode())
    link.accept_publish(b"not json at all")

    assert listener.empty()


# ------------------------------------------------------------------ relay ----


def test_the_relay_hands_over_a_quiet_reading_without_waiting_out_the_interval(link):
    handed = queue.Queue()
    relay(link, handed.put, interval=1.0)

    started = time.monotonic()
    link.publish_from(LINKED_PEER, [{"kind": "camera", "n": 1}])
    first = handed.get(timeout=2.0)

    # The interval paces a stream of readings. Charging it to the first one after
    # a quiet moment is what a mirror is felt to lag by.
    assert time.monotonic() - started < 0.5
    assert first == [{"kind": "camera", "n": 1}]


@pytest.mark.heavy
def test_the_relay_gathers_a_stream_of_readings_into_one_batch(link):
    handed = queue.Queue()
    relay(link, handed.put, interval=0.3)

    link.publish_from(LINKED_PEER, [{"kind": "camera", "n": 0}])
    handed.get(timeout=2.0)
    for index in range(1, 20):
        link.publish_from(LINKED_PEER, [{"kind": "camera", "n": index}])
        time.sleep(0.01)

    batch = handed.get(timeout=2.0)
    assert batch == [{"kind": "camera", "n": 19}]


@pytest.mark.heavy
def test_a_notebook_that_has_gone_does_not_stop_the_relay(link):
    handed = queue.Queue()

    def deliver(messages):
        if messages[0].get("n") == 1:
            raise RuntimeError("the notebook has gone")
        handed.put(messages)

    relay(link, deliver, interval=0.05)

    link.publish_from(LINKED_PEER, [{"kind": "camera", "n": 1}])
    time.sleep(0.2)
    link.publish_from(LINKED_PEER, [{"kind": "camera", "n": 2}])

    assert handed.get(timeout=2.0) == [{"kind": "camera", "n": 2}]


# ------------------------------------------------------------------ pages ----


def test_the_served_page_says_which_session_it_is_the_linked_half_of():
    page = linked_page("<html><head></head><body></body></html>", session="s7", state={"camera": 1})
    assert '"session":"s7"' in page
    assert '"base":"/"' in page
    assert '"state":{"camera":1}' in page


def test_a_closing_tag_inside_the_state_cannot_end_the_script_it_is_written_in():
    page = linked_page("<html><head></head></html>", session="s7", state={"title": "</script><b>"})
    assert "</script><b>" not in page.split("__CAVITAS_LINKED__")[1].split(";</script>")[0]


def test_a_page_with_nowhere_to_attach_the_link_is_refused_rather_than_served():
    with pytest.raises(ValueError, match="no <head>"):
        linked_page("<html><body></body></html>", session="s7")


def test_the_same_address_serves_the_page_again_for_a_window_that_reloaded(link):
    first = urllib.request.urlopen(link.url, timeout=10).read()
    second = urllib.request.urlopen(link.url, timeout=10).read()
    assert first == second and b"scene" in first


def test_the_page_is_still_served_while_peers_hold_streams_open(link):
    for _ in range(4):
        link.subscribe(LINKED_PEER)
    assert b"scene" in urllib.request.urlopen(link.url, timeout=10).read()


def test_a_browser_asking_what_it_may_do_is_told_before_it_posts(link):
    request = urllib.request.Request(link.url + "publish", method="OPTIONS")
    with urllib.request.urlopen(request, timeout=10) as reply:
        assert reply.status == 204
        assert reply.headers["Access-Control-Allow-Origin"] == "*"
        # A page on the open web reaching a loopback address is the shape
        # private-network protection stops; this is the answer that permits it.
        assert reply.headers["Access-Control-Allow-Private-Network"] == "true"


@pytest.mark.heavy
def test_every_question_the_panel_waits_on_is_answered_by_the_session():
    asked = {}

    def answering(question):
        def handler(body):
            asked[question] = json.loads(body.decode())
            return {"ok": True, "question": question}

        return handler

    server = serve_link(
        lambda: "<html><head></head></html>",
        session="s8",
        on_export=answering("export"),
        on_browse=answering("browse"),
        on_item=answering("item"),
        on_search=answering("search"),
    )
    try:
        for question in ("export", "browse", "item", "search"):
            request = urllib.request.Request(
                server.url + question,
                data=json.dumps({"id": question}).encode(),
                headers={"Content-Type": "application/json"},
            )
            with urllib.request.urlopen(request, timeout=10) as reply:
                assert json.loads(reply.read()) == {"ok": True, "question": question}
    finally:
        server.stop()

    assert asked == {question: {"id": question} for question in asked}
    assert set(asked) == {"export", "browse", "item", "search"}


def test_a_question_this_session_takes_nothing_for_is_refused_rather_than_served(link):
    # The fallback serves the page at every GET; a question nobody answers must
    # not come back as one, or the window reads a scene as its reply.
    for question in ("export", "browse", "item", "search"):
        request = urllib.request.Request(
            link.url + question, data=b"{}", headers={"Content-Type": "application/json"}
        )
        with pytest.raises(urllib.error.HTTPError) as refused:
            urllib.request.urlopen(request, timeout=10)
        assert refused.value.code == 404


def test_a_reading_posted_over_http_reaches_the_other_peer(link):
    listener = link.subscribe(SOURCE_PEER)
    body = json.dumps(
        {"session": link.session, "peer": LINKED_PEER, "messages": [{"kind": "camera", "n": 9}]}
    ).encode()
    request = urllib.request.Request(
        link.url + "publish", data=body, headers={"Content-Type": "application/json"}
    )
    with urllib.request.urlopen(request, timeout=10) as reply:
        assert reply.status == 204

    assert _drain(listener, 1) == [{"kind": "camera", "n": 9}]


@pytest.mark.heavy
def test_a_stream_carries_what_python_says_into_it(link):
    address = f"{link.url}events?session={link.session}&peer={LINKED_PEER}"
    reader = urllib.request.urlopen(address, timeout=10)
    lines: list[bytes] = []

    def read() -> None:
        for line in reader:
            lines.append(line)
            if line.startswith(b"data: "):
                break

    watcher = threading.Thread(target=read, daemon=True)
    watcher.start()
    time.sleep(0.3)
    link.publish_from(SOURCE_PEER, [{"kind": "camera", "n": 3}])
    watcher.join(timeout=5)
    reader.close()

    assert any(line == b'data: {"kind":"camera","n":3}\n' for line in lines)


def test_a_stream_asking_for_a_session_that_is_not_this_one_is_refused(link):
    with pytest.raises(urllib.error.HTTPError) as refused:
        urllib.request.urlopen(f"{link.url}events?session=other&peer=linked", timeout=10)
    assert refused.value.code == 404



# ----------------------------------------------- one port, many scenes ----


def _page(text: str = "scene"):
    return lambda: f"<html><head></head><body>{text}</body></html>"


def test_a_name_is_cavitas_and_ten_hex_digits_and_a_fresh_one_every_time():
    names = {session_token() for _ in range(64)}

    assert len(names) == 64
    assert all(name.startswith("cavitas-") and len(name) == 8 + TOKEN_DIGITS and is_token(name) for name in names)


def test_only_something_shaped_like_a_name_is_read_as_one():
    assert not is_token("")
    assert not is_token("events")
    # Ten characters, but not ten digits: a path segment of the right length is
    # not a name, or a scene could be reached by guessing a word.
    assert not is_token("abcdefghij")
    assert not is_token("0123456789a")
    # The bare digits are not a name either: the prefix is what marks a link as cavitas's.
    assert not is_token("0123456789")
    assert not is_token("cavitas-0123456789a")
    assert is_token("cavitas-0123456789")


def test_a_session_hands_its_scene_to_the_app_at_its_data_route():
    import json
    import urllib.error
    import urllib.request

    scene = serve_link(_page(), session="s1", data=lambda: {"version": 1, "title": "ALF", "scene": {"sites": []}})
    bare = serve_link(_page(), session="s2")
    try:
        with urllib.request.urlopen(f"{scene.url}data", timeout=10) as answer:
            assert answer.headers["Access-Control-Allow-Origin"] == "*"
            assert json.loads(answer.read()) == {"version": 1, "title": "ALF", "scene": {"sites": []}}
        # A page with no one scene to hand over (a split page) answers none.
        with pytest.raises(urllib.error.HTTPError):
            urllib.request.urlopen(f"{bare.url}data", timeout=10)
    finally:
        scene.stop()
        bare.stop()


def test_the_link_band_is_walked_in_order_and_ends_in_any_free_port():
    ports = link_ports()

    assert ports[0] == DEFAULT_LINK_PORT
    assert ports[:-1] == tuple(range(DEFAULT_LINK_PORT, DEFAULT_LINK_PORT + LINK_PORT_BAND))
    # The trailing zero is what keeps the button working once the band is full.
    assert ports[-1] == 0


@pytest.mark.heavy
def test_every_scene_this_interpreter_serves_shares_one_port():
    """The whole of the fix: six scenes and one number to forward.

    Each viewer used to take a port of its own out of a band of four, so a
    notebook showing five of them had one nobody could reach and a fifth
    notebook had none at all.
    """
    scenes = [serve_link(_page(f"scene {index}"), session=f"s{index}") for index in range(6)]
    try:
        assert {scene.port for scene in scenes} == {DEFAULT_LINK_PORT}
        assert len({scene.token for scene in scenes}) == 6
        for index, scene in enumerate(scenes):
            assert scene.url == f"http://127.0.0.1:{DEFAULT_LINK_PORT}/{scene.token}/"
            assert f"scene {index}".encode() in urllib.request.urlopen(scene.url, timeout=10).read()
    finally:
        for scene in scenes:
            scene.stop()


@pytest.mark.heavy
def test_a_scene_is_served_at_its_own_name_and_never_at_its_neighbour_s():
    first = serve_link(_page("first"), session="s1")
    second = serve_link(_page("second"), session="s2")
    try:
        at_first = urllib.request.urlopen(f"{first.url}", timeout=10).read()
        at_second = urllib.request.urlopen(f"{second.url}", timeout=10).read()
    finally:
        first.stop()
        second.stop()

    assert b"first" in at_first and b"second" not in at_first
    assert b"second" in at_second and b"first" not in at_second


@pytest.mark.heavy
def test_a_window_reloaded_without_the_trailing_slash_still_gets_its_own_scene():
    scene = serve_link(_page("mine"), session="s1")
    try:
        answer = urllib.request.urlopen(scene.url.rstrip("/"), timeout=10).read()
    finally:
        scene.stop()

    assert b"mine" in answer


@pytest.mark.heavy
def test_a_name_nobody_mounted_is_refused_rather_than_shown_a_scene():
    scene = serve_link(_page(), session="s1")
    try:
        with pytest.raises(urllib.error.HTTPError) as refused:
            urllib.request.urlopen(f"http://127.0.0.1:{scene.port}/cavitas-0123456789/", timeout=10)
    finally:
        scene.stop()

    assert refused.value.code == 404


@pytest.mark.heavy
def test_the_root_lists_the_scenes_for_somebody_who_lost_the_digits():
    first = serve_link(_page(), session="s1", title="ZIF-8")
    second = serve_link(_page(), session="s2", title="MOF-5")
    try:
        page = urllib.request.urlopen(f"http://127.0.0.1:{first.port}/", timeout=10).read().decode()
    finally:
        first.stop()
        second.stop()

    assert "ZIF-8" in page and "MOF-5" in page
    assert f'href="/{first.token}/"' in page and f'href="/{second.token}/"' in page


@pytest.mark.heavy
def test_a_scene_that_asks_for_a_name_of_its_own_is_served_under_it():
    """The page is built knowing its address, so the name is settled first."""
    scene = serve_link(_page(), session="s1", token="cavitas-abcdef0123")
    try:
        assert scene.token == "cavitas-abcdef0123"
        assert scene.url.endswith("/cavitas-abcdef0123/")
    finally:
        scene.stop()


@pytest.mark.heavy
def test_two_scenes_may_not_share_one_name():
    held = serve_link(_page(), session="s1", token="cavitas-abcdef0123")
    try:
        with pytest.raises(ValueError, match="cannot share the name"):
            serve_link(_page(), session="s2", token="cavitas-abcdef0123")
    finally:
        held.stop()


@pytest.mark.heavy
def test_the_port_is_given_back_when_the_last_scene_goes_and_not_before():
    first = serve_link(_page(), session="s1")
    second = serve_link(_page(), session="s2")
    port = first.port

    first.stop()
    assert b"scene" in urllib.request.urlopen(second.url, timeout=10).read()

    second.stop()
    with pytest.raises(OSError):
        urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=2)


@pytest.mark.heavy
def test_a_hub_falls_back_to_any_port_once_the_band_is_taken():
    """A fifth interpreter, not a fifth scene: the band counts notebooks now."""
    from cavitas.studio.session import LinkHub

    held = [LinkHub(port=DEFAULT_LINK_PORT + index) for index in range(LINK_PORT_BAND)]
    try:
        scene = serve_link(_page(), session="spare")
        try:
            # Somewhere else entirely rather than a refusal: a window nobody
            # forwarded is still better than a button that does nothing.
            assert scene.port not in range(DEFAULT_LINK_PORT, DEFAULT_LINK_PORT + LINK_PORT_BAND)
        finally:
            scene.stop()
    finally:
        for hub in held:
            hub.stop()


@pytest.mark.heavy
def test_an_address_that_names_no_scene_is_not_answered_with_the_list():
    scene = serve_link(_page(), session="s1")
    try:
        with pytest.raises(urllib.error.HTTPError) as refused:
            urllib.request.urlopen(f"http://127.0.0.1:{scene.port}/favicon.ico", timeout=10)
    finally:
        scene.stop()

    assert refused.value.code == 404


# --- whether the address handed out can actually be reached ------------------
#
# Nothing in this process can answer that by looking at itself: the socket is
# bound here and always answers, so the only evidence is a browser on the other
# side of whatever stands between having pulled the page. See
# `LinkSession.fetched_within` and `cavitas.studio.web.View._delivered_reply`.


@pytest.mark.heavy
def test_a_scene_nobody_has_fetched_says_so_rather_than_assuming_it_is_reachable(link):
    assert not link.fetched_within(0.05), "an unvisited scene must not report a fetch"


def test_fetching_the_page_is_what_reports_it_reachable(link):
    urllib.request.urlopen(link.url, timeout=10).read()
    assert link.fetched_within(0.05)


@pytest.mark.heavy
def test_the_reading_is_about_this_press_and_not_the_life_of_the_session(link):
    """A window can be open and in step while the forward under it dies.

    The fetch that proved the address a minute ago is then still on record, and
    a check that trusted it would report a dead route as a live one.
    """
    urllib.request.urlopen(link.url, timeout=10).read()
    assert link.fetched_within(0.05)
    link.expect_fetch()
    assert not link.fetched_within(0.05), "a fetch before the press must not answer for it"


@pytest.mark.heavy
def test_a_fetch_part_way_through_the_wait_ends_it_rather_than_running_it_out(link):
    """The wait is generous for a cold browser, not a delay every press pays."""
    threading.Timer(0.1, lambda: urllib.request.urlopen(link.url, timeout=10).read()).start()
    started = time.monotonic()
    assert link.fetched_within(5.0)
    assert time.monotonic() - started < 2.0, "the wait must end on the fetch, not on the timeout"


@pytest.mark.heavy
def test_rehoming_moves_every_scene_to_a_new_port_and_keeps_its_name_and_page():
    """The repair for a forward that accepts and relays nothing.

    The fault is the number, not this process, so what moves is the number. Both
    scenes move together because one hub owns the socket they share, and each
    keeps its own name so the address it is reachable at is the only thing about
    it that changed.
    """
    first = serve_link(_page("first"), session="s1")
    second = serve_link(_page("second"), session="s2")
    try:
        was = first.port
        names = (first.token, second.token)
        rehome_hub(host=first.host)

        assert first.port == second.port, "one hub still owns the socket they share"
        assert first.port != was, "a scene that did not move is not a repair"
        assert (first.token, second.token) == names, "a moved scene is the same scene"
        assert first.url == f"http://127.0.0.1:{first.port}/{first.token}/"
        assert b"first" in urllib.request.urlopen(first.url, timeout=10).read()
        assert b"second" in urllib.request.urlopen(second.url, timeout=10).read()
    finally:
        first.stop()
        second.stop()


@pytest.mark.heavy
def test_the_port_a_rehomed_scene_left_keeps_its_page_until_the_hub_stops():
    """An address is a port and a name, and one already handed out is not lost.

    A window open on the old number goes on being served the same scene, while
    the editor is handed the new one. Only stopping the hub closes either.
    """
    scene = serve_link(_page("here"), session="s1")
    left = scene.url
    rehome_hub(host=scene.host)
    try:
        assert scene.url != left
        assert b"here" in urllib.request.urlopen(left, timeout=10).read()
        assert b"here" in urllib.request.urlopen(scene.url, timeout=10).read()
    finally:
        scene.stop()
    for address in (left, scene.url):
        with pytest.raises((urllib.error.URLError, OSError)):
            urllib.request.urlopen(address, timeout=2)


@pytest.mark.heavy
def test_a_fetch_on_the_port_a_scene_left_says_nothing_about_the_new_one():
    """A window still open on the old number is no evidence the new address works."""
    scene = serve_link(_page("here"), session="s1")
    left = scene.url
    try:
        rehome_hub(host=scene.host)
        scene.expect_fetch()
        urllib.request.urlopen(left, timeout=10).read()
        assert not scene.fetched_within(0.2)
        urllib.request.urlopen(scene.url, timeout=10).read()
        assert scene.fetched_within(0.2)
    finally:
        scene.stop()
