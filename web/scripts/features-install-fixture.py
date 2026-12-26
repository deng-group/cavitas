"""The Python behind `features-install.check.mjs`: features written, packed and installed, and views served, one JSON question a line."""

import json
import sys
import warnings
from pathlib import Path

warnings.simplefilter("ignore")
sys.path[:0] = [str(Path(__file__).resolve().parents[2]), str(Path(__file__).resolve().parents[2] / "tests")]

import cavitas  # noqa: E402
from cavitas.features import author, store  # noqa: E402
from test_features import wheel  # noqa: E402

WORK = Path(sys.argv[1])
views = []


def pack(version, *, wrong=False, python=False):
    """The example `cavitas feature new` writes, at `version`; one that is `wrong` throws, one with `python` calls it."""
    folder = WORK / "written" / "diffusion-paths"
    if not folder.exists():
        folder = author.new("Diffusion Paths", folder.parent)
    manifest = folder / "cavitas-feature.json"
    held = {**json.loads(manifest.read_text()), "version": version}
    script = folder / "web" / "index.js"
    text = (author.EXAMPLE / "web" / "index.js").read_text()
    text = text.replace('label: "Path radius"', f'label: "Path radius {version}"')
    text = text.replace('periodicity: "unwrapped",', 'periodicity: "unwrapped",\n        color: "#ff00ff",')
    if wrong:
        text = text.replace("await draw(0);", 'throw new Error("no such shape");')
    if python:
        (folder / "python" / "wheels").mkdir(parents=True, exist_ok=True)
        wheel(folder / "python" / "wheels")
        held["python"] = {"module": "paths_python.commands"}
        text = text.replace("await draw(0);", 'await draw(0);\n    api.compute("spread", { scale: 2 }).then(({ values }) => { globalThis.spread = values; }, (error) => { globalThis.spread = String(error); });')
    manifest.write_text(json.dumps(held))
    script.write_text(text)
    return str(author.pack(folder, WORK))


def serve(**given):
    view = cavitas.View(author.example_run(60), cavities=(), title="run", **given)
    view.serve()
    views.append(view)
    return view.open_url


def split():
    page = cavitas.Split(*(cavitas.View(author.example_run(20), cavities=(), title=str(at)) for at in range(2)))
    page.serve()
    views.append(page)
    return page.open_url


def export(name, features):
    view = cavitas.View(author.example_run(20), cavities=(), title="run")
    return str(view.export(WORK / name, features=features))


def loose():
    return cavitas.View(author.example_run(20), cavities=(), title="run").page_html()


def folders():
    root = store.features_folder()
    return sorted(str(path.relative_to(root)) for path in root.glob("*/*"))


ANSWERS = {
    "pack": pack,
    "install": lambda path: cavitas.features.install(path).as_dict(),
    "serve": serve,
    "dev": lambda folder: serve(features=[Path(folder)]),
    "split": split,
    "export": export,
    "loose": loose,
    "folders": folders,
    "list": lambda: [feature.as_dict() for feature in cavitas.features.installed()],
    "remove": cavitas.features.remove,
}
for line in sys.stdin:
    name, positional, named = json.loads(line)
    try:
        answer = {"ok": ANSWERS[name](*positional, **named)}
    except Exception as error:  # noqa: BLE001 - the check shows it
        answer = {"error": f"{type(error).__name__}: {error}"}
    print("\x1e" + json.dumps(answer), flush=True)
