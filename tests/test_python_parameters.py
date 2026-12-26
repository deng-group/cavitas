"""Every control of the viewer's panel has a Python keyword, typed and checked (`spec/panel/python-parameters.md`).

The browser half, that every control on screen is a settings row or names its keyword, is
`web/scripts/python-parameters.test.mjs`. This half checks the keywords themselves: one name per setting, all of them
in the typed `ViewOptions`, each builder keyword listed there, the scene keywords checked against the scene, and the
panel's "Copy this view as Python" call running back into the same settings.
"""

import copy
import inspect
import json
from pathlib import Path

import pytest

from cavitas.studio.scene_keywords import apply_scene_keywords
from cavitas.studio.style_arguments import CAMERA_ARGUMENTS, STYLE_ARGUMENTS, python_parameters
from cavitas.studio.view_extras import BuildOptions, ViewOptions
from cavitas.studio.view_options import PanelOptions

REPO = Path(__file__).resolve().parents[1]
FIXTURE = json.loads((REPO / "web/scripts/contacts.fixture.json").read_text(encoding="utf-8"))["document"]

#: What `View.__init__` takes off `**options` itself before the builders see the rest.
TAKEN_BY_VIEW = {"cavity_narrowing", "cavity_region_probe", "cavity_radii", "cavity_depth", "cavity_separation",
                 "cavity_event_frames", "trail", "volume", "volume_style", "box", "center_on", "theme", "vectors",
                 "panel_place", "feature_settings"}

#: Builder parameters that are filled in by `View` itself, or by the band and trace readers, never by a caller.
INTERNAL = {"structure", "guest_controls", "style", "camera", "items", "trajectory", "indexed"}


def builder_parameters():
    from cavitas.studio.document import build_scene_document
    from cavitas.studio.selection_members import build_selection
    from cavitas.studio.selection_view import _build_frames, _build_selection
    from cavitas.studio.trajectory import build_trajectory
    from cavitas.studio.trajectory_view import _build_trajectory, build_streamed
    from cavitas.studio.web import View

    own = set(inspect.signature(View.__init__).parameters)
    names = set()
    for builder in (build_scene_document, _build_frames, _build_selection, build_trajectory, _build_trajectory, build_streamed, build_selection):
        for name, parameter in inspect.signature(builder).parameters.items():
            if parameter.kind in (parameter.KEYWORD_ONLY, parameter.POSITIONAL_OR_KEYWORD) and name not in own:
                names.add(name)
    return names - INTERNAL


def test_every_setting_has_exactly_one_keyword():
    settings = [keyword for keyword in python_parameters()["keywords"] if keyword["kind"] == "setting"]
    names = [keyword["python"] for keyword in settings]
    assert len(names) == len(set(names))
    assert STYLE_ARGUMENTS == {keyword["python"]: keyword["key"] for keyword in settings}


def test_the_typed_options_name_every_panel_keyword_and_every_builder_keyword():
    typed = set(ViewOptions.__annotations__)
    panel = {keyword["python"] for keyword in python_parameters()["keywords"]}
    assert panel <= set(PanelOptions.__annotations__)
    assert set(STYLE_ARGUMENTS) | set(CAMERA_ARGUMENTS) <= typed
    assert builder_parameters() - STYLE_ARGUMENTS.keys() <= typed


def test_every_build_option_is_taken_by_view_or_a_builder():
    assert set(BuildOptions.__annotations__) <= builder_parameters() | TAKEN_BY_VIEW


def test_a_control_kind_is_one_of_four_and_names_its_keywords():
    for name, control in python_parameters()["controls"].items():
        assert control["kind"] in {"setting", "scene", "camera", "panel"}, name
        assert bool(control["python"]) == (control["kind"] != "panel"), name


def test_cavity_overrides_take_families_and_cavities_and_refuses_what_the_scene_lacks():
    document = copy.deepcopy(FIXTURE)
    apply_scene_keywords(document, cavity_overrides={"A": {"color": "#ff3b30", "opacity": 0.5}, "B2": {"hidden": True}})
    assert document["cavityOverrides"] == {"A": {"color": "#ff3b30", "opacity": 0.5}, "B2": {"hidden": True}}
    for wrong, said in (({"Z": {}}, "no family or cavity"), ({"A": {"colour": "red"}}, "takes color, opacity and hidden"),
                        ({"A": {"opacity": 2}}, "between 0 and 1"), ({"A": {"hidden": "yes"}}, "must be a bool")):
        with pytest.raises(ValueError, match=said):
            apply_scene_keywords(copy.deepcopy(FIXTURE), cavity_overrides=wrong)


def test_poses_are_keyed_by_the_cavity_a_guest_sits_in():
    document = copy.deepcopy(FIXTURE)
    guest = document["guests"][0]["label"]
    apply_scene_keywords(document, poses={guest: {"angles": (0, 45, 0)}})
    assert document["poses"] == {guest: {"angles": [0.0, 45.0, 0.0]}}
    with pytest.raises(ValueError, match="holds no guest"):
        apply_scene_keywords(copy.deepcopy(FIXTURE), poses={"Q9": {"angles": (0, 0, 0)}})
    with pytest.raises(ValueError, match="three numbers"):
        apply_scene_keywords(copy.deepcopy(FIXTURE), poses={guest: {"shift": (1, 2)}})


def test_cavity_tolerance_picks_a_measured_rung_and_names_them_when_it_is_not_one():
    document = copy.deepcopy(FIXTURE)
    document["grouping"] = {"rungs": [{"symprec": 0.001, "labels": [], "families": []},
                                      {"symprec": 0.01, "labels": [], "families": []}], "index": 1}
    for cavity in document["cavities"]:
        for rung in document["grouping"]["rungs"]:
            rung["labels"].append(cavity["label"])
    apply_scene_keywords(document, cavity_tolerance=0.001)
    assert document["grouping"]["index"] == 0
    with pytest.raises(ValueError, match="0.001, 0.01"):
        apply_scene_keywords(document, cavity_tolerance=0.05)


def test_a_camera_direction_and_fit_are_checked():
    from cavitas.studio.document_inputs import validate_camera

    assert validate_camera({"view": "iso", "fit": "central"}) == {"view": "iso", "fit": "central"}
    with pytest.raises(ValueError, match="camera_view"):
        validate_camera({"view": "w"})


@pytest.mark.heavy
def test_cavities_false_turns_the_opening_search_off_unless_the_call_says_otherwise():
    from ase.build import bulk

    import cavitas

    cell = bulk("Cu", "fcc", a=3.6, cubic=True)
    with pytest.warns(Warning):
        assert cavitas.View(cell, cavities=False).document["style"]["findCavitiesOnOpen"] is False
    with pytest.warns(Warning):
        assert cavitas.View(cell, cavities=False, find_cavities_on_open=True).document["style"]["findCavitiesOnOpen"] is True
    with pytest.warns(Warning):
        assert "findCavitiesOnOpen" not in cavitas.View(cell).document["style"]


@pytest.mark.heavy
def test_view_takes_every_setting_keyword_at_its_default():
    from ase.build import bulk

    import cavitas

    given = {}
    for keyword in python_parameters()["keywords"]:
        if keyword["kind"] == "setting" and "default" in keyword:
            given[keyword["python"]] = keyword["default"]
    with pytest.warns(Warning):
        style = cavitas.View(bulk("Cu", "fcc", a=3.6, cubic=True), cavities=False, **given).document["style"]
    assert set(style) == {STYLE_ARGUMENTS[name] for name in given}


def changed_value(keyword):
    """A valid value for a setting other than its default, or None where none is simple to state."""
    default = keyword["default"]
    annotation = keyword["annotation"]
    if annotation == "bool":
        return not default
    if annotation.startswith("Literal["):
        for choice in json.loads(f"[{annotation[8:-1]}]"):
            if choice != default:
                return choice
    if annotation == "float" and isinstance(default, (int, float)):
        return round(default * 0.5, 4) if default else 0.1
    if annotation == "str" and isinstance(default, str) and default.startswith("#"):
        return "#123456"
    return None


@pytest.mark.slow
def test_the_panels_python_call_runs_back_into_the_same_scene(chromium, own_driver, tmp_path):
    """Change every simply-valued setting through the page's handle and a family's colour in the panel, copy the call, run it, compare."""
    from playwright.sync_api import sync_playwright
    from pymatgen.core import Structure

    import cavitas

    framework = REPO / "tests/data/Al_0co2_empty.cif"
    with pytest.warns(Warning):
        analysis = cavitas.analyze_cavities(Structure.from_file(framework))
    changed = {}
    for keyword in python_parameters()["keywords"]:
        if keyword["kind"] != "setting" or keyword["key"] in {"panelOpen", "panelWidth", "spin", "showChrome", "rememberSettings"}:
            continue
        value = changed_value(keyword)
        if value is not None:
            changed[keyword["key"]] = value
    with pytest.warns(Warning):
        page_path = cavitas.View(framework, cavities=analysis).export(tmp_path / "view.html")
    with sync_playwright() as driver:
        browser = driver.chromium.launch(args=["--use-gl=angle", "--enable-unsafe-swiftshader"])
        page = browser.new_page(viewport={"width": 1400, "height": 1000})
        page.add_init_script("Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => { window.__copied = text; } } });")
        page.goto(Path(page_path).as_uri())
        page.wait_for_function("window.cavitas && window.cavitas.settings")
        page.evaluate("(patch) => window.cavitas.setSettings(patch)", changed)
        page.locator('nav[aria-label="Panel sections"] button:has-text("Cavities")').click()
        page.locator('button[aria-label="Group A colour"]').click()
        page.locator('input[aria-label="Group A colour, as hex"]').fill("#ff3b30")
        page.keyboard.press("Escape")
        page.locator('button[aria-label="Home"]').first.click()
        page.locator('nav[aria-label="Panel sections"] button:has-text("Export")').click()
        if page.locator('button[aria-controls="export.reproduce"]').get_attribute("aria-expanded") == "false":
            page.locator('button[aria-controls="export.reproduce"]').click()
        page.locator("button:has-text('Copy this view as Python')").click()
        page.wait_for_function("window.__copied !== undefined")
        call = page.evaluate("() => window.__copied")
        held = page.evaluate("() => window.cavitas.settings()")
        browser.close()
    scope = {"cavitas": cavitas, "framework": framework, "analysis": analysis}
    with pytest.warns(Warning):
        rebuilt = eval(compile(call, "<copied>", "eval"), scope)  # noqa: S307 - the panel's own call, run as written
    for key in changed:
        assert json.dumps(rebuilt.document["style"].get(key)) == json.dumps(held[key]), key
    assert rebuilt.document["cavityOverrides"]["A1"]["color"] == "#ff3b30"
