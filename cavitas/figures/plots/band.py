"""One line over the spread it came from, as two filled bands.

The companion to a quantile strip, for a quantity read along an axis rather than
per group: the line is the median at each position, and the bands are where the
structures behind it sit. A strip would say the same thing one row at a time and
lose the shape; a line alone would say nothing about how much the structures
disagreed.

**The bands are opaque.** A translucent fill is the usual way to draw one and it is
not available here: the palette's own floor is an opacity of 0.85, because a tint of
a grey stops being a step of the ladder and stops being legible next to one. So the
spread is drawn in two pale steps of the same ladder the data is drawn in -- the
wider band paler than the narrower one -- and lightness carries the nesting exactly
as it carries everything else.

A single series has no spread. Both bands collapse onto the line, nothing is drawn
behind it, and the plate is still the plate: no empty mark, no legend entry for a
band that is not there.
"""

from __future__ import annotations

import numpy as np

from .. import style
from ..presentation import INK, RAMP

WIDTH = 1.6
#: The marker on each position the line was actually evaluated at, in points. A line
#: between scanned values invites a reader to believe the values between them.
MARKER = 3.4
#: The two pale steps of the ladder the bands take, wider first.
FILLS = (RAMP[4], RAMP[3])


def draw(ax, positions, middle, inner=None, outer=None, colour: str = INK,
         fills=FILLS, width: float = WIDTH, marker: float = MARKER) -> None:
    """The median line at ``positions``, over its ``inner`` and ``outer`` spreads.

    ``inner`` and ``outer`` are ``(low, high)`` pairs the same length as
    ``positions``, drawn as the narrower and wider band; either may be left out, and
    a band whose low and high are equal everywhere is not drawn at all.
    """
    x = np.asarray(positions, dtype=float)
    for band, fill in zip((outer, inner), fills):
        if band is None:
            continue
        low, high = (np.asarray(value, dtype=float) for value in band)
        if np.allclose(low, high):
            continue
        ax.fill_between(x, low, high, color=fill, linewidth=0.0, zorder=2)
    ax.plot(x, np.asarray(middle, dtype=float), color=colour, linewidth=width,
            marker="o", markersize=marker, markerfacecolor=colour,
            markeredgecolor=colour, zorder=4)
    style.finish(ax, grid="y")


def mark(ax, position: float, value: float, colour: str, marker: float = MARKER
         ) -> None:
    """One position on the line in the accent colour, for a value worth pointing at.

    The plate's single accent. It marks a setting rather than a finding -- where the
    default this package ships falls on somebody's own ladder -- which is why it is
    one marker and not a series.
    """
    ax.plot([position], [value], marker="o", markersize=marker * 1.5,
            markerfacecolor=colour, markeredgecolor=colour, zorder=5)
