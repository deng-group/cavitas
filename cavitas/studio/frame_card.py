"""The frame card: which frame of which file is on screen, and how it is looked at.

A card is plain text, one fact a line, ``key`` then the value, under the header
``cavitas frame v1``. The panel writes it (``web/src/lib/frame-card.ts``);
:func:`read_card` reads back the lines a view needs -- ``file``, ``sha256``,
``frame``, ``title``, ``select`` and ``view`` -- and leaves the rest to whoever
reads it.

Every card also says how cavitas was launched (:func:`launch_document`): the
notebook and the cell that built the view, or the script and its line, or the
directory a plain interpreter ran in, so a reader can find the code whatever
the data came from.

Identity is the digest of the file's raw bytes and a frame index, never a
digest of parsed coordinates. The path beside it is where those bytes were:
absolute, as the caller spelled it with its symlinks kept, after the short host
name. A card pasted on the same machine therefore opens with no index and no
registry, and once the bytes have moved the digest still says which bytes to
look for.
"""

from __future__ import annotations

import ast
import hashlib
import inspect
import json
import os
import re
import socket
from dataclasses import dataclass
from pathlib import Path
from typing import Any

HEADER = "cavitas frame v1"
WHOLE_CELL_LINES = 3
PICKED = re.compile(r"#(\d+) [A-Za-z]+(?: \(cell (-?\d+) (-?\d+) (-?\d+)\))?")

_digests: dict[tuple[str, int, int], str] = {}


def file_digest(path: Path) -> str:
    stat = path.stat()
    key = (str(path), stat.st_size, stat.st_mtime_ns)
    if key not in _digests:
        digest = hashlib.sha256()
        with path.open("rb") as handle:
            for block in iter(lambda: handle.read(1 << 20), b""):
                digest.update(block)
        _digests[key] = digest.hexdigest()
    return _digests[key]


def host() -> str:
    return socket.gethostname().split(".")[0]


def launch_document() -> dict[str, Any]:
    """How cavitas was launched: a notebook and its cell, a kernel or IPython and its cell, a script and its line."""
    import sys

    where: dict[str, Any] = {"host": host()}
    shell = sys.modules["IPython"].get_ipython() if "IPython" in sys.modules else None
    if shell is not None:
        notebook = shell.user_ns.get("__vsc_ipynb_file__") or os.environ.get("JPY_SESSION_NAME")
        if notebook and not os.path.isabs(notebook) and os.path.exists(os.path.basename(notebook)):
            notebook = os.path.abspath(os.path.basename(notebook))
        kernel = type(shell).__name__ == "ZMQInteractiveShell"
        where["kind"] = "notebook" if notebook and os.path.isabs(notebook) else "kernel" if kernel else "ipython"
        where["path"] = notebook if where["kind"] == "notebook" else os.getcwd()
        cell = str((shell.user_ns.get("In") or [""])[-1]).strip().splitlines()
        if cell:
            where["code"] = "\n".join(cell) if len(cell) <= WHOLE_CELL_LINES else f"{cell[-1].strip()}  (last of {len(cell)} lines)"
        return where
    script = getattr(sys.modules.get("__main__"), "__file__", None)
    if script is None:
        return {**where, "kind": "python", "path": os.getcwd()}
    script = os.path.abspath(script)
    frame = next((frame for frame in inspect.stack()[1:] if os.path.abspath(frame.filename) == script), None)
    where.update(kind="script", path=script)
    if frame is not None:
        where["line"] = frame.lineno
        where["code"] = (frame.code_context or [""])[0].strip()
    return where


def source_document(path: str | Path, frames: int | None = None) -> dict[str, Any]:
    """Where a scene's atoms were read from: host, logical path, digest, and how many frames the file holds."""
    location = Path(os.path.abspath(Path(path).expanduser()))
    document: dict[str, Any] = {"host": host(), "path": str(location), "sha256": file_digest(location)}
    if frames is not None:
        document["frames"] = frames
    return document


def trajectory_source(path: str | Path, coordinates: Any) -> dict[str, Any]:
    """The source of a trajectory's frames, refused when the file is not frame for frame what was handed over."""
    frames, sites = int(coordinates.shape[0]), int(coordinates.shape[1])
    read_from = getattr(coordinates, "path", None) or next(iter(getattr(coordinates, "paths", ()) or ()), None)
    if read_from is None or Path(read_from) != Path(path):
        from .readers import read_trajectory

        held = read_trajectory(path)[1].shape
        if (int(held[0]), int(held[1])) != (frames, sites):
            raise ValueError(
                f"source={str(path)!r} holds {held[0]} frames of {held[1]} sites, and these coordinates are "
                f"{frames} frames of {sites} sites. Pass source= only for the file the frames were read from"
            )
    return source_document(path, frames)


@dataclass(frozen=True)
class FrameCard:
    path: Path
    frame: int | None
    title: str | None
    picked: list[dict[str, Any]]
    view: dict[str, Any]
    layers: dict[str, Any] | None = None

    def target(self) -> Any:
        from .trajectory import Trajectory

        return str(self.path) if self.frame is None else Trajectory.read(self.path)

    def mark(self, document: dict[str, Any]) -> None:
        """Open the scene on the card's frame with its atoms picked."""
        if self.frame is not None and document.get("frames"):
            document["frames"]["start"] = self.frame
        if self.picked:
            document["picked"] = self.picked
        if self.layers is not None:
            document["layers"] = self.layers


def is_card(target: Any) -> bool:
    return isinstance(target, str) and target.lstrip().startswith(HEADER)


def read_card(text: str) -> FrameCard:
    lines = dict(_split(line) for line in text.strip().splitlines()[1:] if line.strip() and not line[0].isspace())
    file = lines.get("file")
    if file is None:
        raise ValueError(
            "this card names no file: its scene was built in memory, so there is nothing to open. Its from "
            f"line says where it was launched ({lines.get('from', 'not given')}); run that code again, or copy "
            "the card from a view built from a file -- cavitas.Trajectory.read(path) or cavitas.View(path)"
        )
    copied_on, _, spelled = file.partition(":")
    location = Path(spelled)
    recorded = lines.get("sha256", "")
    if not location.is_file():
        raise FileNotFoundError(
            f"{spelled} is not on {host()}; the card was copied on {copied_on}. Open it there, or find the file "
            f"whose sha256 is {recorded} and put its path on the card's file line"
        )
    actual = file_digest(location)
    if actual != recorded:
        raise ValueError(
            f"{spelled} has changed since the card was copied: its sha256 is {actual}, the card's is {recorded}, "
            "so the frame the card names is no longer in it"
        )
    picked = [
        {"site": int(site), "image": [int(a or 0), int(b or 0), int(c or 0)]}
        for site, a, b, c in PICKED.findall(lines.get("select", ""))
    ]
    return FrameCard(
        path=location,
        frame=int(lines["frame"].split()[0]) if "frame" in lines else None,
        title=lines.get("title"),
        picked=picked,
        view=_keywords(lines.get("view", "")),
        layers=json.loads(lines["layers"]) if "layers" in lines else None,
    )


def _split(line: str) -> tuple[str, str]:
    key, _, value = line.strip().partition(" ")
    return key, value.strip()


def _keywords(text: str) -> dict[str, Any]:
    if not text:
        return {}
    call = ast.parse(f"View({text})", mode="eval").body
    return {keyword.arg: ast.literal_eval(keyword.value) for keyword in call.keywords if keyword.arg}
