"""A content-addressed store of finished records, so an export repeats instantly.

The expensive half of an export is geometry, and geometry over an unchanged
input is the same geometry. So a record is filed under a key naming everything
that decided it, and a re-export reads rather than recomputes. That is the only
reason a corpus-sized export can finish in seconds.

Two rules shape the key, and both come from having been broken elsewhere.

**Identity is a digest of raw input bytes, never of parsed values.** cavitas has
a ``structure_fingerprint`` taken over rounded lattice bytes and per-site
fractional coordinates, and it is the wrong key: a change in how pymatgen
expands symmetry or orders sites would re-key the whole corpus without a single
input file changing. The fingerprint stays what it already is -- a check field
recorded in the record -- and the key is the digest of the bytes the parser was
handed.

**The key names the code, not only the settings.** This package decides the
refine tolerances and the stationarity bound, so an upgrade changes the answer
at identical settings. ``cavitas.__version__`` is therefore part of the key, and
a version bump invalidates every entry rather than serving stale geometry in
silence. So is the cavity engine's own version, for a checkout between two
releases whose engine already answers differently. That is legitimate here and nowhere else, because this is a rebuildable
cache and not a database: nothing is lost when a key stops matching.

The locator is deliberately *not* in the key. The same bytes in another
directory are the same structure, and a corpus that moves must not recompute.
"""

from __future__ import annotations

import json
import sqlite3
from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path
from typing import Any, Iterable, Iterator, Mapping

from . import __version__

#: Bumped when the stored row's shape changes, so an old entry is missed
#: rather than read under the new shape. Version 2 files the *outcome* rather
#: than the record: a frame that turned out to have no pose in it is as much a
#: finding about those bytes as a record is, and one that was recomputed on
#: every export made a warm re-export do a third of the geometry again.
CACHE_SCHEMA = 2

FILE_NAME = "records.sqlite"


def guest_digest(guest: Any) -> str:
    """How a guest is named in a cache key.

    A g2 name is its own identity. A file is the digest of its bytes, by the
    same rule the structure follows. An ``ase.Atoms`` built in the session is
    refused: an object with no name outside the process it was made in cannot
    key anything, and a cache that guessed one would serve the wrong pose the
    next time a different molecule was built the same way.
    """
    if isinstance(guest, Path):
        return f"file:{sha256(guest.read_bytes()).hexdigest()}"
    if isinstance(guest, str):
        return f"g2:{guest}"
    raise TypeError(
        "a guest built in the session cannot be cached, because it has no identity outside this process; "
        "name the g2 molecule or pass a pathlib.Path to its file"
    )


@dataclass(frozen=True, slots=True)
class SearchIdentity:
    """Everything besides the structure that decided a record."""

    settings_sha256: str
    guest: str
    """The guest as :func:`guest_digest` names it."""

    backend_resolved: str
    collision_scale: float
    translation_spacing: float
    orientation_count: int
    pose_kind: str = "searched"
    """Whether the record holds a pose that was searched for or one that was
    measured where the structure already had it. They answer different
    questions about the same frame, so they are different records."""

    def key(self, content_sha256: str) -> str:
        """The cache key for these settings against those input bytes."""
        from .cavity.engine.map import VERSION

        payload = json.dumps(
            {
                "schema": CACHE_SCHEMA,
                "cavitas": __version__,
                "cavity_engine": VERSION,
                "content": content_sha256,
                "settings": self.settings_sha256,
                "guest": self.guest,
                "backend": self.backend_resolved,
                "collision_scale": self.collision_scale,
                "translation_spacing": self.translation_spacing,
                "orientation_count": self.orientation_count,
                "pose_kind": self.pose_kind,
            },
            sort_keys=True,
            separators=(",", ":"),
        )
        return sha256(payload.encode("utf-8")).hexdigest()


class RecordCache:
    """Finished records by key, in one file rather than one file each.

    One file matters more than it looks: ten thousand small files cost two to
    ten milliseconds each to create over a network filesystem, which is a
    minute of pure bookkeeping on a corpus this size and longer to read back.
    A single SQLite file is one open, one fsync per commit, and an indexed
    lookup.

    Many processes read; one writes. That is exactly what an export does -- the
    workers compute and the parent files the results as they arrive -- so no
    write lock is ever contended.
    """

    def __init__(self, directory: str | Path):
        self.path = Path(directory) / FILE_NAME
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._connection = sqlite3.connect(self.path, timeout=60.0)
        self._connection.execute(
            "CREATE TABLE IF NOT EXISTS records ("
            "key TEXT PRIMARY KEY, locator TEXT NOT NULL, entry TEXT NOT NULL)"
        )
        self._connection.commit()

    def get(self, keys: Iterable[str]) -> dict[str, dict[str, Any]]:
        """Every outcome already held for ``keys``, by key.

        An outcome is ``{"entry": record or None, "skipped": reason}``. Both
        kinds are filed, because "these bytes hold no pose" is a finding and
        not an absence: filing only the records meant every bare host in a
        corpus was searched again on every export.
        """
        wanted = list(dict.fromkeys(keys))
        found: dict[str, dict[str, Any]] = {}
        for start in range(0, len(wanted), 500):
            block = wanted[start : start + 500]
            placeholders = ",".join("?" * len(block))
            rows = self._connection.execute(
                f"SELECT key, entry FROM records WHERE key IN ({placeholders})", block
            )
            found |= {key: json.loads(entry) for key, entry in rows}
        return found

    def stream(self, keys: Iterable[str]) -> Iterator[dict[str, Any]]:
        """Every record held for ``keys``, in locator order, one at a time.

        Locator order rather than insertion order, and one at a time rather
        than a list, are the two properties the store needs: sorted output is
        what makes a parallel run byte-identical to a serial one, and a corpus
        of records is too large to hold while writing it.
        """
        self._connection.execute("CREATE TEMP TABLE IF NOT EXISTS wanted (key TEXT PRIMARY KEY)")
        self._connection.execute("DELETE FROM wanted")
        self._connection.executemany("INSERT OR IGNORE INTO wanted VALUES (?)", [(key,) for key in keys])
        rows = self._connection.execute(
            "SELECT records.entry FROM records JOIN wanted USING (key) "
            "ORDER BY records.locator, records.key"
        )
        for (entry,) in rows:
            outcome = json.loads(entry)
            if outcome.get("entry") is not None:
                yield outcome["entry"]

    def put(self, items: Iterable[tuple[str, str, Mapping[str, Any]]]) -> int:
        """File ``(key, locator, outcome)`` triples, replacing any already there."""
        rows = [
            (key, locator, json.dumps(outcome, sort_keys=True, separators=(",", ":")))
            for key, locator, outcome in items
        ]
        self._connection.executemany("INSERT OR REPLACE INTO records VALUES (?, ?, ?)", rows)
        self._connection.commit()
        return len(rows)

    def __len__(self) -> int:
        return int(self._connection.execute("SELECT COUNT(*) FROM records").fetchone()[0])

    def close(self) -> None:
        self._connection.close()

    def __enter__(self) -> "RecordCache":
        return self

    def __exit__(self, *_exception: object) -> None:
        self.close()
