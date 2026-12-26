"""Features installed from a zip: what is refused, the record, a feature's own Python, and what a page carries."""

from __future__ import annotations

import base64
import json
import os
import shutil
import struct
import subprocess
import sys
import time
import zlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pytest

import cavitas
from cavitas import features
from cavitas.feature import Job, Run
from cavitas.features import author, store
from cavitas.features.bundle import MANIFEST, Bundle, Refused, read_manifest
from cavitas.features.page import PageFeatures
from cavitas.features.versions import ENGINE_API, satisfies
from cavitas.features.workers import WORKERS, Failed

ROOT = Path(__file__).resolve().parents[1]
CASES = json.loads((ROOT / "tests/data/feature-bundles.json").read_text(encoding="utf-8"))
ID = CASES["manifest"]["id"]


def raw_zip(files: list[dict]) -> bytes:
    """A stored zip whose headers say what each file is told to say, true or not."""
    body, listing = b"", b""
    for file in files:
        name, data = file["name"].encode(), file["text"].encode()
        crc = file.get("crc", zlib.crc32(data))
        sizes = (crc, len(data), file.get("says", len(data)), len(name))
        flags, mode = file.get("flags", 0), 0o120777 if file.get("link") else 0o100644
        listing += struct.pack("<4s6H3L5H2L", b"PK\1\2", 0x314, 20, flags, 0, 0, 33, *sizes, 0, 0, 0, 0, mode << 16, len(body)) + name
        body += struct.pack("<4s5H3L2H", b"PK\3\4", 20, flags, 0, 0, 33, *sizes, 0) + name + data
    return body + listing + struct.pack("<4s4H2LH", b"PK\5\6", 0, 0, len(files), len(files), len(listing), len(body), 0)


def zip_of(case: dict) -> bytes:
    manifest = {key: value for key, value in {**CASES["manifest"], **case.get("manifest", {})}.items() if value is not None}
    script = {"name": "web/index.js", "text": case.get("script", CASES["script"])}
    if "scriptCrc" in case:
        script["crc"] = case["scriptCrc"]
    files = [{"name": MANIFEST, "text": case.get("manifestText", json.dumps(manifest))}, script, *case.get("files", [])]
    files += [{"name": f"f{number}", "text": ""} for number in range(case.get("many", 0))]
    return raw_zip([file for file in files if file["name"] != case.get("without")])


@pytest.fixture
def home(tmp_path, monkeypatch) -> Path:
    folder = tmp_path / "data" / "features"
    folder.parent.mkdir()
    monkeypatch.setenv("CAVITAS_FEATURES", str(folder))
    return folder


def packed(folder: Path, version: str = "0.1.0", name: str = "Paths") -> Path:
    path = folder / f"{name}-{version}.zip"
    path.write_bytes(zip_of({"manifest": {"version": version, "name": name, "id": f"org.example.{name.lower()}"}}))
    return path


def test_the_version_ranges_are_read_as_the_page_reads_them():
    assert CASES["engineApi"] == ENGINE_API
    for range_, fits in CASES["ranges"]:
        assert satisfies(range_) is fits, range_


@pytest.mark.parametrize("case", CASES["bundles"], ids=[case["case"] for case in CASES["bundles"]])
def test_a_zip_is_installed_or_refused_by_name_and_then_leaves_nothing_behind(case, home, tmp_path, monkeypatch):
    monkeypatch.setattr("cavitas.features.bundle.this_platform", lambda: CASES["platform"])
    path = tmp_path / "x.zip"
    path.write_bytes(zip_of(case))
    if case["refused"] is None:
        with Bundle(path) as bundle:
            assert bundle.manifest.id == ID
        assert store.install(path, build=lambda folder: None).version == "0.1.0"
        assert (home / ID / "0.1.0" / "web/index.js").is_file()
        return
    with pytest.raises(Refused) as refused:
        features.install(path)
    assert str(refused.value) == case["refused"]
    assert not home.exists() and os.listdir(home.parent) == []


def test_what_is_no_zip_is_refused(home, tmp_path):
    (tmp_path / "x.zip").write_text("no zip")
    with pytest.raises(Refused, match="^this is not a zip archive$"):
        features.install(tmp_path / "x.zip")


def test_the_schema_says_what_the_installer_does():
    jsonschema = pytest.importorskip("jsonschema")
    validator = jsonschema.Draft202012Validator(json.loads((ROOT / "cavitas/features/cavitas-feature.schema.json").read_text()))
    for case in CASES["bundles"]:
        manifest = {key: value for key, value in {**CASES["manifest"], **case.get("manifest", {})}.items() if value is not None}
        try:
            read_manifest(json.dumps(manifest).encode())
            accepted = True
        except Refused:
            accepted = False
        assert validator.is_valid(manifest) is accepted, case["case"]


def test_a_features_life_leaves_the_record_the_app_reads(home, tmp_path):
    for step in CASES["life"]:
        did = {
            "install": lambda: features.install(packed(tmp_path, step["version"])),
            "turn": lambda: (features.turn_on if step["on"] else features.turn_off)(ID),
            "settle": lambda: store.settle(ID, step["version"], step["started"]),
            "remove": lambda: features.remove(ID),
        }[step["do"]]
        if "refused" in step:
            with pytest.raises(Refused) as refused:
                did()
            assert str(refused.value) == step["refused"]
        else:
            did()
        assert json.loads((home / store.RECORD).read_text())["features"] == step["record"], step
        held = sorted(path.name for path in (home / ID).iterdir()) if (home / ID).exists() else []
        assert held == step["folders"], step
        assert not [path for path in home.iterdir() if path.name.startswith((store.ARRIVING, store.LEAVING))]


def test_a_record_of_a_later_cavitas_is_left_alone(home):
    home.mkdir()
    (home / store.RECORD).write_text('{"version": 2}')
    with pytest.raises(Refused, match="update cavitas"):
        features.installed()


def test_many_writers_at_once_lose_nothing(home, tmp_path):
    names = [f"Paths{number}" for number in range(12)]
    zips = [packed(tmp_path, name=name) for name in names]
    with ThreadPoolExecutor(12) as pool:
        list(pool.map(features.install, zips))
        list(pool.map(lambda name: features.turn_off(f"org.example.{name.lower()}"), names))
    assert [(feature.name, feature.on) for feature in features.installed()] == [(name, False) for name in sorted(names)]


@pytest.mark.heavy
def test_the_app_and_python_write_the_same_record_at_once(home, tmp_path, native):
    names = [f"Paths{number}" for number in range(8)]
    zips = {name: packed(tmp_path, name=name) for name in names}

    def one(name: str) -> None:
        id, ours = f"org.example.{name.lower()}", int(name[-1]) % 2 == 0
        if ours:
            features.install(zips[name])
        else:
            subprocess.run([native, "install", zips[name]], check=True)
        for turn in range(6):
            if (turn % 2 == 0) == ours:
                subprocess.run([native, "feature", "off" if turn % 3 else "on", id], check=True, stdout=subprocess.DEVNULL)
            else:
                (features.turn_off if turn % 3 else features.turn_on)(id)

    with ThreadPoolExecutor(8) as pool:
        list(pool.map(one, names))
    listed = json.loads(subprocess.run([native, "feature", "list", "--json"], check=True, capture_output=True, text=True).stdout)
    assert listed == [feature.as_dict() for feature in features.installed()]
    assert [feature["name"] for feature in listed] == names


@pytest.fixture(scope="module")
def native() -> str:
    """The app's own command, ``$CAVITAS_NATIVE`` or built from this checkout."""
    import shutil

    if os.environ.get("CAVITAS_NATIVE"):
        return os.environ["CAVITAS_NATIVE"]
    if shutil.which("cargo") is None:
        pytest.skip("cargo is not installed")
    subprocess.run(["cargo", "build", "-q", "-p", "cavitas-agent", "--bin", "cavitas"], cwd=ROOT / "rust", check=True)
    return str(Path(os.environ.get("CARGO_TARGET_DIR", ROOT / "rust/target")) / "debug/cavitas")


# ------------------------------------------------------------------ writing one ----


def test_the_example_new_writes_packs_and_installs_as_it_is(home, tmp_path):
    folder = author.new("Ring Paths", tmp_path)
    path = author.pack(folder, tmp_path)
    assert path.name == "ring-paths-0.1.0.zip" and path.read_bytes() == author.pack(folder, tmp_path).read_bytes()
    installed = features.install(path)
    assert (installed.id, installed.name, installed.on) == ("org.example.ring-paths", "Ring Paths", True)
    assert "diffusion" not in "".join(file.read_text().lower() for file in folder.rglob("*") if file.is_file())
    with pytest.raises(Refused, match="exists already"):
        author.new("Ring Paths", tmp_path)


def test_pack_refuses_what_an_installer_would_and_writes_no_zip(tmp_path):
    folder = author.new("paths", tmp_path)
    (folder / "web/index.js").write_text('import "./more.js";\nexport default { activate() {} };\n')
    with pytest.raises(Refused, match="imports another file"):
        author.pack(folder, tmp_path)
    assert [path.name for path in tmp_path.iterdir()] == ["paths"]


# ---------------------------------------------------------------------- a page ----


def carried(page: str) -> list[dict]:
    mark = '<script type="application/json" id="cavitas-features">'
    return json.loads(page.split(mark)[1].split("</script>")[0]) if mark in page else []


@pytest.fixture
def view_of():
    from pymatgen.core import Lattice, Structure

    structure = Structure(Lattice.cubic(4), ["Cu"], [[0, 0, 0]])
    return lambda **given: cavitas.View(structure, cavities=(), **given)


def test_a_page_runs_the_features_that_are_on_or_those_its_view_names(home, tmp_path, view_of):
    features.install(packed(tmp_path))
    features.install(packed(tmp_path, name="Rings"))
    features.turn_off("org.example.rings")
    held = carried(view_of().page_html())
    assert [(feature["id"], list(feature["scripts"])) for feature in held] == [(ID, ["0.1.0"])]
    assert "__CAVITAS_FEATURE__" in held[0]["scripts"]["0.1.0"] and "export" not in held[0]["scripts"]["0.1.0"]
    assert carried(view_of(features=[]).page_html()) == []
    assert [feature["id"] for feature in carried(view_of(features=["org.example.rings"]).page_html())] == ["org.example.rings"]
    split = cavitas.Split(view_of(features=[]), view_of(features=["org.example.rings"]))
    assert [feature["id"] for feature in carried(split.page_html())] == ["org.example.rings"]
    with pytest.raises(Refused, match='no feature "org.example.none" is installed; installed: org.example.paths, org.example.rings'):
        view_of(features=["org.example.none"])


def test_an_export_holds_a_features_script_only_when_asked(home, tmp_path, view_of):
    features.install(packed(tmp_path))
    view = view_of()
    for name, asked in (("plain", {}), ("with", {"features": True})):
        document = json.loads((view.export(tmp_path / name, **asked) / "document.json").read_text())
        assert [feature["id"] for feature in document.get("features", [])] == ([ID] if asked else [])


def test_a_pages_settings_list_turn_try_and_remove(home, tmp_path):
    features.install(packed(tmp_path))
    features.install(packed(tmp_path, "0.2.0"))
    page = PageFeatures()
    ask = lambda do, **more: page.answer({"op": "features", "do": do, "feature": ID, **more})  # noqa: E731
    assert [(feature["version"], feature["next"]) for feature in ask("list")["features"]] == [("0.1.0", "0.2.0")]
    assert "0.2.0" in ask("script", version="0.2.0")["script"]
    assert ask("start", version="0.2.0") == {"ok": True}
    assert ask("settle", version="0.2.0", started=True) == {"ok": True}
    assert features.installed()[0].version == "0.2.0"
    assert ask("script", version="0.1.0") == {"ok": False, "error": f"{ID} 0.1.0 is not installed any more"}
    ask("turn", on=False)
    assert not features.installed()[0].on
    ask("remove")
    assert features.installed() == [] and ask("remove")["error"] == f'no feature "{ID}" is installed'


def test_a_page_served_to_be_looked_at_changes_nothing_that_is_installed(home, tmp_path):
    from urllib.request import Request, urlopen

    from cavitas.studio.present import serve

    features.install(packed(tmp_path))
    page = PageFeatures()
    handle = serve("<html></html>", port=0, allow_writeback=False, on_compute=lambda body: page.answer(json.loads(body)["compute"]))
    try:
        def ask(do, **more):
            body = json.dumps({"compute": {"op": "features", "do": do, "feature": ID, **more}}).encode()
            with urlopen(Request(handle.url.rstrip("/") + "/compute", data=body, headers={"Content-Type": "application/json"})) as answer:
                return json.loads(answer.read())

        assert [feature["id"] for feature in ask("list")["features"]] == [ID]
        for change in (ask("turn", on=False), ask("remove")):
            assert not change["ok"] and "looked at" in change["error"]
        assert features.installed()[0].on
    finally:
        handle.stop()


def test_a_folder_is_run_from_where_it_stands_and_its_changes_are_told(home, tmp_path):
    folder = author.new("paths", tmp_path)
    page = PageFeatures([folder])
    ask = lambda do, **more: page.answer({"op": "features", "do": do, "feature": ID, **more})  # noqa: E731
    seen = ask("changed")["seen"]
    script = folder / "web/index.js"
    with ThreadPoolExecutor(1) as pool:
        waiting = pool.submit(ask, "changed", seen=seen)
        time.sleep(0.5)
        assert not waiting.done()
        script.write_text(script.read_text().replace("Path radius", "Width"))
        assert waiting.result(5)["seen"] != seen
    assert "Width" in ask("script", version="0.1.0")["script"]
    assert "does not remove" in ask("remove")["error"] and folder.exists()
    ask("turn", on=False)
    assert page.carried() == [] and not home.exists()


def test_a_page_opens_without_the_features_that_cannot_run_and_says_which(home, tmp_path, view_of, monkeypatch):
    features.install(packed(tmp_path))
    monkeypatch.setattr("cavitas.features.versions.ENGINE_API", "0.3.0")
    monkeypatch.setattr("cavitas.features.versions.satisfies.__defaults__", ("0.3.0",))
    with pytest.warns(UserWarning, match="Paths does not run in this page: .* requires engineApi >=0.2 <0.3"):
        assert carried(view_of().page_html()) == []
    (home / store.RECORD).write_text("nothing")
    with pytest.warns(UserWarning, match="no feature runs in this page"):
        assert carried(view_of().page_html()) == []


# ------------------------------------------------------------ a feature's Python ----

MODULE = """
import os
import time
import numpy as np
from cavitas.feature import command


@command
def spread(run, job, scale):
    for done in range(4):
        job.progress(done + 1, 4)
    return {"values": {"process": os.getpid(), "frames": len(run.frames), "symbols": list(run.symbols)},
            "arrays": {"spread": scale * run.positions.std(axis=0)}}


@command
def wait(run, job):
    while True:
        job.progress(0, 1)
        time.sleep(0.01)


@command
def end(run, job):
    print("the last word", flush=True)
    os._exit(3)
"""


def wheel(folder: Path, needs: str = "") -> Path:
    """A wheel of one module, written as a wheel is."""
    info = "paths_python-0.1.0.dist-info"
    files = {
        "paths_python/__init__.py": "",
        "paths_python/commands.py": MODULE,
        f"{info}/METADATA": f"Metadata-Version: 2.1\nName: paths-python\nVersion: 0.1.0\n{needs}",
        f"{info}/WHEEL": "Wheel-Version: 1.0\nGenerator: test\nRoot-Is-Purelib: true\nTag: py3-none-any\n",
    }
    files[f"{info}/RECORD"] = "".join(f"{name},,\n" for name in [*files, f"{info}/RECORD"])
    path = folder / "paths_python-0.1.0-py3-none-any.whl"
    path.write_bytes(raw_zip([{"name": name, "text": text} for name, text in files.items()]))
    return path


@pytest.fixture
def with_python(tmp_path):
    def packed_with(needs: str = "", module: str = "paths_python.commands") -> Path:
        folder = author.new("paths", tmp_path)
        (folder / "python/wheels").mkdir(parents=True)
        wheel(folder / "python/wheels", needs)
        manifest = json.loads((folder / MANIFEST).read_text())
        (folder / MANIFEST).write_text(json.dumps({**manifest, "python": {"module": module}}))
        return author.pack(folder, tmp_path)

    return packed_with


def test_a_features_python_runs_in_an_environment_of_its_own_and_goes_with_it(home, with_python, view_of):
    installed = features.install(with_python())
    assert installed.python
    environment = home / ID / "0.1.0" / "environment"
    told = subprocess.run([environment / "bin/python", "-c", "import cavitas, paths_python; print(cavitas.__file__); print(paths_python.__file__)"],
                          capture_output=True, text=True, check=True, env={"PATH": os.environ["PATH"]}).stdout.split()
    assert told[0] == cavitas.__file__ and Path(told[1]).is_relative_to(environment)
    with pytest.raises(ImportError):
        __import__("paths_python")

    view = view_of()
    ask = lambda op, **more: view.compute_request({"compute": {"op": op, "work": "w", "feature": ID, **more}})  # noqa: E731
    assert view.compute_request({"compute": {"op": "features", "do": "start", "feature": ID, "version": "0.1.0"}})["ok"]
    ask("run", command="spread", parameters={"scale": 2.0}, first=0, last=0, run="r", snapshot=1)
    end = settled(ask)
    assert end["values"]["frames"] == 1 and end["values"]["symbols"] == ["Cu"] and end["values"]["process"] != os.getpid()
    process = end["values"]["process"]
    assert view.__dict__["_works"].array(end["arrays"]["spread"])

    ask("release")
    ask("run", command="wait", parameters={}, first=0, last=0, run="r", snapshot=1)
    began = time.monotonic()
    ask("cancel")
    assert settled(ask)["error"] == "cancelled" and time.monotonic() - began < 1
    ask("release")
    ask("run", command="end", parameters={}, first=0, last=0, run="r", snapshot=1)
    assert settled(ask)["error"] == "the feature's Python stopped: the last word"
    ask("release")
    ask("run", command="spread", parameters={}, first=0, last=0, run="r", snapshot=1)
    assert "missing a required argument" in settled(ask)["error"]

    features.remove(ID)
    assert not (home / ID).exists() and not Path(f"/proc/{process}").exists()


def test_a_features_own_module_is_packed_as_a_wheel_and_run_from_its_folder(home, tmp_path, capfd):
    folder = author.new("paths", tmp_path)
    manifest = json.loads((folder / MANIFEST).read_text())
    (folder / MANIFEST).write_text(json.dumps({**manifest, "python": {"module": "paths_python.commands"}}))
    with pytest.raises(Refused, match="names the Python module paths_python.commands, and there is no python/paths_python beside it"):
        author.pack(folder, tmp_path)
    module = folder / "python/paths_python"
    (module / "__pycache__").mkdir(parents=True)
    (module / "__pycache__/commands.pyc").write_bytes(b"")
    (module / "__init__.py").write_text("")
    (module / "commands.py").write_text(MODULE)
    zipped = author.pack(folder, tmp_path)
    assert author.pack(folder, tmp_path / "paths").read_bytes() == zipped.read_bytes()
    features.install(zipped)
    environment = home / ID / "0.1.0" / "environment"
    subprocess.run([environment / "bin/python", "-c", "import paths_python.commands"], check=True)

    page = PageFeatures([folder])
    ask = lambda do, **more: page.answer({"op": "features", "do": do, "feature": ID, **more})  # noqa: E731
    seen = ask("changed")["seen"]
    assert ask("start", version="0.1.0")["ok"]
    first = WORKERS._places[ID]
    (module / "commands.py").write_text(MODULE + "\n\n@command\ndef broken(run, job):\n    raise ValueError('no such atom')\n")
    assert ask("changed", seen=seen)["seen"] != seen
    assert ask("start", version="0.1.0")["ok"] and WORKERS._places[ID] != first
    one = np.zeros((1, 1, 3)), np.eye(3)[None]
    with pytest.raises(Failed, match="no such atom"):
        WORKERS.call(ID, "broken", Run("r", 1, 0, ["Cu"], *one), Job(), {})
    WORKERS.stop(ID)
    assert "Traceback" in capfd.readouterr().err


def settled(ask) -> dict:
    seen = 0
    while True:
        told = ask("wait", seen=seen)
        if told["end"]:
            return told["end"]
        seen = told["seen"]


def test_a_features_python_finds_what_the_pth_files_beside_cavitas_add(tmp_path, with_python):
    """cavitas in the site folder of an environment that reaches its other packages through a ``.pth`` file."""
    zipped = with_python()
    host = tmp_path / "host"
    subprocess.run([sys.executable, "-m", "venv", "--without-pip", host], check=True)
    packages = next(host.glob("lib/python*/site-packages"))
    shutil.copytree(ROOT / "cavitas", packages / "cavitas", ignore=shutil.ignore_patterns("*.html", "__pycache__"))
    (packages / "others.pth").write_text(str(Path(np.__file__).parents[1]) + "\n")
    environment = {**{name: value for name, value in os.environ.items() if name != "PYTHONPATH"}, "CAVITAS_FEATURES": str(tmp_path / "installed")}
    install = f"import cavitas; print(cavitas.features.install({str(zipped)!r}).python, cavitas.__file__)"
    ran = subprocess.run([host / "bin/python", "-c", install], capture_output=True, text=True, env=environment, cwd=tmp_path)
    assert ran.stdout.split() == ["True", str(packages / "cavitas/__init__.py")], ran.stderr


def test_an_environment_whose_python_has_gone_is_made_again(home, with_python):
    from cavitas.features.environment import python_in, ready

    features.install(with_python())
    folder = home / ID / "0.1.0"
    python_in(folder).unlink()
    python_in(folder).symlink_to("/gone/python")
    subprocess.run([ready(folder), "-c", "import paths_python.commands"], check=True)


@pytest.mark.parametrize("given, said", [
    ({"needs": "Requires-Dist: no-such-package>=2\n"}, "paths_python needs no-such-package>=2, which is neither among the feature's wheels nor beside cavitas"),
    ({"needs": "Requires-Dist: numpy>=900\n"}, f"paths_python needs numpy>=900, and numpy here is {np.__version__}"),
    ({"module": "paths_python.nothing"}, "the feature's wheels hold no module paths_python.nothing"),
])
def test_python_that_could_not_run_is_refused_and_leaves_nothing_behind(home, with_python, given, said):
    with pytest.raises(Refused) as refused:
        features.install(with_python(**given))
    assert str(refused.value).startswith(f"the feature's Python could not be set up: {said}")
    assert "site-packages" in str(refused.value) or "looked in" not in str(refused.value)
    assert not home.exists()


# ---------------------------------------------------------------- the command ----


def test_the_command_line_installs_switches_and_removes(home, tmp_path, capsys):
    from cavitas.__main__ import main

    said = lambda *words: (main([str(word) for word in words]), *capsys.readouterr())  # noqa: E731
    assert said("install", packed(tmp_path)) == (0, "Paths 0.1.0 is installed\n", "")
    assert said("install", packed(tmp_path, "0.2.0")) == (0, "Paths 0.2.0 is installed; it replaces 0.1.0 once it has started in a viewer\n", "")
    assert said("feature", "off", ID) == (0, f"{ID} is off\n", "")
    assert said("feature", "list") == (0, f"{ID}  0.2.0  off  Paths\n", "")
    assert said("feature", "remove", ID) == (0, f"{ID} is removed\n", "")
    assert said("feature", "remove", ID) == (2, "", f'cavitas: no feature "{ID}" is installed\n')
    assert said("install", tmp_path / "none.zip")[0] == 2
