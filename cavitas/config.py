"""Where things are, as data the package reads at run time.

Nothing in cavitas has needed this until now: every path was an argument, which
is why no module names a directory. An export changes that, because a cache
that has to be named on every call is a cache nobody reuses.

The file is looked for in three places, most specific first, and its absence is
never an error: every setting has a default that works in the directory the
operator is standing in. cavitas ships no configuration file.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

FILE_NAME = "cavitas.json"

#: Every setting, with the value used when no file names it.
DEFAULTS: dict[str, str] = {
    "cache": ".cavitas-cache",
    "structures": ".",
    "signoffs": "cavitas-signoffs",
}


def search_path() -> list[Path]:
    """The files consulted, in the order they win."""
    named = os.environ.get("CAVITAS_CONFIG")
    if named:
        return [Path(named).expanduser()]
    return [Path.cwd() / FILE_NAME, Path.home() / ".config" / "cavitas" / FILE_NAME]


def settings() -> dict[str, str]:
    """The resolved configuration, carrying the file each value came from.

    An unknown key is refused by name rather than ignored: a misspelt setting
    that is silently dropped looks exactly like a setting that had no effect.
    """
    resolved = dict(DEFAULTS) | {"config_file": ""}
    for candidate in search_path():
        if not candidate.is_file():
            continue
        record = json.loads(candidate.read_text(encoding="utf-8"))
        unknown = sorted(set(record) - set(DEFAULTS))
        if unknown:
            raise ValueError(
                f"{candidate} sets {', '.join(unknown)}, which cavitas does not read; "
                f"the settings are {', '.join(sorted(DEFAULTS))}"
            )
        resolved |= {key: str(value) for key, value in record.items()}
        resolved["config_file"] = str(candidate)
        break
    return resolved


def cache_directory(override: str | Path | None = None) -> Path:
    """Where exported records are kept, flag then environment then file."""
    return _resolve("cache", "CAVITAS_CACHE", override)


def structures_directory(override: str | Path | None = None) -> Path:
    """Where structures are read from when no path is given."""
    return _resolve("structures", "CAVITAS_STRUCTURES", override)


def signoff_directory(override: str | Path | None = None) -> Path:
    """Where an agent channel's sign-off records are written, flag then environment then file."""
    return _resolve("signoffs", "CAVITAS_SIGNOFFS", override)


def _resolve(key: str, variable: str, override: str | Path | None) -> Path:
    if override:
        return Path(override).expanduser()
    named = os.environ.get(variable)
    if named:
        return Path(named).expanduser()
    return Path(settings()[key]).expanduser()
