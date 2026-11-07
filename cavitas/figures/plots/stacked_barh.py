"""One horizontal bar per row, stacked by group, with the row total in bold.

Neither axis is ever broken. A loading holding two hundred poses beside one holding
four thousand really is a bar a twentieth as long, and rescaling it would hide the
only thing that plate is for. The readable view of the small row is the companion
panel that takes each row to a hundred, not a broken axis.

A number that will not fit inside its segment takes a leader line above the bar
rather than a smaller font. Where even that will not place it -- a segment that is
the whole row, which has nowhere above it to go -- it is left off and counted, and
the CSV beside the plate carries every value either way.
"""

from __future__ import annotations

import numpy as np

from .. import style
from ..presentation import INK

BAR = 0.62
#: Segments narrower than this share of the axis cannot hold their own number.
INSIDE_SHARE = 0.09
#: Millimetres one character occupies at ``style.SMALL`` points, and the clear space
#: between two adjacent leader labels. Both are lengths on paper, and a length on
#: paper is the only unit in which "does this label clear the next one" has an
#: answer: an axis fraction that separates six labels on a 178 mm plate runs them
#: together on an 89 mm one. This positions labels and never sizes them.
LEADER_GLYPH_MM = 1.3
LEADER_CLEAR_MM = 1.0
#: Where the axis ends past the longest bar, so a row total has room to print.
HEADROOM = 1.16


def draw(ax, rows, groups, table, labels, shades, share: bool = False,
         bar: float = BAR, size: float = style.INSIDE) -> list:
    """Stacked bars, one per row. Returns the numbers that could not be placed.

    ``table`` is ``row -> group -> value``; ``rows`` and ``groups`` fix the order.
    ``share`` takes every row to 100 instead of keeping its count. ``bar`` is the bar
    thickness in axis units and ``size`` the type size of the number in a segment.
    """
    widest = max((sum(table[row].values()) for row in rows), default=0.0)
    limit = 100 * HEADROOM if share else max(widest * HEADROOM, 1.0)
    inside = limit * INSIDE_SHARE
    y = np.arange(len(rows))[::-1]
    omitted = []

    for position, row in zip(y, rows):
        total = sum(table[row].values())
        left, outside = 0.0, []
        for group in groups:
            count = table[row].get(group, 0)
            value = count / (total / 100) if share and total else count
            if not value:
                continue
            ax.barh(position, value, bar, left=left,
                    color=shades.get(group, INK), zorder=2)
            text = f"{value:.1f}%" if share else f"{count:,}"
            if value > inside:
                ax.text(left + value / 2, position, text, ha="center", va="center",
                        fontsize=size, color=_on(shades.get(group, INK)), zorder=3)
            elif count != total:
                outside.append((left + value / 2, text, shades.get(group, INK)))
            else:
                omitted.append(f"{row}/{group}")
            left += value
        _leaders(ax, outside, position, limit)
        ax.text(left + limit * 0.012, position, "100%" if share else f"{total:,}",
                ha="left", va="center", fontsize=style.TICK_LABEL,
                fontweight="bold", color=INK)

    ax.set_yticks(y)
    ax.set_yticklabels([labels(row) for row in rows], fontsize=style.LEGEND)
    ax.set_ylim(-0.6, len(rows) - 0.15)
    ax.set_xlim(0, limit)
    style.finish(ax, grid="x", spineless="l")
    return omitted


def _on(shade: str) -> str:
    """White on the darkest ramp step, ink on everything else."""
    return "white" if shade.lstrip("#").lower().startswith("2221") else INK


def _leaders(ax, marks, row: float, limit: float) -> None:
    """Numbers that will not fit inside their segment, pushed apart above the bar.

    The push is measured in millimetres of paper and converted to axis units, so two
    adjacent labels clear each other's glyphs on any canvas this is drawn at.
    """
    order = sorted(marks, key=lambda mark: mark[0])
    per_mm = limit / max(style.width_mm(ax), 1.0)
    places = []
    for index, (centre, text, _) in enumerate(order):
        if not index:
            places.append(centre)
            continue
        # Half of each label's width plus the clear space: what separates two
        # centres is the two halves that face each other.
        span = (len(order[index - 1][1]) + len(text)) / 2 * LEADER_GLYPH_MM
        places.append(max(centre, places[index - 1] + (span + LEADER_CLEAR_MM)
                          * per_mm))
    edge = len(order[-1][1]) / 2 * LEADER_GLYPH_MM * per_mm if order else 0.0
    shift = min(0.0, limit - edge - places[-1]) if places else 0.0
    for (centre, text, shade), place in zip(order, places):
        ax.plot([centre, place + shift], [row + 0.32, row + 0.44], color=shade,
                linewidth=style.SPINE, solid_capstyle="butt", zorder=3)
        ax.text(place + shift, row + 0.47, text, ha="center", va="bottom",
                fontsize=style.SMALL, color=shade, zorder=3)
