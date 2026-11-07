"""Who a run and an atom are, for every component (``spec/rust/columns.md``, ``spec/library/components.md``).

A run is named by the bytes it was read from: ``sha256("cavitas-run/1\\n" + "<sha256> <bytes>\\n" per input)``. An
atom is a :class:`Selection`, ``(run, frame, site, image)``: the frame's stored cartesian of ``site`` plus ``image``
lattice translations. Neither ever carries a parsed coordinate or a drawing index. :class:`Refused` is the one
answer a component gives when something is missing: what it was, and the command that supplies it.

This is the core's, not a component's: the studio's stream store names its runs with it, the agent channel speaks
it and the checks report in it, and none of them imports another for it.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable

import numpy as np

RUN_SCHEMA = "cavitas-run/1"

_HASHED_BYTES = 64 * 2**20


class Refused(Exception):
    def __init__(self, missing: str, fix: str) -> None:
        super().__init__(f"{missing}. Fix: {fix}")
        self.missing = missing
        self.fix = fix

    def to_json(self) -> dict[str, Any]:
        return {"ok": False, "error": self.missing, "fix": self.fix}


def store_root() -> Path:
    """Where stores are kept: ``$CAVITAS_STORE``, else ``~/.cache/cavitas/store``."""
    given = os.environ.get("CAVITAS_STORE")
    return Path(given).expanduser() if given else Path.home() / ".cache" / "cavitas" / "store"


def run_id_of(sources: list[dict[str, Any]]) -> str:
    """``sha256("cavitas-run/1\\n" + "<sha256> <bytes>\\n" per input)``, in lowercase hex."""
    lines = "".join(f"{source['sha256']} {source['bytes']}\n" for source in sources)
    return hashlib.sha256(f"{RUN_SCHEMA}\n{lines}".encode()).hexdigest()


def file_source(path: Path) -> dict[str, Any]:
    status = path.stat()
    digest = remembered(f"file {path.resolve()} {status.st_size} {status.st_mtime_ns}", lambda: _file_digest(path))
    return {"name": path.name, "bytes": status.st_size, "sha256": digest}


def _file_digest(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while block := handle.read(_HASHED_BYTES):
            digest.update(block)
    return digest.hexdigest()


def array_digest(header: bytes, data: np.ndarray) -> str:
    digest = hashlib.sha256(header)
    flat = data.reshape(-1).view(np.uint8)
    for start in range(0, len(flat), _HASHED_BYTES):
        digest.update(flat[start : start + _HASHED_BYTES])
    return digest.hexdigest()


def remembered(key: str, digest: Any) -> str:
    """A digest kept under the file's path, size and modification time, so a file is hashed once. A shortcut, never
    the identity: the identity is the digest."""
    path = store_root() / "digests.json"
    try:
        known = json.loads(path.read_text())
    except (OSError, ValueError):
        known = {}
    if key not in known:
        known[key] = digest()
        write_whole(path, json.dumps(known, indent=1).encode())
    return known[key]


def write_whole(path: Path, value: bytes) -> None:
    """Whole or not at all: written under a name of its own, then renamed into place."""
    path.parent.mkdir(parents=True, exist_ok=True)
    partial = path.with_name(f".{path.name}.{os.getpid()}.{id(value)}.part")
    partial.write_bytes(value)
    os.replace(partial, path)


_SELECTION = re.compile(r"^(\d+)(?:@(\d+))?(?:\+(-?\d+),(-?\d+),(-?\d+))?$")


@dataclass(frozen=True)
class Selection:
    run: str
    frame: int
    site: int
    image: tuple[int, int, int] = (0, 0, 0)

    def to_json(self) -> dict[str, Any]:
        return {"run": self.run, "frame": self.frame, "site": self.site, "image": list(self.image)}

    @classmethod
    def from_json(cls, record: dict[str, Any]) -> "Selection":
        image = tuple(int(value) for value in record.get("image", (0, 0, 0)))
        if len(image) != 3:
            raise ValueError(f"a selection's image is three whole lattice vectors; not {record.get('image')!r}")
        return cls(str(record["run"]), int(record["frame"]), int(record["site"]), image)  # type: ignore[arg-type]


def run_id(inputs: Iterable[tuple[str, int]]) -> str:
    """The RunId over ``(sha256 hex, byte length)`` of each input, in order: the stream store's own formula."""
    return run_id_of([{"sha256": digest, "bytes": length} for digest, length in inputs])


def array_input(array: Any) -> tuple[str, int]:
    """One array as a run input: ``"<dtype> <shape>\\n"`` then its bytes, C-contiguous and little-endian."""
    import numpy as np

    data = np.ascontiguousarray(array, dtype=np.asarray(array).dtype.newbyteorder("<"))
    header = f"{data.dtype.str} {','.join(str(length) for length in data.shape)}\n".encode("ascii")
    return array_digest(header, data), len(header) + data.nbytes


def file_input(path: str | Path) -> tuple[str, int]:
    """One file as a run input, its digest remembered as the stream store remembers it."""
    source = file_source(Path(path))
    return source["sha256"], source["bytes"]


def parse_selection(text: str, run: str, frame: int) -> Selection:
    """``SITE[@FRAME][+i,j,k]``, the frame and image defaulting to the one on screen and the home cell."""
    match = _SELECTION.match(text.strip())
    if match is None:
        raise ValueError(f"a selection is SITE[@FRAME][+i,j,k], such as 12, 12@3 or 12@3+1,0,0; not {text!r}")
    site, at, *image = match.groups()
    shift = (0, 0, 0) if image[0] is None else tuple(int(value) for value in image)
    return Selection(run, frame if at is None else int(at), int(site), shift)  # type: ignore[arg-type]


def view_run(view: Any) -> str:
    """The RunId of what a view was read from: its file, or the arrays it was handed in this process."""
    source = (getattr(view, "document", None) or {}).get("source")
    if source and Path(source.get("path", "")).is_file():
        return run_id([file_input(source["path"])])
    structure = getattr(view, "structure", None)
    if structure is None:
        raise ValueError("this view carries neither a source file nor a structure, so it names no run")
    return run_id(array_input(array) for array in _structure_arrays(structure))


def _structure_arrays(structure: Any) -> tuple[Any, Any, Any]:
    """Atomic numbers (int64), cartesian angstroms (float64, sites x 3) and lattice rows (float64, 3 x 3)."""
    import numpy as np

    if hasattr(structure, "get_atomic_numbers"):
        return (np.asarray(structure.get_atomic_numbers(), dtype=np.int64),
                np.asarray(structure.get_positions(), dtype=np.float64),
                np.asarray(structure.cell[:], dtype=np.float64))
    numbers = [max(site.species.items(), key=lambda item: item[1])[0].Z for site in structure]
    return (np.asarray(numbers, dtype=np.int64), np.asarray(structure.cart_coords, dtype=np.float64),
            np.asarray(structure.lattice.matrix, dtype=np.float64))
