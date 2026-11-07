"""Every threshold the named checks apply, as one versioned value with a digest.

A finding is only as meaningful as the rule that raised it, so the rule travels with it: a report names the
policy's ``sha256``, and the same structure under the same policy always gives the same findings. The defaults are
MOFChecker's where MOFChecker has one (``mofchecker_data.py``); the MD thresholds are cavitas's own.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from hashlib import sha256 as _sha256
from typing import Any, Mapping

POLICY_SCHEMA = 1

_ALKALI_ALKALINE = "Li Na K Rb Cs Fr Be Mg Ca Sr Ba Ra".split()
_RARE_EARTH = "La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr".split()


def _mofchecker_metal_ranges() -> dict[str, tuple[int, int]]:
    """MOFChecker flags an alkali, alkaline-earth or rare-earth metal under four neighbours."""
    return {symbol: (4, 12) for symbol in _ALKALI_ALKALINE + _RARE_EARTH}


@dataclass(frozen=True, slots=True)
class CheckPolicy:
    """The thresholds of every named check.

    ``overlap_tolerance`` scales ``min(r1, r2)`` of the ``overlap_radii`` table: two sites closer than that overlap.
    ``maximum_coordination`` caps an element's bonds; with ``metal_bonds_excuse`` a site bonded to a metal is not
    held to it. ``carbon_bend_tolerance`` is how far from straight, in degrees, a two-bonded carbon may bend before
    it is missing a neighbour. ``metal_coordination`` gives a metal's possible bond counts, and
    ``default_metal_coordination`` those of any metal it does not name. ``stretch_factor`` times a bond's cutoff is
    the longest the bond may become in a later frame. ``evidence_limit`` is how many findings one check reports
    per frame before it reports only how many more there were.
    """

    schema: int = POLICY_SCHEMA
    overlap_tolerance: float = 1.0
    overlap_radii: str = "mofchecker"
    maximum_coordination: Mapping[str, int] = field(default_factory=lambda: {"C": 4, "N": 4})
    metal_bonds_excuse: bool = True
    carbon_bend_tolerance: float = 10.0
    metal_coordination: Mapping[str, tuple[int, int]] = field(default_factory=_mofchecker_metal_ranges)
    default_metal_coordination: tuple[int, int] = (1, 12)
    stretch_factor: float = 1.0
    evidence_limit: int = 50

    def __post_init__(self) -> None:
        if self.schema != POLICY_SCHEMA:
            raise ValueError(f"this check policy is schema {self.schema}; cavitas reads schema {POLICY_SCHEMA}")
        if self.overlap_radii not in {"mofchecker", "cordero-2008"}:
            raise ValueError(f"overlap_radii {self.overlap_radii!r} is not one of 'mofchecker', 'cordero-2008'")
        if self.overlap_tolerance <= 0 or self.stretch_factor <= 0:
            raise ValueError("overlap_tolerance and stretch_factor must be positive")
        if self.evidence_limit < 1:
            raise ValueError("evidence_limit must be at least 1")
        object.__setattr__(self, "maximum_coordination", {str(k): int(v) for k, v in self.maximum_coordination.items()})
        ranges = {str(k): _range(v, k) for k, v in self.metal_coordination.items()}
        object.__setattr__(self, "metal_coordination", ranges)
        object.__setattr__(self, "default_metal_coordination", _range(self.default_metal_coordination, "default"))

    def metal_range(self, symbol: str) -> tuple[int, int]:
        return self.metal_coordination.get(symbol, self.default_metal_coordination)

    def to_dict(self) -> dict[str, Any]:
        return {
            "schema": self.schema,
            "overlap_tolerance": self.overlap_tolerance,
            "overlap_radii": self.overlap_radii,
            "maximum_coordination": dict(sorted(self.maximum_coordination.items())),
            "metal_bonds_excuse": self.metal_bonds_excuse,
            "carbon_bend_tolerance": self.carbon_bend_tolerance,
            "metal_coordination": {key: list(value) for key, value in sorted(self.metal_coordination.items())},
            "default_metal_coordination": list(self.default_metal_coordination),
            "stretch_factor": self.stretch_factor,
            "evidence_limit": self.evidence_limit,
        }

    def to_json(self, *, indent: int | None = 2) -> str:
        separators = (",", ":") if indent is None else None
        return json.dumps(self.to_dict(), indent=indent, sort_keys=True, separators=separators)

    @classmethod
    def from_json(cls, text: str | bytes) -> "CheckPolicy":
        payload = json.loads(text)
        if not isinstance(payload, Mapping):
            raise ValueError("a check policy must be a JSON object")
        unknown = sorted(set(payload) - set(cls.__dataclass_fields__))
        if unknown:
            raise ValueError(f"unknown check policy fields: {', '.join(unknown)}")
        return cls(**payload)

    @property
    def sha256(self) -> str:
        return _sha256(self.to_json(indent=None).encode("utf-8")).hexdigest()


def _range(value: Any, name: str) -> tuple[int, int]:
    low, high = (int(bound) for bound in value)
    if not 0 <= low <= high:
        raise ValueError(f"metal coordination for {name} must be (lowest, highest) with 0 <= lowest <= highest")
    return low, high


DEFAULT_POLICY = CheckPolicy()
