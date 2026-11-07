"""Two quantities of one group, joined by the distance between them.

Two bars side by side ask a reader to compare lengths across a gap; a dumbbell makes
the disagreement itself the mark, which is the whole content when the two quantities
are two ways of counting the same whole. The open marker is the first quantity and
the filled one the second, so which end is which reads the same on every row without
a colour being spent on it.
"""

from __future__ import annotations

import numpy as np

from .. import style
from ..presentation import INK

#: How far a number sits from its marker, as a share of the axis.
NUDGE = 0.022
HEADROOM = 1.16


def draw(ax, groups, first, second, labels, shades, fmt: str = "{:.1f}%",
         marker: float = 5.4, size: float = style.TICK_LABEL) -> None:
    """One dumbbell per group, from ``first`` (open) to ``second`` (filled).

    ``marker`` is the marker diameter in points and ``size`` the type size of the two
    numbers; both default to the measured values of the plates this style is read
    from.
    """
    y = np.arange(len(groups))[::-1]
    reach = max([max(low, high) for low, high in zip(first, second)], default=1.0)
    for group, position, low, high in zip(groups, y, first, second):
        shade = shades.get(group, INK)
        ax.plot([low, high], [position] * 2, color=shade, linewidth=2.6,
                solid_capstyle="butt", zorder=2)
        ax.plot([low], [position], marker="o", markersize=marker, color="white",
                markeredgecolor=shade, markeredgewidth=1.1, zorder=3)
        ax.plot([high], [position], marker="o", markersize=marker, color=shade,
                markeredgecolor=shade, markeredgewidth=1.1, zorder=3)
        gained = high >= low
        # One number where the two agree to the printed precision. Two labels at one
        # x overlap whatever is done with their anchors, and neither may shrink to
        # fit -- but there is only one value to say, so saying it once is the whole
        # of the fix rather than a compromise.
        ends = ((low, "normal", -1 if gained else 1),
                (high, "bold", 1 if gained else -1))
        if fmt.format(low) == fmt.format(high):
            ends = ((high, "bold", 1),)
        for value, weight, side in ends:
            ax.text(value + side * reach * NUDGE, position, fmt.format(value),
                    ha="left" if side > 0 else "right", va="center", fontsize=size,
                    fontweight=weight, color=INK)

    ax.set_yticks(y)
    ax.set_yticklabels([labels(group) for group in groups],
                       fontsize=style.AXIS_LABEL)
    ax.set_ylim(-0.55, len(groups) - 0.45)
    ax.set_xlim(-reach * 0.13, reach * HEADROOM)
    style.finish(ax, grid="x", spineless="l")
