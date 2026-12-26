"""Writing a feature: what ``pack`` refuses before an installer or a page would, and what is said where the page is served from."""

import json
import shutil

import pytest
from ase.build import bulk

import cavitas
from cavitas.features import author
from cavitas.features.bundle import MANIFEST, Refused
from cavitas.features.page import PageFeatures

ID = "org.example.paths"


@pytest.fixture
def folder(tmp_path):
    made = author.new("paths", tmp_path)
    manifest = json.loads((made / MANIFEST).read_text())
    (made / MANIFEST).write_text(json.dumps({**manifest, "python": {"module": "paths_python"}}))
    (made / "python").mkdir()
    (made / "python/paths_python.py").write_text("from cavitas.feature import command\n")
    return made


def test_a_feature_whose_files_are_right_is_packed(folder, tmp_path):
    assert author.pack(folder, tmp_path).name == "paths-0.1.0.zip"


def test_a_script_under_another_id_is_refused(folder, tmp_path):
    script = folder / "web/index.js"
    script.write_text(script.read_text().replace(ID, "org.example.rings"))
    with pytest.raises(Refused, match='"web/index.js" calls itself org.example.rings, and cavitas-feature.json calls it org.example.paths'):
        author.pack(folder, tmp_path)


def test_python_that_cannot_be_read_is_refused_with_its_line(folder, tmp_path):
    (folder / "python/paths_python.py").write_text("import numpy\ndef broken(:\n")
    with pytest.raises(Refused, match='"python/paths_python.py", line 2: SyntaxError'):
        author.pack(folder, tmp_path)
    assert not list(tmp_path.glob("*.zip"))


@pytest.mark.skipif(shutil.which("node") is None, reason="needs node")
def test_a_script_that_cannot_be_read_is_refused_with_its_line(folder, tmp_path):
    script = folder / "web/index.js"
    lines = script.read_text().splitlines()
    script.write_text("\n".join([*lines[:4], "const = 1;", *lines[4:]]))
    with pytest.raises(Refused, match='"web/index.js", line 5: SyntaxError'):
        author.pack(folder, tmp_path)


def test_what_fails_in_the_page_is_said_where_it_is_served_from(folder, capsys):
    page = PageFeatures([folder])
    assert page.answer({"do": "told", "feature": ID, "sentence": "cavitas: Paths failed in activate: no such atom"})["ok"]
    assert capsys.readouterr().err == "cavitas: Paths failed in activate: no such atom\n"
    assert page.answer({"do": "told", "feature": "org.example.other", "sentence": "x"})["ok"]
    assert capsys.readouterr().err == ""


def test_a_page_that_is_only_looked_at_is_not_told_to_report(monkeypatch):
    view = cavitas.View(bulk("Cu", cubic=True), cavities=())
    pages = []
    monkeypatch.setattr("cavitas.studio.present.serve", lambda page, **_options: pages.append(page))
    for host in ("127.0.0.1", "0.0.0.0"):
        view.serve(host=host)
    assert ['__CAVITAS_RETURN__="state"' in page for page in pages] == [True, False]
    assert '__CAVITAS_RETURN__="."' in pages[1]


def test_a_features_settings_go_by_its_id_as_it_is_written(folder):
    def settings(**given):
        return cavitas.View(bulk("Cu", cubic=True), cavities=(), features=[folder], **given).document.get("featureSettings")

    manifest = json.loads((folder / MANIFEST).read_text())
    (folder / MANIFEST).write_text(json.dumps({**manifest, "id": "org.example.two-Paths"}))
    script = folder / "web/index.js"
    script.write_text(script.read_text().replace(ID, "org.example.two-Paths"))
    expected = {"org.example.two_paths": {"radius": 0.2}}
    assert settings(feature_settings={"org.example.two-Paths": {"radius": 0.2}}) == expected
    assert settings(feature_settings={"org.example.two_paths": {"radius": 0.2}}) == expected, "as a snippet writes it"
    assert settings(org_example_two_paths_radius=0.2) == expected
    assert settings(cavitas_bio_width=3.0) == {"cavitas.bio": {"width": 3.0}}
    with pytest.raises(ValueError, match="runs no such feature; it runs cavitas.bio, cavitas.cavity, org.example.two-Paths"):
        settings(feature_settings={"org.example.paths": {"radius": 0.2}})
    with pytest.raises(TypeError, match="cavitas.View has no keyword 'show_unit_cel'; the nearest it has (is|are) show_unit_cell"):
        settings(show_unit_cel=False)


def test_a_feature_that_is_off_is_named_as_off(folder, tmp_path, monkeypatch):
    monkeypatch.setenv("CAVITAS_FEATURES", str(tmp_path / "features"))
    manifest = json.loads((folder / MANIFEST).read_text())
    manifest.pop("python")
    (folder / MANIFEST).write_text(json.dumps(manifest))
    shutil.rmtree(folder / "python")
    cavitas.features.install(author.pack(folder, tmp_path))
    cavitas.features.turn_off(ID)
    with pytest.raises(ValueError, match="is turned off; turn it on with cavitas feature on org.example.paths"):
        cavitas.View(bulk("Cu", cubic=True), cavities=(), feature_settings={ID: {"radius": 0.2}})


def test_the_built_in_features_are_those_the_viewer_has():
    from pathlib import Path

    from cavitas.features.settings import BUILT_IN

    source = Path(__file__).resolve().parents[1] / "web/src/features"
    found = {line.split('"')[1] for path in source.glob("*/index.ts*") for line in path.read_text(encoding="utf-8").splitlines() if line.strip().startswith('id: "cavitas.')}
    assert found == set(BUILT_IN)
