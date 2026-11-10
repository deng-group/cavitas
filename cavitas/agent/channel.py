"""One view's half of the agent channel: the message set, and the page traffic that carries it.

The page reaches Python only by asking, over its ``agent`` question (a POST to the served page's own port or the
linked window's session, or a custom message on the notebook widget's comm). So the page asks: it says
``hello`` once, then ``poll``s for commands — held open on a served page, answered at once in a notebook, where
Python rings it with the widget's ``pull`` instead — and sends each command's ``reply``. The one thing it pushes on
its own is an ``event``: the human picked atoms, or moved to another frame.

A command goes to every page of the view that asks within :data:`COMMAND_LIFE`, and the first reply answers it.
"""

from __future__ import annotations

import threading
import time
import weakref
from itertools import count
from typing import Any

from .errors import Refused
from .identity import Selection, parse_selection, view_run
from .target import need

COMMAND_LIFE = 10.0
POLL_HOLD = 20.0
ANSWER_TIMEOUT = 10.0
LOOPBACK_PAGE_LIFE = 2 * POLL_HOLD
SHOW_MODES = ("highlight", "frame", "isolate")
SETTABLE = ("frame", "camera", "settings")
#: The messages whose answer is the point, which a notebook frame cannot give while the cell that asks is running.
ANSWERED_AT_ONCE = ("view.state", "view.covering")

_NUMBERS = count(1)


class ViewAgent:
    """The message set (``spec/agent/channel.md``) for one view, called as ``view.agent.<method>``."""

    def __init__(self, view: Any) -> None:
        self._view = weakref.ref(view)
        self._changed = threading.Condition()
        self._commands: list[dict[str, Any]] = []
        self._replies: dict[str, dict[str, Any]] = {}
        self._pages: dict[str, dict[str, Any]] = {}
        self._run: str | None = None
        self.last_command = 0
        self.picked: list[Selection] = []
        self.frame = 0
        self.marks: dict[str, Any] = {}
        self.findings: list[dict[str, Any]] = []

    @property
    def view(self) -> Any:
        view = self._view()
        if view is None:
            raise Refused("the view this channel spoke for has been closed", "cavitas viewing")
        return view

    @property
    def run(self) -> str:
        if self._run is None:
            self._run = view_run(self.view)
        return self._run

    # ------------------------------------------------------------ the set ---

    def state(self) -> dict[str, Any]:
        """The frame, camera, settings that differ from the defaults, selection and frame card the page holds."""
        shown = self.send("view.state", {})
        self.frame = int(shown.get("frame", 0))
        self.picked = self._selections(shown.get("picked", []), self.frame)
        return {**self.describe(), "frame": self.frame, "camera": shown.get("camera"),
                "settings": shown.get("settings", {}), "selection": [atom.to_json() for atom in self.picked],
                "card": shown.get("card", ""), "layers": shown.get("layers", {})}

    def layers(self, operation: str, id: str, description=None, patch=None) -> dict[str, Any]:
        """Set, atomically update or remove a public engine layer in this view."""
        params = {"operation": operation, "id": id}
        if description is not None:
            params["description"] = description
        if patch is not None:
            params["patch"] = patch
        need("layer_structure")(params, "layers-operation.schema.json")
        layers = self.view.layers
        if operation == "set":
            layers.set(id, description)
        elif operation == "update":
            layers.update(id, patch)
        else:
            layers.remove(id)
        return {"layers": dict(layers)}

    def set(self, frame: int | None = None, camera: dict[str, Any] | None = None,
            settings: dict[str, Any] | None = None, options: dict[str, Any] | None = None,
            **keywords: Any) -> dict[str, Any]:
        """Move the playhead, the camera (``angles``, ``offset``, ``zoom``) or settings, as a hand would.

        ``options`` and any other keyword are ``View``'s own typed keywords, by the same names
        (``set(stick_radius=0.2, cavity_overrides={"A": {"color": "#c33"}}, camera_view="z")``): the page checks
        every one before applying any, and refuses a name or value it does not take (``keywords()`` lists them).
        """
        options = {**(options or {}), **keywords} or None
        given = {key: value for key, value in (("frame", frame), ("camera", camera), ("settings", settings),
                                               ("options", options)) if value is not None}
        if not given:
            raise Refused("view.set was given nothing to set", "cavitas set --frame N | --camera ... | --settings JSON")
        if settings is not None:
            unknown = sorted(set(settings) - set(need("settings_schema")()["properties"]))
            if unknown:
                raise Refused(f"no setting is called {', '.join(unknown)}",
                              "cavitas viewing --json  # the settings a view changed; every key is in "
                              "settings.schema.json beside the viewer bundle")
        return self.send("view.set", given)

    def keywords(self) -> list[dict[str, Any]]:
        """Every keyword ``set`` takes, as the page declares it: name, kind, type, default and help."""
        return list(self.send("view.keywords", {}).get("keywords", []))

    def show(self, selections: list[Any], mode: str = "highlight") -> dict[str, Any]:
        """Pick these atoms on the page; ``frame`` also moves the playhead to their frame.

        A selection is a :class:`Selection`, its JSON, or ``"SITE[@FRAME][+i,j,k]"`` on this view's run.
        """
        if mode not in SHOW_MODES:
            raise Refused(f"view.show takes mode {', '.join(SHOW_MODES)}; not {mode!r}", "cavitas select --help")
        if mode == "isolate":
            raise Refused("isolate needs the page to hide every atom outside a selection, which it cannot yet",
                          "cavitas select SITE ... --mode highlight  # or --mode frame")
        atoms = [self._selection(atom) for atom in selections]
        foreign = sorted({atom.run for atom in atoms} - {self.run})
        if foreign:
            raise Refused(f"these selections name run {foreign[0][:12]}, and this view shows run {self.run[:12]}",
                          "cavitas viewing  # pick the view whose run they name")
        frames = sorted({atom.frame for atom in atoms})
        if len(frames) > 1:
            raise Refused(f"the page picks atoms on one frame at a time; these name frames {frames}",
                          "cavitas select SITE@FRAME ...  # one frame a call")
        params: dict[str, Any] = {"picked": [{"site": atom.site, "image": list(atom.image)} for atom in atoms]}
        if mode == "frame" and frames:
            params["frame"] = frames[0]
        shown = self.send("view.show", params)
        if "queued" not in shown:
            self.frame = int(shown.get("frame", self.frame))
            self.picked = [Selection(self.run, self.frame, atom.site, atom.image) for atom in atoms]
        return shown

    def annotate(self, **marks: Any) -> dict[str, Any]:
        """Arrows, text and atom text, as ``arrows=``, ``text=`` and ``atom_text=`` take them, on every picture."""
        fields = need("mark_fields")(self.view.document, **marks)
        self.marks.update({key: value for key, value in marks.items() if value is not None})
        return self.send("view.annotate", {"marks": fields})

    def covering(self, target: Any, margin: float = 0, margin_angstrom: float = 0) -> dict[str, Any]:
        """What stands in front of ``target`` on the page now, measured against its camera, canvas and drawn scene
        (``spec/figure/covering.md``): the same result :func:`cavitas.covering` works out without a browser."""
        import json

        plain = json.loads(json.dumps(target, default=int))
        return self.send("view.covering", {"target": plain, "margin": float(margin),
                                           "margin_angstrom": float(margin_angstrom)})

    def selection(self) -> list[Selection]:
        """The atoms the human picked last, as the page told it."""
        return list(self.picked)

    def capture(self, size: tuple[int, int] | None = None) -> bytes:
        from .messages import capture

        return capture(self, size)

    def checks(self, names: list[str] | None = None) -> list[dict[str, Any]]:
        from .messages import run_checks

        self.findings = run_checks(self, names)
        return self.findings

    def signoff(self, decision: str, note: str = "", out: str | None = None) -> dict[str, Any]:
        from .messages import signoff

        return signoff(self, decision, note, out)

    def call(self, method: str, params: dict[str, Any]) -> Any:
        """One message of the set by its name, as the shell sends it."""
        from .messages import dispatch

        return dispatch(self, method, params)

    def describe(self) -> dict[str, Any]:
        view = self.view
        frames = (view.document.get("frames") or {}).get("count") or 1
        now = time.monotonic()
        pages = [{"page": page, "channel": seen["channel"], "seen_s": round(now - seen["at"], 1)}
                 for page, seen in self._live_pages().items()]
        return {"view": view.instance_id, "title": view.title or "", "run": self.run, "frames": int(frames),
                "sites": len(view.document.get("sites") or ()), "pages": pages}

    # ------------------------------------------------------ to the page ---

    def send(self, method: str, params: dict[str, Any], timeout: float = ANSWER_TIMEOUT) -> dict[str, Any]:
        """Hand one command to the view's pages and return the first reply."""
        pages = self._live_pages()
        if not pages:
            raise Refused(f"no page of view {self.view.instance_id} is open",
                          "view.show() in the notebook, or cavitas show PATH")
        in_cell = threading.current_thread() is threading.main_thread()
        widget_only = all(seen["channel"] == "widget" for seen in pages.values())
        if in_cell and widget_only and method in ANSWERED_AT_ONCE:
            raise Refused("a notebook frame answers only after the running cell ends",
                          "run it from a shell: cavitas viewing")
        command = {"seq": 0, "id": f"c{next(_NUMBERS)}", "method": method, "params": params, "at": time.monotonic()}
        with self._changed:
            self.last_command += 1
            command["seq"] = self.last_command
            self._commands = [old for old in self._commands if command["at"] - old["at"] < COMMAND_LIFE]
            self._commands.append(command)
            self._changed.notify_all()
        self._ring()
        if in_cell and widget_only:
            return {"queued": True}
        reply = self._reply(command["id"], timeout)
        if reply.get("error"):
            raise Refused(str(reply["error"]), str(reply.get("fix") or f"cavitas {method.split('.')[-1]} --help"))
        return dict(reply.get("result") or {})

    def _reply(self, command: str, timeout: float) -> dict[str, Any]:
        deadline = time.monotonic() + timeout
        with self._changed:
            while command not in self._replies:
                left = deadline - time.monotonic()
                if left <= 0:
                    raise Refused(f"no page of view {self.view.instance_id} answered within {timeout:g} s; "
                                  "a notebook kernel answers only while no cell is running",
                                  "cavitas viewing  # see which pages are open")
                self._changed.wait(left)
            return self._replies.pop(command)

    def _ring(self) -> None:
        for transport in getattr(self.view, "transports", ()):
            if getattr(transport, "name", "") == "widget":
                transport.send({"kind": "pull"})

    def _live_pages(self) -> dict[str, dict[str, Any]]:
        now = time.monotonic()
        with self._changed:
            return {page: seen for page, seen in self._pages.items()
                    if seen["channel"] == "widget" or now - seen["at"] < LOOPBACK_PAGE_LIFE}

    # ---------------------------------------------------- from the page ---

    def answer(self, message: dict[str, Any]) -> dict[str, Any]:
        """Take one message from a page and say what it gets back."""
        page, kind = str(message.get("page") or ""), message.get("kind")
        if not page:
            return {"ok": False, "error": "an agent message names the page it came from"}
        with self._changed:
            self._pages[page] = {"channel": str(message.get("channel") or "loopback"), "at": time.monotonic()}
        if "frame" in message:
            self.frame = int(message["frame"])
        if kind == "hello":
            from .hub import interpreter

            interpreter().add(self.view)
            return {"ok": True, "after": self.last_command}
        if kind == "poll":
            hold = min(max(float(message.get("hold") or 0), 0.0), POLL_HOLD)
            return {"ok": True, "commands": self._waiting(int(message.get("after", -1)), hold)}
        if kind == "reply":
            with self._changed:
                self._replies[str(message.get("for"))] = message
                self._changed.notify_all()
            return {"ok": True}
        if kind == "event":
            self._event(message)
            return {"ok": True}
        if kind == "bye":
            with self._changed:
                self._pages.pop(page, None)
            return {"ok": True}
        return {"ok": False, "error": f"no agent message is called {kind!r}"}

    def _waiting(self, after: int, hold: float) -> list[dict[str, Any]]:
        deadline = time.monotonic() + hold
        with self._changed:
            while True:
                now = time.monotonic()
                fresh = [{key: command[key] for key in ("seq", "id", "method", "params")}
                         for command in self._commands if command["seq"] > after and now - command["at"] < COMMAND_LIFE]
                if fresh or now >= deadline:
                    return fresh
                self._changed.wait(deadline - now)

    def _event(self, message: dict[str, Any]) -> None:
        from .hub import interpreter

        event, frame = message.get("event"), int(message.get("frame") or 0)
        self.frame = frame
        published: dict[str, Any] = {"event": event, "view": self.view.instance_id, "frame": frame,
                                     "at": time.strftime("%Y-%m-%dT%H:%M:%S%z")}
        if event == "selection.changed":
            self.picked = self._selections(message.get("picked", []), frame)
            published["selections"] = [atom.to_json() for atom in self.picked]
        elif event != "frame.changed":
            return
        interpreter().events.publish(published)

    def _selection(self, atom: Any) -> Selection:
        if isinstance(atom, Selection):
            return atom
        if isinstance(atom, str):
            try:
                return parse_selection(atom, self.run, self.frame)
            except ValueError as refused:
                raise Refused(str(refused), "cavitas select --help") from None
        return Selection.from_json(atom)

    def _selections(self, picked: list[dict[str, Any]], frame: int) -> list[Selection]:
        return [Selection(self.run, frame, int(atom["site"]), tuple(int(value) for value in atom["image"]))  # type: ignore[arg-type]
                for atom in picked]


def agent_of(view: Any) -> ViewAgent:
    """The view's one channel, made the first time it is asked for."""
    agent = view.__dict__.get("_agent")
    if agent is None:
        agent = view.__dict__["_agent"] = ViewAgent(view)
    return agent
