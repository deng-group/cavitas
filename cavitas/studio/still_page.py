"""Several pictures of one scene from one open page.

:func:`save_frames` opens a page, takes one still a frame and closes it. A figure script often wants more of
the same scene than that: the lattice box's place to size its marks by, the picture with those marks, and the
axis display on its own to set in a corner. Opening a page for each costs a page load and a settle every time,
and a full render for answers that need none.

:func:`stills` keeps one page open::

    with cavitas.stills(atoms, size=(1200, 1200), camera_angles=(0.8, 0, 0), theme="light") as page:
        left, top, right, bottom = page.cell_box()      # CSS pixels, from the camera; nothing drawn
        page.marks(atom_text={44: "A"})                 # read only when a picture inks its marks
        picture = page.still(density=4, axes=False)     # PNG bytes, the scene alone
        triad = page.still(density=4, axes="only")      # the axis display alone, the scene never drawn

The page opens at ``scale`` device pixels per CSS pixel (1 by default, where its opening draws are cheapest) and
each still is drawn at its own ``density``. ``page.gpu`` names what draws it, so a script can record that a
picture came from SwiftShader on a CPU.
"""

from __future__ import annotations

import base64
import struct
import tempfile
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator, Mapping

#: What :meth:`Stills.marks` takes: the picture keywords a picture reads only when it inks its marks.
MARKS = ("arrows", "arrow_legend", "text", "atom_text", "cavity_text", "legend")


def mark_fields(document: Mapping[str, Any], **marks: Any) -> dict[str, Any]:
    """The document fields for the picture keywords given (``None`` leaves one as the document has it)."""
    from .arrows import arrow_legend as legend_of, arrow_specs
    from .atom_text import atom_text_specs
    from .cavity_text import cavity_text_specs
    from .labels import label_specs
    from .picture_legend import legend_spec, refuse_two_keys

    unknown = set(marks) - set(MARKS)
    if unknown:
        raise TypeError(f"marks take {', '.join(MARKS)}; not {', '.join(sorted(unknown))}")
    fields: dict[str, Any] = {}
    if marks.get("arrows") is not None:
        fields["arrows"] = arrow_specs(marks["arrows"], document)
    if marks.get("text") is not None:
        fields["text"] = label_specs(marks["text"], document)
    if marks.get("atom_text") is not None:
        trail = (document.get("trail") or {}).get("atomText") or []  # a trail's labels stay beside the picture's own
        fields["atomText"] = atom_text_specs(marks["atom_text"], document) + atom_text_specs(trail, document)
    if marks.get("cavity_text") is not None:
        fields["cavityText"] = cavity_text_specs(marks["cavity_text"], document)
    if marks.get("arrow_legend") is not None:
        fields["arrowLegend"] = legend_of(marks["arrow_legend"])
    if marks.get("legend") is not None:
        fields["legend"] = legend_spec(marks["legend"], {**document, **fields})
    if {**document, **fields}.get("legend"):
        refuse_two_keys({**document, **fields})
    return fields


class Stills:
    """One scene's page, open for as many pictures as the caller takes of it."""

    def __init__(self, tab: Any, viewer: Any, size: tuple[int, int]) -> None:
        self._tab = tab
        self._size = size
        #: The :class:`cavitas.View` this page draws.
        self.view = viewer
        self._marks: dict[str, Any] = {}

    @property
    def gpu(self) -> str:
        """The graphics card the browser reports, of WebGPU where that draws; it names SwiftShader when the picture is drawn on a CPU."""
        return str(self._tab.evaluate("window.cavitas.gpu ? window.cavitas.gpu() : ''"))

    def step(self, frame: int) -> None:
        """Stand on ``frame`` of a sequence, or member ``frame`` of a set, and let the draw land."""
        _landed(self._tab, self.view, frame)

    def set(self, **style: Any) -> None:
        """Change settings the page draws live, under :class:`cavitas.View`'s keywords (``framework_opacity=0``)."""
        from .web import _split_style

        options = dict(style)
        settings = _split_style(options)
        if options:
            raise TypeError(f"{', '.join(sorted(options))} cannot change on an open page; give it to cavitas.stills")
        self._tab.evaluate("(patch) => window.cavitas.setSettings(patch)", settings)
        from .movie import _settle

        _settle(self._tab, 0)

    def cell_box(self) -> tuple[float, float, float, float]:
        """(left, top, right, bottom) of the lattice box in CSS pixels: its corners as the camera projects them."""
        box = self._tab.evaluate("window.cavitas.cellBox ? window.cavitas.cellBox() : null")
        if box is None:
            raise RuntimeError("this page cannot say where its lattice box stands: its viewer bundle predates cellBox")
        return box["left"], box["top"], box["right"], box["bottom"]

    def covering(self, target: Any, *, margin: float = 0, margin_angstrom: float = 0) -> dict[str, Any]:
        """What stands in front of ``target`` on this page's canvas, as :func:`cavitas.covering` reports it
        (``spec/figure/covering.md``), measured by the page against the camera it draws with."""
        import json

        plain = json.loads(json.dumps(target, default=int))
        options = {"margin": float(margin), "marginAngstrom": float(margin_angstrom)}
        return self._tab.evaluate(
            "async ([target, options]) => { await window.cavitas.settled(); return window.cavitas.covering(target, options); }",
            [plain, options])

    def marks(self, **marks: Any) -> None:
        """Arrows, legends and text for every picture from now on, as ``save_frames`` takes them (``atom_text=``).

        A keyword given replaces what the scene had for it; one left out keeps what the last call gave.
        """
        self._marks.update(mark_fields(self.view.document, **marks))
        self._tab.evaluate("(marks) => window.cavitas.setMarks(marks)", self._marks)

    def painted(self) -> dict[str, Any]:
        """What the last picture inked, in its CSS pixels: ``arrows`` (marks, omitted, legend), ``text``, ``atom_text``,
        ``cavity_text`` and ``legend`` as the page's readbacks give them."""
        return self._tab.evaluate(
            "() => { const c = window.cavitas; return {arrows: c.arrows('painted'), text: c.text('painted'),"
            " atom_text: c.atomText('painted'), cavity_text: c.cavityText('painted'), legend: c.legend('painted')}; }"
        )

    def still(
        self,
        *,
        transparent: bool = True,
        crop: bool = False,
        margin: float = 8,
        density: float | None = None,
        axes: bool | str = True,
        fill: bool = False,
    ) -> bytes:
        """One picture as PNG bytes, drawn at ``density`` device pixels per CSS pixel (default the page's own).

        ``axes`` True keeps the axis display as the scene sets it, False leaves it out, and ``"only"`` returns the
        display alone, cut to its own square, without drawing the scene.
        ``fill=True`` fits the painted structure inside the fixed ``size`` box with ``margin`` CSS pixels of air.
        """
        part = {True: "all", False: "scene", "only": "axes"}.get(axes)
        if part is None:
            raise ValueError(f"axes is True, False or 'only'; not {axes!r}")
        if fill and (crop or part == "axes"):
            raise ValueError("fill=True needs a fixed, uncropped scene picture")
        options = {"scale": 1, "transparent": bool(transparent), "crop": bool(crop), "margin": float(margin), "part": part,
                   "fill": bool(fill)}
        if density is not None:
            if not 0 < density < 100:
                raise ValueError("density must be greater than zero and less than 100")
            options["density"] = float(density)
        uri = self._tab.evaluate("async (options) => await window.cavitas.capture(options)", options)
        if not uri:
            raise RuntimeError("the page drew nothing: no axis display is shown" if part == "axes" else "the page drew nothing")
        png = base64.b64decode(uri.split(",", 1)[-1])
        if density is not None and not crop and part != "axes":
            expected = tuple(round(side * density) for side in self._size)
            actual = struct.unpack(">II", png[16:24])
            if actual != expected:
                raise RuntimeError(f"still requested {expected[0]} x {expected[1]} pixels but received {actual[0]} x {actual[1]}")
        return png


def warm() -> None:
    """Start the browser this thread draws with, so the first :func:`stills` page need not wait for it.

    A script that has other work before its first page (finding cavities, reading a band) calls this first and does
    that work on another thread meanwhile: the browser's start, about 0.4 s, is then not on the picture's path.
    """
    from .movie import _browser

    _browser()


@contextmanager
def stills(
    target: Any,
    *,
    size: tuple[int, int] = (1200, 1200),
    scale: float = 1,
    frame: int | None = None,
    **options: Any,
) -> Iterator[Stills]:
    """One page of ``target`` (a :class:`cavitas.View`, or anything it takes with its keywords), open for stills.

    ``size`` is the canvas in CSS pixels; ``scale`` the page's own density; ``frame`` the frame of a sequence to
    stand on. The page is settled before it is handed over. See the module for an example.
    """
    from .capture_check import _built
    from .movie import _driven, _page_with_marks

    width, height = (int(side) for side in size)
    keywords = {key: options.pop(key) for key in ("antialias",) if key in options}
    marks = {key: options.pop(key) for key in MARKS if key in options}
    if hasattr(target, "page_html"):
        if options:
            raise TypeError(f"{', '.join(sorted(options))} cannot change a built View; build it with them")
        viewer = target
    else:
        viewer = _built(target, {"width": width, "height": height, **options})
    with tempfile.TemporaryDirectory(prefix="cavitas-stills-") as scratch:
        page = Path(scratch) / "scene.html"
        page.write_text(_page_with_marks(viewer, **marks, **keywords), encoding="utf-8")
        with _driven(page, width=width, height=height, scale=scale, frames=[]) as (tab, _):
            if frame is not None:
                _landed(tab, viewer, frame)
            yield Stills(tab, viewer, (width, height))


def _landed(tab: Any, viewer: Any, frame: int) -> None:
    """Stand on ``frame``. A sequence's playhead cuts to it. A set kept as one document per member (a band handed
    its cavities) has no playhead to move: its member is opened instead, and loads and slides in over many draws,
    so the page is waited on until it stops changing; a still taken two draws in showed the frame it left."""
    from .movie import _settle, _step

    selection = getattr(viewer, "selection", None)
    if selection and not selection.get("packed"):
        tab.evaluate("(index) => window.cavitas.setMember(index)", int(frame))
        _settle(tab, 0)
    else:
        _step(tab, frame)
