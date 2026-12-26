"""``docs/build-a-feature.md``: the feature it builds and every example in it, taken from the page itself, run as they stand there."""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

import cavitas
from cavitas import features
from cavitas.feature import Job, Run

ROOT = Path(__file__).resolve().parents[1]
GUIDE = (ROOT / "docs/build-a-feature.md").read_text(encoding="utf-8")
REFERENCE = (ROOT / "docs/feature-reference.md").read_text(encoding="utf-8")
FILES = dict(re.findall(r"^\*\*`(drift/[^`]+)`\*\*\n\n```\w+\n(.*?)^```$", GUIDE, re.MULTILINE | re.DOTALL))
EXAMPLES = [block for block in re.findall(r"^```js\n(.*?)^```$", GUIDE, re.MULTILINE | re.DOTALL) if block not in FILES.values()]


#: The middle, on screen, of what a layer adds to the picture.
MIDDLE = """async (name) => {
  const eye = (word) => [...document.querySelectorAll("button")].find((each) => each.getAttribute("aria-label") === `${word} ${name}`);
  const picture = async () => {
    await cavitas.settled();
    const image = new Image();
    image.src = await cavitas.capture({ scale: 1, density: 1, crop: false, transparent: false });
    await image.decode();
    const context = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }).getContext("2d");
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.width, image.height);
  };
  const shown = await picture();
  eye("Hide").click();
  await new Promise((resolve) => setTimeout(resolve, 300));
  const without = await picture();
  eye("Show").click();
  await new Promise((resolve) => setTimeout(resolve, 300));
  const middle = { x: 0, y: 0, size: 0 };
  for (let at = 0; at < shown.data.length; at += 4) {
    if (Math.abs(shown.data[at] - without.data[at]) + Math.abs(shown.data[at + 1] - without.data[at + 1]) < 20) continue;
    middle.x += (at / 4) % shown.width;
    middle.y += Math.floor(at / 4 / shown.width);
    middle.size += 1;
  }
  return { x: middle.x / middle.size, y: middle.y / middle.size, size: middle.size };
}"""


@pytest.fixture
def drift(tmp_path) -> Path:
    for name, text in FILES.items():
        (tmp_path / name).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / name).write_text(text, encoding="utf-8")
    return tmp_path / "drift"


def test_the_guides_feature_packs_and_installs(drift, tmp_path, monkeypatch):
    monkeypatch.setenv("CAVITAS_FEATURES", str(tmp_path / "features"))
    zipped = features.pack(drift, tmp_path)
    assert zipped.name == "drift-0.1.0.zip"
    assert features.install(zipped).python


def test_the_guides_command_answers(drift):
    pytest.importorskip("playwright", reason="the guide's test file opens a page beside its Python")
    ran = subprocess.run([sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", "tests/test_drift.py", "-k", "command"], cwd=drift,
                         env={**os.environ, "PYTHONPATH": str(ROOT)}, capture_output=True, text=True)
    assert ran.returncode == 0, ran.stdout + ran.stderr


def test_the_guide_names_what_there_is():
    api = re.search(r"^interface FeatureApi \{\n(.*?)^\}", REFERENCE, re.MULTILINE | re.DOTALL).group(1)
    for member in re.findall(r"^  (?:readonly )?(\w+)[<(:]", api, re.MULTILINE):
        assert f"api.{member}" in GUIDE, member
    events = re.search(r"^interface EventValues \{\n(.*?)^\}", REFERENCE, re.MULTILINE | re.DOTALL).group(1)
    for event in re.findall(r"^  (\w+):", events, re.MULTILINE):
        assert f"`{event}`" in GUIDE, event
    schema = json.loads((ROOT / "cavitas/features/cavitas-feature.schema.json").read_text())
    for field in set(schema["properties"]) - {"$schema"}:
        assert f"| `{field}`" in GUIDE or f"`{field}`, " in GUIDE or f", `{field}`" in GUIDE, field
    given = {f"run.{name}" for name in (*Run.__dataclass_fields__, "frames")} | {f"job.{name}" for name in vars(Job) if not name.startswith("_") and name != "cancel"}
    for name in given:
        assert name in GUIDE, name


def test_the_skill_an_agent_installs_carries_the_page_and_the_reference(tmp_path):
    from cavitas.__main__ import main

    assert main(["skill", "install", "--dir", str(tmp_path)]) == 0
    for name in ("build-a-feature.md", "feature-reference.md"):
        assert (tmp_path / "cavitas" / name).read_bytes() == (ROOT / "docs" / name).read_bytes()
        assert name in (tmp_path / "cavitas/SKILL.md").read_text(encoding="utf-8")


@pytest.mark.heavy
def test_the_guides_feature_runs_in_a_page(drift, chromium):
    ran = subprocess.run([sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", "tests/test_drift.py"], cwd=drift,
                         env={**os.environ, "PYTHONPATH": str(ROOT)}, capture_output=True, text=True)
    assert ran.returncode == 0, ran.stdout + ran.stderr


@pytest.mark.heavy
def test_every_example_in_the_guide_runs(tmp_path, chromium, own_driver):
    from ase import Atoms
    from playwright.sync_api import sync_playwright

    folder = tmp_path / "examples"
    (folder / "web").mkdir(parents=True)
    manifest = {"id": "org.example.examples", "name": "Examples", "version": "0.1.0", "engineApi": "0.2", "script": "web/index.js"}
    (folder / "cavitas-feature.json").write_text(json.dumps(manifest))
    pages = [body for body in EXAMPLES if "api.panel(" in body]
    listed = []
    for body in EXAMPLES:
        if body not in pages:
            colours = re.findall(r'layers.set."([a-z]+)", api.shapes.atomColors', body)
            listed.append("[async (api) => {\n" + body + "}, " + json.dumps(colours) + "]")
    bodies = ",\n".join(listed)
    script = """export default { id: "org.example.examples", name: "Examples", engineApi: "0.2", async activate(api) {
      window.failed = [];
      for (const [number, [example, colours]] of [%s].entries()) {
        try { await example(api); } catch (error) { failed.push(`${number}: ${error.message}`); }
        for (const layer of colours) await api.layers.remove(layer);  // one layer colours an atom
      }
      await api.layers.set("sphere", api.shapes.spheres([[0.3 * 10, 0.5 * 11, 0.6 * 12]], { radius: 0.8 }));
      window.done = true;
    } };""" % bodies
    (folder / "web/index.js").write_text(script)
    paged = tmp_path / "paged"
    (paged / "web").mkdir(parents=True)
    (paged / "cavitas-feature.json").write_text(json.dumps({**manifest, "id": "org.example.paged", "name": "Paged"}))
    (paged / "web/index.js").write_text("export function activate(api) {\n%s}\n" % "".join(pages))
    atoms = Atoms("AuCuO2", scaled_positions=[[0.1, 0.1, 0.1], [0.9, 0.9, 0.2], [0.2, 0.8, 0.8], [0.8, 0.1, 0.8]], cell=[10, 11, 12], pbc=True)
    frames = [atoms.copy() for _ in range(30)]
    for number, frame in enumerate(frames):
        frame.positions[0] += [0.02 * number, 0, 0]
    view = cavitas.View(frames, cavities=(), atom_scale=0.1, camera_angles=(30, 25, 0), features=[folder, paged])
    view.serve()
    told = []
    try:
        with sync_playwright() as opened:
            page = opened.chromium.launch(args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]).new_page(viewport={"width": 600, "height": 600})
            page.on("console", lambda said: told.append(said.text) if said.type == "error" else None)
            page.goto(view.open_url)
            page.wait_for_function("window.done", timeout=60_000)
            page.evaluate("cavitas.ready()")
            assert page.evaluate("failed") == [] and told == []
            page.evaluate("cavitas.setPanel(true, 'feature:org.example.paged')")
            page.locator('input[type="range"][aria-label="Size"]').fill("3")
            page.get_by_text("Twice that is 6").wait_for()
            page.evaluate("cavitas.setPanel(true, 'feature:org.example.examples')")
            assert page.locator(".property-plot rect").count() > 40 and page.locator(".property-plot[role=img]").count() == 1
            page.evaluate("cavitas.setFrame(29)")
            for name in ("Line", "Path", "Faded", "Cloud", "Marks", "Pairs"):
                assert page.get_by_role("button", name=f"Hide {name}", exact=True).count() == 1, name
            for name in ("Line", "Path", "Faded", "Marks"):
                page.get_by_role("button", name=f"Hide {name}", exact=True).click()
            cloud = page.evaluate(MIDDLE, "Cloud")
            page.get_by_role("button", name="Hide Cloud", exact=True).click()
            sphere = page.evaluate(MIDDLE, "Sphere")
            assert cloud["size"] > 100 and sphere["size"] > 100
            assert np.hypot(cloud["x"] - sphere["x"], cloud["y"] - sphere["y"]) < 1
    finally:
        view.stop()
