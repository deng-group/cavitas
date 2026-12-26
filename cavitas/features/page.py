"""The features of a page Python writes: their scripts inside it, and what its Settings ask (``spec/engine/extensions.md``).

A page runs the installed features that are on, or those its view names: ``View(..., features=[...])`` takes the ids of
installed ones and folders of features still being written. With Python behind it the page can turn features on and off,
remove them, say whether a waiting version started, and be told when a folder's files change.
"""

from __future__ import annotations

import json
import shutil
import sys
import tempfile
import time
import warnings
from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any

from . import store
from .bundle import MANIFEST, WHEELS, Manifest, Refused, own_python, read_folder
from .script import for_page
from .wheel import own_wheel
from .workers import WORKERS

#: Seconds a question about a folder's files is held, at most, and between two looks at them.
HOLD_SECONDS = 20.0
LOOK_SECONDS = 0.3


def _shown(manifest: Manifest) -> dict[str, Any]:
    return {
        "id": manifest.id,
        "name": manifest.name,
        "version": manifest.version,
        "next": None,
        "on": True,
        "engineApi": manifest.engine_api,
        "script": manifest.script,
        "author": manifest.author,
        "adds": manifest.adds,
        "python": manifest.module is not None,
    }


def _stamp(folder: Path, *files: Path) -> str:
    """What changes when the manifest in ``folder`` or one of ``files`` does."""
    seen = []
    for path in (folder / MANIFEST, *files):
        try:
            held = path.stat()
        except OSError:
            continue
        seen.append(f"{path.name}:{held.st_mtime_ns}:{held.st_size}")
    return "|".join(seen)


class PageFeatures:
    """The features of one view's page."""

    def __init__(self, chosen: Iterable[str | Path] | None = None) -> None:
        self._folders: dict[str, Path] = {}
        self._chosen: dict[str, bool] | None = None
        self._copies: dict[str, tuple[str, tempfile.TemporaryDirectory]] = {}
        if chosen is None:
            return
        if isinstance(chosen, (str, Path)):
            raise ValueError("features is a list of installed features' ids and of folders, such as features=['org.example.paths']")
        self._chosen = {}
        for each in chosen:
            folder = Path(each).expanduser()
            if isinstance(each, Path) or (folder / MANIFEST).is_file():
                manifest = read_folder(folder)
                self._folders[manifest.id] = folder.resolve()
                self._chosen[manifest.id] = True
            else:
                self._chosen[store.named(each).id] = True

    @property
    def chosen(self) -> list[str | Path] | None:
        return None if self._chosen is None else [self._folders.get(id, id) for id in self._chosen]

    def listed(self) -> list[dict[str, Any]]:
        """Every feature this page can run, as its Settings show it."""
        installed = {feature.id: feature.as_dict() for feature in store.installed()}
        if self._chosen is None:
            return list(installed.values())
        listed = []
        for id, on in self._chosen.items():
            if id in self._folders:
                listed.append({**_shown(read_folder(self._folders[id])), "on": on, "folder": True})
            elif id in installed:
                listed.append({**installed[id], "on": on})
        return listed

    def carried(self) -> list[dict[str, Any]]:
        """The features that are on with their scripts, a waiting version's beside the current one's, as the page carries them."""
        carried: list[dict[str, Any]] = []
        try:
            listed = self.listed()
        except (OSError, Refused) as refused:
            warnings.warn(f"no feature runs in this page: {refused}", stacklevel=2)
            return carried
        for feature in listed:
            if not feature["on"]:
                continue
            versions = [feature["version"], *([feature["next"]] if feature["next"] else [])]
            try:
                scripts = {version: self.script(feature["id"], version) for version in versions}
            except (OSError, Refused) as refused:
                warnings.warn(f"{feature['name']} does not run in this page: {refused}", stacklevel=2)
                continue
            self._start(feature["id"], feature["next"] or feature["version"])
            carried.append({**feature, "scripts": scripts})
        return carried

    def _folder(self, id: str, version: str) -> tuple[Path, Manifest]:
        folder = self._folders.get(id) or store.folder_of(id, version)
        if id not in self._folders and version not in _versions(id):
            raise Refused(f"{id} {version} is not installed any more")
        return folder, read_folder(folder)

    def script(self, id: str, version: str) -> str:
        """A feature's script as the page can hold it."""
        folder, manifest = self._folder(id, version)
        return for_page((folder / manifest.script).read_text(encoding="utf-8"), f"cavitas-features/{id}/{version}/{manifest.script}")

    def answer(self, asked: Mapping[str, Any]) -> dict[str, Any]:
        """What the page asks about its features."""
        answers = {
            "list": lambda: {"features": self.listed()},
            "script": lambda: {"script": self.script(asked["feature"], asked["version"])},
            "start": lambda: self._start(asked["feature"], asked["version"]),
            "settle": lambda: self._settle(asked["feature"], asked["version"], bool(asked["started"])),
            "turn": lambda: self._turn(asked["feature"], bool(asked["on"])),
            "remove": lambda: self._remove(asked["feature"]),
            "changed": lambda: self._changed(asked["feature"], asked.get("seen")),
            "told": lambda: self._told(asked["feature"], str(asked["sentence"])),
        }
        do = answers.get(asked.get("do"))
        if do is None:
            return {"ok": False, "error": f"a question about features is one of {', '.join(answers)}"}
        try:
            return {"ok": True, **(do() or {})}
        except (Refused, OSError) as refused:
            return {"ok": False, "error": str(refused)}

    def _start(self, id: str, version: str) -> None:
        """The page runs this version: its Python is what the feature's commands are asked of."""
        folder, manifest = self._folder(id, version)
        if manifest.module and id in self._folders:
            stamp = _stamp(folder, *sorted((folder / WHEELS).glob("*.whl")), *own_python(folder, manifest))
            if id not in self._copies or self._copies[id][0] != stamp:
                copy = tempfile.TemporaryDirectory(prefix="cavitas-feature-")
                wheels = Path(copy.name) / WHEELS
                wheels.mkdir(parents=True)
                for wheel in (folder / WHEELS).glob("*.whl"):
                    shutil.copy(wheel, wheels)
                own = own_wheel(folder, manifest)
                if own is not None:
                    (wheels / own[0]).write_bytes(own[1])
                shutil.copy(folder / MANIFEST, copy.name)
                self._copies[id] = (stamp, copy)
            folder = Path(self._copies[id][1].name)
        WORKERS.start(id, folder, manifest.module, aloud=id in self._folders)

    def _settle(self, id: str, version: str, started: bool) -> None:
        store.settle(id, version, started)
        if not started and self._folders.get(id) is None:
            self._start(id, store.named(id).version)

    def _turn(self, id: str, on: bool) -> None:
        if self._chosen is not None:
            self._chosen[id] = on
        else:
            store.turn(id, on)
        if not on:
            WORKERS.stop(id)

    def _remove(self, id: str) -> None:
        if id in self._folders:
            raise Refused(f"{id} runs from {self._folders[id]}, which cavitas does not remove")
        WORKERS.stop(id)
        store.remove(id)
        if self._chosen is not None:
            self._chosen.pop(id, None)

    def _told(self, id: str, sentence: str) -> None:
        """What went wrong in the page of a feature that is being written, said where the page is served from."""
        if id in self._folders:
            print(f"cavitas: {sentence.removeprefix('cavitas: ')}", file=sys.stderr, flush=True)

    def _changed(self, id: str, seen: str | None) -> dict[str, Any]:
        """Held until a file of the feature's folder has changed since ``seen``."""
        until = time.monotonic() + HOLD_SECONDS
        while True:
            folder = self._folders[id]
            written = [path for part in ("web", "python") for path in sorted((folder / part).rglob("*")) if "__pycache__" not in path.parts]
            stamp = _stamp(folder, *written)
            if stamp != seen or time.monotonic() > until:
                return {"seen": stamp}
            time.sleep(LOOK_SECONDS)


def _versions(id: str) -> tuple[str | None, ...]:
    for feature in store.installed():
        if feature.id == id:
            return feature.version, feature.next
    return ()


def features_of(page: Any) -> PageFeatures:
    """The features of a :class:`~cavitas.studio.page.Page`: what it was given, a split's from its views, or those that are on."""
    held = page.__dict__.get("_features")
    if held is None:
        named = [features_of(view).chosen for view in getattr(page, "views", ())]
        chosen = None
        if any(each is not None for each in named):
            chosen = dict.fromkeys(feature for each in named for feature in each or ())
        held = page.__dict__["_features"] = PageFeatures(chosen)
    return held


def features_question(page: Any, request: Mapping[str, Any]) -> dict[str, Any] | None:
    """The answer to a question ``page`` asks about its features on the ``compute`` route; None for any other question."""
    asked = request.get("compute") or {}
    return features_of(page).answer(asked) if asked.get("op") == "features" else None


#: What a page that is served only to be looked at is told when it asks for such a change.
LOOKED_AT = {"ok": False, "error": "this page is served to be looked at; change what is installed on the machine that serves it"}


def changes_features(body: bytes) -> bool:
    """Whether a posted question turns an installed feature on or off, or removes one."""
    try:
        asked = json.loads(body)["compute"]
        return asked.get("op") == "features" and asked.get("do") in ("turn", "remove")
    except (ValueError, TypeError, KeyError, AttributeError):
        return False


def features_block(page: Any) -> str:
    """The features of ``page`` as a data block for its head; nothing where it runs none."""
    carried = features_of(page).carried()
    if not carried:
        return ""
    text = json.dumps(carried, separators=(",", ":")).replace("<", "\\u003c")
    return f'<script type="application/json" id="cavitas-features">{text}</script>'
