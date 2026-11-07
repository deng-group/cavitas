"""Looking around the machine that will do the saving.

A browser will not show its own save dialog to a page in a notebook frame, and
even where it does, the dialog it shows browses the *laptop*: the folders it
offers are the ones beside the browser, and over an SSH tunnel none of them is
the machine holding the structure. The panel therefore browses for itself. This
module is the far half of that — the one that can actually see the filesystem
the file is wanted on — and :mod:`cavitas.studio.panel_export` writes into the
directory it hands back.

Two questions arrive here and nothing else: what is in a directory, and make me
one. Both answer with an error rather than raising, for the same reason the
export does: the caller is a request handler on a background thread or a widget
callback in an idle kernel, and a traceback in either place reaches nobody.

What this can see is what the interpreter can see, which is the whole point:
the person at the panel is the person who started the interpreter, and the
dialog they are missing would have browsed the same filesystem with the same
rights. The channels it arrives on are loopback and the notebook's own kernel
socket — the two the panel already reports its state over, and neither reaches
further than the machine the session is on. See :mod:`cavitas.studio.transport`.
"""

from __future__ import annotations

import errno
import os
from pathlib import Path
from typing import Any, Mapping

#: The shape of the question the panel asks. Bumped when a field's meaning
#: changes, so a page cached from an older wheel is refused rather than misread.
PANEL_BROWSE_VERSION = 1

#: How many names one answer carries, per kind. A directory of a hundred
#: thousand files is a real thing on a cluster, and a listing of it is neither
#: readable nor worth the seconds it costs to serialize; the panel says so and
#: offers the path field instead.
MAX_ENTRIES = 1000


def browse_request(request: Mapping[str, Any], *, directory: str | Path | None = None) -> dict[str, Any]:
    """Answer one question about the filesystem this session is running on.

    ``directory`` is where the session saves by default, which is what an
    opening listing shows and what the working-directory shortcut points at.
    """
    answer: dict[str, Any] = {"id": str(request.get("id", "")), "ok": False}
    try:
        if int(request.get("version", 0)) != PANEL_BROWSE_VERSION:
            raise ValueError("this page was built against a different version of cavitas")
        action = str(request.get("action", "list"))
        root = _default_directory(directory)
        if action == "list":
            return {**answer, "ok": True, **listing(request.get("path") or root, root)}
        if action == "folder":
            made = _make_folder(request.get("path") or root, str(request.get("name") or ""))
            return {**answer, "ok": True, **listing(made, root)}
        raise ValueError(f"a browse asks to list or to make a folder, not to {action!r}")
    except Exception as error:  # noqa: BLE001 - the panel is the only place this can be reported
        return {**answer, "error": _plainly(error)}


def listing(path: str | Path, root: str | Path | None = None) -> dict[str, Any]:
    """One directory as the panel draws it: where it is, what is in it, where else to go.

    Directories and files are counted apart because they are drawn apart — the
    directories are the way onward and the files are there to be recognised and
    written over. A name that cannot be read at all is left out rather than
    failing the listing: a folder holding one entry belonging to another user is
    still a folder worth walking through.
    """
    here = _resolve(path)
    if not here.exists():
        raise FileNotFoundError(errno.ENOENT, "no such directory", str(here))
    if not here.is_dir():
        raise NotADirectoryError(errno.ENOTDIR, "not a directory", str(here))
    directories: list[dict[str, Any]] = []
    files: list[dict[str, Any]] = []
    truncated = False
    with os.scandir(here) as entries:
        for entry in entries:
            if entry.name.startswith("."):
                continue
            try:
                into = entry.is_dir()
            except OSError:
                continue
            target = directories if into else files
            if len(target) >= MAX_ENTRIES:
                truncated = True
                continue
            target.append({"name": entry.name, "kind": "dir" if into else "file"})
    directories.sort(key=_sorted_by_name)
    files.sort(key=_sorted_by_name)
    return {
        "path": str(here),
        "name": here.name or str(here),
        "parent": None if here.parent == here else str(here.parent),
        "entries": directories + files,
        "truncated": truncated,
        "writable": os.access(here, os.W_OK),
        "places": places(root),
        "separator": os.sep,
    }


def places(root: str | Path | None = None) -> list[dict[str, str]]:
    """The handful of directories worth one click, in the order they are useful.

    The session's own directory comes first because it is where a save landed
    before this panel existed and where most of them still belong. The rest are
    the ones an operating system puts on the side of its own dialog, minus any
    that do not exist on this machine — a headless node has no Desktop, and an
    empty row pointing at one is worse than a row that is not there.
    """
    found: list[dict[str, str]] = []
    seen: set[str] = set()

    def offer(label: str, path: Path | None) -> None:
        if path is None:
            return
        try:
            resolved = path.expanduser().resolve()
        except OSError:
            return
        key = str(resolved)
        if key in seen or not resolved.is_dir():
            return
        seen.add(key)
        found.append({"label": label, "path": key})

    offer("Working directory", Path(root) if root is not None else Path.cwd())
    home = Path.home()
    offer("Home", home)
    for name in ("Desktop", "Documents", "Downloads"):
        offer(name, home / name)
    offer("Root", Path(Path.cwd().anchor or os.sep))
    return found


def _default_directory(directory: str | Path | None) -> Path:
    """Where the panel opens: the session's save directory, or where it is running."""
    return _resolve(directory) if directory is not None else Path.cwd().resolve()


def _resolve(path: str | Path) -> Path:
    """One path as this machine understands it, with ``~`` and ``..`` settled."""
    text = str(path).strip()
    if not text:
        raise ValueError("a browse needs a directory to look in")
    return Path(text).expanduser().resolve()


def _make_folder(path: str | Path, name: str) -> Path:
    """Make one directory inside another, under a name that names nothing else.

    Only a single component is accepted, so the button that says "new folder"
    cannot be made to write one three levels up: a name carrying a separator is
    refused rather than quietly flattened, because a folder appearing somewhere
    other than where it was asked for is worse than a refusal.
    """
    stripped = name.strip()
    if not stripped or stripped in {".", ".."} or Path(stripped).name != stripped:
        raise ValueError("a new folder takes a plain name, without a path in it")
    made = _resolve(path) / stripped
    made.mkdir(parents=False, exist_ok=True)
    return made


def _sorted_by_name(entry: Mapping[str, Any]) -> tuple[str, str]:
    """Case-insensitively, the way every file manager on every system does."""
    name = str(entry["name"])
    return (name.casefold(), name)


def _plainly(error: Exception) -> str:
    """One sentence about what went wrong, in the words the panel can show.

    The errors this raises are almost all the operating system's, and their
    stringification is a path and a number. What the person at the panel needs
    is the sentence, so the common three are said in full and anything else
    falls back to the type and the message the export answers with.
    """
    if isinstance(error, PermissionError):
        return f"PermissionError: {getattr(error, 'filename', None) or 'that directory'} cannot be read"
    if isinstance(error, FileNotFoundError):
        return f"FileNotFoundError: {getattr(error, 'filename', None) or 'that directory'} is not there"
    if isinstance(error, FileExistsError):
        return f"FileExistsError: {getattr(error, 'filename', None) or 'that name'} is taken"
    if isinstance(error, NotADirectoryError):
        return f"NotADirectoryError: {getattr(error, 'filename', None) or 'that path'} is not a directory"
    return f"{type(error).__name__}: {error}"
