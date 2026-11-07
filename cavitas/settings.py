"""The settings component, read from Python (spec/settings/component.md).

Every setting is declared once, in ``web/src/settings/``. The ``web/`` build writes that declaration out as
``settings.schema.json`` beside the viewer bundle: each key's type, default, scope (*figure*, *opening*, *live*),
place (*scene*, *workspace*, *machine*) and Python keyword. This module reads that file, so Python keeps no list of
its own, and answers the questions the link and the agents ask:

- which keys exist, where each lives, and which travel to another machine (:func:`travels`, :func:`travelling_keys`);
- whether a partial record from any door is good, all of it or none (:func:`check`);
- who set a setting and when, with newest-wins merging across peers (:class:`Ledger`), on the same hybrid logical
  clock as ``web/src/settings/clock.ts``.

It imports nothing of studio, cavity or agent; they import it.

>>> from cavitas import settings
>>> settings.travels("atomScale"), settings.travels("panelWidth")
(True, False)
>>> settings.check({"atomScale": 0.7}).values
{'atomScale': 0.7}
"""

from __future__ import annotations

import json
import math
import re
import time
from collections.abc import Mapping
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal

#: The built declaration. It ships beside the bundle because the package cannot run vite at import time.
SCHEMA_PATH = Path(__file__).with_name("studio") / "assets" / "settings.schema.json"

Door = Literal["panel", "python", "agent", "remembered", "link"]
Place = Literal["scene", "workspace", "machine"]
Scope = Literal["figure", "opening", "live"]

#: The doors that carry what another build wrote: a key unknown here is kept apart and passed on, not refused.
_DOORS_THAT_KEEP_UNKNOWN = frozenset({"link", "remembered"})


@lru_cache(maxsize=1)
def schema() -> dict[str, Any]:
    """The whole built declaration, as JSON Schema."""
    return json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))


def _rules() -> dict[str, dict[str, Any]]:
    return schema()["properties"]


def keys() -> list[str]:
    """Every setting, in the order the declaration names them."""
    return list(_rules())


def is_setting(key: str) -> bool:
    return key in _rules()


def scope(key: str) -> Scope:
    """What a device remembers of it and whether it reaches the device's other viewers."""
    return _rules()[key]["scope"]


def place(key: str) -> Place:
    """Where it lives once machines are linked: with the scene, the Workspace, or the machine."""
    return _rules()[key]["place"]


def travels(key: str) -> bool:
    """Whether a change to it crosses the link. A key this build does not know is not answered here: False."""
    rule = _rules().get(key)
    return rule is not None and rule["place"] in ("scene", "workspace")


def travelling_keys() -> list[str]:
    """Every key that crosses the link, in declaration order."""
    return [key for key in keys() if travels(key)]


def python_name(key: str) -> str:
    """The setting's one Python keyword."""
    return _rules()[key]["python"]


def by_python_name() -> dict[str, str]:
    """Each Python keyword, and the setting it names."""
    return {rule["python"]: key for key, rule in _rules().items()}


def defaults() -> dict[str, Any]:
    """The value each setting opens on."""
    return {key: rule["default"] for key, rule in _rules().items()}


# ------------------------------------------------------------------------------------------------ validation ---


@dataclass(frozen=True)
class Refusal:
    """One key refused, and why."""

    key: str
    reason: str

    def __str__(self) -> str:
        return f"{self.key}: {self.reason}" if self.key else self.reason


@dataclass(frozen=True)
class Checked:
    """A record checked at a door: every value good (``ok``), or every bad key named in ``refused``."""

    values: dict[str, Any] = field(default_factory=dict)
    unknown: dict[str, Any] = field(default_factory=dict)
    refused: tuple[Refusal, ...] = ()

    @property
    def ok(self) -> bool:
        return not self.refused

    def raise_if_refused(self) -> dict[str, Any]:
        """The values, or :class:`SettingsRefused` naming every bad key."""
        if self.refused:
            raise SettingsRefused(self.refused)
        return self.values


class SettingsRefused(ValueError):
    """A record refused whole, naming each key and why."""

    def __init__(self, refused: tuple[Refusal, ...]):
        self.refused = refused
        super().__init__("; ".join(str(refusal) for refusal in refused))


def _number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


_TYPES = {
    "string": lambda value: isinstance(value, str),
    "boolean": lambda value: isinstance(value, bool),
    "null": lambda value: value is None,
    "number": _number,
    "integer": lambda value: _number(value) and float(value).is_integer(),
    "object": lambda value: isinstance(value, Mapping),
    "array": lambda value: isinstance(value, (list, tuple)),
}


def _why_not(value: Any, rule: Mapping[str, Any], at: str = "") -> str | None:
    """Why ``value`` does not fit one JSON Schema ``rule`` (the subset the declaration writes), or None."""
    where = f"{at}: " if at else ""
    if "anyOf" in rule:
        reasons = [_why_not(value, option, at) for option in rule["anyOf"]]
        if any(reason is None for reason in reasons):
            return None
        return " or ".join(dict.fromkeys(reason for reason in reasons if reason))
    kind = rule.get("type")
    kinds = kind if isinstance(kind, list) else [kind] if kind is not None else []
    if kinds and not any(_TYPES[name](value) for name in kinds):
        return f"{where}expected {' or '.join(kinds)}, not {value!r}"
    if isinstance(kind, list):  # a nullable scalar: the type was the whole rule's question
        kind = next((name for name in kinds if _TYPES[name](value)), None)
    if "enum" in rule and value not in rule["enum"]:
        return f"{where}expected one of {', '.join(repr(choice) for choice in rule['enum'])}, not {value!r}"
    if _number(value):
        if "minimum" in rule and value < rule["minimum"]:
            return f"{where}must be at least {rule['minimum']}, not {value!r}"
        if "maximum" in rule and value > rule["maximum"]:
            return f"{where}must be at most {rule['maximum']}, not {value!r}"
        if "exclusiveMinimum" in rule and value <= rule["exclusiveMinimum"]:
            return f"{where}must be more than {rule['exclusiveMinimum']}, not {value!r}"
    if isinstance(value, str) and "pattern" in rule and not re.search(rule["pattern"], value):
        return f"{where}must match {rule['pattern']}, not {value!r}"
    if kind == "array":
        if "minItems" in rule and len(value) < rule["minItems"]:
            return f"{where}needs at least {rule['minItems']} items, not {len(value)}"
        if "maxItems" in rule and len(value) > rule["maxItems"]:
            return f"{where}takes at most {rule['maxItems']} items, not {len(value)}"
        prefix = rule.get("prefixItems", [])
        for index, entry in enumerate(value):
            item = prefix[index] if index < len(prefix) else rule.get("items", True)
            if item is False:
                return f"{where}takes {len(prefix)} items, not {len(value)}"
            if isinstance(item, Mapping):
                reason = _why_not(entry, item, f"{at}.{index}" if at else str(index))
                if reason:
                    return reason
    if kind == "object":
        properties = rule.get("properties", {})
        for name in rule.get("required", ()):
            if name not in value:
                return f"{where}{name} is required"
        for name, entry in value.items():
            if name not in properties:
                if rule.get("additionalProperties", True) is False:
                    return f"{where}{name} is not a field here"
                continue
            reason = _why_not(entry, properties[name], f"{at}.{name}" if at else name)
            if reason:
                return reason
    return None


def check_value(key: str, value: Any) -> Refusal | None:
    """One value against its key's declaration: None when it fits."""
    rule = _rules().get(key)
    if rule is None:
        return Refusal(key, "not a setting")
    reason = _why_not(value, rule)
    return Refusal(key, reason) if reason else None


def check(record: Any, door: Door = "python") -> Checked:
    """A partial record from any door: all of it applied, or none of it with every bad key named.

    A key this build does not declare is refused from the panel, Python or an agent, and kept apart in
    ``unknown`` from the link and a remembered record. The values come back as given.
    """
    if not isinstance(record, Mapping):
        return Checked(refused=(Refusal("", "settings must be given as a mapping of key and value"),))
    values: dict[str, Any] = {}
    unknown: dict[str, Any] = {}
    refused: list[Refusal] = []
    for key, value in record.items():
        if not is_setting(key):
            if door in _DOORS_THAT_KEEP_UNKNOWN:
                unknown[key] = value
            else:
                refused.append(Refusal(key, "not a setting"))
            continue
        refusal = check_value(key, value)
        if refusal:
            refused.append(refusal)
        else:
            values[key] = value
    if refused:
        return Checked(refused=tuple(refused))
    return Checked(values=values, unknown=unknown)


# ------------------------------------------------------------------------------------- clock and provenance ---


def stamp_key(stamp: Mapping[str, Any]) -> tuple[float, int, str]:
    """A stamp ``{t, c, peer}`` as what orders it: the time, the counter, then the peer (``clock.ts``'s ``compare``)."""
    return (stamp["t"], stamp["c"], stamp["peer"])


class Clock:
    """A hybrid logical clock for one peer: never backwards, never behind a stamp it has received."""

    def __init__(self, peer: str, now: float | None = None):
        self.peer = peer
        self.last = {"t": _now(now), "c": 0, "peer": peer}

    def tick(self, now: float | None = None) -> dict[str, Any]:
        t = max(self.last["t"], _now(now))
        c = self.last["c"] + 1 if t == self.last["t"] else 0
        self.last = {"t": t, "c": c, "peer": self.peer}
        return self.last

    def receive(self, seen: Mapping[str, Any], now: float | None = None) -> None:
        own = self.last
        t = max(own["t"], seen["t"], _now(now))
        if t == own["t"] and t == seen["t"]:
            c = max(own["c"], seen["c"]) + 1
        elif t == own["t"]:
            c = own["c"] + 1
        elif t == seen["t"]:
            c = seen["c"] + 1
        else:
            c = 0
        self.last = {"t": t, "c": c, "peer": self.peer}


def _now(now: float | None) -> float:
    return math.floor(time.time() * 1000) if now is None else now


def _well_formed(record: Any) -> bool:
    if not isinstance(record, Mapping) or "value" not in record:
        return False
    at = record.get("at")
    return (
        isinstance(at, Mapping) and _number(at.get("t")) and _number(at.get("c")) and isinstance(at.get("peer"), str)
        and isinstance(record.get("side"), str) and isinstance(record.get("who"), str)
    )


def byline(side: str, who: str) -> str:
    return f"{who} on {side}"


@dataclass(frozen=True)
class MergeReport:
    applied: dict[str, Any]
    not_applied: tuple[Refusal, ...] = ()
    refused: tuple[Refusal, ...] = ()


class Ledger:
    """Each setting's value, who set it and the stamp, with newest-wins merging (``provenance.ts``'s twin).

    Records are plain JSON, the same shape on both sides of the link:
    ``{"value": ..., "at": {"t", "c", "peer"}, "by": "who on side", "side": ..., "who": ...}``.
    """

    def __init__(self, peer: str, now: float | None = None):
        self.clock = Clock(peer, now)
        self._known: dict[str, dict[str, Any]] = {}
        self._foreign: dict[str, dict[str, Any]] = {}

    def set(self, changes: Any, side: str, who: str, door: Door = "python", now: float | None = None) -> dict[str, dict]:
        """A change made on this side: every value under one new stamp, or :class:`SettingsRefused`."""
        if door == "link":
            raise ValueError("a change from the link is received, not set")
        checked = check(changes, door)
        checked.raise_if_refused()
        at = dict(self.clock.tick(now))
        records = {}
        for key, value in checked.values.items():
            records[key] = self._known[key] = _record(value, at, side, who)
        for key, value in checked.unknown.items():
            records[key] = self._foreign[key] = _record(value, at, side, who)
        return records

    def receive(self, incoming: Mapping[str, Any], now: float | None = None) -> MergeReport:
        """Records from another peer: validated together, then each key keeps the newer record."""
        malformed = tuple(Refusal(key, "not a stamped record (value, at {t, c, peer}, side, who)")
                          for key, record in incoming.items() if not _well_formed(record))
        if malformed:
            return MergeReport(applied={}, refused=malformed)
        checked = check({key: record["value"] for key, record in incoming.items() if travels(key)}, "link")
        if not checked.ok:
            return MergeReport(applied={}, refused=checked.refused)
        applied: dict[str, Any] = {}
        not_applied: list[Refusal] = []
        for key, record in incoming.items():
            self.clock.receive(record["at"], now)
            record = {**record, "by": record.get("by") or byline(record["side"], record["who"])}
            if not is_setting(key):
                mine = self._foreign.get(key)
                if mine is None or stamp_key(record["at"]) > stamp_key(mine["at"]):
                    self._foreign[key] = record
                not_applied.append(Refusal(key, "not a setting this build knows; kept and passed on"))
                continue
            if not travels(key):
                not_applied.append(Refusal(key, "stays with the machine it is set on"))
                continue
            mine = self._known.get(key)
            if mine is None or stamp_key(record["at"]) > stamp_key(mine["at"]):
                self._known[key] = record
                before = mine["value"] if mine is not None else _rules()[key]["default"]
                if before != record["value"]:
                    applied[key] = record["value"]
        return MergeReport(applied=applied, not_applied=tuple(not_applied))

    def outgoing(self) -> dict[str, dict]:
        """What crosses the link from here: travelling keys set here, and every unknown key."""
        out = {key: record for key, record in self._known.items() if travels(key)}
        out.update(self._foreign)
        return out

    def values(self) -> dict[str, Any]:
        return {key: record["value"] for key, record in self._known.items()}

    def why(self, key: str) -> dict[str, Any]:
        """Why a setting is what it is: its value, who set it and when, or that nobody has."""
        if not is_setting(key):
            record = self._foreign.get(key)
            if record is None:
                return {"key": key, "value": None, "source": "default", "applied": False}
            return {"key": key, "value": record["value"], "source": "set", "applied": False, "record": record}
        record = self._known.get(key)
        if record is None:
            return {"key": key, "value": _rules()[key]["default"], "source": "default", "applied": True}
        return {"key": key, "value": record["value"], "source": "set", "applied": True, "record": record}


def _record(value: Any, at: dict[str, Any], side: str, who: str) -> dict[str, Any]:
    return {"value": value, "at": at, "by": byline(side, who), "side": side, "who": who}
