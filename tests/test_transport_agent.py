"""The agent channel's own question on both transports."""

from __future__ import annotations

import json
import threading

from cavitas.studio.transport import _WIDGET_JS, LoopbackTransport, WidgetTransport


class Widget:
    """What `WidgetTransport.bind_agent` uses of an anywidget: custom messages each way."""

    def __init__(self) -> None:
        self.hear = None
        self.sent: list[dict] = []
        self.arrived = threading.Event()

    def on_msg(self, hear) -> None:
        self.hear = hear

    def send(self, content: dict) -> None:
        self.sent.append(content)
        self.arrived.set()


def test_the_loopback_answers_an_agent_message_with_its_id() -> None:
    transport = LoopbackTransport()
    assert transport.agent(b"{}")["ok"] is False
    transport.bind_agent(lambda request: {"ok": True, "kind": request["agent"]["kind"]})
    assert transport.agent(json.dumps({"id": "a1", "agent": {"kind": "hello"}}).encode()) == {
        "id": "a1", "ok": True, "kind": "hello"}


def test_the_widget_answers_an_agent_message_off_the_thread_that_delivered_it() -> None:
    transport = WidgetTransport.__new__(WidgetTransport)
    transport.widget = Widget()
    answered_on = []

    def handler(request):
        answered_on.append(threading.current_thread())
        return {"ok": True}

    transport.bind_agent(handler)
    transport.widget.hear(transport.widget, {"cavitas": "agent", "request": {"id": "p1", "agent": {"kind": "poll"}}}, [])
    transport.widget.hear(transport.widget, {"cavitas": "pieces", "ack": 1}, [])
    assert transport.widget.arrived.wait(5)
    assert transport.widget.sent == [{"cavitas": "agent-result", "result": {"id": "p1", "ok": True}}]
    assert answered_on[0] is not threading.current_thread()


def test_the_widget_front_end_carries_agent_messages_as_custom_messages() -> None:
    assert 'data?.cavitas === "agent"' in _WIDGET_JS
    assert 'content?.cavitas === "agent-result"' in _WIDGET_JS
