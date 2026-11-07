"""Run every example in skill/llms.txt, AGENTS.md and docs/quickstart.md.

Each file's ```python blocks run in order in one namespace, as cells of a notebook would, in a fresh directory
holding a copy of sample_data/; `cavitas` is imported from this checkout. A ```bash block that is a `pip install`
runs, with --install, into a throwaway venv that sees this interpreter's packages. A ```bash block of `cavitas` verbs
runs line by line, after every served view in the namespace has been opened in headless Chromium, as the human
would open it. Every server cavitas starts while the examples run binds a loopback port in --ports.

    python docs/run_examples.py [--install] [--ports 9250-9299] [files ...]
"""

import argparse
import os
import re
import shlex
import shutil
import site
import subprocess
import sys
import tempfile
import time
import traceback
from pathlib import Path

os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")

REPOSITORY = Path(__file__).resolve().parents[1]
DOCUMENTS = ["skill/llms.txt", "AGENTS.md", "docs/quickstart.md"]
BLOCK = re.compile(r"^```(\w+)\n(.*?)^```", re.MULTILINE | re.DOTALL)


def confine_ports(first: int, last: int) -> None:
    from http.server import ThreadingHTTPServer

    from cavitas.studio import serving, session

    def bound(host, port, handler, *, prefer=True):
        if port:
            return ThreadingHTTPServer((host, port), handler)
        for candidate in range(first, last + 1):
            try:
                return ThreadingHTTPServer((host, candidate), handler)
            except OSError:
                continue
        raise OSError(f"no free port in {first}-{last}")

    serving._bound = bound
    session.DEFAULT_LINK_PORT = last - 3


OPEN_PAGE = """
import sys, time
from playwright.sync_api import sync_playwright
with sync_playwright() as playwright:
    playwright.chromium.launch().new_page().goto(sys.argv[1])
    while True:
        time.sleep(60)
"""


class Human:
    """A headless browser per served view, opened as the person at the screen would open it."""

    def __init__(self) -> None:
        self.browsers: dict[str, subprocess.Popen] = {}

    def open_views(self, namespace: dict, environment: dict) -> None:
        from cavitas.studio.page import Page

        for value in list(namespace.values()):
            if isinstance(value, Page) and value.url and value.url not in self.browsers:
                self.browsers[value.url] = subprocess.Popen([sys.executable, "-c", OPEN_PAGE, value.url])
                wait_for_view(environment)

    def close(self) -> None:
        for browser in self.browsers.values():
            browser.terminate()
            browser.wait(timeout=30)


def wait_for_view(environment: dict) -> None:
    for _ in range(120):
        listed = subprocess.run([sys.executable, "-m", "cavitas", "viewing"], env=environment, capture_output=True)
        if listed.returncode == 0:
            return
        time.sleep(0.5)
    raise RuntimeError(f"the opened page never reached the agent channel: {listed.stderr.decode()}")


def run_verbs(code: str, environment: dict) -> None:
    for line in code.splitlines():
        words = shlex.split(line, comments=True)
        if not words:
            continue
        if words[0] != "cavitas":
            raise ValueError(f"not a cavitas verb: {line}")
        ran = subprocess.run([sys.executable, "-m", "cavitas", *words[1:]], env=environment, capture_output=True, text=True)
        if ran.returncode != 0:
            raise RuntimeError(f"{line}\nexit {ran.returncode}: {ran.stderr.strip()}")


def run_install(command: str, scratch: Path) -> None:
    environment = scratch / "venv"
    subprocess.run([sys.executable, "-m", "venv", str(environment)], check=True)
    packages = next(environment.glob("lib/python*/site-packages"))
    (packages / "parent.pth").write_text("\n".join(site.getsitepackages()) + "\n")
    arguments = shlex.split(command)[2:]
    subprocess.run([str(environment / "bin" / "pip"), "install", "--no-deps", "-q", *arguments], cwd=REPOSITORY, check=True)
    probe = "import cavitas, sys; sys.stdout.write(cavitas.__file__)"
    found = subprocess.run([str(environment / "bin" / "python"), "-c", probe], cwd=scratch, capture_output=True, text=True)
    if not found.stdout.startswith(str(REPOSITORY)):
        raise RuntimeError(f"the install did not make this checkout importable: {found.stdout or found.stderr}")


def run_document(name: str, install: bool) -> list[tuple[str, int, float, str]]:
    text = (REPOSITORY / name).read_text(encoding="utf-8")
    results = []
    namespace: dict = {"__name__": "__main__"}
    with tempfile.TemporaryDirectory() as directory:
        scratch = Path(directory)
        shutil.copytree(REPOSITORY / "sample_data", scratch / "sample_data")
        os.chdir(scratch)
        os.environ["CAVITAS_AGENT_DIR"] = str(scratch / "agent")
        environment = {**os.environ, "PYTHONPATH": str(REPOSITORY)}
        human = Human()
        for match in BLOCK.finditer(text):
            language, code = match.groups()
            line = text[: match.start()].count("\n") + 1
            started = time.monotonic()
            try:
                if language == "python":
                    exec(compile(code, f"{name}:{line}", "exec"), namespace)
                elif language == "bash" and code.startswith("pip install") and install:
                    run_install(code.strip(), scratch)
                elif language == "bash" and code.startswith("cavitas "):
                    human.open_views(namespace, environment)
                    run_verbs(code, environment)
                else:
                    results.append((name, line, 0.0, f"not run ({language})"))
                    continue
                outcome = "ran"
            except Exception:
                outcome = "FAILED\n" + traceback.format_exc()
            results.append((name, line, time.monotonic() - started, outcome))
        human.close()
        os.chdir(REPOSITORY)
    return results


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("files", nargs="*", default=DOCUMENTS)
    parser.add_argument("--install", action="store_true", help="run `pip install` blocks into a throwaway venv")
    parser.add_argument("--ports", default="9250-9299", help="loopback ports servers may bind, first-last")
    arguments = parser.parse_args()
    sys.path.insert(0, str(REPOSITORY))
    first, last = (int(port) for port in arguments.ports.split("-"))
    confine_ports(first, last)
    failed = 0
    for name in arguments.files:
        for document, line, seconds, outcome in run_document(name, arguments.install):
            print(f"{document}:{line}  {seconds:6.1f} s  {outcome}", flush=True)
            failed += outcome.startswith("FAILED")
    print(f"{failed} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
