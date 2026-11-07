"""The groups against how many guests their frame holds, by count and as a share.

Two panels, because neither answers the other's question. The count panel is the one
that says a frame holding eight guests contributes a fortieth of the poses a
singly-loaded one does -- which is the fact somebody needs and the fact a share panel
destroys. The share panel takes each loading to a hundred, which is the only view in
which a rare loading's composition is readable at all.

Neither axis is broken and no segment is rescaled. A number too small to sit inside
its own segment takes a leader line above the bar; one with nowhere to go is left off
and counted, and the CSV carries every value.
"""

from __future__ import annotations

from .. import style
from ..plots import stacked_barh

NAME = "loading"
COLUMNS = ("guests_in_frame", "group", "poses", "frames", "pct_of_loading",
           "pct_of_poses")
#: The two views, as ``(key, share)``.
VIEWS = (("count", False), ("share", True))



def keys(by, rows: int = 3) -> dict:
    """Every presentation key this plate reads, at its built-in value.

    ``rows`` is how many loadings the store carries, because the height is the one
    default that depends on the data. A presentation that sets ``sizes.loading``
    overrides it for every row count -- somebody who names a height has decided.
    """
    return {
        "titles": {f"{NAME}.count": "by count",
                   f"{NAME}.share": "as a share of its own loading"},
        "units": {f"{NAME}.count": "guest poses",
                  f"{NAME}.share": "per cent of that loading",
                  f"{NAME}.row": "guests in the structure"},
        "sizes": {NAME: style.rows_height(rows)},
        "points": {f"{NAME}.inside": style.INSIDE, f"{NAME}.bar": stacked_barh.BAR},
    }


def build(data: dict, presentation) -> dict:
    """The table of loading against group, and the two plates over it."""
    field = data["by"][0]
    weights = data["weights"]
    groups = presentation.sort(weights)
    loadings = sorted({int(value) for value in data["loading"]})
    look = style.Look(presentation, keys(data["by"], len(loadings)))
    table = {value: {group: 0 for group in groups} for value in loadings}
    for group, value in zip(data["groups"][0], data["loading"]):
        table[int(value)][group] += 1
    frames = {value: 0 for value in loadings}
    for entry in data["frames"].values():
        count = int(entry["guest_count"])
        frames[count] = frames.get(count, 0) + 1
    shades = presentation.shades(weights)

    rows = []
    for value in loadings:
        total = sum(table[value].values())
        for group in groups:
            rows.append({"guests_in_frame": value, "group": group,
                         "poses": table[value][group], "frames": "",
                         "pct_of_loading": _pct(table[value][group], total),
                         "pct_of_poses": _pct(table[value][group], data["poses"])})
        rows.append({"guests_in_frame": value, "group": "all", "poses": total,
                     "frames": frames.get(value, 0), "pct_of_loading": 100.0,
                     "pct_of_poses": _pct(total, data["poses"])})

    omitted: list = []
    plates = {NAME: _plate(look, table, loadings, groups, shades, weights, VIEWS,
                           omitted)}
    if presentation.shows("standalone"):
        for view in VIEWS:
            plates[f"{NAME}-{view[0]}"] = _plate(look, table, loadings, groups,
                                                 shades, weights, (view,), omitted)
    return {
        "rows": rows, "plates": plates, "omitted_labels": sorted(set(omitted)),
        "keys": keys(data["by"], len(loadings)),
        "totals": {"poses": data["poses"], "structures": data["structures"],
                   "loadings": len(loadings),
                   "frames_by_loading": {str(value): frames.get(value, 0)
                                         for value in loadings},
                   "poses_per_frame": round(data["poses"] / data["structures"], 3)
                   if data["structures"] else 0.0},
        "rules": {
            "loading_rule": "a row is the number of guests the structure a pose "
                            "belongs to holds, which is the frame scalar guest_count "
                            "the export wrote; the frames column on each all row is "
                            "how many structures carry that loading",
            "group_rule": f"the groups are the distinct values of {field} over the "
                          "guest poses in this store",
            "pct_of_loading_rule": "the group's count divided by that loading's own "
                                   "total, so every bar on the share panel sums to "
                                   "100",
            "axis_rule": "neither axis is broken: a loading holding a hundredth of "
                         "the poses really is drawn a hundredth as long, and a "
                         "segment too narrow to hold its number takes a leader line "
                         "or is left off and counted, never rescaled",
        }}


def _pct(part: int, whole: int) -> float:
    return round(100 * part / whole, 4) if whole else 0.0





def _plate(look, table, loadings, groups, shades, weights, views, omitted):
    panels = len(views)
    fig, axes = style.figure(panels, look.height(NAME))
    entries = ([(look.label(group), shades[group]) for group in groups]
               if look.shows("legend") else [])
    # The margins first, because a leader label clears its neighbour by a distance in
    # millimetres and `style.width_mm` reads the axes box: set after the draw, it
    # would report the default box and every gap would be computed on the wrong
    # canvas.
    # The bottom margin is a length too: the axis label, the legend row and the
    # gap between them do not grow with the canvas, so the fraction they need does
    # not either.
    fig.subplots_adjust(left=style.fraction(fig, 14.0), right=0.985,
                        top=1.0 - style.fraction(fig, 7.0, "y"),
                        bottom=style.bottom(
                            fig, style.fraction(fig, style.BOTTOM_MM, "y"),
                            [text for text, _ in entries]),
                        wspace=style.gutter(fig, 17.8, panels))
    for ax, (view, share) in zip(axes[0], views):
        omitted += stacked_barh.draw(
            ax, loadings, groups, table, str, shades, share,
            look.points(f"{NAME}.bar"), look.points(f"{NAME}.inside"))
        ax.set_xlabel(look.unit(f"{NAME}.{view}"), fontsize=style.AXIS_LABEL)
        ax.set_ylabel(look.unit(f"{NAME}.row"), fontsize=style.AXIS_LABEL)
        style.title(ax, look.title(f"{NAME}.{view}"))
    style.footer(fig, entries, "swatches", look.encoding(weights))
    return fig
