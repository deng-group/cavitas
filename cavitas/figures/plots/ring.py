"""A donut, with every group named outside its own wedge.

Two rings are drawn from one set of cells: the outer grouping's wedges are the cells
summed, and the second ring is the same cells left as they are and coloured by the
first grouping, so one group covers the same angle on both. That is the whole point
of the pair -- it is what makes "this kind of contact happens only in these cavities"
visible as an alignment rather than as two sets of percentages to hold in mind.

A ring carries no legend. Its wedge labels already give every group its name, its
count and its share, and a legend would repeat all three in a smaller font.

Two labels can collide even where both wedges are wide enough to be labelled, which
happens on the inner ring wherever one group is split across several cells. Whether
they collide is a question about glyphs on paper, so it is measured rather than
predicted, and the answer is never to shrink either of them: the label of the smaller
wedge is dropped and counted, and the CSV beside the plate carries every value.
"""

from __future__ import annotations

import numpy as np

from .. import style
from ..presentation import INK

#: Below this many degrees two adjacent labels overlap whatever is done with their
#: anchors, and the label does not shrink to fit: it goes to the CSV instead and is
#: counted. Three degrees is one per cent of a ring.
MINIMUM_SPAN = 3.0
#: How much larger the centre total is than a wedge label, in points. It is a
#: relation between two declared sizes and never a size computed from a width: a
#: label that shrinks to fit has no floor, and the floor is what makes a plate
#: survive being printed.
TOTAL_LIFT = 4.5


def draw(ax, cells, groups, total: int, labels, shades,
         size: float = style.WEDGE[1], unit: str = "poses",
         total_size: float = 0.0) -> list:
    """One ring. Returns the labels that could not be placed.

    ``cells`` are the wedges, in drawing order, as ``(group, value)`` pairs;
    ``groups`` are the arcs that get a label, as ``(name, value)`` pairs summing to
    the same total. For the outer ring the two are the same list. ``size`` is the
    wedge-label type size in points, and defaults to the larger of the two
    ``style.WEDGE`` steps -- the one a ring gets when it has a canvas to itself.
    ``unit`` is the word under the centre total.
    """
    ax.pie([value for _, value in cells], radius=0.92, startangle=90,
           counterclock=False,
           colors=[shades.get(group, INK) for group, _ in cells],
           wedgeprops=dict(width=0.36, edgecolor="white", linewidth=1.0))

    omitted, placed, angle = [], [], 90.0
    for name, value in groups:
        span = 360.0 * value / total if total else 0.0
        mid = np.deg2rad(angle - span / 2)
        x, y = 1.05 * np.cos(mid), 1.05 * np.sin(mid)
        share = 100 * value / total if total else 0.0
        if span < MINIMUM_SPAN:
            omitted.append(name)
        else:
            placed.append((value, name, ax.text(
                x, y, f"{labels(name)}\n{value:,}  {share:.1f}%",
                ha="left" if x > 0.02 else "right" if x < -0.02 else "center",
                va="center", fontsize=size, color=INK, linespacing=1.4)))
        angle -= span
    omitted += prune(ax, placed)

    centre = total_size or size + TOTAL_LIFT
    ax.text(0, 0.06, f"{total:,}", ha="center", va="center", fontsize=centre,
            fontweight="bold", color=INK)
    if unit:
        ax.text(0, -0.11, unit, ha="center", va="center", fontsize=size, color=INK)
    ax.set_aspect("equal")
    return omitted


def prune(ax, placed) -> list:
    """Remove the labels that land on a larger neighbour's, and name them.

    Largest wedge first, so what survives a collision is the label a reader most
    needs. Measured with the renderer the save will use, because whether two strings
    overlap depends on their glyphs and on the canvas, and neither is knowable from
    the angles alone.
    """
    renderer = ax.figure.canvas.get_renderer()
    kept, dropped = [], []
    for _, name, text in sorted(placed, key=lambda entry: -entry[0]):
        box = text.get_window_extent(renderer)
        if any(box.overlaps(other) for other in kept):
            text.remove()
            dropped.append(name)
        else:
            kept.append(box)
    return dropped
