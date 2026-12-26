"""A feature's zip and its manifest, checked whole before anything is written (``spec/engine/extensions.md``).

The app checks the same zip in Rust (``rust/cavitas-features/src/bundle.rs``) and refuses it in the same words;
``tests/data/feature-bundles.json`` holds both to it.
"""

from __future__ import annotations

import json
import platform
import re
import stat
import zipfile
import zlib
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .script import refusal
from .versions import ENGINE_API, satisfies

MANIFEST = "cavitas-feature.json"
WHEELS = "python/wheels/"
PLATFORMS = ("darwin-arm64", "darwin-x86_64", "linux-arm64", "linux-x86_64", "windows-arm64", "windows-x86_64")

MAX_FILES = 5000
MAX_BYTES = 512 * 2**20
MAX_SCRIPT_BYTES = 16 * 2**20
MAX_MANIFEST_BYTES = 64 * 2**10

ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9-]*(\.[A-Za-z0-9][A-Za-z0-9-]*)+")
VERSION = re.compile(r"[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?")
_MODULE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*")
_SCRIPT = re.compile(r"web/.*\.m?js")
_DEVICE = re.compile(r"(con|prn|aux|nul|com[1-9]|lpt[1-9])", re.IGNORECASE)
_REQUIRED = ("id", "name", "version", "engineApi", "script")
_FIELDS = ("$schema", *_REQUIRED, "author", "adds", "platforms", "python")


class Refused(ValueError):
    """Why a feature cannot be installed, in the sentence to show."""


@dataclass(frozen=True)
class Manifest:
    """What ``cavitas-feature.json`` says."""

    id: str
    name: str
    version: str
    engine_api: str
    script: str
    author: str | None = None
    adds: str | None = None
    platforms: tuple[str, ...] = ()
    module: str | None = None
    """The Python module that offers the feature's commands."""


def this_platform() -> str:
    machine = platform.machine().lower()
    machine = {"amd64": "x86_64", "aarch64": "arm64"}.get(machine, machine)
    return f"{platform.system().lower()}-{machine}"


def _line(value: Any, longest: int) -> bool:
    return isinstance(value, str) and 1 <= len(value) <= longest and bool(value.strip()) and not re.search(r"[\x00-\x1f\x7f]", value)


def _inside(name: str) -> bool:
    """Whether ``name`` stays in the folder it is unpacked into, on every system."""
    parts = name.removesuffix("/").split("/")
    return not re.search(r"[\x00-\x1f\\:]", name) and all(part not in ("", ".", "..") for part in parts)


def _portable(name: str) -> bool:
    """Whether every system can hold ``name`` as it is: Windows drops a part's last dot or space, and keeps some names for devices."""
    parts = name.removesuffix("/").split("/")
    return not re.search(r'[<>"|?*]', name) and not any(part[-1:] in (".", " ") or _DEVICE.fullmatch(part.split(".")[0]) for part in parts)


def read_manifest(raw: bytes) -> Manifest:
    """The manifest ``raw`` holds; :class:`Refused` names the first thing wrong with it."""
    try:
        given = json.loads(raw.decode("utf-8"))
    except ValueError:
        raise Refused(f"{MANIFEST} is not JSON") from None
    if not isinstance(given, dict):
        raise Refused(f"{MANIFEST} must hold one object")
    unknown = sorted(set(given) - set(_FIELDS))
    if unknown:
        raise Refused(f'{MANIFEST} has "{unknown[0]}", which is no field of a manifest')
    for key in _REQUIRED:
        if key not in given:
            raise Refused(f'{MANIFEST} has no "{key}"')
    python, platforms = given.get("python"), given.get("platforms", [])
    script = given["script"]
    checks = (
        ("id", isinstance(given["id"], str) and len(given["id"]) <= 100 and bool(ID.fullmatch(given["id"])), "a reversed domain name such as org.example.paths"),
        ("name", _line(given["name"], 60), "one line of 1 to 60 characters"),
        ("version", isinstance(given["version"], str) and len(given["version"]) <= 64 and bool(VERSION.fullmatch(given["version"])), "a version such as 0.1.0"),
        ("engineApi", isinstance(given["engineApi"], str) and satisfies(given["engineApi"]) is not None, "a range of versions such as >=0.2 <0.3"),
        ("script", isinstance(script, str) and _inside(script) and bool(_SCRIPT.fullmatch(script)), "a .js file under web/, such as web/index.js"),
        ("author", "author" not in given or _line(given["author"], 100), "one line of 1 to 100 characters"),
        ("adds", "adds" not in given or _line(given["adds"], 200), "one line of 1 to 200 characters"),
        ("platforms", "platforms" not in given or (isinstance(platforms, list) and bool(platforms) and all(each in PLATFORMS for each in platforms)), f"a list of {', '.join(PLATFORMS)}"),
        ("python", "python" not in given or (isinstance(python, dict) and list(python) == ["module"] and isinstance(python["module"], str) and bool(_MODULE.fullmatch(python["module"]))), 'an object with the module to import, such as {"module": "paths.commands"}'),
    )
    for key, right, expected in checks:
        if not right:
            raise Refused(f'{MANIFEST}: "{key}" must be {expected}')
    return Manifest(given["id"], given["name"], given["version"], given["engineApi"], script, given.get("author"), given.get("adds"), tuple(platforms), python["module"] if python else None)


def check_host(manifest: Manifest, here: str | None = None) -> None:
    """Refuse a feature made for another platform or another version of the feature interface."""
    here = here or this_platform()
    if manifest.platforms and here not in manifest.platforms:
        raise Refused(f"{manifest.name} {manifest.version} runs on {', '.join(manifest.platforms)}, and this is {here}")
    if not satisfies(manifest.engine_api):
        raise Refused(f"{manifest.name} ({manifest.id}) requires engineApi {manifest.engine_api}; running engineApi is {ENGINE_API}")


def check_files(manifest: Manifest, script: bytes | None, wheels: int) -> None:
    """Refuse a feature whose files are not what its manifest says."""
    if script is None:
        raise Refused(f'there is no "{manifest.script}", which {MANIFEST} names as the script')
    if len(script) > MAX_SCRIPT_BYTES:
        raise Refused(f'"{manifest.script}" is larger than {MAX_SCRIPT_BYTES >> 20} MB')
    try:
        said = refusal(script.decode("utf-8"), manifest.script)
    except UnicodeDecodeError:
        said = f'"{manifest.script}" is not UTF-8 text'
    if said:
        raise Refused(said)
    if manifest.module and not wheels:
        raise Refused(f"{MANIFEST} names a Python module, and there is no wheel under {WHEELS}")
    if wheels and not manifest.module:
        raise Refused(f"there are wheels under {WHEELS}, and {MANIFEST} names no Python module")


def _is_wheel(name: str) -> bool:
    return name.startswith(WHEELS) and name.endswith(".whl") and "/" not in name[len(WHEELS) :]


class Bundle:
    """A feature's zip whose names, sizes, manifest and script have been checked."""

    def __init__(self, path: str | Path, here: str | None = None) -> None:
        try:
            self._zip = zipfile.ZipFile(path)
        except zipfile.BadZipFile:
            raise Refused("this is not a zip archive") from None
        try:
            self._entries = self._checked()
            self.manifest = read_manifest(self._manifest())
            check_host(self.manifest, here)
            names = {entry.filename for entry in self._entries}
            script = self.manifest.script if self.manifest.script in names else None
            if script and self._zip.getinfo(script).file_size > MAX_SCRIPT_BYTES:
                raise Refused(f'"{script}" is larger than {MAX_SCRIPT_BYTES >> 20} MB')
            check_files(self.manifest, script and self._read(script), sum(map(_is_wheel, names)))
        except BaseException:
            self._zip.close()
            raise

    def __enter__(self) -> Bundle:
        return self

    def __exit__(self, *_: object) -> None:
        self._zip.close()

    def _checked(self) -> list[zipfile.ZipInfo]:
        entries = self._zip.infolist()
        if len(entries) > MAX_FILES:
            raise Refused(f"the zip holds {len(entries)} files, and a feature may hold {MAX_FILES}")
        files: set[str] = set()
        folders: set[str] = set()
        for entry in entries:
            name = entry.orig_filename
            if stat.S_ISLNK(entry.external_attr >> 16):
                raise Refused(f'the zip holds a link, "{name}"; a feature holds files only')
            if not _inside(name):
                raise Refused(f'"{name}" is outside the feature\'s own folder')
            if not _portable(name):
                raise Refused(f'"{name}" is a name Windows cannot hold')
            if entry.flag_bits & 1:
                raise Refused(f'"{name}" is encrypted')
            low = name.lower().removesuffix("/")
            parts = low.split("/")
            above = {"/".join(parts[:end]) for end in range(1, len(parts))}
            if name.endswith("/"):
                above.add(low)
            elif low in files or low in folders:
                raise Refused(f'the zip holds "{name}" twice')
            else:
                files.add(low)
            if above & files:
                raise Refused(f'the zip holds "{name}" twice')
            folders |= above
        if sum(entry.file_size for entry in entries) > MAX_BYTES:
            raise Refused(f"the zip unpacks to more than {MAX_BYTES >> 20} MB")
        return [entry for entry in entries if not entry.filename.endswith("/")]

    def _manifest(self) -> bytes:
        try:
            entry = self._zip.getinfo(MANIFEST)
        except KeyError:
            raise Refused(f"the zip has no {MANIFEST} at its top") from None
        if entry.file_size > MAX_MANIFEST_BYTES:
            raise Refused(f"{MANIFEST} is larger than {MAX_MANIFEST_BYTES >> 10} kB")
        return self._read(MANIFEST)

    def _read(self, name: str) -> bytes:
        try:
            return self._zip.read(name)
        except (zipfile.BadZipFile, zlib.error, EOFError, NotImplementedError):
            raise Refused(f'the zip is damaged at "{name}"') from None

    def unpack(self, folder: Path) -> None:
        """Write every file under ``folder``, which exists; no file grows past the size the zip gave for it."""
        for entry in self._entries:
            place = folder / entry.filename
            place.parent.mkdir(parents=True, exist_ok=True)
            try:
                with self._zip.open(entry) as source, place.open("xb") as target:
                    while block := source.read(1 << 20):
                        target.write(block)
            except (zipfile.BadZipFile, zlib.error, EOFError, NotImplementedError):
                raise Refused(f'the zip is damaged at "{entry.filename}"') from None


def own_python(folder: Path, manifest: Manifest) -> list[Path]:
    """The files of the module ``manifest`` names, where it stands in ``folder``'s ``python/``; none where it names none or a wheel of its name is there."""
    if manifest.module is None:
        return []
    top = manifest.module.split(".")[0]
    wheels = [wheel.name.split("-")[0] for wheel in (folder / WHEELS).glob("*.whl")]
    if top in wheels:
        return []
    alone = folder / "python" / f"{top}.py"
    files = [alone] if alone.is_file() else sorted(path for path in (folder / "python" / top).rglob("*") if path.is_file() and "__pycache__" not in path.parts)
    if not files and not wheels:
        raise Refused(f"{MANIFEST} names the Python module {manifest.module}, and there is no python/{top} beside it")
    return files


def read_folder(folder: Path, here: str | None = None) -> Manifest:
    """The manifest of a feature that stands in ``folder``, checked as its zip would be."""
    try:
        manifest = read_manifest((folder / MANIFEST).read_bytes())
    except FileNotFoundError:
        raise Refused(f"{folder} has no {MANIFEST}") from None
    check_host(manifest, here)
    script = folder / manifest.script
    wheels = len(list((folder / WHEELS).glob("*.whl"))) + bool(own_python(folder, manifest))
    check_files(manifest, script.read_bytes() if script.is_file() else None, wheels)
    return manifest
