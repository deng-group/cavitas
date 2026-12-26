"""The app's own verbs, spoken from Python: ``cavitas launch``, ``apps``, ``open``, ``group`` and the rest.

They reach the cavitas app (Mac and Windows) through its descriptor and socket in ``$CAVITAS_AGENT_DIR``, with the
requests the app's native client (``rust/cavitas-agent``) sends for the same verb, so either ``cavitas`` answers alike
(``spec/desktop/cloud-link.md``, "One command: ``cavitas``"; ``tests/test_one_command.py`` holds them to it). The
cloud link's ``link`` and ``sessions`` ask the app; on a machine with no app, ``sessions`` asks the cloud cavitas there.
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

from .cli import REFUSED, Refused, apps, ask_app, common, one_app, printed

#: The app's own verbs, the cloud link's reserved two, and the aliases.
APP_VERBS = ("launch", "apps", "present", "open", "close", "focus", "window", "windows", "split", "group", "graphics",
             "measure", "issue", "manual", "skill")
#: The cloud link's verbs (spec/desktop/cloud-link.md).
RESERVED = ("sessions", "link")
ALIASES = {"state": "viewing --json"}
LINKS = ("rotation", "pan", "zoom", "playhead")
#: The app's bundle identifier, which `open -b` starts it by on a Mac.
BUNDLE = "org.cavitas.desktop"
#: The skill `cavitas`: its manual, and beside it the pages it sends to for writing a feature.
MANUAL = Path(__file__).parent / "assets" / "SKILL.md"


def add_verbs(subparsers: Any) -> None:
    """Every app verb's parser, under the ``cavitas`` command line."""
    def verb(name: str, help: str, description: str, pane: bool = False) -> argparse.ArgumentParser:
        parser = subparsers.add_parser(name, help=help, description=description,
                                       formatter_class=argparse.RawDescriptionHelpFormatter)
        if pane:
            parser.add_argument("--view", "--pane", dest="view", help="the pane (default: the one showing)")
        common(parser)
        return parser

    state = verb("state", "the same as `viewing --json`", "The alias of `cavitas viewing --json`: every view, and each "
                 "app's windows, groups and tabs.")
    state.add_argument("--view", "--pane", dest="view", help="only this view")
    verb("launch", "start the cavitas app, quiet unless --present says otherwise",
         "Starts the app without bringing it forward (--present quiet, an agent's default), off screen (hidden), or "
         "forward with focus (pop). An app already running is only told how to present itself.")
    verb("apps", "the cavitas apps running on this machine", "Each app's pid and title, as JSON.")
    present = verb("present", "how the running app presents itself", "pop, quiet or hidden, for the running app.")
    present.add_argument("mode", choices=("pop", "quiet", "hidden"))
    open_ = verb("open", "open a file in a tab of the app",
                 "A tab of its own after the one showing, or into the split showing with --split.\n\n"
                 "Example: cavitas open md.extxyz --split right")
    open_.add_argument("path", help="any file the app reads")
    open_.add_argument("--split", choices=("right", "down"))
    open_.add_argument("--group", help="the split to open it into")
    open_.add_argument("--topology", help="the topology an XTC needs")
    for name, help in (("close", "close a tab"), ("focus", "show a tab"), ("window", "move a tab to a window of its own")):
        verb(name, help, f"{help[0].upper()}{help[1:]}: P is a pane id from `cavitas viewing`.").add_argument(
            "pane", metavar="P")
    verb("windows", "every window of the app", "Each window: shown, focused, which one an agent drives, its files.")
    split = verb("split", "a copy of a pane beside it, in its split", "Example: cavitas split p2 right")
    split.add_argument("pane", metavar="P")
    split.add_argument("direction", choices=("right", "down"))
    group = verb("group", "how the split showing spreads frames, and what its panes share",
                 "--frames leading stands frame i of every pane at playhead position i; normalize spreads every run "
                 "over the whole rail. KEY=on|off links rotation, pan, zoom and the playhead.\n\n"
                 "Example: cavitas group --frames normalize rotation=on zoom=off")
    group.add_argument("--frames", choices=("leading", "normalize"))
    group.add_argument("links", nargs="*", metavar="KEY=on|off")
    verb("graphics", "what draws in the app", "The backend drawing (WebGPU or WebGL) and its adapter.")
    measure = verb("measure", "how fast a pane draws while it turns", "p50/p95 ms and fps, submission and GPU wait "
                   "apart; --gesture sends a person's drag through the pane's own handlers.", pane=True)
    measure.add_argument("--frames", type=int)
    measure.add_argument("--density", type=float)
    measure.add_argument("--gesture", choices=("rotate", "pan", "open"))
    measure.add_argument("--cancel-after", type=float, help="with --gesture open: close the tab after this many ms")
    measure.add_argument("--task-probe", action="store_true", help="with --gesture open: time the longest main-thread task")
    measure.add_argument("path", nargs="?", help="with --gesture open: the file to open and time")
    issue = verb("issue", "show the person an issue to report", "Puts a report on the app's Report issue card: the "
                 "app's last error, or your own --title and --text. The issue is public and only the person can submit "
                 "it.\n\nExample: cavitas issue --title 'A pane turns grey' --text 'Steps: ...'")
    issue.add_argument("--title")
    issue.add_argument("--text")
    verb("manual", "print the agent manual", "The skill an agent reads: the workflow and every message.")
    skill = verb("skill", "install the agent manual as the skill `cavitas`",
                 "Writes SKILL.md where Claude Code reads skills (~/.claude/skills/cavitas), or other agents "
                 "(--agents: ~/.agents/skills/cavitas), or under --dir.")
    skill.add_argument("action", choices=("install",))
    where = skill.add_mutually_exclusive_group()
    where.add_argument("--claude", action="store_true")
    where.add_argument("--agents", action="store_true")
    where.add_argument("--dir", type=Path)
    link = verb("link", "join the app's Workspace to a cloud cavitas, or end it",
                "HOST is a name of this account's SSH configuration (ssh HOST must work without a password): the app "
                "forwards that cloud's socket over SSH and the two Workspaces become one. --off ends a link (every "
                "link, with no HOST); with neither, says what the app is linked to.\n\nExample: cavitas link cluster")
    link.add_argument("host", nargs="?")
    link.add_argument("--off", action="store_true")
    verb("sessions", "every cavitas this machine can reach",
         "The app's links and, through each, the cloud's Workspaces, its linked Macs and its jobs; on a machine with "
         "no app, the cloud cavitas running there.")


def run(options: argparse.Namespace) -> int:
    """Run one app verb; a refusal is printed and becomes exit 2."""
    from . import cli

    cli._present = getattr(options, "present", None)
    try:
        return _VERBS[options.command](options)
    except Refused as refused:
        print(f"cavitas {options.command}: {refused.missing}\n  fix: {refused.fix}", file=sys.stderr)
        return REFUSED
    finally:
        cli._present = None


def _app(options: argparse.Namespace) -> dict[str, Any]:
    return one_app(getattr(options, "app", None))


def _ask(options: argparse.Namespace, method: str, params: dict[str, Any] | None = None) -> int:
    printed(ask_app(_app(options), method, {key: value for key, value in (params or {}).items() if value is not None}))
    return 0


def _absolute(path: str) -> str:
    return path if os.path.isabs(path) else os.path.join(os.getcwd(), path)


def _opened(options: argparse.Namespace) -> dict[str, Any]:
    """What ``open`` names: a file, or the address a notebook serves a view at (``View.open_link()``)."""
    address = options.path.startswith(("http://", "https://"))
    return {"path": options.path if address else _absolute(options.path), "split": options.split, "group": options.group,
            "topology": _absolute(options.topology) if options.topology else None}


def _launch(options: argparse.Namespace) -> int:
    mode = options.present or "quiet"
    running = apps(getattr(options, "app", None))
    if running:
        answer = ask_app(running[0], "app.present", {"mode": mode})
        printed({"pid": running[0].get("pid"), "already": True,
                 "present": answer.get("present") if isinstance(answer, dict) else None})
        return 0
    if sys.platform != "darwin":
        raise Refused("no cavitas app is running, and this cavitas starts it only on a Mac",
                      "open the cavitas app, or run the app's own cavitas launch")
    started = subprocess.run(["open", *(["-g"] if mode != "pop" else []), "-b", BUNDLE, "--args", "--present", mode],
                             capture_output=True, text=True)
    if started.returncode:
        raise Refused(f"the app did not start: {started.stderr.strip()}", "install the cavitas app in /Applications")
    for _ in range(80):
        found = apps()
        if found:
            ask_app(found[0], "app.state", {})  # answered only once the page listens
            printed({"pid": found[0].get("pid"), "present": mode})
            return 0
        time.sleep(0.25)
    raise Refused("the app started but did not answer within 20 s", "cavitas apps")


def _apps(options: argparse.Namespace) -> int:
    printed([{"pid": app.get("pid"), "title": app.get("title", "")} for app in apps(getattr(options, "app", None))])
    return 0


def _group(options: argparse.Namespace) -> int:
    link: dict[str, bool] = {}
    for word in options.links:
        key, equals, value = word.partition("=")
        if not equals or value not in ("on", "off", "true", "false"):
            raise Refused(f'"{word}" is not KEY=on|off, such as rotation=on', "cavitas group --help")
        if key not in LINKS:
            raise Refused(f'group links rotation, pan, zoom and playhead; not "{key}"', "cavitas group --help")
        link[key] = value in ("on", "true")
    if options.frames is None and not link:
        raise Refused("group was given nothing to change",
                      "cavitas group --frames normalize  # or rotation=on pan=off zoom=on playhead=on")
    return _ask(options, "group.set", {"distribution": options.frames, "link": link or None})


def manual() -> str:
    return MANUAL.read_text(encoding="utf-8")


def _manual(options: argparse.Namespace) -> int:
    sys.stdout.write(manual())
    return 0


def _skill(options: argparse.Namespace) -> int:
    home = Path.home()
    base = options.dir if options.dir else home / (".agents" if options.agents else ".claude") / "skills"
    folder = Path(base) / "cavitas"
    folder.mkdir(parents=True, exist_ok=True)
    for page in MANUAL.parent.glob("*.md"):
        (folder / page.name).write_bytes(page.read_bytes())
    printed({"installed": str(folder / "SKILL.md")})
    return 0


def _link(options: argparse.Namespace) -> int:
    if options.off:
        return _ask(options, "link.disconnect", {"host": options.host})
    if options.host:
        return _ask(options, "link.connect", {"host": options.host})
    return _ask(options, "link.state", {})


def _sessions(options: argparse.Namespace) -> int:
    """The app's links; with no app here, the cloud cavitas of this machine, asked on its own socket."""
    if apps(getattr(options, "app", None)):
        return _ask(options, "link.state", {})
    import glob
    import json
    from .app_socket import _Line

    folder = os.environ.get("CAVITAS_AGENT_DIR", os.path.join(os.path.expanduser("~"), ".cache", "cavitas", "agent"))
    for record in sorted(glob.glob(os.path.join(folder, "*-cloud.json"))):
        with open(record, encoding="utf-8") as handle:
            session = json.load(handle)
        line = _Line(session, timeout=10)
        try:
            line.send({"route": "sessions"})
            printed(line.receive())
        finally:
            line.close()
        return 0
    raise Refused("no cavitas app and no cloud cavitas runs on this machine",
                  "cavitas launch  # on a Mac; on a server, web/scripts/cloud-up.sh starts cloud cavitas")


_VERBS = {
    "launch": _launch, "apps": _apps,
    "present": lambda o: _ask(o, "app.present", {"mode": o.mode}),
    "open": lambda o: _ask(o, "tab.open", _opened(o)),
    "close": lambda o: _ask(o, "tab.close", {"pane": o.pane}),
    "focus": lambda o: _ask(o, "tab.focus", {"pane": o.pane}),
    "window": lambda o: _ask(o, "tab.window", {"pane": o.pane}),
    "windows": lambda o: _ask(o, "app.windows", {}),
    "split": lambda o: _ask(o, "group.split", {"pane": o.pane, "direction": o.direction}),
    "group": _group,
    "graphics": lambda o: _ask(o, "app.graphics", {}),
    "issue": lambda o: _ask(o, "app.issue", {"title": o.title, "text": o.text}),
    "measure": lambda o: _ask(o, "app.measure", {"pane": o.view, "frames": o.frames, "density": o.density,
                                                 "gesture": o.gesture, "cancel_after_ms": o.cancel_after,
                                                 "task_probe": o.task_probe,
                                                 "path": os.path.abspath(o.path) if o.path else None}),
    "manual": _manual, "skill": _skill, "sessions": _sessions, "link": _link,
}
