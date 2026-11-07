"""Frameworks shown together share every radius the size scale is read against."""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from pymatgen.core import Structure

from cavitas import Split, View
from cavitas.studio.together import link, shown_with

DATA = Path(__file__).resolve().parent / "data"


def _scene(*radii: float, tracked: tuple[float, ...] = ()) -> dict:
    scene = {"cavities": [{"radius": radius} for radius in radii]}
    if tracked:
        scene["frames"] = {"cavityTrack": {"frames": [[{"radius": radius}] for radius in tracked]}}
    return scene


def test_the_span_covers_every_scene_and_every_tracked_frame():
    assert shown_with([_scene(2.0, 3.0), None, _scene(1.5, tracked=(4.0,))]) == {"cavityRadii": [1.5, 2.0, 3.0, 4.0]}
    assert shown_with([_scene(), _scene()]) is None
    assert shown_with([_scene(2.0), None]) is None


def test_every_scene_of_a_list_is_stamped_and_a_lone_scene_is_left_alone():
    documents = [_scene(2.0), None, _scene(5.0)]
    link(documents)
    assert documents[0]["shownWith"] == documents[2]["shownWith"] == {"cavityRadii": [2.0, 5.0]}
    assert documents[1] is None
    alone = [_scene(2.0), None]
    link(alone)
    assert "shownWith" not in alone[0]


@pytest.fixture(scope="module")
def frameworks():
    framework = Structure.from_file(DATA / "Al_0co2_empty.cif")
    swollen = framework.copy()
    swollen.scale_lattice(framework.volume * 1.15)
    return framework, swollen


def _radii(document: dict) -> set[float]:
    return {cavity["radius"] for cavity in document["cavities"]}


@pytest.mark.heavy
def test_the_panes_of_a_split_share_one_span_without_touching_their_views(frameworks):
    views = [View(framework, cavities=True) for framework in frameworks]
    page = Split(*views).page_html()
    blocks = dict(re.findall(r'<script type="application/json" id="cavitas-pane-(\d+)">(.*?)</script>', page, re.S))
    payload = json.loads(re.search(r'<script type="application/json" id="cavitas-panes">(.*?)</script>', page, re.S).group(1))
    scenes = [json.loads(blocks[pane["scene"]["$block"].rsplit("-", 1)[1]].replace("<\\/", "</")) for pane in payload["panes"]]
    shared = [scene["shownWith"]["cavityRadii"] for scene in scenes]
    owns = [_radii(view.document) for view in views]
    assert owns[0] != owns[1]
    assert shared[0] == shared[1] == sorted(owns[0] | owns[1])
    assert all("shownWith" not in view.document for view in views)


@pytest.mark.heavy
def test_the_members_of_a_set_share_one_span(frameworks):
    view = View(list(frameworks), cavities=True)
    documents = view.selection["documents"]
    every = sorted(set().union(*(_radii(document) for document in documents)))
    assert all(document["shownWith"]["cavityRadii"] == every for document in documents)
