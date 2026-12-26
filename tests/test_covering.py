"""What covers a target (`spec/figure/covering.md`): `cavitas.covering` in Python, `window.cavitas.covering` in the page."""

from __future__ import annotations

import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
DATA = Path(__file__).resolve().parent / "data"


def _constant(path: Path, name: str) -> float:
    found = re.search(rf"^(?:export )?const {name}\s*=\s*([0-9.e-]+);", path.read_text(encoding="utf-8"), re.MULTILINE)
    assert found, f"{name} in {path}"
    return float(found[1])


def _python_constant(name: str) -> float:
    found = re.search(rf"^{name} = ([0-9.e-]+)$", (ROOT / "cavitas/studio/covers.py").read_text(encoding="utf-8"), re.MULTILINE)
    assert found, name
    return float(found[1])


def test_the_camera_numbers_are_the_viewers_own():
    web = ROOT / "web/src/viewer"
    for name, path in (("CAMERA_Z", web / "gl/camera-math.ts"), ("FIELD_OF_VIEW", web / "gl/camera-math.ts"),
                       ("CLEARANCE", web / "gl/camera-math.ts"), ("FIT_MARGIN", web / "gl/viewer-fit.ts"),
                       ("MINIMUM_EXTENT", web / "gl/viewer-fit.ts"), ("NEARER", web / "covering.ts")):
        assert _python_constant(name) == _constant(path, name), name


# An H at the middle of a 30 Å cell (the target) looked at down -z from +z: a C 4 Å in front of it, a C 4 Å beside
# it, a C 4 Å behind it, a Cs whose centre stands 0.2 Å behind the target's but whose surface covers it, and a C in
# front but 1.5 Å to the side, clear of the target unless the target is grown.
SPECIES = ["H", "C", "C", "C", "Cs", "C"]
COORDS = [[15, 15, 15], [15, 15, 19], [19, 15, 15], [15, 15, 11], [16.0, 15, 14.8], [16.5, 15, 18]]
SIZE = (600, 400)


@pytest.fixture(scope="module")
def scene():
    from pymatgen.core import Lattice, Structure

    import cavitas

    structure = Structure(Lattice.cubic(30.0), SPECIES, COORDS, coords_are_cartesian=True)
    line = {"shape": "line", "from": [14.4, 15, 15], "to": [15.6, 15, 15], "width": 0.1, "label": "contact"}
    with pytest.warns(Warning):
        return cavitas.View(structure, cavities=[], bonds=[], shapes=[line])


def _atoms(result):
    found = []
    for entry in result["covering"]:
        if entry["kind"] == "atom":
            found.append(entry["site"])
    return found


@pytest.mark.heavy
def test_an_atom_in_front_covers_and_one_beside_or_behind_does_not(scene):
    import cavitas

    result = cavitas.covering(scene, 0, size=SIZE)
    assert set(_atoms(result)) == {1, 4}
    assert result["sites"] == _atoms(result)
    blocker = result["covering"][_atoms(result).index(1)]
    assert blocker["fraction"] == 1.0 and blocker["front_pixels"] == blocker["pixels"]
    assert 4.0 + 0.38 - 0.155 <= blocker["in_front"] <= 4.0 + (0.38 ** 2 - 0.155 ** 2) ** 0.5  # centre to the target's rim
    assert blocker["copy"] == "box" and blocker["image"] == [0, 0, 0] and blocker["element"] == "C"
    cesium = result["covering"][_atoms(result).index(4)]
    assert 0 < cesium["in_front"] < 1 and cesium["front_pixels"] == 0  # the C in front of it hides it there
    assert result["target"]["objects"][0] == {"kind": "atom", "site": 0, "image": [0, 0, 0], "element": "H", "part": None,
                                              "copy": "box", "opacity": 1.0}


@pytest.mark.heavy
def test_a_margin_grows_the_target_but_only_nearer_objects_cover(scene):
    import cavitas

    grown = cavitas.covering(scene, 0, size=SIZE, margin_angstrom=1.2)
    assert set(_atoms(grown)) == {1, 4, 5}
    assert grown["margin_px"] > 0 and grown["target"]["pixels"] > cavitas.covering(scene, 0, size=SIZE)["target"]["pixels"]


@pytest.mark.heavy
def test_what_only_the_page_draws_is_refused_by_name():
    import cavitas

    protein = Path(__file__).parent / "data/bio/2ptn.pdb"
    with pytest.raises(ValueError, match="does not draw a chain's ribbon"):
        cavitas.covering(protein, 0)
    assert cavitas.covering(protein, 0, feature_settings={"cavitas.bio": {"ribbon": False}})["target"]["pixels"] > 0
    view = cavitas.View(protein, feature_settings={"cavitas.bio": {"ribbon": False}})
    view.layers.set("colours", cavitas.shapes.atom_colors(range(len(view.document["sites"]))))
    assert cavitas.covering(view, 0)["target"]["pixels"] > 0
    view.layers.set("path", cavitas.shapes.tube([[0, 0, 0], [1, 1, 1]]))
    with pytest.raises(ValueError, match=r"does not draw layers \(path\)"):
        cavitas.covering(view, 0)


def test_turning_the_camera_round_puts_the_atom_behind_in_front(scene):
    import cavitas

    assert set(_atoms(cavitas.covering(scene, 0, size=SIZE, camera_angles=(0, 180, 0)))) == {3, 4}


@pytest.mark.heavy
def test_a_shape_is_a_target_by_index_or_label(scene):
    import cavitas

    # The scene opens on its 30 Å cell, where a line 0.1 Å wide is under a pixel: looked at closer, as a person would.
    by_index = cavitas.covering(scene, {"shape": 0}, size=SIZE, camera_zoom=5)
    by_label = cavitas.covering(scene, {"shape": "contact"}, size=SIZE, camera_zoom=5)
    assert by_index["covering"] == by_label["covering"]
    assert 1 in _atoms(by_index) and 0 in _atoms(by_index)  # the H stands over the middle of the line
    assert by_index["target"]["objects"][0]["kind"] == "shape"


@pytest.mark.heavy
def test_every_target_form_names_the_same_atom_and_a_bad_one_is_refused_by_name(scene):
    import cavitas

    plain = cavitas.covering(scene, 0, size=SIZE)["covering"]
    for form in ({"site": 0}, {"site": 0, "image": [0, 0, 0]}, {"sites": [0]}, [0]):
        assert cavitas.covering(scene, form, size=SIZE)["covering"] == plain
    for form, words in ((99, "not one of this scene's 6 sites"), ({"site": 0, "image": [1, 0, 0]}, "not drawn in image"),
                        ({"atom": 0}, "takes site"), ({"shape": "nothing"}, "no shape carries"),
                        ({"cavity": "A"}, "does not draw cavity markers"), ([], "names something")):
        with pytest.raises(ValueError, match=words):
            cavitas.covering(scene, form, size=SIZE)


def _comparable(result):
    named = {}
    for entry in result["covering"]:
        key = (entry["kind"], str(entry.get("site", entry.get("sites", entry.get("shape")))),
               str(entry.get("image", entry.get("images"))))
        named[key] = entry
    return named


def _agree(pure, live, depth=0.01, share=0.02):
    assert pure["target"]["pixels"] == pytest.approx(live["target"]["pixels"], rel=0.01, abs=2)
    assert pure["target"]["objects"] == live["target"]["objects"]
    ours, theirs = _comparable(pure), _comparable(live)
    small = set()
    for key in set(ours) ^ set(theirs):
        small.add((ours.get(key) or theirs.get(key))["pixels"])
    assert all(pixels <= 2 for pixels in small), set(ours) ^ set(theirs)
    for key in set(ours) & set(theirs):
        assert ours[key]["pixels"] == pytest.approx(theirs[key]["pixels"], rel=share, abs=2), key
        assert ours[key]["front_pixels"] == pytest.approx(theirs[key]["front_pixels"], rel=share, abs=2), key
        assert ours[key]["in_front"] == pytest.approx(theirs[key]["in_front"], abs=depth), key
        assert ours[key]["opacity"] == pytest.approx(theirs[key]["opacity"]), key


@pytest.mark.heavy
@pytest.mark.parametrize("projection", ["orthographic", "perspective"])
def test_the_page_and_python_agree_on_the_synthetic_scene(chromium, scene, projection):
    import cavitas

    from pymatgen.core import Lattice, Structure

    structure = Structure(Lattice.cubic(30.0), SPECIES, COORDS, coords_are_cartesian=True)
    with pytest.warns(Warning):
        view = cavitas.View(structure, cavities=[], bonds=[], camera_projection=projection, camera_angles=(3, 5, 0),
                            camera_zoom=1.5)
    pure = cavitas.covering(view, 0, size=SIZE, margin=3)
    with cavitas.stills(view, size=SIZE) as page:
        live = page.covering(0, margin=3)
    assert 1 in _atoms(pure) and 1 in _atoms(live)
    _agree(pure, live)


@pytest.mark.heavy
@pytest.mark.parametrize("projection, zoom", [("orthographic", 2.0), ("perspective", 1.4), ("perspective", 6.0)])
def test_the_page_and_python_agree_on_a_framework_through_a_moved_box(chromium, projection, zoom):
    import cavitas

    from pymatgen.core import Structure

    structure = Structure.from_file(DATA / "Al_0co2_optimized.cif")
    view = cavitas.View(structure, cavities=[], box={"corner": (0.31, -0.12, 0.27)}, camera_projection=projection,
                        camera_angles=(25, -40, 10), camera_offset=(0.5, -0.3, 0.2), camera_zoom=zoom,
                        parts={"half": {"sites": list(range(0, 104, 2)), "atom_scale": 0.6}})
    target = [{"part": "half"}, 1]
    pure = cavitas.covering(view, target, size=(800, 600))
    with cavitas.stills(view, size=(800, 600)) as page:
        live = page.covering(target)
    assert pure["covering"], "the view was chosen with something in front of the target"
    assert {entry["copy"] for entry in pure["covering"] if entry["kind"] == "atom"} >= {"box"}
    _agree(pure, live)


@pytest.mark.slow
def test_a_served_view_answers_view_covering_and_the_shell_verb(chromium, monkeypatch, tmp_path):
    """The live route: `view.covering` and `cavitas covering` ask the open page, which measures its own canvas."""
    import os
    import threading
    import time
    import warnings

    from pymatgen.core import Lattice, Structure

    import cavitas
    from cavitas.agent import cli, hub
    from cavitas.studio import session
    from cavitas.studio.page_driver import _browser

    worker = int(os.environ.get("PYTEST_XDIST_WORKER", "gw0")[2:] or 0)
    monkeypatch.setattr(session, "DEFAULT_LINK_PORT", 9230 + 4 * (worker % 2))
    monkeypatch.setenv("CAVITAS_AGENT_DIR", str(tmp_path / "agent"))
    interpreter = hub.Interpreter()
    monkeypatch.setattr(hub, "_INTERPRETER", interpreter)

    def off_main(work):
        box = {}
        thread = threading.Thread(target=lambda: box.update(value=work()))
        thread.start()
        thread.join(120)
        return box["value"]

    warnings.simplefilter("ignore")
    structure = Structure(Lattice.cubic(30.0), SPECIES, COORDS, coords_are_cartesian=True)
    view = cavitas.View(structure, cavities=[], bonds=[], title="covering", camera_angles=(3, 5, 0))
    view.serve(port=0)
    try:
        context = _browser().new_context(viewport={"width": 1100, "height": 700})
        page = context.new_page()
        page.goto(view.url)
        page.evaluate("async () => await window.cavitas.ready()")
        deadline = time.monotonic() + 20
        while not view.agent.describe()["pages"] and time.monotonic() < deadline:
            time.sleep(0.05)
        live = off_main(lambda: view.covering(0, margin=2))
        shell = off_main(lambda: cli.call("covering", "view.covering", {"target": [0], "margin": 2}))
        context.close()
    finally:
        view.stop()
        interpreter.stop()
    assert set(_atoms(live)) == {1, 4} and shell["covering"] == live["covering"]
    pure = cavitas.covering(view, 0, margin=2, size=tuple(live["size"]), camera_angles=live["camera"]["angles"],
                            camera_offset=live["camera"]["offset"], camera_zoom=live["camera"]["zoom"])
    # The open panel moves the picture a fraction of a pixel against the still's, so the rim is sampled elsewhere.
    _agree(pure, live, depth=0.05, share=0.05)


@pytest.mark.heavy
def test_the_page_measures_a_camera_set_since_its_last_draw(chromium):
    """Past the zoom limit the camera's stance follows the view's front, which the page measures in its draw; asked
    between a camera move and the next draw, it measures the stance for the view it now holds."""
    import cavitas

    from pymatgen.core import Structure

    structure = Structure.from_file(DATA / "Al_0co2_optimized.cif")
    view = cavitas.View(structure, cavities=[], box={"corner": (0.31, -0.12, 0.27)}, camera_projection="perspective",
                        camera_angles=(25, -40, 10), camera_offset=(0.5, -0.3, 0.2), camera_zoom=2.0)
    target = list(range(0, 104, 2))
    pure = cavitas.covering(view, target, size=(800, 600), camera_zoom=6.0)
    with cavitas.stills(view, size=(800, 600)) as page:
        live, fov = page._tab.evaluate("([target]) => { window.cavitas.setCamera({zoom: 6}); "
                                       "return [window.cavitas.covering(target), window.cavitas.renderer().three.fov]; }",
                                       [target])
    assert fov < 20  # the limit is reached
    _agree(pure, live)
