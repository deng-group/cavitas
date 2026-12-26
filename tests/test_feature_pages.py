"""What a feature's page does in a real browser: layers given by the frame, what is hit, and what is said when a script fails."""

from __future__ import annotations

import json

import numpy as np
import pytest
from ase import Atoms

import cavitas
from cavitas import features

pytestmark = pytest.mark.usefixtures("chromium", "own_driver")

ID = "org.example.probe"
SCRIPT = "export function activate(api) { globalThis.api = api; globalThis.started = (globalThis.started ?? 0) + 1; }\n"
FRAMES = 16
EDGE = 12.0

#: Every kind of layer, given by the frame, and drawn in magenta a little further along x in each.
MAKERS = """({ whole }) => {
  const { shapes, run } = api, size = 16, middle = (frame) => 2 + frame / 2;
  const by = (one) => whole ? { frames: Float32Array.from(Array.from({ length: run.frames }, (_, frame) => [...one(frame)]).flat()) } : one;
  const cloud = (frame) => Float32Array.from({ length: size ** 3 }, (_, at) => {
    const [i, j, k] = [Math.floor(at / size / size), Math.floor(at / size) % size, at % size].map((index) => (index + 0.5) / size * 12);
    return Math.exp(-((i - middle(frame)) ** 2 + (j - 6) ** 2 + (k - 6) ** 2));
  });
  const color = "#ff00ff", along = (frame) => [middle(frame), 3, 6, middle(frame), 9, 6], at = (frame) => [middle(frame), 6, 6];
  globalThis.makers = {
    tube: () => shapes.tube(by(along), { radius: 0.4, color }),
    ribbon: () => shapes.ribbon(by(along), by((frame) => along(frame).map((value, at) => value + (at % 3 ? 0 : 1))), { color }),
    lines: () => shapes.lines(by(along), { segments: [0, 1], width: 0.6, color }),
    arrows: () => shapes.arrows(by((frame) => along(frame).slice(0, 3)), by((frame) => along(frame).slice(3)), { radius: 0.4, headRadius: 0.8, headLength: 1, color }),
    mesh: () => shapes.mesh(by((frame) => [middle(frame) - 1, 3, 6, middle(frame) + 1, 3, 6, middle(frame), 9, 6]), [0, 1, 2], { color }),
    spheres: () => shapes.spheres(by(at), { radius: 1, color }),
    labels: () => shapes.labels(by(at), whole ? ["##"] : (frame) => ["#".repeat(2 + frame % 2)], { size: 40, color, halo: null }),
    field: (opacity = 1) => shapes.field(by(cloud), { shape: [size, size, size], level: 0.3, color, opacity }),
    colours: () => shapes.atomColors(by((frame) => [frame % 2, frame % 2]), { range: [0, 1], map: ["#ffffff", color] }),
  };
}"""
#: How much magenta the picture holds, and where its middle stands across it.
MAGENTA = """async () => {
  await cavitas.settled();
  const image = new Image();
  image.src = await cavitas.capture({ scale: 1, density: 1, crop: false, transparent: false });
  await image.decode();
  const context = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }).getContext("2d");
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, image.width, image.height);
  let size = 0, across = 0;
  for (let at = 0; at < data.length; at += 4) if (Math.min(data[at], data[at + 2]) > data[at + 1] + 60) { size += 1; across += (at / 4) % image.width; }
  return [size, size && across / size];
}"""


def structures(shape: str):
    frames = [Atoms("AuAu", positions=[[1, 1, 1], [11, 11, 11]], cell=[EDGE + (0.0001 * frame if shape == "list" else 0), EDGE, EDGE], pbc=True) for frame in range(FRAMES)]
    return frames if shape == "list" else cavitas.Trajectory(frames[0], np.repeat(frames[0].positions[None], FRAMES, axis=0))


@pytest.fixture
def folder(tmp_path):
    made = tmp_path / "probe"
    (made / "web").mkdir(parents=True)
    (made / "cavitas-feature.json").write_text(json.dumps({"id": ID, "name": "Probe", "version": "0.1.0", "engineApi": ">=0.2 <0.3", "script": "web/index.js"}))
    (made / "web/index.js").write_text(SCRIPT)
    return made


@pytest.fixture
def opened():
    """Open a view in a page of its own; its ``errors`` are what the console was told."""
    from playwright.sync_api import sync_playwright

    views = []
    with sync_playwright() as driver:
        browser = driver.chromium.launch(args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])

        def open_page(target, **options):
            view = cavitas.View(target, cavities=(), fog=0, camera_view="z", show_unit_cell=False, **{"transition": "cut", "atom_scale": 0.8, **options})
            views.append(view.serve())
            page = browser.new_page(viewport={"width": 700, "height": 600})
            page.errors = []
            page.on("console", lambda said: page.errors.append(said.text) if said.type == "error" else None)
            page.goto(view.open_url)
            page.wait_for_function("window.cavitas")
            page.evaluate("cavitas.ready()")
            return page

        yield open_page
    for view in views:
        view.stop()


def probe(page):
    page.wait_for_function("window.started")
    page.evaluate("cavitas.setPanel(false)")
    return page


@pytest.mark.slow
@pytest.mark.parametrize("whole", [False, True], ids=["function", "array"])
@pytest.mark.parametrize("shape", ["run", "list"])
def test_a_layer_given_by_the_frame_is_drawn_wherever_the_playhead_goes(opened, folder, shape, whole):
    page = probe(opened(structures(shape), features=[folder]))
    page.evaluate(MAKERS, {"whole": whole})
    wrong = []
    for kind in page.evaluate("Object.keys(makers)"):
        page.evaluate("cavitas.setFrame(1)")
        page.evaluate("(kind) => api.layers.set('one', makers[kind]())", kind)
        seen = {"set at 1": page.evaluate(MAGENTA)}
        for frame in (15, 7):
            page.evaluate("(frame) => cavitas.setFrame(frame)", frame)
            seen[f"jump to {frame}"] = page.evaluate(MAGENTA)
        page.evaluate("(kind) => api.layers.set('one', makers[kind]())", kind)
        seen["set again at 7"] = page.evaluate(MAGENTA)
        sizes, middles = np.array(list(seen.values())).T
        if sizes.min() < 0.7 * sizes.max() or sizes.min() < 200:
            wrong.append((kind, seen))
        elif kind != "colours" and not middles[0] + 60 < middles[2] < middles[1] - 60 or abs(middles[2] - middles[3]) > 2:
            wrong.append((kind, seen))
    assert not wrong
    assert not page.errors


def test_a_list_of_structures_moves_its_charts_mark(opened, folder):
    page = opened(structures("list"), features=[folder])
    page.wait_for_function("window.started")
    page.evaluate("""api.layers.set("plot", { engineApi: "0.2.0", periodicity: "none", time: { mode: "static", data: { primitives: [] } },
      charts: [{ id: "a", label: "Line", xLabel: "Frame", yLabel: "y", points: Array.from({ length: 16 }, (_, x) => ({ x, y: x })) }] })""")
    page.evaluate("(place) => cavitas.setPanel(true, place)", f"feature:{ID}")
    mark = page.locator("svg circle[r='4.5']").first
    mark.wait_for()
    places = []
    for frame in (0, 8, 15):
        page.evaluate("(frame) => cavitas.setFrame(frame)", frame)
        page.evaluate("cavitas.settled()")
        places.append(mark.bounding_box()["x"])
    assert places[1] - places[0] == pytest.approx(places[2] - places[1], rel=0.3) and places[1] > places[0] + 20
    assert page.evaluate("api.run.moving")


def test_a_hit_names_a_level_surface_and_an_atoms_radius(opened, folder):
    page = probe(opened(structures("run"), features=[folder]))
    page.evaluate(MAKERS, {"whole": False})
    page.evaluate("api.layers.set('cloud', makers.field())")
    size, across = page.evaluate(MAGENTA)
    assert size
    middle = page.evaluate("cavitas.cellBox()")
    down = (middle["top"] + middle["bottom"]) / 2 if "top" in middle else middle["y"] + middle["height"] / 2
    hit = page.evaluate("([x, y]) => cavitas.hit(x, y)", [across, down])
    assert (hit["kind"], hit["layer"], hit["shape"], hit["number"]) == ("piece", f"{ID}:cloud", "field-surface", 0)
    page.evaluate("api.layers.set('inside', api.shapes.spheres([[2, 6, 6]], { radius: 0.4 }))")
    hits = []
    for opacity in (1, 0.5):
        page.evaluate("(opacity) => api.layers.set('cloud', makers.field(opacity))", opacity)
        page.evaluate("cavitas.settled()")
        hits.append(page.evaluate("([x, y]) => cavitas.hit(x, y)", [across, down])["shape"])
    assert hits == ["field-surface", "spheres"], "a solid surface hides what is in it, and one that is see-through does not"
    away = np.linalg.norm(np.array(hit["point"]) - [2, 6, 6])
    assert away == pytest.approx(np.sqrt(np.log(1 / 0.3)), abs=0.12)
    atom = page.evaluate("""async () => {
      for (let y = 20; y < 580; y += 10) for (let x = 20; x < 680; x += 10) { const hit = await cavitas.hit(x, y); if (hit?.kind === "atom") return hit; }
    }""")
    centre = np.array([[1, 1, 1], [11, 11, 11]][atom["site"]]) + EDGE * np.array(atom["image"])
    assert np.linalg.norm(np.array(atom["point"]) - centre) == pytest.approx(atom["radius"], rel=0.02)


def test_a_script_that_cannot_be_read_is_said_in_the_console_and_where_it_is_served(opened, folder, capfd):
    page = probe(opened(structures("run"), features=[folder]))
    (folder / "web/index.js").write_text(SCRIPT + "const = 1;\n")
    page.wait_for_event("console", lambda said: "SyntaxError" in said.text, timeout=20000)
    said = next(text for text in page.errors if "SyntaxError" in text)
    assert said.startswith("cavitas: Probe did not start: SyntaxError: Unexpected token") and "(line 2 of web/index.js)" in said
    page.wait_for_timeout(500)
    assert "Probe did not start: SyntaxError" in capfd.readouterr().err
    assert page.evaluate("started") == 1 and page.evaluate("api.run.frames") == FRAMES


def test_a_removed_feature_does_not_come_back_when_the_page_is_loaded_again(opened, folder, tmp_path, monkeypatch):
    monkeypatch.setenv("CAVITAS_FEATURES", str(tmp_path / "features"))
    features.install(features.pack(folder, tmp_path))
    page = opened(structures("run"))
    page.wait_for_function("window.started")
    features.remove(ID)
    page.reload()
    page.wait_for_function("window.cavitas")
    page.evaluate("cavitas.ready()")
    page.wait_for_timeout(1500)
    assert page.evaluate("window.started") is None
    assert not page.errors


TRACKER = "org.example.two-atoms"
#: A feature with an id that has a hyphen, a setting of two words, and a line drawn only when it is asked for.
TWO_ATOMS = """export function activate(api) {
  globalThis.two = api;
  globalThis.set = api.settings({ lineWidth: { type: "number", default: 0.1, minimum: 0, maximum: 1, label: "Line width" } });
  api.command("Draw", () => api.layers.set("line", api.shapes.lines([[1, 1, 1], [5, 5, 5]], { width: set.lineWidth })));
}
"""


@pytest.fixture
def two_atoms(tmp_path):
    made = tmp_path / "two-atoms"
    (made / "web").mkdir(parents=True)
    (made / "cavitas-feature.json").write_text(json.dumps({"id": TRACKER, "name": "Two Atoms", "version": "0.1.0", "engineApi": ">=0.2 <0.3", "script": "web/index.js"}))
    (made / "web/index.js").write_text(TWO_ATOMS)
    return made


@pytest.mark.parametrize("given", [{"feature_settings": {TRACKER: {"lineWidth": 0.4}}}, {"org_example_two_atoms_line_width": 0.4}], ids=["id", "keyword"])
def test_a_features_setting_stands_where_the_view_puts_it(opened, two_atoms, given):
    page = opened(structures("run"), features=[two_atoms], **given)
    assert page.evaluate("set.lineWidth.value") == 0.4
    assert not page.errors


def test_a_setting_there_is_none_of_is_named_on_the_page(opened, two_atoms):
    page = opened(structures("run"), features=[two_atoms], feature_settings={TRACKER: {"width": 0.4}})
    page.get_by_text('there is no setting "width"; there are lineWidth').wait_for()
    assert any('there is no setting "width"' in said for said in page.errors)


def test_the_page_handle_moves_a_features_setting_and_refuses_a_name_there_is_none_of(opened, two_atoms):
    page = opened(structures("run"), features=[two_atoms])
    page.evaluate("(id) => cavitas.setSettings({ [`${id}.lineWidth`]: 0.3, fog: 1 })", TRACKER)
    assert page.evaluate("[set.lineWidth.value, cavitas.settings().fog]") == [0.3, 1]
    page.evaluate("cavitas.setSettings({ org_example_two_atoms_line_width: 0.5 })")
    assert page.evaluate("set.lineWidth.value") == 0.5
    told = page.evaluate("(patch) => { try { cavitas.setSettings(patch); return null; } catch (error) { return error.message; } }", {"nonsense": 1, "fog": 0})
    assert 'there is no setting "nonsense"' in told and "org_example_two_atoms_line_width" in told
    assert page.evaluate("cavitas.settings().fog") == 1, "a refused patch moves nothing"


def reopened(page):
    page.reload()
    page.wait_for_function("window.cavitas")
    page.evaluate("cavitas.ready()")
    return page.evaluate("cavitas.settled()")


@pytest.mark.parametrize("then", ["stays", "off", "remove"])
def test_a_page_loaded_again_shows_nothing_a_feature_does_not_know_of(opened, two_atoms, tmp_path, monkeypatch, then):
    monkeypatch.setenv("CAVITAS_FEATURES", str(tmp_path / "features"))
    features.install(features.pack(two_atoms, tmp_path))
    page = opened(structures("run"))
    page.evaluate("(place) => cavitas.setPanel(true, place)", f"feature:{TRACKER}")
    page.get_by_role("button", name="Draw").click()
    page.get_by_role("button", name="Hide Line").wait_for()
    page.evaluate("set.lineWidth.value = 0.4")
    page.wait_for_timeout(1500)
    if then != "stays":
        features.turn_off(TRACKER) if then == "off" else features.remove(TRACKER)
    reopened(page)
    page.evaluate("cavitas.setPanel(true, 'home')")
    places = page.evaluate("() => { try { cavitas.setPanel(true, 'none'); } catch (error) { return error.message; } }")
    assert "layers" not in places and (f"feature:{TRACKER}" in places) == (then == "stays")
    if then == "stays":
        assert page.evaluate("set.lineWidth.value") == 0.4, "its settings are the scene's and stand"


def test_a_layer_that_came_with_the_scene_from_a_feature_that_is_not_here_can_be_removed(opened):
    line = cavitas.shapes.lines([[1, 1, 1], [5, 5, 5]])
    page = opened(structures("run"), layers={f"{TRACKER}:line": line, "own": line}, features=[])
    page.evaluate("cavitas.setPanel(true, 'layers')")
    page.get_by_role("button", name="Hide Own").wait_for()
    page.get_by_role("button", name="Remove", exact=False).click()
    page.get_by_role("button", name="Hide Org").wait_for(state="detached")
    assert page.get_by_role("button", name="Hide Own").count() == 1 and page.locator("[data-layer]").count() == 1


@pytest.mark.parametrize("shape", ["run", "list"])
def test_a_shape_on_an_atom_stays_on_the_copy_that_is_drawn(opened, folder, shape):
    """An atom that crosses a face, its positions written back into the cell as a file has them."""
    made = []
    for frame in range(8):
        atoms = Atoms("AuCu", positions=[[10 + frame / 2, 6, 6], [4, 4, 4]], cell=[EDGE + (0.02 * frame if shape == "list" else 0), EDGE, EDGE], pbc=True)
        atoms.wrap()
        made.append(atoms)
    target = made if shape == "list" else cavitas.Trajectory(made[0], np.array([atoms.positions for atoms in made]))
    page = probe(opened(target, atom_scale=0.3, features=[folder]))
    page.evaluate("""() => {
      api.layers.set("mark", api.shapes.spheres({ sites: [0] }, { radius: 1.2, color: "#ff00ff" }));
      api.layers.set("line", api.shapes.lines({ sites: [0, 1] }, { width: 0.2 }));
      return api.layers.set("name", api.shapes.labels({ sites: [0] }, ["Au"], { size: 20 }));
    }""")
    for frame in (0, 3, 4, 7, 2, 5):
        page.evaluate("(frame) => cavitas.setFrame(frame)", frame)
        page.evaluate("cavitas.settled()")
        place = np.array(page.evaluate("""async (frame) => {
          const [at, cell, image] = [await api.run.positions(frame), await api.run.cell(frame), await api.run.images(frame, [0])];
          return [0, 1, 2].map((axis) => at[axis] + image[0] * cell[0][axis] + image[1] * cell[1][axis] + image[2] * cell[2][axis]);
        }""", frame))
        assert -1e-3 <= place[0] <= made[frame].cell[0, 0] + 1e-3 and place[0] == pytest.approx(made[frame].positions[0, 0], abs=0.01), frame
        hit = page.evaluate("""async () => {
          for (let y = 20; y < 580; y += 8) for (let x = 20; x < 680; x += 8) { const hit = await cavitas.hit(x, y); if (hit?.layer?.endsWith(":mark")) return hit; }
        }""")
        assert hit is not None, f"the mark is not in the picture on frame {frame}"
        assert np.linalg.norm(np.array(hit["point"]) - place) == pytest.approx(1.2, abs=0.05), frame
        assert [text["text"] for text in page.evaluate("cavitas.shownText()")] == ["Au"], frame
    assert not page.errors
