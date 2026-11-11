import base64
import json

import numpy as np
import pytest

import cavitas
from cavitas.studio.box import placement
from cavitas.studio.embed import EMBED_STEP, _chunk, _manifest, embed_data, embed_html

SAMPLE = "sample_data/Al_0co2-1.cif"


def _data(view):
    return json.loads(embed_data(view.document))


def test_embed_fits_and_writes(tmp_path):
    view = cavitas.View(SAMPLE, cavities=(), parts={"node": {"sites": [0], "with_bonded": True}})
    path = tmp_path / "embed.html"
    page = view.embed(path)
    assert path.read_text(encoding="utf-8") == page
    assert len(page) < 16_000
    assert "http" not in page
    assert embed_data(view.document).replace("</", "<\\/") in page
    data = _data(view)
    assert data["x"] == [] and data["y"] == []
    assert data["n"] == 24
    assert len(data["q"]) == 1 and len(data["q"][0][2]) >= len(view.document["parts"][0]["sites"])


def test_embed_positions_decode_within_the_step():
    view = cavitas.View(SAMPLE, cavities=())
    data = _data(view)
    raw = base64.b64decode(data["p"])
    bits = "".join(format(byte, "08b") for byte in raw)
    decoded = []
    at = 0
    for element in data["e"]:
        for _ in range(element[3]):
            row = []
            for axis in range(3):
                width = data["b"][axis]
                row.append(data["o"][axis] + int(bits[at:at + width], 2) * data["s"][axis])
                at += width
            decoded.append(row)
    sites = view.document["sites"]
    images = placement(view.document, {"origin": (0.0, 0.0, 0.0), "offset": (0.0, 0.0, 0.0), "tolerance": 1.0}, np.asarray([site["cartesian"] for site in sites]))
    lattice = np.asarray(view.document["lattice"]["matrix"])
    elements = sorted({site["symbol"] for site in sites})
    expected = []
    for symbol in elements:
        for index, site in enumerate(sites):
            if site["symbol"] == symbol:
                expected.append(np.asarray(site["cartesian"]) + images[index] @ lattice)
    assert np.abs(np.asarray(decoded) - np.asarray(expected)).max() <= EMBED_STEP / 2 + 1e-9


def test_embed_refuses_past_the_limit():
    view = cavitas.View(SAMPLE, cavities=())
    with pytest.raises(ValueError, match="over the limit of 1,000"):
        embed_html(view.document, limit=1_000)


def test_embed_carries_a_short_run_frame_for_frame():
    structure = cavitas.View(SAMPLE, cavities=()).document["sites"]
    first = np.asarray([site["cartesian"] for site in structure])
    rng = np.random.default_rng(0)
    frames = [first]
    for _ in range(4):
        frames.append(frames[-1] + rng.normal(0.0, 0.05, first.shape))
    from pymatgen.core import Structure

    view = cavitas.View(cavitas.Trajectory(Structure.from_file(SAMPLE), np.asarray(frames), labels=["0", "1", "2", "3", "4"]), cavities=())
    data = _data(view)
    motion = data["f"]
    assert motion["n"] == 5 and motion["l"] == ["0", "1", "2", "3", "4"]
    raw = base64.b64decode(data["p"])
    bits = "".join(format(byte, "08b") for byte in raw)
    count = 0
    for element in data["e"]:
        count += element[3]
    at = count * sum(data["b"]) + data["n"] * (data["w"] + 7)
    codes = []
    for code, element in enumerate(data["e"]):
        codes += [code] * element[3]
    elements = sorted({site["symbol"] for site in structure})
    order = []
    for symbol in elements:
        for index, site in enumerate(structure):
            if site["symbol"] == symbol:
                order.append(index)
    for frame in frames[1:]:
        for atom in range(count):
            for axis in range(3):
                width = motion["b"][codes[atom]][axis]
                shift = motion["o"][codes[atom]][axis] + int(bits[at:at + width], 2) * motion["s"][codes[atom]][axis]
                at += width
                assert abs(shift - (frame[order[atom], axis] - frames[0][order[atom], axis])) <= EMBED_STEP / 2 + 1e-4


def test_embed_parts_carry_the_data_in_the_host_state():
    view = cavitas.View(SAMPLE, cavities=())
    page, state = view.embed_parts()
    assert "cavitasEmbed={D:appifactEmbed.load()}" in page
    assert state == embed_data(view.document)
    assert len(page) < 16_000 and len(state) < 16_000


def _trajectory():
    from pymatgen.core import Structure

    first = np.asarray([site["cartesian"] for site in cavitas.View(SAMPLE, cavities=()).document["sites"]])
    rng = np.random.default_rng(1)
    frames = [first, first + rng.normal(0.0, 0.05, first.shape), first + rng.normal(0.0, 0.05, first.shape)]
    return cavitas.View(cavitas.Trajectory(Structure.from_file(SAMPLE), np.asarray(frames)), cavities=())


def _taken(page):
    names = []
    for name in _manifest()["order"]:
        if _chunk(name) in page:
            names.append(name)
    return names


def test_embed_features_lists_the_core_and_every_chunk():
    rows = cavitas.embed_features()
    assert rows[0]["name"] == "core" and rows[0]["characters"] == len(_chunk("core"))
    names = []
    for row in rows[1:]:
        names.append(row["name"])
        assert row["characters"] == len(_chunk(row["name"]))
    assert names == _manifest()["order"]


def test_auto_takes_what_the_scene_uses_and_the_page_is_the_sum_of_its_parts():
    view = cavitas.View(SAMPLE, cavities=(), parts={"node": {"sites": [0], "with_bonded": True}})
    page = view.embed(limit=None)
    taken = _taken(page)
    assert taken == ["fog", "completion", "borders", "pill", "pan", "wheel", "zoom-buttons", "keys"]
    data = embed_data(view.document).replace("</", "<\\/")
    chunks = len(_chunk("core"))
    for name in taken:
        chunks += len(_chunk(name))
    assert len(page) == chunks + len(data) + len('<canvas id="v" tabindex="0" aria-label="Structure"></canvas><script>cavitasEmbed={D:};cavitasEmbed.start()</script>')


def test_a_run_takes_playback_and_rates_and_asking_brings_what_is_needed():
    run = _trajectory()
    assert {"playback", "rates", "pill"} <= set(_taken(run.embed(limit=None)))
    asked = _taken(run.embed(features=["rates"], limit=None))
    assert asked == ["pill", "playback", "rates"]
    assert "f" not in json.loads(embed_data(run.document, features=["pan"]))


def test_leaving_a_feature_out_leaves_out_what_needs_it_and_says_so():
    run = _trajectory()
    with pytest.warns(UserWarning, match="also leaves out playback, rates, zoom-buttons"):
        page = run.embed(exclude=["pill"], limit=None)
    assert not {"pill", "playback", "rates", "zoom-buttons"} & set(_taken(page))
    data = json.loads(embed_data(cavitas.View(SAMPLE, cavities=()).document, exclude=["completion"]))
    assert "n" not in data and data["x"] == [] and data["y"] == []


def test_refusals_name_what_is_wrong():
    view = cavitas.View(SAMPLE, cavities=())
    with pytest.raises(ValueError, match="needs a run of more than one frame"):
        view.embed(features=["playback"])
    with pytest.raises(ValueError, match="no embed feature is called 'spin'"):
        view.embed(exclude=["spin"])
    with pytest.raises(ValueError, match="core [0-9,]+, fog [0-9,]+.*data [0-9,]+"):
        view.embed(limit=1_000)


def test_the_command_line_writes_a_page_and_its_state(tmp_path):
    from cavitas.__main__ import main

    out = tmp_path / "scene.html"
    assert main(["embed", SAMPLE, str(out), "--exclude", "keys", "--parts"]) == 0
    assert "cavitasEmbed={D:appifactEmbed.load()}" in out.read_text()
    assert json.loads((tmp_path / "scene.state.json").read_text())["e"]
