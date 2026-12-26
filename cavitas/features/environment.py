"""A feature's own Python environment: its wheels, and the cavitas of the Python that makes it.

``python -m cavitas.features.environment FOLDER`` makes ``FOLDER/environment`` from ``FOLDER/python/wheels``. The app
runs it so, with the Python it found on the machine. Nothing is fetched: uv makes the environment where there is one, and
Python's own ``venv`` and pip where there is not. cavitas and what it needs are not copied; the environment looks for
them, after its own packages, wherever the Python that makes it finds them.
"""

from __future__ import annotations

import os
import shutil
import site
import subprocess
import sys
import sysconfig
from pathlib import Path

from .bundle import MANIFEST, WHEELS, Refused, read_manifest

ENVIRONMENT = "environment"

#: Run in the new environment: what a wheel needs and nothing here has, then whether the feature's module can be found.
_CHECK = """
import importlib.metadata, importlib.util, sys
looked = "; it looked in " + ", ".join(path for path in sys.path if path)
try:
    import cavitas.feature_worker
except ModuleNotFoundError as missing:
    sys.exit(f"cavitas needs {missing.name}, which the feature's Python does not find{looked}")
module, names = sys.argv[1], sys.argv[2:]
for name in names:
    for wanted in importlib.metadata.requires(name) or ():
        try:
            from packaging.requirements import Requirement
        except ImportError:
            break
        need = Requirement(wanted)
        if need.marker and not need.marker.evaluate({"extra": ""}):
            continue
        try:
            held = importlib.metadata.version(need.name)
        except importlib.metadata.PackageNotFoundError:
            sys.exit(f"{name} needs {wanted.split(';')[0].strip()}, which is neither among the feature's wheels nor beside cavitas{looked}")
        if not need.specifier.contains(held, prereleases=True):
            sys.exit(f"{name} needs {wanted.split(';')[0].strip()}, and {need.name} here is {held}")
try:
    found = importlib.util.find_spec(module)
except ImportError:
    found = None
if found is None:
    sys.exit(f"the feature's wheels hold no module {module}")
"""


def python_in(folder: Path) -> Path:
    """The Python of the feature unpacked in ``folder``."""
    return folder / ENVIRONMENT / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python")


def ready(folder: Path) -> Path:
    """That Python, its environment made anew where the Python it came from has gone."""
    python = python_in(folder)
    if not python.exists():
        build(folder)
    return python


def build(folder: Path) -> None:
    """Make ``folder``'s environment from its wheels, or refuse it in the last sentence the tools said."""
    module = read_manifest((folder / MANIFEST).read_bytes()).module
    wheels = sorted((folder / WHEELS).glob("*.whl"))
    place, python = folder / ENVIRONMENT, python_in(folder)
    shutil.rmtree(place, ignore_errors=True)
    uv = shutil.which("uv")
    if uv:
        _run([uv, "venv", "--quiet", "--offline", "--no-config", "--python", sys.executable, place])
        _run([uv, "pip", "install", "--quiet", "--offline", "--no-config", "--no-index", "--no-deps", "--python", python, *wheels])
    else:
        _run([sys.executable, "-m", "venv", place])
        _run([python, "-m", "pip", "install", "--quiet", "--disable-pip-version-check", "--no-input", "--no-index", "--no-deps", *wheels])
    _look_here(python)
    _run([python, "-c", _CHECK, module, *(wheel.name.split("-")[0] for wheel in wheels)])


def _look_here(python: Path) -> None:
    """Let the environment find, after its own packages, whatever this Python finds: its site folders with what their
    ``.pth`` files add, and every other folder on its path, but for its own standard library and the folder it was started in."""
    told = _run([python, "-c", "import sysconfig; print(sysconfig.get_path('purelib'))"])
    beside = str(Path(__file__).resolve().parents[2])
    sites = [*site.getsitepackages(), *([site.getusersitepackages()] if site.ENABLE_USER_SITE else [])]
    given = [os.path.abspath(path) for path in os.environ.get("PYTHONPATH", "").split(os.pathsep) if path]
    standard = tuple(os.path.join(sysconfig.get_path(name), "") for name in ("stdlib", "platstdlib"))
    lines = [beside]
    for folder in sites:
        if os.path.isdir(folder):
            lines.append(f"import site; site.addsitedir({folder!r})")
    for path in map(os.path.abspath, filter(None, sys.path)):
        own = f"{path}{os.sep}".startswith(standard) and path not in sites
        started_in = path == os.getcwd() and path not in given
        if os.path.exists(path) and path not in lines and not own and not started_in:
            lines.append(path)
    (Path(told.strip()) / "cavitas-host.pth").write_text("\n".join(lines) + "\n", encoding="utf-8")


def _run(command: list[object]) -> str:
    clean = {name: value for name, value in os.environ.items() if name not in ("PYTHONPATH", "PYTHONHOME", "VIRTUAL_ENV") and not name.startswith("PIP_")}
    ran = subprocess.run([str(part) for part in command], capture_output=True, text=True, errors="replace", env=clean, stdin=subprocess.DEVNULL)
    if ran.returncode:
        said = [line.strip() for line in (ran.stderr or ran.stdout).splitlines() if line.strip()]
        raise Refused(f"the feature's Python could not be set up: {said[-1].removeprefix('ERROR: ') if said else 'no reason was given'}")
    return ran.stdout


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("python -m cavitas.features.environment FOLDER")
    try:
        build(Path(sys.argv[1]).resolve())
    except Refused as refused:
        raise SystemExit(str(refused)) from None
