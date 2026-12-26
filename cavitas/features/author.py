"""Writing a feature: ``cavitas feature new``, ``dev`` and ``pack`` (``spec/engine/extensions.md``)."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import zipfile
from pathlib import Path
from typing import Any

from .bundle import MANIFEST, WHEELS, Bundle, Manifest, Refused, own_python, read_manifest
from .wheel import add, own_wheel

EXAMPLE = Path(__file__).parent / "example"
_ID, _NAME = "org.example.diffusion-paths", "Diffusion Paths"


def new(name: str, into: str | Path = ".") -> Path:
    """Write a feature called ``name`` that runs as it is, in a new folder of ``into``, and return the folder."""
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    if not slug:
        raise Refused(f'"{name}" has no letter or number to name a folder by')
    folder = Path(into) / slug
    if folder.exists():
        raise Refused(f"{folder} exists already; choose another name")
    title = name if name != slug else slug.replace("-", " ").title()
    written = {}
    for source in sorted(EXAMPLE.rglob("*")):
        if source.is_file() and "__pycache__" not in source.parts:
            text = source.read_text(encoding="utf-8").replace(_ID, f"org.example.{slug}")
            shown = title if source.suffix == ".md" else json.dumps(title, ensure_ascii=False)[1:-1]
            written[source.relative_to(EXAMPLE)] = text.replace(_NAME, shown)
    read_manifest(written[Path(MANIFEST)].encode())
    for place, text in written.items():
        (folder / place).parent.mkdir(parents=True, exist_ok=True)
        (folder / place).write_text(text, encoding="utf-8")
    return folder


def pack(folder: str | Path, into: str | Path = ".") -> Path:
    """Check the feature in ``folder`` as an installer would, write its zip into ``into``, and return the zip."""
    folder = Path(folder)
    try:
        manifest = read_manifest((folder / MANIFEST).read_bytes())
    except FileNotFoundError:
        raise Refused(f"{folder} has no {MANIFEST}; cavitas feature new NAME writes one") from None
    _check_sources(folder, manifest)
    path = Path(into) / f"{manifest.id.rsplit('.', 1)[1]}-{manifest.version}.zip"
    partial = path.with_name(f".{path.name}.part")
    names = [MANIFEST, manifest.script, *(f"{WHEELS}{wheel.name}" for wheel in sorted((folder / WHEELS).glob("*.whl"))), "README.md", "LICENSE"]
    try:
        with zipfile.ZipFile(partial, "w", zipfile.ZIP_DEFLATED) as written:
            for name in names:
                if (folder / name).is_file():
                    add(written, name, (folder / name).read_bytes())
            own = own_wheel(folder, manifest)
            if own is not None:
                add(written, f"{WHEELS}{own[0]}", own[1])
        with Bundle(partial, here=manifest.platforms[0] if manifest.platforms else None):
            pass
        partial.replace(path)
    finally:
        partial.unlink(missing_ok=True)
    return path


_NAMED = re.compile(r"""\bid\s*:\s*["'`]((?:[A-Za-z0-9-]+\.)+[A-Za-z0-9-]+)["'`]""")


def _check_sources(folder: Path, manifest: Manifest) -> None:
    """Refuse what an installed feature would only fail at in a page: another id than its manifest's, or code that cannot be read."""
    script = folder / manifest.script
    if script.is_file():
        ids = _NAMED.findall(script.read_text(encoding="utf-8", errors="replace"))
        if ids and manifest.id not in ids:
            raise Refused(f'"{manifest.script}" calls itself {ids[0]}, and {MANIFEST} calls it {manifest.id}; the two must be the same')
        node = shutil.which("node")
        if node:
            told = subprocess.run([node, "--input-type=module", "--check"], input=script.read_bytes(), capture_output=True)
            said = told.stderr.decode(errors="replace").splitlines()
            if told.returncode and any("SyntaxError" in line for line in said):
                line = re.search(r":(\d+)$", said[0])
                raise Refused(f'"{manifest.script}"{f", line {line[1]}" if line else ""}: {next(line for line in said if "SyntaxError" in line)}')
    for path in own_python(folder, manifest):
        if path.suffix == ".py":
            try:
                compile(path.read_bytes(), str(path), "exec")
            except SyntaxError as error:
                raise Refused(f'"{path.relative_to(folder).as_posix()}", line {error.lineno}: SyntaxError: {error.msg}') from None


def example_run(frames: int = 400) -> Any:
    """A small run for a feature to be tried on: atoms that wander through the faces of a copper cell."""
    import numpy as np
    from ase.build import bulk

    from ..studio.trajectory import Trajectory

    atoms = bulk("Cu", cubic=True) * (3, 3, 3)
    steps = np.random.default_rng(0).normal(0.0, 0.12, (frames, len(atoms), 3))
    steps[0] = 0
    positions = atoms.get_positions() + np.cumsum(steps, axis=0)
    length = atoms.cell.lengths()
    return Trajectory(atoms, positions % length)


def dev(folder: str | Path, target: Any = None, *, port: int = 0) -> int:
    """Serve a page that runs the feature in ``folder`` and starts it again when a file of it changes; until Ctrl-C."""
    import webbrowser

    from ..studio import reach
    from ..studio.present import auto_mode
    from ..studio.web import View

    shown = {"autoplay": True, "atom_scale": 0.2} if target is None else {}
    view = View(example_run() if target is None else target, cavities=(), features=[Path(folder)], **shown)
    link = reach.route()
    view.serve(host=reach.bind_host(link), port=port, link=link)
    if link == reach.TUNNEL and auto_mode() == "popup":
        webbrowser.open_new(view.open_url)
    print(f"Serving {view.open_url} with the feature in {folder} -- Ctrl-C to quit", flush=True)
    if view.wait():
        print("", flush=True)
    view.stop()
    return 0
