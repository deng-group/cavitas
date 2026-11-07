"""A large scene's sites, bonds and polyhedra held as columns, read as records.

At ten million sites a dict per site, per bond and per polyhedron is tens of
gigabytes of Python objects. A document of :data:`RECORDS_FROM_SITES` sites or
more holds these instead: each is a sequence whose item ``i`` is the record a
small document holds at ``i``, made when asked for, so ``document["sites"][i]``
and ``for bond in document["bonds"]`` read as they always did. The packer reads
their columns directly (`document_codec.py`). A record handed out is a copy:
writing into it changes nothing in the document.
"""

from __future__ import annotations

import threading
from collections.abc import Callable, Sequence
from typing import Any

import numpy as np

#: The size from which a scene's records are held as columns: the size from which the page carries them as columns.
RECORDS_FROM_SITES = 10_000


class _Records(Sequence):
    count: int

    def __len__(self) -> int:
        return self.count

    def __getitem__(self, index: Any) -> Any:
        if isinstance(index, slice):
            return [self._record(at) for at in range(*index.indices(self.count))]
        at = int(index)
        if at < 0:
            at += self.count
        if not 0 <= at < self.count:
            raise IndexError(f"record {index} of {self.count}")
        return self._record(at)

    def __iter__(self) -> Any:
        return (self._record(at) for at in range(self.count))

    def __eq__(self, other: Any) -> bool:
        return isinstance(other, Sequence) and len(other) == self.count and all(a == b for a, b in zip(self, other))

    def __repr__(self) -> str:
        return f"<{type(self).__name__} of {self.count}>"

    def _record(self, at: int) -> dict[str, Any]:
        raise NotImplementedError


class SiteRecords(_Records):
    """``{"symbol", "cartesian", "fractional"}`` a site."""

    def __init__(self, symbols: Sequence[str], symbol_of: np.ndarray, cartesian: np.ndarray, fractional: np.ndarray) -> None:
        self.symbols = [str(symbol) for symbol in symbols]
        self.symbol_of = np.asarray(symbol_of)
        self.cartesian = np.asarray(cartesian, dtype=np.float64).reshape(-1, 3)
        self.fractional = np.asarray(fractional, dtype=np.float64).reshape(-1, 3)
        self.count = len(self.symbol_of)

    @classmethod
    def of(
        cls, symbols: Sequence[str], cartesian: np.ndarray, fractional: np.ndarray, coded: tuple[Sequence[str], np.ndarray] | None = None
    ) -> "SiteRecords":
        """The sites, their symbols in first-seen order; ``coded`` is the sorted elements and each site's place among
        them, when already in hand."""
        if coded is None:
            code = {symbol: at for at, symbol in enumerate(dict.fromkeys(symbols))}
            return cls(list(code), np.fromiter(map(code.__getitem__, symbols), dtype=np.uint32, count=len(symbols)), cartesian, fractional)
        names, codes = coded
        seen = sorted(range(len(names)), key=lambda kind: int(np.argmax(codes == kind)))
        renumbered = np.empty(len(names), dtype=np.uint32)
        renumbered[seen] = np.arange(len(names), dtype=np.uint32)
        return cls([names[kind] for kind in seen], renumbered[codes], cartesian, fractional)

    def _record(self, at: int) -> dict[str, Any]:
        return {
            "symbol": self.symbols[self.symbol_of[at]],
            "cartesian": self.cartesian[at].tolist(),
            "fractional": self.fractional[at].tolist(),
        }


class BondRecords(_Records):
    """``{"start", "end", "length", "strain", "order"}`` a bond, and ``"image"`` where ``image`` is given."""

    def __init__(
        self, ends: np.ndarray, length: np.ndarray, strain: np.ndarray, order: np.ndarray, image: np.ndarray | None = None
    ) -> None:
        self.ends = np.asarray(ends).reshape(-1, 2)
        self.length = np.asarray(length, dtype=np.float64)
        self.strain = np.asarray(strain, dtype=np.float64)
        self.order = np.asarray(order)
        self.image = None if image is None else np.asarray(image).reshape(-1, 3)
        self.count = len(self.ends)

    def _record(self, at: int) -> dict[str, Any]:
        record = {
            "start": int(self.ends[at, 0]),
            "end": int(self.ends[at, 1]),
            "length": float(self.length[at]),
            "strain": float(self.strain[at]),
            "order": int(self.order[at]),
        }
        if self.image is not None:
            record["image"] = self.image[at].tolist()
        return record


class PolyhedronRecords(_Records):
    """``{"site", "symbol", "vertices", "corners", "faces", "rule", "bonded", "declined"}`` a solid.

    ``vertex_start`` and ``face_start`` say where each solid's rows begin in
    the flat ``vertices``, ``corners`` and ``faces``, one past the last at the
    end; ``faces`` index the solid's own vertices.
    """

    def __init__(
        self,
        site: np.ndarray,
        symbols: Sequence[str],
        vertex_start: np.ndarray,
        vertices: np.ndarray,
        corners: np.ndarray,
        face_start: np.ndarray,
        faces: np.ndarray,
        rule: str,
        bonded: np.ndarray,
        declined: np.ndarray,
    ) -> None:
        self.site = np.asarray(site, dtype=np.int64)
        self.symbols = list(symbols)
        self.vertex_start = np.asarray(vertex_start, dtype=np.int64)
        self.vertices = np.asarray(vertices, dtype=np.float64).reshape(-1, 3)
        self.corners = np.asarray(corners).reshape(-1, 4)
        self.face_start = np.asarray(face_start, dtype=np.int64)
        self.faces = np.asarray(faces).reshape(-1, 3)
        self.rule = rule
        self.bonded = np.asarray(bonded, dtype=np.int64)
        self.declined = np.asarray(declined, dtype=np.int64)
        self.count = len(self.site)

    def _record(self, at: int) -> dict[str, Any]:
        low, high = int(self.vertex_start[at]), int(self.vertex_start[at + 1])
        return {
            "site": int(self.site[at]),
            "symbol": self.symbols[at],
            "vertices": self.vertices[low:high].tolist(),
            "corners": self.corners[low:high].tolist(),
            "faces": self.faces[self.face_start[at] : self.face_start[at + 1]].tolist(),
            "rule": self.rule,
            "bonded": int(self.bonded[at]),
            "declined": int(self.declined[at]),
        }


class DeferredPolyhedra(Sequence):
    """A large scene's polyhedra, solved the first time anything reads them.

    The corners are found when the document is built; solving the hulls, most
    of a million-site open, waits for the first ``len``, index or iteration, or
    for :meth:`solids`. Whatever reads it then reads the polyhedra the eager
    build gives, so a written file, an export or a copy carries them whole. A
    live page may be sent none yet and ask for them (`document_codec.packed`).
    Two readers at once solve them once: the second waits for the first.
    """

    def __init__(self, solve: Callable[[], Sequence[Any]]) -> None:
        self._solve: Callable[[], Sequence[Any]] | None = solve
        self._solids: Sequence[Any] | None = None
        self._lock = threading.Lock()

    @property
    def built(self) -> bool:
        """Whether the solids have been solved."""
        return self._solids is not None

    def solids(self) -> Sequence[Any]:
        """The polyhedra: a :class:`PolyhedronRecords`, or an empty list where no hull encloses anything."""
        if self._solids is None:
            with self._lock:
                if self._solids is None:
                    assert self._solve is not None
                    self._solids = self._solve()
                    self._solve = None
        return self._solids

    def __len__(self) -> int:
        return len(self.solids())

    def __getitem__(self, index: Any) -> Any:
        return self.solids()[index]

    def __iter__(self) -> Any:
        return iter(self.solids())

    def __eq__(self, other: Any) -> bool:
        return self.solids() == other

    def __repr__(self) -> str:
        return f"<{type(self).__name__} {'built' if self.built else 'not built'}>"
