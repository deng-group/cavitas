"""Writing a sequence to a file, which is not what playing it is.

Playback is a control: frames on screen at a rate somebody can change while
watching. Writing an MP4 or a GIF shares nothing with it but the frame list --
different quality trade, different timing, different failure modes -- and
nothing in playback writes a file. These are the separate verbs, and they are
off every default path.

Two of them, because a movie and a figure want different pictures of the same
frame. :func:`save_movie` grabs the canvas as a recorder would film it: opaque,
the whole window, the gizmo where it stands. :func:`save_frames` asks the page
for the picture its Export tab writes: the scene's own alpha, trimmed to the
scene, no orientation triad -- a still that goes onto a slide or a page whose
background is not this tool's to choose.

It drives the same page a browser would draw and grabs the canvas frame by
frame. Headless Chromium renders WebGL through SwiftShader, so it is slower
than a real card and its pixels are not bit-identical to one: exactly the right
trade for an export, where determinism per frame matters and interactive speed
does not.

``playwright`` is what drives it, and it ships its own Chromium. It is not a
dependency of cavitas: absent, this refuses by name and gives the command that
fixes it.

A **GIF needs nothing else** -- Pillow assembles it -- which is why it is the
format to reach for. An MP4 or a WebM needs a real ffmpeg on the path;
playwright ships one, and it cannot do this job, so it is not used. See
:data:`CODECS`.
"""

from __future__ import annotations

import shutil
import tempfile
import warnings
from pathlib import Path
from typing import Any, Iterable, Mapping

from .movie_files import CODECS, FORMATS, _trimmer, _write_gif, _write_video  # noqa: F401 - re-exported for the split module's API
from .page_driver import OPENING_WAIT_MS, _browser, _close_all, _driven, _settle, _step, _still  # noqa: F401 - re-exported for the split module's API

#: What a frame is called inside the working directory, before assembly.
FRAME_NAME = "frame-{index:05d}.png"


def save_movie(
    target: Any,
    path: str | Path,
    *,
    fps: float = 12.0,
    size: Any = None,
    scale: int = 2,
    frames: Iterable[int] | None = None,
    **options: Any,
) -> Path:
    """Write a sequence of frames to a file, and return where it landed.

    ``target`` is whatever :class:`cavitas.View` takes, or a viewer it
    already built. ``path``'s suffix decides the format, and they differ in what
    they need: ``.gif`` needs nothing but Pillow, ``.mp4`` and ``.webm`` need an
    ffmpeg on the path -- playwright's own cannot read PNG frames -- and a path
    with **no suffix** is a directory of numbered PNGs, which is the route out
    when neither of those will do.

    ``frames`` names which frames to write, for a still or a subrange; the
    default is all of them, in order. Each frame is the picture a still is --
    the scene, its title and its axis display, never a button -- taken opaque.
    """
    from .figure import canvas, picture_scale

    width, height, scale, _across = canvas(options, size, None, scale)
    if isinstance(options.get("length_scale"), str) and not options["length_scale"].strip().endswith("px"):
        raise ValueError(f"length_scale={options['length_scale']!r} is a printed length, and a movie is pixels: give canvas pixels such as 40")
    length = picture_scale(options, None, scale)
    destination = Path(path)
    suffix = destination.suffix.lower()
    kind = "frames" if not suffix else FORMATS.get(suffix)
    if kind is None:
        raise ValueError(
            f"cavitas writes {', '.join(sorted(FORMATS))}, or a directory of numbered frames when "
            f"the path has no suffix. It does not write {suffix}"
        )
    viewer = target if hasattr(target, "page_html") else _viewer(target, fps=fps, **options)

    with tempfile.TemporaryDirectory(prefix="cavitas-movie-") as scratch:
        work = Path(scratch)
        page = work / "scene.html"
        page.write_text(_page_with_marks(viewer, length_scale=length), encoding="utf-8")
        written = _capture(page, work, width=width, height=height, scale=scale, frames=frames)
        if not written:
            raise ValueError("this scene carries no frames to write; pass a sequence, not one structure")
        if kind == "frames":
            destination.mkdir(parents=True, exist_ok=True)
            return Path(shutil.copytree(work / "frames", destination, dirs_exist_ok=True))
        destination.parent.mkdir(parents=True, exist_ok=True)
        if kind == "pillow":
            _write_gif(written, destination, fps=fps)
        else:
            _write_video(work / "frames", destination, fps=fps)
    return destination


def save_frames(
    target: Any,
    directory: str | Path,
    *,
    size: Any = None,
    dpi: float | None = None,
    scale: int = 2,
    frames: Iterable[int] | None = None,
    transparent: bool | None = None,
    crop: bool = True,
    name: str = FRAME_NAME,
    **options: Any,
) -> list[Path]:
    """Write each frame as a still figure, and return the files, in order.

    This is the picture the panel's Export tab writes, taken once per frame:
    the scene's own alpha rather than whatever the page was standing on, and no
    axis display unless ``axes=`` asks for one, because a figure goes into a
    document whose background and whose corner belong to somebody else. Every
    other viewer setting is the caller's as usual, and ``size``, ``dpi``, ``length_scale``,
    ``margin``, ``axes``, ``light`` and ``theme`` are the figure keywords every
    picture call shares; see :mod:`cavitas.studio.figure`.

    :func:`save_movie` to a suffixless path also leaves numbered PNGs behind,
    and they are deliberately a different picture -- opaque and uncropped.
    Reach for that one to assemble a video by hand, and this
    one to put a frame in a document.

    **The trim is one box for the sequence, not one box per frame.** Frames each
    trimmed to their own silhouette no longer line up, and a band of them laid
    out side by side would shift under the eye wherever a guest moved near an
    edge. So the box is the union of what every written frame draws, and every
    frame is cut to it. ``crop=False`` keeps the window's own margin instead.

    ``name`` is the file name, given ``index`` -- the position in what is
    written -- and ``frame``, the frame it came from.
    """
    destination = Path(directory)
    if destination.suffix:
        raise ValueError(
            f"save_frames writes a directory of stills, so {destination.name} cannot name it. "
            "Give a directory, or use save_movie for a single file"
        )
    from .figure import canvas, finish, margin_of, picture_scale, scaled_canvas, stamp_dpi, transparent_for

    trim = _trimmer() if crop else None
    width, height, scale, across = canvas(options, size, dpi, scale)
    length = picture_scale(options, dpi, scale)
    margin = margin_of(options)
    transparent = transparent_for(options, transparent)
    options.setdefault("axes", False)
    keywords = {key: options.pop(key, None) for key in PAGE_KEYWORDS}
    frames = None if frames is None else list(frames)
    if options.get("trail") is not None and frames is not None and len(frames) == 1:  # the frame written is the shown one
        from .trail import trail_spec

        options["trail"] = {**trail_spec(options["trail"]), "frame": frames[0]}
    viewer = target if hasattr(target, "page_html") else _viewer(target, fps=12.0, **options)
    drawn_at = length if length is not None else (getattr(viewer, "document", {}).get("camera") or {}).get("scale")
    if drawn_at is not None and crop and size is None:
        width, height = scaled_canvas(viewer.document, drawn_at)
    page_html = _page_with_marks(viewer, **keywords, length_scale=length)
    document = getattr(viewer, "document", {})
    marking = any(keywords[key] is not None for key in ("arrows", "text", "atom_text", "cavity_text", "legend")) or any(
        document.get(key) for key in ("arrows", "text", "atomText", "cavityText", "legend")
    ) or any("text" in shape for shape in document.get("shapes", ()))
    room = _legend_room(keywords["arrow_legend"], document) if crop else 0.0

    destination.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="cavitas-frames-") as scratch:
        page = Path(scratch) / "scene.html"
        page.write_text(page_html, encoding="utf-8")
        written: list[Path] = []
        with _driven(page, width=width, height=height, scale=scale, frames=frames) as (tab, wanted):
            if not wanted:
                raise ValueError("this scene carries no frames to write; pass a sequence, not one structure")
            for order, index in enumerate(wanted):
                _step(tab, index)
                shot = destination / name.format(index=order, frame=index)
                still = _still(tab, transparent=transparent, room=room)
                if marking:
                    _refuse_unfit_legend(tab)
                shot.write_bytes(still)
                written.append(shot)
                if marking:
                    _warn_left_out(tab, shot.name)
                if order == 0:
                    _warn_outline_fragments(tab)
    if trim is not None:
        kept = trim(written, transparent=transparent, padding=round(margin * scale))
        if drawn_at is not None and kept is not None and _touches_edge(*kept):
            warnings.warn(
                f"at length_scale the structure reaches the edge of the {width} x {height} canvas, so the stills cut it "
                "off; give a larger size=", stacklevel=2)
    if length is not None:
        stamp_dpi(written, dpi)
        return written
    finish(written, across=across, dpi=dpi)
    return written


def _touches_edge(box: tuple[int, int, int, int], size: tuple[int, int]) -> bool:
    """Whether what the stills drew, ``box`` within pictures of ``size``, runs to a side of the canvas."""
    return box[0] <= 0 or box[1] <= 0 or box[2] >= size[0] or box[3] >= size[1]


def save_axes(
    target: Any,
    path: str | Path,
    *,
    size: Any = None,
    dpi: float | None = None,
    scale: int = 2,
    **options: Any,
) -> Path:
    """Write the axis display alone, as one transparent PNG, and return where it landed.

    The triad is the one :func:`save_frames` draws in a still of ``target`` with the same keywords -- camera,
    ``axes`` (labels, size, ink), ``theme`` -- pixel for pixel at the capture density, but nothing of the scene is
    drawn. It is cut to its painted pixels plus ``margin``, so one key can stand beside several figures whose own
    stills leave the display out.

    ``target`` is what :func:`save_frames` takes, or a bare cell: a 3x3 matrix, an ``ase.cell.Cell`` or a
    pymatgen ``Lattice``. A ``size`` in millimetres puts the key at the print scale of the figure ``save_frames``
    writes of the same ``target`` with the same keywords and no axis display: that figure is drawn (not written),
    trimmed as ``save_frames`` trims it, and the key is resampled by the same factor and given the same ``dpi``.
    """
    from .figure import canvas, margin_of, picture_scale, transparent_for
    from .still_page import Stills

    destination = Path(path)
    if destination.suffix.lower() != ".png":
        raise ValueError(f"save_axes writes one PNG, so its path ends in .png; not {destination.name}")
    if options.get("axes", True) is False:
        raise ValueError("save_axes draws the axis display, so axes=False leaves it nothing; give axes=True or a dict")
    options["axes"] = options.get("axes", True)
    cell = _bare_cell(target)
    width, height, scale, across = canvas(options, size, dpi, scale)
    length = picture_scale(options, dpi, scale)
    if cell is not None and across is not None:
        raise ValueError(
            f"size={size!r} fixes the key against the printed width of a figure, and a bare cell draws none; "
            "pass the structure the figure draws, or a size in pixels"
        )
    padding = round(margin_of(options) * scale)
    transparent = transparent_for(options, None)
    keywords = {key: options.pop(key, None) for key in PAGE_KEYWORDS}
    single = cell if cell is not None else target if type(target).__name__ in ("Structure", "Atoms") else None
    with warnings.catch_warnings():
        if cell is not None:  # the placeholder site is bonded to nothing, and is never drawn
            warnings.simplefilter("ignore")
        viewer = target if hasattr(target, "page_html") else _viewer([single] if single is not None else target, fps=12.0, **options)
    room = _legend_room(keywords["arrow_legend"], getattr(viewer, "document", {}))

    with tempfile.TemporaryDirectory(prefix="cavitas-axes-") as scratch:
        page = Path(scratch) / "scene.html"
        page.write_text(_page_with_marks(viewer, **keywords, length_scale=length), encoding="utf-8")
        with _driven(page, width=width, height=height, scale=scale, frames=None) as (tab, wanted):
            if wanted:
                _step(tab, wanted[0])
            triad = _decoded(Stills(tab, viewer, (width, height)).still(axes="only"))
            scene = _decoded(_still(tab, transparent=transparent, room=room, part="scene")) if across else None

    key = _trimmed(triad, transparent=True, padding=padding)
    if key is None:
        raise RuntimeError("the axis display painted nothing")
    destination.parent.mkdir(parents=True, exist_ok=True)
    if across is None:
        key.save(destination, **({"dpi": (dpi, dpi)} if length is not None and dpi is not None else {}))
        return destination
    figure = _trimmed(scene, transparent=transparent, padding=padding)
    if figure is None:
        raise RuntimeError(f"the figure that fixes the key's print scale drew nothing, so size={size!r} has no width to match")
    from PIL import Image

    factor = across / figure.width
    key = key.resize((max(1, round(key.width * factor)), max(1, round(key.height * factor))), Image.LANCZOS)
    key.save(destination, dpi=(dpi, dpi))
    return destination


def _bare_cell(target: Any) -> Any:
    """A one-site placeholder for a cell handed alone (matrix, ``ase.cell.Cell``, ``Lattice``); ``None`` for anything else.

    Its site is never drawn: the axis display reads only the cell and the camera.
    """
    import numpy as np
    from pymatgen.core import Lattice, Structure

    if type(target).__name__ == "Cell":
        target = np.asarray(target)
    if isinstance(target, Lattice):
        return Structure(target, ["H"], [[0, 0, 0]])
    if isinstance(target, (list, tuple, np.ndarray)) and np.shape(target) == (3, 3) and np.asarray(target).dtype.kind in "if":
        return Structure(Lattice(np.asarray(target, dtype=float)), ["H"], [[0, 0, 0]])
    return None


def _decoded(png: bytes) -> Any:
    import io

    from PIL import Image

    return Image.open(io.BytesIO(png)).convert("RGBA")


def _trimmed(picture: Any, *, transparent: bool, padding: int) -> Any:
    """``picture`` cut to what it paints plus ``padding`` pixels, as :func:`save_frames` trims a still; ``None`` if blank."""
    from PIL import Image, ImageChops

    drawn = picture if transparent else ImageChops.difference(picture, Image.new("RGBA", picture.size, picture.getpixel((0, 0))))
    box = drawn.getbbox()
    if box is None:
        return None
    return picture.crop((max(0, box[0] - padding), max(0, box[1] - padding),
                         min(picture.width, box[2] + padding), min(picture.height, box[3] + padding)))


#: Keywords a picture call lays over the page of a scene already built.
PAGE_KEYWORDS = ("arrows", "arrow_legend", "text", "atom_text", "cavity_text", "legend", "antialias")

#: Settings every page a picture is taken from opens with: no panel, no controls, steps cut. Its opening framing is
#: then the picture's own, so the driver waits for ``window.cavitas.ready()`` rather than for a panel to leave, the
#: scene to be framed again and the picture to stop changing.
BARE = {"panelOpen": False, "showPanelToggle": False, "showChrome": False, "transition": "cut"}


def _page_with_marks(
    viewer: Any,
    *,
    arrows: Any = None,
    arrow_legend: Any = None,
    text: Any = None,
    atom_text: Any = None,
    cavity_text: Any = None,
    legend: Any = None,
    antialias: bool | None = None,
    length_scale: float | None = None,
) -> str:
    """The viewer's page, carrying ``arrows``, ``arrow_legend``, ``text``, ``atom_text``, ``cavity_text``, ``legend`` and ``antialias`` when the picture call names them.

    ``length_scale``, in CSS pixels to the ångström, opens the camera at that scale in place of the view's zoom, so a
    built View is drawn at the picture call's scale too.
    """
    marks = {"arrows": arrows, "arrow_legend": arrow_legend, "text": text, "atom_text": atom_text,
             "cavity_text": cavity_text, "legend": legend}
    from .still_page import mark_fields
    from .web import scene_page

    document = dict(viewer.document)
    document["style"] = {**document.get("style", {}), **BARE}
    if legend is not None:
        document.pop("legend", None)
    if arrow_legend is not None:
        document.pop("arrowLegend", None)
    document.update({key: value for key, value in mark_fields(document, **marks).items() if value is not None})
    if antialias is not None:
        if not isinstance(antialias, bool):
            raise ValueError(f"antialias= is True or False; not {antialias!r}")
        document.pop("antialias", None)
        if not antialias:
            document["antialias"] = False
    if length_scale is not None:
        camera = {key: value for key, value in (document.get("camera") or {}).items() if key != "zoom"}
        document["camera"] = {**camera, "scale": float(length_scale)}
    return scene_page(document, selection=getattr(viewer, "selection", None))


def _legend_room(given: Any, document: Mapping[str, Any]) -> float:
    """CSS pixels an uncropped still needs either side to hold an outside legend, before the trim takes it back."""
    from .arrows import arrow_legend

    legend = arrow_legend(given) if given is not None else document.get("arrowLegend")
    if not legend or legend["place"] != "outside":
        return 0.0
    longest = max(len(words) for words in legend["labels"].values())
    return (0.7 * longest + 6) * legend["size"] + legend["gap"] + 60


def _refuse_unfit_legend(tab: Any) -> None:
    """Refuse a ``legend`` with ``layout='auto'`` that no arrangement fits in its ``fit`` box, naming the least it needs."""
    fit = (tab.evaluate("window.cavitas.legend ? window.cavitas.legend('painted') : null") or {}).get("fit")
    if fit and not fit["fits"]:
        (box_width, box_height), (width, height) = fit["box"], fit["size"]
        raise ValueError(
            f"legend layout='auto' found no arrangement that fits fit=({box_width:g}, {box_height:g}) at the size asked; "
            f"the nearest needs {width:.0f} x {height:.0f} CSS pixels ({fit['layout']}, entries as {fit['entries']}s). "
            "Give a larger fit, a smaller size, or fewer entries"
        )


def _warn_left_out(tab: Any, name: str) -> None:
    """Warn of every arrow, label, atom text and cavity text the still just written left out, and every label it could not set clear."""
    left = tab.evaluate(
        "() => ({arrows: window.cavitas.arrows ? window.cavitas.arrows('painted').omitted : [],"
        " labels: window.cavitas.text ? window.cavitas.text('painted') : {labels: [], omitted: []},"
        " atomText: window.cavitas.atomText ? window.cavitas.atomText('painted').omitted : [],"
        " cavityText: window.cavitas.cavityText ? window.cavitas.cavityText('painted') : {texts: [], omitted: []},"
        " legend: window.cavitas.legend ? window.cavitas.legend('painted') : null})"
    )
    for left_out in (left["legend"] or {}).get("omitted", []):
        warnings.warn(f"{name}: the legend leaves out {left_out['kind']}: {left_out['reason']}", stacklevel=3)
    for left_out in left["arrows"]:
        site = f"site {left_out['site']}: " if left_out["site"] >= 0 else ""
        warnings.warn(f"{name}: no arrow for {site}{left_out['reason']}", stacklevel=3)
    for left_out in left["labels"]["omitted"]:
        warnings.warn(f"{name}: no label {left_out['text']!r}: {left_out['reason']}", stacklevel=3)
    for left_out in left["atomText"]:
        warnings.warn(f"{name}: no text on site {left_out['site']}: {left_out['reason']}", stacklevel=3)
    for left_out in left["cavityText"]["omitted"]:
        warnings.warn(f"{name}: no text on cavity {left_out['label']}: {left_out['reason']}", stacklevel=3)
    for crowded in (text for text in left["cavityText"]["texts"] if text.get("crowded")):
        warnings.warn(
            f"{name}: text {crowded['text']!r} on cavity {crowded['label']} found no clear place and stands over an "
            "arrow, a label or the canvas edge; give a smaller size, a larger picture, or turn the camera",
            stacklevel=3,
        )
    for crowded in (label for label in left["labels"]["labels"] if label["crowded"]):
        warnings.warn(
            f"{name}: label {crowded['text']!r} found no clear place and stands over an arrow, another label or the "
            "canvas edge; give it at=[right, up], a smaller size, or a larger picture",
            stacklevel=3,
        )


def _warn_outline_fragments(tab: Any) -> None:
    for piece in tab.evaluate("window.cavitas.outlineFragments ? window.cavitas.outlineFragments() : []"):
        warnings.warn(
            f"part {piece['part']!r}: no whole copy of the molecule of sites {piece['sites']} is drawn, so "
            "edge_copies='one' outlines every piece of it; turn on periodic context with complete_bonds_across_faces, "
            "or move the lattice window so the molecule is whole",
            stacklevel=3,
        )


def _viewer(target: Any, *, fps: float, **options: Any) -> Any:
    from .trajectory import Trajectory, _build_trajectory, trajectory_frames
    from .volume_layer import with_volume

    volume = with_volume(options)
    trail = options.pop("trail", None)
    if trail is not None:  # copies of the moving molecule after every frame's atoms, as View does (spec/figure/trail.md)
        from .trail import with_trail

        target, parts, options, cavities, trail = with_trail(target, trail, options.pop("parts", None), options,
                                                             options.pop("cavities", None))
        options["parts"] = parts
        if cavities is not None:
            options["cavities"] = cavities
    # A Trajectory is an array of coordinates, not a sequence of structures; View unpacks it the same way.
    viewer = _build_trajectory(trajectory_frames(target) if isinstance(target, Trajectory) else target, fps=fps, **options)
    if trail is not None:
        viewer.document["trail"] = trail
    if volume is not None:  # a probability density over the cell (spec/rendering/volume-data.md)
        viewer.document["volume"] = volume
    return viewer


def _capture(
    page: Path,
    work: Path,
    *,
    width: int,
    height: int,
    scale: int,
    frames: Iterable[int] | None,
) -> list[Path]:
    """One opaque picture per frame, composed by the page as a still is."""
    directory = work / "frames"
    directory.mkdir(parents=True, exist_ok=True)
    written: list[Path] = []
    with _driven(page, width=width, height=height, scale=scale, frames=frames) as (tab, wanted):
        for order, index in enumerate(wanted):
            _step(tab, index)
            shot = directory / FRAME_NAME.format(index=order)
            shot.write_bytes(_still(tab, transparent=False))
            written.append(shot)
    return written


