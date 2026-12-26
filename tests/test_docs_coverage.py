"""Every name a person or an agent can call is defined in the docs, with every parameter it takes.

Three surfaces, each with one place its definitions live:

- Python: every name in ``cavitas.__all__`` and in each subpackage's public list, and every public method and property
  of those classes, of ``view.agent`` and of the page ``cavitas.stills`` opens, has an entry in the "Public API"
  section of ``docs/reference.md``: a heading ``#### `name``` for a name, a table row ``| `Owner.member...`` for a
  member. The entry names every parameter the code takes.
- The shell: every ``cavitas`` verb, the bare ``cavitas PATH ...`` form and ``python -m cavitas.export_ppt_models``
  have a heading ``#### `cavitas VERB``` in the "Every verb" section of ``docs/agent.md``, naming every flag and
  positional the parser takes.
- The page: every member of ``window.cavitas`` (``web/src/lib/automation.ts``, ``Automation``) and of a split page's
  handle has a row ``| `name...`` in the "The page handle" section of ``docs/agent.md``, naming every parameter.

A new public name, member, verb, flag or handle method without its entry fails here, naming it.
"""

from __future__ import annotations

import argparse
import dataclasses
import importlib
import inspect
import re
from pathlib import Path

import cavitas

ROOT = Path(__file__).resolve().parents[1]
REFERENCE = ROOT / "docs" / "reference.md"
AGENT = ROOT / "docs" / "agent.md"
AUTOMATION = ROOT / "web" / "src" / "lib" / "automation.ts"
SPLIT_SHELL = ROOT / "web" / "src" / "html-main.tsx"
#: The subpackages ``cavitas`` reaches by attribute, each with its own public list.
SUBPACKAGES = ("agent", "cavity", "checks", "export", "features", "figures", "settings", "studio")
#: The handle a split page puts on ``window.cavitas``, beside each pane's own (``web/src/html-main.tsx``).
SPLIT_HANDLE = ("panes", "start", "timeline")


def _section(text: str, heading: str) -> str:
    """The body of the ``## heading`` section, up to the next heading of that level."""
    start = text.index(f"\n## {heading}\n")
    end = text.find("\n## ", start + 1)
    return text[start:] if end < 0 else text[start:end]


def _headed_entries(section: str) -> dict[str, str]:
    """Each ``#### `name``` heading's text, up to the next heading of any level."""
    entries: dict[str, str] = {}
    pieces = re.split(r"\n(?=#{2,4} )", section)
    for piece in pieces:
        match = re.match(r"#### `([^`]+)`", piece)
        if match:
            entries[match.group(1)] = piece
    return entries


def _row_entries(section: str) -> dict[str, str]:
    """Each table row whose first cell is code, by the name before its parenthesis: ``| `View.export(path)` |``."""
    entries: dict[str, str] = {}
    for line in section.splitlines():
        match = re.match(r"\| `([^`(]+?)(?:\(.*?\))?`", line)
        if match:
            entries.setdefault(match.group(1), line)
    return entries


def _public_module_names(module) -> list[str]:
    listed = getattr(module, "__all__", None)
    if listed is not None:
        return list(listed)
    names = []
    for name, value in vars(module).items():
        if name.startswith("_") or inspect.ismodule(value):
            continue
        if getattr(value, "__module__", None) == module.__name__ or (name.isupper() and not callable(value)):
            names.append(name)
    return names


def python_names() -> dict[str, object]:
    """Every documented name: ``cavitas``'s by itself, a subpackage's not already at the top as ``sub.name``."""
    names: dict[str, object] = {}
    for name in cavitas.__all__:
        names[name] = getattr(cavitas, name)
    top = set()
    for value in names.values():
        top.add(id(value))
    for subpackage in SUBPACKAGES:
        module = importlib.import_module(f"cavitas.{subpackage}")
        for name in _public_module_names(module):
            value = getattr(module, name)
            if name in cavitas.__all__ and getattr(cavitas, name) is value:
                continue
            if inspect.isclass(value) and id(value) in top:
                continue
            names[f"{subpackage}.{name}"] = value
    return names


def _owners() -> dict[str, type]:
    """Every class whose members are documented, by the name a reader writes before the dot."""
    from cavitas.agent.channel import ViewAgent
    from cavitas.studio.still_page import Stills

    owners: dict[str, type] = {}
    for name, value in python_names().items():
        if inspect.isclass(value) and value is not ViewAgent:
            owners[name] = value
    owners["view.agent"] = ViewAgent
    owners["Stills"] = Stills
    return owners


def class_members(owner: type) -> dict[str, list[str]]:
    """The public methods and properties ``owner`` and its cavitas bases define, with the parameters a caller passes;
    dataclass fields are the class's own signature."""
    fields = set()
    if dataclasses.is_dataclass(owner):
        for field in dataclasses.fields(owner):
            fields.add(field.name)
    found: dict[str, list[str]] = {}
    for klass in reversed(owner.__mro__):
        if not klass.__module__.startswith("cavitas"):
            continue
        for name, raw in vars(klass).items():
            if name.startswith("_") or name in fields:
                continue
            if isinstance(raw, property):
                found[name] = []
            elif isinstance(raw, (staticmethod, classmethod)):
                found[name] = _parameters(getattr(owner, name))
            elif inspect.isfunction(raw):
                found[name] = _parameters(raw, bound=True)
    return found


def _parameters(value: object, bound: bool = False) -> list[str]:
    """The parameter names a reader must see in an entry, ``**options`` written with its stars; a method ``bound``
    to an instance leaves out its first."""
    if not callable(value):
        return []
    if inspect.isclass(value) and issubclass(value, BaseException):
        return []
    try:
        signature = inspect.signature(value)
    except (TypeError, ValueError):
        return []
    names = []
    for position, parameter in enumerate(signature.parameters.values()):
        if parameter.name in ("self", "cls") or (bound and position == 0):
            continue
        if parameter.kind is parameter.VAR_KEYWORD:
            names.append(f"**{parameter.name}")
        elif parameter.kind is parameter.VAR_POSITIONAL:
            names.append(f"*{parameter.name}")
        else:
            names.append(parameter.name)
    return names


def _names_missing(entry: str, parameters: list[str]) -> list[str]:
    missing = []
    for name in parameters:
        if not re.search(rf"(?<![\w]){re.escape(name)}(?![\w])", entry):
            missing.append(name)
    return missing


def _public_api() -> str:
    return _section(REFERENCE.read_text(encoding="utf-8"), "Public API")


def test_every_python_name_has_an_entry_naming_its_parameters():
    entries = _headed_entries(_public_api())
    missing, unnamed = [], []
    for name, value in python_names().items():
        if name not in entries:
            missing.append(name)
            continue
        absent = _names_missing(entries[name], _parameters(value))
        if absent:
            unnamed.append(f"{name}: {', '.join(absent)}")
    assert missing == [], f"no '#### `name`' entry in docs/reference.md's Public API for: {', '.join(missing)}"
    assert unnamed == [], "entries that leave out parameters: " + "; ".join(unnamed)


def test_every_public_member_has_a_row_naming_its_parameters():
    rows = _row_entries(_public_api())
    missing, unnamed = [], []
    for owner_name, owner in _owners().items():
        for member, parameters in class_members(owner).items():
            qualified = f"{owner_name}.{member}"
            if qualified not in rows:
                missing.append(qualified)
                continue
            absent = _names_missing(rows[qualified], parameters)
            if absent:
                unnamed.append(f"{qualified}: {', '.join(absent)}")
    assert missing == [], f"no '| `Owner.member` |' row in docs/reference.md's Public API for: {', '.join(missing)}"
    assert unnamed == [], "rows that leave out parameters: " + "; ".join(unnamed)


def _subparsers(parser: argparse.ArgumentParser) -> dict[str, argparse.ArgumentParser]:
    for action in parser._actions:
        if isinstance(action, argparse._SubParsersAction):
            return dict(action.choices)
    return {}


def _words(parser: argparse.ArgumentParser) -> list[tuple[str, ...]]:
    """Every argument a verb takes, as its spellings (a flag and its aliases, such as ``--view`` and ``--pane``, or a
    positional's name as the usage line writes it); an entry names at least one spelling of each."""
    words: list[tuple[str, ...]] = []
    for action in parser._actions:
        if isinstance(action, argparse._HelpAction):
            continue
        if isinstance(action, argparse._SubParsersAction):
            for name, inner in action.choices.items():
                words.append((name,))
                words.extend(_words(inner))
            continue
        if action.option_strings:
            words.append(tuple(action.option_strings))
        else:
            metavar = action.metavar if isinstance(action.metavar, str) else action.dest
            words.append((metavar,))
    return words


def command_lines() -> dict[str, list[tuple[str, ...]]]:
    """Every shell command, by the heading its entry carries, with the words its entry must name."""
    from cavitas.__main__ import _side_by_side_parser
    from cavitas.cli_parser import _parser
    from cavitas.studio.ppt_models import _parser as ppt_parser

    commands = {}
    for verb, parser in _subparsers(_parser()).items():
        commands[f"cavitas {verb}"] = _words(parser)
    commands["cavitas PATH"] = _words(_side_by_side_parser())
    commands["python -m cavitas.export_ppt_models"] = _words(ppt_parser())
    return commands


def test_every_shell_verb_has_an_entry_naming_its_flags():
    entries = _headed_entries(_section(AGENT.read_text(encoding="utf-8"), "Every verb"))
    missing, unnamed = [], []
    for command, words in command_lines().items():
        if command not in entries:
            missing.append(command)
            continue
        absent = []
        for spellings in words:
            named = False
            for word in spellings:
                if re.search(rf"(?<![\w-]){re.escape(word)}(?![\w-])", entries[command], flags=re.IGNORECASE):
                    named = True
            if not named:
                absent.append(" / ".join(spellings))
        if absent:
            unnamed.append(f"{command}: {', '.join(absent)}")
    assert missing == [], f"no '#### `cavitas VERB`' entry in docs/agent.md's Every verb for: {', '.join(missing)}"
    assert unnamed == [], "verb entries that leave out flags: " + "; ".join(unnamed)


def handle_members() -> dict[str, list[str]]:
    """Every member of ``window.cavitas``, a scene's and a split page's, with its parameter names."""
    source = AUTOMATION.read_text(encoding="utf-8")
    body = source[source.index("export interface Automation {"):]
    body = body[: body.index("\n}\n")]
    members: dict[str, list[str]] = {}
    for line in body.splitlines():
        match = re.match(r"  (?:readonly )?(\w+)(\(([^)]*)\))?\??:", line)
        if not match:
            continue
        parameters = []
        for piece in (match.group(3) or "").split(","):
            name = piece.split(":")[0].strip().rstrip("?")
            if name:
                parameters.append(name)
        members[match.group(1)] = parameters
    shell = SPLIT_SHELL.read_text(encoding="utf-8")
    for name in SPLIT_HANDLE:
        assert re.search(rf"\b{name}\b", shell), f"the split page's handle no longer has {name}; update SPLIT_HANDLE"
        members.setdefault(name, [])
    return members


def test_every_page_handle_member_has_a_row_naming_its_parameters():
    rows = _row_entries(_section(AGENT.read_text(encoding="utf-8"), "The page handle"))
    missing, unnamed = [], []
    for name, parameters in handle_members().items():
        if name not in rows:
            missing.append(name)
            continue
        absent = _names_missing(rows[name], parameters)
        if absent:
            unnamed.append(f"{name}: {', '.join(absent)}")
    assert missing == [], f"no '| `name` |' row in docs/agent.md's The page handle for: {', '.join(missing)}"
    assert unnamed == [], "handle rows that leave out parameters: " + "; ".join(unnamed)
