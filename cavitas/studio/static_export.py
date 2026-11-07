"""Freeze a page, its library player and the kernel's resource files on disk."""

from __future__ import annotations

import base64
import gzip
import hashlib
import json
import os
import shutil
import tempfile
from pathlib import Path
from typing import Any

from .. import __version__
from .static_document import encoded, prepare

FORMAT = "cavitas-static/1"
PLAYER = Path(__file__).with_name("assets") / "cavitas-static.html"
# Measured renderer memory gate: spec/library/static-export.md and its raw report.
INLINE_MAX_BYTES = 16 * 2**20
DATA_MARKER = "<!--cavitas-static-data-->"


def _digest(path: Path) -> str:
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def _expanded(path: Path) -> int:
    """Count gzip's expanded bytes in bounded buffers, not a second full copy."""
    with path.open("rb") as handle:
        magic = handle.read(2)
    if magic != b"\x1f\x8b":
        return path.stat().st_size
    total = 0
    with gzip.open(path, "rb") as handle:
        while block := handle.read(1 << 20):
            total += len(block)
    return max(total, path.stat().st_size)


def export_page(page: Any, path: str | Path) -> Path:
    """Write a new folder, or a self-contained file for a `.html` path, atomically."""
    destination = Path(path)
    if destination.exists() or destination.is_symlink():
        raise FileExistsError(f"Export destination {destination} already exists. Choose a new path to keep that export.")
    payload, resources, kind, count = prepare(page)
    try:
        player = PLAYER.read_bytes()
    except FileNotFoundError as error:
        raise FileNotFoundError("The static player is missing. Run 'pnpm build' in web/ or reinstall cavitas with its built assets.") from error
    if DATA_MARKER.encode() not in player:
        raise ValueError("The static player has no data marker. Rebuild it with 'pnpm build' in web/.")
    inline = destination.suffix.lower() == ".html"
    # Parent directories are a caller's, never created as a side effect of a refusal.
    with tempfile.TemporaryDirectory(prefix=f".{destination.name}.", dir=destination.parent) as temporary:
        stage = Path(temporary) / "export"
        stage.mkdir()
        (stage / "document.json").write_bytes(encoded(payload))
        for resource in resources:
            target = stage / resource.path
            target.parent.mkdir(parents=True, exist_ok=True)
            if resource.cached is not None and resource.cached.is_file():
                shutil.copyfile(resource.cached, target)
            else:
                target.write_bytes(resource.read())
        files = sorted(file for file in stage.rglob("*") if file.is_file())
        records = {file.relative_to(stage).as_posix(): {"bytes": file.stat().st_size, "sha256": _digest(file)} for file in files}
        total = len(player) + sum(record["bytes"] for record in records.values())
        manifest = {"format": FORMAT, "cavitasVersion": __version__,
                    "playerSha256": hashlib.sha256(player).hexdigest(), "kind": kind,
                    "frameCount": count, "totalBytes": total, "resources": records}
        (stage / "manifest.json").write_bytes(encoded(manifest))
        if inline:
            admitted = len(player) + sum(_expanded(file) for file in files)
            if admitted > INLINE_MAX_BYTES:
                raise ValueError(
                    f"Cannot inline {destination.name}: {admitted:,} bytes exceeds the inline bound of "
                    f"{INLINE_MAX_BYTES:,} bytes. Export to a folder path instead; the folder form opens it."
                )
            held = {
                file.relative_to(stage).as_posix(): base64.b64encode(file.read_bytes()).decode("ascii")
                for file in [*files, stage / "manifest.json"]
            }
            data = '<script id="cavitas-static-data" type="application/json">' + json.dumps(held, separators=(",", ":")) + "</script>"
            result = Path(temporary) / "inline.html"
            result.write_bytes(player.replace(DATA_MARKER.encode(), data.encode()))
            os.rename(result, destination)
        else:
            (stage / "index.html").write_bytes(player)
            os.rename(stage, destination)
    return destination
