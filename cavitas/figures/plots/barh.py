"""One plain horizontal bar per group, with its value printed past the end.

The companion to a dumbbell: where that plate shows two shares of one whole
disagreeing, this shows the per-group quantity that goes with it. Bars, not a second
dumbbell, because there is one number per group here and nothing to connect.
"""

from __future__ import annotations

import numpy as np

from .. import style
from ..presentation import INK

BAR = 0.62
HEADROOM = 1.16


def draw(ax, groups, values, labels, shades, fmt: str = "{:.1f}",
         bar: float = BAR, size: float = style.TICK_LABEL) -> None:
    """``groups`` in drawing order, ``values`` the same length; ``fmt`` the number."""
    y = np.arange(len(groups))[::-1]
    reach = max(values) if len(values) else 1.0
    ax.barh(y, values, bar, color=[shades.get(group, INK) for group in groups],
            zorder=2)
    for position, value in zip(y, values):
        ax.text(value + reach * 0.02, position, fmt.format(value), ha="left",
                va="center", fontsize=size, fontweight="bold", color=INK)

    ax.set_yticks(y)
    ax.set_yticklabels([labels(group) for group in groups],
                       fontsize=style.AXIS_LABEL)
    ax.set_ylim(-0.55, len(groups) - 0.45)
    ax.set_xlim(0, reach * HEADROOM)
    style.finish(ax, grid="x", spineless="l")
