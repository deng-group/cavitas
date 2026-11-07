"""One distribution plate: a density per series, over the same series as strips.

Three plates are drawn this way -- the cavity sizes, the clearances and the
orientations -- and they differ only in which quantities they carry and what each
axis is called. So the drawing is here once: a curve says what the shape is and is
hard to read a number off, a strip says where the middle fifty per cent sits and can
be compared across series at a glance, and neither answers the other's question.

Nothing here is logarithmic. Every quantity these plates carry is a distance in
ångströms or an angle in degrees, one of them is signed and two of them are bounded,
so a log axis is not a choice this style offers.

A series with fewer values than :data:`FLOOR` is left off and counted rather than
drawn: a kernel density over a handful of points draws the kernel's own shape.
"""

from __future__ import annotations

import numpy as np

from .. import style
from ..plots import density, quantiles

#: The percentile window that sets a drawn axis where the quantity has no natural
#: bounds, so one extreme value cannot compress every curve into a spike. The
#: density is still estimated from every value, and so are the quantiles.
WINDOW = (0.2, 99.8)
#: Fewer values than this and the series is left off the plate and counted.
FLOOR = 12
#: The columns a quantile table carries.
COLUMNS = ("quantity", "group", "n", *(f"p{q}" for q in quantiles.QUANTILES),
           "mean", "sd")


def keys(name: str, panels, titles: dict, units: dict, height: float) -> dict:
    """The presentation keys every plate drawn this way reads, at their defaults."""
    return {
        "titles": {**{f"{name}.{key}": titles.get(key, "") for key in panels},
                   f"{name}.strips": "p5 to p95, p25 to p75, median"},
        "units": {**{f"{name}.{key}": units.get(key, "") for key in panels},
                  f"{name}.density": "density"},
        "sizes": {name: height},
        "points": {f"{name}.curve": density.WIDTH,
                   f"{name}.whisker": quantiles.WHISKER,
                   f"{name}.box": quantiles.BOX, f"{name}.dot": quantiles.DOT},
    }


def series(values, group, names, shades, floor: int = FLOOR) -> list:
    """``(name, values, colour)`` for every series with enough values to draw."""
    out = []
    for name in names:
        kept = values[group == name] if group is not None else values
        if kept.size >= floor:
            out.append((name, kept, shades.get(name, style.INK)))
    return out


def omissions(values, group, names, quantity: str, floor: int = FLOOR) -> list:
    """The curves left off this quantity's panel, each with the reason it was.

    Two reasons, and they are different facts about the data: too few values for a
    kernel density to be anything but the kernel's own shape, or no spread at all, in
    which case there is no density to take. Either way the strip is still drawn --
    what is left off is the curve -- and the count goes into the document.
    """
    out = []
    for name in names:
        kept = values[group == name] if group is not None else values
        if kept.size < floor:
            out.append({"quantity": quantity, "group": str(name),
                        "n": int(kept.size), "why": "too few values"})
        elif not density.estimable(kept):
            out.append({"quantity": quantity, "group": str(name),
                        "n": int(kept.size), "why": "one value, so no spread"})
    return out


def table(values, group, quantity: str, names) -> list:
    """Every series' quantiles for one quantity, the pooled row first."""
    out = []
    wanted = [("all", np.ones(values.shape, bool))]
    if group is not None:
        wanted += [(name, group == name) for name in names]
    for name, keep in wanted:
        if not keep.any():
            continue
        kept = values[keep]
        out.append({"quantity": quantity, "group": str(name), "n": int(kept.size),
                    **{key: round(value, 6)
                       for key, value in quantiles.of(kept).items()},
                    "mean": round(float(kept.mean()), 6),
                    "sd": round(float(kept.std()), 6)})
    return out


def grid(rows, limits):
    """The grid one panel's curves share: its natural bounds, or a percentile window.

    A bounded quantity is drawn between its bounds, because an axis that runs past
    an angle of ninety degrees invites a reader to believe the estimator's tail.
    """
    if limits:
        return np.linspace(limits[0], limits[1], density.RESOLUTION)
    return density.grid(np.concatenate([values for _, values, _ in rows]), WINDOW)


def plate(look, name: str, columns, weights, guides=None):
    """The composite, or one column of it. ``columns`` is ``(key, rows, limits)``.

    ``guides`` maps a column key to the one value on its axis this package defines
    -- zero margin is where a pose starts to collide -- drawn as furniture and never
    as a finding.
    """
    guides = guides or {}
    count = len(columns)
    fig, axes = style.figure(count, look.height(name), rows=2,
                             height_ratios=(2.1, 1), sharex="col")
    drawn: list = []
    for column, (key, rows, limits) in enumerate(columns):
        if not rows:
            continue
        drawn = rows
        cells = grid(rows, limits)
        density.draw(axes[0][column],
                     [(values, colour, "solid") for _, values, colour in rows
                      if density.estimable(values)],
                     cells, look.points(f"{name}.curve"))
        axes[0][column].set_ylabel(look.unit(f"{name}.density"),
                                   fontsize=style.AXIS_LABEL)
        style.title(axes[0][column], look.title(f"{name}.{key}"))
        if key in guides:
            style.guide(axes[0][column], guides[key], look.title(f"{name}.guide"))

        quantiles.draw(axes[1][column], rows,
                       look.label if column == 0 else lambda _: "",
                       look.points(f"{name}.whisker"), look.points(f"{name}.box"),
                       look.points(f"{name}.dot"))
        axes[1][column].set_xlabel(look.unit(f"{name}.{key}"),
                                   fontsize=style.AXIS_LABEL)
        axes[1][column].set_xlim(cells[0], cells[-1])
        if key in guides:
            style.guide(axes[1][column], guides[key])
        if column == 0:
            axes[1][column].set_title(look.title(f"{name}.strips"),
                                      fontsize=style.AXIS_LABEL, fontweight="bold",
                                      loc="left", pad=4)
    entries = ([(look.label(series_name), colour, "solid")
                for series_name, _, colour in drawn]
               if look.shows("legend") and len(drawn) > 1 else [])
    style.footer(fig, entries, "lines",
                 look.encoding(weights, {name for name, _, _ in drawn}))
    fig.subplots_adjust(left=style.fraction(fig, 19.0), right=0.985, top=0.945,
                        bottom=style.bottom(fig, 0.185,
                                            [text for text, _, _ in entries]),
                        wspace=style.gutter(fig, 17.8, count), hspace=0.28)
    style.fit(fig)
    return fig
