"""A sequence drawn as one picture: the atoms that moved, stacked in place.

Playback answers "what happens"; a trace answers "what moved", and it answers
it on paper. The band is collapsed onto its own reference frame: every atom
drawn once, and the ones that travelled drawn again at each later frame, fading
and shrinking backwards in time so the final state reads solid and the earlier
ones read as where it came from.

Three rulings live here, because each is a choice and none is visible in the
data.

**An atom is judged on its own, never as part of a molecule.** The framework
deforming around a hopping guest is usually the point of the picture, so a
single oxygen that moves half an angstrom has to be able to appear without its
neighbours. Widening the selection to whole bonded units would draw the cage.

**A layer recedes by fog alone.** It is not faded and it is not shrunk: it is
drawn solid, at the size the scene draws that element, in the colour something
that far away would be. Two translucent molecules crossing read as neither,
while two opaque ones at different distances read as two; and an atom drawn
smaller is no longer the atom the rest of the figure is about. The fog is keyed
to the layer rather than to the camera, which is the one thing here that no
other tool does. Both other levers are available and neither is the default --
see :data:`FULL_RECESSION`.

**Where the sequence starts is a layer like any other.** The moving atoms at the
reference frame used to be drawn as part of the solid structure, which said that
the first position was the real one and the rest were annotations. They are the
same claim, so they are drawn the same way: the structure holds the atoms that
stayed put, and every position of the ones that moved -- the first included --
is a layer on top of it.

**One cell, and the moving body brought into it.** A sequence is unwrapped
along itself, so a guest that leaves through a face keeps going rather than
reappearing at the opposite one -- which is what makes the motion continuous and
what used to leave the last layers standing beside a framework drawn only once.
Repeating the lattice to meet them answers it with a second cell, and a second
cell is a second structure as far as a reader is concerned. Instead the body is
carried whole to the lattice image it spends most of the sequence in, so one
cell is drawn and the motion happens inside it. Only a body with no bond into
the framework is ever carried, because carrying a bonded one would stretch its
sticks a lattice vector. The periodic context stays on for what it is for:
completing the atoms and bonds a cell face cuts.

**The number of layers is a decision, not the number of frames.** A
thirty-one image band has thirty-one frames and perhaps five useful layers, and
which five is a question of where the motion is rather than where the indices
are. See :func:`choose_layers`.

``report/10-motion-in-one-still.md`` is where each of those was argued, with the
prior art and with what could not be verified.
"""

from __future__ import annotations

import tempfile
from collections.abc import Mapping
from pathlib import Path
from typing import Any, Iterable, Sequence

import numpy as np

from ..topology import Bond
from .document import build_scene_document
from .trace_moving import MIN_TRAVEL, TRAVEL_SHARE, choose_layers, choose_threshold, moving_sites, travelled  # noqa: F401 - re-exported for the split module's API
from .trace_stack import FULL_RECESSION, MERGED_GROUP, _flattened, _reconstruct  # noqa: F401 - re-exported for the split module's API
from .trajectory import FrameSet, build_trajectory


#: How many ghost layers are drawn when the caller does not say. Four ghosts and
#: the frame behind them is five images, which is where three unrelated
#: traditions independently stop: onion skinning shows two or three drawings a
#: side, an overlaid line chart is held to five or six series, and a
#: chronophotographic plate smears once the poses crowd. None of them is a
#: perceptual law and none is quoted here as one -- it is a craft number, which
#: is why it is a parameter.
DEFAULT_LAYERS = 4

#: How many separate silhouettes the renderer can cut at once. One stencil byte,
#: the guests holding the first bit; see ``web/src/viewer/gl/scene.ts``.
MAX_SILHOUETTES = 7


#: How a layer is traced, and nothing is the default. An outline is ink the
#: structure did not ask for: at four layers the movers that barely move sit
#: almost on top of their own base atom, so one silhouette per layer
#: (``frame``) draws a nest of concentric rings on each of them -- the picture
#: the scene contour is held back to avoid -- and one around the whole stack
#: (``merged``) draws a shape that belongs to no frame. Both are there for a
#: crowded figure that needs the stack separated from its background.
OUTLINES = ("none", "merged", "frame")

#: How far the earliest layer recedes when the caller says nothing. Short of
#: full: fog fades a layer towards the background, and a band measured at full
#: recession put its first layer so close to the page that it was a question
#: whether anything had been drawn there at all.
DEFAULT_GHOST = 0.6


def trace_document(
    target: Any,
    *,
    threshold: float | None = None,
    most: int | None = None,
    movers: Sequence[int] | None = None,
    layers: int = DEFAULT_LAYERS,
    keep: Iterable[int] = (),
    ghost: float | Mapping[str, Any] = DEFAULT_GHOST,
    outline: str = "none",
    start: bool = True,
    home: bool | Sequence[int] = True,
    bonding: Any | None = None,
    bonds: Iterable[Bond] | None = None,
    **options: Any,
) -> dict[str, Any]:
    """The whole band flattened into one scene document, ghosts and all.

    Built in two passes because the first one is the only way to learn where the
    scene actually draws the reference frame: molecule reassembly moves atoms by
    a lattice vector from where the file stored them, and a ghost laid against
    the stored coordinates would stand a cell away from the atom it belongs to.
    :meth:`FrameSet.rebased` is the same correction playback makes, for the same
    reason.
    """
    if outline not in OUTLINES:
        raise ValueError(f"outline= is one of {', '.join(OUTLINES)}, not {outline!r}")
    if options.get("arrows"):
        raise ValueError(
            "a trace is one still with no frame either side to take a tangent from; "
            "draw arrows on a frame with save_frames(..., frames=[k], arrows=...)"
        )
    if options.get("text") or options.get("atom_text"):
        raise ValueError(
            "a trace renumbers the sites of the layers it draws, so a label's sites would name other atoms; "
            "label a frame with save_frames(..., frames=[k], text=... or atom_text=...)"
        )
    if options.get("cavity_text"):
        raise ValueError("a trace draws no cavity markers to print on; print on a frame with save_frames(..., frames=[k], cavity_text=...)")
    frames = (target if isinstance(target, FrameSet) else build_trajectory(target, bonding=bonding, bonds=bonds, indexed=True)).walked()
    if len(frames) < 2:
        raise ValueError("a trace draws a sequence; one structure has nothing to trace")

    moving, cut = moving_sites(frames, threshold=threshold, most=most, movers=movers)
    shown = choose_layers(frames, moving, layers, keep)
    # The reference frame's movers are a traced layer too, so they count here.
    traced = len(shown) + (1 if start else 0)
    if outline == "frame" and traced > MAX_SILHOUETTES:
        raise ValueError(
            f"outline='frame' cuts one silhouette per layer and the renderer has "
            f"{MAX_SILHOUETTES}; this trace has {traced}. Draw fewer layers, or pass "
            "outline='merged' for one silhouette around the whole stack"
        )

    base = build_scene_document(
        frames.reference,
        cavities=frames.cavities,
        guest_indices=frames.guest_indices,
        bonding=bonding,
        bonds=None if bonds is None else tuple(bonds),
    )
    drawn = np.asarray([site["cartesian"] for site in base["sites"]], dtype=float)
    rebased = frames.rebased(drawn)

    structure, parts, layer_bonds, guests = _flattened(
        rebased,
        moving=moving,
        shown=shown,
        ghost=ghost,
        outline=outline,
        start=start,
        home=home,
        bonding=bonding,
        bonds=bonds,
    )
    from .web import CAMERA_ARGUMENTS, _split_named, _split_style

    style = _split_style(options)
    # A repeated cell is drawn at half strength everywhere else, because there it
    # is context: the same structure again, saying where the edges continue to.
    # Here it is the place the motion arrives in, and a destination faded out is
    # the one thing this picture cannot afford. Same reason the layers are
    # opaque; a caller who wants the fade back says so.
    style.setdefault("periodicOpacity", 1.0)
    style.setdefault("periodicGuestOpacity", 1.0)
    camera = _split_named(options, CAMERA_ARGUMENTS)
    # Whether the caller said anything about a title, which is not the same as
    # whether there is one: a figure asks for "" on purpose, and a caption put
    # back over it would be this function overruling the call.
    titled = "title" in options
    document = build_scene_document(
        structure,
        cavities=frames.cavities,
        guest_indices=guests,
        detect_guests=False,
        parts=parts,
        bonds=layer_bonds,
        # The base is already assembled and every ghost follows it continuously,
        # so a second reassembly has nothing to fix and could only move a layer
        # off the atom it belongs to.
        whole_molecules=False,
        style=style or None,
        camera=camera or None,
        **options,
    )
    _reconstruct(document)
    document["trace"] = (
        f"{len(moving)} of {frames.site_count} atoms move at least {cut:.2f} angstrom; "
        f"layers drawn at frames {', '.join(str(index) for index in shown)} "
        f"of {len(frames) - 1}"
    )
    if not titled:
        document["title"] = document["trace"]
    return document


def save_trace(
    target: Any,
    path: str | Path,
    *,
    threshold: float | None = None,
    most: int | None = None,
    movers: Sequence[int] | None = None,
    layers: int = DEFAULT_LAYERS,
    keep: Iterable[int] = (),
    ghost: float | Mapping[str, Any] = DEFAULT_GHOST,
    outline: str = "none",
    start: bool = True,
    home: bool | Sequence[int] = True,
    size: Any = None,
    dpi: float | None = None,
    scale: int = 2,
    transparent: bool | None = None,
    crop: bool = True,
    **options: Any,
) -> Path:
    """Write the band as one still, and return where it landed.

    ``threshold`` is the travel in angstroms that makes an atom a mover; left
    out, it is read off the gap in the distribution and named in the scene's
    title. ``most`` takes that many largest movers instead, ``movers`` names the
    sites outright, and giving more than one is refused rather than ranked.

    ``ghost`` is how far the earliest layer recedes from the final one, from 0
    to 1, driving opacity, size and fog together. A mapping sets any of those
    three by name and inherits the rest.

    ``outline`` traces nothing (``none``, the default), traces the whole stack as
    one shape (``merged``), or traces each layer (``frame``).

    ``home`` carries a guest that wanders out of the cell back into it, so one
    cell is drawn and the motion happens inside it. ``home=(1, 0, 0)`` says which
    image to carry it from; ``home=False`` leaves it where the sequence put it.

    ``size``, ``dpi``, ``length_scale``, ``margin``, ``axes``, ``light`` and ``theme`` are the
    figure keywords every picture call shares; see :mod:`cavitas.studio.figure`.
    """
    from .figure import canvas, finish, margin_of, picture_scale, scaled_canvas, stamp_dpi, transparent_for
    from .movie import _driven, _page_with_marks, _still

    destination = Path(path)
    if not destination.suffix:
        raise ValueError(f"save_trace writes one image, so {destination.name or path} needs a suffix, e.g. .png")
    width, height, scale, across = canvas(options, size, dpi, scale)
    length = picture_scale(options, dpi, scale)
    margin = margin_of(options)
    transparent = transparent_for(options, transparent)
    options.setdefault("axes", False)
    # A figure's caption belongs to the document it lands in, not burned into
    # the pixels. The decision the caller did not make is said below instead,
    # because a threshold chosen silently is a figure whose meaning nobody set.
    options.setdefault("title", "")

    from .web import View

    document = trace_document(
        target,
        threshold=threshold,
        most=most,
        movers=movers,
        layers=layers,
        keep=keep,
        ghost=ghost,
        outline=outline,
        start=start,
        home=home,
        **options,
    )
    if length is not None and crop and size is None:
        width, height = scaled_canvas(document, length)
    viewer = View._from_document(document, width=width, height=height)
    print(f"{destination.name}: {document['trace']}")

    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="cavitas-trace-") as scratch:
        page = Path(scratch) / "scene.html"
        page.write_text(_page_with_marks(viewer, length_scale=length), encoding="utf-8")
        with _driven(page, width=width, height=height, scale=scale, frames=[]) as (tab, _frames):
            destination.write_bytes(_still(tab, transparent=transparent, crop=crop, margin=margin))
    if length is not None:
        stamp_dpi([destination], dpi)
        return destination
    finish([destination], across=across, dpi=dpi)
    return destination
