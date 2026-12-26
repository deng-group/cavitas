"""The features installed on this machine: one folder and one record, shared with the app (``spec/engine/extensions.md``).

``<user data>/cavitas/features/<id>/<version>/`` holds an unpacked feature, and ``.installed.json`` beside them says which
version of each is current, which newer one waits to be tried, and which are on. The app reads and writes the same record
(``rust/cavitas-features/src/store.rs``): a change is made under the lock on ``.lock`` and lands whole.
"""

from __future__ import annotations

import contextlib
import json
import os
import secrets
import shutil
import sys
import time
from collections.abc import Callable, Iterator
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

from .bundle import MANIFEST, Bundle, Manifest, Refused, read_manifest

RECORD = ".installed.json"
LOCK = ".lock"
#: Folders being filled or emptied; a name of a feature never starts with a point.
ARRIVING, LEAVING = ".arriving-", ".leaving-"
#: Seconds after which such a folder was left by a process that died.
LEFT_SECONDS = 86400


@dataclass(frozen=True)
class Installed:
    """One installed feature."""

    id: str
    name: str
    version: str
    """The version in use."""
    next: str | None
    """A newer one, installed beside it, which replaces it once it has started in a viewer."""
    on: bool
    engine_api: str
    script: str
    author: str | None
    adds: str | None
    python: bool

    def as_dict(self) -> dict[str, Any]:
        given = asdict(self)
        given["engineApi"] = given.pop("engine_api")
        return given


def features_folder() -> Path:
    """Where features are kept: ``$CAVITAS_FEATURES``, else in the system's folder for a user's application data."""
    named = os.environ.get("CAVITAS_FEATURES")
    if named:
        return Path(named).expanduser()
    if sys.platform == "darwin":
        data = Path.home() / "Library" / "Application Support"
    elif sys.platform == "win32":
        data = Path(os.environ.get("APPDATA") or Path.home() / "AppData" / "Roaming")
    else:
        named = os.environ.get("XDG_DATA_HOME", "")
        data = Path(named) if os.path.isabs(named) else Path.home() / ".local" / "share"
    return data / "cavitas" / "features"


def folder_of(id: str, version: str) -> Path:
    return features_folder() / id / version


def _record() -> dict[str, Any]:
    path = features_folder() / RECORD
    try:
        held = json.loads(path.read_text(encoding="utf-8"))
        if held["version"] != 1 or not isinstance(held["features"], dict):
            raise ValueError
    except FileNotFoundError:
        return {"version": 1, "features": {}}
    except (ValueError, KeyError, TypeError):
        raise Refused(f"{path} is not a record this cavitas can read; update cavitas, or move that file away") from None
    return held


@contextlib.contextmanager
def _locked() -> Iterator[None]:
    """Hold the lock every writer of the record takes, the app's included."""
    root = features_folder()
    root.mkdir(parents=True, exist_ok=True)
    with (root / LOCK).open("a+b") as held:
        if sys.platform == "win32":
            import msvcrt

            held.seek(0)
            msvcrt.locking(held.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl

            fcntl.flock(held, fcntl.LOCK_EX)
        yield


@contextlib.contextmanager
def _changing() -> Iterator[dict[str, Any]]:
    """The record's features to change; what stands in them at the end is written whole."""
    with _locked():
        record = _record()
        yield record["features"]
        path = features_folder() / RECORD
        written = path.with_name(f"{RECORD}.{secrets.token_hex(6)}")
        written.write_text(json.dumps(record, indent=2, sort_keys=True) + "\n", encoding="utf-8")
        os.replace(written, path)


def _discard(folder: Path) -> None:
    """Take a folder away: out of its place at once, then off the disk."""
    if not folder.exists():
        return
    leaving = features_folder() / f"{LEAVING}{secrets.token_hex(6)}"
    os.replace(folder, leaving)
    shutil.rmtree(leaving, ignore_errors=True)


def _sweep() -> None:
    """Remove what a process that died left half made."""
    for left in features_folder().glob(".*-*"):
        with contextlib.suppress(OSError):
            if left.name.startswith((ARRIVING, LEAVING)) and time.time() - left.stat().st_mtime > LEFT_SECONDS:
                shutil.rmtree(left, ignore_errors=True)


def _installed(id: str, entry: dict[str, Any]) -> Installed | None:
    try:
        manifest = read_manifest((folder_of(id, entry["current"]) / MANIFEST).read_bytes())
    except (OSError, Refused):
        return None
    return Installed(id, manifest.name, manifest.version, entry.get("next"), bool(entry.get("on")), manifest.engine_api, manifest.script, manifest.author, manifest.adds, manifest.module is not None)


def installed() -> list[Installed]:
    """The features installed on this machine, by name."""
    held = [_installed(id, entry) for id, entry in _record()["features"].items()]
    return sorted((feature for feature in held if feature), key=lambda feature: (feature.name.lower(), feature.id))


def named(id: str) -> Installed:
    """The installed feature ``id``."""
    held = installed()
    for feature in held:
        if feature.id == id:
            return feature
    names = ", ".join(feature.id for feature in held) or "none"
    raise Refused(f'no feature "{id}" is installed; installed: {names}')


def install(path: str | Path, *, build: Callable[[Path], None] | None = None) -> Installed:
    """Install the feature in the zip ``path`` and turn it on.

    A zip that cannot be used is refused by name and leaves nothing behind. Beside an older version the new one waits: the
    next viewer that starts it makes it the current one, and keeps the old one if it does not start.
    """
    if build is None:
        from .environment import build
    root = features_folder()
    made = not root.exists()
    with Bundle(path) as bundle:
        manifest = bundle.manifest
        _refuse_again(manifest)
        arriving = root / f"{ARRIVING}{secrets.token_hex(6)}"
        try:
            arriving.mkdir(parents=True)
            _sweep()
            bundle.unpack(arriving)
            if manifest.module:
                build(arriving)
            _place(arriving, manifest)
        except BaseException:
            shutil.rmtree(arriving, ignore_errors=True)
            if made:
                with contextlib.suppress(OSError):
                    (root / LOCK).unlink(missing_ok=True)
                    root.rmdir()
            raise
    return named(manifest.id)


def _refuse_again(manifest: Manifest) -> None:
    entry = _record()["features"].get(manifest.id, {})
    if manifest.version in (entry.get("current"), entry.get("next")) and folder_of(manifest.id, manifest.version).is_dir():
        raise Refused(f"{manifest.name} {manifest.version} is installed already; remove it first, or give the new one another version")


def _place(arriving: Path, manifest: Manifest) -> None:
    with _changing() as features:
        _refuse_again(manifest)
        place = folder_of(manifest.id, manifest.version)
        _discard(place)  # a folder the record does not name
        place.parent.mkdir(exist_ok=True)
        os.replace(arriving, place)
        entry = features.setdefault(manifest.id, {"current": manifest.version})
        entry["on"] = True
        if entry["current"] == manifest.version or not folder_of(manifest.id, entry["current"]).is_dir():
            entry["current"] = manifest.version
            return
        waiting = entry.get("next")
        entry["next"] = manifest.version
        if waiting:
            _discard(folder_of(manifest.id, waiting))


def _entry(features: dict[str, Any], id: str) -> dict[str, Any]:
    if id not in features:
        raise Refused(f'no feature "{id}" is installed')
    return features[id]


def turn(id: str, on: bool) -> None:
    """Turn a feature on or off, for every viewer opened from now on."""
    with _changing() as features:
        _entry(features, id)["on"] = on


def settle(id: str, version: str, started: bool) -> None:
    """The waiting version ``version`` started in a viewer, and replaces the current one; or it did not, and goes."""
    with _changing() as features:
        entry = features.get(id, {})
        if entry.get("next") != version:
            return
        del entry["next"]
        gone = version
        if started:
            gone, entry["current"] = entry["current"], version
        _discard(folder_of(id, gone))


def remove(id: str) -> None:
    """Remove a feature, every version of it and its Python environment."""
    with _changing() as features:
        _entry(features, id)
        del features[id]
        _discard(features_folder() / id)
