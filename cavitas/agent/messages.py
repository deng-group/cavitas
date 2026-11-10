"""The messages that need no page, and the table that names every message of the set.

``view.capture`` draws the view as the page holds it (frame, camera, settings, annotations) through the exact still
path :func:`cavitas.stills` already is. ``checks.run`` hands the view to ``cavitas.checks``. ``signoff.record`` writes
one JSON record of who decided what about which run, looking at what.
"""

from __future__ import annotations

import base64
import getpass
import json
import re
import time
from pathlib import Path
from typing import Any

from .errors import Refused
from .identity import Selection

DEFAULT_SHOT = (1200, 900)
SIGNOFF_SCHEMA = "cavitas-signoff/1"


def dispatch(agent: Any, method: str, params: dict[str, Any]) -> Any:
    if method == "view.layers":
        return agent.layers(**_only(params, ("operation", "id", "description", "patch"), method))
    if method == "view.state":
        return agent.state()
    if method == "view.set":
        return agent.set(**_only(params, ("frame", "camera", "settings", "options"), method))
    if method == "view.keywords":
        return {"keywords": agent.keywords()}
    if method == "view.show":
        return agent.show(**_only(params, ("selections", "mode"), method))
    if method == "view.annotate":
        return agent.annotate(**_only(params, ("arrows", "text", "atom_text"), method))
    if method == "view.covering":
        return agent.covering(**_only(params, ("target", "margin", "margin_angstrom"), method))
    if method == "view.capture":
        png = agent.capture(_size(params.get("size")))
        return {"png": base64.b64encode(png).decode("ascii"), "bytes": len(png)}
    if method == "selection.get":
        return {"selections": [atom.to_json() for atom in agent.selection()]}
    if method == "checks.run":
        return {"findings": agent.checks(params.get("names"))}
    if method == "signoff.record":
        return agent.signoff(**_only(params, ("decision", "note", "out"), method))
    raise Refused(f"no message is called {method!r}", "cavitas --help  # lists the verbs")


def _only(params: dict[str, Any], names: tuple[str, ...], method: str) -> dict[str, Any]:
    unknown = sorted(set(params) - set(names))
    if unknown:
        raise Refused(f"{method} takes {', '.join(names)}; not {', '.join(unknown)}", "cavitas COMMAND --help")
    return params


def _size(size: Any) -> tuple[int, int] | None:
    if size is None:
        return None
    if isinstance(size, str):
        match = re.fullmatch(r"(\d+)x(\d+)", size.strip().lower())
        if match is None:
            raise Refused(f"a size is WIDTHxHEIGHT in pixels, such as 1200x900; not {size!r}", "cavitas shot --help")
        return int(match[1]), int(match[2])
    width, height = size
    return int(width), int(height)


def capture(agent: Any, size: tuple[int, int] | None) -> bytes:
    """The view as its page holds it, drawn exactly at ``size`` CSS pixels."""
    from .target import need

    stills, View = need("stills"), need("View")

    shown = agent.state()
    view = agent.view
    document = dict(view.document)
    if shown.get("camera"):
        document["camera"] = {key: shown["camera"][key] for key in ("angles", "offset", "zoom") if key in shown["camera"]}
    document["style"] = {**document.get("style", {}), **(shown.get("settings") or {})}
    if agent.picked:
        document["picked"] = [{"site": atom.site, "image": list(atom.image)} for atom in agent.picked]
    copy = View._from_document(document, selection=view.selection, structure=view.structure)
    frame = shown["frame"] if shown["frames"] > 1 else None
    with stills(copy, size=size or DEFAULT_SHOT, frame=frame, **agent.marks) as page:
        return page.still(transparent=False)


def run_checks(agent: Any, names: list[str] | None) -> list[dict[str, Any]]:
    """``cavitas.checks.run(view, names=...)``, its evidence named as selections of this run."""
    found = checks_module().run(agent.view, names=names)
    return [{**dict(finding), "evidence": [_evidence(agent, item) for item in dict(finding).get("evidence", [])]}
            for finding in found]


def checks_module() -> Any:
    """``cavitas.checks``, or a refusal naming it."""
    try:
        from .. import checks
    except ImportError:
        raise Refused("checks.run needs the module cavitas.checks, which this installation does not have",
                      "pip install --upgrade cavitas  # cavitas.checks ships with it once it is released") from None
    if not callable(getattr(checks, "run", None)):
        raise Refused("cavitas.checks has no run(view, names=...) to call", "pip install --upgrade cavitas")
    return checks


def _evidence(agent: Any, item: Any) -> dict[str, Any]:
    if isinstance(item, Selection):
        return item.to_json()
    if isinstance(item, int):
        return Selection(agent.run, agent.frame, item).to_json()
    record = dict(item)
    return Selection(agent.run, int(record.get("frame", agent.frame)), int(record["site"]),
                     tuple(record.get("image", (0, 0, 0)))).to_json()  # type: ignore[arg-type]


def signoff(agent: Any, decision: str, note: str, out: str | None) -> dict[str, Any]:
    """Write who decided what, when, about which run, looking at which view, having seen which findings."""
    from ..config import signoff_directory
    from .hub import host_name

    if not str(decision).strip():
        raise Refused("a sign-off records a decision", "cavitas signoff --decision accept --note '...'")
    shown = agent.state()
    when = time.strftime("%Y-%m-%dT%H:%M:%S%z")
    record = {"schema": SIGNOFF_SCHEMA, "who": getpass.getuser(), "host": host_name(), "when": when,
              "decision": str(decision), "note": str(note), "run": agent.run,
              "source": agent.view.document.get("source"), "view": shown, "findings": agent.findings}
    path = Path(out).expanduser() if out else signoff_directory() / f"{time.strftime('%Y%m%dT%H%M%S')}-{agent.run[:12]}.json"
    path = path.resolve()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    return {"path": str(path), "record": record}
