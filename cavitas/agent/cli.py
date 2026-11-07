"""The agent channel's shell verbs on a view: ``cavitas viewing``, ``watch``, ``set``, ``keywords``, ``select``,
``selection``, ``annotate``, ``covering``, ``shot``, ``check``, ``signoff`` and ``call``; the app's own verbs are in
:mod:`cavitas.agent.app_cli` (``spec/desktop/cloud-link.md``, "One command: ``cavitas``").

Each is a thin client. It reads where this machine's cavitas interpreters and apps listen (one record each, see
:mod:`cavitas.agent.hub` and :mod:`cavitas.agent.app_socket`), asks the one holding the view, and prints the answer.
The app's native client (``rust/cavitas-agent``) answers the same verbs with the same requests, which
``tests/test_one_command.py`` holds. A refusal goes to stderr as what was missing and the command that supplies it,
and exits 2; ``watch --timeout`` reached exits 4.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import queue
import sys
import threading
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

from . import app_socket
from .errors import Refused
from .hub import SECRET_HEADER, host_name, records_directory

#: The verbs on a view: a notebook's, a served page's, or a pane of the app.
VERBS = ("viewing", "watch", "set", "keywords", "select", "selection", "annotate", "covering", "shot", "check",
         "signoff", "call")
REFUSED, TIMED_OUT = 2, 4
#: Every verb's own flags that say which app and how it presents itself (`spec/agent/channel.md`).
PRESENT_MODES = ("pop", "quiet", "hidden")
#: How the app presents itself for this command, put on every request to an app; None leaves it as it is.
_present: str | None = None
OPEN_ONE = "cavitas show PATH  # or view.show() in a notebook"
SELECTION_HELP = (
    "A selection is SITE[@FRAME][+i,j,k]: SITE the 0-based index of the atom in the file's own order, FRAME the "
    "0-based frame (default: the frame on screen), and i,j,k the lattice translation of the periodic copy "
    "(default: 0,0,0, the home cell). Examples: 12, 12@3, 12@3+1,0,0, 7+0,-1,0."
)
SELECTION_JSON = "Selection JSON is {\"run\": RunId, \"frame\": F, \"site\": S, \"image\": [i, j, k]}."


VIEW_HELP = ("the view: an id from `cavitas viewing`, a prefix of one, or its title; --pane is the same (default: "
             "the only open view, or the pane the app is showing when every view is the app's)")


def common(parser: argparse.ArgumentParser) -> None:
    """``--app`` and ``--present``, which every verb takes."""
    parser.add_argument("--app", type=int, metavar="PID", help="the cavitas app to ask, when more than one runs "
                                                               "(`cavitas apps` lists them)")
    parser.add_argument("--present", choices=PRESENT_MODES, help="how the app presents itself for this command: pop "
                                                                 "brings it forward, quiet (an agent's default) never "
                                                                 "does, hidden keeps it off screen")


def hoist(arguments: list[str]) -> list[str]:
    """``--app PID`` and ``--present MODE`` given before the verb, moved after it, where its parser reads them."""
    leading: list[str] = []
    while len(arguments) >= 2 and arguments[0] in ("--app", "--present"):
        leading += arguments[:2]
        arguments = arguments[2:]
    return [*arguments[:1], *leading, *arguments[1:]] if leading and arguments else [*leading, *arguments]


def add_verbs(subparsers: Any) -> None:
    """Every verb's parser, under the ``cavitas`` command line."""
    def verb(name: str, help: str, description: str) -> argparse.ArgumentParser:
        parser = subparsers.add_parser(name, help=help, description=description,
                                       formatter_class=argparse.RawDescriptionHelpFormatter)
        if name not in ("check",):
            parser.add_argument("--view", "--pane", dest="view", help=VIEW_HELP)
        common(parser)
        return parser

    viewing = verb("viewing", "the views open on this machine and what each shows",
                   "Every view a cavitas session on this machine has open: its id, title, RunId, frame count and "
                   "sites, and, from its page, the frame on screen, the camera, the settings that differ from the "
                   "defaults, the human's selection and the frame card; and each cavitas app's windows, groups and "
                   "tabs (`state` is `viewing --json`).\n\n" + SELECTION_JSON +
                   "\nExit 0 whether or not anything is open.")
    viewing.add_argument("--json", action="store_true", help="one JSON object {views: [...]} instead of text")

    watch = verb("watch", "print the human's picks and frame changes as they happen",
                 "Blocks, printing one JSON line per event: {seq, event, view, frame, at} and, for "
                 "event \"selection.changed\", the human's picks as `selections` (" + SELECTION_JSON + ") "
                 "\"frame.changed\" is a move to another frame. Ends on Ctrl-C (exit 0), after the first event "
                 "with --once, or at --timeout (exit 4).")
    watch.add_argument("--once", action="store_true", help="exit after the first event")
    watch.add_argument("--timeout", type=float, help="seconds to wait before giving up (exit 4)")

    set_ = verb("set", "move the frame, the camera or settings of a view",
                "Moves the playhead, the camera, or panel settings on every page of the view, as a hand would. "
                "The camera values are those the frame card's `view` line writes.\n\nExample: cavitas set "
                "--frame 12 --camera-angles 30 -20 0 --settings '{\"stickRadius\": 0.2}'")
    set_.add_argument("--frame", type=int, help="the 0-based frame to stand on")
    set_.add_argument("--camera-angles", type=float, nargs=3, metavar=("X", "Y", "Z"), help="degrees")
    set_.add_argument("--camera-offset", type=float, nargs=3, metavar=("X", "Y", "Z"), help="angstroms")
    set_.add_argument("--camera-zoom", type=float, help="1 is the opening framing")
    set_.add_argument("--settings", type=json.loads, help="a JSON object of panel settings (camelCase keys, as "
                                                          "settings.schema.json names them)")
    set_.add_argument("--option", action="append", default=[], metavar="KEYWORD=VALUE",
                      help="one of View's typed keywords, as Python names it; VALUE is JSON, or else a string "
                           "(repeat it; `cavitas keywords` lists them all)")
    set_.add_argument("pairs", nargs="*", metavar="KEYWORD=VALUE", help="the same as --option, without the flag")
    keywords = verb("keywords", "list every keyword `cavitas set --option` takes",
                    "Every typed View keyword the page takes, with its kind, type, default and help: the same "
                    "names `cavitas.View(...)` and `view.agent.set(...)` take.")
    keywords.add_argument("--json", action="store_true", help="the full records rather than one line each")

    select = verb("select", "pick atoms on the human's screen",
                  "Shows the given atoms to the human as the Selection tab's picks, replacing theirs. "
                  + SELECTION_HELP + "\n\n--mode highlight picks them; frame also moves the playhead to their "
                  "frame; isolate is refused (the page cannot hide the other atoms yet).\n\n"
                  "Example: cavitas select 12 40@3+1,0,0 --mode frame")
    select.add_argument("atoms", nargs="*", metavar="SITE[@FRAME][+i,j,k]", help="atoms to pick (none clears)")
    select.add_argument("--mode", choices=("highlight", "isolate", "frame"), default="highlight")

    verb("selection", "what the human has picked in a view",
         "The atoms picked in the view, as {selections: [Selection]}. " + SELECTION_JSON)

    annotate = verb("annotate", "lay arrows, text or atom text over every picture of a view",
                    "The picture annotations cavitas.View and cavitas.stills take, each as JSON in the same "
                    "vocabulary: --arrows as arrows=, --text as text=, --atom-text as atom_text=. They are drawn "
                    "on every picture of the view from now on, `cavitas shot` included.\n\n"
                    "Example: cavitas annotate --atom-text '{\"sites\": [12, 40]}' --text '[{\"text\": \"CO2\", "
                    "\"sites\": [104, 105, 106]}]'")
    for flag in ("--arrows", "--text", "--atom-text"):
        annotate.add_argument(flag, type=json.loads, help="JSON, as the Python keyword takes it")

    covering = verb("covering", "list what stands in front of atoms, a part, shapes or a cavity in a view",
                    "Asks the view's page what is nearer the camera than the target where it overlaps the target's "
                    "footprint on the canvas, for the camera the page holds now (spec/figure/covering.md). Prints "
                    "JSON: covering (one record a covering atom, bond, shape or cavity marker, with pixels, fraction, "
                    "front_pixels and in_front), sites (the covering atoms' sites), target, camera, size.\n\n"
                    "A target is a site index, {\"site\": i, \"image\": [a, b, c]}, {\"sites\": [...]}, "
                    "{\"part\": NAME}, {\"shape\": INDEX | LABEL | \"all\"}, {\"cavity\": LABEL}, or a list of these."
                    "\n\nExample: cavitas covering --target '[240, 241, 242, {\"shape\": \"all\"}]' --margin 2")
    covering.add_argument("--target", type=json.loads, required=True, help="JSON: the target, as above")
    covering.add_argument("--margin", type=float, default=0, help="CSS pixels the target's footprint is grown by")
    covering.add_argument("--margin-angstrom", type=float, default=0, help="Å the target's footprint is grown by")

    shot = verb("shot", "an exact picture of a view as the human sees it",
                "Draws the view at the frame, camera, settings, selection and annotations its page holds, "
                "through the exact still path (cavitas.stills), and writes a PNG.\n\n"
                "Example: cavitas shot --size 1600x1200 -o view.png")
    shot.add_argument("--size", help="WIDTHxHEIGHT in CSS pixels (1200x900; the app's pane as it stands)")
    shot.add_argument("-o", "--output", type=Path, help="the PNG to write")
    shot.add_argument("out", nargs="?", type=Path, metavar="OUT.png", help="the same as -o")
    shot.add_argument("--window", action="store_true", help="the app's whole window, every pane as it shows them")

    check = verb("check", "run cavitas.checks on a view or a file",
                 "Findings as JSON: {findings: [{check, severity, message, evidence: [Selection]}]}. "
                 + SELECTION_JSON)
    target = check.add_mutually_exclusive_group()
    target.add_argument("--view", "--pane", dest="view", help="an open view (default: the only open view)")
    target.add_argument("path", nargs="?", type=Path, help="a structure or trajectory file instead of a view")
    check.add_argument("--names", nargs="+", help="only these checks")

    signoff = verb("signoff", "record a decision about a view, as JSON",
                   "Writes one JSON record: who, when, host, the decision and note, the RunId and source file, "
                   "the view as `cavitas viewing` reads it, and the findings the last `cavitas check` returned. "
                   "Written to --out, else to the config's `signoffs` directory ($CAVITAS_SIGNOFFS, or "
                   "cavitas.json's \"signoffs\", default ./cavitas-signoffs in the session's working directory). "
                   "Prints the path.\n\nExample: cavitas signoff --decision accept --note 'pose 3 is sound'")
    signoff.add_argument("--decision", required=True, help="what was decided, e.g. accept or reject")
    signoff.add_argument("--note", default="", help="why")
    signoff.add_argument("--out", type=Path, help="the JSON file to write")

    call_ = verb("call", "send any message by name",
                 "One message of spec/agent/channel.md, by name, with its params as JSON. A view.*, selection.*, "
                 "checks.* or signoff.* message goes to a view (--view); any other goes to the app (--app).\n\n"
                 "Example: cavitas call group.set '{\"distribution\": \"normalize\"}'")
    call_.add_argument("method", help="the message, such as view.state or app.windows")
    call_.add_argument("params", nargs="?", default="{}", help="its params as a JSON object ({})")


def run(options: argparse.Namespace) -> int:
    """Run one verb; a refusal is printed and becomes exit 2."""
    global _present
    _present = getattr(options, "present", None)
    try:
        return _VERBS[options.command](options)
    except Refused as refused:
        print(f"cavitas {options.command}: {refused.missing}\n  fix: {refused.fix}", file=sys.stderr)
        return REFUSED
    except KeyboardInterrupt:
        return 0
    finally:
        _present = None


# ------------------------------------------------------------- finding ---


def sessions() -> list[dict[str, Any]]:
    """This machine's live interpreters, from their records; a record on another host is a refusal."""
    found, elsewhere = [], []
    for path in sorted(records_directory().glob("*.json")):
        try:
            record = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if record.get("host") != host_name():
            elsewhere.append(record)
        elif _alive(int(record.get("pid", 0))):
            found.append(record)
        else:
            path.unlink(missing_ok=True)
            if app_socket.is_app(record):
                app_socket.forget(record)
    if not found and elsewhere:
        hosts = ", ".join(sorted({f"{record['host']} (pid {record['pid']})" for record in elsewhere}))
        raise Refused(f"no view is open on {host_name()}; sessions are open on {hosts}",
                      f"ssh {elsewhere[0]['host']} cavitas viewing")
    return found


def _alive(pid: int) -> bool:
    """Whether `pid` names a running process; it never signals one (Windows' `os.kill` terminates)."""
    if pid <= 0:
        return False
    if sys.platform == "win32":
        return _alive_on_windows(pid)
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def _alive_on_windows(pid: int) -> bool:
    import ctypes
    from ctypes import wintypes

    query_limited_information, access_denied, still_active = 0x1000, 5, 259
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.GetExitCodeProcess.argtypes = (wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD))
    kernel32.CloseHandle.argtypes = (wintypes.HANDLE,)
    handle = kernel32.OpenProcess(query_limited_information, False, pid)
    if not handle:
        return ctypes.get_last_error() == access_denied
    try:
        code = wintypes.DWORD()
        return bool(kernel32.GetExitCodeProcess(handle, ctypes.byref(code))) and code.value == still_active
    finally:
        kernel32.CloseHandle(handle)


def _ask(session: dict[str, Any], route: str, body: Any = None, timeout: float = 60.0) -> Any:
    if app_socket.on_socket(session):
        return app_socket.ask(session, route, body, timeout, present=_present)
    data = None if body is None else json.dumps(body).encode("utf-8")
    request = urllib.request.Request(session["url"] + route, data=data, method="GET" if data is None else "POST",
                                     headers={SECRET_HEADER: session["secret"], "Content-Type": "application/json"})
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(request, timeout=timeout) as answer:
            return json.loads(answer.read().decode("utf-8"))
    except (urllib.error.URLError, OSError) as failure:
        raise Refused(f"the cavitas session at {session['url']} (pid {session['pid']}) did not answer: {failure}",
                      "cavitas viewing  # lists the sessions that do") from None


def views(app: int | None = None, unreachable: list[dict[str, Any]] | None = None) -> list[tuple[dict[str, Any], dict[str, Any]]]:
    """Every open view, with the session that holds it; only that app's with ``app``. A session that does not answer
    is left out, and named in ``unreachable`` when a list is given; cloud cavitas holds a Workspace, not views."""
    found = []
    for session in reachable(app):
        if session.get("kind") == "cloud":
            continue
        try:
            listed = _ask(session, "views", timeout=10)["views"]
        except Refused as failure:
            if unreachable is not None:
                unreachable.append({"pid": session.get("pid"), "url": session.get("url", session.get("socket")), "error": str(failure)})
            continue
        for view in listed:
            found.append((session, view))
    return found


def reachable(app: int | None = None) -> list[dict[str, Any]]:
    """This machine's sessions, or only the app whose pid is ``app``."""
    found = sessions()
    if app is None:
        return found
    chosen = [session for session in found if app_socket.is_app(session) and int(session.get("pid", 0)) == app]
    if not chosen:
        raise Refused(f"no cavitas app with pid {app} is running", "cavitas apps  # the apps that are")
    return chosen


def apps(app: int | None = None) -> list[dict[str, Any]]:
    """The apps running on this machine, by pid, or only the one ``app`` names."""
    return sorted((session for session in reachable(app) if app_socket.is_app(session)),
                  key=lambda session: int(session.get("pid", 0)))


def one_app(app: int | None = None) -> dict[str, Any]:
    """The app a command for the app goes to: the one ``--app`` names, or the only one running; on a machine with no
    app, the cloud cavitas running there, which answers the same messages on its Workspace."""
    running = apps(app)
    if len(running) == 1:
        return running[0]
    if not running:
        cloud = [session for session in reachable(app) if session.get("kind") == "cloud"]
        if cloud:
            return cloud[0]
        raise Refused("no cavitas app is running on this machine", "cavitas launch")
    raise Refused(f"{len(running)} cavitas apps are running and none was named", "cavitas apps  # then pass --app PID")


def find(name: str | None, app: int | None = None) -> tuple[dict[str, Any], dict[str, Any]]:
    """The view ``name`` names across every session: an id, a prefix of one, or a title; the only view when None."""
    every = views(app)
    if not every:
        raise Refused("no view is open on this machine", OPEN_ONE)
    if name is None:
        if len(every) == 1:
            return every[0]
        raise Refused(f"{len(every)} views are open and none was named", "cavitas viewing  # then pass --view ID")
    matched = [pair for pair in every if pair[1]["view"] == name] or [
        pair for pair in every if pair[1]["view"].startswith(name) or pair[1]["title"] == name]
    if len(matched) != 1:
        raise Refused(f"{name!r} names {len(matched)} of the open views", "cavitas viewing  # then pass --view ID")
    return matched[0]


def target(name: str | None, app: int | None = None) -> tuple[dict[str, Any], str | None]:
    """Where a verb on a view goes: the session, and the view's id, or None for the pane an app is showing.

    The view named; else the only view open; else, when every view open is one app's (or no view is open and one app
    runs), the pane that app is showing. The native client follows the same rule.
    """
    if name is not None:
        session, view = find(name, app)
        return session, view["view"]
    every = views(app)
    if len(every) == 1:
        return every[0][0], every[0][1]["view"]
    holders = {id(session): session for session, _ in every}
    if len(holders) == 1 and app_socket.is_app(every[0][0]):
        return every[0][0], None
    if not every:
        running = apps(app)
        if len(running) == 1:
            return running[0], None
        if running:
            raise Refused(f"{len(running)} cavitas apps are running and none was named",
                          "cavitas apps  # then pass --app PID")
        raise Refused("no view is open on this machine", OPEN_ONE)
    raise Refused(f"{len(every)} views are open and none was named", "cavitas viewing  # then pass --view ID")


def call(name: str | None, method: str, params: dict[str, Any] | None = None, timeout: float = 120.0,
         app: int | None = None) -> Any:
    session, view = target(name, app)
    return ask_view(session, view, method, params, timeout)


def ask_view(session: dict[str, Any], view: str | None, method: str, params: dict[str, Any] | None = None,
             timeout: float = 120.0) -> Any:
    answer = _ask(session, "call", {"view": view, "method": method, "params": params or {}}, timeout)
    if not answer.get("ok"):
        raise Refused(answer.get("error", "the session refused"), answer.get("fix", "cavitas viewing"))
    return answer["result"]


def ask_app(session: dict[str, Any], method: str, params: dict[str, Any] | None = None, timeout: float = 120.0) -> Any:
    """One of the app's own messages (``app.*``, ``tab.*``, ``group.*``), its result or its refusal."""
    answer = _ask(session, "app", {"method": method, "params": params or {}}, timeout)
    if not answer.get("ok"):
        raise Refused(answer.get("error", "the app refused"), answer.get("fix", "cavitas viewing"))
    # The app answers {ok, result}; cloud cavitas answers its fields beside ok.
    return answer["result"] if "result" in answer else {key: value for key, value in answer.items() if key != "ok"}


def printed(value: Any) -> None:
    """An answer on stdout, as one line of JSON."""
    print(json.dumps(value))


# --------------------------------------------------------------- verbs ---


def _app_of(options: argparse.Namespace) -> int | None:
    return getattr(options, "app", None)


def _viewing(options: argparse.Namespace) -> int:
    app = _app_of(options)
    unreachable: list[dict[str, Any]] = []
    shown, listed = [], [find(options.view, app)] if options.view else views(app, unreachable)
    for session, view in listed:
        answer = _ask(session, "call", {"view": view["view"], "method": "view.state", "params": {}}, 30)
        if not answer.get("ok"):
            shown.append({**view, "error": answer.get("error"), "fix": answer.get("fix")})
        else:
            # An interpreter's state already carries the view's record; an app's pane gives only what its page holds.
            shown.append({**view, **answer["result"]} if app_socket.is_app(session) else answer["result"])
    running = [] if options.view else [
        {"pid": session.get("pid"), "title": session.get("title", ""), "state": ask_app(session, "app.state", {}, 30)}
        for session in apps(app)]
    if options.json:
        printed({"views": shown, "apps": running, **({"unreachable": unreachable} if unreachable else {})})
        return 0
    if not shown and not running and not unreachable:
        print("no view is open: no cavitas session on this machine has one; open one with cavitas show PATH, "
              "view.show() in a notebook, or cavitas open PATH in the app")
    for view in shown:
        print(f"view {view['view']}  {_quoted(view.get('title', ''))}  run {view.get('run', '')[:12]}  "
              f"{view.get('frames', 0)} frames, {view.get('sites', 0)} sites")
        print(f"  {view['error']} (fix: {view['fix']})" if "error" in view else
              "\n".join(f"  {line}" for line in str(view.get("card", "")).splitlines()))
    for one in running:
        tabs = one["state"].get("tabs", []) if isinstance(one["state"], dict) else []
        focused = one["state"].get("focused") if isinstance(one["state"], dict) else None
        print(f"app {one['pid']}  {_quoted(one['title'])}  {len(tabs)} tabs, showing {focused or 'none'}")
    for session in unreachable:
        print(f"unreachable  session pid {session['pid']} at {session['url']}: it did not answer")
    return 0


def _quoted(text: str) -> str:
    """A title in quotes, as both implementations print it."""
    return f"'{text}'"


def _state(options: argparse.Namespace) -> int:
    """``state``, the alias of ``viewing --json``."""
    options.json = True
    return _viewing(options)


def _watch(options: argparse.Namespace) -> int:
    app = _app_of(options)
    targets = [find(options.view, app)] if options.view else [(session, None) for session in reachable(app)]
    if not targets:
        raise Refused("no view is open on this machine to watch", OPEN_ONE)
    lines: queue.Queue = queue.Queue()
    for session, view in targets:
        route = "events" + (f"?view={view['view']}" if view else "")
        threading.Thread(target=_follow, args=(session, route, lines), daemon=True).start()
    while True:
        try:
            line = lines.get(timeout=options.timeout)
        except queue.Empty:
            print("cavitas watch: --timeout reached with no event", file=sys.stderr)
            return TIMED_OUT
        if isinstance(line, Refused):
            raise line
        print(line, flush=True)
        if options.once:
            return 0


def _follow(session: dict[str, Any], route: str, lines: queue.Queue) -> None:
    if app_socket.is_app(session):
        try:
            for line in app_socket.follow(session, route, present=_present):
                lines.put(line)
        except Refused as refused:
            lines.put(refused)
        return
    request = urllib.request.Request(session["url"] + route, headers={SECRET_HEADER: session["secret"]})
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request) as stream:
            for raw in stream:
                if raw.startswith(b"data: "):
                    lines.put(raw[6:].decode("utf-8").strip())
    except (urllib.error.URLError, OSError) as failure:
        lines.put(Refused(f"the session at {session['url']} stopped answering: {failure}", "cavitas viewing"))


def _set(options: argparse.Namespace) -> int:
    camera = {key: value for key, value in (("angles", options.camera_angles), ("offset", options.camera_offset),
                                             ("zoom", options.camera_zoom)) if value is not None}
    pairs = [*options.option, *getattr(options, "pairs", [])]
    params = {key: value for key, value in (("frame", options.frame), ("camera", camera or None),
                                            ("settings", options.settings),
                                            ("options", keyword_options(pairs) or None)) if value is not None}
    printed(call(options.view, "view.set", params, app=_app_of(options)))
    return 0


def keyword_options(pairs: list[str]) -> dict[str, Any]:
    """``KEYWORD=VALUE`` pairs, each value read as JSON where it is JSON and as a string where it is not."""
    found: dict[str, Any] = {}
    for pair in pairs:
        name, equals, text = pair.partition("=")
        if not equals or not name:
            raise Refused(f'"{pair}" is not KEYWORD=VALUE, such as stick_radius=0.2', "cavitas keywords  # every KEYWORD")
        try:
            found[name] = json.loads(text)
        except ValueError:
            found[name] = text
    return found


_keyword_options = keyword_options


def _keywords(options: argparse.Namespace) -> int:
    listed = call(options.view, "view.keywords", {}, app=_app_of(options)).get("keywords", [])
    if options.json:
        printed(listed)
    else:
        for keyword in listed:
            print(f"{keyword['python']}: {keyword.get('annotation', 'Any')}  ({keyword['kind']}) {keyword.get('help', '')}")
    return 0


def atom(text: str) -> dict[str, Any]:
    """``SITE[@FRAME][+i,j,k]`` as an app's page takes a pick: ``{site, image}``, and ``frame`` where one is named."""
    bad = Refused(f'"{text}" is not SITE[@FRAME][+i,j,k], such as 12, 12@3 or 12@3+1,0,0', "cavitas select --help")
    head, plus, image = text.partition("+")
    site, at, frame = head.partition("@")
    try:
        cell = [int(value) for value in image.split(",")] if plus else [0, 0, 0]
        pick: dict[str, Any] = {"site": _whole(site), "image": cell}
        if at:
            pick["frame"] = _whole(frame)
    except ValueError:
        raise bad from None
    if len(cell) != 3:
        raise bad
    return pick


def _whole(text: str) -> int:
    if not text.isdigit():
        raise ValueError(text)
    return int(text)


def show_params(atoms: list[str], mode: str) -> dict[str, Any]:
    """``view.show`` as an app's page takes it: the picks, the mode, and the frame ``--mode frame`` moves to."""
    if mode not in ("highlight", "frame", "isolate"):
        raise Refused(f"view.show takes mode highlight, frame, isolate; not '{mode}'", "cavitas select --help")
    if mode == "isolate":
        raise Refused("isolate needs the page to hide every atom outside a selection, which it cannot yet",
                      "cavitas select SITE ... --mode highlight  # or --mode frame")
    picks = [atom(text) for text in atoms]
    frames = sorted({pick["frame"] for pick in picks if "frame" in pick})
    if len(frames) > 1:
        raise Refused(f"the page picks atoms on one frame at a time; these name frames {frames}",
                      "cavitas select SITE@FRAME ...  # one frame a call")
    params: dict[str, Any] = {"picked": [{"site": pick["site"], "image": pick["image"]} for pick in picks], "mode": mode}
    if mode == "frame" and frames:
        params["frame"] = frames[0]
    return params


def _select(options: argparse.Namespace) -> int:
    session, view = target(options.view, _app_of(options))
    params = (show_params(options.atoms, options.mode) if app_socket.is_app(session)
              else {"selections": options.atoms, "mode": options.mode})
    printed(ask_view(session, view, "view.show", params))
    return 0


def _selection(options: argparse.Namespace) -> int:
    printed(call(options.view, "selection.get", {}, app=_app_of(options)))
    return 0


def _annotate(options: argparse.Namespace) -> int:
    marks = {key: value for key, value in (("arrows", options.arrows), ("text", options.text),
                                           ("atom_text", options.atom_text)) if value is not None}
    if not marks:
        raise Refused("annotate was given nothing to draw", "cavitas annotate --help")
    session, view = target(options.view, _app_of(options))
    printed(ask_view(session, view, "view.annotate", {"marks": marks} if app_socket.is_app(session) else marks))
    return 0


def _covering(options: argparse.Namespace) -> int:
    params = {"target": options.target, "margin": options.margin, "margin_angstrom": options.margin_angstrom}
    printed(call(options.view, "view.covering", params, app=_app_of(options)))
    return 0


def _shot(options: argparse.Namespace) -> int:
    out = options.output or getattr(options, "out", None)
    if out is None:
        raise Refused("shot needs the PNG to write", "cavitas shot -o OUT.png")
    if getattr(options, "window", False):
        answer = ask_app(one_app(_app_of(options)), "app.capture", {}, timeout=300)
    else:
        session, view = target(options.view, _app_of(options))
        size = options.size or (None if app_socket.is_app(session) else "1200x900")
        answer = ask_view(session, view, "view.capture", {"size": size} if size else {}, timeout=300)
    png = base64.b64decode(answer["png"])
    Path(out).write_bytes(png)
    printed({"path": str(Path(out).resolve()), "bytes": len(png)})
    return 0


def _check(options: argparse.Namespace) -> int:
    if options.path is None:
        printed(call(options.view, "checks.run", {"names": options.names}, timeout=600, app=_app_of(options)))
        return 0
    from .channel import agent_of
    from .target import need
    from .messages import checks_module, run_checks

    checks_module()
    printed({"findings": run_checks(agent_of(need("View")(str(options.path))), options.names)})
    return 0


def _signoff(options: argparse.Namespace) -> int:
    out = str(options.out.resolve()) if options.out else None
    answer = call(options.view, "signoff.record", {"decision": options.decision, "note": options.note, "out": out},
                  app=_app_of(options))
    print(answer["path"])
    return 0


#: The messages that go to a view; any other goes to the app.
VIEW_MESSAGES = ("view.", "selection.", "checks.", "signoff.")


def _call(options: argparse.Namespace) -> int:
    try:
        params = json.loads(options.params)
    except ValueError as failure:
        raise Refused(f"the JSON is not valid: {failure}", "cavitas call METHOD '{\"key\": value}'") from None
    if not isinstance(params, dict):
        raise Refused("the params are a JSON object", "cavitas call METHOD '{\"key\": value}'")
    if options.method.startswith(VIEW_MESSAGES):
        printed(call(options.view, options.method, params, app=_app_of(options)))
    else:
        printed(ask_app(one_app(_app_of(options)), options.method, params))
    return 0


_VERBS = {"viewing": _viewing, "state": _state, "watch": _watch, "set": _set, "keywords": _keywords,
          "select": _select, "selection": _selection, "annotate": _annotate, "covering": _covering, "shot": _shot,
          "check": _check, "signoff": _signoff, "call": _call}
