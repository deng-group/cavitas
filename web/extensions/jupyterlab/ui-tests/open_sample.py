"""Double-click each sample file in a headless JupyterLab and wait for its cavitas View to draw.

Run from web/extensions/jupyterlab after `pnpm build:prod`: `python ui-tests/open_sample.py [port]`.
The server is the `jupyter` on PATH; the kernel imports cavitas from the repository this file is in.
"""

import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

import ase.io
import numpy as np
from playwright.sync_api import sync_playwright

EXTENSION = Path(__file__).resolve().parents[1]
REPOSITORY = EXTENSION.parents[2]
SAMPLE = REPOSITORY / "sample_data" / "Al_0co2-1.cif"
TOKEN = "cavitas-open-sample"
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 9251


def write_samples(root: Path) -> list[str]:
    shutil.copy(SAMPLE, root / SAMPLE.name)
    atoms = ase.io.read(SAMPLE)
    ase.io.write(root / "POSCAR", atoms, format="vasp")
    rng = np.random.default_rng(0)
    frames = []
    for _ in range(5):
        frame = atoms.copy()
        frame.positions += rng.normal(0.0, 0.05, frame.positions.shape)
        frames.append(frame)
    ase.io.write(root / "run.extxyz", frames)
    symbols = list(dict.fromkeys(atoms.get_chemical_symbols()))
    order = sorted(range(len(atoms)), key=lambda site: symbols.index(atoms[site].symbol))
    lines = ["fixed cell", "1.0", *(" ".join(f"{x:.8f}" for x in row) for row in atoms.cell)]
    lines += [" ".join(symbols), " ".join(str(atoms.get_chemical_symbols().count(s)) for s in symbols)]
    for number, frame in enumerate(frames, 1):
        lines.append(f"Direct configuration= {number}")
        fractional = frame.get_scaled_positions(wrap=False)
        lines += [" ".join(f"{x:.8f}" for x in fractional[site]) for site in order]
    (root / "XDATCAR").write_text("\n".join(lines) + "\n")
    return [SAMPLE.name, "POSCAR", "run.extxyz", "XDATCAR"]


def start_lab(root: Path) -> subprocess.Popen:
    extensions = root / ".jupyter-path" / "labextensions"
    extensions.mkdir(parents=True)
    (extensions / "cavitas-jupyterlab").symlink_to(EXTENSION / "cavitas_jupyterlab" / "labextension")
    environment = {
        **os.environ,
        "JUPYTER_PATH": str(root / ".jupyter-path"),
        "PYTHONPATH": str(REPOSITORY),
        "OMP_NUM_THREADS": "1",
        "OPENBLAS_NUM_THREADS": "1",
    }
    command = [
        "jupyter", "lab", "--no-browser", f"--port={PORT}", "--ServerApp.port_retries=0",
        f"--IdentityProvider.token={TOKEN}", f"--ServerApp.root_dir={root}",
        "--KernelManager.transport=ipc",
    ]
    server = subprocess.Popen(command, env=environment, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    for _ in range(120):
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{PORT}/api/status?token={TOKEN}", timeout=1)
            return server
        except OSError:
            time.sleep(0.5)
    server.kill()
    raise RuntimeError(f"jupyter lab did not answer on port {PORT}")


def open_by_double_click(page, name: str) -> float:
    started = time.monotonic()
    exact = page.locator(".jp-DirListing-itemText", has_text=re.compile(f"^{re.escape(name)}$"))
    page.locator(".jp-DirListing-item", has=exact).dblclick()
    current = page.locator("#jp-main-dock-panel .lm-TabBar-tab.lm-mod-current .lm-TabBar-tabLabel")
    current.filter(has_text=f"{name}.cavitas.ipynb").wait_for(timeout=60_000)
    notebook = page.locator(".jp-NotebookPanel:visible")
    try:
        notebook.locator(".jp-OutputArea-output iframe").first.wait_for(timeout=120_000)
    except Exception:
        print(f"{name}: no View drawn; the notebook reads:\n{notebook.inner_text()}")
        raise
    frame = notebook.frame_locator(".jp-OutputArea-output iframe").first
    frame.locator("canvas").first.wait_for(timeout=60_000)
    return time.monotonic() - started


def main() -> int:
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        names = write_samples(root)
        server = start_lab(root)
        try:
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch()
                page = browser.new_page()
                page.goto(f"http://127.0.0.1:{PORT}/lab?token={TOKEN}")
                page.locator(".jp-DirListing-item").first.wait_for(timeout=60_000)
                for name in names:
                    seconds = open_by_double_click(page, name)
                    written = (root / f"{name}.cavitas.ipynb").is_file()
                    print(f"{name}: View drawn in {seconds:.1f} s, notebook written: {written}")
                browser.close()
        finally:
            server.terminate()
            server.wait(timeout=30)
    return 0


if __name__ == "__main__":
    sys.exit(main())
