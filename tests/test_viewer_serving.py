"""The shared loopback server: what reaches a route, and what a stranger gets."""

from __future__ import annotations

import json
import urllib.error
import urllib.request

import pytest

from cavitas.studio.serving import (
    ALLOWED_ORIGIN,
    LoopbackServer,
    send_empty,
    send_html,
    send_json,
)


def _get(server: LoopbackServer, path: str = "/"):
    return urllib.request.urlopen(f"http://127.0.0.1:{server.port}{path}", timeout=5)


def _post(server: LoopbackServer, path: str, body: bytes = b""):
    request = urllib.request.Request(
        f"http://127.0.0.1:{server.port}{path}", data=body, method="POST"
    )
    return urllib.request.urlopen(request, timeout=5)


def _options(server: LoopbackServer, path: str = "/"):
    request = urllib.request.Request(
        f"http://127.0.0.1:{server.port}{path}", method="OPTIONS"
    )
    return urllib.request.urlopen(request, timeout=5)


@pytest.fixture
def served():
    servers = []

    def build(routes, **keywords):
        server = LoopbackServer(routes, **keywords)
        servers.append(server)
        return server

    yield build
    for server in servers:
        server.stop()


# ------------------------------------------------------------------ routes ---


def test_a_route_answers_with_the_body_it_was_asked_for(served):
    server = served({("GET", "/pull"): lambda handler: send_json(handler, {"pull": 3})})
    with _get(server, "/pull") as answer:
        assert json.loads(answer.read()) == {"pull": 3}


def test_a_get_that_matches_nothing_falls_through_to_the_fallback(served):
    server = served({}, fallback=lambda handler: send_html(handler, b"<html>page</html>"))
    with _get(server, "/anything/at/all") as answer:
        assert answer.read() == b"<html>page</html>"


def test_a_get_that_matches_nothing_and_has_no_fallback_is_not_found(served):
    server = served({("GET", "/pull"): lambda handler: send_json(handler, {"pull": 1})})
    with pytest.raises(urllib.error.HTTPError) as raised:
        _get(server, "/somewhere-else")
    assert raised.value.code == 404


def test_a_post_to_an_unknown_path_is_not_found(served):
    server = served(
        {("POST", "/state"): lambda handler: send_empty(handler, 204)},
        fallback=lambda handler: send_html(handler, b"page"),
    )
    with pytest.raises(urllib.error.HTTPError) as raised:
        _post(server, "/publish")
    assert raised.value.code == 404


def test_the_longest_matching_prefix_wins_when_two_routes_could_answer(served):
    server = served(
        {
            ("GET", "/state"): lambda handler: send_json(handler, "short"),
            ("GET", "/state/detail"): lambda handler: send_json(handler, "long"),
        }
    )
    with _get(server, "/state/detail") as answer:
        assert json.loads(answer.read()) == "long"
    with _get(server, "/state") as answer:
        assert json.loads(answer.read()) == "short"


def test_a_query_string_does_not_stop_a_path_from_matching_its_route(served):
    server = served({("GET", "/events"): lambda handler: send_json(handler, "stream")})
    with _get(server, "/events?session=s1&peer=linked") as answer:
        assert json.loads(answer.read()) == "stream"


# ------------------------------------------------------------- cross-origin --


def test_a_cross_origin_server_answers_the_preflight_a_json_post_sends_first(served):
    server = served({("POST", "/publish"): lambda handler: send_empty(handler, 204)}, cors=True)
    with _options(server, "/publish") as answer:
        assert answer.status == 204
        assert answer.headers["Access-Control-Allow-Origin"] == ALLOWED_ORIGIN
        assert answer.headers["Access-Control-Allow-Private-Network"] == "true"


def test_a_server_nothing_cross_origin_talks_to_refuses_the_preflight(served):
    server = served({("POST", "/state"): lambda handler: send_empty(handler, 204)})
    with pytest.raises(urllib.error.HTTPError) as raised:
        _options(server, "/state")
    assert raised.value.code == 404


# ----------------------------------------------------------------- headers ---


def test_a_json_answer_parses_and_is_never_kept_by_a_browser(served):
    server = served({("GET", "/pull"): lambda handler: send_json(handler, {"pull": 7})})
    with _get(server, "/pull") as answer:
        assert json.loads(answer.read()) == {"pull": 7}
        assert answer.headers["Cache-Control"] == "no-store, max-age=0"
        assert answer.headers["Content-Type"] == "application/json"


def test_a_page_is_sent_with_its_length_so_the_connection_can_be_kept(served):
    server = served({}, fallback=lambda handler: send_html(handler, b"<html>page</html>"))
    with _get(server) as answer:
        assert answer.headers["Content-Length"] == str(len(b"<html>page</html>"))
        assert answer.headers["Pragma"] == "no-cache"


# ---------------------------------------------------------------- lifetime ---


def test_two_requests_in_a_row_are_both_answered_by_one_server(served):
    counted = {"n": 0}

    def count(handler):
        counted["n"] += 1
        send_json(handler, counted["n"])

    server = served({("GET", "/pull"): count})
    with _get(server, "/pull") as answer:
        assert json.loads(answer.read()) == 1
    with _get(server, "/pull") as answer:
        assert json.loads(answer.read()) == 2


@pytest.mark.heavy
def test_a_stopped_server_stops_answering_and_stops_only_once(served):
    server = served({}, fallback=lambda handler: send_html(handler, b"page"))
    port = server.port
    with _get(server) as answer:
        assert answer.read() == b"page"
    server.stop()
    with pytest.raises(OSError):
        urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=5)


@pytest.mark.heavy
def test_a_server_used_as_a_context_manager_stops_at_the_end_of_it():
    with LoopbackServer({}, fallback=lambda handler: send_html(handler, b"page")) as server:
        port = server.port
        with _get(server) as answer:
            assert answer.read() == b"page"
    with pytest.raises(OSError):
        urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=5)


@pytest.mark.heavy
def test_waiting_on_a_server_returns_as_soon_as_it_is_stopped():
    import threading

    server = LoopbackServer({}, fallback=lambda handler: send_html(handler, b"page"))
    threading.Timer(0.2, server.stop).start()
    server.wait()
