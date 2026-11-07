"""The picture the notebook keeps once the kernel behind the panel is gone.

A widget saved into a notebook is a reference to a model in a kernel, so a
notebook reopened later has nothing left to draw and prints the object's address
where the viewer was. What is checked here is the answer to that: the panel
photographs itself, the widget carries the photograph beside its view, and the
decision about *when* that picture is written into the output — which is the
only part of it a user can feel, because writing it redraws the panel.
"""

from __future__ import annotations

import base64
from pathlib import Path
from typing import Any

import pytest
from pymatgen.core import Structure

from cavitas import analyze_cavities, insert_guest, View
from cavitas.studio.preview import (
    MAX_PREVIEW_BYTES,
    PreviewKeeper,
    png_payload,
    publish_between_cells,
)

DATA = Path(__file__).resolve().parent / "data"


def _uri(payload: bytes) -> str:
    return "data:image/png;base64," + base64.b64encode(payload).decode("ascii")


@pytest.fixture(scope="module")
def placed():
    framework = Structure.from_file(DATA / "Al_0co2_empty.cif")
    analysis = analyze_cavities(framework, guest="CO2", top_k=None)
    return insert_guest(framework, "CO2", cavity="A1", cavity_analysis=analysis)


def test_a_picture_is_taken_from_the_uri_the_page_sends():
    """The bundle carries base64, which the URI already holds: no re-encoding."""
    assert png_payload(_uri(b"\x89PNG pretend")) == base64.b64encode(b"\x89PNG pretend").decode()


@pytest.mark.parametrize(
    "sent",
    [
        "",
        "data:image/png;base64,",
        "data:image/jpeg;base64,QUJD",
        "javascript:alert(1)",
        "data:image/png;base64,not base64 at all",
        None,
        b"data:image/png;base64,QUJD",
    ],
)
def test_anything_that_is_not_a_png_is_refused(sent):
    """Nothing but a PNG reaches an output.

    The value arrives over a comm from a page that may have been cached from an
    older wheel, and is put straight into a mime bundle that a frontend will
    render. Everything that is not what this end expects is dropped, and dropped
    without raising: the alternative is an exception crossing a trait
    notification, which lands in the middle of somebody's cell.
    """
    assert png_payload(sent) is None


def test_a_picture_too_large_to_carry_is_refused():
    """A notebook is copied around; an unbounded image would go with it."""
    assert png_payload("data:image/png;base64," + "A" * (MAX_PREVIEW_BYTES + 4)) is None


def test_the_first_picture_is_published_as_it_arrives():
    """The output holds no image at that point, so there is nothing to interrupt."""
    published: list[int] = []
    keeper = PreviewKeeper(lambda: published.append(1))

    keeper.offer("first")
    assert published == [1]
    assert keeper.published == "first"


def test_a_later_picture_waits_for_the_end_of_a_cell():
    """Publishing redraws the panel, so it does not happen under the user's hands.

    A viewer that reloaded its frame every few seconds while the scene was being
    turned would be worse than a notebook that saves a slightly older picture,
    so a second picture is held until the notebook finishes running a cell —
    which is the moment the panel is demonstrably not what is being looked at.
    """
    published: list[int] = []
    keeper = PreviewKeeper(lambda: published.append(1))

    keeper.offer("first")
    keeper.offer("second")
    assert published == [1]
    assert keeper.pending == "second"

    keeper.flush()
    assert published == [1, 1]
    assert keeper.published == "second"


def test_a_picture_that_has_not_changed_is_never_republished():
    """A still scene photographs the same, and redrawing for that is pure cost."""
    published: list[int] = []
    keeper = PreviewKeeper(lambda: published.append(1))

    keeper.offer("first")
    keeper.offer("first")
    keeper.flush()
    keeper.flush()
    assert published == [1]


def test_waiting_for_a_cell_boundary_outside_a_notebook_does_nothing():
    """A script has no cells to wait for, and must not fail for wanting one."""
    publish_between_cells(PreviewKeeper(lambda: None))


@pytest.mark.heavy
def test_the_widget_offers_the_picture_beside_its_view(placed):
    """The whole point: a bundle a frontend without a kernel can still draw.

    The widget view is what a live notebook renders. Everything else — a
    reopened notebook, a diff on a review page, a rendered copy on the web —
    falls through it, and lands on the image rather than on an object address.
    """
    pytest.importorskip("anywidget")

    from cavitas.studio.transport import build_widget

    viewer = View(placed)
    widget = build_widget(viewer.page_html(), viewer._frame_style(), caption="ALF cavities")

    data, _metadata = widget._repr_mimebundle_()
    assert "application/vnd.jupyter.widget-view+json" in data
    assert "image/png" not in data
    # What is left for a renderer with neither the kernel nor a picture. It says
    # what the output is; the address of a Python object says nothing.
    assert "0x" not in data["text/plain"]
    assert "ALF cavities" in data["text/plain"]

    widget.preview = _uri(b"\x89PNG pretend")
    data, _metadata = widget._repr_mimebundle_()
    assert data["image/png"] == base64.b64encode(b"\x89PNG pretend").decode()

    # A page from an older wheel, or a canvas the browser would not read back.
    # The picture already in hand is worth more than the empty output that
    # replacing it would leave behind.
    widget.preview = "data:image/gif;base64,QUJD"
    data, _metadata = widget._repr_mimebundle_()
    assert data["image/png"] == base64.b64encode(b"\x89PNG pretend").decode()


@pytest.mark.heavy
def test_the_viewer_writes_its_output_again_when_a_picture_arrives(placed, monkeypatch):
    """The output is written once, at display; a later picture needs it written again.

    It is re-issued by the display's own id, which replaces what is there rather
    than adding a second viewer underneath the first.
    """
    pytest.importorskip("anywidget")

    import IPython.display as display_module

    from cavitas.studio.transport import WidgetTransport, build_widget

    viewer = View(placed)
    transport = WidgetTransport.__new__(WidgetTransport)
    transport.widget = build_widget(viewer.page_html(), viewer._frame_style())
    viewer._widget = transport
    transport.on_preview(viewer._pictures.offer)

    written: list[tuple[Any, str]] = []
    monkeypatch.setattr(
        display_module,
        "update_display",
        lambda obj, display_id=None: written.append((obj, display_id)),
    )

    transport.widget.preview = _uri(b"\x89PNG one")
    assert [entry[1] for entry in written] == [viewer.instance_id]
    assert written[0][0] is transport.widget
    assert viewer.preview_png() == b"\x89PNG one"

    # The second picture waits, and the wait is what keeps the panel still.
    transport.widget.preview = _uri(b"\x89PNG two")
    assert len(written) == 1
    viewer._pictures.flush()
    assert len(written) == 2
    assert viewer.preview_png() == b"\x89PNG two"


@pytest.mark.heavy
def test_a_viewer_that_was_never_shown_has_no_picture(placed):
    """Asked for before anything is on screen, which is not an error."""
    assert View(placed).preview_png() is None


@pytest.mark.heavy
def test_both_halves_of_the_picture_agree_on_what_it_is_called(placed):
    """The name crosses from the built bundle into the widget's own front end.

    A name that drifted between the two would not fail anywhere: the page would
    go on photographing itself and nothing would ever listen, and the only sign
    of it would be a notebook that saves an object address again.
    """
    from cavitas.studio.transport import _WIDGET_JS
    from cavitas.studio.web import bundle_html

    assert 'cavitas === "preview"' in _WIDGET_JS
    assert 'model.set("preview"' in _WIDGET_JS
    assert 'cavitas:"preview"' in bundle_html()
