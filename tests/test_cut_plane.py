"""The cut plane from Python: ``View(cut=...)``, ``view.move_cut`` and ``view.cut``.

The rule itself is the page's (``web/scripts/cut-plane.test.ts``); here the value
is checked and refused by name, and a moved plane reaches the page and reads back.
"""

from __future__ import annotations

import json

import pytest

from cavitas import View
from cavitas.studio.cut_plane import resolved_cut

from test_viewer_transport import _state, placed  # noqa: F401  (the fixture)


def test_a_cut_is_hkl_and_a_distance_that_defaults_to_zero():
    assert resolved_cut({"hkl": (1, 1, 0)}) == {"hkl": [1.0, 1.0, 0.0], "distance": 0.0}
    assert resolved_cut({"hkl": [0.5, -1, 2], "distance": 2}) == {"hkl": [0.5, -1.0, 2.0], "distance": 2.0}
    assert resolved_cut(None) is None


@pytest.mark.parametrize(
    ("cut", "named"),
    [
        ({"hkl": (0, 0, 0)}, "names no plane"),
        ({"hkl": (1, 1)}, "3 finite numbers"),
        ({"hkl": (1, float("nan"), 0)}, "3 finite numbers"),
        ({"hkl": "110"}, "3 finite numbers"),
        ({"hkl": (1, 0, 0), "distance": float("inf")}, "finite number of angstroms"),
        ({"hkl": (1, 0, 0), "depth": 1}, "does not take 'depth'"),
        ({"distance": 1}, 'needs "hkl"'),
        ((1, 1, 0), "or None"),
    ],
)
def test_a_cut_that_names_no_plane_is_refused_by_name(cut, named):
    with pytest.raises(ValueError, match=named):
        resolved_cut(cut)


@pytest.mark.heavy
def test_view_takes_cut_and_refuses_a_bad_one(placed):  # noqa: F811
    _framework, _analysis, result = placed
    assert View(result, cut={"hkl": (1, 1, 0), "distance": 1.5}).document["style"]["cut"] == {"hkl": [1.0, 1.0, 0.0], "distance": 1.5}
    with pytest.raises(ValueError, match="names no plane"):
        View(result, cut={"hkl": (0, 0, 0)})


@pytest.mark.heavy
def test_move_cut_reaches_the_widget_and_cut_reads_back(placed):  # noqa: F811
    pytest.importorskip("anywidget")
    from cavitas.studio.transport import WidgetTransport, build_widget

    _framework, _analysis, result = placed
    viewer = View(result)
    widget = build_widget(viewer.page_html(), viewer._frame_style())
    transport = WidgetTransport.__new__(WidgetTransport)
    transport.widget = widget
    viewer.transports.append(transport)

    assert viewer.move_cut({"hkl": (1, 1, 0), "distance": 2.0}) == {"hkl": [1.0, 1.0, 0.0], "distance": 2.0}
    assert json.loads(widget.settings_in)["patch"] == {"cut": {"hkl": [1.0, 1.0, 0.0], "distance": 2.0}}

    # A plane the hand turned is what Python reads, and a distance alone keeps it.
    turned = {"hkl": [0.3, 1.0, -0.2], "distance": 2.0}
    widget.state = {**_state({}), "cut": turned}
    assert viewer.cut == turned
    viewer.move_cut(distance=-1.0)
    assert json.loads(widget.settings_in)["patch"]["cut"] == {"hkl": [0.3, 1.0, -0.2], "distance": -1.0}

    assert viewer.move_cut(None) is None
    assert json.loads(widget.settings_in)["patch"] == {"cut": None}
