"""Pinned, serializable rules for deciding whether two atoms are bonded.

Bond perception is part of a cavity-search result: it decides which finite
components are guests, and therefore which atoms the tessellation sees.  A
named :class:`Bonding` value keeps that decision inspectable and replayable
instead of delegating it to whichever radius table a dependency happens to
ship today.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from functools import lru_cache
from hashlib import sha256 as _sha256
from importlib.resources import files
from itertools import combinations_with_replacement
from pathlib import Path
from typing import Any, Mapping

from .radii import DUMMY_SYMBOL, radii_table


BONDING_SCHEMA = 1
_RADIUS_LABELS = {
    "cordero-2008": "Cordero",
    "pymatgen-atomic": "pymatgen atomic",
}


class _FrozenPairs(dict[str, float]):
    """A dict-shaped public field that cannot invalidate its own digest."""

    def __reduce__(self) -> Any:
        # Dict's default unpickler inserts items through __setitem__, which is
        # intentionally forbidden. Construct the complete immutable value once.
        return type(self), (dict(self),)

    def _frozen(self, *_args: Any, **_kwargs: Any) -> None:
        raise TypeError("Bonding.pairs is frozen; construct a new Bonding value")

    __setitem__ = _frozen
    __delitem__ = _frozen
    clear = _frozen
    pop = _frozen
    popitem = _frozen
    setdefault = _frozen
    update = _frozen
    __ior__ = _frozen


def _symbol(value: Any) -> str:
    """Return an element symbol from a symbol, Element, Specie, or site."""
    if isinstance(value, str):
        return value
    symbol = getattr(value, "symbol", None)
    if symbol:
        return str(symbol)
    specie = getattr(value, "specie", None)
    if specie is not None and getattr(specie, "symbol", None):
        return str(specie.symbol)
    species = getattr(value, "species", None)
    if species:
        dominant, _occupancy = max(species.items(), key=lambda item: item[1])
        if getattr(dominant, "symbol", None):
            return str(dominant.symbol)
    raise TypeError(f"an element must be named by a symbol or site, not {type(value).__name__}")


def pair_key(first: Any, second: Any) -> str:
    """The canonical key for an unordered element pair, such as ``Ni-O``."""
    return "-".join(sorted((_symbol(first), _symbol(second))))


#: The shipped tables, read from :mod:`cavitas.radii`.
#:
#: They live there rather than here because the viewer draws from the covalent
#: one as well as bonding from it, and a table with two readers belongs with the
#: other sizes rather than inside the rule that happens to have needed it first.
_radii = radii_table


@lru_cache(maxsize=1)
def _vesta_pairs() -> dict[str, float]:
    from pymatgen.core import Element

    resource = files("cavitas").joinpath("data", "vesta-2019.json")
    payload = json.loads(resource.read_text(encoding="utf-8"))
    return {
        str(key): float(value)
        for key, value in payload["pairs"].items()
        if all(Element.is_valid_symbol(symbol) for symbol in str(key).split("-"))
    }


@lru_cache(maxsize=None)
def _is_metal(symbol: str) -> bool:
    from pymatgen.core import Element

    try:
        return bool(Element(symbol).is_metal)
    except ValueError as exc:
        raise ValueError(f"unknown element symbol {symbol!r}") from exc


@dataclass(frozen=True, slots=True)
class Bonding:
    """One complete and digestible bond-perception decision.

    Generated cutoffs are ``scale * (radius_a + radius_b) + offset``, floored
    at ``min_length``.  An entry in ``pairs`` is an absolute cutoff in
    angstroms and wins over that generated value, including for a metal pair.
    With ``metal_metal=False`` any other pair of metals has cutoff zero.

    Schema zero is reserved for reading recipes written before this object
    existed.  It reproduces their pymatgen hybrid rule and their 3.0 A search
    cap; new bonding files always use schema one.
    """

    schema: int = BONDING_SCHEMA
    radii: str = "cordero-2008"
    scale: float = 1.3
    offset: float = 0.0
    min_length: float = 0.4
    metal_metal: bool = False
    pairs: dict[str, float] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if self.schema not in {0, BONDING_SCHEMA}:
            raise ValueError(
                f"this bonding rule is schema {self.schema}; cavitas reads schema 0 and {BONDING_SCHEMA}"
            )
        # Loading here makes a misspelled table fail when the decision is made,
        # rather than much later when a structure happens to use it.
        _radii(self.radii)
        if self.scale < 0:
            raise ValueError("bonding scale must not be negative")
        if self.min_length <= 0:
            raise ValueError("bonding min_length must be positive")
        canonical: dict[str, float] = {}
        for raw_key, raw_value in self.pairs.items():
            pieces = str(raw_key).split("-")
            if len(pieces) != 2:
                raise ValueError(f"bonding pair {raw_key!r} must look like 'Ni-O'")
            first, second = pieces
            key = pair_key(first, second)
            # An absolute override does not need either radius. Validate the
            # symbols themselves, but allow VESTA's actinide entries beyond
            # the elements for which Cordero published a radius.
            _is_metal(first)
            _is_metal(second)
            value = float(raw_value)
            if value <= 0:
                raise ValueError(f"bonding pair {raw_key!r} must have a positive cutoff")
            if key in canonical and canonical[key] != value:
                raise ValueError(f"bonding pair {raw_key!r} is given twice with different cutoffs")
            canonical[key] = value
        object.__setattr__(self, "scale", float(self.scale))
        object.__setattr__(self, "offset", float(self.offset))
        object.__setattr__(self, "min_length", float(self.min_length))
        object.__setattr__(self, "pairs", _FrozenPairs(canonical))

    def cutoff(self, first: Any, second: Any) -> float:
        """Return this pair's absolute cutoff in angstroms, or zero if excluded."""
        first_symbol, second_symbol = _symbol(first), _symbol(second)
        if DUMMY_SYMBOL in (first_symbol, second_symbol):
            return 0.0
        key = pair_key(first_symbol, second_symbol)
        if key in self.pairs:
            value = self.pairs[key]
            return min(value, self.min_length) if self.schema == 0 else value
        if not self.metal_metal and _is_metal(first_symbol) and _is_metal(second_symbol):
            return 0.0
        table = _radii(self.radii)
        missing = [symbol for symbol in (first_symbol, second_symbol) if symbol not in table]
        if missing:
            raise ValueError(
                f"bonding radii {self.radii!r} have no value for {', '.join(dict.fromkeys(missing))}"
            )
        generated = self.scale * (table[first_symbol] + table[second_symbol]) + self.offset
        # The old public pair of floats silently stopped its neighbour search at
        # `bond_max_length`. Schema zero keeps that cap in `min_length`, a field
        # whose schema-one meaning is otherwise the lower bound.
        return min(generated, self.min_length) if self.schema == 0 else max(self.min_length, generated)

    def max_cutoff(self, elements: Any = None) -> float:
        """Largest cutoff for ``elements``, derived from this rule itself."""
        symbols = sorted(_radii(self.radii) if elements is None else {_symbol(value) for value in elements})
        values = [self.cutoff(first, second) for first, second in combinations_with_replacement(symbols, 2)]
        return max(values, default=0.0)

    def to_dict(self) -> dict[str, Any]:
        """Plain data in the canonical public schema."""
        return {
            "schema": self.schema,
            "radii": self.radii,
            "scale": self.scale,
            "offset": self.offset,
            "min_length": self.min_length,
            "metal_metal": self.metal_metal,
            "pairs": dict(self.pairs),
        }

    def to_json(self, *, indent: int | None = 2) -> str:
        """Serialize this decision; compact output is its digest input."""
        return json.dumps(self.to_dict(), indent=indent, sort_keys=True, separators=(",", ":") if indent is None else None)

    @classmethod
    def from_json(cls, text: str | bytes) -> "Bonding":
        """Read and validate one bonding document, refusing unknown fields."""
        payload = json.loads(text)
        if not isinstance(payload, Mapping):
            raise ValueError("a bonding document must be a JSON object")
        fields = {"schema", "radii", "scale", "offset", "min_length", "metal_metal", "pairs"}
        unknown = sorted(set(payload) - fields)
        if unknown:
            raise ValueError(f"unknown bonding fields: {', '.join(unknown)}")
        return cls(
            schema=int(payload.get("schema", BONDING_SCHEMA)),
            radii=str(payload.get("radii", "cordero-2008")),
            scale=float(payload.get("scale", 1.3)),
            offset=float(payload.get("offset", 0.0)),
            min_length=float(payload.get("min_length", 0.4)),
            metal_metal=bool(payload.get("metal_metal", False)),
            pairs=dict(payload.get("pairs") or {}),
        )

    @classmethod
    def read(cls, path: str | Path) -> "Bonding":
        """Read a bonding decision from ``path``."""
        return cls.from_json(Path(path).read_text(encoding="utf-8"))

    @property
    def sha256(self) -> str:
        """Digest over canonical JSON, independent of mapping insertion order."""
        return _sha256(self.to_json(indent=None).encode("utf-8")).hexdigest()

    @property
    def description(self) -> str:
        """Compact text for provenance displays."""
        label = _RADIUS_LABELS.get(self.radii, self.radii)
        rule = f"{label} × {self.scale:.2f}"
        if self.offset:
            rule += f" + {self.offset:.2f} Å"
        overrides = (
            f"{len(self.pairs)} pair cutoffs"
            if len(self.pairs) > 3
            else " · ".join(f"{key} {value:.2f} Å" for key, value in sorted(self.pairs.items()))
        )
        return " · ".join(value for value in (rule, overrides, f"{self.sha256[:4]}…") if value)

    @classmethod
    def vesta_2019(cls) -> "Bonding":
        """VESTA's 2019 pair table; unlisted pairs have no practical reach."""
        return cls(scale=0.0, min_length=0.01, pairs=_vesta_pairs())

    @classmethod
    def legacy_pymatgen(cls, *, tolerance: float = 0.2, max_length: float = 3.0) -> "Bonding":
        """The pre-schema pymatgen hybrid rule, only for recipe migration."""
        if tolerance < 0:
            raise ValueError("legacy bond tolerance must not be negative")
        if max_length <= 0:
            raise ValueError("legacy bond max length must be positive")
        resource = files("cavitas").joinpath("data", "pymatgen-bond-lengths.json")
        payload = json.loads(resource.read_text(encoding="utf-8"))
        scale = 1.0 + float(tolerance)
        pairs = {str(key): scale * float(value) for key, value in payload["pairs"].items()}
        return cls(
            schema=0,
            radii="pymatgen-atomic",
            scale=scale,
            offset=0.0,
            min_length=float(max_length),
            metal_metal=True,
            pairs=pairs,
        )


DEFAULT = Bonding()


def resolve_bonding(value: Bonding | str | Path | None) -> Bonding:
    """Resolve the public ``bonding=`` value, including a JSON file path."""
    if value is None:
        return DEFAULT
    if isinstance(value, Bonding):
        return value
    return Bonding.read(value)
