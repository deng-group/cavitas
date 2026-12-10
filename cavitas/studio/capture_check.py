"""How long one picture takes, step by step, and how far a faster way of taking it is from the reference.

:func:`check_capture` takes the same frame of a scene once per variant, each on a page of its own, and returns one
row per variant: the seconds each step of the picture pipeline spent, the picture's size, and how far its pixels
are from the first variant's. A variant is a dict of picture keywords laid over the call's own, so any keyword
:func:`cavitas.save_frames` takes can be compared, ``antialias=False`` and ``transparent=False`` being the ones
that buy speed.

The difference is measured on what a reader sees: each picture laid over the scene's own background colour,
then the largest change of any channel at any pixel (``max_difference``, 0-255), its mean over the picture
(``mean_difference``), and the share of pixels changed by more than one level (``changed_share``). Pictures of
different sizes are not compared.
"""

from __future__ import annotations

import io
import tempfile
import time
from pathlib import Path
from typing import Any, Mapping

from .movie import PAGE_KEYWORDS

#: Compared when the call names no variants: the full-quality picture first, then the two faster ones.
VARIANTS: dict[str, dict[str, Any]] = {
    "reference": {},
    "no antialias": {"antialias": False},
    "opaque": {"transparent": False},
}

#: Keywords the page itself takes, so a variant may change them on a scene already built.


def check_capture(
    target: Any,
    *,
    frame: int | None = None,
    variants: Mapping[str, Mapping[str, Any]] | None = None,
    size: Any = None,
    dpi: float | None = None,
    scale: int = 2,
    transparent: bool | None = None,
    **options: Any,
) -> list[dict[str, Any]]:
    """One row per variant: ``variant``, ``document_s``, ``page_s``, ``step_s``, ``still_s``, ``total_s``,
    ``transparent``, ``antialias``, ``width``, ``height``, ``max_difference``, ``mean_difference``, ``changed_share``.

    ``target`` is what :func:`cavitas.save_frames` takes. Given a built :class:`cavitas.View`, a variant may change
    only the page's keywords (``antialias``, ``arrows``, ``arrow_legend``, ``text``, ``atom_text``, ``cavity_text``, ``legend``), ``transparent`` and ``length_scale``; give the structure
    or trajectory to vary anything else. ``frame`` picks the frame of a sequence; the first variant is the reference
    every other one is measured against.
    """
    import numpy as np
    from PIL import Image, ImageChops

    from .figure import canvas, picture_scale, transparent_for
    from .movie import _driven, _page_with_marks, _step, _still

    chosen = dict(VARIANTS if variants is None else variants)
    if not chosen:
        raise ValueError("variants= names no variant; give a dict such as {'reference': {}, 'fast': {'antialias': False}}")
    built = hasattr(target, "page_html")
    rows: list[dict[str, Any]] = []
    reference: Any = None
    for name, overrides in chosen.items():
        if not isinstance(overrides, Mapping):
            raise ValueError(f"variant {name!r} is a dict of picture keywords; not {overrides!r}")
        given = {"axes": False, **options, **overrides}
        printed = given.pop("dpi", dpi)
        width, height, density, _ = canvas(given, given.pop("size", size), printed, given.pop("scale", scale))
        length = picture_scale(given, printed, density)
        clear = transparent_for(given, given.pop("transparent", transparent))
        page_keywords = {key: given.pop(key, None) for key in PAGE_KEYWORDS}
        if built and set(overrides) - {*PAGE_KEYWORDS, "transparent", "size", "dpi", "scale", "length_scale"}:
            unchanged = sorted(set(overrides) - {*PAGE_KEYWORDS, "transparent", "size", "dpi", "scale", "length_scale"})
            raise ValueError(
                f"variant {name!r} changes {', '.join(unchanged)}, which a built View cannot take again; "
                "give check_capture the structure or trajectory instead"
            )

        started = time.perf_counter()
        viewer = target if built else _built(target, given)
        html = _page_with_marks(viewer, **page_keywords, length_scale=length)
        document_s = time.perf_counter() - started
        with tempfile.TemporaryDirectory(prefix="cavitas-check-") as scratch:
            page = Path(scratch) / "scene.html"
            page.write_text(html, encoding="utf-8")
            started = time.perf_counter()
            with _driven(page, width=width, height=height, scale=density, frames=[]) as (tab, _):
                page_s = time.perf_counter() - started
                started = time.perf_counter()
                if frame is not None:
                    _step(tab, frame)
                step_s = time.perf_counter() - started
                started = time.perf_counter()
                png = _still(tab, transparent=clear)
                still_s = time.perf_counter() - started
                ground = tab.evaluate("window.cavitas.settings().background")
        seen = _over(Image.open(io.BytesIO(png)), ground)
        if reference is None:
            reference = seen
        same = reference.size == seen.size
        change = np.asarray(ImageChops.difference(seen, reference)).max(axis=-1) if same else None
        rows.append(
            {
                "variant": name,
                "document_s": round(document_s, 3),
                "page_s": round(page_s, 3),
                "step_s": round(step_s, 3),
                "still_s": round(still_s, 3),
                "total_s": round(document_s + page_s + step_s + still_s, 3),
                "transparent": clear,
                "antialias": page_keywords["antialias"] is not False,
                "width": seen.width,
                "height": seen.height,
                "max_difference": int(change.max()) if same else None,
                "mean_difference": round(float(change.mean()), 4) if same else None,
                "changed_share": round(float((change > 1).mean()), 6) if same else None,
            }
        )
    return rows


def _built(target: Any, options: dict[str, Any]) -> Any:
    """A View of one structure, or the trajectory a sequence makes."""
    from .movie import _viewer
    from .web import View

    single = hasattr(target, "structure") or type(target).__name__ in ("Structure", "Atoms")
    return View(target, **options) if single else _viewer(target, fps=12.0, **options)


def _over(picture: Any, ground: str) -> Any:
    """The picture as a reader sees it: an RGB image, laid over the scene's background colour."""
    from PIL import Image, ImageColor

    rgba = picture.convert("RGBA")
    return Image.alpha_composite(Image.new("RGBA", rgba.size, (*ImageColor.getrgb(ground)[:3], 255)), rgba).convert("RGB")
