"""One strip per series: a whisker, a bar and the median as a dot.

The companion to a density panel. A curve says what the distribution's shape is and
is hard to read a number off; a strip says where the middle fifty per cent of it sits
and can be compared across series at a glance. Both are drawn because neither answers
the other's question, and they share one axis so the strip is a legend for the curve.

Five numbers on the plate and seven in the CSV: the two outer ones are there to be
read rather than drawn, because a whisker at p1 reaches the edge of every panel and
stops separating anything.
"""

from __future__ import annotations

import numpy as np

from .. import style

#: What the plate draws and what the table carries.
DRAWN = (5, 25, 50, 75, 95)
QUANTILES = (1, 5, 25, 50, 75, 95, 99)

WHISKER = 0.7
BOX = 3.0
DOT = 2.6


def of(values) -> dict:
    """Every quantile the table carries, keyed ``p5``, ``p25`` and so on."""
    return {f"p{q}": float(np.percentile(values, q)) for q in QUANTILES}


def draw(ax, series, labels, whisker: float = WHISKER, box: float = BOX,
         dot: float = DOT) -> None:
    """One strip per series, top row first. ``series`` is ``(name, values, colour)``.

    ``whisker``, ``box`` and ``dot`` are the three line and marker weights in points,
    and default to the measured values of the plates this style is read from.
    """
    for position, (_, values, colour) in enumerate(series):
        row = len(series) - 1 - position
        low, first, middle, third, high = np.percentile(values, DRAWN)
        ax.plot([low, high], [row] * 2, color=colour, linewidth=whisker,
                solid_capstyle="butt")
        ax.plot([first, third], [row] * 2, color=colour, linewidth=box,
                solid_capstyle="butt")
        ax.plot([middle], [row], marker="o", markersize=dot, color="white",
                markeredgecolor=colour, markeredgewidth=0.7, zorder=3)
    ax.set_yticks(range(len(series)))
    ax.set_yticklabels([labels(name) for name, _, _ in series][::-1],
                       fontsize=style.LEGEND)
    ax.set_ylim(-0.8, len(series) - 0.2)
    style.finish(ax, spineless="l")
